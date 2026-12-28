import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { asset, fixture, forbidReads, linkDir, linkFile, put, read, success, backupDir, tree, sha, installerAssets, skill } from './helpers/fixture.mjs';

const A = '3.0.0', B = '3.2.0';
const dest = dir => path.join(dir, 'project-setup');
// Phase 4b fault contract: PROJECT_SETUP_TEST_FAILPOINT=<target>:backup-dir fails mkdir,
// <target>:probe fails the probe rename, <target>:probe-exdev fails it with EXDEV.
// R25 uses <target>:restore at the backup-to-destination rename (cause "injected rename").
const fault = point => ({ env: { PROJECT_SETUP_TEST_FAILPOINT: point } });
function backup(physical) {
  const dir = backupDir(physical);
  const names = fs.readdirSync(dir).filter(x => /^\.project-setup\.bak-.*\d$/.test(x));
  assert.equal(names.length, 1);
  const file = path.join(dir, names[0]);
  assert.ok(fs.statSync(file).isDirectory());
  assert.ok(fs.statSync(file + '.meta.json').isFile());
  return file;
}

function installer(t, targets = ['claude', 'codex'], siblings = false) {
  const f = fixture(t, {}, { git: false });
  const dirs = targets.map(tool => path.join(f.tmp, tool, siblings ? '' : 'skills'));
  const source = path.join(f.tmp, 'source');
  const cli = put(path.join(source, 'install/install.mjs'), asset('install/install.mjs'));
  const version = v => put(path.join(source, 'VERSION'), v + '\n');
  version(A);
  for (const file of ['SKILL.md', 'CHANGELOG.md', 'data/secret-paths.json', 'scripts/lib.mjs', 'references/modes.md', 'assets/item']) {
    put(path.join(source, file), 'fixture\n');
  }
  installerAssets(source);
  const flags = ['--targets', targets.join(','), ...targets.flatMap((tool, i) => ['--' + tool + '-dir', dirs[i]])];
  const install = (args = [], options) => f.node([cli, ...args, ...flags], options);
  function check(v, clean = false) {
    for (const dir of dirs) {
      if (clean) assert.deepEqual(fs.readdirSync(dir), ['project-setup']);
      assert.equal(JSON.parse(read(path.join(dest(dir), '.installed.json'))).version, v);
      assert.equal(read(path.join(dest(dir), 'VERSION')), v + '\n');
      assert.equal(read(path.join(dest(dir), 'SKILL.md')), 'fixture\n');
    }
  }
  function upgrade() {
    success(install());
    version(B);
    success(install());
    check(B);
  }
  function noBackups() {
    for (const dir of dirs) assert.equal(fs.existsSync(backupDir(dir)), false, backupDir(dir));
  }
  return { ...f, dirs, version, install, check, upgrade, noBackups, cli, flags };
}

test('should leave both targets untouched when one upgrade is blocked (R05)', t => {
  const f = installer(t);
  success(f.install());
  const edit = path.join(dest(f.dirs[1]), 'scripts/lib.mjs');
  put(edit, 'local\n');
  f.version(B);
  const r = f.install();
  assert.equal(r.code, 3);
  assert.equal(r.json.ok, false);
  assert.deepEqual(r.json.blocked.map(x => x.target), ['codex']);
  f.check(A, true);
  f.noBackups();
  assert.equal(read(edit), 'local\n');
});

test('should preserve local edits and fail verify when reinstalling the same version (R06)', t => {
  const f = installer(t, ['codex']);
  success(f.install());
  success(f.install(['verify']));
  const file = path.join(dest(f.dirs[0]), 'SKILL.md');
  put(file, 'edited');
  const r = f.install();
  assert.equal(r.code, 3);
  assert.equal(r.json.blocked[0].target, 'codex');
  assert.equal(read(file), 'edited');
  const verify = f.install(['verify']);
  assert.equal(verify.code, 5);
  assert.equal(verify.json.report[0].state, 'locally-modified');
});

test('should require explicit replacement and retain a restorable backup when unversioned (R06b)', t => {
  const f = installer(t, ['claude']);
  const file = put(path.join(dest(f.dirs[0]), 'SKILL.md'), 'original');
  assert.equal(f.install().code, 3);
  assert.equal(read(file), 'original');
  assert.deepEqual(fs.readdirSync(f.dirs[0]), ['project-setup']);
  f.noBackups();
  success(f.install(['--replace-unversioned']));
  assert.deepEqual(fs.readdirSync(f.dirs[0]), ['project-setup']);
  assert.match(path.basename(backup(f.dirs[0])), /^\.project-setup\.bak-unversioned-/);
  f.check(A);
  success(f.install(['rollback']));
  assert.equal(read(file), 'original');
});

for (const command of ['install', '--dry-run', 'verify']) {
  for (const [condition, extra, metadata] of [
    ['an unexpected file exists', '0-private-only.txt', 'installed'],
    ['an unexpected directory contains a file', '0-private/notes.txt', 'installed'],
    ['an unversioned copy contains an extra file', '0-private-only.txt', 'absent'],
    ['only SKILL.md is present', null, 'absent'],
    ['install metadata is invalid JSON', null, 'invalid'],
    ['install metadata is a directory', '.installed.json/notes.txt', 'directory'],
  ]) {
    test(`should refuse ${command} before reading copy contents when ${condition} (A22)`, t => {
      const f = installer(t, ['claude']);
      const dir = dest(f.dirs[0]);
      if (metadata === 'installed') success(f.install());
      else {
        put(path.join(dir, 'SKILL.md'), 'owner');
        if (metadata === 'invalid') put(path.join(dir, '.installed.json'), '{');
      }
      // Sort the unexpected file before SKILL.md so a premature snapshot trips on it directly.
      const watched = [path.join(dir, 'SKILL.md')];
      if (extra) watched.push(put(path.join(dir, extra), 'owner notes'));
      const preload = forbidReads(f, watched);
      const before = tree(f.tmp);
      const r = f.install([command], { preload });
      assert.equal(r.code, command === 'verify' ? 5 : 3, r.stderr || r.stdout);
      assert.equal(r.json.ok, false);
      if (command === 'verify') assert.equal(r.json.report[0].matchesThisSource, false);
      else assert.deepEqual(r.json.blocked.map(b => b.target), ['claude']);
      assert.deepEqual(tree(f.tmp), before);
    });
  }
}

test('should restore the newest timestamp only with consent when backups lack digests (R11)', t => {
  const f = installer(t, ['codex']);
  const [dir] = f.dirs;
  const current = put(path.join(dest(dir), 'VERSION'), 'current');
  put(path.join(backupDir(dir), '.project-setup.bak-2.0.0-rc.9-100/VERSION'), 'old');
  put(path.join(dir, '.project-setup.bak-2.0.0-rc.10-200/VERSION'), 'latest');
  const r = f.install(['rollback']);
  assert.equal(r.code, 6);
  assert.equal(r.json.failed[0].unverifiable, true);
  assert.equal(read(current), 'current');
  success(f.install(['rollback', '--accept-unverified-backup']));
  assert.equal(read(current), 'latest');
  assert.deepEqual(fs.readdirSync(dir), ['project-setup']);
  assert.equal(read(path.join(displaced(dir), 'VERSION')), 'current');
});

test('should refuse rollback when a target has no backup (R11)', t => {
  const f = installer(t);
  success(f.install());
  const before = tree(f.tmp);
  assert.equal(f.install(['rollback']).code, 6);
  f.check(A, true);
  f.noBackups();
  assert.deepEqual(tree(f.tmp), before);
});

