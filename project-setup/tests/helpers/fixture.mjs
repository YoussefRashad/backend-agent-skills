import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const skill = fileURLToPath(new URL('../../', import.meta.url));
export const read = file => fs.readFileSync(file, 'utf8');
export const asset = rel => read(path.join(skill, rel));
export const json = value => JSON.stringify(value, null, 2) + '\n';
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export function normalizedHash(text) {
  const lf = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  return sha(lf.endsWith('\n') ? lf : lf + '\n');
}
export const full = text => ({ ownership: 'full', sha256: normalizedHash(text) });
export const keys = (managed, omissions) => ({ ownership: 'keys', managed, ...(omissions && { omissions }) });
export const manifest = (files = {}, extra = {}) => ({
  schema: 3, skill: 'project-setup', skillVersion: asset('VERSION').trim(),
  mode: 'fresh', agents: [], sourceCommit: null, files, ...extra,
});

export function put(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' || Buffer.isBuffer(data) ? data : json(data));
  return file;
}

export function linkDir(target, link) {
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}

export function linkFile(t, f, target, file) {
  if (process.platform === 'win32' && process.env.CI === undefined) {
    const probe = path.join(f.tmp, 'file-link-probe');
    try {
      fs.symlinkSync(path.join(f.tmp, 'gitconfig'), probe, 'file');
    } catch (error) {
      if (error.code !== 'EPERM') throw error;
      t.skip('Windows denied the file symlink probe (EPERM). Enable Developer Mode or grant symlink privileges.');
      return false;
    }
    fs.unlinkSync(probe);
  }
  fs.symlinkSync(target, file, 'file');
  return true;
}

export function success(result) {
  assert.equal(result.code, 0, result.stderr || result.stdout);
  return result.json;
}

