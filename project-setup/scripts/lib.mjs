// Shared helpers for project-setup scripts. Zero dependencies, Node 22 or 24 (see nodeSupport).
// Runs on Windows native, WSL, macOS and Linux.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { matchesPolicyPath, parseSecurityPolicy, readSecurityPolicy } from '../assets/tools/security-policy.mjs';

export const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const IS_WINDOWS = process.platform === 'win32';

/** Paths the skill may ever write inside a project. apply.mjs refuses anything else. */
export const WRITE_ALLOWLIST = [
  'AGENTS.md', '**/AGENTS.md',
  'CLAUDE.md', '**/CLAUDE.md',
  'TODO.md',
  '.gitignore',
  '.env.example',
  '.ai/**',
  'docs/**',
  '.claude/settings.json',
  '.claude/agents/**',
  '.codex/agents/**',
];

/** Tools that 3.x installed and 4.0.0 no longer ships: setup neither changes nor removes them. */
export const RETIRED_TOOLS = ['.ai/tools/guard-raw-git.mjs', '.ai/tools/guard-raw-git-core.mjs', '.ai/tools/hooks-selftest.mjs'];

/** Paths the skill must never write, even if an allowlist entry matches. */
export const WRITE_DENYLIST = [
  ...RETIRED_TOOLS,
  '.git/**', '**/.git/**',
  '.claude/settings.local.json', 'CLAUDE.local.md',
  '.codex/config.toml',
  'node_modules/**', '**/node_modules/**',
];

/** Drafts of a run and templates of a copy or backup of this skill: never instructions of the project. */
export const isSetupMaterial = (relPosix) => /^\.ai\/\.run\/|(?:^|\/)(?:project-setup|\.project-setup\.(?:bak|rolledback)-[^/]*)\/assets\/templates\//.test(relPosix);

/**
 * Whether the module with this import.meta.url was launched directly. Compares resolved paths and, failing that, native
 * real paths, so a launch through a junction (tested) or an 8.3 short name (untested) still runs the CLI; a launch path
 * that missed it would print nothing.
 */
export function isEntryPoint(importMetaUrl) {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(importMetaUrl);
  const fold = (p) => (IS_WINDOWS ? p.toLowerCase() : p);
  if (fold(path.resolve(process.argv[1])) === fold(path.resolve(self))) return true;
  try { return fold(fs.realpathSync.native(process.argv[1])) === fold(fs.realpathSync.native(self)); } catch { return false; }
}

export function fail(message, code = 1, extra = {}) {
  process.stdout.write(JSON.stringify({ ok: false, error: message, ...extra }, null, 2) + '\n');
  process.exit(code);
}

export function ok(payload) {
  process.stdout.write(JSON.stringify({ ok: true, ...payload }, null, 2) + '\n');
}

/**
 * `switches` names the yes/no options of the calling command. A value for one of them (attached or as the next token) is a
 * usage error: `--confirm-manual-resolution false` used to be stored as the string "false", which is truthy.
 */
export function parseArgs(argv, switches = []) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      const bare = next === undefined || next.startsWith('--');
      const sw = switches.find((s) => key === s || key.startsWith(`${s}=`));
      if (sw !== undefined && (key !== sw || !bare)) fail(`--${sw} is a yes/no switch and takes no value`);
      if (bare) args[key] = true;
      else { args[key] = next; i++; }
    } else args._.push(a);
  }
  return args;
}

export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, shell: false, ...opts });
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim(), error: r.error };
}

export function git(args, cwd) {
  return run('git', args, { cwd });
}

// Larger than any realistic name list. Node's default of 1 MiB cut off an ignored node_modules listing.
const LISTING_BUFFER = 256 * 1024 * 1024;

/**
 * The records of a Git command with NUL-separated output, untrimmed: a name may start with a space, and the first status
 * record usually does. A listing that failed, was cut off or does not end in NUL throws GIT_LISTING, because a partial
 * list would silently drop names that later checks rely on. No output at all is an empty list.
 */
