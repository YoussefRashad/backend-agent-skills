#!/usr/bin/env node
// Records the owner's statement that a tracked protected file holds no secret.
//
// The mistake it prevents: a confirmation by name. A file can gain a token after the owner looked at it, so the record
// names exact contents (Git blob ids) and detect asks again as soon as any other content appears. Only Git object ids
// are read and printed, never a file body. The path stays protected for agents, git-safe and the deny rules.
//
// Usage: node confirm-paths.mjs --run-id <id> --path <path> [--history | --withdraw]
//   Without --history the current committed content is confirmed; with it, every version that a local ref reaches.
//   One path a call. A second call for a path in the same run replaces the first; --withdraw removes the path's record,
//   and the path can then be confirmed again only in a later run.
//   It writes one request into the run directory (manifest-metadata.json); apply.mjs puts it into .ai/manifest.json.
import fs from 'node:fs';
import path from 'node:path';
import {
  controlFile, fail, git, gitDirtyPaths, gitNul, isEntryPoint, isSecretPath, loadEffectivePolicy, loadSecretSpec, ok, parseArgs,
  readInRepo, readJsonFile, repoRoot, secureDir, validateRunId, writeInRepo,
} from './lib.mjs';
import { confirmedPathsIssue, isEnvironmentPath, readManifest } from './ownership.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const REQUEST = 'manifest-metadata.json';
const incomplete = () => Object.assign(new Error('GIT_LISTING: git returned an incomplete list; nothing was assumed'), { code: 'GIT_LISTING' });

/** path -> the blob ids in the index, every conflict stage included. Throws GIT_LISTING. */
export function indexBlobs(root, paths) {
  const found = new Map();
  if (!paths.length) return found;
  for (const row of gitNul(['--literal-pathspecs', 'ls-files', '-s', '-z', '--', ...paths], root)) {
    const m = /^\d{6} ([0-9a-f]+) \d\t([\s\S]+)$/.exec(row);
    if (!m) throw incomplete();
    if (paths.includes(m[2])) found.set(m[2], [...(found.get(m[2]) ?? []), m[1]]);
  }
  return found;
}

/**
 * path -> every blob id that a commit of a local ref gave it. Each merge is compared with each parent, and history is not
 * simplified: a version that exists only in a merge or on a dropped side branch counts too. Throws GIT_LISTING.
 */
export function historyBlobs(root, paths) {
  const found = new Map();
  if (!paths.length) return found;
  const fields = gitNul(['--no-replace-objects', '--literal-pathspecs', '-c', 'log.showSignature=false', '-c', 'log.follow=false', 'log', '--all',
    '--full-history', '--diff-merges=separate', '--root', '--no-renames', '--no-mailmap', '--raw', '--no-abbrev', '--format=', '-z', '--', ...paths], root);
  for (let i = 0; i < fields.length; i++) {
    if (fields[i].trim() === '') continue;
    const m = /^\s*:\d{6} \d{6} [0-9a-f]+ ([0-9a-f]+) [A-Z]\d*$/.exec(fields[i]);
    const file = fields[++i];
    if (!m || !file) throw incomplete();
    if (/^0+$/.test(m[1]) || !paths.includes(file)) continue; // deleted there
    found.set(file, new Set([...(found.get(file) ?? []), m[1]]));
  }
  return new Map([...found].map(([file, ids]) => [file, [...ids]]));
}

/**
 * The paths whose edits git status does not show: assume-unchanged or skip-worktree is set and the file is there (a sparse
 * checkout sets the flag on files that are not). Throws GIT_LISTING.
 */
export function hiddenEdits(root, paths) {
  if (!paths.length) return [];
  return gitNul(['--literal-pathspecs', 'ls-files', '-v', '-z', '--', ...paths], root).filter((row) => /^[a-zS] /.test(row)).map((row) => row.slice(2))
    .filter((p) => fs.existsSync(path.join(root, p)));
}

/** The paths of `blobs` whose every id is in the record. */
export const allConfirmed = (blobs, record) => [...blobs].filter(([file, ids]) => ids.length > 0
  && Object.prototype.hasOwnProperty.call(record, file) && ids.every((id) => record[file].includes(id))).map(([file]) => file);