test('should block both targets when an unexpected metadata directory exists (R14a)', t => {
  const f = installer(t);
  success(f.install());
  fs.mkdirSync(path.join(dest(f.dirs[1]), '.backup.json'));
  f.version(B);
  const r = f.install();
  assert.equal(r.code, 3);
  assert.match(r.json.blocked[0].reason, /\.backup\.json/);
  f.noBackups();
  f.check(A, true);
});

for (const point of ['codex:metadata', 'claude:metadata', 'codex:before-backup', 'codex:install', 'claude:install']) {
  const ids = point === 'codex:install' ? 'R05 R14b' : 'R14b';
  test(`should revert both targets and allow retry when ${point} fails (${ids})`, t => {
    const f = installer(t);
    success(f.install());
    f.version(B);
    const r = f.install([], fault(point));
    assert.equal(r.code, 4);
    assert.deepEqual(r.json.revertFailures, []);
    assert.deepEqual(r.json.after.map(x => x.state), ['other-version', 'other-version']);
    f.check(A, true);
    f.noBackups();
    assert.equal(f.install(['verify']).code, 5);
    success(f.install());
    f.check(B, true);
    f.dirs.forEach(backup);
  });
}

for (const tool of ['claude', 'codex']) {
  test(`should keep both backups and allow retry when ${tool} restore fails (R25)`, t => {
    const f = installer(t);
    f.upgrade();
    const before = tree(f.tmp);
    const r = f.install(['rollback'], fault(tool + ':restore'));
    assert.equal(r.code, 4);
    assert.equal(r.json.cause, 'injected rename');
    assert.deepEqual(r.json.revertFailures, []);
    assert.deepEqual(r.json.after.map(x => [x.present, x.version]), [[true, B], [true, B]]);
    f.check(B, true);
    f.dirs.forEach(backup);
    assert.deepEqual(tree(f.tmp), before);
    success(f.install(['rollback']));
    f.check(A, true);
    f.dirs.forEach(displaced);
  });
}

for (const [what, change] of [
  ['corrupted', b => put(path.join(b, 'SKILL.md'), 'damaged')],
  ['truncated', b => put(path.join(b, 'references/modes.md'), '')],
  ['missing a file', b => fs.unlinkSync(path.join(b, 'references/modes.md'))],
  ['extended', b => put(path.join(b, 'scripts/extra.mjs'), 'extra')],
  ['linked', (b, f) => linkDir(f.home, path.join(b, 'assets/linked'))],
]) {
  test(`should refuse both restores when one backup is ${what} (R28)`, t => {
    const f = installer(t);
    f.upgrade();
    const backups = f.dirs.map(backup);
    change(backups[0], f);
    const before = tree(f.tmp);
    const r = f.install(['rollback']);
    assert.equal(r.code, 6);
    assert.equal(r.json.failed[0].target, 'claude');
    f.check(B, true);
    assert.deepEqual(f.dirs.map(backup), backups);
    assert.deepEqual(tree(f.tmp), before);
  });
}

test('should verify the entire snapshot when restoring an adopted copy (R28)', t => {
  const f = installer(t, ['claude']);
  const dir = dest(f.dirs[0]);
  put(path.join(dir, 'SKILL.md'), 'original');
  put(path.join(dir, 'notes.txt'), 'notes');
  success(f.install(['--replace-unversioned']));
  const b = backup(f.dirs[0]);
  assert.match(JSON.parse(read(b + '.meta.json')).snapshot.sha256, /^[a-f0-9]{64}$/);
  const notes = put(path.join(b, 'notes.txt'), 'changed');
  assert.equal(f.install(['rollback']).code, 6);
  f.check(A);
  put(notes, 'notes');
  assert.equal(success(f.install(['rollback'])).restored[0].verifiedBy, 'snapshot');
  assert.equal(read(path.join(dir, 'SKILL.md')), 'original');
  assert.deepEqual(fs.readdirSync(f.dirs[0]), ['project-setup']);
  displaced(f.dirs[0]);
});

// Run the hook in the installer child, including when it imports named fs exports.
function inject(f, hook, ...args) {
  return f.write('inject.mjs', `import fs from 'node:fs';
    import path from 'node:path';
    import { syncBuiltinESMExports } from 'node:module';
    (${hook})(...${JSON.stringify(args)});
    syncBuiltinESMExports();`);
}

// The first switch is the last deterministic point before the second target is used.
function changeSecond(first, second, change) {
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    const result = rename(from, to);
    if (!path.relative(first, to) && path.basename(from).startsWith('.project-setup.tmp-')) {
      const meta = path.join(second, '.installed.json');
      if (change === 'removed') rename(second, second + '-moved');
      if (change === 'edited') fs.writeFileSync(path.join(second, 'SKILL.md'), 'late edit');
      if (change === 'unversioned') fs.unlinkSync(meta);
      if (change === 'appeared' || change === 'current') fs.cpSync(first, second, { recursive: true });
      if (change === 'version changed') {
        const data = JSON.parse(fs.readFileSync(meta, 'utf8'));
        fs.writeFileSync(meta, JSON.stringify({ ...data, version: '3.1.1' }));
      }
      process.stderr.write('changed after switch');
    }
    return result;
  };
}

test('should leave the current target untouched when only the first target needs replacement and neither drifts (A3)', t => {
  const f = installer(t);
  success(f.install());
  install3(f.dirs[0], B);
  const before = tree(f.dirs[1]);
  const { results } = success(f.install());
  assert.deepEqual(results.map(r => r.action), ['replace', 'unchanged']);
  assert.deepEqual(tree(f.dirs[1]), before);
  assert.equal(fs.existsSync(backupDir(f.dirs[1])), false);
  f.check(A, true);
});

const drift = {
  removed: 'disappears', edited: 'is edited', unversioned: 'loses its metadata',
  current: 'becomes current', 'version changed': 'changes version only', appeared: 'appears',
};
for (const [state, changes] of [
  ['other-version', ['removed', 'edited', 'unversioned', 'version changed', 'current']],
  ['current', ['removed', 'edited', 'version changed']],
  ['unversioned', ['removed']],
  ['absent', ['appeared']],
]) {
  for (const change of changes) {
    test(`should revert the first switch when the ${state} target ${drift[change]} after preflight (A3)`, t => {
      const f = installer(t);
      const [first, second] = f.dirs.map(dest);
      if (state === 'current') success(f.install());
      install3(f.dirs[0], B);
      if (state === 'other-version') install3(f.dirs[1], B);
      if (state === 'unversioned') put(path.join(second, 'SKILL.md'), 'owner');
      const original = tree(first);
      const previous = state === 'absent' ? null : tree(second);
      if (change === 'version changed') {
        const meta = JSON.parse(read(path.join(second, '.installed.json')));
        previous['.installed.json'] = sha(JSON.stringify({ ...meta, version: '3.1.1' }));
      }
      const preload = inject(f, changeSecond, first, second, change);
      const r = f.install(state === 'unversioned' ? ['--replace-unversioned'] : [], { preload });
      assert.match(r.stderr, /changed after switch/);
      assert.equal(r.code, 4, r.stdout);
      assert.equal(r.json.ok, false);
      assert.deepEqual(r.json.revertFailures, []);
      assert.deepEqual(tree(first), original);
      f.noBackups();
      for (const dir of f.dirs) assert.ok(!fs.readdirSync(dir).some(n => n.startsWith('.project-setup.tmp-')));
      if (change === 'removed') {
        assert.ok(!fs.existsSync(second));
        assert.deepEqual(tree(second + '-moved'), previous);
      } else if (change === 'appeared' || change === 'current') assert.equal(read(path.join(second, 'VERSION')), A + '\n');
      else {
        if (change === 'edited') previous['SKILL.md'] = sha('late edit');
        if (change === 'unversioned') delete previous['.installed.json'];
        assert.deepEqual(tree(second), previous);
      }
    });
  }
}

