#!/usr/bin/env node
// Installs ONE versioned source of project-setup into both tools' user skill directories.
// Copies (not symlinks): Windows symlinks need admin/Developer Mode, and a copy is verifiable.
//
// Guarantees:
//   - All targets are checked BEFORE anything changes; one blocked target means nothing is changed.
//   - A locally edited installed copy is never treated as "unchanged" and never overwritten.
//   - An existing copy without install metadata (unversioned) is replaced only with --replace-unversioned.
//   - Targets are switched together; if one switch fails, the ones already switched are reverted.
//   - Backups and displaced copies live outside skill discovery, in <parent>/project-setup-backups/<name>/ beside the
//     physical skills directory <parent>/<name>. A probe rename proves that directory usable before any copy moves.
//     Older installers kept backups inside the skills directory; rollback still reads those.
//   - Each command accepts only its own flags. A misspelled flag used to be ignored and the install went ahead.
//   - A file or directory name that the shipped secret policy protects, in the source, an installed copy or a backup, stops
//     the command before a file of that tree is hashed or copied. The message holds the path only.
//   - A link in the source is refused before a file is copied; one that leads to the matcher or policy, before it loads.
//   - Exit code is non-zero whenever the requested state was not reached.
//
// Usage: see USAGE below, or --help.
//
// Exit codes: 0 ok · 1 usage · 2 plugin copy needs handling · 3 install or rollback blocked (nothing changed)
//             4 switch or rollback failed and was reverted · 5 verify mismatch · 6 rollback impossible (nothing changed)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAME = 'project-setup';
const INCLUDE = ['SKILL.md', 'VERSION', 'CHANGELOG.md', 'references', 'assets', 'data', 'scripts'];

const out = (o) => process.stdout.write(JSON.stringify(o, null, 2) + '\n');
const die = (msg, extra = {}, code = 1) => { out({ ok: false, error: msg, ...extra }); process.exit(code); };

const USAGE = `usage:
  node install/install.mjs [install] [target flags] [--dry-run] [--plugin-handled] [--replace-unversioned]
  node install/install.mjs verify    [target flags]   exit 0 only if every target matches this source
  node install/install.mjs rollback  [target flags] [--accept-unverified-backup]
                                     restore each target's most recent backup, only after every one is verified
  node install/install.mjs --help
target flags: [--targets claude,codex] [--claude-dir <dir>] [--codex-dir <dir>]
`;
const VALUE_FLAGS = ['--targets', '--claude-dir', '--codex-dir'];
const SWITCHES = { install: ['--dry-run', '--plugin-handled', '--replace-unversioned'], verify: [], rollback: ['--accept-unverified-backup'] };

/** Strict: an unknown command or flag, a flag of another command, a repeated flag or a missing value changes nothing. */
function parseArguments(argv) {
  const refuse = (what) => die(`unknown option: ${what}`, { usage: USAGE.split('\n').filter(Boolean) });
  const named = argv.length > 0 && !argv[0].startsWith('--');
  const command = named ? argv[0] : 'install';
  if (!Object.hasOwn(SWITCHES, command)) refuse(command);
  const options = new Map();
  for (let i = named ? 1 : 0; i < argv.length; i++) {
    const a = argv[i];
    if (options.has(a)) refuse(`${a} is repeated`);
    if (VALUE_FLAGS.includes(a)) {
      const v = argv[++i];
      if (!v || v.startsWith('--')) refuse(`${a} needs a value`);
      options.set(a, v);
    } else if (a === '--help' || SWITCHES[command].includes(a)) options.set(a, true);
    else refuse(`${a} (command ${command})`);
  }
  if (options.has('--help')) { process.stdout.write(USAGE); process.exit(0); }
  return { command, options };
}
const { command: cmd, options } = parseArguments(process.argv.slice(2));
const flag = (k) => options.get(`--${k}`);

// PROJECT_SETUP_TEST_FAILPOINT=<target>:<phase> injects a failure (tests only; unset in normal use).
const failpoint = process.env.PROJECT_SETUP_TEST_FAILPOINT || '';
const maybeFail = (target, phase, message = `injected failure at ${target}:${phase} (test only)`) => { if (failpoint === `${target}:${phase}`) throw new Error(message); };