export function gitNul(args, cwd) {
  const failed = () => Object.assign(new Error(`GIT_LISTING: git ${args[0]} failed or returned an incomplete list; nothing was assumed`), { code: 'GIT_LISTING' });
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, shell: false, maxBuffer: LISTING_BUFFER });
  if (r.error || r.signal || r.status !== 0 || typeof r.stdout !== 'string') throw failed();
  if (r.stdout === '') return [];
  if (!r.stdout.endsWith('\0')) throw failed();
  return r.stdout.slice(0, -1).split('\0');
}

/** Every uncommitted path, untracked files one by one. Both names of a rename or copy count. Throws GIT_LISTING. */
export function gitDirtyPaths(cwd) {
  const records = gitNul(['status', '--porcelain=v1', '-z', '--untracked-files=all'], cwd);
  const failed = () => Object.assign(new Error('GIT_LISTING: git status returned an incomplete list; nothing was assumed'), { code: 'GIT_LISTING' });
  const paths = new Set();
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (rec.length < 4 || rec[2] !== ' ') throw failed();
    paths.add(rec.slice(3));
    if (!/[RC]/.test(rec.slice(0, 2))) continue;
    i++;
    if (!records[i]) throw failed();
    paths.add(records[i]);
  }
  return [...paths];
}

let REPO_ROOT = null;
export function repoRoot(start = process.cwd()) {
  const r = git(['rev-parse', '--show-toplevel'], start);
  if (r.status === 0 && r.stdout) { REPO_ROOT = path.resolve(r.stdout); return REPO_ROOT; }
  return null;
}

/**
 * Establishes an explicit project root through the filesystem alone, for `apply.mjs diff`: no Git
 * invocation and no `.git` requirement. The supplied path must be an existing directory and must not itself be a
 * link or junction; ancestor aliases are resolved by the native realpath. Once set, secureDir anchors at this root and
 * never falls back to repoRoot(), so a review cannot start `git rev-parse` through a helper. It establishes a
 * containment root, not a claim that Git recognizes a repository there.
 */
export function setFilesystemRoot(value) {
  const refuse = () => Object.assign(new Error('APPLY_ROOT: explicit project root is not a safe existing directory'), { code: 'APPLY_ROOT' });
  if (typeof value !== 'string' || value === '') throw refuse();
  const abs = path.resolve(value);
  let real;
  try {
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink() || !st.isDirectory()) throw refuse();
    real = realRootOf(abs);
  } catch { throw refuse(); }
  REPO_ROOT = real;
  return real;
}

// Path-safety refusals (a link, a junction, a non-directory segment, an escape) carry the offending path in
// `unsafePath`, so a caller can report "unsafe path: <path>" without parsing the message.
function unsafe(message, unsafePath) {
  return Object.assign(new Error(message), { unsafePath });
}

export function toPosix(p) {
  return p.split(path.sep).join('/');
}

/** gitignore-flavoured glob -> RegExp, matched against repo-relative POSIX paths. */
export function globToRegExp(glob) {
  let g = glob.replace(/^\.\//, '');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        const prevSlash = i === 0 || g[i - 1] === '/';
        const nextSlash = g[i + 2] === '/';
        if (prevSlash && nextSlash) { re += '(?:.*/)?'; i += 2; continue; }
        if (prevSlash && i + 2 === g.length) { re += '.*'; i += 1; continue; }
        re += '.*'; i += 1; continue;
      }
      re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if ('\\^$+.()|{}[]'.includes(c)) re += '\\' + c;
    else re += c;
  }
  // A bare name with no slash matches at any depth (gitignore semantics).
  if (!g.includes('/')) re = '(?:.*/)?' + re;
  return new RegExp('^' + re + '$', IS_WINDOWS ? 'i' : '');
}

export function matchesAny(relPosix, globs) {
  return globs.some((g) => globToRegExp(g).test(relPosix));
}

export function loadSecretSpec() {
  return JSON.parse(fs.readFileSync(path.join(SKILL_DIR, 'data', 'secret-paths.json'), 'utf8'));
}

/**
 * The absolute path of the control file .ai/<name>, or null when it is absent. Throws when .ai or the file itself is a link
 * (a dangling one included), has another type, or cannot be inspected: whoever controls the link target would otherwise
 * control what the setup protects or owns. Filesystem only, no Git.
 */