// Write real bytes before throwing, including through a descriptor opened exclusively by the installer.
function breakWrite(base, phase, failCleanup) {
  const { copyFileSync, openSync, writeFileSync, writeSync } = fs;
  const backup = phase.startsWith('backup');
  const descriptors = new Map();
  let leftover;
  const fail = file => {
    leftover = backup ? file : path.dirname(file);
    process.stderr.write('injected ' + JSON.stringify(leftover) + '\n');
    throw Object.assign(new Error('injected write failure'), { code: 'ENOSPC' });
  };
  const selected = file => typeof file === 'string' && file.startsWith(base + path.sep);
  fs.copyFileSync = (from, to, ...args) => {
    if (phase === 'first' && selected(to)) fail(to);
    const result = copyFileSync(from, to, ...args);
    if (phase === 'copy' && selected(to) && path.basename(to) === 'SKILL.md') fail(to);
    return result;
  };
  fs.openSync = (file, ...args) => {
    const fd = openSync(file, ...args);
    descriptors.set(fd, file);
    return fd;
  };
  for (const [name, write] of [['writeFileSync', writeFileSync], ['writeSync', writeSync]]) {
    fs[name] = (target, data, ...args) => {
      const file = typeof target === 'number' ? descriptors.get(target) : target;
      if (!leftover && selected(file) && (backup ? file.endsWith('.meta.json')
        : phase === 'staging' && file.endsWith('.installed.json'))) {
        const prefix = data.slice(0, phase === 'backup-empty' ? 0 : Math.floor(data.length / 2));
        if (name === 'writeSync') writeSync(target, prefix);
        else writeFileSync(target, prefix, ...args);
        fail(file);
      }
      return write(target, data, ...args);
    };
  }
  if (failCleanup) {
    for (const method of ['rmSync', 'unlinkSync', 'rmdirSync']) {
      const remove = fs[method];
      fs[method] = (p, ...args) => {
        if (p === leftover) {
          process.stderr.write('cleanup refused\n');
          throw Object.assign(new Error('cleanup refused'), { code: 'EACCES' });
        }
        return remove(p, ...args);
      };
    }
  }
}

for (const [phase, condition] of [
  ['first', 'the first staged file cannot be copied'],
  ['copy', 'a staged copy fails after writing SKILL.md'],
  ['staging', 'the staged install metadata write fails halfway'],
  ['backup-empty', 'the backup metadata write fails after file creation'],
  ['backup', 'the backup metadata write fails halfway'],
]) {
  for (const failCleanup of ['staging', 'backup'].includes(phase) ? [false, true] : [false]) {
    const outcome = failCleanup ? 'report the leftover path' : 'remove all temporary and partial files';
    test(`should ${outcome} when ${condition}${failCleanup ? ' and cleanup fails' : ''} (A8)`, t => {
      const f = installer(t);
      success(f.install());
      f.version(B);
      const preload = inject(f, breakWrite, path.dirname(f.dirs[1]), phase, failCleanup);
      const before = f.dirs.map(d => tree(dest(d)));
      const r = f.install([], { preload });
      const injected = r.stderr.match(/^injected (.+)$/m);
      assert.ok(injected, r.stderr || r.stdout);
      const leftover = JSON.parse(injected[1]);
      assert.equal(r.code, 4, r.stderr || r.stdout);
      assert.equal(r.json.ok, false);
      assert.deepEqual(f.dirs.map(d => tree(dest(d))), before);
      if (failCleanup) {
        assert.match(r.stderr, /cleanup refused/);
        assert.ok(fs.existsSync(leftover));
        assert.ok(r.stdout.includes(JSON.stringify(leftover).slice(1, -1)), r.stdout);
      } else assert.ok(!fs.existsSync(leftover), leftover);
      for (const dir of f.dirs) {
        const temps = fs.readdirSync(dir).filter(n => n.startsWith('.project-setup.tmp-'));
        const saved = fs.existsSync(backupDir(dir)) ? fs.readdirSync(backupDir(dir)) : [];
        const remains = failCleanup && dir === f.dirs[1];
        assert.deepEqual(temps, remains && phase === 'staging' ? [path.basename(leftover)] : []);
        assert.deepEqual(saved, remains && phase === 'backup' ? [path.basename(leftover)] : []);
      }
    });
  }
}

// Phase 4b fault points are described above.
function displaced(physical) {
  const dir = backupDir(physical);
  const names = fs.readdirSync(dir).filter(n => /^\.project-setup\.rolledback-\d+$/.test(n));
  assert.equal(names.length, 1);
  return path.join(dir, names[0]);
}

function blocked(r) {
  assert.equal(r.code, 3, r.stderr || r.stdout);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.error, 'blocked; nothing was changed');
}

test('should print usage without changing targets when --help is requested (4b/help)', t => {
  const f = installer(t);
  const before = tree(f.tmp);
  const r = f.node([f.cli, '--help']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /usage/i);
  assert.deepEqual(tree(f.tmp), before);
});

for (const args of [
  ['unknown'], ['--bogus'], ['install', '--bogus'], ['verify', '--bogus'], ['rollback', '--bogus'],
  ['install', '--accept-unverified-backup'], ['verify', '--accept-unverified-backup'],
  ...['--dry-run', '--plugin-handled', '--replace-unversioned'].flatMap(flag => [['verify', flag], ['rollback', flag]]),
  ['install', 'verify'], ['--dry-run', 'extra'],
]) {
  test(`should reject unknown option without changes when given ${args.join(' ')} (4b/arguments)`, t => {
    const f = installer(t);
    if (args[0] === 'rollback') f.upgrade();
    const before = tree(f.tmp);
    const r = f.install(args);
    assert.equal(r.code, 1, r.stderr || r.stdout);
    assert.match(r.json.error, /unknown option/);
    assert.deepEqual(tree(f.tmp), before);
  });
}

for (const cmd of ['install', 'verify', 'rollback']) {
  for (const flag of ['--targets', '--claude-dir', '--codex-dir']) {
    test(`should reject a missing value when ${cmd} receives ${flag} (4b/arguments)`, t => {
      const f = installer(t);
      for (const tail of [[], ['--targets', 'codex']]) {
        const before = tree(f.tmp);
        const r = f.node([f.cli, cmd, flag, ...tail]);
        assert.equal(r.code, 1, r.stderr || r.stdout);
        assert.match(r.json.error, /unknown option/);
        assert.deepEqual(tree(f.tmp), before);
      }
    });
  }
}

for (const location of ['custom', 'unset', 'inactive default']) {
  test(`should use only the active plugin directory when CLAUDE_CONFIG_DIR is ${location} (A10)`, t => {
    const f = installer(t);
    const custom = path.join(f.tmp, 'alternate-config');
    const env = { CLAUDE_CONFIG_DIR: location === 'unset' ? undefined : custom };
    const plugin = path.join(location === 'custom' ? custom : f.claude, 'plugins/org/project-setup');
    put(path.join(plugin, 'SKILL.md'), 'plugin');
    const expected = location === 'inactive default' ? [] : [plugin];
    const before = tree(f.tmp);
    const r = f.install(expected.length ? [] : ['--dry-run'], { env });
    assert.equal(r.code, expected.length ? 2 : 0, r.stdout);
    assert.deepEqual(r.json.plugins ?? [], expected);
    assert.deepEqual(f.install(['verify'], { env }).json.pluginCopies, expected);
    assert.deepEqual(tree(f.tmp), before);
  });
}