/** The blob ids that a confirmation of `p` covers, or a refusal when it would not say what it means. */
function contents(root, p, history) {
  let policy;
  try { ({ policy } = loadEffectivePolicy(root)); } catch (e) { fail(e.message, 3); }
  if (isEnvironmentPath(p)) fail(`an environment file is never recorded as confirmed: ${p}`, 3);
  if (!isSecretPath(p, loadSecretSpec()) && !isSecretPath(p, policy)) fail(`not a protected path: ${p}`, 3);
  if (history && git(['rev-parse', '--is-shallow-repository'], root).stdout !== 'false') fail('this clone is shallow: not every earlier version is here', 3);
  try {
    if (gitDirtyPaths(root).includes(p)) fail(`uncommitted changes in ${p}: the owner commits or restores it first`, 3);
    if (hiddenEdits(root, [p]).length) fail(`Git is told to ignore edits of ${p} (assume-unchanged or skip-worktree): the owner clears that flag first`, 3);
    const ids = [...(indexBlobs(root, [p]).get(p) ?? []), ...(history ? historyBlobs(root, [p]).get(p) ?? [] : [])];
    if (!ids.length) fail(`${history ? 'not in Git' : 'not tracked'}: ${p}`, 3);
    return ids;
  } catch (e) { if (!e || e.code !== 'GIT_LISTING') throw e; return fail(e.message, 2); }
}

function cli() {
  const args = parseArgs(process.argv.slice(2), ['history', 'withdraw']);
  let runId;
  try { runId = validateRunId(args['run-id']); } catch (e) { fail(e.message); }
  const p = args.path;
  if (typeof p !== 'string' || !p || (args.history && args.withdraw)) fail('usage: confirm-paths.mjs --run-id <id> --path <path> [--history | --withdraw]');
  const root = repoRoot();
  if (!root) fail('not inside a git repository');
  let runDir;
  try { runDir = secureDir(root, ['.ai', '.run', runId]); } catch (e) { fail(e.message, 2); }
  if (!runDir) fail('run not initialised; run apply.mjs init first');
  // Two calls at once would overwrite each other's record.
  const busy = path.join(runDir, 'confirm.busy');
  try { fs.mkdirSync(busy); } catch (e) { fail(e.code === 'EEXIST' ? 'another confirm-paths call runs; repeat this one after it (an interrupted call leaves the empty folder confirm.busy in the run folder)' : e.message, 2); }
  process.on('exit', () => fs.rmdirSync(busy));

  let prior = {};
  try {
    const file = controlFile(root, 'manifest.json');
    if (file !== null) prior = readManifest(readJsonFile(file)).manifest.confirmedPaths ?? {};
  } catch { fail('invalid or unreadable .ai/manifest.json', 3); }
  let request = {};
  try { request = JSON.parse(readInRepo(root, `.ai/.run/${runId}/${REQUEST}`).toString('utf8')); } catch (e) {
    if (!e || e.code !== 'ENOENT') fail(`invalid run request: ${REQUEST}`, 2);
  }
  if (!isObj(request) || (request.confirmedPaths !== undefined && confirmedPathsIssue(request.confirmedPaths))) fail(`invalid run request: ${REQUEST}`, 2);
  const record = { ...(request.confirmedPaths ?? prior) };

  if (args.withdraw) {
    if (!Object.hasOwn(record, p)) fail(`no confirmation is recorded: ${p}`, 3);
    delete record[p];
  } else {
    // The request starts as a copy of the manifest's record, so a path that only the manifest names was withdrawn here.
    if (Object.hasOwn(prior, p) && !Object.hasOwn(record, p)) fail(`this run withdrew ${p}: confirm it again in a later run`, 3);
    const ids = contents(root, p, Boolean(args.history));
    record[p] = [...new Set([...(prior[p] ?? []), ...ids])].sort();
  }
  try { writeInRepo(root, `.ai/.run/${runId}/${REQUEST}`, JSON.stringify({ ...request, confirmedPaths: record }, null, 2) + '\n'); } catch (e) { fail(e.message, 2); }
  // The whole record as this run will write it, so that a wrong earlier call shows.
  ok({ path: p, history: Boolean(args.history), versions: Object.fromEntries(Object.entries(record).map(([file, ids]) => [file, ids.length])), request: `.ai/.run/${runId}/${REQUEST}` });
}

if (isEntryPoint(import.meta.url)) cli();
