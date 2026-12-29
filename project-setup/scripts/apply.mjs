#!/usr/bin/env node
// The ONLY component that writes into the project tree.
//
// Run layout (.ai/.run/<run-id>/, self-gitignored, every segment a real directory inside the repo):
//   drafts/<repo-rel>          agent-authored content (docs, wrappers, instruction files)
//   vault/files/<repo-rel>     script-produced root template only (.env.example)
//   vault/backup/<repo-rel>    pre-apply copies; covered by the secret deny list
//   ownership.json             optional { "<repo-rel>": "full" | "blocks" | "keys" | "merged" }
//   managed-keys.json          optional { "<repo-rel>": <managed metadata> } (written by merge-claude-settings.mjs)
//   omissions.json             optional { "<repo-rel>": <approved omissions> }
//   manifest-metadata.json     optional { "codexSnippetSha256": "<sha256>", "confirmedPaths": { "<repo-rel>": ["<blob id>"] } }
//   transaction-inputs.json    optional [ "<repo-rel>", ... ]  unchanged files the change depends on
//   env-template.json          hashes of the merged and the staged template (written by env-keys.mjs merge)
//   plan.json                  produced by `prepare`; its SHA-256 is what the user approves
//   journal.json               produced by `commit` and `rollback`
//
// Commands:
//   init     --run-id <id>
//   diff     --project <root> --run-id <id>   read-only review; never invokes Git, never writes
//   prepare  --run-id <id> --mode <mode> [--agents claude,codex] [--approve-user-content <path,path>]
//   commit   --run-id <id> --approved-plan <planSha256 printed by prepare>
//   status   --run-id <id>
//   rollback --run-id <id>
//   cleanup  --run-id <id> [--confirm-manual-resolution]
//
// Exit codes: 1 usage/error · 2 lock/path safety · 3 plan rejected · 4 drift since prepare (nothing written)
//             5 partial apply (run rollback) · 6 rollback incomplete (backups kept)
//             7 run lifecycle: this run (or another run in the repo) already wrote files / is unresolved
//
// Run lifecycle (a run writes at most once; its journal is never reset):
//   fresh/prepared --commit--> committed | partial
//   committed|partial --rollback--> rolled-back | rollback-incomplete --(fix files, rollback again)--> rolled-back
//   prepare/commit are refused once a journal exists; a retry uses a NEW run id. prepare/commit in any run are also
//   refused while another run in the repo is partial or rollback-incomplete (its entries/backups would be orphaned).
//
// Content and metadata: one prepared plan holds
// the content operations (file writes) and the metadata operations (explicit ownership, managed-list, omission,
// snippet and schema changes), and one commit applies both under one journal with the manifest written last. A
// metadata change can need --approve-user-content for a file whose bytes do not change, and an unchanged content
// operation never hides metadata work. Every input the approval relies on (targets, sources, the five request
// files, declared consumers, the installed policy and the manifest) is bound by hash and rechecked before writing.
import fs from 'node:fs';
import path from 'node:path';
import {
  parseArgs, repoRoot, setFilesystemRoot, git, safeResolve, loadSecretSpec, isSecretPath, matchesAny,
  WRITE_ALLOWLIST, WRITE_DENYLIST, normalizeText, normalizedHash, rawFileHash, sha256, detectEol,
  skillVersion, SHIPPED, VERSION_UNREADABLE, hostId, toPosix, ok, fail, validateRunId, secureDir, ENV_TEMPLATE_RE, classifyEnvTemplate, envValueLines, templateLines, commentedEnvNames,
  writeInRepo, readInRepo, assertNotLink, SKILL_DIR, gitDirtyPaths, TEMPLATE_RECORD, compareVersions, policyMissing, POLICY_MISSING, recordedVersionIssue, RETIRED_TOOLS,
} from './lib.mjs';
import { blockHashes, outsideContent } from './blocks.mjs';
import { confirmedPathsIssue, readManagedMetadata, readManifest, readOmissions } from './ownership.mjs';
import { matchesPolicyPath, parseSecurityPolicy, validateRepoPath } from '../assets/tools/security-policy.mjs';
import { isNegation, securityUpdate } from './merge-claude-settings.mjs';
import { addShippedEntries, keysRecord, readRuntimeUnits } from './migrate-security-paths.mjs';

const MANIFEST_REL = '.ai/manifest.json';
const POLICY_REL = '.ai/security-paths.json';
const SETTINGS_REL = '.claude/settings.json';
// The five run-local request files, in their binding order, with their plan.metadata keys.
const REQUESTS = [
  ['ownership.json', 'ownership'], ['managed-keys.json', 'managedKeys'], ['omissions.json', 'omissions'],
  ['manifest-metadata.json', 'manifestMetadata'], ['transaction-inputs.json', 'transactionInputs'],
];
const HEX64 = /^[0-9a-f]{64}$/;
const DIFF_USAGE = 'usage: apply.mjs diff --project <root> --run-id <id>';
const DRIFT_ERROR = 'changes since prepare; nothing was written. If only a draft or run file changed, prepare again and get approval again; otherwise start a new run.';
const DRIFT = {
  inventory: 'draft inventory changed since prepare',
  target: 'target changed since prepare',
  input: 'transaction input changed since prepare',
  source: 'draft changed after prepare (unreviewed content)',
  request: 'manifest metadata changed after prepare (unreviewed ownership)',
  manifest: 'manifest changed since prepare',
  template: 'environment template no longer matches its merge record',
  record: 'environment template record changed since prepare',
};
const TEMPLATE_STALE = 'the staged environment template does not match its merge record; run env-keys.mjs merge again, or start a new run';
const PLAN_INVALID = 'invalid prepared plan; run prepare again';
// The approval reasons of a metadata operation, in this order. GENERIC_REASON covers an explicit ownership
// change of any other recorded file, which needs a content write.
const R_POLICY = 'policy ownership or managed metadata changes';
const R_SETTINGS = 'settings ownership or managed metadata changes';
const R_OMIT = 'approved omission records change';
const GENERIC_REASON = 'recorded file ownership changes';
const SECRET_NOTE = 'secret-pattern path; content never hashed into reports';
const CATALOG_REL = 'data/runtime-units.json';
const HELPER_REL = '.ai/tools/security-policy.mjs';
const MANIFEST_MISMATCH = 'prepared manifest does not match reviewed operations; run prepare again';

/** A direct failure with a code. The code is never prepended to the text. */
function failCode(code, error, exit, extra = {}) {
  process.stdout.write(JSON.stringify({ ok: false, code, error, ...extra }, null, 2) + '\n');
  process.exit(exit);
}
const failDrift = (...drift) => failCode('APPLY_DRIFT', DRIFT_ERROR, 4, { drift });

const rawArgs = process.argv.slice(2);
// A reserved run id (review and its aliases) is refused before root discovery or any project access, for
// every command, and diff keeps this error instead of APPLY_DIFF_USAGE. Every --run-id / --confirm-run-id value is
// scanned, duplicates included; a following token that starts with -- is not a value.
rawArgs.forEach((a, i) => {
  const v = rawArgs[i + 1];
  if ((a !== '--run-id' && a !== '--confirm-run-id') || v === undefined || v.startsWith('--')) return;
  try { validateRunId(v); } catch (e) { if (e.code === 'RUN_ID_RESERVED') failCode('RUN_ID_RESERVED', 'run id is reserved for review artifacts', 1); }
});
const args = parseArgs(rawArgs, ['confirm-manual-resolution']);
const cmd = args._[0];

/** diff takes exactly --project <root> and --run-id <id>, once each, with string values and a valid run id. */
function parseDiffArgs(argv) {
  if (argv[0] !== 'diff') return null;
  const o = {};
  for (let i = 1; i < argv.length; i += 2) {
    const key = { '--project': 'project', '--run-id': 'runId' }[argv[i]];
    const v = argv[i + 1];
    if (!key || key in o || typeof v !== 'string' || v === '' || v.startsWith('--')) return null;
    o[key] = v;
  }
  if (!o.project || !o.runId) return null;
  try { validateRunId(o.runId); } catch { return null; }
  return o;
}

let root;
let runId;
if (cmd === 'diff') {
  // Dispatched before repoRoot(): the review never invokes Git, not even to find the root. The explicit root is
  // established through the filesystem and every helper below anchors at it.
  const o = parseDiffArgs(rawArgs);
  if (!o) failCode('APPLY_DIFF_USAGE', DIFF_USAGE, 1);
  try { root = setFilesystemRoot(o.project); } catch { failCode('APPLY_ROOT', 'explicit project root is not a safe existing directory', 2); }
  runId = o.runId;
} else {
  root = repoRoot();
  if (!root) fail('not inside a git repository');
  try { runId = validateRunId(args['run-id']); } catch (e) { fail(e.message); }
}

const spec = loadSecretSpec();

// Every path inside the run is re-validated from the repository root at the moment it is used:
// any segment (".ai", ".run", the run dir, drafts, vault, backup, nested dirs) may have been replaced
// by a link or junction after init.
const RUN = ['.ai', '.run', runId];
const RUN_REL = RUN.join('/');
const runSub = (...segs) => secureDir(root, [...RUN, ...segs]);

// A link, a junction or an escaping path is an immediate exit 2 for every command, never an aggregate exit 3.
const isUnsafe = (e) => e instanceof Error && typeof e.unsafePath === 'string';
const relOf = (p) => (path.isAbsolute(p) ? toPosix(path.relative(root, p)) : toPosix(p));
const unsafeAt = (abs, message) => Object.assign(new Error(message), { unsafePath: toPosix(path.relative(root, abs)) });
function failUnsafe(e) {
  if (isUnsafe(e)) failCode('APPLY_PATH', `unsafe path: ${relOf(e.unsafePath)}`, 2);
  fail(e.message, 2);
}

// A filesystem failure while enumerating the run or stat-ing a target or source (not an unsafe path)
// is reported like an unreadable body, with a project-relative path: diff exit 2, prepare exit 3, commit exit 2.
const FS_READS = new Set(['scandir', 'lstat', 'stat', 'open', 'read', 'realpath']);
const fsFailurePath = (e) => {
  if (!(e instanceof Error) || isUnsafe(e) || e.code === 'ENOENT') return null;
  if (typeof e.ioPath === 'string') return e.ioPath;
  return FS_READS.has(e.syscall) && typeof e.path === 'string' ? relOf(e.path) : null;
};
/** Runs a filesystem step and labels any non-ENOENT failure (other than an unsafe path) with the project-relative path. */
function ioTagged(rel, fn) {
  try { return fn(); } catch (e) {
    if (e instanceof Error && !isUnsafe(e) && e.code !== 'ENOENT' && typeof e.ioPath !== 'string') e.ioPath = rel;
    throw e;
  }
}
function failIo(rel) {
  if (cmd === 'diff') failCode('APPLY_DIFF_IO', `cannot read draft review input: ${rel}`, 2);
  if (cmd === 'prepare') failCode('APPLY_PLAN_REJECTED', 'plan rejected', 3, { errors: [{ target: rel, code: 'APPLY_INPUT_IO', error: `cannot read transaction input: ${rel}` }] });
  failCode('APPLY_INPUT_IO', `cannot read transaction input: ${rel}`, 2);
}
/** Handler-level mapping for diff, prepare and commit: unsafe paths stay APPLY_PATH; read failures use failIo. */
function failFs(e) {
  if (!isUnsafe(e) && fsFailurePath(e) !== null && ['diff', 'prepare', 'commit'].includes(cmd)) failIo(fsFailurePath(e));
  failUnsafe(e);
}
const isFsFailure = (e) => isUnsafe(e) || fsFailurePath(e) !== null;

let runDir;
try {
  if (cmd === 'init') {
    runDir = secureDir(root, RUN, { create: true });
    for (const sub of [['drafts'], ['vault'], ['vault', 'files'], ['vault', 'backup']]) secureDir(root, [...RUN, ...sub], { create: true });
    // Self-ignoring: the run dir can never be committed, even before .gitignore is updated.
    writeInRepo(root, '.ai/.run/.gitignore', '*\n');
  } else {
    runDir = secureDir(root, RUN);
    if (!runDir && cmd === 'diff') failCode('APPLY_RUN_MISSING', `run ${runId} does not exist; run init first`, 2);
    if (!runDir) fail(`run ${runId} does not exist; run init first`);
  }
} catch (e) { failFs(e); }

const planPath = path.join(runDir, 'plan.json');
const journalPath = path.join(runDir, 'journal.json');
const PLAN_REL = `${RUN_REL}/plan.json`;
const JOURNAL_REL = `${RUN_REL}/journal.json`;
const backupRel = (target) => `${RUN_REL}/vault/backup/${target}`;

/** State of a run from its journal (null = no journal yet). */
function runState(journal) {
  if (!journal) return 'fresh';
  if (journal.rollback) {
    if (journal.rollback.inProgress) return 'rollback-in-progress'; // interrupted or failed mid-way: unresolved
    return journal.rollback.complete ? 'rolled-back' : 'rollback-incomplete';
  }
  if (journal.committed) return 'committed';
  return (journal.entries || []).some((e) => e.state === 'applied' || e.state === 'backed-up') ? 'partial' : 'aborted-before-write';
}
function loadJournalOf(id) {
  try { return JSON.parse(readInRepo(root, `.ai/.run/${id}/journal.json`).toString('utf8')); } catch (e) {
    if (e.code === 'ENOENT' || /directory missing/.test(e.message)) return null;
    fail(`cannot read journal of run ${id}: ${e.message}`, 2);
  }
}
/** Refuse to (re)write when this run already has a journal, or any run in the repo is unresolved. */
function assertWritableLifecycle(action) {
  const own = loadJournalOf(runId);
  const ownState = runState(own);
  if (own) {
    const next = {
      committed: 'This run already wrote its changes. To change more, start a NEW run id; to undo, run rollback.',
      partial: 'This run was partially applied. Run `apply.mjs rollback` first; then retry with a NEW run id.',
      'rollback-in-progress': 'A rollback was interrupted or failed mid-way. Run rollback again (it resumes), or resolve with the user and cleanup --confirm-manual-resolution; then retry with a NEW run id.',
      'rollback-incomplete': 'Rollback left files unresolved. Resolve them with the user and run rollback again (or cleanup --confirm-manual-resolution); then retry with a NEW run id.',
      'rolled-back': 'This run was rolled back. Retry with a NEW run id (its journal and backups are kept as history).',
      'aborted-before-write': 'This run has a journal from an aborted commit. Retry with a NEW run id.',
    }[ownState];
    fail(`${action} refused: run ${runId} is ${ownState}; its journal is never reset`, 7, { state: ownState, next });
  }
  let others = [];
  try { const d = secureDir(root, ['.ai', '.run']); others = d ? fs.readdirSync(d, { withFileTypes: true }).filter((x) => x.isDirectory() && x.name !== runId).map((x) => x.name) : []; } catch (e) { failFs(e); }
  const unresolved = others
    .map((id) => { let j = null; try { validateRunId(id); j = loadJournalOf(id); } catch { return null; } return { runId: id, state: runState(j) }; })
    .filter((r) => r && (r.state === 'partial' || r.state === 'rollback-incomplete' || r.state === 'rollback-in-progress'));
  if (unresolved.length) {
    fail(`${action} refused: another run left the repository unresolved`, 7, { unresolved, next: 'Run `apply.mjs rollback --run-id <that run>` (repeat after resolving skipped files) or, with the user, `cleanup --confirm-manual-resolution`.' });
  }
}