const home = os.homedir();
const targets = String(flag('targets') || 'claude,codex').split(',').map((s) => s.trim()).filter(Boolean);
const dirs = {
  claude: path.resolve(String(flag('claude-dir') || path.join(home, '.claude', 'skills'))),
  codex: path.resolve(String(flag('codex-dir') || path.join(home, '.agents', 'skills'))),
};
if (!targets.length) die('no target named in --targets');
for (const t of targets) if (!Object.hasOwn(dirs, t)) die(`unknown target: ${t}`);
// Same canonicalisation as scripts/lib.mjs canonicalPath (native resolver: 8.3 aliases and links collapse).
const canonical = (p) => {
  let real; try { real = fs.realpathSync.native ? fs.realpathSync.native(p) : fs.realpathSync(p); } catch { real = path.resolve(p); }
  real = path.resolve(real);
  return process.platform === 'win32' ? real.toLowerCase() : real;
};
if (new Set(targets.map((t) => canonical(dirs[t]))).size !== targets.length) die('two targets point at the same directory');

// A linked matcher would run, and a linked policy would be read, before the listing below could refuse it.
for (const required of ['SKILL.md', 'VERSION', 'scripts/lib.mjs', 'data/secret-paths.json', 'assets/tools/security-policy.mjs']) {
  for (let p = path.join(SRC, required); p !== SRC; p = path.dirname(p)) {
    let st; try { st = fs.lstatSync(p); } catch { die(`incomplete skill source: ${required} missing in ${SRC}`); }
    if (st.isSymbolicLink()) die(`unusable skill source: link rejected: ${p}`);
  }
}
// The shipped policy and its matcher, from this source tree. Imported here and not at the top, so that an incomplete
// source gets the message above.
const { matchesPolicyPath, parseSecurityPolicy } = await import(pathToFileURL(path.join(SRC, 'assets', 'tools', 'security-policy.mjs')).href);
let secretPolicy; try { secretPolicy = parseSecurityPolicy(fs.readFileSync(path.join(SRC, 'data', 'secret-paths.json'), 'utf8')).policy; } catch (e) { die(`unusable skill source: ${e.message}`); }
/** Returns `names`, which are relative to their own tree, or throws for the first one that may hold a secret. */
function requireUnprotected(names) {
  for (const rel of names) {
    let hit; try { hit = matchesPolicyPath(rel, secretPolicy); } catch { hit = true; } // a name the matcher cannot judge
    if (hit) throw new Error(`protected file name in the copy, nothing was read: ${rel}`);
  }
  return names;
}
let srcFiles; let srcHash; try { srcFiles = listFiles(SRC); srcHash = treeHash(SRC, srcFiles); } catch (e) { die(`unusable skill source: ${e.message}`); }
const version = fs.readFileSync(path.join(SRC, 'VERSION'), 'utf8').trim();

/** The files to install, by name. Links are refused; so are protected names, directories before they are entered. */
function listFiles(base) {
  const files = [];
  for (const entry of INCLUDE) {
    const abs = path.join(base, entry);
    if (!lstatOrNull(abs)) continue;
    const stack = [abs];
    while (stack.length) {
      const p = stack.pop();
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) throw new Error(`symlink or junction in skill tree rejected: ${p}`);
      const rel = path.relative(base, p).split(path.sep).join('/');
      if (!st.isDirectory()) { files.push(rel); continue; }
      requireUnprotected([rel]);
      for (const c of fs.readdirSync(p)) stack.push(path.join(p, c));
    }
  }
  return requireUnprotected(files.sort());
}

function treeHash(base, files = listFiles(base)) {
  const h = createHash('sha256');
  for (const rel of files) {
    // Line-ending-insensitive for text so an autocrlf checkout of the source hashes like the original.
    const buf = fs.readFileSync(path.join(base, rel));
    const norm = /\.(md|mjs|json|toml|txt)$|^VERSION$/.test(rel) ? Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n')) : buf;
    h.update(rel).update('\0').update(norm).update('\0');
  }
  return h.digest('hex');
}

/**
 * Every file below a directory (not only INCLUDE), by name only: no content is read. Links are refused, or only named. A
 * directory with a protected name is refused before it is entered, but is no part of the list, so digests stay as they were.
 */