export function fixture(t, files = {}, { git = true, id = 'run-0001' } = {}) {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ps-')));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }));
  const root = path.join(tmp, 'repo');
  const home = path.join(tmp, 'home');
  const claude = path.join(home, '.claude');
  const codex = path.join(home, '.codex');
  for (const dir of [root, claude, codex]) fs.mkdirSync(dir, { recursive: true });
  const env = {
    ...(process.env.NODE_OPTIONS && { NODE_OPTIONS: process.env.NODE_OPTIONS }),
    ...Object.fromEntries(['PATH', 'PATHEXT', 'SystemRoot', 'ComSpec', 'WINDIR', 'LANG']
      .filter(k => process.env[k] !== undefined).map(k => [k, process.env[k]])),
    HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex,
    TEMP: tmp, TMP: tmp, TMPDIR: tmp, XDG_CONFIG_HOME: home,
    GIT_CONFIG_GLOBAL: put(path.join(tmp, 'gitconfig'),
      '[user]\n name = Fixture\n email = fixture@example.invalid\n[core]\n autocrlf = false\n[init]\n defaultBranch = main\n'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  };
  const at = rel => path.resolve(root, rel);
  const write = (rel, data) => put(at(rel), data);
  const get = rel => read(at(rel));
  const exists = rel => fs.existsSync(at(rel));
  function run(exe, args, options = {}) {
    const r = spawnSync(exe, args, {
      cwd: options.cwd ?? root, env: { ...env, ...options.env }, input: options.input,
      encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 4 * 1024 * 1024,
    });
    if (r.error) throw r.error;
    assert.equal(r.signal, null, r.stderr);
    let parsed = null;
    try { parsed = JSON.parse(r.stdout); } catch { /* Some CLIs return plain text. */ }
    return { code: r.status, stdout: r.stdout, stderr: r.stderr, json: parsed };
  }
  const gitRun = (...args) => {
    const r = run('git', args);
    success(r);
    return r.stdout.trim();
  };
  if (git) gitRun('init', '-q');
  for (const [file, data] of Object.entries(files)) write(file, data);
  const node = (args, options = {}) => run(process.execPath, [
    ...(options.preload ? ['--import', pathToFileURL(options.preload).href] : []), ...args,
  ], options);
  const script = (name, args = [], options) => node([path.join(skill, 'scripts', name + '.mjs'), ...args], options);
  return forRun(id);
  function forRun(id) {
    const runDir = at('.ai/.run/' + id);
    const apply = (op, args = [], options) => script('apply', [op, '--run-id', id, ...args], options);
    function begin() {
      success(script('lock', ['acquire', '--run-id', id]));
      success(apply('init'));
      return runDir;
    }
    const draft = (target, data) => put(path.join(runDir, 'drafts', target), data);
    const prepare = (args = [], options) => apply('prepare', args.includes('--mode') ? args : ['--mode', 'fresh', ...args], options);
    const prepareApproved = (paths, args = [], options) => {
      assert.ok(Array.isArray(paths) && paths.length);
      return prepare([...args, '--approve-user-content', paths.join(',')], options);
    };
    const diff = options => apply('diff', ['--project', root], options);
    const commit = (hash, options) => apply('commit', ['--approved-plan', hash], options);
    return { tmp, root, home, claude, codex, env, at, write, get, exists, run, git: gitRun,
      node, script, forRun, id, runDir, begin, apply, draft, prepare, prepareApproved, diff, commit };
  }
}

// Fail the child even when the caller catches I/O errors. Only fixture paths are watched.
export function forbidReads(f, paths) {
  return put(path.join(f.tmp, 'no-read.mjs'), `import fs from 'node:fs';
    import path from 'node:path';
    import { syncBuiltinESMExports } from 'node:module';
    const watched = ${JSON.stringify(paths.map(f.at))};
    for (const [api, methods] of [
      [fs, ['openSync','readFileSync','createReadStream','readdirSync','opendirSync']],
      [fs.promises, ['open','readFile','readdir','opendir']],
    ]) for (const method of methods) {
      const original = api[method];
      api[method] = function (p, ...args) {
        if (typeof p === 'string' && watched.some(w => {
          const rel = path.relative(w, p);
          return !rel || (!rel.startsWith('..') && !path.isAbsolute(rel));
        })) {
          process.stderr.write('Unexpected read via ' + method + ': ' + p);
          process.exit(91);
        }
        return original.call(this, p, ...args);
      };
    }
    syncBuiltinESMExports();`);
}

export const policyPath = '.ai/security-paths.json';
export const settingsPath = '.claude/settings.json';
export const manifestPath = '.ai/manifest.json';
export const units = JSON.parse(asset('data/runtime-units.json')).units;
export const runtime = Object.fromEntries(units.map(({ target, source }) => [target, asset(source)]));
export const prior = asset('tests/fixtures/v320-policy-3.1.0.json');
export const unsupportedSchema = 'manifest schema 2 is not supported since project-setup 4.0.0: upgrade this repository with project-setup 3.2.0 first, then run this version';
export const provenance = '<!-- Generated by project-setup -->\nOwner text\n';

export const backupDir = physical => path.join(path.dirname(physical), 'project-setup-backups', path.basename(physical));

// Include empty directories and link destinations without following links or reading Git internals.
export function tree(dir) {
  return Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.name !== '.git').map(e => {
    const file = path.join(dir, e.name);
    return [e.name, e.isSymbolicLink() ? { link: fs.readlinkSync(file) } :
      e.isDirectory() ? tree(file) : sha(fs.readFileSync(file))];
  }));
}

export const runFile = (f, name) => path.join(f.runDir, name);
export const request = (f, name, value) => put(runFile(f, name), value);
export const staged = (f, name) => JSON.parse(read(runFile(f, name)));
export const records = f => JSON.parse(f.get(manifestPath)).files;
export const journal = f => staged(f, 'journal.json').entries.map(e => e.target);
export const merge = (f, ...args) => f.script('merge-claude-settings', ['--run-id', f.id, ...args]);
export function draftTools(f) {
  for (const [target, text] of Object.entries(runtime)) f.draft(target, text);
}

export function started(t, files, options) {
  const f = fixture(t, files, options);
  f.begin();
  return f;
}