const saveRunJson = (rel, obj) => writeInRepo(root, rel, JSON.stringify(obj, null, 2) + '\n', { createDirs: false });
const OWNERSHIP_VALUES = new Set(['full', 'blocks', 'keys', 'merged']);
const CONTROL_FILES = new Set([POLICY_REL, SETTINGS_REL]);
const lineCount = (text) => (text == null ? 0 : normalizeText(text).split('\n').length - 1);
const withEol = (buf, eol) => {
  const n = normalizeText(buf.toString('utf8'));
  return Buffer.from(eol === '\r\n' ? n.replace(/\n/g, '\r\n') : n, 'utf8');
};
const byTarget = (a, b) => (a.target < b.target ? -1 : a.target > b.target ? 1 : 0);
const isPlainObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// JSON equality ignoring object key order (records are compared as JSON values); array order counts.
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : isPlainObj(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));
const canonEq = (a, b) => canon(a) === canon(b);

// ------------------------------------------------------------------- lock ----
// Checking and refreshing are separate: a rejected or no-op commit checks the lock without writing its heartbeat.
function checkLock() {
  let owner;
  try { owner = parseJson(readInRepo(root, '.ai/.setup.lock/owner.json')); } catch { /* one that cannot be read safely is no owner */ }
  if (isPlainObj(owner) && owner.runId === runId) return owner;
  const shown = ['runId', 'host', 'agent', 'acquiredAt', 'heartbeatAt'].filter((k) => typeof at(owner, k) === 'string');
  return fail('lock is not held by this run; run lock.mjs acquire first', 2, { owner: isPlainObj(owner) ? Object.fromEntries(shown.map((k) => [k, owner[k]])) : null });
}
function heartbeat(owner, exit) {
  owner.heartbeatAt = new Date().toISOString();
  try {
    writeInRepo(root, '.ai/.setup.lock/owner.json', JSON.stringify(owner, null, 2) + '\n', { createDirs: false });
  } catch (e) { fail(`cannot refresh the lock; nothing was changed: ${e.message}`, exit); }
}

function dirtyPaths() {
  try { return new Set(gitDirtyPaths(root)); } catch (e) {
    if (!e || e.code !== 'GIT_LISTING') throw e;
    return failCode(e.code, e.message, 1);
  }
}

// ---------------------------------------------------------------- user-content rules
const trimTrailingBlank = (lines) => { const out = [...lines]; while (out.length && out[out.length - 1] === '') out.pop(); return out; };

/** null if the draft only adds new managed blocks to the current text; otherwise the reason. */
function onlyAddsBlocks(curText, draftText) {
  const cur = outsideContent(curText);
  const nxt = outsideContent(draftText);
  if (cur.errors.length) return `current file has broken markers: ${cur.errors.join('; ')}`;
  if (nxt.errors.length) return `draft has broken markers: ${nxt.errors.join('; ')}`;
  if (cur.ids.some((id) => !nxt.ids.includes(id))) return 'draft removes a managed block';
  if (!sameJson(nxt.ids.filter((id) => cur.ids.includes(id)), cur.ids)) return 'draft reorders managed blocks';
  const added = new Set(nxt.ids.filter((id) => !cur.ids.includes(id)));
  const kept = [];
  for (const line of normalizeText(nxt.outside).split('\n')) {
    const m = line.match(/^<<project-setup block (.+)>>$/);
    if (m && added.has(m[1])) { if (kept.length && kept[kept.length - 1] === '') kept.pop(); continue; }
    kept.push(line);
  }
  const before = trimTrailingBlank(normalizeText(cur.outside).split('\n'));
  return sameJson(trimTrailingBlank(kept), before) ? null : 'draft changes content outside managed blocks';
}

const DRAFT_NOT_JSON = 'draft .claude/settings.json is not valid JSON';
/**
 * null if the settings draft keeps every user key/value and only appends to permissions.allow/deny; permissionReasons judges
 * what it appends.
 */
function settingsPreserved(curText, draftText) {
  let cur; let nxt;
  try { cur = JSON.parse(curText.replace(/^\uFEFF/, '')); } catch { return 'current .claude/settings.json is not valid JSON'; }
  try { nxt = JSON.parse(draftText.replace(/^\uFEFF/, '')); } catch { return DRAFT_NOT_JSON; }
  if (!isPlainObj(cur) || !isPlainObj(nxt)) return 'settings root must be an object';
  for (const k of new Set([...Object.keys(cur), ...Object.keys(nxt)])) {
    if (k === 'permissions') continue;
    if (k === '$schema' && !('$schema' in cur)) continue; // the merge may add $schema to a file that had none
    if (!sameJson(cur[k], nxt[k])) return `draft changes user settings key "${k}"`;
  }
  // A present-but-malformed value is still the user's content: replacing or "repairing" it needs approval.
  if ('permissions' in cur && !isPlainObj(cur.permissions)) {
    return sameJson(cur.permissions, nxt.permissions) ? null : 'draft replaces a malformed user permissions value';
  }
  if ('permissions' in nxt && !isPlainObj(nxt.permissions)) return 'draft permissions value is not an object';
  const cp = isPlainObj(cur.permissions) ? cur.permissions : {};
  const np = isPlainObj(nxt.permissions) ? nxt.permissions : {};
  for (const k of new Set([...Object.keys(cp), ...Object.keys(np)])) {
    if (k === 'allow' || k === 'deny') {
      if (k in cp && !Array.isArray(cp[k])) {
        if (!sameJson(cp[k], np[k])) return `draft replaces a malformed user permissions.${k} value`;
        continue;
      }
      if (k in np && !Array.isArray(np[k])) return `draft permissions.${k} is not an array`;
      const a = cp[k] ?? []; const b = np[k] ?? [];
      if (!sameJson(b.slice(0, a.length), a)) return `draft removes or reorders existing permissions.${k} entries`;
    } else if (!sameJson(cp[k], np[k])) return `draft changes permissions.${k}`;
  }
  return null;
}

/**
 * Reasons that hold beside any other: a changed shared allow lets Claude act without a prompt, an added deny exception
 * cancels the rules before it, and a rule repeated after an exception cancels that exception. A created file (cur null) is
 * compared with an empty one; settingsPreserved never sees it, so a draft that is not JSON gets its reason here.
 */
function permissionReasons(curBuf, draftBuf) {
  const [cur, draft] = [curBuf === null ? {} : parseJson(curBuf), parseJson(draftBuf)];
  if (draft === undefined && curBuf === null) return [DRAFT_NOT_JSON];
  if (cur === undefined || draft === undefined) return [];
  const list = (v, k) => at(v, 'permissions', k);
  const reasons = [];
  if (!sameJson(list(cur, 'allow'), list(draft, 'allow'))) reasons.push('draft changes permissions.allow');
  const [before, after] = [list(cur, 'deny'), list(draft, 'deny')];
  const remaining = Array.isArray(before) ? [...before] : [];
  const added = (Array.isArray(after) ? after : []).filter((r) => {
    const i = remaining.indexOf(r);
    if (i >= 0) remaining.splice(i, 1);
    return i < 0;
  });
  if (added.some(isNegation)) reasons.push('draft adds an exception (!) to permissions.deny');
  if (added.some((r) => Array.isArray(before) && before.includes(r))) reasons.push('draft repeats an entry of permissions.deny');
  return reasons;
}

/**
 * Reasons for installed blocks that the manifest does not vouch for, whatever the draft does with them: commit records
 * the hashes of the whole file again and would forget the edit or the removal. Block ids only, never a hash or text.
 */
function blockReasons(curText, recorded = {}) {
  const { ids, errors } = outsideContent(curText);
  if (errors.length) return []; // onlyAddsBlocks refuses broken markers
  const { hashes } = blockHashes(curText);
  const edited = ids.filter((id) => !hasOwn(recorded, id) || recorded[id] !== hashes[id]);
  const removed = Object.keys(recorded).filter((id) => !ids.includes(id));
  return [
    ...(edited.length ? [`installed managed blocks were edited or are not recorded: ${edited.join(', ')}`] : []),
    ...(removed.length ? [`recorded managed blocks were removed from the installed file: ${removed.join(', ')}`] : []),
  ];
}

/**
 * User content protection. Anything the skill does not own may only GAIN new managed blocks; every other change to it
 * (including replacing a pre-existing file) needs the user's explicit --approve-user-content. So does any write to a
 * file with an edited, unrecorded or removed block; the vault template is exempt, env-keys.mjs merges it itself.
 */
function contentReasons({ target: rel, origin }, curBuf, draftBuf, entry) {
  const reasons = [];
  const curText = curBuf.toString('utf8'); // in-process only; never printed (secret paths included)
  const draft = draftBuf.toString('utf8');
  if (rel === SETTINGS_REL) {
    const why = settingsPreserved(curText, draft);
    if (why) reasons.push(why);
    reasons.push(...permissionReasons(curBuf, draftBuf));
  } else if (rel === POLICY_REL) {
    if (addShippedEntries({ policy: curText, record: entry ?? null, shipped: shippedPolicy() }).edited) reasons.push('the installed policy was edited, or nothing records what setup installed');
  } else if (entry?.ownership === 'full') {
    if (normalizedHash(curText) !== entry.sha256) reasons.push('fully managed file was edited by the user since install');
  } else if (entry?.ownership === 'merged' && !outsideContent(curText).ids.length && !Object.keys(entry.blocks ?? {}).length) {
    // Living doc without installed or recorded blocks, created or already merged by the skill: reviewed through the plan diff.
  } else {
    const why = onlyAddsBlocks(curText, draft);
    if (why) reasons.push(entry ? why : `${why} (pre-existing file the skill does not own)`);
    if (origin === 'draft') reasons.push(...blockReasons(curText, entry?.blocks));
  }
  return reasons;
}

// -------------------------------------------------------- inventory and reads ----
/** Every source in the run, sorted by target. A link anywhere below drafts/ or vault/files/ is refused (exit 2). */
function inventory() {
  const sources = [];
  for (const [origin, segs] of [['draft', ['drafts']], ['vault', ['vault', 'files']]]) {
    const dir = ioTagged([...RUN, ...segs].join('/'), () => runSub(...segs));
    if (!dir) continue;
    const stack = [[dir, []]];
    while (stack.length) {
      const [d, rel] = stack.pop();
      for (const name of ioTagged(toPosix(path.relative(root, d)), () => fs.readdirSync(d))) {
        const full = path.join(d, name);
        const st = ioTagged(toPosix(path.relative(root, full)), () => fs.lstatSync(full));
        if (st.isSymbolicLink()) throw unsafeAt(full, 'link inside run directory rejected');
        if (st.isDirectory()) stack.push([full, [...rel, name]]);
        else sources.push({ target: [...rel, name].join('/'), origin, source: [...segs, ...rel, name].join('/') });
      }
    }
  }
  return sources.sort((a, b) => byTarget(a, b) || (a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0));
}

const TEXT = new TextDecoder('utf-8', { fatal: true });
const isText = (buf) => { if (buf.includes(0)) return false; try { TEXT.decode(buf); return true; } catch { return false; } };
// Judged on the raw bytes: once decoded with replacement characters, two different files can look equal.
const readable = (cur, draft) => isText(draft) && (cur === null || isText(cur));
const notText = (target) => `the installed file or its draft is not UTF-8 text: ${target}; repair the encoding or defer the file`;

const isEnoent = (e) => e && (e.code === 'ENOENT' || /directory missing/.test(e.message));

/** Raw bytes of a run file, or null when absent. Unsafe paths throw; any other read failure is { io }. */
function readRunFile(name) {
  try { return { buf: readInRepo(root, `${RUN_REL}/${name}`) }; } catch (e) {
    if (isUnsafe(e)) throw e;
    if (isEnoent(e)) return { buf: null };
    return { io: `${RUN_REL}/${name}` };
  }
}

/** Raw hash of a project file (null when absent). Unsafe paths throw; any other read failure is { io }. */
function projectHash(rel) {
  const { abs } = ioTagged(rel, () => safeResolve(root, rel));
  try { return { sha: rawFileHash(abs) }; } catch { return { io: rel }; }
}

const runFileSha = (name) => { const r = readRunFile(name); return r.io ? undefined : r.buf === null ? null : sha256(r.buf); };

/** Raw bytes of the installed manifest, or null when absent. */
function manifestBytes() {
  try { return readInRepo(root, MANIFEST_REL); } catch (e) {
    if (isEnoent(e)) return null;
    throw isUnsafe(e) ? e : Object.assign(e, { ioPath: MANIFEST_REL });
  }
}
const shaOf = (buf) => (buf === null ? null : sha256(buf));

/** The prior manifest, validated by the shared reader; { error } when it is not valid (never its body). */
function loadPriorManifest(buf = manifestBytes()) {
  if (buf === null) return { manifest: null, sha: null };
  const value = parseJson(buf);
  if (value === undefined) return { error: { code: 'MANIFEST_INVALID', error: 'MANIFEST_INVALID: invalid manifest' } };
  try { return { manifest: readManifest(value).manifest, sha: sha256(buf) }; } catch (e) {
    if (!Array.isArray(e.issues)) throw e;
    return { error: { code: e.code, error: e.message } };
  }
}

/**
 * The refusal set: the shipped spec plus the installed project policy when present, both through the policy reader.
 * The drafted policy is not part of it. A malformed installed policy fails closed with the reader's own code and message.
 */