test('should require explicit handling when a plugin copy is installed (4b/plugin)', t => {
  const f = installer(t);
  put(path.join(f.claude, 'plugins/a/project-setup/SKILL.md'), 'plugin');
  const before = tree(f.tmp);
  assert.equal(f.install().code, 2);
  assert.deepEqual(tree(f.tmp), before);
  success(f.install(['install', '--plugin-handled']));
  f.check(A, true);
  f.noBackups();
});

// Compute the original tree independently of the installer under test.
function install3(dir, version) {
  const files = ['SKILL.md', 'VERSION', 'CHANGELOG.md', 'references/modes.md', 'assets/item',
    'data/secret-paths.json', 'assets/tools/security-policy.mjs', 'scripts/lib.mjs'];
  let payload = '';
  for (const file of files.sort()) {
    const body = ['data/secret-paths.json', 'assets/tools/security-policy.mjs'].includes(file)
      ? asset(file).replaceAll('\r\n', '\n') : (file === 'VERSION' ? version : 'old ' + file) + '\n';
    put(path.join(dest(dir), file), body);
    payload += file + '\0' + body + '\0';
  }
  put(path.join(dest(dir), '.installed.json'), { name: 'project-setup', version, treeSha256: sha(payload) });
  return [...files, '.installed.json'].sort();
}

test('should replace an untouched 3.x tree when the old hash includes CHANGELOG.md (4b/include)', t => {
  const f = installer(t, ['claude']);
  const [dir] = f.dirs;
  install3(dir, B);
  f.version('4.0.0');
  const r = f.install(['verify']);
  assert.equal(r.code, 5);
  assert.equal(r.json.report[0].state, 'other-version');
  assert.equal(success(f.install()).results[0].action, 'replace');
  f.check('4.0.0', true);
  assert.equal(read(path.join(dest(dir), 'CHANGELOG.md')), 'fixture\n');
  assert.equal(read(path.join(backup(dir), 'CHANGELOG.md')), 'old CHANGELOG.md\n');
});

test('should restore each previous version when targets are siblings (4b/siblings)', t => {
  const f = installer(t, ['claude', 'codex'], true);
  const versions = [A, B];
  f.dirs.forEach((dir, i) => install3(dir, versions[i]));
  const before = f.dirs.map(dir => tree(dest(dir)));
  f.version('4.0.0');
  success(f.install());
  f.check('4.0.0', true);
  f.dirs.forEach((dir, i) => assert.deepEqual(tree(backup(dir)), before[i]));
  success(f.install(['rollback']));
  assert.deepEqual(f.dirs.map(dir => tree(dest(dir))), before);
  f.dirs.forEach(dir => assert.equal(read(path.join(displaced(dir), 'VERSION')), '4.0.0\n'));
});

for (const linked of [false, true]) {
  test(`should keep backup and displaced copies outside discovery when the skills directory is ${linked ? 'linked' : 'real'} (4b/physical)`, t => {
    const f = installer(t, ['claude']);
    const [dir] = f.dirs;
    const physical = linked ? path.join(f.tmp, 'actual', 'my-skills') : dir;
    fs.mkdirSync(physical, { recursive: true });
    if (linked) linkDir(physical, dir);
    f.upgrade();
    f.check(B, true);
    const saved = backup(physical);
    assert.ok(path.basename(saved).startsWith('.project-setup.bak-' + A + '-'));
    assert.deepEqual(fs.readdirSync(backupDir(physical)).sort(), [path.basename(saved), path.basename(saved) + '.meta.json']);
    assert.equal(read(path.join(saved, 'VERSION')), A + '\n');
    const [r] = success(f.install(['rollback'])).restored;
    assert.equal(r.verifiedBy, 'snapshot');
    f.check(A, true);
    const moved = displaced(physical);
    assert.deepEqual(fs.readdirSync(backupDir(physical)), [path.basename(moved)]);
    assert.equal(read(path.join(moved, 'VERSION')), B + '\n');
    if (linked) f.noBackups();
  });
}

test('should reject duplicate targets when both resolve to the same skills directory (4b/physical)', t => {
  const f = installer(t);
  install3(f.dirs[0], A);
  linkDir(f.dirs[0], f.dirs[1]);
  const before = tree(f.tmp);
  assert.equal(f.install().code, 1);
  assert.deepEqual(tree(f.tmp), before);
});

test('should request recreation when rollback cannot find the skills directory (4b/missing)', t => {
  const f = installer(t, ['claude']);
  put(path.join(backupDir(f.dirs[0]), '.project-setup.bak-old-100/VERSION'), 'old');
  const before = tree(f.tmp);
  const r = f.install(['rollback']);
  assert.equal(r.code, 6);
  assert.equal(r.json.error, 'skills directory does not exist; recreate it and run rollback again');
  assert.deepEqual(tree(f.tmp), before);
});

function legacy(dir) {
  const file = path.join(dir, '.project-setup.bak-old-100');
  install3(dir, A);
  fs.renameSync(dest(dir), file);
  return file;
}

for (const nested of ['link', 'a/b/link']) {
  test(`should reject a digestless backup with consent when it contains ${nested} (A6)`, t => {
    const f = installer(t);
    success(f.install());
    for (const dir of f.dirs) put(path.join(backupDir(dir), '.project-setup.bak-old-100/SKILL.md'), 'owner');
    linkDir(f.home, path.join(backupDir(f.dirs[1]), '.project-setup.bak-old-100', nested));
    const before = tree(f.tmp);
    const r = f.install(['rollback', '--accept-unverified-backup']);
    assert.equal(r.code, 6, r.stdout);
    assert.equal(r.json.ok, false);
    assert.deepEqual(r.json.failed.map(x => x.target), ['codex']);
    assert.match(r.json.failed[0].reason, /link|junction/i);
    assert.deepEqual(tree(f.tmp), before);
  });
}

function denySidecar(file) {
  for (const method of ['readFileSync', 'openSync']) {
    const read = fs[method];
    fs[method] = (p, ...args) => {
      if (p === file) {
        process.stderr.write('denied sidecar');
        throw Object.assign(new Error('denied'), { code: 'EACCES' });
      }
      return read(p, ...args);
    };
  }
}

for (const [damage, value] of [
  ['unreadable'], ['truncated', '{"snapshot":'], ['JSON null', 'null'],
  ['an empty object', {}], ['a numeric date', { backedUpAt: 0 }],
  ['a null snapshot', { snapshot: null }], ['missing a digest', { snapshot: { files: 7 } }],
  ['an empty digest', { snapshot: { sha256: '', files: 7 } }],
  ['a short digest', { snapshot: { sha256: 'a'.repeat(63), files: 7 } }],
  ['missing a file count', { snapshot: { sha256: sha('fixture') } }],
]) {
  test(`should refuse fallback to a valid tree hash when backup metadata is ${damage} (A7)`, t => {
    const f = installer(t, ['claude']);
    const file = legacy(f.dirs[0]) + '.meta.json';
    install3(f.dirs[0], B);
    put(file, value ?? { snapshot: { sha256: sha('fixture'), files: 7 } });
    const preload = damage === 'unreadable' ? inject(f, denySidecar, file) : undefined;
    const before = tree(f.tmp);
    const r = f.install(['rollback', '--accept-unverified-backup'], { preload });
    if (preload) assert.match(r.stderr, /denied sidecar/);
    assert.equal(r.code, 6, r.stdout);
    assert.equal(r.json.ok, false);
    assert.deepEqual(r.json.failed.map(x => x.target), ['claude']);
    assert.deepEqual(tree(f.tmp), before);
  });
}