export function controlFile(root, name) {
  let abs = path.resolve(String(root));
  for (const [seg, wanted] of [['.ai', 'isDirectory'], [name, 'isFile']]) {
    abs = path.join(abs, seg);
    const rel = seg === name ? `.ai/${name}` : seg;
    let st;
    try { st = fs.lstatSync(abs); } catch (e) { if (e && e.code === 'ENOENT') return null; throw e; }
    if (st.isSymbolicLink()) throw unsafe(`link or junction rejected: ${rel}`, rel);
    if (!st[wanted]()) throw unsafe(`unexpected file type: ${rel}`, rel);
  }
  return abs;
}

/**
 * The one decision about a recorded policy that is absent (`sha` null): its project patterns are unknown, so nothing may
 * stand in for them. `manifest` is any JSON value: whatever else is wrong with it, a `files` that names the policy counts.
 */
export const policyMissing = (manifest, sha) => sha === null && !!manifest?.files && Object.hasOwn(manifest.files, '.ai/security-paths.json');

export const POLICY_MISSING = 'the manifest records .ai/security-paths.json, but the file is missing; restore it from Git or a backup';

/** policyMissing for an absent installed policy, from the installed manifest. One that is absent or not JSON records nothing. */
export function recordedPolicyMissing(root) {
  const file = controlFile(root, 'manifest.json');
  if (file === null) return false;
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  let manifest;
  try { manifest = JSON.parse(text); } catch { return false; }
  return policyMissing(manifest, null);
}

/**
 * The effective secret-path policy: the shipped defaults for root null, otherwise the installed
 * <root>/.ai/security-paths.json of an explicit filesystem root (no Git lookup). Only an ABSENT installed policy falls back
 * to the skill, and only when the manifest does not record one; a present malformed one throws the policy reader's own error, a linked,
 * unreadable or recorded but missing one POLICY_IO, never the defaults.
 * Returns the reader's validated snapshot (source references included) as fresh data, and `text`: the installed text or null.
 */