function loadRefusalSet(buf = projectBytes(POLICY_REL)) {
  const policies = [spec];
  if (buf !== null) {
    try { policies.push(parseSecurityPolicy(buf.toString('utf8')).policy); } catch (e) {
      if (!(e instanceof Error) || typeof e.code !== 'string' || !e.code.startsWith('POLICY_')) throw e;
      return { error: { code: e.code, error: e.message } };
    }
  }
  return { isSecret: (rel) => policies.some((p) => isSecretPath(rel, p)), sha: shaOf(buf) };
}

// The gates select a control file, a runtime target or a retired tool by exact string, so a name that differs from one only
// by ASCII letter case is refused on every platform. Without a readable catalog no runtime target is known: every name
// below .ai/tools must then be lower case.
const asciiFold = (s) => s.replace(/[A-Z]+/g, (c) => c.toLowerCase());
let protectedCache = null;
function protectedTargets() {
  if (protectedCache) return protectedCache;
  let units = null;
  try { units = readRuntimeUnits(JSON.parse(fs.readFileSync(path.join(SKILL_DIR, 'data', 'runtime-units.json'), 'utf8'))).units.map((u) => u.target); } catch { units = null; }
  protectedCache = { targets: [POLICY_REL, SETTINGS_REL, MANIFEST_REL, ...RETIRED_TOOLS, ...(units || [])], catalogRead: units !== null };
  return protectedCache;
}
function isProtectedAlias(t) {
  const folded = asciiFold(t);
  const { targets, catalogRead } = protectedTargets();
  return targets.some((p) => p !== t && asciiFold(p) === folded) || (!catalogRead && t !== folded && /^\.ai\/tools(?:\/|$)/.test(folded));
}

/**
 * The run area and the lock, which only setup's own functions write, and every name with a component that holds ":" or ends
 * in a dot or a space: Windows tools can reach another file through it.
 */
const isReservedTarget = (t) => /:|[. ](?:\/|$)/.test(t) || /^\.ai\/\.(?:run|setup\.lock)(?:\/|$)/.test(asciiFold(t));

/**
 * The per-target checks that need no body, shared by prepare, the unprepared review and the
 * prepared review, in one order: path safety (throws, exit 2), a reserved name, a case alias of a protected target, the
 * drafted manifest, the common refusal set, write denial and scope, vault eligibility, the target type. Returns
 * { code, error } for a refusal, else { abs, exists }.
 */
function checkSource(s, isSecret, mode) {
  const t = s.target;
  try { validateRepoPath(t); } catch { throw Object.assign(new Error('unsafe target'), { unsafePath: `${RUN_REL}/${s.source}` }); }
  if (isReservedTarget(t)) return { code: 'APPLY_PATH', error: `unsafe path: ${t}` };
  const { abs } = ioTagged(t, () => safeResolve(root, t));
  if (isProtectedAlias(t)) return { code: 'APPLY_PATH', error: `unsafe path: ${t}` };
  if (t === MANIFEST_REL) return { code: 'APPLY_MANIFEST_DRAFT', error: 'the manifest is written by commit, not drafted' };
  if (s.origin === 'draft' && isSecret(t)) {
    return { code: 'APPLY_SECRET_TARGET', error: mode === 'diff' ? `refusing textual diff of secret target: ${t}` : 'agent drafts may not target secret-pattern paths' };
  }
  if (matchesAny(t, WRITE_DENYLIST)) return { code: 'APPLY_WRITE_DENIED', error: `write denied by policy: ${t}` };
  if (!matchesAny(t, WRITE_ALLOWLIST)) return { code: 'APPLY_WRITE_SCOPE', error: `write outside documentation scope: ${t}` };
  // The vault exists only for the permitted root template produced by env-keys.mjs. Nothing else may come from it.
  if (s.origin === 'vault' && !ENV_TEMPLATE_RE.test(t)) return { code: 'APPLY_VAULT_TARGET', error: 'vault files may only target the permitted root template' };
  let st = null;
  try { st = fs.lstatSync(abs); } catch (e) { if (e.code !== 'ENOENT') throw Object.assign(e, { ioPath: t }); }
  if (st && !st.isFile()) return { code: 'APPLY_TARGET_TYPE', error: 'target is not a regular file' };
  return { abs, exists: st !== null };
}

/**
 * The rules for a declared transaction input (structurally valid already): never a case alias of a protected
 * target (the exact names, the manifest included, stay legal), never a reserved name, never in the refusal set, never
 * write-denied, always inside the write scope. Shared by prepare and plan loading.
 */
function declaredInputRefusal(p, isSecret) {
  if (isProtectedAlias(p) || isReservedTarget(p) || isSecret(p)) return { code: 'APPLY_PATH', error: `unsafe path: ${p}` };
  if (matchesAny(p, WRITE_DENYLIST)) return { code: 'APPLY_WRITE_DENIED', error: `write denied by policy: ${p}` };
  if (!matchesAny(p, WRITE_ALLOWLIST)) return { code: 'APPLY_WRITE_SCOPE', error: `write outside documentation scope: ${p}` };
  return null;
}

// The request containers. Values inside them are validated per target by the shared readers.
const REQUEST_SHAPES = {
  'ownership.json': isPlainObj,
  'managed-keys.json': isPlainObj,
  'omissions.json': isPlainObj,
  'manifest-metadata.json': (v) => isPlainObj(v) && Object.keys(v).every((k) => k === 'codexSnippetSha256' || k === 'confirmedPaths')
    && (!hasOwn(v, 'confirmedPaths') || confirmedPathsIssue(v.confirmedPaths) === null)
    && (!hasOwn(v, 'codexSnippetSha256') || (typeof v.codexSnippetSha256 === 'string' && HEX64.test(v.codexSnippetSha256))),
  'transaction-inputs.json': (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'),
};

const ownershipReason = (target) => (target === POLICY_REL ? R_POLICY : target === SETTINGS_REL ? R_SETTINGS : GENERIC_REASON);
const SPECIFIC_FIELDS = ['ownership', 'sha256', 'blocks', 'managed', 'omissions'];
/** The unrelated extension fields of a record: an ownership transition replaces everything else. */
const extensions = (rec) => Object.fromEntries(Object.entries(rec || {}).filter(([k]) => !SPECIFIC_FIELDS.includes(k)));
const appendOnly = (before, after) => {
  const a = before || []; const b = after || [];
  return b.length >= a.length && a.every((x, i) => canonEq(x, b[i]));
};

/**
 * The per-target metadata requests of the three request files, shared by prepare and commit's derivation.
 * `known` holds every drafted target and every recorded one; a declared input never makes a target known. Returns the
 * validated requests and the rejections as [target, code, error], first error per target.
 */
function buildReq(data, known, skip = new Set()) {
  const rejects = [];
  const rejected = new Set(skip);
  const reject = (t, code, error) => { rejects.push([t, code, error]); rejected.add(t); };
  const req = new Map();
  for (const [name, field] of [['ownership.json', 'own'], ['managed-keys.json', 'managed'], ['omissions.json', 'omissions']]) {
    if (!data[name]) continue;
    for (const [t, v] of Object.entries(data[name])) {
      try { validateRepoPath(t); } catch { reject(name, 'APPLY_PATH', `unsafe path: ${t}`); continue; }
      if (!known.has(t)) { reject(t, 'APPLY_METADATA_UNKNOWN', `metadata target is not in this plan or manifest: ${t}`); continue; }
      if (!req.has(t)) req.set(t, {});
      req.get(t)[field] = v;
    }
  }
  for (const [t, q] of [...req].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (rejected.has(t)) continue;
    if (hasOwn(q, 'own') && (!OWNERSHIP_VALUES.has(q.own) || (q.own === 'keys' && !CONTROL_FILES.has(t)))) {
      reject(t, 'APPLY_OWNERSHIP_VALUE', `${t}: invalid ownership "${q.own}"`);
      continue;
    }
    try {
      if (hasOwn(q, 'managed')) q.managed = readManagedMetadata(t, q.managed);
      if (hasOwn(q, 'omissions')) q.omissions = readOmissions(t, q.omissions);
    } catch (e) {
      if (!(e instanceof Error) || typeof e.code !== 'string') throw e;
      reject(t, e.code, e.message);
    }
  }
  return { req, rejects };
}

/**
 * The ONE record derivation of prepare and commit. Automatic records
 * of content writes are bookkeeping, never metadata operations; an explicit change of a recorded record, an omission, or
 * explicit keys ownership of an unchanged unrecorded control file is one file operation per target. Nothing is inferred
 * from current target bytes: it reads no file, uses op.action as classified at prepare, and consults a draft body only
 * for a non-secret write (a secret or vault target gets the fixed merged record without its body being looked at).
 *   ops: [{ target, action, eol, secret, draft }]   req: buildReq's map   skip: targets already rejected
 */
function deriveRecords(priorFiles, ops, req, skip = new Set()) {
  const rejects = [];
  const rejected = new Set(skip);
  const reject = (t, code, error) => { if (!rejected.has(t)) { rejected.add(t); rejects.push([t, code, error]); } };
  const opOf = new Map(ops.map((o) => [o.target, o]));
  const files = { ...priorFiles };
  const fileOps = [];
  const metaReasons = new Map();
  const autoRecord = (t, ownership, outBuf, base, secret) => {
    const ext = extensions(base);
    if (secret) return { ownership: 'merged', note: SECRET_NOTE, ...ext };
    const text = outBuf.toString('utf8');
    if (ownership === 'full') return { ownership, sha256: normalizedHash(text), ...ext };
    if (ownership === 'blocks') return { ownership, blocks: blockHashes(text).hashes, ...ext };
    if (ownership === 'keys') return { ...base, ownership };
    return { ownership: 'merged', ...ext };
  };
  // v2 inference, used only for a written target with no explicit and no prior ownership. A secret target's record is
  // the fixed merged one whatever this returns, so its body is never inspected.
  const infer = (t, outBuf, action, secret) => {
    if (secret) return 'merged';
    const hasBlocks = Object.keys(blockHashes(outBuf.toString('utf8')).hashes).length > 0;
    const living = /^(docs\/|\.ai\/context\/|\.ai\/decisions\/)/.test(t) || t === 'TODO.md' || t === 'README.md';
    if (living && !hasBlocks) return 'merged';
    return hasBlocks ? 'blocks' : action === 'create' ? 'full' : 'merged';
  };
  const targets = [...new Set([...ops.map((o) => o.target), ...req.keys()])].sort();
  for (const t of targets) {
    if (rejected.has(t)) continue;
    const op = opOf.get(t);
    const write = Boolean(op) && op.action !== 'unchanged';
    const q = req.get(t) || {};
    const hasOwnership = hasOwn(q, 'own'); const hasM = hasOwn(q, 'managed'); const hasO = hasOwn(q, 'omissions');
    const prior = hasOwn(priorFiles, t) ? priorFiles[t] : null;
    const outBuf = write && !op.secret ? withEol(op.draft, op.eol) : null;
    const autoOwn = prior ? prior.ownership : write ? infer(t, outBuf, op.action, op.secret) : null;
    const auto = write ? autoRecord(t, autoOwn, outBuf, prior || {}, op.secret) : prior;
    if (!hasOwnership && !hasM && !hasO) { if (auto) files[t] = auto; continue; }

    const resulting = hasOwnership ? q.own : autoOwn;
    if ((hasM || hasO) && resulting !== 'keys') { reject(t, 'APPLY_METADATA_OWNERSHIP', `managed or omission metadata requires keys ownership: ${t}`); continue; }
    // Without a content write, the only supported ownership change is an approved move of a control file into keys.
    // Generic re-baselining of an unchanged file, and leaving keys without a write, are not supported.
    if (hasOwnership && !write && q.own !== (prior ? prior.ownership : null) && q.own !== 'keys') {
      reject(t, 'APPLY_METADATA_TARGET', `metadata-only adoption is not supported for ${t}`);
      continue;
    }
    let after;
    if (resulting === 'keys') {
      const kept = prior && prior.ownership === 'keys' ? prior : null;
      let managed;
      // A settings request patches its present fields; a policy request is a complete container and replaces it.
      if (hasM) managed = t === SETTINGS_REL ? { ...(kept ? kept.managed : {}), ...q.managed } : q.managed;
      else if (kept) managed = kept.managed;
      else if (t === SETTINGS_REL) managed = {};
      else { reject(t, 'APPLY_METADATA_REQUIRED', `policy keys ownership requires complete managed metadata: ${t}`); continue; }
      let omissions = kept && hasOwn(kept, 'omissions') ? kept.omissions : undefined;
      if (hasO && Object.keys(q.omissions).length) omissions = { ...(omissions || {}), ...q.omissions };
      after = { ...extensions(prior), ownership: 'keys', managed, ...(omissions !== undefined ? { omissions } : {}) };
    } else {
      after = write ? autoRecord(t, resulting, outBuf, prior || {}, op.secret) : prior;
    }
    files[t] = after;

    let reasons = null;
    if (prior) {
      if (!canonEq(after, auto)) {
        reasons = [];
        let changed = after.ownership !== prior.ownership;
        if (!changed && after.ownership === 'keys') {
          changed = t === SETTINGS_REL
            ? ['permissions.allow', 'permissions.deny', 'hooks'].some((f) => !appendOnly(prior.managed[f], after.managed[f]))
            : prior.managed.schema !== after.managed.schema || !appendOnly(prior.managed.patterns, after.managed.patterns);
        }
        if (changed) reasons.push(ownershipReason(t));
        if (!canonEq(prior.omissions, after.omissions)) reasons.push(R_OMIT);
      }
    } else if (!write) {
      reasons = [ownershipReason(t), ...(after.omissions !== undefined ? [R_OMIT] : [])];
    } else if (after.omissions !== undefined) {
      reasons = [R_OMIT]; // an omission always needs approval, also as initial metadata of a written target
    }
    if (reasons) {
      fileOps.push({ kind: 'file', target: t, before: prior, after, requiresApproval: reasons.length > 0, reasons });
      if (reasons.length) metaReasons.set(t, reasons);
    }
  }
  return { files, fileOps, metaReasons, rejects };
}

/**
 * The manifest to write: prior extension fields, the derived records, the plan's headers. Written only
 * when there is real work; a genuine no-op leaves every manifest byte alone. One manifest operation only for a
 * changed snippet hash of an existing manifest or changed confirmed paths. Shared by prepare and commit.
 */
function buildManifest({ prior, files, fileOps, writes, snippet, confirmed, mode, agents, head, version }) {
  const manifestChange = (Boolean(prior) && snippet !== undefined && snippet !== prior.codexSnippetSha256)
    || (confirmed !== undefined && !canonEq(confirmed, prior?.confirmedPaths ?? {}));
  const metadataOps = [...fileOps];
  let manifestAfter = null;
  if (writes || metadataOps.length || manifestChange) {
    const known = ['schema', 'skill', 'skillVersion', 'mode', 'agents', 'sourceCommit', 'files'];
    const extra = Object.fromEntries(Object.entries(prior || {}).filter(([k]) => !known.includes(k)));
    manifestAfter = {
      schema: 3, skill: 'project-setup', skillVersion: version, mode, agents, sourceCommit: head,
      ...extra, ...(snippet !== undefined ? { codexSnippetSha256: snippet } : {}), ...(confirmed !== undefined ? { confirmedPaths: confirmed } : {}), files: Object.fromEntries(Object.keys(files).sort().map((k) => [k, files[k]])),
    };
    const headerOf = (m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== 'files'));
    if (manifestChange) metadataOps.push({ kind: 'manifest', target: MANIFEST_REL, before: prior ? headerOf(prior) : null, after: headerOf(manifestAfter), requiresApproval: false, reasons: [] });
  }
  return { manifestAfter, metadataOps };
}