// 3.2.0 recorded the exact bytes, including the relative name and both NUL delimiters.
const backedUpAt = '2000-01-01T00:00:00.000Z';
const snapshot = { sha256: sha('SKILL.md\0owner\0'), files: 1 };
const sidecar = { backedUpAt, from: 'unversioned', replacedBy: B, snapshot };

function undatedBackup(t) {
  const f = installer(t, ['claude']);
  const [dir] = f.dirs;
  install3(dir, B);
  const backup = path.join(backupDir(dir), '.project-setup.bak-unversioned-100');
  put(path.join(backup, 'SKILL.md'), 'owner');
  put(backup + '.meta.json', { snapshot });
  return { f, dir, backup, sibling: path.join(backupDir(dir), '.project-setup.bak-old.zip') };
}

test('should restore the undated snapshot when .project-setup.bak-old.zip is a regular file (A23)', t => {
  const { f, dir, backup, sibling } = undatedBackup(t);
  put(sibling, 'unrelated');
  const original = tree(backup);
  const [restored] = success(f.install(['rollback'])).restored;
  assert.equal(restored.from, backup);
  assert.equal(restored.verifiedBy, 'snapshot');
  assert.deepEqual(tree(dest(dir)), original);
  assert.equal(read(sibling), 'unrelated');
});

test('should block rollback of an undated snapshot when .project-setup.bak-old.zip is a second backup directory (A23)', t => {
  const { f, backup, sibling } = undatedBackup(t);
  put(path.join(sibling, 'SKILL.md'), 'owner');
  put(sibling + '.meta.json', sidecar);
  const before = tree(f.tmp);
  const r = f.install(['rollback', '--accept-unverified-backup']);
  assert.equal(r.code, 6, r.stderr || r.stdout);
  assert.equal(r.json.ok, false);
  assert.deepEqual(r.json.failed.map(x => [x.target, x.backup, x.unverifiable]), [['claude', backup, false]]);
  assert.match(r.json.failed[0].reason, /metadata.*time/i);
  assert.deepEqual(tree(f.tmp), before);
});

for (const [damage, metadata] of [
  ['an empty object', {}], ['an array', []], ['null', null],
  ['a numeric date', { backedUpAt: 0 }], ['an invalid date', { backedUpAt: 'not a date' }],
  ['a snapshot without a date', { snapshot }],
  ['a null snapshot', { backedUpAt, snapshot: null }],
  ['no digest', { backedUpAt, snapshot: { files: 1 } }],
  ['an array digest', { backedUpAt, snapshot: { ...snapshot, sha256: [snapshot.sha256] } }],
  ['a short digest', { backedUpAt, snapshot: { ...snapshot, sha256: snapshot.sha256.slice(1) } }],
  ['a long digest', { backedUpAt, snapshot: { ...snapshot, sha256: snapshot.sha256 + '0' } }],
  ['a non-hex digest', { backedUpAt, snapshot: { ...snapshot, sha256: 'z' + snapshot.sha256.slice(1) } }],
  ['no file count', { backedUpAt, snapshot: { sha256: snapshot.sha256 } }],
  ['a negative count', { backedUpAt, snapshot: { ...snapshot, files: -1 } }],
  ['a fractional count', { backedUpAt, snapshot: { ...snapshot, files: 0.5 } }],
  ['a string count', { backedUpAt, snapshot: { ...snapshot, files: '1' } }],
]) {
  for (const location of ['legacy', 'external']) {
    for (const order of ['older', 'newer']) {
      test(`should block rollback when the ${order} ${location} backup has ${damage} (A7 pair)`, t => {
        const f = installer(t, ['claude']);
        const [dir] = f.dirs;
        install3(dir, B);
        const [badDir, goodDir] = location === 'legacy' ? [dir, backupDir(dir)] : [backupDir(dir), dir];
        // Bracket both the filename fallback and the date JS would coerce from numeric zero.
        const otherDate = order === 'older' ? '2001-01-01T00:00:00Z' : '1999-01-01T00:00:00Z';
        const bad = path.join(badDir, '.project-setup.bak-unversioned-' + Date.parse(backedUpAt));
        const good = path.join(goodDir, '.project-setup.bak-unversioned-' + Date.parse(otherDate));
        for (const copy of [bad, good]) put(path.join(copy, 'SKILL.md'), 'owner');
        put(good + '.meta.json', { ...sidecar, backedUpAt: otherDate });
        put(bad + '.meta.json', metadata);
        const before = tree(f.tmp);
        const r = f.install(['rollback', '--accept-unverified-backup']);
        assert.equal(r.code, 6, r.stderr || r.stdout);
        assert.equal(r.json.ok, false);
        assert.deepEqual(r.json.failed.map(x => [x.target, x.backup, x.unverifiable]), [['claude', bad, false]]);
        assert.match(r.json.failed[0].reason, /metadata/i);
        assert.deepEqual(tree(f.tmp), before);
      });
    }
  }
}

for (const count of [0, 1]) {
  test(`should restore a 3.2.0 snapshot when it covers ${count} ${count ? 'file' : 'files'} (A7 boundary)`, t => {
    const f = installer(t, ['claude']);
    const [dir] = f.dirs;
    const file = path.join(dir, '.project-setup.bak-unversioned-' + Date.parse(backedUpAt));
    fs.mkdirSync(file, { recursive: true });
    if (count) put(path.join(file, 'SKILL.md'), 'owner');
    put(file + '.meta.json', count ? sidecar : { ...sidecar, snapshot: { sha256: sha(''), files: 0 } });
    const original = tree(file);
    assert.equal(success(f.install(['rollback'])).restored[0].verifiedBy, 'snapshot');
    assert.deepEqual(tree(dest(dir)), original);
  });
}

test('should use the install tree hash when the legacy sidecar has only a timestamp (A7)', t => {
  const f = installer(t, ['claude']);
  const file = legacy(f.dirs[0]);
  put(file + '.meta.json', { backedUpAt });
  const old = tree(file);
  assert.equal(success(f.install(['rollback'])).restored[0].verifiedBy, 'install-tree-hash');
  assert.deepEqual(tree(dest(f.dirs[0])), old);
});

test('should use the install tree hash when the legacy sidecar is absent (A7)', t => {
  const f = installer(t, ['claude']);
  const old = tree(legacy(f.dirs[0]));
  const [restored] = success(f.install(['rollback'])).restored;
  assert.equal(restored.verifiedBy, 'install-tree-hash');
  assert.deepEqual(tree(dest(f.dirs[0])), old);
});

for (const command of ['install', 'verify']) {
  test(`should report a structured ${command} failure when a nested installed entry is linked (A9)`, t => {
    const f = installer(t, ['claude']);
    success(f.install());
    linkDir(f.home, path.join(dest(f.dirs[0]), 'scripts/nested/link'));
    const before = tree(f.tmp);
    const r = f.install([command]);
    assert.equal(r.code, command === 'install' ? 3 : 5, r.stderr || r.stdout);
    assert.equal(r.json.ok, false);
    if (command === 'install') assert.equal(r.json.blocked[0].target, 'claude');
    else {
      assert.equal(r.json.report[0].target, 'claude');
      assert.equal(r.json.report[0].matchesThisSource, false);
    }
    assert.deepEqual(tree(f.tmp), before);
  });
}