function entries(dir, nameLinks = false) {
  const files = [];
  const stack = [''];
  while (stack.length) {
    const relDir = stack.pop();
    for (const e of fs.readdirSync(path.join(dir, relDir), { withFileTypes: true })) {
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      if (e.isDirectory()) stack.push(...requireUnprotected([rel]));
      else if (e.isFile() || nameLinks) files.push(rel);
      else throw new Error(`${e.isSymbolicLink() ? 'link or junction' : 'unsupported entry'} inside the copy: ${rel}`);
    }
  }
  return requireUnprotected(files.sort());
}

/**
 * Digest of an entire directory: every entry, exact bytes. Recorded when a copy is moved to a backup, verified before
 * that backup is ever restored. Also proves that a target did not change since preflight.
 */
function snapshot(dir) {
  const files = entries(dir);
  const h = createHash('sha256');
  for (const rel of files) h.update(rel).update('\0').update(fs.readFileSync(path.join(dir, ...rel.split('/')))).update('\0');
  return { sha256: h.digest('hex'), files: files.length };
}

/** lstat, so a dangling link is present, not absent. null only when nothing exists; any other error is thrown. */
function lstatOrNull(p) {
  try { return fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

/**
 * The metadata file next to a backup: null when absent, which is normal for a legacy backup. One that exists but is
 * linked, unreadable or malformed throws: treating it as absent would silently accept weaker evidence. It must hold a
 * timestamp, a snapshot or both; types are checked because Date.parse and RegExp.test would coerce a wrong one.
 */
function readSidecar(full) {
  const file = `${full}.meta.json`;
  const st = lstatOrNull(file);
  if (!st) return null;
  if (!st.isFile()) throw new Error('backup metadata is not a regular file');
  let meta; try { meta = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error('backup metadata is unreadable or not valid JSON'); }
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const isDate = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v));
  const isSnapshot = (v) => isObj(v) && typeof v.sha256 === 'string' && /^[a-f0-9]{64}$/.test(v.sha256) && Number.isInteger(v.files) && v.files >= 0;
  const valid = { backedUpAt: isDate, snapshot: isSnapshot };
  const known = isObj(meta) ? Object.keys(valid).filter((k) => Object.hasOwn(meta, k)) : [];
  if (!known.length || !known.every((k) => valid[k](meta[k]))) throw new Error('backup metadata is damaged');
  return meta;
}

/**
 * Verify a backup before it may be restored. Never derives trust from the backup's current content. Links are refused
 * and damaged metadata is an error in every case: consent covers only evidence that was never recorded.
 *  - snapshot recorded in <backup>.meta.json (rc.9+): full-directory digest must match;
 *  - otherwise an installed copy with .installed.json: no unexpected entries, no links, tree hash must match;
 *  - otherwise (legacy unversioned backup with no recorded digest): unverifiable.
 */
function verifyBackup(full) {
  let st; try { st = fs.lstatSync(full); } catch (e) { return { ok: false, reason: `missing: ${e.message}` }; }
  if (st.isSymbolicLink() || !st.isDirectory()) return { ok: false, reason: 'backup is not a real directory' };
  let meta;
  try { entries(full); meta = readSidecar(full); } catch (e) { return { ok: false, reason: e.message }; }
  if (meta?.snapshot) {
    let now; try { now = snapshot(full); } catch (e) { return { ok: false, reason: e.message }; }
    return now.sha256 === meta.snapshot.sha256 && now.files === meta.snapshot.files
      ? { ok: true, method: 'snapshot' } : { ok: false, reason: `snapshot mismatch (recorded ${meta.snapshot.files} files, found ${now.files})` };
  }
  const inst = readMeta(full);
  if (inst?.treeSha256) {
    const extra = unexpectedEntries(full);
    if (extra.length) return { ok: false, reason: `unexpected entries: ${extra.join(', ')}` };
    let h; try { h = treeHash(full); } catch (e) { return { ok: false, reason: e.message }; }
    return h === inst.treeSha256 ? { ok: true, method: 'install-tree-hash' } : { ok: false, reason: 'tree hash does not match the recorded install' };
  }
  return { ok: false, unverifiable: true, reason: 'no recorded digest (legacy unversioned backup); cannot prove it is intact' };
}