// --------------------------------------------------------- security checks ----
// A refusal: { target, code, error }, carried to the prepare entry, the diff failure or the commit failure.
const c3Fail = (target, code, error) => Object.assign(new Error(error), { c3: { target, code, error } });
const stripBom = (buf) => buf.toString('utf8').replace(/^\uFEFF/, '');
const parseJson = (buf) => { try { return JSON.parse(stripBom(buf)); } catch { return undefined; } };
const at = (v, ...ks) => ks.reduce((o, k) => (isPlainObj(o) && hasOwn(o, k) ? o[k] : undefined), v);
const mismatch = (t) => c3Fail(t, 'MIGRATION_OUTPUT_MISMATCH', `MIGRATION_OUTPUT_MISMATCH: ${t} is not the computed result of the update; run merge-claude-settings.mjs in a new run`);

/** The bytes of a project file (null when absent). A link is unsafe (exit 2); another read failure is tagged I/O. */
function projectBytes(rel) {
  const { abs } = ioTagged(rel, () => safeResolve(root, rel));
  try { return fs.readFileSync(abs); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw Object.assign(new Error(`cannot read ${rel}`), { ioPath: rel });
  }
}
function targetExists(rel) {
  const { abs } = ioTagged(rel, () => safeResolve(root, rel));
  try { fs.lstatSync(abs); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw Object.assign(e, { ioPath: rel }); }
}

/**
 * The trusted runtime-unit catalog with its source bytes, by target (skill files are trusted, not transaction-bound).
 * `order` keeps the catalog file position for the complete-unit check (first offender in file order).
 */
let catalogCache = null;
function loadCatalog() {
  if (catalogCache) return catalogCache;
  const bad = () => c3Fail(CATALOG_REL, 'TOOL_CATALOG', 'TOOL_CATALOG: invalid runtime unit catalog');
  let units;
  try { units = readRuntimeUnits(JSON.parse(fs.readFileSync(path.join(SKILL_DIR, 'data', 'runtime-units.json'), 'utf8'))).units; } catch { throw bad(); }
  catalogCache = units.map((u, order) => {
    let src;
    try { src = fs.readFileSync(path.join(SKILL_DIR, ...u.source.split('/'))); } catch { throw bad(); }
    return { ...u, src, order };
  }).sort(byTarget);
  return catalogCache;
}

/**
 * In every plan that creates or modifies the policy or a catalog runtime target (or an alias of one that the policy matcher knows), every catalog
 * member must end equal to its CURRENT trusted source by the normalized hash. Without it a plan could leave a reader beside
 * a policy that it was not reviewed with. Members in catalog file order. An alias op must itself be trusted and never stands
 * in for its canonical member. The canonical candidate is its op (an unchanged op is judged by its installed bytes), else
 * an installed target with a bound role: the role is checked first and a protected target is never read. Labels, claimed
 * hashes and plan hashes are never consulted. Throws the TOOL_UNIT_UNREVIEWED refusal.
 *   draftOf(op), curOf(op)  the bound draft and installed bytes        read(t)  as for checkSecurityUpdate
 */
function checkCompleteUnit(ops, { draftOf, curOf, read, isSecret }) {
  if (!ops.length) return;
  const units = [...loadCatalog()].sort((a, b) => a.order - b.order);
  const matchers = units.map((u) => {
    const policy = { schema: 2, patterns: [{ anchor: 'root', glob: u.target }], projectPatterns: [] };
    try { matchesPolicyPath(u.target, policy); } catch { throw c3Fail(CATALOG_REL, 'TOOL_CATALOG', 'TOOL_CATALOG: invalid runtime unit catalog'); }
    return (t) => matchesPolicyPath(t, policy);
  });
  const unitOps = units.map((u, i) => ops.filter((o) => matchers[i](o.target)));
  if (![...unitOps.flat(), ...ops.filter((o) => o.target === POLICY_REL)].some((o) => o.action !== 'unchanged')) return;
  const trusted = (u, buf) => buf !== null && normalizedHash(buf) === normalizedHash(u.src);
  units.forEach((u, i) => {
    const refuse = () => c3Fail(u.target, 'TOOL_UNIT_UNREVIEWED', `TOOL_UNIT_UNREVIEWED: reviewed tool bytes required: ${u.target}`);
    for (const o of unitOps[i]) if (o.target !== u.target && !trusted(u, draftOf(o))) throw refuse();
    const op = unitOps[i].find((o) => o.target === u.target);
    if (op) { if (!trusted(u, op.action === 'unchanged' ? curOf(op) : draftOf(op))) throw refuse(); return; }
    const buf = isSecret(u.target) ? undefined : read(u.target);
    if (buf === undefined || !trusted(u, buf)) throw refuse();
  });
}

/**
 * A plan with any catalog runtime content target writes the runtime units first (the security-policy helper,
 * other helpers sorted, entrypoints sorted), then the other content targets in target order, the policy last; the
 * manifest stays last. Any other plan, a policy-only one included, keeps its order.
 */
function runtimeOrder(ops, units) {
  const unit = new Map(units.map((u) => [u.target, u]));
  if (!ops.some((o) => unit.has(o.target))) return ops;
  const rank = (o) => { const u = unit.get(o.target); return u ? (u.target === HELPER_REL ? 0 : u.role === 'helper' ? 1 : 2) : o.target === POLICY_REL ? 4 : 3; };
  return [...ops].sort((a, b) => rank(a) - rank(b) || byTarget(a, b));
}

/**
 * The bytes that the prepared review and commit judge and show, read again and compared (absence included) with the bound
 * hash before anything decodes them. A replacement since bindingDrift is drift, never a verdict on bytes nobody bound.
 */
function boundCur(o, row = { target: o.target, what: DRIFT.target }) {
  const buf = projectBytes(o.target);
  if (shaOf(buf) !== o.preRawSha) failDrift(row);
  return buf;
}
function boundRunFile(name, sha, row) {
  const r = readRunFile(name);
  if (r.io) throw Object.assign(new Error('unreadable run file'), { ioPath: r.io });
  if (shaOf(r.buf) !== sha) failDrift(row);
  return r.buf;
}
const boundDraft = (o) => boundRunFile(o.source, o.sourceSha256, { target: o.target, what: DRIFT.source });
/** A reader of the plan's inputs; undefined for a file that the plan does not bind. */
const boundInput = (plan) => (t) => { const i = plan.inputs.find((x) => x.target === t); return i && boundCur(i, inputDrift(plan, t)); };
/** The records after the plan; a plan that writes no manifest keeps the installed ones. */
const recordsAfter = (plan, prior) => (plan.manifestAfter ?? prior)?.files ?? {};

/**
 * The one check of the policy, the denies and their records, for prepare, both reviews and commit. It runs when the plan
 * touches any of them, and compares what commit will install with the one result that securityUpdate computes from the
 * installed files, the manifest and the shipped policy. No approval bypasses it. Returns the lists that the review prints, or
 * null when the plan has nothing to do with them.
 *   ops        the content operations with their bound cur and draft bytes
 *   read(t)    the bytes of a file without an operation: null when absent, undefined when the run does not bind it
 *   after      the resulting manifest records          prior    the installed manifest or null
 *   requested  the requested snippet hash or undefined
 */
function checkSecurityUpdate({ ops, read, after, prior, requested }) {
  const files = prior?.files ?? {};
  const opOf = (t) => ops.find((o) => o.target === t);
  const isWritten = (t) => (opOf(t)?.action ?? 'unchanged') !== 'unchanged';
  const denyOf = (v) => { const deny = at(v, 'permissions', 'deny'); return Array.isArray(deny) ? deny : []; };
  const lists = (records) => {
    const settings = keysRecord(records[SETTINGS_REL]);
    return [settings?.managed['permissions.deny'] ?? [], settings?.managed.heldBack ?? [], settings?.omissions?.['permissions.deny'] ?? []];
  };
  const managed = lists(files).slice(0, 2).flat();
  const settingsOp = opOf(SETTINGS_REL);
  let settings = settingsOp?.cur ? parseJson(settingsOp.cur) : undefined;
  const settingsDraft = isWritten(SETTINGS_REL) ? parseJson(settingsOp.draft) : undefined;
  const moved = isWritten(SETTINGS_REL) && managed.some((r) => denyOf(settings).includes(r) !== denyOf(settingsDraft).includes(r));
  if (!isWritten(POLICY_REL) && requested === undefined && !moved && canonEq([files[POLICY_REL] ?? null, lists(files)], [after[POLICY_REL] ?? null, lists(after)])) return null;

  const installed = (t) => (opOf(t) ? opOf(t).cur : read(t));
  const settingsBuf = installed(SETTINGS_REL);
  if (settingsBuf === undefined) throw mismatch(SETTINGS_REL); // not bound: never read
  if (!settingsOp && settingsBuf !== null) settings = parseJson(settingsBuf);
  if (settingsBuf !== null && settings === undefined) throw c3Fail(SETTINGS_REL, 'DENY_SETTINGS', 'DENY_SETTINGS: settings permissions must contain string arrays');
  const policy = installed(POLICY_REL)?.toString('utf8') ?? null;
  let results;
  try {
    results = [false, true].map((overrideUserExceptions) => securityUpdate({ policy, settings, files, shipped: shippedPolicy(), overrideUserExceptions }));
  } catch (e) {
    if (typeof e?.code !== 'string') throw e;
    throw c3Fail(e.code === 'DENY_SETTINGS' ? SETTINGS_REL : POLICY_REL, e.code, e.message);
  }

  const [{ policy: computed, managed: entries, codexSnippetSha256 }] = results;
  const policyBuf = isWritten(POLICY_REL) ? opOf(POLICY_REL).draft : installed(POLICY_REL);
  if (policyBuf === null || normalizeText(policyBuf) !== normalizeText(computed)) throw mismatch(POLICY_REL);
  const record = after[POLICY_REL];
  const before = files[POLICY_REL];
  const kind = before?.ownership ?? (policy === null ? 'full' : 'merged');
  if (!canonEq(record?.omissions ?? null, before?.omissions ?? null) || !(isWritten(POLICY_REL)
    ? record?.ownership === kind && (kind !== 'full' || record.sha256 === normalizedHash(computed)) && (kind !== 'keys' || canonEq(record.managed, entries))
    : canonEq(record ?? null, before ?? null))) throw mismatch(POLICY_REL);

  const deny = denyOf(isWritten(SETTINGS_REL) ? settingsDraft : settings);
  const update = results.find((r) => canonEq([deny, lists(after)], [
    r.deny.settings.permissions?.deny ?? [], [r.deny.managed['permissions.deny'], r.deny.managed.heldBack, lists(files)[2]],
  ]));
  if (!update) throw mismatch(SETTINGS_REL);
  if ((requested ?? prior?.codexSnippetSha256) !== codexSnippetSha256) throw mismatch('manifest-metadata.json');

  const { added, omitted, ownerDeleted, coveredByProject, unchanged } = update;
  const { report } = update.deny;
  return {
    policy: { added, omitted, ownerDeleted, coveredByProject, unchanged },
    deny: { added: report.added, heldBack: report.heldBack, conflicts: report.conflicts, ownerDeleted: report.ownerDeleted, alreadyPresent: report.alreadyPresent.length, retained: report.retained.length },
    codexSnippetSha256,
  };
}

/** env-keys.mjs's record of one merge: { buf, hashes }; hashes is null when the record is absent or malformed. */
function readTemplateRecord() {
  const r = readRunFile(TEMPLATE_RECORD);
  if (r.io) throw Object.assign(new Error('unreadable template record'), { ioPath: r.io });
  const v = r.buf === null ? undefined : parseJson(r.buf);
  const valid = isPlainObj(v) && v.schema === 1 && [v.templateSha256, v.stagedSha256].every((x) => typeof x === 'string' && HEX64.test(x));
  return { buf: r.buf, hashes: valid ? v : null };
}
/** true when both raw hashes are the recorded ones: the merge read these installed bytes and staged these. */
const templateMatches = (record, installedSha, stagedSha) => record.hashes !== null
  && record.hashes.templateSha256 === installedSha && record.hashes.stagedSha256 === stagedSha;
/** What commit does with .ai/manifest.json, which is no drafted file and so no entry of the file list. */
const manifestAction = (after, priorSha) => ({
  target: MANIFEST_REL,
  action: after === null || sha256(manifestJson(after)) === priorSha ? 'unchanged' : priorSha === null ? 'create' : 'modify',
});
const manifestJson = (after) => Buffer.from(JSON.stringify(after, null, 2) + '\n');
const isTemplateOp = (o) => o.origin === 'vault' && ENV_TEMPLATE_RE.test(o.target);

function readableVersion() {
  return skillVersion() ?? failCode('APPLY_SKILL_VERSION', VERSION_UNREADABLE, 3);
}

/**
 * Validates and evaluates one run: inventory, refusal set, requests, per-target checks, then (only when no request is
 * malformed) the target and source bodies, the content operations and the metadata operations. Shared by prepare and
 * by the unprepared review, so both refuse the same things. Returns { entries } when anything is rejected, one entry
 * per affected target (first error wins: structural and request errors precede approval errors).
 *   mode "prepare": approvals are evaluated and declared inputs are hashed.
 *   mode "diff":    nothing is approved; the secret refusal has its review wording.
 */