export function refused(r, exit, code) {
  assert.equal(r.code, exit, r.stderr || r.stdout);
  if (code) assert.equal(r.json?.code, code, r.stdout);
  return r.json;
}

export function rejected(r, code, ...targets) {
  const { errors } = refused(r, 3, 'APPLY_PLAN_REJECTED');
  assert.deepEqual(errors.map(e => [e.code, e.target]), targets.map(t => [code, t]), r.stdout);
  return errors;
}

export function rewritePlan(f, edit) {
  const plan = staged(f, 'plan.json');
  edit(plan);
  request(f, 'plan.json', plan);
  return sha(json(plan));
}

// Intercept only the requested NUL listing. Other commands still run in the throwaway repository.
export function listing(f, which, fault, body = '') {
  const seen = path.join(f.tmp, 'listing.json');
  const preload = put(path.join(f.tmp, 'listing.mjs'), `import fs from 'node:fs';
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const spawn = cp.spawnSync;
    cp.spawnSync = (exe, args, opts) => {
      if (/^(claude|codex)/.test(exe)) return { status: 0, stdout: 'fixture', stderr: '' };
      const kind = args.includes('log') ? 'history' : args[0] === 'status' ? 'status' : args[0] !== 'ls-files' ? null :
        args.includes('--ignored') ? 'ignored' : args.includes('--cached') ? 'validate' :
        args.includes('--others') ? 'untracked' : 'tracked';
      if (exe !== 'git' || kind !== ${JSON.stringify(which)}) return spawn(exe, args, opts);
      const file = ${JSON.stringify(seen)};
      if (kind === 'history' && fs.existsSync(file)) process.exit(92);
      fs.writeFileSync(file, JSON.stringify({ args, limit: opts.maxBuffer }));
      const fault = ${JSON.stringify(fault)};
      const data = fault === 'large' ? ('node_modules/pkg/' + 'x'.repeat(120) + '\\0').repeat(9000) +
        'tail/secrets/marker.txt\\0' : ${JSON.stringify(body)};
      const overflow = Buffer.byteLength(data) > (opts.maxBuffer ?? 1024 * 1024);
      return { stdout: opts.encoding && opts.encoding !== 'buffer' ? data : Buffer.from(data), stderr: '',
        status: fault === 'exit' || overflow ? 1 : 0, signal: fault === 'signal' ? 'SIGTERM' : null,
        error: fault === 'spawn' || overflow ? Error('synthetic spawn failure') : undefined };
    };
    syncBuiltinESMExports();`);
  return { preload, observed: () => fs.existsSync(seen) ? JSON.parse(read(seen)) : null };
}

export function installerAssets(source) {
  for (const file of ['data/secret-paths.json', 'assets/tools/security-policy.mjs'])
    put(path.join(source, file), asset(file));
}

export const posixOnly = { skip: process.platform === 'win32' && 'Windows does not enforce POSIX mode bits' };

export const prior320 = asset('tests/fixtures/default-3.2.0.json');
export const additions = ['**/.env*/**', '**/id_ecdsa*', '**/id_dsa*', '**/*.ppk', '**/.netrc', '**/_netrc',
  '**/.pgpass', '**/.git-credentials', '**/credentials.json', '**/.kube/config', '**/.docker/config.json'];
export const envChildren = ['.envs/.production/.postgres', '.env.d/prod', 'pkg/.envdir/sub/config', 'SRC/.ENV.LOCAL/item'];
export const installedPolicies = [
  ['current', JSON.parse(asset('data/secret-paths.json'))], ['3.2.0', JSON.parse(prior320)],
  ['empty', { schema: 2, patterns: [], projectPatterns: [] }],
];

export function nodeVersion(f, version) {
  return put(path.join(f.tmp, 'version.mjs'),
    `Object.defineProperty(process, 'version', { value: ${JSON.stringify(version)} });\n`);
}

export const retired = ['guard-raw-git', 'guard-raw-git-core', 'hooks-selftest'].map(n => '.ai/tools/' + n + '.mjs');
export const savedTool = target => asset(target.replace('.ai/', 'tests/fixtures/3.2.0/'));