for (const installed of [true, false]) {
  const name = installed ? 'project-setup' : '.project-setup.bak-old-100';
  test(`should refuse without changes when ${name} is a dangling link (A9)`, t => {
    const f = installer(t, ['claude']);
    linkDir(path.join(f.tmp, 'missing'), path.join(f.dirs[0], name));
    const before = tree(f.tmp);
    const r = f.install([installed ? 'install' : 'rollback']);
    assert.equal(r.code, installed ? 3 : 6, r.stderr || r.stdout);
    assert.equal(r.json.ok, false);
    if (installed) assert.match(r.json.blocked[0].reason, /link|junction/i);
    assert.deepEqual(tree(f.tmp), before);
  });
}

for (const installed of [false, true]) {
  test(`should restore the only legacy backup when an installed copy is ${installed ? 'present' : 'absent'} (4b/legacy)`, t => {
    const f = installer(t, ['claude']);
    const [dir] = f.dirs;
    const old = tree(legacy(dir));
    if (installed) install3(dir, B);
    success(f.install(['rollback']));
    assert.deepEqual(tree(dest(dir)), old);
    assert.deepEqual(fs.readdirSync(dir), ['project-setup']);
    if (installed) assert.equal(read(path.join(displaced(dir), 'VERSION')), B + '\n');
    else f.noBackups();
  });
}

test('should select the newest recorded backup across both locations when name timestamps disagree (4b/legacy R11)', t => {
  const f = installer(t, ['claude']);
  const [dir] = f.dirs;
  const old = legacy(dir);
  const newer = path.join(backupDir(dir), '.project-setup.bak-new-099');
  put(old + '.meta.json', { backedUpAt: '2022-01-01T00:00:00Z' });
  put(path.join(old, '.backup.json'), { backedUpAt: '2030-01-01T00:00:00Z' });
  put(path.join(newer, 'VERSION'), 'new');
  put(newer + '.meta.json', { backedUpAt: '2023-01-01T00:00:00Z' });
  success(f.install(['rollback', '--accept-unverified-backup']));
  assert.equal(read(path.join(dest(dir), 'VERSION')), 'new');
  assert.ok(fs.existsSync(old));
  assert.deepEqual(fs.readdirSync(backupDir(dir)), []);
});

test('should leave internal metadata alone when only rc.2 timestamps disagree with names (4b/legacy)', t => {
  const f = installer(t, ['codex']);
  const [dir] = f.dirs;
  for (const stamp of [100, 200]) {
    const file = path.join(dir, '.project-setup.bak-old-' + stamp);
    put(path.join(file, 'VERSION'), String(stamp));
    put(path.join(file, '.backup.json'), { backedUpAt: stamp === 100 ? '2030-01-01' : '2022-01-01' });
  }
  success(f.install(['rollback', '--accept-unverified-backup']));
  assert.equal(read(path.join(dest(dir), 'VERSION')), '200');
  assert.equal(JSON.parse(read(path.join(dest(dir), '.backup.json'))).backedUpAt, '2022-01-01');
  f.noBackups();
});

// Observe successful renames and directory scans without changing any filesystem result.
// A switch followed by a successful revert must still fail a preflight test.
function observe(f) {
  return f.write('observe.mjs', `import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const emit = event => process.stderr.write('observed ' + JSON.stringify(event) + '\\n');
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      const result = rename(from, to);
      emit(['rename', from, to]);
      return result;
    };
    const list = fs.readdirSync;
    fs.readdirSync = (dir, ...args) => {
      emit(['scan', dir]);
      return list(dir, ...args);
    };
    syncBuiltinESMExports();`);
}

function events(r, type) {
  return r.stderr.split(/\r?\n/).filter(line => line.startsWith('observed '))
    .map(line => JSON.parse(line.slice(9))).filter(([kind]) => kind === type);
}

function noSwitch(r) {
  for (const [, from, to] of events(r, 'rename')) {
    assert.notEqual(path.basename(from), 'project-setup');
    assert.notEqual(path.basename(to), 'project-setup');
  }
}

for (const cmd of ['install', 'rollback']) {
  for (const phase of ['backup-dir', 'probe', 'probe-exdev']) {
    test(`should block every switch when the second ${cmd} target fails ${phase} (4b/preflight)`, t => {
      const f = installer(t);
      const [first, second] = f.dirs;
      if (cmd === 'rollback') {
        // The first target has no external directory yet. The second has prior data
        // except when creation itself is under test.
        legacy(first);
        if (phase === 'backup-dir') legacy(second);
        else {
          const file = legacy(second);
          fs.mkdirSync(backupDir(second), { recursive: true });
          fs.renameSync(file, path.join(backupDir(second), path.basename(file)));
        }
      } else {
        put(path.join(first, '.project-setup.bak-older-100/VERSION'), 'untouched');
        if (phase !== 'backup-dir') put(path.join(backupDir(second), '.project-setup.bak-older-101/VERSION'), 'old');
      }
      for (const dir of f.dirs) install3(dir, B);
      const preload = observe(f);
      const before = tree(f.tmp);
      const r = f.install([cmd], { preload, ...fault('codex:' + phase) });
      blocked(r);
      noSwitch(r);
      assert.deepEqual(tree(f.tmp), before);
    });
  }
}

for (const phase of ['backup-dir', 'probe', 'probe-exdev']) {
  test(`should preflight a legacy restore without an installed copy when ${phase} fails (4b/preflight)`, t => {
    const f = installer(t, ['claude']);
    legacy(f.dirs[0]);
    const before = tree(f.tmp);
    const r = f.install(['rollback'], fault('claude:' + phase));
    blocked(r);
    assert.deepEqual(tree(f.tmp), before);
  });
}

test('should complete both probe renames before switching when both targets need backups (4b/preflight)', t => {
  const f = installer(t);
  for (const dir of f.dirs) install3(dir, B);
  const r = f.install([], { preload: observe(f) });
  success(r);
  const moves = events(r, 'rename');
  const first = moves.findIndex(([, from]) => path.basename(from) === 'project-setup');
  assert.ok(first >= 2, r.stderr);
  for (const dir of f.dirs) {
    const probe = moves.slice(0, first).find(([, from, to]) =>
      !path.relative(dir, path.dirname(from)) && !path.relative(backupDir(dir), path.dirname(to)));
    assert.ok(probe, r.stderr);
    for (const file of probe.slice(1)) assert.equal(fs.existsSync(file), false);
  }
  f.check(A, true);
});

for (const cmd of ['install', 'dry-run', 'rollback']) {
  for (const component of ['parent', 'leaf']) {
    test(`should refuse a linked backup ${component} before scanning when running ${cmd} (4b/links)`, t => {
      const f = installer(t, ['claude']);
      const [dir] = f.dirs;
      const external = backupDir(dir);
      const link = component === 'parent' ? path.dirname(external) : external;
      const target = path.join(f.tmp, 'redirect');
      const destination = component === 'parent' ? path.join(target, path.basename(external)) : target;
      fs.mkdirSync(destination, { recursive: true });
      const old = legacy(dir);
      fs.renameSync(old, path.join(destination, path.basename(old)));
      linkDir(target, link);
      install3(dir, B);
      const preload = observe(f);
      const before = tree(f.tmp);
      const r = f.install([cmd === 'dry-run' ? '--dry-run' : cmd], { preload });
      blocked(r);
      noSwitch(r);
      const physical = fs.realpathSync.native(external);
      for (const [, scan] of events(r, 'scan')) {
        assert.ok(path.relative(external, scan) && path.relative(physical, scan), scan);
      }
      assert.deepEqual(tree(f.tmp), before);
    });
  }
}