function analyze(mode, approvals = new Set()) {
  const entries = new Map();
  let stop = false;
  const reject = (target, code, error, extra = {}) => { if (!entries.has(target)) entries.set(target, { target, code, error, ...extra }); };
  const rejectRequest = (...a) => { stop = true; reject(...a); };
  const ioReject = (target, ioPath) => reject(target, 'APPLY_INPUT_IO', `cannot read transaction input: ${ioPath}`, { ioPath });
  const done = () => ({ entries: [...entries.values()].sort(byTarget) });

  // Before any project file: a skill without a version cannot be compared with the project and would record a bad one.
  const running = readableVersion();
  if (compareVersions(running, running) === null) failCode('APPLY_SKILL_VERSION', 'the VERSION of this skill is not a version: install the skill again', 3);
  const sources = inventory();
  const priorState = loadPriorManifest();
  if (priorState.error) { reject(MANIFEST_REL, priorState.error.code, priorState.error.error, { control: true }); return done(); }
  const older = priorState.manifest && recordedVersionIssue(priorState.manifest.skillVersion, running);
  if (older) { reject(MANIFEST_REL, 'APPLY_SKILL_OLDER', older, { control: true }); return done(); }
  const priorFiles = priorState.manifest ? priorState.manifest.files : {};
  const refusal = loadRefusalSet();
  if (refusal.error) { reject(POLICY_REL, refusal.error.code, refusal.error.error, { control: true }); return done(); }
  if (policyMissing(priorState.manifest, refusal.sha)) { reject(POLICY_REL, 'APPLY_POLICY_MISSING', POLICY_MISSING, { control: true }); return done(); }
  const { isSecret } = refusal;

  // Request files: presence and raw bytes are bound; a parse error never echoes the bytes or the parser.
  const requests = {};
  for (const [name] of REQUESTS) {
    const r = readRunFile(name);
    requests[name] = { sha: null, data: null };
    if (r.io) { stop = true; ioReject(name, r.io); continue; }
    if (r.buf === null) continue;
    let data;
    try { data = JSON.parse(r.buf.toString('utf8').replace(/^\uFEFF/, '')); } catch { rejectRequest(name, 'APPLY_INPUT_JSON', `invalid JSON: ${name}`); continue; }
    if (!REQUEST_SHAPES[name](data)) { rejectRequest(name, 'APPLY_INPUT_SHAPE', `invalid run metadata shape: ${name}`); continue; }
    requests[name] = { sha: sha256(r.buf), data };
  }

  // Sources: every check that needs no body, before any body is read.
  const count = new Map();
  for (const s of sources) count.set(s.target, (count.get(s.target) || 0) + 1);
  for (const s of sources) {
    const t = s.target;
    if (count.get(t) > 1) { reject(t, 'APPLY_DUPLICATE_TARGET', 'target appears in both drafts and vault'); continue; }
    const c = checkSource(s, isSecret, mode);
    if (c.code) { reject(t, c.code, c.error); continue; }
    s.abs = c.abs;
    s.exists = c.exists;
  }

  // Metadata requests per target. Every drafted target counts as known, including rejected ones, so one rejection
  // never cascades into misleading errors; a declared input never makes a target known.
  const known = new Set([...sources.map((s) => s.target), ...Object.keys(priorFiles)]);
  const reqData = Object.fromEntries(REQUESTS.map(([name]) => [name, requests[name].data]));
  const { req, rejects: reqRejects } = buildReq(reqData, known, new Set(entries.keys()));
  for (const [t, code, error] of reqRejects) rejectRequest(t, code, error);

  // Declared inputs: unique, structurally valid paths in the documentation/configuration scope; never a secret or
  // run-internal path. Their hashes are computed here, never taken from the caller.
  const declared = [];
  const inputs = requests['transaction-inputs.json'].data;
  if (inputs) {
    const seen = new Set();
    for (const p of inputs) {
      const IN = 'transaction-inputs.json';
      try { validateRepoPath(p); } catch { rejectRequest(IN, 'APPLY_PATH', `unsafe path: ${p}`); continue; }
      if (seen.has(p)) { rejectRequest(IN, 'APPLY_INPUT_SHAPE', `invalid run metadata shape: ${IN}`); continue; }
      seen.add(p);
      const refused = declaredInputRefusal(p, isSecret);
      if (refused) { rejectRequest(p, refused.code, refused.error); continue; }
      if (p !== MANIFEST_REL) declared.push(p); // the manifest is bound by its own precondition
    }
  }
  // Malformed requests stop here: no project body is read for a run whose approval inputs are not even well formed.
  if (stop) return done();

  // Bodies and content operations.
  const dirty = mode === 'prepare' ? dirtyPaths() : new Set();
  const ops = [];
  let templateRecordSha = null;
  for (const s of sources) {
    const t = s.target;
    if (entries.has(t) || !s.abs) continue;
    let cur = null;
    if (s.exists) { try { cur = fs.readFileSync(s.abs); } catch { ioReject(t, t); continue; } }
    let draft;
    try { draft = readInRepo(root, `${RUN_REL}/${s.source}`); } catch (e) { if (isUnsafe(e)) throw e; ioReject(t, `${RUN_REL}/${s.source}`); continue; }
    if (!readable(cur, draft)) { reject(t, 'APPLY_DIFF_TEXT', notText(t)); continue; }
    if (isTemplateOp(s)) {
      // The draft replaces the whole template, so it must come from a merge of exactly the installed bytes.
      const record = readTemplateRecord();
      if (!templateMatches(record, cur === null ? null : sha256(cur), sha256(draft))) { reject(t, 'APPLY_TEMPLATE_STALE', TEMPLATE_STALE); continue; }
      templateRecordSha = sha256(record.buf);
    }
    const secret = isSecret(t);
    const action = cur === null ? 'create' : normalizeText(cur) === normalizeText(draft) ? 'unchanged' : 'modify';
    const reasons = action === 'modify' ? contentReasons(s, cur, draft, priorFiles[t])
      : action === 'create' && s.origin === 'draft' && hasOwn(priorFiles, t) ? ['recorded file is missing from the project'] : [];
    if (t === SETTINGS_REL && action === 'create') reasons.push(...permissionReasons(null, draft));
    ops.push({
      target: t,
      origin: s.origin,
      source: s.source,
      sourceSha256: sha256(draft),
      action,
      preRawSha: cur === null ? null : sha256(cur),
      eol: cur !== null ? detectEol(cur.toString('utf8')) : '\n',
      linesBefore: cur !== null && !secret ? lineCount(cur.toString('utf8')) : null,
      linesAfter: s.origin === 'vault' ? null : lineCount(draft.toString('utf8')),
      uncommittedUserChanges: dirty.has(t),
      userContentChange: reasons.length > 0,
      userContentReasons: reasons,
      cur, draft, secret, // in-process only; stripped before the plan is written
    });
  }

  // Manifest records: the one derivation commit repeats.
  const derived = deriveRecords(priorFiles, ops, req, new Set(entries.keys()));
  for (const [t, code, error] of derived.rejects) reject(t, code, error);
  const { files, fileOps, metaReasons } = derived;

  // After the structural checks and before approvals: the computed update, the complete tool unit and the runtime-first
  // operation order. A refusal stops here, before any approval is evaluated.
  let security = null;
  let ordered = ops;
  const judged = new Map(); // the hash of each input without an operation, from the bytes that the checks judged
  if (!entries.size) {
    try {
      const read = (t) => {
        if (t !== POLICY_REL && !declared.includes(t)) return undefined;
        const buf = projectBytes(t);
        judged.set(t, shaOf(buf));
        return buf;
      };
      security = checkSecurityUpdate({
        ops, read, after: files, prior: priorState.manifest,
        requested: reqData['manifest-metadata.json']?.codexSnippetSha256,
      });
      checkCompleteUnit(ops, { draftOf: (o) => o.draft, curOf: (o) => o.cur, read, isSecret });
      if (mode === 'prepare' && ops.length) ordered = runtimeOrder(ops, loadCatalog());
    } catch (e) {
      if (!e || !e.c3) throw e;
      reject(e.c3.target, e.c3.code, e.c3.error, { control: true });
      return done();
    }
  }

  // No source check saw a metadata target without a content operation, and its file is hashed below.
  for (const { target: t } of fileOps) {
    if (!ops.some((o) => o.target === t) && isSecret(t)) reject(t, 'APPLY_SECRET_TARGET', 'metadata changes may not target secret-pattern paths');
  }

  // Approvals: one path approval covers content and metadata reasons; anything else is refused by name.
  if (mode === 'prepare') {
    const need = new Map();
    for (const o of ops) if (o.userContentChange && !entries.has(o.target)) need.set(o.target, { content: o.userContentReasons, meta: [] });
    for (const [t, reasons] of metaReasons) if (!entries.has(t)) need.set(t, { content: need.get(t)?.content || [], meta: reasons });
    const rejectedBefore = new Set(entries.keys());
    for (const a of approvals) if (!need.has(a) && !rejectedBefore.has(a)) reject(a, 'APPLY_APPROVAL_UNRELATED', '--approve-user-content names files that do not need it; refusing broad approvals');
    for (const [t, { content, meta }] of need) {
      if (approvals.has(t)) continue;
      const error = content.length
        ? `${[...content, ...meta].join('; ')}. Show the diff; re-run prepare with --approve-user-content ${t} only after the user approves it`
        : `metadata changes require --approve-user-content ${t}`;
      reject(t, 'APPLY_APPROVAL_REQUIRED', error);
    }
  }
  if (entries.size) return done();

  // Bound inputs: every content target, every file metadata target, declared inputs and the installed policy.
  const bound = new Map();
  if (mode === 'prepare') {
    for (const o of ops) bound.set(o.target, o.preRawSha);
    if (!bound.has(POLICY_REL)) bound.set(POLICY_REL, refusal.sha);
    for (const t of [...fileOps.map((m) => m.target), ...declared]) {
      if (bound.has(t)) continue;
      const h = judged.has(t) ? { sha: judged.get(t) } : projectHash(t);
      if (h.io) ioReject(t, h.io); else bound.set(t, h.sha);
    }
    if (entries.size) return done();
  }
  return { entries: [], ops: ordered, fileOps, files, prior: priorState.manifest, priorSha: priorState.sha, requests, sources, bound, isSecret, security, templateRecordSha, version: running };
}

// ------------------------------------------------------------- plan reading ----
const isHexOrNull = (v) => v === null || (typeof v === 'string' && HEX64.test(v));
const isStrArr = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isRepoPath = (v) => { try { validateRepoPath(v); return true; } catch { return false; } };
const validOp = (o) => isPlainObj(o) && isRepoPath(o.target) && (o.origin === 'draft' || o.origin === 'vault')
  && o.source === `${o.origin === 'vault' ? 'vault/files' : 'drafts'}/${o.target}` && typeof o.sourceSha256 === 'string' && HEX64.test(o.sourceSha256)
  && ['create', 'modify', 'unchanged'].includes(o.action) && isHexOrNull(o.preRawSha) && (o.eol === '\n' || o.eol === '\r\n')
  && (o.action === 'create') === (o.preRawSha === null); // the review and commit trust the action
const validMetaOp = (m) => isPlainObj(m) && (m.kind === 'file' ? isRepoPath(m.target) : m.kind === 'manifest' && m.target === MANIFEST_REL)
  && (m.before === null || isPlainObj(m.before)) && isPlainObj(m.after) && typeof m.requiresApproval === 'boolean' && isStrArr(m.reasons);
function validPlan(p) {
  if (typeof p.runId !== 'string' || typeof p.mode !== 'string' || !isStrArr(p.agents) || typeof p.skillVersion !== 'string') return false;
  if (!(p.head === null || typeof p.head === 'string') || !isHexOrNull(p.manifestPreRawSha)) return false;
  if (!isPlainObj(p.metadata) || !REQUESTS.every(([, k]) => hasOwn(p.metadata, k) && isHexOrNull(p.metadata[`${k}Sha256`]))) return false;
  if (!Array.isArray(p.ops) || !p.ops.every(validOp) || !Array.isArray(p.metadataOps) || !p.metadataOps.every(validMetaOp)) return false;
  if (!Array.isArray(p.inputs) || !p.inputs.every((i) => isPlainObj(i) && isRepoPath(i.target) && isHexOrNull(i.preRawSha))) return false;
  if (!Array.isArray(p.sourceInventory) || !p.sourceInventory.every((s) => isPlainObj(s) && isRepoPath(s.target) && (s.origin === 'draft' || s.origin === 'vault'))) return false;
  // Work and the manifest to write go together: a plan with work always carries the exact manifest.
  const work = p.ops.some((o) => o.action !== 'unchanged') || p.metadataOps.length > 0;
  if (work !== (p.manifestAfter !== null)) return false;
  if (p.manifestAfter !== null) { try { if (readManifest(p.manifestAfter).sourceSchema !== 3) return false; } catch { return false; } }
  // A staged template and the binding of its merge record go together.
  if (p.ops.some(isTemplateOp) !== hasOwn(p, 'templateRecordSha256')) return false;
  if (hasOwn(p, 'templateRecordSha256') && !(typeof p.templateRecordSha256 === 'string' && HEX64.test(p.templateRecordSha256))) return false;
  return true;
}
/** A plan of another format is APPLY_PLAN_SCHEMA, a malformed one APPLY_PLAN_INVALID (exit 1); another run's is exit 4. */
function loadPlan(buf) {
  let plan;
  try { plan = JSON.parse(buf.toString('utf8')); } catch { failCode('APPLY_PLAN_INVALID', PLAN_INVALID, 1); }
  if (!isPlainObj(plan)) failCode('APPLY_PLAN_INVALID', PLAN_INVALID, 1);
  if (plan.planSchema !== 2) failCode('APPLY_PLAN_SCHEMA', 'unsupported prepared plan; run prepare again', 1);
  if (!validPlan(plan) || !validBindings(plan)) failCode('APPLY_PLAN_INVALID', PLAN_INVALID, 1);
  if (plan.runId !== runId) fail('plan belongs to another run', 4);
  return plan;
}

// The refusal set for plan checks, from the bytes that checkControls compared with the plan.
let planRefusal = null;