export function loadEffectivePolicy(root = null) {
  const io = (source) => Object.assign(new Error(`POLICY_IO: cannot read security policy: ${source}`), { code: 'POLICY_IO' });
  const read = (abs, source) => { try { return fs.readFileSync(abs, 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return null; throw io(source); } };
  let installed = null;
  if (root !== null) { try { installed = controlFile(root, 'security-paths.json'); } catch { throw io('.ai/security-paths.json'); } }
  let text = installed === null ? null : read(installed, '.ai/security-paths.json');
  if (root !== null && text === null) {
    let missing;
    // An unreadable manifest cannot show that no policy was recorded.
    try { missing = recordedPolicyMissing(root); } catch { throw io('.ai/security-paths.json'); }
    if (missing) throw Object.assign(new Error(`POLICY_IO: ${POLICY_MISSING}`), { code: 'POLICY_IO' });
  }
  const source = text === null ? 'skill' : 'project';
  if (text === null) text = read(path.join(SKILL_DIR, 'data', 'secret-paths.json'), 'data/secret-paths.json');
  if (text === null) throw io('data/secret-paths.json');
  const { sourceSchema, policy, effectivePatterns } = parseSecurityPolicy(text);
  return { source, text: source === 'project' ? text : null, sourceSchema, policy, effectivePatterns };
}

// A candidate that fails the structural path checks is treated as secret: callers then refuse or skip it, and invalid
// input is never normalized into acceptance. A malformed policy is not a path problem: its error propagates.
const INVALID_PATH_CODES = new Set(['POLICY_PATH_TYPE', 'POLICY_PATH_NUL', 'POLICY_PATH_ABSOLUTE', 'POLICY_PATH_CANONICAL']);

/** Shared policy semantics (assets/tools/security-policy.mjs): anchors, host-independent case, Windows aliases. */
export function isSecretPath(relPosix, spec = loadSecretSpec()) {
  try {
    return matchesPolicyPath(relPosix, spec);
  } catch (e) {
    if (e instanceof Error && Object.prototype.hasOwnProperty.call(e, 'code') && INVALID_PATH_CODES.has(e.code)) return true;
    throw e;
  }
}

/**
 * Throws if a file passed to a script as input (content, keys, allow lists) is, or resolves to, a path that one of
 * `policies` protects, inside or outside the repository. Callers pass the shipped AND the installed policy. Checked BEFORE
 * the file is opened, so its bytes can never reach drafts or error messages. Both the spelling given and the canonical
 * destination are checked. The destination is resolved once and returned: callers open only that path, so a link swapped
 * after the check cannot redirect the read. A root-anchored entry names a path of this repository, so it is matched against
 * repository-relative spellings only: a nested or external file with the same base name is not that file.
 * Errors carry the code INPUT_UNRESOLVED or INPUT_PROTECTED.
 */
export function assertNotSecretInput(p, policies) {
  const abs = path.resolve(String(p));
  const refuse = (code, message) => Object.assign(new Error(`${message}: ${path.basename(abs)}`), { code });
  let real;
  try { real = realRootOf(abs); } catch { throw refuse('INPUT_UNRESOLVED', 'refusing input that cannot be resolved'); }
  let realRoot = null;
  if (REPO_ROOT) { try { realRoot = realRootOf(REPO_ROOT); } catch { realRoot = null; } }
  const inRepo = [];
  for (const [file, base] of [[abs, REPO_ROOT], [abs, realRoot], [real, realRoot]]) {
    if (base && file !== base && isInside(base, file)) inRepo.push(toPosix(path.relative(base, file)));
  }
  const full = [abs, real].map((f) => toPosix(f).replace(/^[A-Za-z]:/, '').replace(/^\/+/, ''));
  for (const spec of policies) {
    const anywhere = { schema: 2, projectPatterns: [], patterns: readSecurityPolicy(spec).effectivePatterns.filter((e) => e.anchor === 'any').map(({ anchor, glob }) => ({ anchor, glob })) };
    if (inRepo.some((f) => isSecretPath(f, spec)) || full.some((f) => isSecretPath(f, anywhere))) {
      throw refuse('INPUT_PROTECTED', 'refusing to read a secret-pattern file as input');
    }
  }
  return real;
}

/** Normalize text for hashing so CRLF/LF and BOM differences (git autocrlf on Windows) do not register as user edits. */
export function normalizeText(input) {
  let s = Buffer.isBuffer(input) ? input.toString('utf8') : String(input);
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  s = s.replace(/\r\n?/g, '\n');
  if (!s.endsWith('\n')) s += '\n';
  return s;
}

export function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function normalizedHash(text) {
  return sha256(normalizeText(text));
}

// Shipped files that setup installs as they are, each for its exact target. The runtime files come from the catalog.
export const SHIPPED = new Map([
  ['.ai/security-paths.json', 'data/secret-paths.json'],
  ['.ai/agents/reviewer.md', 'assets/agents/reviewer.md'],
  ['.ai/agents/docs-sync.md', 'assets/agents/docs-sync.md'],
  ['.claude/agents/reviewer.md', 'assets/wrappers/claude-reviewer.md'],
  ['.claude/agents/docs-sync.md', 'assets/wrappers/claude-docs-sync.md'],
  ['.codex/agents/reviewer.toml', 'assets/wrappers/codex-reviewer.toml'],
  ['.codex/agents/docs_sync.toml', 'assets/wrappers/codex-docs_sync.toml'],
]);

/** Hash of the exact bytes on disk; used for apply preconditions. null when missing. */
export function rawFileHash(absPath) {
  try { return sha256(fs.readFileSync(absPath)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

export function detectEol(text) {
  return /\r\n/.test(text) ? '\r\n' : '\n';
}

export const ENV_TEMPLATE_RE = /^\.env\.example$/;
/** Run file, outside vault/files: the hashes of the template env-keys.mjs merged and of the copy it staged. */
export const TEMPLATE_RECORD = 'env-template.json';

const ENV_SECRETISH = /(SECRET|TOKEN|PASSWORD|PASSWD|PASS$|PRIVATE|CREDENTIAL|API_?KEY|ACCESS_?KEY|_KEY$|DSN|SALT|SIGNING|CERT)/i;
const ENV_PLACEHOLDER = /^(|<[^>]*>|changeme|change_me|xxx+|your[_-].*|example.*|placeholder|todo|redacted|\*+|""|'')$/i;

// What is left of `NAME=   # required`: a comment and no value. Text right behind the `#` can be a value that somebody typed
// (dotenv drops it), and a comment can hold a pasted key (16 letters and digits in a row, both kinds) or a URL with a
// password: these keep the stricter state. A name like S3_BUCKET_NAME and a port in a URL are no key and no password.
const ENV_NOTE = /^#+(?:\s(?!.*(?:(?=[A-Za-z0-9]{0,15}\d)(?=[A-Za-z0-9]{0,15}[A-Za-z])[A-Za-z0-9]{16}|:\/\/[^/?#\s:]{0,200}:[^/?#@\s]{1,200}@)).*)?$/;

// A quoted value after `NAME=` (or dotenv's `NAME: `), also on a later line or under a name that is not reported. It ends where dotenv
// ends it: at the next unescaped quote of the same kind with only a comment after it on that line.
const ENV_QUOTE_START = /[^\S\n]*(?:export[^\S\n]+)?[\w.-]+(?:\s*=|:\s)\s*(?=['"`])/y;
const ENV_QUOTED = /(['"`])((?:\\\1|(?!\1)[^])*)\1[^\S\n]*(?:#[^\n]*)?(?=\n|$)/y;

/**
 * Key names and value classifications of an env template, never values. The draft review classifies vault files with
 * the same rules: one entry per assignment, in file order, duplicates kept, 1-based line numbers. The later lines of a
 * quoted multi-line value are part of the value: one like `abc=` (the end of a key) is never reported as a name.
 * A quote that never closes throws ENV_TEMPLATE_QUOTE, because nobody can tell its value from the names after it.
 * Pure: no filesystem, process or environment access.
 */
export const classifyEnvTemplate = (text) => scanEnvTemplate(text).entries;

/** The lines of a template as dotenv's own pattern starts them, so that every line number means the same line. Pure. */
export const templateLines = (text) => text.replace(/\r\n?|[\u2028\u2029]/g, '\n').split('\n');

/** The names whose value dotenv reads as empty, `NAME= # comment` included; also when a doubtful comment gives it a stricter state. Pure. */
export const emptyEnvNames = (text) => scanEnvTemplate(text).empty;

/** The names that a line like `# NAME=` holds commented out. Such a line inside a quoted value does not count. Pure. */
export const commentedEnvNames = (text) => scanEnvTemplate(text).commented;

/** The 1-based numbers of the lines that continue a quoted value: their text is never shown. Pure. */
export const envValueLines = (text) => scanEnvTemplate(text).valueLines;

function scanEnvTemplate(text) {
  if (typeof text !== 'string') throw Object.assign(new Error('ENV_TEMPLATE_TEXT: text must be a string'), { code: 'ENV_TEMPLATE_TEXT' });
  const all = templateLines(text);
  text = all.join('\n');
  const entries = [];
  const commented = new Set();
  const valueLines = new Set();
  const empty = new Set();
  let offset = 0;
  let valueEnd = 0; // the end of the last multi-line value
  all.forEach((line, i) => {
    const start = offset;
    offset += line.length + 1;
    if (start < valueEnd) { valueLines.add(i + 1); return; }
    const off = line.match(/^\s*#[\s#]*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=/);
    if (off) { commented.add(off[1]); return; }
    let multiline = null;
    ENV_QUOTE_START.lastIndex = start;
    if (ENV_QUOTE_START.test(text)) {
      const open = ENV_QUOTE_START.lastIndex;
      ENV_QUOTED.lastIndex = open;
      const q = ENV_QUOTED.exec(text);
      const end = q && open + q[0].length;
      if (q && end > start + line.length) { multiline = q[2]; valueEnd = end; }
      else if (!q && !text.slice(open + 1).split('\n', 1)[0].replace(/\\./g, '').includes(text[open])) {
        throw Object.assign(new Error(`ENV_TEMPLATE_QUOTE: a quoted value that starts on line ${i + 1} has no clear end`), { code: 'ENV_TEMPLATE_QUOTE', line: i + 1 });
      }
    }
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)(?:\s*=|:(?=\s|$))\s*([^\n]*)$/);
    if (!m) return;
    const [, name, rawValue] = m;
    const value = multiline?.trim() ?? (ENV_NOTE.test(rawValue) ? '' : rawValue).replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2');
    if (value === '' || (multiline === null && /^(?:(['"`])\1)?\s*#/.test(rawValue))) empty.add(name);
    let state;
    if (ENV_PLACEHOLDER.test(value)) state = value === '' ? 'empty' : 'placeholder';
    else if (ENV_SECRETISH.test(name) || /:\/\/[^/\s]*:[^@\s]+@/.test(value)) state = 'possible-real-secret';
    else state = 'non-placeholder';
    entries.push({ name, line: i + 1, valueState: state });
  });
  return { entries, commented, valueLines, empty };
}

/**
 * Run ids become directory names. Strict charset, no separators, no dot-only segments.
 * `review` names the review-artifact directory .ai/.run/review, so it and every alias that reaches the same
 * directory on a case-insensitive or Windows filesystem (any case, trailing dots and spaces) are reserved before the
 * ordinary check. Otherwise a setup run could adopt, clean up or journal the review artifacts. The comparison never
 * turns an invalid id into an accepted one.
 */
export function validateRunId(id) {
  const s = id === undefined || id === null || id === true ? '' : String(id);
  if (s.replace(/[. ]+$/g, '').toLowerCase() === 'review') {
    const e = new Error('RUN_ID_RESERVED: run id is reserved for review artifacts');
    e.code = 'RUN_ID_RESERVED';
    throw e;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{3,63}$/.test(s) || s.includes('..')) {
    throw new Error(`invalid run id "${s}": use 4-64 chars [A-Za-z0-9._-], starting alphanumeric, no ".."`);
  }
  return s;
}

/**
 * Canonical identity of an existing path for comparisons. Uses the native resolver when available: on Windows,
 * fs.realpathSync (JS) can keep 8.3 short names (C:/Users/ABCDEF~1.XYZ) while realpathSync.native returns the long
 * name, so the same directory would otherwise compare as two. Case-folded on Windows. Missing paths fall back to
 * path.resolve.
 */
export function canonicalPath(p) {
  let real;
  try { real = fs.realpathSync.native ? fs.realpathSync.native(p) : fs.realpathSync(p); } catch { real = path.resolve(p); }
  real = path.resolve(real);
  return IS_WINDOWS ? real.toLowerCase() : real;
}

function realRootOf(root) {
  return fs.realpathSync.native ? fs.realpathSync.native(root) : fs.realpathSync(root);
}

/** The one containment rule. A name that only starts with two dots (`..data`) is an ordinary name inside the parent. */
export function isInside(parentReal, childReal) {
  const rel = path.relative(parentReal, childReal);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** true when an instruction file is, through a link, its sibling AGENTS.md: the shared rules are then loaded already. */
export function isSiblingAgents(root, relPosix) {
  try {
    const abs = path.join(root, ...relPosix.split('/'));
    return realRootOf(abs) === realRootOf(path.join(path.dirname(abs), 'AGENTS.md'));
  } catch { return false; }
}

// The run vault holds templates and backups: its new files and directories are private to the user
// where the system supports it.
const isVaultPath = (relPosix) => /^\.ai\/\.run\/[^/]+\/vault(\/|$)/.test(relPosix);

/**
 * Resolve (and optionally create) a directory under the repo, one segment at a time.
 * Every existing segment must be a real directory: symlinks and Windows junctions are rejected
 * (Node reports junctions as symbolic links). The final real path must stay inside the repo.
 */
export function secureDir(root, segments, { create = false } = {}) {
  // Anchor is always the repository root. A subdirectory is never trusted as a root, because the
  // subdirectory itself may be a link (rc.2 bug: vault/backup replaced by a junction). A root established by
  // setFilesystemRoot is used as it is: the Git lookup below runs only when no root has been established at all.
  if (!REPO_ROOT) repoRoot(root);
  if (!REPO_ROOT || path.resolve(root) !== REPO_ROOT) throw new Error(`secureDir must be anchored at the repository root (got ${root})`);
  const realRoot = realRootOf(root);
  let cur = root;
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || /[\\/]/.test(seg)) throw unsafe(`invalid path segment "${seg}"`, toPosix(path.relative(root, cur)));
    cur = path.join(cur, seg);
    const rel = toPosix(path.relative(root, cur));
    let st = null;
    try { st = fs.lstatSync(cur); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (st) {
      if (st.isSymbolicLink()) throw unsafe(`link or junction rejected: ${rel}`, rel);
      if (!st.isDirectory()) throw unsafe(`not a directory: ${rel}`, rel);
    } else if (create) {
      fs.mkdirSync(cur, { mode: isVaultPath(rel) ? 0o700 : 0o777 }); // non-recursive on purpose: each segment is checked
    } else {
      return null;
    }
  }
  const real = realRootOf(cur);
  if (!isInside(realRoot, real)) throw unsafe(`directory resolves outside the repository: ${toPosix(path.relative(root, cur))}`, toPosix(path.relative(root, cur)));
  return cur;
}

/** Resolve a repo-relative path safely. Rejects absolute paths, traversal, and symlinked components. */
export function safeResolve(root, rel) {
  if (!rel || path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) throw unsafe(`absolute or empty path rejected: ${rel}`, String(rel));
  const posix = rel.replace(/\\/g, '/');
  if (posix.split('/').some((seg) => seg === '..')) throw unsafe(`path traversal rejected: ${rel}`, posix);
  const abs = path.resolve(root, posix);
  if (!isInside(root, abs)) throw unsafe(`path escapes repository: ${rel}`, posix);
  // Refuse to traverse or replace symlinks / junctions.
  let cur = root;
  for (const seg of posix.split('/')) {
    cur = path.join(cur, seg);
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) throw unsafe(`symlink in path rejected: ${toPosix(path.relative(root, cur))}`, toPosix(path.relative(root, cur)));
    } catch (e) {
      if (e.code === 'ENOENT') break;
      throw e;
    }
  }
  // Containment by real path for the deepest existing ancestor (defence in depth for junctions).
  let probe = abs;
  while (!fs.existsSync(probe) && probe !== root) probe = path.dirname(probe);
  if (!isInside(realRootOf(root), realRootOf(probe))) throw unsafe(`path resolves outside the repository: ${rel}`, posix);
  return { abs, rel: posix };
}

function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

/**
 * Write via temp file + rename in the same directory: all bytes, or an error and the old file. Retries transient Windows
 * locks (AV, indexer, editors). A replaced file keeps its permission bits, set before the rename; `mode` overrides them.
 */
export function atomicWrite(absPath, data, { mode } = {}) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  let bits = mode;
  if (bits === undefined) {
    try { const st = fs.lstatSync(absPath); if (st.isFile()) bits = st.mode & 0o777; } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  const tmp = `${absPath}.ps-tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  // 'wx' = exclusive create: never opens (or follows) something that already exists at the temp name.
  const fd = fs.openSync(tmp, 'wx', bits ?? 0o666);
  try {
    try {
      for (let done = 0; done < buf.length;) {
        const n = fs.writeSync(fd, buf, done, buf.length - done);
        if (!(n > 0)) throw new Error(`write made no progress: ${path.basename(absPath)}`);
        done += n;
      }
      if (bits !== undefined && !IS_WINDOWS) fs.fchmodSync(fd, bits); // the umask may have removed bits at creation
    } finally { fs.closeSync(fd); }
    for (let attempt = 0; ; attempt++) {
      try { fs.renameSync(tmp, absPath); return; } catch (e) {
        if (attempt === 7 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
        sleep(50 * 2 ** attempt);
      }
    }
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* the first error is the one to report */ }
    throw e;
  }
}

export function readJsonFile(absPath) {
  return JSON.parse(fs.readFileSync(absPath, 'utf8').replace(/^\uFEFF/, ''));
}

export function hostId() {
  let user;
  // os.userInfo() throws inside the Codex sandbox on Windows.
  try { user = os.userInfo().username; } catch { user = process.env.USERNAME || process.env.USER || 'unknown'; }
  return `${os.hostname()}:${user}`;
}

export const VERSION_UNREADABLE = 'the VERSION of this skill cannot be read: install the skill again';
/** null when VERSION cannot be read. */
export function skillVersion() {
  try { return fs.readFileSync(path.join(SKILL_DIR, 'VERSION'), 'utf8').trim(); } catch { return null; }
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** Semantic version order: negative, 0 or positive; null when either is not a semantic version. Build metadata is ignored. */
export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => (typeof v === 'string' ? SEMVER.exec(v) : null));
  if (!x || !y) return null;
  const order = (p, q) => (p < q ? -1 : p > q ? 1 : 0);
  for (let i = 1; i <= 3; i++) { const c = order(BigInt(x[i]), BigInt(y[i])); if (c) return c; }
  if (x[4] === undefined || y[4] === undefined) return order(x[4] === undefined ? 1 : 0, y[4] === undefined ? 1 : 0);
  const [p, q] = [x[4].split('.'), y[4].split('.')];
  const numeric = (s) => /^\d+$/.test(s);
  for (let i = 0; i < Math.min(p.length, q.length); i++) {
    // BigInt, because a numeric identifier has no upper limit; a numeric one sorts before a textual one.
    const c = numeric(p[i]) && numeric(q[i]) ? order(BigInt(p[i]), BigInt(q[i]))
      : numeric(p[i]) !== numeric(q[i]) ? (numeric(p[i]) ? -1 : 1) : order(p[i], q[i]);
    if (c) return c;
  }
  return p.length - q.length;
}

/**
 * Why this skill must not work on a project whose valid manifest records `recorded`, or null. The unreadable value itself
 * is never part of the message. A running version that is not one compares with nothing and gives null.
 */
export function recordedVersionIssue(recorded, running) {
  if (compareVersions(recorded, recorded) === null) return 'the skillVersion in .ai/manifest.json is not a version: restore the manifest from Git';
  return compareVersions(recorded, running) > 0 ? `this repository was set up by a newer version: use project-setup ${recorded} or later` : null;
}

/** Whether a Node version is supported. On Windows, Node before 22.23 reports incomplete file identities. */
export function nodeSupport(version, platform) {
  const [major, minor] = version.replace(/^v/, '').split('.').map(Number);
  const supported = major === 24 || (major === 22 && (platform !== 'win32' || minor >= 23));
  return { supported, detail: `Node ${version} is ${supported ? '' : 'not '}supported; supported: ${platform === 'win32' ? '22.23 or later in 22' : '22'}, and 24` };
}

/** Throws if `abs` exists and is a symlink/junction. Missing is fine. */
export function assertNotLink(abs) {
  let st = null;
  try { st = fs.lstatSync(abs); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (st && st.isSymbolicLink()) throw unsafe(`link or junction rejected: ${abs}`, abs);
  if (st && !st.isFile()) throw unsafe(`not a regular file: ${abs}`, abs);
}

/**
 * Write `data` to the repo-relative file `relPosix`: re-validate the whole directory chain from the
 * repository root (creating directories if asked), refuse a linked leaf, then write via exclusive temp +
 * rename (rename replaces a path; it never writes through a link).
 */
export function writeInRepo(root, relPosix, data, { createDirs = true } = {}) {
  const segs = relPosix.split('/').filter(Boolean);
  const dir = secureDir(root, segs.slice(0, -1), { create: createDirs });
  if (!dir) throw new Error(`directory missing: ${segs.slice(0, -1).join('/')}`);
  const abs = path.join(dir, segs[segs.length - 1]);
  assertNotLink(abs);
  atomicWrite(abs, data, isVaultPath(relPosix) ? { mode: 0o600 } : {});
  return abs;
}

/** Read a repo-relative file after validating its directory chain and refusing a linked leaf. */
export function readInRepo(root, relPosix) {
  const segs = relPosix.split('/').filter(Boolean);
  const dir = secureDir(root, segs.slice(0, -1));
  if (!dir) throw new Error(`directory missing: ${segs.slice(0, -1).join('/')}`);
  const abs = path.join(dir, segs[segs.length - 1]);
  assertNotLink(abs);
  return fs.readFileSync(abs);
}