test('should report only resolution and link checks when dry-running an upgrade (4b/dry-run)', t => {
  const f = installer(t, ['codex']);
  install3(f.dirs[0], B);
  const preload = observe(f);
  const before = tree(f.tmp);
  for (const phase of ['backup-dir', 'probe']) {
    const r = f.install(['--dry-run'], { preload, ...fault('codex:' + phase) });
    assert.equal(success(r).dryRun, true);
    assert.match(r.stdout, /realpath|resol(?:ve|ution)|physical/i);
    assert.match(r.stdout, /links?|junction/i);
    assert.deepEqual(events(r, 'rename'), []);
    assert.deepEqual(tree(f.tmp), before);
  }
});

test('should preserve an existing empty backup directory when rollback has no candidate (4b/cleanup)', t => {
  const f = installer(t, ['claude']);
  const [dir] = f.dirs;
  install3(dir, A);
  fs.mkdirSync(backupDir(dir), { recursive: true });
  const before = tree(f.tmp);
  assert.equal(f.install(['rollback']).code, 6);
  assert.deepEqual(tree(f.tmp), before);
});

test('should reject a linked parent before reading candidates when only a legacy backup exists (4b/links)', t => {
  const f = installer(t, ['codex']);
  const [dir] = f.dirs;
  legacy(dir);
  linkDir(f.home, path.dirname(backupDir(dir)));
  const preload = observe(f);
  const before = tree(f.tmp);
  const r = f.install(['rollback'], { preload });
  blocked(r);
  assert.ok(!events(r, 'scan').some(([, scan]) => !path.relative(dir, scan)), r.stderr);
  assert.deepEqual(tree(f.tmp), before);
});

test('should verify the snapshot when a legacy backup and its sidecar were moved together (4b/legacy R28)', t => {
  const f = installer(t, ['claude']);
  const [dir] = f.dirs;
  const old = path.join(dir, '.project-setup.bak-unversioned-100');
  put(path.join(old, 'SKILL.md'), 'owner');
  put(old + '.meta.json', { snapshot: { sha256: sha('SKILL.md\0owner\0'), files: 1 } });
  const moved = path.join(backupDir(dir), path.basename(old));
  fs.mkdirSync(backupDir(dir), { recursive: true });
  for (const suffix of ['', '.meta.json']) fs.renameSync(old + suffix, moved + suffix);
  const [result] = success(f.install(['rollback'])).restored;
  assert.equal(result.verifiedBy, 'snapshot');
  assert.equal(read(path.join(dest(dir), 'SKILL.md')), 'owner');
  assert.deepEqual(fs.readdirSync(backupDir(dir)), []);
});

test('should reject a bare unknown flag when using the default targets (4b/arguments)', t => {
  const f = installer(t);
  const before = tree(f.tmp);
  const r = f.node([f.cli, '--bogus']);
  assert.equal(r.code, 1);
  assert.match(r.json.error, /unknown option/);
  assert.deepEqual(tree(f.tmp), before);
});

for (const [location, actions] of [
  ['source', ['install', '--dry-run', 'verify', 'rollback']],
  ['installed', ['install', '--dry-run', 'verify', 'rollback']],
  ['backup', ['rollback']],
]) {
  for (const action of actions) {
    test(`should refuse ${action} before hashing when ${location} contains a protected name (M8)`, t => {
      const f = installer(t, ['claude']);
      f.upgrade();
      const dir = f.dirs[0], current = dest(dir), saved = backup(dir);
      const root = location === 'source' ? path.join(f.tmp, 'source') : location === 'backup' ? saved : current;
      const name = 'references/SeCreTs/marker.txt';
      const marker = put(path.join(root, name), 'fixture_marker');
      const watched = [marker, path.join(root, 'SKILL.md'), path.join(root, 'assets/item')];
      if (location !== 'source') watched.push(path.join(root, '.installed.json'));
      const r = f.install([action], { preload: forbidReads(f, watched) });
      assert.ok(r.code > 0 && r.code !== 91, r.stderr || r.stdout);
      const output = r.stdout + r.stderr;
      assert.match(output, /marker\.txt/);
      assert.doesNotMatch(output, /fixture_marker|Unexpected read/);
      f.check(B);
      assert.equal(backup(dir), saved);
    });
  }
}

for (const [location, action] of [['source', '--dry-run'], ['installed', 'verify'], ['backup', 'rollback']]) {
  for (const [name, pattern] of [['.htpasswd', /references[\\/]+\.htpasswd/], ['sample.key', /references[\\/]+sample\.key/]]) {
    const suffix = name.startsWith('.') ? '' : ' named ' + name;
    test(`should stop before descent when ${location} has a protected directory${suffix} (A2.4)`, t => {
      const f = installer(t, ['claude']);
      f.upgrade();
      const [dir] = f.dirs;
      const base = location === 'source' ? path.join(f.tmp, 'source') : location === 'installed' ? dest(dir) : backup(dir);
      const folder = path.join(base, 'references', name);
      put(path.join(folder, 'ordinary.txt'), 'fixture text');
      const r = f.install([action], { preload: forbidReads(f, [folder, path.join(base, 'SKILL.md'),
        path.join(base, '.installed.json')]) });
      assert.ok(r.code > 0 && r.code !== 91, r.stderr || r.stdout);
      assert.match(r.stdout + r.stderr, pattern);
      assert.doesNotMatch(r.stdout + r.stderr, /ordinary\.txt|fixture text/);
      f.check(B);
    });
  }
}

test('should keep the file digest when an intact copy gains an empty neighbouring directory (A2.4)', t => {
  const f = installer(t, ['claude']);
  const [dir] = f.dirs;
  const files = install3(dir, B);
  const expected = sha(files.map(name => name + '\0' + read(path.join(dest(dir), name)) + '\0').join(''));
  const digest = () => JSON.parse(read(path.join(dest(dir), '.installed.json'))).treeSha256;
  const before = digest();
  fs.mkdirSync(path.join(dest(dir), 'references/.htpasswd-copy'));
  f.version('4.0.0');
  assert.equal(success(f.install()).results[0].action, 'replace');
  assert.deepEqual(JSON.parse(read(backup(dir) + '.meta.json')).snapshot, { sha256: expected, files: files.length });
  success(f.install(['rollback']));
  assert.equal(digest(), before);
  assert.ok(fs.statSync(path.join(dest(dir), 'references/.htpasswd-copy')).isDirectory());
});

for (const action of ['--dry-run', 'install']) for (const [kind, rel, file] of [
  ['file', 'assets/tools/security-policy.mjs', true], ['parent', 'assets/tools', false],
  ['policy', 'data/secret-paths.json', true], ['data directory', 'data', false],
]) {
  test(`should refuse ${action} before importing the matcher when the source has a linked ${kind} (A2.5)`, t => {
    const f = installer(t, ['claude']);
    const base = path.join(f.tmp, 'source');
    const matcher = path.join(base, 'assets/tools/security-policy.mjs');
    const marker = path.join(f.tmp, 'matcher-ran');
    put(matcher, asset('assets/tools/security-policy.mjs') +
      '\nimport { writeFileSync } from "node:fs";\nwriteFileSync(' + JSON.stringify(marker) + ', "ran");\n');
    const from = path.join(base, rel);
    const to = path.join(f.tmp, 'external' + path.extname(rel));
    fs.renameSync(from, to);
    if (file) {
      if (!linkFile(t, f, to, from)) return;
    } else linkDir(to, from);
    const preload = forbidReads(f, ['VERSION', 'data/secret-paths.json'].map(name => path.join(base, name)));
    const r = f.install([action], { preload });
    assert.equal(fs.existsSync(marker), false, 'matcher executed during ' + action);
    assert.ok(r.code > 0 && r.code !== 91, r.stderr || r.stdout);
    assert.match(r.stdout + r.stderr, /link|junction/i);
    assert.equal(fs.existsSync(dest(f.dirs[0])), false);
  });
}