/**
 * plan.json is run-local, and diff (unlike commit) knows no approved hash, so the
 * bindings it names are checked before any of them is hashed. Every embedded request value passes the reader prepare
 * used on it; inputs are unique; a content op is bound with its own preRawSha; a file metadata op targets a content op
 * or a control file; and the input targets are exactly what prepare binds: content and file-metadata targets, the
 * installed policy, and the declared inputs other than the manifest. Reads nothing; checkControls adds the policy.
 */
function validBindings(plan) {
  const md = plan.metadata;
  for (const [name, k] of REQUESTS) {
    const v = md[k];
    if ((md[`${k}Sha256`] === null) !== (v === null)) return false;
    if (v !== null && !REQUEST_SHAPES[name](v)) return false;
  }
  try {
    for (const [t, v] of Object.entries(md.ownership || {})) {
      if (!isRepoPath(t) || !OWNERSHIP_VALUES.has(v) || (v === 'keys' && !CONTROL_FILES.has(t))) return false;
    }
    for (const [t, v] of Object.entries(md.managedKeys || {})) { if (!isRepoPath(t)) return false; readManagedMetadata(t, v); }
    for (const [t, v] of Object.entries(md.omissions || {})) { if (!isRepoPath(t)) return false; readOmissions(t, v); }
  } catch (e) {
    if (e instanceof Error && typeof e.code === 'string') return false;
    throw e;
  }
  const declared = md.transactionInputs || [];
  if (new Set(declared).size !== declared.length || !declared.every((p) => isRepoPath(p) && !declaredInputRefusal(p, () => false))) return false;

  const bound = new Map();
  for (const i of plan.inputs) { if (bound.has(i.target)) return false; bound.set(i.target, i.preRawSha); }
  const fileTargets = plan.metadataOps.filter((m) => m.kind === 'file').map((m) => m.target);
  for (const o of plan.ops) if (!bound.has(o.target) || bound.get(o.target) !== o.preRawSha) return false;
  const opTargets = new Set(plan.ops.map((o) => o.target));
  if (!fileTargets.every((t) => opTargets.has(t) || CONTROL_FILES.has(t))) return false;
  const expected = new Set([...opTargets, ...fileTargets, POLICY_REL, ...declared.filter((p) => p !== MANIFEST_REL)]);
  return bound.size === expected.size && [...expected].every((t) => bound.has(t));
}

/** The drift row of one bound input: a target of the plan or a declared input. */
const inputDrift = (plan, target) => ({
  target, what: [...plan.ops, ...plan.metadataOps].some((o) => o.target === target) ? DRIFT.target : DRIFT.input,
});

/**
 * Rechecks every binding of a prepared plan and returns the drift rows, in category order: the source
 * inventory, targets and inputs by target, source bodies by target, request files in file order, the manifest. A link
 * or junction throws instead (exit 2 before any drift report). Shared by diff and commit.
 */
function bindingDrift(plan) {
  const rows = [];
  const key = (s) => `${s.origin}\0${s.target}`;
  const now = inventory();
  const present = new Set(now.map(key));
  if (!sameJson(now.map(key).sort(), plan.sourceInventory.map(key).sort())) rows.push({ target: RUN_REL, what: DRIFT.inventory });
  for (const input of [...plan.inputs].sort(byTarget)) {
    const h = projectHash(input.target);
    if (h.io || h.sha !== input.preRawSha) rows.push(inputDrift(plan, input.target));
  }
  for (const op of [...plan.ops].sort(byTarget)) {
    if (!present.has(key(op))) continue; // a removed source is reported once, by the inventory row
    const r = readRunFile(op.source);
    if (r.io || r.buf === null || sha256(r.buf) !== op.sourceSha256) rows.push({ target: op.target, what: DRIFT.source });
  }
  const template = plan.ops.find(isTemplateOp);
  if (template) {
    const record = readTemplateRecord();
    if (record.buf === null || sha256(record.buf) !== plan.templateRecordSha256) rows.push({ target: TEMPLATE_RECORD, what: DRIFT.record });
    // Both raw hashes again, from disk: the hashes in the plan's own operation are no proof of what the merge read.
    else if (!rows.some((r) => r.target === template.target) && !templateMatches(record, projectHash(template.target).sha, runFileSha(template.source))) {
      rows.push({ target: template.target, what: DRIFT.template });
    }
  }
  for (const [name, k] of REQUESTS) if (runFileSha(name) !== plan.metadata[`${k}Sha256`]) rows.push({ target: name, what: DRIFT.request });
  const m = projectHash(MANIFEST_REL);
  if (m.io || m.sha !== plan.manifestPreRawSha) rows.push({ target: MANIFEST_REL, what: DRIFT.manifest });
  return rows;
}

/**
 * Shared by the prepared review and commit, before any other project file or draft is opened: the policy and the manifest
 * must be the ones the plan is bound to, because only then does the installed policy say what is protected. One read gives
 * the hash and the content of each. Then no input that no other check covers may be protected. Returns the manifest.
 */
function checkControls(plan) {
  const [policy, manifest] = [projectBytes(POLICY_REL), manifestBytes()];
  const drift = [];
  if (shaOf(policy) !== plan.inputs.find((i) => i.target === POLICY_REL).preRawSha) drift.push(inputDrift(plan, POLICY_REL));
  if (shaOf(manifest) !== plan.manifestPreRawSha) drift.push({ target: MANIFEST_REL, what: DRIFT.manifest });
  if (drift.length) failDrift(...drift);
  planRefusal = loadRefusalSet(policy);
  if (planRefusal.error) failCode(planRefusal.error.code, planRefusal.error.error, 3, { target: POLICY_REL });
  const content = new Set(plan.ops.map((o) => o.target));
  const others = [...(plan.metadata.transactionInputs || []), ...plan.metadataOps.map((m) => m.target).filter((t) => t !== MANIFEST_REL && !content.has(t))];
  if (others.some(planRefusal.isSecret)) failCode('APPLY_PLAN_INVALID', PLAN_INVALID, 1);
  return loadPriorManifest(manifest).manifest ?? null;
}

// ------------------------------------------------------------------ review ----
const CONTEXT = 3;
const MAX_CELLS = 4_000_000; // line pairs to compare (16 MiB); above it the whole old and the whole new text are shown

/** Rows [sign, line] that turn the lines `o` into `n`: a longest common subsequence between the equal start and end. */
function lineEdits(o, n) {
  const max = Math.min(o.length, n.length);
  let head = 0;
  while (head < max && o[head] === n[head]) head++;
  let tail = 0;
  while (tail < max - head && o[o.length - 1 - tail] === n[n.length - 1 - tail]) tail++;
  const a = o.slice(head, o.length - tail);
  const b = n.slice(head, n.length - tail);
  const w = b.length + 1;
  if ((a.length + 1) * w > MAX_CELLS) return [...o.map((l) => ['-', l]), ...n.map((l) => ['+', l])];
  const common = new Uint32Array((a.length + 1) * w); // common[i * w + j]: common lines of a from i and b from j
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * w + j] = a[i] === b[j] ? common[(i + 1) * w + j + 1] + 1 : Math.max(common[(i + 1) * w + j], common[i * w + j + 1]);
    }
  }
  const rows = o.slice(0, head).map((l) => [' ', l]);
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) { rows.push([' ', a[i++]]); j++; }
    else if (j === b.length || (i < a.length && common[(i + 1) * w + j] >= common[i * w + j + 1])) rows.push(['-', a[i++]]);
    else rows.push(['+', b[j++]]);
  }
  return [...rows, ...o.slice(o.length - tail).map((l) => [' ', l])];
}

const linesOf = (buf) => (buf === null ? [] : buf.toString('utf8').match(/[^\n]*\n|[^\n]+$/g) ?? []);

/**
 * A deterministic unified diff of the exact texts, labels JSON-quoted. A line keeps its ending (a CR shows as \r in the
 * JSON output, a missing last newline by the usual marker), so applying the diff to the old text gives the new one. For a
 * changed file that is what commit writes, with the line endings of the installed file. `oldName` labels the old text.
 */
function textDiff(target, oldBuf, newBuf, oldName = `a/${target}`) {
  const rows = lineEdits(linesOf(oldBuf), linesOf(newBuf));
  let out = `${oldBuf === null ? '--- /dev/null' : `--- ${JSON.stringify(oldName)}`}\n+++ ${JSON.stringify(`b/${target}`)}\n`;
  let oldAt = 0; let newAt = 0; // lines before the current row
  for (let i = 0; i < rows.length;) {
    let first = i;
    while (first < rows.length && rows[first][0] === ' ') first++;
    if (first === rows.length) break;
    let last = first;
    for (let k = first; k < rows.length && k - last <= 2 * CONTEXT + 1; k++) if (rows[k][0] !== ' ') last = k;
    const from = Math.max(i, first - CONTEXT);
    const hunk = rows.slice(from, last + 1 + CONTEXT);
    oldAt += from - i; newAt += from - i;
    const olds = hunk.filter(([sign]) => sign !== '+').length;
    const news = hunk.filter(([sign]) => sign !== '-').length;
    out += `@@ -${oldAt + (olds ? 1 : 0)},${olds} +${newAt + (news ? 1 : 0)},${news} @@\n`;
    for (const [sign, line] of hunk) out += sign + line + (line.endsWith('\n') ? '' : '\n\\ No newline at end of file\n');
    oldAt += olds; newAt += news;
    i = from + hunk.length;
  }
  return out;
}

const shippedPolicy = () => shippedFile(POLICY_REL).src.toString('utf8');
/** The trusted { source, src } of a shipped target, or undefined for any other file, which reads nothing. */
function shippedFile(target) {
  const source = SHIPPED.get(target);
  if (!source) return target.startsWith('.ai/tools/') ? loadCatalog().find((u) => u.target === target) : undefined;
  try { return { source, src: fs.readFileSync(path.join(SKILL_DIR, ...source.split('/'))) }; } catch {
    return failCode('APPLY_DIFF_IO', `cannot read the shipped file: ${source}`, 2);
  }
}