const readMeta = (dest) => { try { if (!fs.lstatSync(path.join(dest, '.installed.json')).isFile()) return null; return JSON.parse(fs.readFileSync(path.join(dest, '.installed.json'), 'utf8')); } catch { return null; } };
/** Top-level entries an installed copy may contain. Anything else (files, dirs, links) is a local modification. */
const ALLOWED_TOP = new Set([...INCLUDE, '.installed.json']);
const unexpectedEntries = (dest) => fs.readdirSync(dest).filter((n) => !ALLOWED_TOP.has(n));

function findPluginCopies() {
  const found = [];
  // The directory the active Claude Code configuration uses, as in scripts/detect.mjs.
  const claudeHome = process.env.CLAUDE_CONFIG_DIR ? path.resolve(process.env.CLAUDE_CONFIG_DIR) : path.join(home, '.claude');
  const stack = [{ d: path.join(claudeHome, 'plugins'), depth: 0 }];
  while (stack.length) {
    const { d, depth } = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name === '.trash') continue; // .trash: removed skills and plugins, never loaded
      const full = path.join(d, e.name);
      if (e.name === NAME && fs.existsSync(path.join(full, 'SKILL.md'))) found.push(full);
      else if (depth < 6) stack.push({ d: full, depth: depth + 1 });
    }
  }
  return found;
}

// ------------------------------------------------- backup location and preflight ----
const refusePreflight = (blocked) => die('blocked; nothing was changed', { blocked }, 3);

/**
 * Preflight steps 1 and 2 (read-only): the physical skills directory by native realpath, without canonical()'s lexical
 * fallback, and its backup directory, of which no component may be a link. Returns { target, base, backupDir }, or
 * { target, path, reason } with missing: true only when nothing exists at the skills path (a dangling link is not that).
 */