test('should refuse install without writing when the source has a linked sibling (A2.5)', t => {
  const f = installer(t, ['claude']);
  const base = path.join(f.tmp, 'source');
  linkDir(path.join(f.tmp, 'missing'), path.join(base, 'scripts/linked'));
  const preload = forbidReads(f, ['SKILL.md', 'CHANGELOG.md', 'scripts/lib.mjs', 'references/modes.md', 'assets/item']
    .map(name => path.join(base, name)));
  const before = tree(f.tmp);
  const r = f.install(['install'], { preload });
  assert.ok(r.code > 0 && r.code !== 91, r.stderr || r.stdout);
  assert.match(r.stdout + r.stderr, /link|junction/i);
  assert.deepEqual(tree(f.tmp), before);
});

test('should skip .trash but find a neighbouring active plugin when checking installation (A2.9)', t => {
  const f = installer(t, ['claude']);
  const removed = path.join(f.claude, 'plugins/org/.trash');
  put(path.join(removed, 'project-setup/SKILL.md'), 'removed');
  const opts = { preload: forbidReads(f, [removed]) };
  success(f.install([], opts));
  const active = path.join(removed + '-old', 'project-setup');
  put(path.join(active, 'SKILL.md'), 'active');
  assert.deepEqual(success(f.install(['verify'], opts)).pluginCopies, [active]);
  const blocked = f.install(['--dry-run'], opts);
  assert.equal(blocked.code, 2);
  assert.deepEqual(blocked.json.plugins, [active]);
});

test('should reject a root-only protected path when a backup includes files outside INCLUDE (M8 root)', t => {
  const f = installer(t, ['claude']);
  f.upgrade();
  const old = backup(f.dirs[0]);
  const marker = put(path.join(old, 'env/marker.txt'), 'fixture_marker');
  const r = f.install(['rollback', '--accept-unverified-backup'], {
    preload: forbidReads(f, [marker, path.join(old, '.installed.json'), path.join(old, 'SKILL.md')]),
  });
  assert.ok(r.code > 0 && r.code !== 91, r.stderr);
  assert.match(r.stdout + r.stderr, /marker\.txt/);
  assert.doesNotMatch(r.stdout + r.stderr, /fixture_marker/);
  f.check(B);
});

test('should check backup names before reading install metadata when the snapshot is absent (M8 legacy)', t => {
  const f = installer(t, ['claude']);
  f.upgrade();
  const old = backup(f.dirs[0]);
  fs.unlinkSync(old + '.meta.json');
  const marker = put(path.join(old, 'references/secrets/marker.txt'), 'fixture_marker');
  const r = f.install(['rollback'], {
    preload: forbidReads(f, [marker, path.join(old, '.installed.json'), path.join(old, 'SKILL.md')]),
  });
  assert.ok(r.code > 0 && r.code !== 91, r.stderr);
  assert.match(r.stdout + r.stderr, /marker\.txt/);
  assert.doesNotMatch(r.stdout + r.stderr, /fixture_marker|Unexpected read/);
  f.check(B);
});

test('should keep anchored and excluded neighbours when installing the included source tree (M8 boundary)', t => {
  const f = installer(t, ['claude']);
  const source = path.join(f.tmp, 'source');
  const marker = put(path.join(source, 'tests/secrets/marker.txt'), 'fixture_marker');
  put(path.join(source, 'assets/env/ordinary.txt'), 'allowed');
  const opts = { preload: forbidReads(f, [marker]) };
  success(f.install(['--dry-run'], opts));
  success(f.install([], opts));
  success(f.install(['verify'], opts));
  assert.equal(read(path.join(dest(f.dirs[0]), 'assets/env/ordinary.txt')), 'allowed');
  assert.equal(fs.existsSync(path.join(dest(f.dirs[0]), 'tests')), false);
});

test('should restore an intact 3.2.0 copy when upgrading from the real source then rolling back (M8 upgrade)', t => {
  const f = installer(t, ['claude']);
  const [dir] = f.dirs;
  // Model the complete 3.2.0 name inventory, including the archived helpers. Independently
  // compute the legacy INCLUDE digest, so the installer under test cannot define its own baseline.
  const agents = ['agents/docs-sync.md', 'agents/reviewer.md', 'wrappers/claude-docs-sync.md',
    'wrappers/claude-reviewer.md', 'wrappers/codex-docs_sync.toml', 'wrappers/codex-reviewer.toml'];
  const names = [
    'VERSION', 'SKILL.md', 'CHANGELOG.md', 'data/runtime-units.json', 'data/secret-paths.json', 'data/secret-paths-v2.0.0.json',
    ...agents.flatMap(n => ['assets/' + n, 'data/v2.0.0/assets/' + n]),
    ...['adr.md', 'AGENTS.md', 'CLAUDE.md', 'nested-AGENTS.md', 'nested-CLAUDE.md', 'TODO.md', 'gitignore-block.txt']
      .map(n => 'assets/templates/' + n),
    ...['git-safe-core', 'git-safe', 'guard-raw-git-core', 'guard-raw-git', 'hooks-selftest', 'review-diff', 'security-policy']
      .map(n => 'assets/tools/' + n + '.mjs'),
    ...['claude', 'codex', 'docs-generation', 'migration-v1', 'migration-v2', 'modes', 'report', 'security', 'state-and-apply']
      .map(n => 'references/' + n + '.md'),
    ...['apply', 'blocks', 'canary', 'check-agent-baselines', 'classify-allows', 'detect', 'doctor', 'env-keys', 'globs',
      'lib', 'lock', 'merge-claude-settings', 'migrate-security-paths', 'ownership', 'render-permissions', 'schemas',
      'secret-scan', 'toml', 'validate'].map(n => 'scripts/' + n + '.mjs'),
  ].sort();
  const legacyHash = base => sha(names.map(n => n + '\0' + read(path.join(base, n)).replaceAll('\r\n', '\n') + '\0').join(''));
  for (const name of names) put(path.join(dest(dir), name), name === 'VERSION' ? B + '\n' : '3.2.0 ' + name + '\n');
  installerAssets(dest(dir));
  const digest = legacyHash(dest(dir));
  put(path.join(dest(dir), '.installed.json'), { name: 'project-setup', version: B, treeSha256: digest });
  const before = tree(dest(dir));
  const actual = (...args) => f.node([path.join(skill, 'install/install.mjs'), ...args, ...f.flags]);
  success(actual('--dry-run'));
  assert.deepEqual(tree(dest(dir)), before);
  f.noBackups();
  assert.equal(success(actual()).results[0].action, 'replace');
  assert.deepEqual(tree(backup(dir)), before);
  success(actual('verify'));
  assert.equal(read(path.join(dest(dir), 'VERSION')).trim(), asset('VERSION').trim());
  success(actual('rollback'));
  assert.deepEqual(tree(dest(dir)), before);
  assert.equal(legacyHash(dest(dir)), digest);
  assert.equal(JSON.parse(read(path.join(dest(dir), '.installed.json'))).treeSha256, digest);
});