// The canonical agents of 3.2.0, hashed with {{PROJECT_NAME}} in the one line that setup rendered.
const OLD_AGENTS = {
  '.ai/agents/reviewer.md': 'a0a82fb1d05829950fd98a4ebcce78f47dc5a8fde7ba2e37d0caeb68ae18cb2f',
  '.ai/agents/docs-sync.md': '605398911043231f4ec53358986988ccbe8d5648beb0e918ee955d8104fff814',
};
const OLD_NAME_LINE = /^(Evidence-based reviewer for |Keeps ).+(: security, correctness, performance, data integrity, architecture\.|'s documentation consistent with code that has already changed\.)$/m;
/**
 * Whether a modify replaces text that setup shipped, so that its diff would show no user text: null, or { nameLine } with the
 * installed 3.2.0 line that holds the project name, because a user can have added text in it. A matching full record proves a
 * runtime tool, whose bytes are always the shipped ones, but no agent: a merge recorded as full holds the user's lines.
 */
function shippedBefore(o, record) {
  if (record?.ownership !== 'full' || record.sha256 !== normalizedHash(o.cur)) return null;
  if (o.target.startsWith('.ai/tools/')) return {};
  if (!hasOwn(OLD_AGENTS, o.target)) return null;
  if (record.sha256 === normalizedHash(shippedFile(o.target).src)) return {};
  const text = normalizeText(o.cur);
  if (normalizedHash(text.replace(OLD_NAME_LINE, '$1{{PROJECT_NAME}}$2')) !== OLD_AGENTS[o.target]) return null;
  return { nameLine: text.match(OLD_NAME_LINE)[0] };
}

// The two long managed lists. The review shows one that only grew as its installed length and the appended entries.
const LONG_LISTS = { [POLICY_REL]: 'patterns', [SETTINGS_REL]: 'permissions.deny' };
const shortList = (before, after) => ({ count: before.length, appended: after.slice(before.length) });
const withList = (record, field, value) => ({ ...record, managed: { ...record.managed, [field]: value } });
/** managed-keys.json for the review: a long list that lost, moved or changed an entry shows both lists completely. */
function shortRequests(managedKeys, prior) {
  return managedKeys && Object.fromEntries(Object.entries(managedKeys).map(([t, v]) => {
    const field = LONG_LISTS[t];
    if (!field || !hasOwn(v, field)) return [t, v];
    const before = prior?.files[t]?.managed?.[field] ?? [];
    return [t, { ...v, [field]: appendOnly(before, v[field]) ? shortList(before, v[field]) : { before, after: v[field] } }];
  }));
}
/** The metadata operations for the review; plan.json keeps them complete. */
function shortOps(metadataOps) {
  return metadataOps.map((m) => {
    const field = LONG_LISTS[m.target];
    const before = m.before?.managed?.[field];
    const after = m.after.managed?.[field];
    if (!after || !appendOnly(before, after)) return m;
    return { ...m, before: before ? withList(m.before, field, shortList(before, before)) : m.before, after: withList(m.after, field, shortList(before ?? [], after)) };
  });
}

// The tokens of valid JSON that maskEnv needs: a string (a colon after it makes it a key), a bracket, another scalar.
const JSON_TOKEN = /"[^"\\]*(?:\\.[^"\\]*)*"(?=\s*(:)?)|[{}[\]]|[^\s"{}[\],:]+/g;
/**
 * A copy of a settings text for the review only, with every value inside a top-level `env` key replaced by
 * "<masked N>". Equal raw tokens share N through `masks`, so the diff of two masked texts still shows every change.
 * Every other byte stays. The error never quotes the file.
 */
function maskEnv(buf, masks) {
  if (parseJson(buf) === undefined) failCode('APPLY_DIFF_TEXT', `cannot show ${SETTINGS_REL}: the installed file or the draft is not valid JSON`, 3);
  let depth = 0;
  let env = false; // inside the value of a top-level env key
  return Buffer.from(buf.toString('utf8').replace(JSON_TOKEN, (token, colon) => {
    if (token === '{' || token === '[') depth++;
    else if (token === '}' || token === ']') depth--;
    else if (colon) {
      if (depth === 1) env = JSON.parse(token) === 'env';
    } else if (env) {
      if (!masks.has(token)) masks.set(token, masks.size + 1);
      return `"<masked ${masks.get(token)}>"`;
    }
    return token;
  }), 'utf8');
}

/** The entries of `list` that `other` lacks, by `key`; a repeated one counts once for each time. */
function lacking(list, other, key) {
  const left = new Map();
  for (const x of other) left.set(key(x), (left.get(key(x)) ?? 0) + 1);
  return list.filter((x) => {
    const n = left.get(key(x)) ?? 0;
    left.set(key(x), n - 1);
    return n <= 0;
  });
}

// A comment without `NAME=value` and without a URL that holds a password, or an empty assignment.
const NEW_TEMPLATE_LINE = /^\s*(?:#(?!.*=\s*\S)(?!.*:\/\/[^/\s]*:[^@\s]+@).*|[A-Za-z_][A-Za-z0-9_.]*=)$/;

/**
 * What changes in the root template: names with value classifications, and the text of a new line only when it is a
 * comment without a value or an empty assignment. Any other new line can hold a value, so only its number is shown. The block markers are left out.
 */
function templateReview(o) {
  const [before, after] = [o.cur ?? '', o.draft].map((b) => b.toString('utf8'));
  const [was, now] = [before, after].map(classifyEnvTemplate);
  const byName = (e) => `${e.name} ${e.valueState}`;
  const added = lacking(now, was, byName);
  // A merge only inserts lines at one place. Between the common start and end of both texts are then exactly the new lines;
  // when an old line is missing too, this is no merge and no text is shown.
  // Blank lines do not count: the merge drops them before the place where it writes.
  const [old, next] = [before, after].map((text) => templateLines(text.replace(/^\uFEFF/, '')).map((text, i) => ({ text, line: i + 1 })).filter((l) => l.text.trim() !== ''));
  let start = 0;
  while (start < old.length && old[start].text === next[start]?.text) start++;
  let end = 0;
  while (end < old.length - start && end < next.length - start && old[old.length - 1 - end].text === next[next.length - 1 - end].text) end++;
  const inserted = start + end === old.length;
  const hidden = envValueLines(after);
  const shown = (text, line) => inserted && !hidden.has(line) && NEW_TEMPLATE_LINE.test(text);
  return {
    unchanged: now.length - added.length, added, removed: lacking(was, now, byName),
    commentedOut: lacking(...[after, before].map((text) => [...commentedEnvNames(text)]), (name) => name),
    newLines: next.slice(start, next.length - end)
      .filter(({ text }) => !/^# project-setup:(?:begin|end) id=env-example$/.test(text))
      .map(({ line, text }) => ({ line, text: shown(text, line) ? text : '<not shown>' })),
  };
}

/**
 * File and vault reports. Vault files are shown only as key names and value classifications, never as text. A new shipped
 * file, and one that replaces proven shipped text, is compared with its source in the skill: the review holds only what
 * differs from it. `prior` is the validated installed manifest or null.
 */
function renderReview(ops, version, prior) {
  const files = [];
  const vault = [];
  for (const o of [...ops].sort(byTarget)) {
    // The review of a create relies on an absent target; one that appeared since the checks is drift.
    if (o.preRawSha === null && targetExists(o.target)) failDrift({ target: o.target, what: DRIFT.target });
    if (o.origin === 'vault') { vault.push({ target: o.target, action: o.action, classification: 'env-template', ...templateReview(o) }); continue; }
    const same = o.cur !== null && o.cur.equals(o.draft);
    // An unchanged file is not written, so it has no diff; a draft with other bytes is stated instead.
    const notes = o.action === 'unchanged' && !same ? ['only line endings, a byte order mark or the last newline differ; commit does not write this file']
      : o.draft.length === 0 ? ['the draft is empty'] : [];
    const masks = new Map();
    const shown = (buf) => (o.target === SETTINGS_REL && buf !== null ? maskEnv(buf, masks) : buf);
    let old = shown(o.cur);
    const next = withEol(shown(o.draft), o.eol);
    if (masks.size && o.action !== 'unchanged') notes.push('env values are masked; the same number means the same text');
    const before = o.action === 'modify' ? shippedBefore(o, prior?.files[o.target]) : null;
    const shipped = o.action === 'create' || before ? shippedFile(o.target) : undefined;
    if (shipped) {
      const edits = before && lineEdits(linesOf(o.cur), linesOf(next));
      const count = (sign) => edits.filter((r) => r[0] === sign).length;
      old = withEol(shipped.src, o.eol);
      notes.push(`${before ? `replaces the unedited file of project-setup ${prior.skillVersion} (lines added: ${count('+')}, removed: ${count('-')})` : 'new file'}, compared with the shipped file ${shipped.source} of project-setup ${version}; commit writes sha256 ${sha256(next)}`);
      if (before?.nameLine) notes.push(`replaced line with the project name: ${before.nameLine}`);
    }
    const diff = o.action === 'unchanged' || (shipped && old.equals(next)) ? null
      : textDiff(o.target, old, next, shipped && `project-setup/${shipped.source}`);
    const note = notes.join('; ');
    files.push({ target: o.target, action: o.action, diff, ...(note ? { note } : {}) });
  }
  return { files, vault };
}

/**
 * Every plan op passes the per-target checks of an unprepared source, in target order, before
 * any target or draft body is read; the first refusal fails (exit 3, an unsafe path exit 2). Then a policy that the
 * manifest records but that is missing. Shared by diff and commit.
 */
function refusePlanOps(plan, mode, prior) {
  const seen = new Set();
  for (const o of [...plan.ops].sort(byTarget)) {
    if (seen.has(o.target)) failCode('APPLY_DUPLICATE_TARGET', 'target appears in both drafts and vault', 3);
    seen.add(o.target);
    const c = checkSource(o, planRefusal.isSecret, mode);
    if (c.code) failCode(c.code, c.error, 3);
  }
  if (policyMissing(prior, planRefusal.sha)) failCode('APPLY_POLICY_MISSING', POLICY_MISSING, 3, { target: POLICY_REL });
}

/**
 * Prepared review: the plan it read, its bindings rechecked, the bytes it binds rendered. The plan is run-local and diff
 * knows no approved hash, so its ops are refused exactly like unprepared sources before any target or
 * draft body is read, the binding hashes included: a rewritten plan.json can never turn diff into a reader of `.env`.
 */
function preparedReview(planBuf) {
  const version = readableVersion();
  const plan = loadPlan(planBuf);
  const prior = checkControls(plan);
  inventory(); // run-chain and link safety first (exit 2)
  refusePlanOps(plan, 'diff', prior);
  const drift = bindingDrift(plan);
  if (drift.length) failDrift(...drift);
  const ops = plan.ops.map((o) => {
    const cur = o.preRawSha === null ? null : boundCur(o);
    const draft = boundDraft(o);
    if (!readable(cur, draft)) failCode('APPLY_DIFF_TEXT', notText(o.target), 3);
    return { ...o, cur, draft };
  });
  const data = {};
  for (const [name, k] of REQUESTS) {
    const buf = boundRunFile(name, plan.metadata[`${k}Sha256`], { target: name, what: DRIFT.request });
    data[name] = buf === null ? null : parseJson(buf);
  }
  let security;
  try {
    security = checkSecurityUpdate({ ops, read: boundInput(plan), after: recordsAfter(plan, prior), prior, requested: data['manifest-metadata.json']?.codexSnippetSha256 });
    checkCompleteUnit(ops, { draftOf: (o) => o.draft, curOf: (o) => o.cur, read: boundInput(plan), isSecret: planRefusal.isSecret });
  } catch (e) {
    if (!e || !e.c3) throw e;
    failCode(e.c3.code, e.c3.error, 3, { target: e.c3.target });
  }
  return { prepared: true, planSha256: sha256(planBuf), manifest: manifestAction(plan.manifestAfter, plan.manifestPreRawSha), ...renderReview(ops, version, prior), metadataOps: shortOps(plan.metadataOps), metadataRequests: null, ...(security ? { security } : {}) };
}

/** Unprepared review: the same checks as prepare, without approvals; the first refusal, in target order, is reported. */
function unpreparedReview() {
  const a = analyze('diff');
  if (a.entries.length) {
    const io = a.entries.find((e) => e.ioPath);
    if (io) failCode('APPLY_DIFF_IO', `cannot read draft review input: ${io.ioPath}`, 2);
    const e = a.entries[0];
    failCode(e.code, e.error, 3, e.control ? { target: e.target } : {});
  }
  const data = (name) => a.requests[name].data;
  return {
    prepared: false, planSha256: null, ...renderReview(a.ops, a.version, a.prior), metadataOps: null,
    metadataRequests: { ownership: data('ownership.json'), managedKeys: shortRequests(data('managed-keys.json'), a.prior), omissions: data('omissions.json'), manifestMetadata: data('manifest-metadata.json'), transactionInputs: data('transaction-inputs.json') },
    ...(a.security ? { security: a.security } : {}),
  };
}

// ---------------------------------------------------------- commit checks ----
/**
 * Commit derives the manifest from the bound inputs and refuses a
 * plan whose metadata operations or manifestAfter disagree. The five request files are re-read and must match both their
 * bound hash and the embedded plan.metadata value, so embedded values can never stand in for the bound bytes. Headers
 * come from the plan (skillVersion, head, mode, agents), never from the running skill or Git. A mismatch or a semantic
 * rejection is APPLY_MANIFEST_MISMATCH (exit 4); a read failure is APPLY_INPUT_IO (exit 2).
 */
function verifyManifest(plan, draftOf) {
  const refuse = () => failCode('APPLY_MANIFEST_MISMATCH', MANIFEST_MISMATCH, 4);
  const prior = loadPriorManifest();
  if (prior.error) refuse();
  const data = {};
  for (const [name, k] of REQUESTS) {
    const r = readRunFile(name);
    if (r.io) failIo(r.io);
    if ((r.buf === null ? null : sha256(r.buf)) !== plan.metadata[`${k}Sha256`]) refuse();
    const v = r.buf === null ? null : parseJson(r.buf);
    if (v === undefined || (v !== null && !REQUEST_SHAPES[name](v)) || !canonEq(v, plan.metadata[k])) refuse();
    data[name] = v;
  }
  const priorFiles = prior.manifest ? prior.manifest.files : {};
  const known = new Set([...plan.sourceInventory.map((s) => s.target), ...Object.keys(priorFiles)]);
  const { req, rejects } = buildReq(data, known);
  if (rejects.length) refuse();
  const ops = plan.ops.map((o) => {
    const secret = planRefusal.isSecret(o.target);
    return { target: o.target, action: o.action, eol: o.eol, secret, draft: o.action !== 'unchanged' && !secret ? draftOf(o) : null };
  });
  const d = deriveRecords(priorFiles, ops, req);
  if (d.rejects.length) refuse();
  const { manifestAfter, metadataOps } = buildManifest({
    prior: prior.manifest, files: d.files, fileOps: d.fileOps, writes: ops.some((o) => o.action !== 'unchanged'),
    snippet: data['manifest-metadata.json']?.codexSnippetSha256, confirmed: data['manifest-metadata.json']?.confirmedPaths,
    mode: plan.mode, agents: plan.agents, head: plan.head, version: plan.skillVersion,
  });
  if (!canonEq(metadataOps, plan.metadataOps) || !canonEq(manifestAfter, plan.manifestAfter)) refuse();
}

/** A run of an older version decided per entry. Only the presence of its decisions file or its plan field is checked. */
function refuseOlderRun() {
  let older = true;
  try { fs.lstatSync(path.join(runDir, 'security-decisions.json')); } catch (e) { older = e.code !== 'ENOENT'; }
  const { buf, io } = readRunFile('plan.json');
  // Exit 2 for all three: with an ioPath, prepare would report a rejected plan (exit 3).
  if (io) throw Object.assign(new Error(`cannot read ${io}`), cmd === 'prepare' ? {} : { ioPath: io });
  if (older || (buf && at(parseJson(buf), 'security') !== undefined)) {
    failCode('APPLY_RUN_OLDER', 'this run was made by an older project-setup; finish it or clean it up with that version, then start a new run', 3);
  }
}
if (['diff', 'prepare', 'commit'].includes(cmd)) { try { refuseOlderRun(); } catch (e) { failFs(e); } }

// ------------------------------------------------------------------ init ----
if (cmd === 'init') {
  ok({ runDir: toPosix(path.relative(root, runDir)), drafts: toPosix(path.relative(root, path.join(runDir, 'drafts'))) });
}

// ------------------------------------------------------------------ diff ----
// Read-only: no lock read or heartbeat, no directory creation, no plan, no journal, no Git. The response is buffered
// until every check has passed, so a later refusal never follows an earlier safe diff.
else if (cmd === 'diff') {
  let review;
  try {
    const p = readRunFile('plan.json');
    if (p.io) failCode('APPLY_DIFF_IO', `cannot read draft review input: ${p.io}`, 2);
    review = p.buf !== null ? preparedReview(p.buf) : unpreparedReview();
  } catch (e) { if (!isFsFailure(e)) throw e; failFs(e); }
  const { prepared, planSha256, manifest, files, vault, metadataOps, metadataRequests, security } = review;
  ok({ root: toPosix(root), runId, prepared, planSha256, ...(manifest ? { manifest } : {}), files, vault, metadataOps, metadataRequests, ...(security ? { security } : {}) });
}

// --------------------------------------------------------------- prepare ----
else if (cmd === 'prepare') {
  assertWritableLifecycle('prepare');
  const mode = args.mode && args.mode !== true ? String(args.mode) : fail('--mode is required');
  const agents = String(args.agents || 'claude,codex').split(',').map((s) => s.trim()).filter(Boolean);
  const approved = new Set(String(args['approve-user-content'] && args['approve-user-content'] !== true ? args['approve-user-content'] : '')
    .split(',').map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean));
  let a;
  try { a = analyze('prepare', approved); } catch (e) { if (!isFsFailure(e)) throw e; failFs(e); }
  if (a.entries.length) {
    failCode('APPLY_PLAN_REJECTED', 'plan rejected', 3, { errors: a.entries.map(({ target, code, error }) => ({ target, code, error })) });
  }

  // The manifest to write, by the derivation commit repeats. Written only when there is real
  // work; a genuine no-op leaves every manifest byte (mode, sourceCommit) alone.
  const head = git(['rev-parse', '--short', 'HEAD'], root).stdout || null;
  const writes = a.ops.filter((o) => o.action !== 'unchanged');
  const { manifestAfter, metadataOps } = buildManifest({
    prior: a.prior, files: a.files, fileOps: a.fileOps, writes: writes.length > 0,
    snippet: a.requests['manifest-metadata.json'].data?.codexSnippetSha256, confirmed: a.requests['manifest-metadata.json'].data?.confirmedPaths,
    mode, agents, head, version: a.version,
  });
  const metadata = {};
  for (const [name, k] of REQUESTS) { metadata[`${k}Sha256`] = a.requests[name].sha; metadata[k] = a.requests[name].data; }
  const plan = {
    planSchema: 2, runId, mode, agents, skillVersion: a.version, host: hostId(),
    preparedAt: new Date().toISOString(),
    head,
    manifestPreRawSha: a.priorSha,
    metadata,
    ops: a.ops.map(({ cur, draft, secret, ...op }) => op),
    metadataOps,
    inputs: [...a.bound].filter(([t]) => t !== MANIFEST_REL).map(([target, preRawSha]) => ({ target, preRawSha })).sort(byTarget),
    sourceInventory: a.sources.map(({ target, origin }) => ({ target, origin })),
    manifestAfter,
    ...(a.templateRecordSha ? { templateRecordSha256: a.templateRecordSha } : {}), // only when a template is staged
  };
  try { saveRunJson(PLAN_REL, plan); } catch (e) { failUnsafe(e); }
  ok({
    plan: PLAN_REL,
    planSha256: sha256(readInRepo(root, PLAN_REL)),
    changed: writes.length,
    unchanged: a.ops.length - writes.length,
    manifest: manifestAction(manifestAfter, a.priorSha),
    ops: writes.map(({ target, action, origin, linesBefore, linesAfter, uncommittedUserChanges, userContentChange, userContentReasons }) => ({ target, action, origin, linesBefore, linesAfter, uncommittedUserChanges, userContentChange, userContentReasons })),
    ownershipOverrides: a.requests['ownership.json'].data,
    metadataChanged: metadataOps.length,
    metadataOps,
    review: `Review with: node <SKILL_DIR>/scripts/apply.mjs diff --project . --run-id ${runId}. The template review shows names with value classifications and new lines without a value. The user approves this planSha256; pass it to commit --approved-plan.`,
  });
}

// ---------------------------------------------------------------- commit ----
// The order: lock check (read-only), lifecycle, approved plan hash, plan format, the bound policy and manifest, path
// safety, the per-target refusals, all bindings, genuine no-op, heartbeat, then one journal for content (in plan
// order) and the manifest (last).
else if (cmd === 'commit') {
  const owner = checkLock();
  assertWritableLifecycle('commit'); // before any other check: a used run never commits again
  if (!fs.existsSync(planPath)) fail('no plan.json; run prepare first');
  const approvedSha = args['approved-plan'] && args['approved-plan'] !== true ? String(args['approved-plan']) : fail('--approved-plan <planSha256 from prepare> is required');
  let planBuf;
  try { planBuf = readInRepo(root, PLAN_REL); } catch (e) { failFs(e); }
  if (sha256(planBuf) !== approvedSha) fail('plan.json differs from the approved plan; re-run prepare and get approval again', 4);
  const plan = loadPlan(planBuf);

  // Every run directory must still be a real directory inside the repo, and every target path safe, before anything
  // is compared or written. (Each individual read/write re-validates again at the moment it happens.) An approved hash
  // does not make a forged op safe: every op is refused like prepare would, before any body is read.
  let drift;
  let prior;
  try {
    prior = checkControls(plan);
    for (const sub of [['drafts'], ['vault'], ['vault', 'backup']]) {
      if (!runSub(...sub)) throw Object.assign(new Error('run directory missing'), { unsafePath: [...RUN, ...sub].join('/') });
    }
    for (const op of plan.ops) ioTagged(op.target, () => safeResolve(root, op.target));
    refusePlanOps(plan, 'prepare', prior);
    drift = bindingDrift(plan);
  } catch (e) { if (!isFsFailure(e)) throw e; failFs(e); }
  if (drift.length) failDrift(...drift);

  // Still before heartbeat, journal or any write: the bound bytes against the computed update and the TRUSTED catalog and
  // assets (never plan.json), then the manifest derived from the bound inputs.
  try {
    checkSecurityUpdate({
      ops: plan.ops.filter((o) => CONTROL_FILES.has(o.target)).map((o) => ({ ...o, cur: boundCur(o), draft: boundDraft(o) })),
      read: boundInput(plan), after: recordsAfter(plan, prior), prior, requested: plan.metadata.manifestMetadata?.codexSnippetSha256,
    });
    checkCompleteUnit(plan.ops, { draftOf: boundDraft, curOf: boundCur, read: boundInput(plan), isSecret: planRefusal.isSecret });
    verifyManifest(plan, boundDraft);
  } catch (e) {
    if (e && e.c3) failCode(e.c3.code, e.c3.error, 3, { target: e.c3.target });
    if (!isFsFailure(e)) throw e;
    failFs(e);
  }

  const ops = plan.ops.filter((o) => o.action !== 'unchanged');
  if (!ops.length && !plan.metadataOps.length) { ok({ committed: false, reason: 'nothing to change (zero diff)' }); process.exit(0); }
  heartbeat(owner, 2);

  const journal = { runId, planSha256: approvedSha, startedAt: new Date().toISOString(), committed: false, entries: [], metadataOps: plan.metadataOps };
  if (loadJournalOf(runId)) fail('journal appeared during commit; refusing to reset it', 7);
  // Nothing has been written to the project yet: a journal that cannot be created leaves the run fresh.
  try { saveRunJson(JOURNAL_REL, journal); } catch (e) { fail(`cannot create the journal; nothing was written: ${e.message}`, 2); }
  const apply = (target, outBuf, approvedPre) => {
    const { abs } = safeResolve(root, target);
    // One read decides and is the backup: the bytes that are replaced are the ones the plan approved.
    let before = null;
    try { before = readInRepo(root, target); } catch (e) { if (!isEnoent(e)) throw e; }
    if ((before === null ? null : sha256(before)) !== approvedPre) throw new Error(`${target} changed during commit; it was not written`);
    assertNotLink(abs);
    const existed = before !== null;
    const entry = { target, existed, preRawSha: approvedPre, expectedWriteSha: sha256(outBuf), state: 'planned' };
    if (existed) {
      // Backup path validated from the repo root at the moment of writing (vault/backup may be a junction). The backup is
      // the only way back, so it is read again and must hold the original bytes before the target is replaced.
      writeInRepo(root, backupRel(target), before);
      if (sha256(readInRepo(root, backupRel(target))) !== entry.preRawSha) throw new Error(`the backup of ${target} does not match the original; the file was not replaced`);
    }
    entry.state = 'backed-up';
    journal.entries.push(entry);
    saveRunJson(JOURNAL_REL, journal);
    writeInRepo(root, target, outBuf);
    // Recorded as applied only when the bytes on disk are ours: rollback undoes nothing else.
    const written = rawFileHash(abs);
    if (written !== entry.expectedWriteSha) throw new Error(`${target} does not hold the bytes that were written`);
    entry.writtenRawSha = written;
    entry.state = 'applied';
    saveRunJson(JOURNAL_REL, journal);
  };
  try {
    // Content in the order stored in the approved plan (prepare already put the runtime units first), never sorted again here.
    for (const op of ops) {
      const src = readInRepo(root, `${RUN_REL}/${op.source}`);
      if (sha256(src) !== op.sourceSha256) throw new Error(`draft for ${op.target} changed during commit`);
      apply(op.target, withEol(src, op.eol), op.preRawSha);
    }
    // The manifest last, exactly as approved: commit never reconstructs records from current target bytes. A
    // metadata-only run writes (and backs up) only this file.
    apply(MANIFEST_REL, manifestJson(plan.manifestAfter), plan.manifestPreRawSha);
    journal.committed = true;
    journal.committedAt = new Date().toISOString();
    saveRunJson(JOURNAL_REL, journal);
    ok({ committed: true, written: journal.entries.map((e) => ({ target: e.target, created: !e.existed })), next: 'run validate.mjs, then report; keep the run dir until the user confirms (rollback needs it)' });
  } catch (e) {
    // Every step saved its own entry. Saving again here could record a commit whose own save just failed.
    fail(`apply failed mid-way: ${e.message}`, 5, { appliedSoFar: journal.entries.filter((x) => x.state === 'applied').map((x) => x.target), recovery: `node apply.mjs rollback --run-id ${runId}` });
  }
}

// -------------------------------------------------------------- rollback ----
else if (cmd === 'rollback') {
  heartbeat(checkLock(), 6);
  if (!fs.existsSync(journalPath)) fail('no journal; nothing was applied by this run');
  const journal = JSON.parse(readInRepo(root, JOURNAL_REL).toString('utf8'));
  const prior = journal.rollback;
  // 1) Durably mark recovery as in progress BEFORE the first mutation. If anything later fails, crashes, or cannot
  //    be recorded, the run stays unresolved (state rollback-in-progress) instead of looking committed.
  journal.committed = false;
  journal.rollback = { at: new Date().toISOString(), inProgress: true, complete: false, attempt: (prior?.attempt ?? 0) + 1, restored: [], untouched: [], skipped: [] };
  try { saveRunJson(JOURNAL_REL, journal); } catch (e) { fail(`cannot record rollback start; nothing was changed: ${e.message}`, 6); }
  const rb = journal.rollback;
  const checkpoint = () => saveRunJson(JOURNAL_REL, journal);
  // Commit makes the parents of a new file before it writes the file, so they can be there without it.
  const removeEmptyParents = (abs) => {
    for (let d = path.dirname(abs); d.startsWith(root) && d !== root; d = path.dirname(d)) {
      try { fs.rmdirSync(d); } catch { break; }
    }
  };
  for (const e of [...journal.entries].reverse()) {
    if (e.state === 'rolled-back' || e.state === 'planned') continue;
    try {
      const { abs } = safeResolve(root, e.target);
      const cur = rawFileHash(abs);
      // Which version is on disk decides what to do. Only our own write is ever undone.
      const ours = e.state === 'applied' ? cur === e.writtenRawSha : cur === e.expectedWriteSha;
      if (!ours) {
        if (cur === e.preRawSha) {
          if (!e.existed) removeEmptyParents(abs);
          e.state = 'rolled-back'; rb.untouched.push(e.target); checkpoint(); continue;
        }
        rb.skipped.push({ target: e.target, reason: 'file changed after this run wrote it (or before the write landed); left untouched, backup kept' });
        continue;
      }
      if (e.existed) {
        let buf;
        try { buf = readInRepo(root, backupRel(e.target)); } catch (err) { rb.skipped.push({ target: e.target, reason: `backup unavailable or unsafe: ${err.message}` }); continue; }
        // The backup must be byte-identical to what was on disk before this run wrote the file.
        if (!e.preRawSha || sha256(buf) !== e.preRawSha) {
          rb.skipped.push({ target: e.target, reason: 'backup does not match the pre-run hash recorded in the journal (altered, truncated, or wrong file); target and backup left untouched' });
          continue;
        }
        writeInRepo(root, e.target, buf);
      } else {
        fs.rmSync(abs);
        removeEmptyParents(abs);
      }
      e.state = 'rolled-back';
      rb.restored.push(e.target);
    } catch (err) {
      // Per-file I/O failure (rename/write/delete): record it, keep the backup, continue with the others.
      rb.skipped.push({ target: e.target, reason: `I/O error during restore: ${err.code || ''} ${err.message}`.trim() });
      continue;
    }
    // Checkpoint after every restored file. If progress cannot be recorded, stop: the journal still says
    // "in progress", which keeps the run unresolved and makes a later rollback resume safely (hash checks).
    try { checkpoint(); } catch (err) {
      fail(`rollback stopped: cannot record progress (${err.message}); run rollback again`, 6, { restoredSoFar: rb.restored, state: 'rollback-in-progress' });
    }
  }
  rb.inProgress = false;
  rb.complete = rb.skipped.length === 0;
  rb.finishedAt = new Date().toISOString();
  try { saveRunJson(JOURNAL_REL, journal); } catch (err) {
    fail(`rollback finished its file operations but could not record the result (${err.message}); the run stays rollback-in-progress; run rollback again`, 6, { restored: rb.restored, skipped: rb.skipped });
  }
  if (!rb.complete) fail('rollback incomplete: some files could not be restored; they and their backups were left as-is', 6, { restored: rb.restored, untouched: rb.untouched, skipped: rb.skipped });
  ok({ complete: true, restored: rb.restored, untouched: rb.untouched });
}

// ---------------------------------------------------------------- status ----
else if (cmd === 'status') {
  const plan = fs.existsSync(planPath) ? JSON.parse(readInRepo(root, PLAN_REL).toString('utf8')) : null;
  const journal = fs.existsSync(journalPath) ? JSON.parse(readInRepo(root, JOURNAL_REL).toString('utf8')) : null;
  ok({
    runId,
    state: runState(journal),
    prepared: Boolean(plan),
    planSha256: plan ? sha256(readInRepo(root, PLAN_REL)) : null,
    committed: journal?.committed ?? false,
    rolledBack: Boolean(journal?.rollback),
    rollbackComplete: journal?.rollback ? journal.rollback.complete : null,
    rollbackSkipped: journal?.rollback?.skipped ?? [],
    partial: journal ? !journal.committed && !journal.rollback && journal.entries.some((e) => e.state === 'applied' || e.state === 'backed-up') : false,
    entries: journal?.entries.map(({ target, state, existed }) => ({ target, state, existed })) ?? [],
  });
}

// --------------------------------------------------------------- cleanup ----
else if (cmd === 'cleanup') {
  // Backups are the only recovery copy. Delete them only for a run whose outcome is verified (committed and kept,
  // or fully rolled back), or when the user explicitly confirms a manual resolution.
  let journal = null;
  if (fs.existsSync(journalPath)) {
    try { journal = JSON.parse(readInRepo(root, JOURNAL_REL).toString('utf8')); } catch (e) {
      if (!args['confirm-manual-resolution']) fail(`journal unreadable (${e.message}); refusing to delete backups without --confirm-manual-resolution`, 6);
    }
  }
  const state = journal ? runState(journal) : (fs.existsSync(journalPath) ? 'unreadable' : 'fresh');
  const safe = ['fresh', 'committed', 'rolled-back', 'aborted-before-write'].includes(state);
  if (!safe && !args['confirm-manual-resolution']) {
    fail(`run is ${state}; backups are still needed. Run rollback (again), or resolve with the user and re-run cleanup with --confirm-manual-resolution`, 6, { state, skipped: journal?.rollback?.skipped ?? [] });
  }
  fs.rmSync(runDir, { recursive: true, force: true });
  ok({ removed: toPosix(path.relative(root, runDir)), state });
}

else fail('usage: apply.mjs init|diff|prepare|commit|status|rollback|cleanup --run-id <id>');