function locate(t) {
  const failed = (reason, extra = {}) => ({ target: t, path: dirs[t], reason, ...extra });
  let base;
  try { base = fs.realpathSync.native(dirs[t]); } catch (e) {
    let missing = false; try { fs.lstatSync(dirs[t]); } catch (le) { missing = le.code === 'ENOENT'; }
    return failed(`cannot resolve the skills directory to its physical path (${e.message}); repair it or pass another directory`, { missing });
  }
  const root = path.join(path.dirname(base), `${NAME}-backups`);
  const backupDir = path.join(root, path.basename(base));
  if (backupDir === root) return failed('the skills directory is a filesystem root, so backups cannot be kept outside it; pass another directory');
  for (const p of [root, backupDir]) {
    let st; try { st = fs.lstatSync(p); } catch (e) {
      if (e.code === 'ENOENT') continue;
      return failed(`cannot inspect the backup directory ${p}: ${e.message}`);
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return failed(`backup path ${p} is a link or not a directory; move it away and run again`);
  }
  return { target: t, base, backupDir };
}

// Backup directories this run created. Removed at every exit when still empty: rmdir refuses a directory with content.
const createdDirs = [];
process.on('exit', () => { for (const d of createdDirs.reverse()) { try { fs.rmdirSync(d); } catch { /* in use */ } } });

/**
 * Preflight steps 3 and 4: creates the backup directory and renames an empty probe directory from the skills directory
 * into it, which proves same volume and writable in one step. Returns a reason, or null when both work.
 */
function probeBackupDir({ target, base, backupDir }) {
  try {
    maybeFail(target, 'backup-dir');
    for (const d of [path.dirname(backupDir), backupDir]) {
      try { fs.mkdirSync(d); createdDirs.push(d); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
    const name = `.${NAME}.probe-${process.pid}-${Date.now()}`;
    const places = [path.join(base, name), path.join(backupDir, name)];
    fs.mkdirSync(places[0]);
    try {
      maybeFail(target, 'probe');
      maybeFail(target, 'probe-exdev', 'EXDEV: cross-device link not permitted (test only)');
      fs.renameSync(...places);
    } finally {
      for (const p of places) { try { fs.rmdirSync(p); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
    }
    return null;
  } catch (e) {
    return `backup directory ${backupDir} is not usable: ${e.message}. It must be writable and on the same volume as the skills directory`;
  }
}
/** Steps 3 and 4 for every location, before the first copy of any target moves. */
function requireBackupDirs(locations) {
  const failed = locations.map((l) => ({ target: l.target, path: dirs[l.target], reason: probeBackupDir(l) })).filter((r) => r.reason);
  if (failed.length) refusePreflight(failed);
}

/**
 * Backups of one target from its backup directory and, for older installs, its skills directory, as one list sorted
 * oldest -> newest by recorded time, then trailing timestamp in the name, then mtime. A directory that exists but cannot
 * be listed stops the run: skipping it could restore an older backup from the other place. Damaged metadata is kept as
 * `damaged`, because the order is then unknown; so is metadata without a time when there is another backup. A link stays in the list, so that verification refuses it.
 */
function backups({ target, base, backupDir }) {
  const names = [base, backupDir].flatMap((dir) => {
    let list; try { list = fs.readdirSync(dir); } catch (e) {
      if (e.code === 'ENOENT') return [];
      return refusePreflight([{ target, path: dirs[target], reason: `cannot list backups in ${dir}: ${e.message}` }]);
    }
    return list.filter((n) => n.startsWith(`.${NAME}.bak-`) && !n.endsWith('.meta.json')).map((n) => [dir, n]);
  });
  const candidates = names.map(([dir, n]) => {
    const full = path.join(dir, n);
    let st; try { st = fs.lstatSync(full); } catch (e) { return refusePreflight([{ target, path: dirs[target], reason: `cannot inspect backup ${full}: ${e.message}` }]); }
    return { n, full, st };
  }).filter(({ st }) => st.isDirectory() || st.isSymbolicLink());
  const keyed = candidates.map(({ n, full, st }) => {
    let t = null; let damaged = null;
    try {
      const meta = readSidecar(full);
      t = Date.parse(meta?.backedUpAt);
      if (meta && !Number.isFinite(t) && candidates.length > 1) damaged = 'backup metadata has no time';
    } catch (e) { damaged = e.message; }
    if (!Number.isFinite(t)) { const m = n.match(/-(\d{3,})$/); t = m ? Number(m[1]) : st.mtimeMs; }
    return { name: n, full, t, damaged };
  });
  return keyed.sort((a, b) => a.t - b.t || a.name.localeCompare(b.name));
}

/**
 * One installed copy. An entry that cannot be inspected, or that contains a link, has kind 'unusable' and a reason.
 * Names decide first: contents are read only in a copy with install metadata and no unexpected top-level entry, because
 * anything else can be the user's own file. An unversioned copy gets its digest from digestOf, after consent.
 */
function state(t, dest = path.join(dirs[t], NAME)) {
  const s = { target: t, dest, digest: null };
  try {
    const st = lstatOrNull(dest);
    if (!st) return { ...s, kind: 'absent' };
    if (st.isSymbolicLink()) return { ...s, kind: 'symlink' };
    if (!st.isDirectory()) return { ...s, kind: 'unusable', reason: 'installed path is not a directory' };
    entries(dest);
    const meta = readMeta(dest);
    if (!meta) return { ...s, kind: 'unversioned' };
    s.version = meta.version;
    const extra = unexpectedEntries(dest);
    if (extra.length) return { ...s, kind: 'locally-modified', extra };
    s.digest = snapshot(dest).sha256;
    const current = treeHash(dest);
    if (current !== meta.treeSha256) return { ...s, kind: 'locally-modified' };
    return { ...s, kind: current === srcHash ? 'current' : 'other-version' };
  } catch (e) { return { ...s, kind: 'unusable', reason: `cannot inspect the installed copy: ${e.message}` }; }
}

const digestOf = (s) => (s.kind === 'unversioned' ? snapshot(s.dest).sha256 : s.digest);

/** Throws unless the target is still exactly what preflight saw: absent, or the same bytes in every entry. */
function requireUnchanged(p) {
  const now = state(p.target, p.dest);
  if (now.kind !== p.kind || digestOf(now) !== p.digest) throw new Error(`${p.dest} changed during the install (${p.kind} -> ${now.kind}); nothing in it was replaced`);
}

// ------------------------------------------------------------------ verify ----
if (cmd === 'verify') {
  const report = targets.map((t) => {
    const s = state(t);
    return { target: t, path: s.dest, installed: s.kind !== 'absent', state: s.kind, ...(s.reason ? { reason: s.reason } : {}), version: s.version ?? null, matchesThisSource: s.kind === 'current' };
  });
  const allMatch = report.every((r) => r.matchesThisSource);
  out({ ok: allMatch, sourceVersion: version, report, pluginCopies: findPluginCopies() });
  process.exit(allMatch ? 0 : 5);
}

// ---------------------------------------------------------------- rollback ----
if (cmd === 'rollback') {
  // Preflight: every target must have a usable backup directory and a restorable backup; nothing changes otherwise.
  // The location checks come before any backup candidate is read.
  const locations = targets.map(locate);
  const absent = locations.filter((l) => l.missing).map((l) => l.target);
  if (absent.length) die('skills directory does not exist; recreate it and run rollback again', { missing: absent }, 6);
  const unusable = locations.filter((l) => l.reason).map(({ target, path: p, reason }) => ({ target, path: p, reason }));
  if (unusable.length) refusePreflight(unusable);
  const plans = locations.map((l) => ({ t: l.target, l, list: backups(l) }));
  const missing = plans.filter((p) => !p.list.length).map((p) => p.t);
  if (missing.length) die('no backup to restore for some targets; nothing was changed', { missing }, 6);
  const unsafe = plans.filter(({ t }) => { try { return lstatOrNull(path.join(dirs[t], NAME))?.isSymbolicLink(); } catch { return false; } }).map((p) => p.t);
  if (unsafe.length) die('installed path is a symlink/junction; nothing was changed', { unsafe }, 6);
  // The copy that a rollback moves away may be edited or damaged, links included: only its names are checked.
  const refused = targets.flatMap((t) => {
    const dest = path.join(dirs[t], NAME);
    try { if (lstatOrNull(dest)?.isDirectory()) entries(dest, true); return []; } catch (e) { return [{ target: t, path: dest, reason: e.message }]; }
  });
  if (refused.length) die('installed copy cannot be moved away; nothing was changed', { refused }, 6);
  // Every selected backup must be proven intact before ANY target changes.
  const acceptUnverified = Boolean(flag('accept-unverified-backup'));
  const checks = plans.map(({ t, list }) => {
    const pick = list.find((k) => k.damaged) ?? list[list.length - 1];
    return { target: t, backup: pick.full, ...(pick.damaged ? { ok: false, reason: `${pick.damaged}, so the newest backup is not certain; move this backup away with its .meta.json, or repair it` } : verifyBackup(pick.full)) };
  });
  const bad = checks.filter((c) => !c.ok && !(c.unverifiable && acceptUnverified));
  if (bad.length) {
    die('backup integrity check failed; nothing was changed', {
      failed: bad.map(({ target, backup, reason, unverifiable }) => ({ target, backup, reason, unverifiable: Boolean(unverifiable) })),
      next: bad.some((b) => b.unverifiable) ? 'A legacy backup has no recorded digest. Inspect it manually; only then re-run with --accept-unverified-backup.' : 'Do not restore a corrupted backup. Keep the current version or reinstall from source.',
    }, 6);
  }

  requireBackupDirs(locations);

  // Transaction across all targets: register before the first mutation, record the phase, revert everything on failure.
  const stamp = Date.now();
  const txn = [];
  try {
    for (const { t, l, list } of plans) {
      const latest = list[list.length - 1];
      const e = { target: t, dest: path.join(l.base, NAME), backup: latest.full, displaced: path.join(l.backupDir, `.${NAME}.rolledback-${stamp}`), phase: 'registered' };
      txn.push(e);
      if (fs.existsSync(e.dest)) { fs.renameSync(e.dest, e.displaced); e.phase = 'displaced'; } else e.displaced = null;
      maybeFail(t, 'restore', 'injected rename');
      fs.renameSync(e.backup, e.dest);
      e.phase = 'restored';
    }
  } catch (err) {
    const revertFailures = [];
    for (const e of [...txn].reverse()) {
      try {
        if (e.phase === 'restored') fs.renameSync(e.dest, e.backup);           // put the backup back where it was
        if (e.displaced && fs.existsSync(e.displaced)) fs.renameSync(e.displaced, e.dest); // and the current version back in place
      } catch (re) { revertFailures.push({ target: e.target, error: re.message, backup: e.backup, displaced: e.displaced }); }
    }
    const after = targets.map((t) => { const m = readMeta(path.join(dirs[t], NAME)); return { target: t, present: fs.existsSync(path.join(dirs[t], NAME, 'SKILL.md')), version: m?.version ?? null }; });
    die(revertFailures.length ? 'rollback failed AND revert failed for some targets; backups and displaced copies were kept' : 'rollback failed; every target was returned to its version before the rollback',
      { operation: 'rollback', cause: err.message, revertFailures, after }, 4);
  }
  for (const e of txn) {
    try { fs.rmSync(`${e.backup}.meta.json`, { force: true }); } catch { /* ignore */ }
  }
  out({ ok: true, restored: txn.map((e) => ({ target: e.target, from: e.backup, displacedTo: e.displaced, version: readMeta(e.dest)?.version ?? 'unversioned', verifiedBy: checks.find((c) => c.target === e.target)?.method ?? 'accepted-unverified' })) });
  process.exit(0);
}

// ----------------------------------------------------------------- install ----
const plugins = findPluginCopies();
if (plugins.length && !flag('plugin-handled')) {
  die('a plugin-provided project-setup is installed; two active skills with the same name are ambiguous', {
    plugins,
    next: [
      'Do NOT delete the plugin (it may ship other skills such as pr-review/audit).',
      'In Claude Code run /plugin and check what that plugin contains.',
      'If it only provides project-setup: disable it. If it bundles other skills: hide just this skill (references/claude-code.md "Two active copies").',
      'Re-run with --plugin-handled once done.',
    ],
  }, 2);
}

// 1) Preflight every target. Nothing changes unless every target can proceed.
const states = targets.map((t) => state(t));
const blocked = [];
for (const s of states) {
  if (s.kind === 'symlink') blocked.push({ target: s.target, path: s.dest, reason: 'installed path is a symlink/junction; remove it or install elsewhere' });
  if (s.kind === 'unusable') blocked.push({ target: s.target, path: s.dest, reason: `${s.reason}; repair or remove it` });
  if (s.kind === 'locally-modified') blocked.push({ target: s.target, path: s.dest, reason: `installed copy was edited locally${s.extra ? ` (unexpected entries: ${s.extra.join(', ')})` : ''}; move edits to the source repo, or remove the copy` });
  if (s.kind === 'unversioned' && !flag('replace-unversioned')) blocked.push({ target: s.target, path: s.dest, reason: 'existing copy has no install metadata (v1 or hand-installed). It will be backed up and replaced only with --replace-unversioned.' });
}
const plan = states.map((s) => ({ ...s, action: s.kind === 'current' ? 'unchanged' : s.kind === 'absent' ? 'install' : 'replace' }));
// Only a replaced copy needs a backup. Its location checks run in a dry run too; they change nothing.
const locations = plan.filter((p) => p.action === 'replace').map((p) => locate(p.target));
for (const l of locations) if (l.reason) blocked.push({ target: l.target, path: l.path, reason: l.reason });
if (blocked.length) { out({ ok: false, error: 'blocked; nothing was changed', blocked, plan: plan.map(({ target, dest, kind, action }) => ({ target, path: dest, state: kind, action })) }); process.exit(3); }
if (flag('dry-run')) { out({ ok: true, dryRun: true, sourceVersion: version, plan: plan.map(({ target, dest, kind, version: v, action }) => ({ target, path: dest, state: kind, from: v ?? null, action })), preflight: 'For each copy to replace, only two checks ran: the skills directory resolves to its physical path, and no part of the backup path is a link. Creating the backup directory and the probe rename are not tested in a dry run.' }); process.exit(0); }
// Every target can proceed and an unversioned copy has consent, so its contents may be read now.
for (const p of plan) {
  try { p.digest = digestOf(p); } catch (e) { refusePreflight([{ target: p.target, path: p.dest, reason: `cannot read the installed copy: ${e.message}` }]); }
}
requireBackupDirs(locations);

// 2) Stage and verify every copy.
// An existing skills directory is written through its physical path (the one the probe used), never through a link to it.
const work = plan.filter((p) => p.action !== 'unchanged').map((p) => {
  const l = locations.find((x) => x.target === p.target);
  let base = l?.base;
  if (!base) { try { base = fs.realpathSync.native(dirs[p.target]); } catch { base = dirs[p.target]; } } // not created yet
  return { ...p, base, dest: path.join(base, NAME), backupDir: l?.backupDir };
});
const staged = [];
/** Removes one of our own temporary paths. A failure is reported with the path and never hides the original error. */
const leftovers = [];
const discard = (p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { leftovers.push({ path: p, error: e.message }); } };
const cleanupStaged = () => staged.forEach((s) => discard(s.tmp));
try {
  for (const p of work) {
    fs.mkdirSync(p.base, { recursive: true });
    const tmp = path.join(p.base, `.${NAME}.tmp-${process.pid}-${Date.now()}`);
    fs.mkdirSync(tmp); // exclusive; registered before the first write, so a partial copy is always cleaned up
    staged.push({ ...p, tmp });
    for (const rel of srcFiles) {
      const to = path.join(tmp, rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(SRC, rel), to);
    }
    const h = treeHash(tmp);
    if (h !== srcHash) throw new Error(`copy verification failed for ${p.target}`);
    fs.writeFileSync(path.join(tmp, '.installed.json'), JSON.stringify({ name: NAME, version, treeSha256: h, source: SRC, installedAt: new Date().toISOString() }, null, 2) + '\n');
  }
} catch (e) { cleanupStaged(); die(`staging failed; no installed copy was changed: ${e.message}`, { leftovers }, 4); }

// 3) Switch all targets as one transaction.
// Each target is registered in the journal BEFORE its first mutation and records how far it got, so any
// failure (rename, metadata write, install rename) reverts that target and every target switched before it.
const txn = [];
try {
  for (const s of staged) {
    const e = { target: s.target, dest: s.dest, tmp: s.tmp, backup: null, metaFile: null, phase: 'registered' };
    txn.push(e);
    maybeFail(s.target, 'before-backup');
    requireUnchanged(s);
    if (s.kind !== 'absent') {
      const backup = path.join(s.backupDir, `.${NAME}.bak-${String(s.version ?? 'unversioned').replace(/[^\w.-]/g, '_')}-${Date.now()}`);
      fs.renameSync(s.dest, backup);
      e.backup = backup; e.phase = 'old-moved';
      maybeFail(s.target, 'metadata');
      // Metadata lives NEXT TO the backup, never inside a directory whose contents we did not create.
      const metaFile = `${backup}.meta.json`;
      // Digest of the copy exactly as it was moved aside (preflight already established its state).
      const snap = snapshot(backup);
      const fd = fs.openSync(metaFile, 'wx');
      e.metaFile = metaFile; // ours from here on, also when the write fails halfway
      try { fs.writeFileSync(fd, JSON.stringify({ backedUpAt: new Date().toISOString(), replacedBy: version, from: s.version ?? 'unversioned', snapshot: snap }, null, 2) + '\n'); } finally { fs.closeSync(fd); }
      e.phase = 'meta-written';
    }
    maybeFail(s.target, 'install');
    fs.renameSync(s.tmp, s.dest);
    e.phase = 'installed';
  }
  // A target left alone is reported as matching this source, so it must still match now.
  plan.filter((p) => p.action === 'unchanged').forEach(requireUnchanged);
} catch (err) {
  const reverted = []; const revertFailures = [];
  for (const e of [...txn].reverse()) {
    try {
      if (e.phase === 'installed') fs.rmSync(e.dest, { recursive: true, force: true });
      if (e.backup) {
        if (fs.existsSync(e.dest)) throw new Error(`refusing to overwrite ${e.dest} while restoring`);
        fs.renameSync(e.backup, e.dest);
      }
      if (e.metaFile) discard(e.metaFile);
      reverted.push(e.target);
    } catch (re) { revertFailures.push({ target: e.target, error: re.message, backup: e.backup }); }
  }
  cleanupStaged();
  // Report the real end state of every target, not what we hoped for.
  const after = targets.map((t) => { const st = state(t); return { target: t, state: st.kind, version: st.version ?? null }; });
  die(revertFailures.length ? 'switch failed AND revert failed for some targets; see backups' : 'switch failed; all switched targets were restored',
    { cause: err.message, reverted, revertFailures, leftovers, after }, 4);
}
const switched = txn;

out({
  ok: true,
  sourceVersion: version,
  results: plan.map((p) => ({ target: p.target, path: p.dest, action: p.action, from: p.version ?? (p.kind === 'unversioned' ? 'unversioned' : null), to: version, backup: switched.find((s) => s.target === p.target)?.backup ?? null })),
  next: [
    'Claude Code: start a new session and confirm only one project-setup appears.',
    'Codex: start a new session and ask which skills are available; confirm project-setup comes from the expected directory (else re-run with --codex-dir).',
    'If a tool lists two copies, remove or hide the extra one before using the skill.',
  ],
});
