import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as lib from '../scripts/lib.mjs';
import { envChildren, installedPolicies, nodeVersion, tree, started, refused, rejected, asset, fixture, forbidReads, linkDir, put, skill, success, keys, manifest, full, provenance, unsupportedSchema, backupDir, listing, installerAssets,
  manifestPath as index, policyPath as policy, settingsPath as settings } from './helpers/fixture.mjs';

const synced = 'anthropic-skills:project-setup';
const local = '.claude/settings.local.json';
const posix = p => p.replaceAll('\\', '/');
const detect = (f, env) => success(f.script('detect', [], { env }));
const copy = (base, name = 'project-setup') => put(path.join(base, name, 'SKILL.md'), '---\nname: project-setup\n---\n');
function project(t) {
  const f = fixture(t, { 'src/a.ts': 'export {}' });
  f.user = path.join(f.claude, 'skills');
  f.agents = path.join(f.home, '.agents/skills');
  f.repo = f.at('.agents/skills');
  copy(f.at('.claude/skills'));
  return f;
}

for (const tool of ['claude', 'codex']) {
  test(`should count conflicts per tool when a user copy shadows ${tool} (R21)`, t => {
    const f = project(t);
    copy(f.repo);
    const a = detect(f);
    assert.deepEqual(a.installConflicts, {});
    assert.deepEqual(a.installs.map(x => x.tool).sort(), ['claude', 'codex']);
    assert.ok(!a.warnings.some(w => /copies are visible/.test(w)));
    copy(tool === 'claude' ? f.user : f.agents);
    const b = detect(f);
    assert.deepEqual(Object.keys(b.installConflicts), [tool]);
    assert.equal(b.installConflicts[tool].length, 2);
  });
}

test('should count one Codex copy when multiple paths resolve to it (R21)', t => {
  const f = project(t);
  copy(f.repo);
  const base = f.at('.agents'), alias = path.join(f.tmp, 'alias');
  linkDir(base, alias);
  const paths = [base, alias];
  if (process.platform === 'win32') {
    const r = f.run('cmd.exe', ['/d', '/c', 'for %I in (.agents) do @echo %~sI']);
    success(r);
    paths.push(r.stdout.trim());
  }
  for (const CODEX_HOME of paths) {
    const j = detect(f, { CODEX_HOME });
    assert.equal(j.installs.filter(x => x.tool === 'codex').length, 1);
    assert.deepEqual(j.installConflicts, {});
  }
});

test('should keep profile-only disables active when counting synced copies (R31)', t => {
  const f = project(t);
  copy(f.repo);
  copy(f.user, 'synced/a/project-setup');
  const file = copy(f.agents, 'synced/b/project-setup');
  const config = `[[skills.config]]\npath = ${JSON.stringify(posix(file))}\nenabled = false\n`;
  const before = detect(f);
  for (const tool of ['claude', 'codex']) assert.equal(before.installConflicts[tool].length, 2);
  f.write(local, { skillOverrides: { [synced]: 'off' } });
  put(path.join(f.codex, 'iso.config.toml'), config);
  const profile = detect(f);
  assert.equal(profile.installConflicts.claude, undefined);
  assert.equal(profile.installConflicts.codex.length, 2);
  const item = profile.installs.find(x => x.scope === 'synced' && x.tool === 'codex');
  assert.deepEqual(item.disabledOnlyInProfiles, ['iso']);
  assert.equal(item.disabled, false);
  put(path.join(f.codex, 'config.toml'), config);
  const global = detect(f);
  assert.deepEqual(global.installConflicts, {});
  assert.equal(global.installs.find(x => x.path === posix(path.dirname(file))).disabled, true);
});

test('should warn when the project copy itself is off (R31)', t => {
  const f = project(t);
  f.write(local, { skillOverrides: { 'project-setup': 'off' } });
  assert.ok(detect(f).warnings.some(w => /repo copy of project-setup is disabled/.test(w)));
});

test('should disable only the exact synced identity when namespaces overlap (R36)', t => {
  const f = project(t);
  copy(f.user, 'synced/a/project-setup');
  f.write(local, { skillOverrides: { 'unrelated:project-setup': 'off' } });
  const a = detect(f);
  assert.equal(a.installConflicts.claude.length, 2);
  assert.ok(!a.installs.some(x => x.disabled));
  f.write(local, { skillOverrides: { [synced]: 'off' } });
  const b = detect(f);
  assert.deepEqual(b.installConflicts, {});
  assert.equal(b.installs.find(x => x.scope === 'synced').disabled, true);
  copy(path.join(f.claude, 'plugins/org/skills'));
  f.write(local, { skillOverrides: { [synced]: 'off', 'org:project-setup': 'off' } });
  const c = detect(f);
  const plugin = c.installs.find(x => x.scope === 'plugin');
  assert.equal(plugin.disabled, false);
  assert.match(plugin.note, /plugin skills/);
  assert.equal(c.installConflicts.claude.length, 2);
});

const cachedPlugin = 'plugins/cache/market/tools/1.0.0/skills', syncedPlugin = 'plugins/synced/bucket/some-id';
const pluginProject = t => {
  const f = project(t);
  copy(f.repo);
  copy(path.join(f.claude, cachedPlugin));
  return f;
};
const pluginCopy = j => j.installs.find(x => x.scope === 'plugin');
for (const [user, shared, own, disabled] of [
  [false, undefined, undefined, true], [undefined, false, undefined, true], [undefined, undefined, false, true],
  [true, true, false, true], [false, true, undefined, false], [false, undefined, true, false], [false, null, undefined, false],
  [true, undefined, undefined, false], [undefined, undefined, undefined, false], ['false', undefined, undefined, false],
  [0, undefined, undefined, false],
]) {
  test(`should disable a plugin copy only for an explicit false when enabledPlugins is ${[user, shared, own].map(String).join('/')} (4.1/plugins)`, t => {
    const f = pluginProject(t);
    [path.join(f.claude, 'settings.json'), '.claude/settings.json', local].forEach((file, i) => {
      const value = [user, shared, own][i];
      if (value !== undefined) f.write(file, { enabledPlugins: { 'tools@market': value } });
    });
    const j = detect(f);
    assert.equal(pluginCopy(j).disabled, disabled);
    assert.deepEqual(pluginCopy(j).disabledBy, disabled ? ['enabledPlugins "tools@market": false'] : []);
    assert.equal(j.installConflicts.claude?.length, disabled ? undefined : 2);
  });
}

test('should keep a plugin copy active when its id or a settings layer is unknown (4.1/plugins-unknown)', t => {
  const f = pluginProject(t);
  const settings = path.join(f.claude, 'settings.json');
  for (const id of ['market@tools', 'tools', 'tools@other', 'Tools@market']) {
    f.write(settings, { enabledPlugins: { [id]: false } });
    assert.equal(pluginCopy(detect(f)).disabled, false, id);
  }
  f.write(settings, { enabledPlugins: { 'tools@market': false } });
  assert.equal(pluginCopy(detect(f)).disabled, true);
  for (const file of ['.claude/settings.json', local]) {
    f.write(file, '{');
    assert.equal(pluginCopy(detect(f)).disabled, false, file);
    f.write(file, {});
  }
  fs.renameSync(path.join(f.claude, 'plugins/cache'), path.join(f.claude, 'plugins/marketplaces'));
  assert.equal(pluginCopy(detect(f)).disabled, false);
});

for (const enabledPlugins of [null, [], 'x', 0]) {
  test(`should keep a plugin copy active when a higher layer has enabledPlugins ${JSON.stringify(enabledPlugins)} (4.1/plugins-shape)`, t => {
    const f = pluginProject(t);
    f.write('.claude/settings.json', { enabledPlugins: { 'tools@market': false } });
    f.write(local, { enabledPlugins });
    assert.equal(pluginCopy(detect(f)).disabled, false);
  });
}

for (const layer of ['.claude/settings.json', local]) {
  test(`should keep a plugin copy active when ${layer} holds only null (4.1/plugins-null)`, t => {
    const f = pluginProject(t);
    f.write(path.join(f.claude, 'settings.json'), { enabledPlugins: { 'tools@market': false } });
    assert.equal(pluginCopy(detect(f)).disabled, true);
    f.write(layer, 'null');
    assert.equal(pluginCopy(detect(f)).disabled, false);
  });
}

for (const off of ['aa@market', 'zz@market']) {
  test(`should keep a linked plugin copy active when only ${off} is off (4.1/plugins-linked)`, t => {
    const f = project(t);
    copy(f.repo);
    const real = path.dirname(copy(f.tmp));
    for (const name of ['aa', 'zz']) linkDir(real, path.join(f.claude, 'plugins/cache/market', name, '1/skills/project-setup'));
    f.write(local, { enabledPlugins: { [off]: false } });
    const j = detect(f);
    assert.equal(j.installs.filter(x => x.scope === 'plugin').length, 1);
    assert.equal(j.installConflicts.claude?.length, 2);
    f.write(local, { enabledPlugins: { 'aa@market': false, 'zz@market': false } });
    assert.deepEqual(detect(f).installConflicts, {});
  });
}

test('should match a plugin synced from claude.ai by the name in its plugin.json (4.1/plugins-synced)', t => {
  const f = project(t);
  copy(f.repo);
  copy(path.join(f.claude, syncedPlugin, 'skills'));
  f.write(path.join(f.claude, 'settings.json'), { enabledPlugins: { 'tools@synced': false } });
  assert.equal(pluginCopy(detect(f)).disabled, false);
  put(path.join(f.claude, syncedPlugin, '.claude-plugin/plugin.json'), { name: 'tools' });
  const j = detect(f);
  assert.equal(pluginCopy(j).disabled, true);
  assert.deepEqual(j.installConflicts, {});
});

test('should deduplicate linked skills when cycles and dangling links coexist (R37)', t => {
  const f = project(t);
  const real = path.dirname(copy(f.tmp));
  linkDir(real, path.join(f.user, 'project-setup'));
  linkDir(f.user, path.join(f.user, 'loop/back'));
  linkDir(path.join(f.tmp, 'missing'), path.join(f.user, 'dangling'));
  assert.equal(detect(f).installConflicts.claude.length, 2);
  linkDir(real, path.join(f.user, 'synced-alias'));
  linkDir(real, path.join(f.user, 'synced/project-setup'));
  assert.equal(detect(f).installs.length, 2);
});

function layers(t, values, key = synced) {
  const f = project(t);
  copy(f.user, 'synced/a/project-setup');
  if (key !== synced) copy(f.user);
  const files = [path.join(f.claude, 'settings.json'), '.claude/settings.json', local];
  values.forEach((v, i) => {
    if (v !== undefined) f.write(files[i], { skillOverrides: { [key]: v } });
  });
  return detect(f);
}

for (const [user, shared, override, disabled] of [
  ['off', undefined, 'on', false], ['off', 'name-only', undefined, false], ['off', 'off', 'on', false],
  ['on', 'off', undefined, true], ['on', undefined, 'off', true], ['off', undefined, undefined, true],
  ['off', undefined, 'user-invocable-only', false],
]) {
  test(`should use the highest valid override when layers are ${[user, shared, override].join('/')} (R39 R40)`, t => {
    const j = layers(t, [user, shared, override]);
    assert.equal(j.installs.find(x => x.scope === 'synced').disabled, disabled);
    assert.deepEqual(j.invalidOverrides, []);
  });
}

test('should count repo and user copies when local settings re-enable the plain identity (R39)', t => {
  const j = layers(t, ['off', undefined, 'on'], 'project-setup');
  assert.equal(j.installConflicts.claude.length, 3);
  assert.ok(j.installs.every(x => !x.disabled));
  assert.ok(!j.warnings.some(w => /repo copy of project-setup is disabled/.test(w)));
});

for (const bad of [null, false, 42, {}, [], 'OFF', 'invalid', ' off ', 'On', '']) {
  test(`should retain user off when local override is ${JSON.stringify(bad)} (R40)`, t => {
    const j = layers(t, ['off', undefined, bad]);
    assert.equal(j.installs.find(x => x.scope === 'synced').disabled, true);
    assert.deepEqual(j.invalidOverrides.map(x => [x.layer, x.key]), [['project-local', synced]]);
    assert.ok(j.warnings.some(w => /invalid value/.test(w)));
  });
}
for (const [values, disabled] of [[['off', 'bogus', 'on'], false], [['on', null, 'off'], true], [[null], false]]) {
  test(`should ignore an invalid layer when overrides are ${JSON.stringify(values)} (R40)`, t => {
    const j = layers(t, values);
    assert.equal(j.installs.find(x => x.scope === 'synced').disabled, disabled);
    assert.equal(j.invalidOverrides.length, 1);
  });
}

for (const schema of ['2', 1, 2.5, 4, '3', undefined]) {
  test(`should report invalid when manifest schema is ${JSON.stringify(schema)} (4a detect)`, t => {
    const j = detect(fixture(t, { [index]: manifest({}, { schema }) }));
    assert.equal(j.mode, 'invalid');
    assert.deepEqual(j.ai.manifest, { schema: typeof schema === 'number' ? schema : null,
      mode: 'fresh', skillVersion: asset('VERSION').trim(), status: 'invalid', errors: ['schema must be 3'] });
    assert.equal(j.ai.securityPolicy, null);
    assert.doesNotMatch(j.warnings.join('\n'), /upgrade this repository/);
  });
}

test('should report unsupported before other errors when schema 2 has incomplete records (4a detect)', t => {
  const j = detect(fixture(t, { [index]: { schema: 2, files: null }, 'CLAUDE.md': provenance }));
  assert.equal(j.mode, 'unsupported');
  assert.deepEqual(j.ai.manifest, { schema: 2, skillVersion: null, mode: null, status: 'unsupported',
    errors: [unsupportedSchema] });
  assert.ok(j.warnings.includes(unsupportedSchema));
  assert.equal(j.ai.securityPolicy, null);
});

test('should report invalid when the manifest root is null (4a detect)', t => {
  const j = detect(fixture(t, { [index]: 'null' }));
  assert.equal(j.mode, 'invalid');
  assert.equal(j.ai.manifest.status, 'invalid');
  assert.equal(j.ai.manifest.schema, null);
});

for (const schema of [2, '2', 3]) {
  test(`should ${schema === 3 ? 'use' : 'ignore'} ownership when keys and policy accompany schema ${JSON.stringify(schema)} (4a detect)`, t => {
    const allow = ['Bash(npm test)'];
    const text = asset('data/secret-paths.json');
    const m = manifest({ [settings]: keys({ 'permissions.allow': allow }), [policy]: full(text) }, { schema });
    const f = fixture(t, { [index]: m, [settings]: { permissions: { allow } }, [policy]: text, '.ai/context/a.md': provenance });
    const j = detect(f);
    const { rules, managed, omitted, results } = j.claude.allows;
    if (schema === 3) {
      assert.equal(j.mode, 'update');
      assert.deepEqual(managed, [{ rule: allow[0], present: true, classification: 'repo-code', level: 'warn' }]);
      assert.ok(j.ai.securityPolicy.some(r => r.check === 'policy-managed' && r.level === 'pass'));
      return;
    }
    const status = schema === 2 ? 'unsupported' : 'invalid';
    assert.deepEqual([rules, managed, omitted], [null, null, null]);
    assert.equal(j.ai.securityPolicy, null);
    assert.equal(j.mode, status);
    assert.deepEqual(results[0], { level: 'fail', check: 'allow-input',
      detail: status + ' .ai/manifest.json; allow ownership was not classified' });
    assert.equal(j.warnings.includes(unsupportedSchema), schema === 2);
    assert.ok(!j.evidence.some(e => e.includes('NOT treated as v1 proof')));
    if (schema === 2) assert.ok(!j.warnings.some(w => /invalid .*manifest/.test(w)));
  });
}

for (const file of ['CLAUDE.md', '.ai/notes.md']) {
  test(`should adopt user content when only ${file} has v1 provenance (4a detect)`, t => {
    const j = detect(fixture(t, { [file]: provenance }));
    assert.equal(j.ai.manifest, null);
    assert.equal(j.mode, 'adopt');
    assert.ok(j.evidence.includes('v1 provenance comment found; handled as adopt (user-owned content)'));
  });
}

for (const [condition, files, mode] of [
  ['the only AI configuration alongside tracked source', { 'src/a.ts': 'export {}\n' }, 'adopt'],
  ['alone in an otherwise empty repository', {}, 'adopt'],
  ['beside root AGENTS.md', { 'AGENTS.md': 'Shared rules\n' }, 'add-claude'],
]) {
  test(`should select ${mode} when a Codex agent is ${condition} (A4.5)`, t => {
    const f = fixture(t, { ...files, '.codex/agents/reviewer.toml': 'name = "reviewer"\n' });
    if ('src/a.ts' in files) f.git('add', 'src/a.ts');
    const j = detect(f);
    assert.equal(j.project.sourceFileCount, Number('src/a.ts' in files));
    assert.equal(j.mode, mode);
  });
}

for (const file of [local, '.claude/skills/project-setup/VERSION', '.agents/skills/project-setup/VERSION']) {
  for (const condition of ['the policy matches', 'policy loading fails']) {
    test(`should avoid reading ${file} when ${condition} (A1)`, t => {
      const f = project(t);
      if (file.startsWith('.agents/')) copy(f.repo);
      f.write(file, file === local ? { skillOverrides: { 'project-setup': 'fixture_marker' } } : 'fixture_marker\n');
      const control = detect(f);
      if (file === local) assert.equal(control.invalidOverrides[0].value, 'fixture_marker');
      else assert.ok(control.installs.some(i => i.scope === 'repo' && i.version === 'fixture_marker'));
      f.write(policy, condition === 'the policy matches'
        ? { schema: 2, patterns: [], projectPatterns: [{ anchor: 'root', glob: file }] } : '{');
      const r = f.script('detect', [], { preload: forbidReads(f, [file]) });
      const result = success(r);
      assert.doesNotMatch(r.stdout + r.stderr, /fixture_marker/);
      assert.deepEqual(result.invalidOverrides, []);
      assert.equal(result.secrets.presentSecretPaths.includes(file), condition === 'the policy matches');
      assert.ok(!result.secrets.presentSecretPaths.includes('src/a.ts'));
    });
  }
}

const marker = 'fixture_marker';
const skillVersionFile = 'skills/project-setup/VERSION';
const codexCopy = j => j.installs.find(i => i.tool === 'codex');
for (const [variable, base, relative, body, reported] of [
  ['CODEX_HOME', '.agents', skillVersionFile, marker, j => codexCopy(j).version],
  ['CLAUDE_CONFIG_DIR', '.claude', skillVersionFile, marker, j => j.installs.find(i => i.tool === 'claude').version],
  ['CLAUDE_CONFIG_DIR', '.claude', 'settings.json', {
    skillOverrides: { 'project-setup': marker },
    pluginConfigs: { 'agents-md@builtin': { options: { instructionFiles: marker } } },
  }, j => j.claude.userInstructionFilesMode],
  ['CODEX_HOME', '.agents', 'config.toml', 'sandbox_mode = "' + marker + '"\n', j => j.codex.userConfig.sandbox_mode],
  ['CODEX_HOME', '.agents', 'work.config.toml', null, j => codexCopy(j).disabledOnlyInProfiles],
  ['CODEX_HOME', '.', 'package.json', { name: marker }, j => j.project.package?.name],
]) {
  const file = path.posix.join(base, relative);
  for (const condition of ['misses', 'matches', 'is invalid']) {
    const allowed = condition === 'misses';
    test(`should ${allowed ? 'report' : 'avoid reading'} ${file} via ${variable} when the project policy ${condition} (A1 alias)`, t => {
      const f = project(t);
      const entry = copy(f.repo);
      const alias = path.join(f.tmp, 'config-alias');
      linkDir(f.at(base), alias);
      const env = { [variable]: alias };
      f.write(file, body ?? `[[skills.config]]\npath = ${JSON.stringify(posix(entry))}\nenabled = false\n`);
      f.write(policy, condition === 'is invalid' ? '{' : {
        schema: 2, patterns: [], projectPatterns: [{ anchor: 'root', glob: allowed ? file + '.other' : file }],
      });
      // package.json is opened relative to --root. Exercise the alias on that read too.
      const args = file === 'package.json' ? ['--root', alias] : [];
      if (allowed) {
        const j = success(f.script('detect', args, { env }));
        assert.deepEqual(reported(j), body === null ? ['work'] : marker);
        if (file === settings) assert.ok(j.invalidOverrides.some(o => o.layer === 'user' && o.value === marker));
        return;
      }
      const preload = forbidReads(f, [file, path.join(alias, relative)]);
      const r = f.script('detect', args, { env, preload });
      const j = success(r);
      assert.doesNotMatch(r.stdout + r.stderr, /fixture_marker/);
      assert.equal(j.secrets.presentSecretPaths.includes(file), condition !== 'is invalid');
      if (body === null) assert.deepEqual(reported(j), []);
      if (file === 'package.json') assert.equal(j.project.package, null);
    });
  }
}

const runningVersion = '.claude/' + skillVersionFile;
const protect = glob => ({ schema: 2, patterns: [], projectPatterns: [{ anchor: 'root', glob }] });

for (const [variable, file, data, reported] of [
  ['CODEX_HOME', 'config.toml', 'sandbox_mode = "' + marker + '"\n', j => j.codex.userConfig.sandbox_mode],
  ['CLAUDE_CONFIG_DIR', 'settings.json', {
    pluginConfigs: { 'agents-md@builtin': { options: { instructionFiles: marker } } },
  }, j => j.claude.userInstructionFilesMode],
]) {
  test(`should enforce the repository boundary when ${variable} points through a link (A2.2)`, t => {
    const f = fixture(t);
    function inspect(alias, target, blocked) {
      const env = { [variable]: f.at(alias) };
      const preload = blocked ? forbidReads(f, [alias + '/' + file, target + '/' + file]) : undefined;
      return reported(success(f.script('detect', [], { env, preload })));
    }
    const missing = inspect('absent', 'absent', true);
    linkDir(f.at('../missing'), f.at('dangling'));
    assert.equal(inspect('dangling', '../missing', true), missing);
    for (const dir of ['..config', '../outside']) f.write(dir + '/' + file, data);
    linkDir(f.at('..config'), f.at('local'));
    linkDir(f.at('../outside'), f.at('../user'));
    linkDir(f.at('../outside'), f.at('escape'));
    assert.equal(inspect('../user', '../outside', false), marker);
    assert.equal(inspect('local', '..config', false), marker);
    for (const name of ['local', '..config']) {
      f.write(policy, protect(name + '/' + file));
      assert.equal(inspect('local', '..config', true), missing);
    }
    f.write(policy, protect('unrelated'));
    assert.equal(inspect('escape', '../outside', true), missing);
  });
}

test('should ignore removed copies when only .trash contains a second skill (A2.9)', t => {
  const f = project(t);
  const removed = [path.join(f.user, '.trash'), path.join(f.claude, 'plugins/org/.trash'),
    path.join(f.agents, 'synced/.trash')];
  for (const dir of removed) copy(dir);
  const active = copy(path.join(f.agents, 'synced/.trashcan'));
  const j = success(f.script('detect', [], { preload: forbidReads(f, removed) }));
  assert.deepEqual(j.installConflicts, {});
  assert.deepEqual(j.installs.map(i => i.path).sort(),
    [f.at('.claude/skills/project-setup'), path.dirname(active)].map(posix).sort());
});

test('should ask to keep and review affected files only when the tree is dirty (A2.warning)', t => {
  const f = fixture(t);
  const warnings = () => detect(f).warnings.filter(w => /uncommitted|must be clean/i.test(w));
  assert.deepEqual(warnings(), []);
  f.write('TODO.md', 'owner edit\n');
  const dirty = warnings();
  assert.equal(dirty.length, 1);
  for (const word of [/keep/i, /review/i, /uncommitted/i, /files/i, /plan/i, /touch/i]) assert.match(dirty[0], word);
  assert.doesNotMatch(dirty[0], /\bclean\b/i);
});

for (const [condition, spec, expected] of [
  ['is absent', undefined, marker],
  ['matches only VERSION.other', protect(runningVersion + '.other'), marker],
  ['matches VERSION', protect(runningVersion), 'unknown'],
  ['is invalid', '{', 'unknown'],
]) {
  const behavior = expected === marker ? 'report the running copy version' : 'report unknown without reading VERSION';
  test(`should ${behavior} when the repo policy ${condition} (A1 local)`, t => {
    const f = project(t);
    const dir = path.dirname(f.write(runningVersion, marker + '\n'));
    for (const part of ['scripts', 'data', 'assets/tools']) {
      fs.cpSync(path.join(skill, part), path.join(dir, part), { recursive: true });
    }
    if (spec !== undefined) f.write(policy, spec);
    const preload = expected === 'unknown' ? forbidReads(f, [runningVersion]) : undefined;
    const r = f.node([path.join(dir, 'scripts/detect.mjs')], { preload });
    const j = success(r);
    assert.equal(j.skillVersion, expected);
    assert.deepEqual(j.installs.map(i => i.version), [expected]);
    if (preload) assert.doesNotMatch(r.stdout + r.stderr, /fixture_marker/);
  });
}

test('should report unversioned when a local skill has no VERSION (4a detect)', t => {
  const j = detect(project(t));
  assert.deepEqual(j.installs.map(x => x.version), ['unversioned']);
});

const bak = '.project-setup.bak-3.0.0-1';
const rolled = '.project-setup.rolledback-7';
function manualRecovery(warning, file) {
  assert.match(warning, /manual recovery/i);
  assert.match(warning, /rollback.*(?:never|does not|will not|won't).*select/i);
  assert.match(warning, /move/i);
  assert.ok(posix(warning).toLowerCase().includes(posix(backupDir(path.dirname(file))).toLowerCase()), warning);
  assert.match(warning, /delete|remove/i);
  assert.doesNotMatch(warning, /\.meta\.json|rollback .*reads it there/i);
}

for (const name of [rolled, bak]) {
  test(`should give only the applicable recovery instructions when the sole leftover is ${name} (A12)`, t => {
    const f = project(t);
    const file = posix(path.dirname(copy(f.user, name)));
    const j = detect(f);
    assert.deepEqual(j.installerBackups, [{ tool: 'claude', scope: 'user', kind: name === bak ? 'bak' : 'rolledback', path: file }]);
    const warnings = j.warnings.filter(w => w.includes(file));
    assert.equal(warnings.length, 1);
    if (name === rolled) manualRecovery(warnings[0], file);
    else {
      assert.match(warnings[0], /\.meta\.json.*rollback.*reads/i);
      assert.doesNotMatch(warnings[0], /manual recovery/i);
    }
  });
}

test('should report sorted backups separately when skills bases contain leftovers (AC-A5-1 AC-A5-2 AC-A5-4 AC-A5-5)', t => {
  const f = project(t);
  copy(f.agents);
  const before = detect(f);
  assert.deepEqual(before.installerBackups, []);
  assert.ok(!before.warnings.some(w => /installer backup/.test(w)));
  const expected = [
    ['claude', 'user', f.user, 'bak'], ['claude', 'repo', f.at('.claude/skills'), 'rolledback'],
    ['codex', 'repo', f.repo, 'bak'], ['codex', 'user', f.agents, 'rolledback'],
    ['codex', 'user-legacy', path.join(f.codex, 'skills'), 'bak'],
  ].map(([tool, scope, base, kind]) => {
    const name = kind === 'bak' ? bak : rolled;
    return { tool, scope, kind, path: posix(path.dirname(copy(base, name))) };
  }).sort((a, b) => a.path < b.path ? -1 : 1);
  const j = detect(f);
  assert.deepEqual(j.installerBackups, expected);
  assert.deepEqual(j.installs, before.installs);
  assert.deepEqual(j.installConflicts, before.installConflicts);
  for (const tool of ['claude', 'codex']) {
    const paths = expected.filter(x => x.tool === tool && x.kind === 'bak').map(x => x.path);
    const displaced = expected.find(x => x.tool === tool && x.kind === 'rolledback').path;
    const recovery = j.warnings.filter(w => w.startsWith(tool + ':') && w.includes(displaced));
    assert.equal(recovery.length, 1);
    manualRecovery(recovery[0], displaced);
    const warnings = j.warnings.filter(w => w.startsWith(tool + ':') && w.includes('installer backup') && w.includes(bak));
    assert.equal(warnings.length, 1);
    assert.ok(!warnings[0].includes(displaced));
    assert.match(warnings[0], /rollback.*reads/i);
    assert.ok(warnings[0].includes(`${paths.length} project-setup installer backup`));
    assert.ok(warnings[0].includes(paths.join('; ')));
    for (const file of paths) {
      const dir = posix(backupDir(path.dirname(file)));
      assert.ok(posix(warnings[0]).toLowerCase().includes('move it to ' + dir.toLowerCase() + ' with its .meta.json'), warnings[0]);
    }
    assert.doesNotMatch(warnings[0], /move them back before install\.mjs rollback/);
  }
  const same = detect(f, { CODEX_HOME: path.dirname(f.agents) });
  assert.deepEqual(same.installerBackups, expected.filter(x => x.scope !== 'user-legacy'));
});

test('should ignore false positives when scanning top-level real backup directories (AC-A5-3)', t => {
  const f = project(t);
  put(path.join(f.user, bak, 'VERSION'), 'old');
  put(path.join(f.user, bak + '.meta.json'), {});
  copy(path.join(f.claude, 'plugins/x'), bak);
  for (const n of ['.project-setup.tmp-1', 'a/' + bak, 'a/b/' + bak, '.project-setup-bak-1', '.project-setup.backup-1',
    'project-setup.bak-1', '.other.bak-1', 'x' + bak, 'old.project-setup.rolledback-1', '.project-setup.old-1',
    '.project-setup.keep-1', '.project-setup.bak', '.project-setup.bak1', '.project-setup.rolledbackx-1']) copy(f.user, n);
  linkDir(path.dirname(copy(f.tmp, bak)), path.join(f.user, bak + '-link'));
  put(f.agents, 'not a directory');
  assert.deepEqual(detect(f).installerBackups, []);
});

test('should track only legacy backups when moving installed backups out and back for rollback (AC-A5-6 AC-A5-7)', t => {
  const f = fixture(t);
  const src = path.join(f.tmp, 'source');
  const cli = put(path.join(src, 'install/install.mjs'), asset('install/install.mjs'));
  for (const name of ['SKILL.md', 'scripts/lib.mjs', 'data/secret-paths.json']) put(path.join(src, name), 'fixture');
  installerAssets(src);
  const version = put(path.join(src, 'VERSION'), '3.1.0');
  success(f.node([cli]));
  put(version, asset('VERSION'));
  success(f.node([cli]));
  assert.deepEqual(detect(f).installerBackups, []);
  for (const dir of [path.join(f.claude, 'skills'), path.join(f.home, '.agents/skills')]) {
    const external = backupDir(dir);
    const names = fs.readdirSync(external);
    assert.equal(names.length, 2);
    for (const name of names) fs.renameSync(path.join(external, name), path.join(dir, name));
  }
  const backups = detect(f).installerBackups;
  assert.deepEqual(backups.map(x => x.tool).sort(), ['claude', 'codex']);
  const moves = [];
  for (const b of backups) {
    assert.match(b.path, /\.project-setup\.bak-3\.1\.0-\d+$/);
    for (const suffix of ['', '.meta.json']) {
      const saved = path.join(f.tmp, b.tool + suffix);
      fs.renameSync(b.path + suffix, saved);
      moves.push([saved, b.path + suffix]);
    }
  }
  assert.deepEqual(detect(f).installerBackups, []);
  assert.equal(f.node([cli, 'rollback']).code, 6);
  success(f.node([cli, 'verify']));
  for (const pair of moves) fs.renameSync(...pair);
  success(f.node([cli, 'rollback']));
  put(version, '3.1.0');
  assert.deepEqual(success(f.node([cli, 'verify'])).report.map(x => x.version), ['3.1.0', '3.1.0']);
});

for (const [kind, dest] of [['external', '../outside'], ['protected', 'local'], ['safe', 'docs']]) {
  test(`should ${kind === 'safe' ? 'read' : 'withhold'} instructions when detect lists a directory link marked ${kind} (M3)`, t => {
    const f = fixture(t, { [policy]: { schema: 2, patterns: [], projectPatterns: [{ anchor: 'root', glob: 'local/**' }] } });
    const rel = 'alias/AGENTS.md';
    const body = f.write(dest + '/AGENTS.md', 'fixture_marker\n');
    linkDir(path.dirname(body), f.at('alias'));
    const stub = listing(f, 'tracked', 'ok', rel + '\0');
    if (kind !== 'safe') {
      const guard = pathToFileURL(forbidReads(f, [rel, body])).href;
      fs.appendFileSync(stub.preload, '\nimport ' + JSON.stringify(guard) + ';');
    }
    const j = success(f.script('detect', [], stub));
    assert.equal(j.instructionFiles.find(i => i.path === rel).bytes, kind === 'safe' ? 15 : null);
  });
}

const sites = [
  ['detect', 'tracked'], ['detect', 'untracked'], ['detect', 'ignored'], ['detect', 'status'],
  ['prepare', 'status'], ['validate', 'validate'],
];
function listed(t, command, which, fault, data) {
  const f = fixture(t);
  if (command === 'prepare') {
    f.begin();
    f.draft('TODO.md', 'new\n');
  }
  const stub = listing(f, which, fault, data);
  const r = command === 'prepare' ? f.prepare([], stub) : f.script(command, [], stub);
  const seen = stub.observed();
  assert.ok(seen.args.includes('-z'));
  return { f, r, seen };
}

for (const [command, which] of sites) {
  test(`should accept empty ${which} output when ${command} has an unborn HEAD (M1 empty)`, t => {
    const { r } = listed(t, command, which, 'empty');
    success(r);
  });
  test(`should reserve 256 MiB when ${command} requests ${which} (M1 buffer)`, t => {
    const { seen } = listed(t, command, which, 'empty');
    assert.ok(seen.limit >= 256 * 1024 ** 2);
    if (which === 'status') assert.ok(seen.args.includes('--untracked-files=all'));
  });
  for (const fault of ['spawn', 'signal', 'exit', 'missing NUL', ...(which === 'status' ? ['R pair', 'C pair'] : [])]) {
    test(`should stop ${command} when ${which} has ${fault} (M1 error)`, t => {
      const data = fault.endsWith('pair') ? fault[0] + '  new.md\0' :
        (which === 'status' ? ' M ' : '') + 'partial.md' + (fault === 'missing NUL' ? '' : '\0');
      const { f, r } = listed(t, command, which, fault, data);
      assert.ok(Number.isInteger(r.code) && r.code > 0, 'listing silently accepted');
      assert.equal(r.json?.ok, false, r.stderr);
      assert.equal(fs.existsSync(path.join(f.runDir, 'plan.json')), false);
    });
  }
}

test('should report the final protected path when ignored output exceeds one MiB (M1 large)', t => {
  const { r } = listed(t, 'detect', 'ignored', 'large');
  assert.deepEqual(success(r).secrets.presentSecretPaths, ['tail/secrets/marker.txt']);
});

test('should keep leading whitespace when a tracked instruction path starts with spaces (M1 raw)', t => {
  const { r } = listed(t, 'detect', 'tracked', 'ok', '  pkg/AGENTS.md\0');
  assert.deepEqual(success(r).instructionFiles.map(x => x.path), ['  pkg/AGENTS.md']);
});

for (const [kind, status] of [['rename', 'R '], ['copy', 'C '], ['worktree rename', ' R'], ['worktree copy', ' C']]) {
  test(`should count both names when status has a ${kind} followed by another edit (M1 pair)`, t => {
    const { r } = listed(t, 'detect', 'status', 'ok', status + ' to.md\0from.md\0 M last.md\0');
    assert.deepEqual(success(r).git.dirtyPaths.sort(), ['from.md', 'last.md', 'to.md']);
  });
}

test('should list individual children when an untracked folder contains two files (M1 all)', t => {
  const f = fixture(t, { 'docs/a.md': '', 'docs/b.md': '' });
  assert.deepEqual(detect(f).git.dirtyPaths.sort(), ['docs/a.md', 'docs/b.md']);
});

test('should report the first unstaged path when status begins with a blank column (M1 unstaged)', t => {
  const f = fixture(t, { 'TODO.md': 'first\n' });
  f.git('add', 'TODO.md');
  f.git('commit', '-qm', 'base');
  f.write('TODO.md', 'edit\n');
  assert.deepEqual(detect(f).git.dirtyPaths, ['TODO.md']);
});

for (const [kind, data, dirty] of [
  ['unstaged first', ' M TODO.md\0', true], ['clean', '', false], ['unrelated', ' M XTODO.md\0', false],
  ['rename source', 'R  next.md\0TODO.md\0', true], ['copy source', ' C next.md\0TODO.md\0', true],
  ['rename destination', 'R  TODO.md\0old.md\0', true], ['untracked', '?? TODO.md\0', true],
]) {
  test(`should mark the target ${dirty ? 'dirty' : 'clean'} when prepare sees ${kind} (M1 flag)`, t => {
    const { r } = listed(t, 'prepare', 'status', 'ok', data);
    assert.equal(success(r).ops.find(x => x.target === 'TODO.md').uncommittedUserChanges, dirty);
  });
}

test('should mark a nested untracked target dirty when prepare sees a new directory (M1 nested)', t => {
  const f = fixture(t, { 'docs/new/file.md': 'owner\n' });
  f.begin();
  f.draft('docs/new/file.md', 'replacement\n');
  const plan = success(f.prepareApproved(['docs/new/file.md']));
  assert.equal(plan.ops.find(o => o.target === 'docs/new/file.md').uncommittedUserChanges, true);
});

test('should validate the first path verbatim when its directory begins with spaces (M1 validate raw)', t => {
  const f = fixture(t, { '  docs/AGENTS.md': 'ordinary\n' });
  const stub = listing(f, 'validate', 'ok', '  docs/AGENTS.md\0');
  const j = success(f.script('validate', [], stub));
  assert.ok(j.results.some(x => x.check === 'agents-size' && x.detail.startsWith('  docs/AGENTS.md:')));
});

for (const [label, installed] of installedPolicies) {
  test(`should flag tracked and untracked environment descendants when the policy is ${label} (A6.1)`, t => {
    const safe = 'src/env/x.ts';
    const names = [...envChildren, '.env.example', safe];
    const f = fixture(t, { [policy]: installed });
    for (const name of names) f.write(name, 'invented\n');
    const options = { preload: forbidReads(f, [...envChildren, '.env.example']) };
    const before = success(f.script('detect', [], options));
    assert.deepEqual([...before.secrets.presentSecretPaths].sort(), [...envChildren, '.env.example'].sort());
    f.git('add', '--', ...names);
    const after = success(f.script('detect', [], options));
    assert.deepEqual(after.secrets.trackedSecretPaths.sort(), [...envChildren].sort());
    assert.deepEqual(after.secrets.envTemplates, ['.env.example']);
    assert.doesNotMatch(JSON.stringify(after), /invented/);
  });
}

test('should require a decision per protected path when tracked files include a public example (A6.4)', t => {
  const f = fixture(t, { '.env.example': 'X=\n', 'env/example.ts': 'invented', 'cert/public.crt': 'invented' });
  const names = ['cert/public.crt', 'env/example.ts'];
  f.git('add', '--', '.env.example');
  const run = () => success(f.script('detect', [], { preload: forbidReads(f, [...names, '.env.example']) }));
  assert.deepEqual(run().secrets.trackedSecretPaths, []);
  f.git('add', '--', ...names);
  const j = run();
  assert.deepEqual(j.secrets.trackedSecretPaths, names);
  const warning = j.warnings.find(w => /tracked/i.test(w) && /stop/i.test(w));
  assert.match(warning, /each|per path|every/i);
  assert.match(warning, /confirm|no secret|non-secret/i);
});

for (const [a, b, sign] of [
  ['3.10.0', '3.9.9', 1], ['4.0.0', '4.0.0', 0], ['4.0.1', '4.0.0', 1],
  ['4.0.0-beta.2', '4.0.0-beta.11', -1], ['4.0.0-1', '4.0.0-alpha', -1],
  ['4.0.0-rc.1', '4.0.0', -1], ['4.0.0-rc', '4.0.0-rc.0', -1],
  ['4.0.0+build.1', '4.0.0+build.2', 0], ['4.0.0-a+local', '4.0.0-a', 0],
  ['4.0.0-A', '4.0.0-a', -1], ['4.0.0-12345678901234567891', '4.0.0-12345678901234567890', 1],
]) {
  test(`should compare both directions when versions are ${a} and ${b} (A6.5)`, () => {
    assert.equal(typeof lib.compareVersions, 'function');
    assert.equal(typeof lib.compareVersions(a, b), 'number');
    assert.equal(Math.sign(lib.compareVersions(a, b)), sign);
    assert.equal(Math.sign(lib.compareVersions(b, a)), sign ? -sign : 0);
  });
}

test('should return null on either side when a version is malformed (A6.5)', () => {
  assert.equal(typeof lib.compareVersions, 'function');
  for (const bad of [null, 4, '', 'v4.0.0', '04.0.0', '4.0', '4.0.0-01', '4.0.0-a..b', '4.0.0+', '4.0.0 ']) {
    assert.equal(lib.compareVersions(bad, '4.0.0'), null);
    assert.equal(lib.compareVersions('4.0.0', bad), null);
  }
});

for (const [version, status] of [['3.12.0', 'current'], ['4.0.0', 'current'], ['4.3.1', 'current'], ['4.3.1+build', 'current'],
  ['4.3.1-rc.1', 'current'], ['4.3.2-beta.2', 'unsupported'], ['5.0.0', 'unsupported'], ['fixture_unreadable', 'unsupported']]) {
  test(`should report ${status} when the manifest records ${version} (A6.5)`, t => {
    const invalid = version === 'fixture_unreadable';
    const allow = ['Bash(npm test)'];
    const files = { [settings]: keys({ 'permissions.allow': allow }) };
    const f = fixture(t, { [index]: manifest(files, { skillVersion: version }), [settings]: { permissions: { allow } } });
    const before = tree(f.root);
    const result = f.script('detect');
    const j = success(result);
    assert.deepEqual(tree(f.root), before);
    assert.equal(j.ai.manifest.status, status);
    assert.equal(j.ai.manifest.skillVersion, invalid ? null : version);
    if (status === 'current') {
      assert.equal(j.mode, 'update');
      assert.equal(j.claude.allows.managed.length, 1);
      return;
    }
    assert.equal(j.mode, 'unsupported');
    assert.equal(j.ai.securityPolicy, null);
    assert.equal(j.claude.allows.managed, null);
    assert.equal(j.ai.manifest.errors.length, 1);
    const [message] = j.ai.manifest.errors;
    assert.equal(j.warnings.filter(w => w === message).length, 1);
    assert.doesNotMatch(j.evidence.join(' '), /schema 3 is not supported/);
    assert.match(j.evidence.join(' '), /version|newer|older/i);
    if (invalid) {
      assert.doesNotMatch(result.stdout + result.stderr, /fixture_unreadable/);
      assert.match(message, /restore.*manifest.*Git/i);
    } else assert.ok(message.includes('project-setup ' + version + ' or later'), message);
  });
}

test('should warn about skipped comparison when the running VERSION is protected (A6.5)', t => {
  const f = project(t);
  const dir = path.dirname(f.write(runningVersion, '4.0.0\n'));
  for (const part of ['scripts', 'data', 'assets/tools'])
    fs.cpSync(path.join(skill, part), path.join(dir, part), { recursive: true });
  f.write(policy, protect(runningVersion));
  f.write(index, manifest({}, { skillVersion: '5.0.0' }));
  const j = success(f.node([path.join(dir, 'scripts/detect.mjs')], { preload: forbidReads(f, [runningVersion]) }));
  assert.equal(j.skillVersion, 'unknown');
  assert.equal(j.mode, 'update');
  assert.equal(j.warnings.filter(w => /compar/i.test(w) && /version/i.test(w)).length, 1);
});

for (const platform of ['win32', 'linux']) {
  for (const version of ['v20.18.0', 'v22.0.0', 'v22.22.99', 'v22.23.0', 'v22.24.1', 'v23.0.0', 'v24.0.0', 'v25.1.0']) {
    test(`should classify Node correctly when running ${version} on ${platform} (A6.8)`, () => {
      assert.equal(typeof lib.nodeSupport, 'function');
      const supported = version.startsWith('v24.') || (version.startsWith('v22.') &&
        (platform === 'linux' || ['v22.23.0', 'v22.24.1'].includes(version)));
      const result = lib.nodeSupport(version, platform);
      assert.equal(result.supported, supported);
      if (!supported) {
        assert.ok(result.detail.includes(version));
        assert.match(result.detail, /22/);
        assert.match(result.detail, /24/);
        if (platform === 'win32') assert.match(result.detail, /22\.23/);
      }
    });
  }
}

for (const version of ['v20.19.1', 'v24.1.0']) {
  test(`should keep empty-repo mode and report support once when detect runs on ${version} (A6.8)`, t => {
    const f = fixture(t);
    const j = success(f.script('detect', [], { preload: nodeVersion(f, version) }));
    assert.equal(j.mode, 'empty-repo');
    assert.equal(j.ai.manifest, null);
    const warnings = j.warnings.filter(w => /\bnode(?:\.js)?\b/i.test(w));
    assert.equal(warnings.length, version.startsWith('v20') ? 1 : 0);
    if (warnings.length) {
      assert.ok(warnings[0].includes(version));
      assert.match(warnings[0], /22.*24/);
    }
  });
}

for (const [running, recorded, unsupported] of [['4.0.0-rc.2', '4.0.0-rc.10', true], ['4.0.0-rc.10', '4.0.0-rc.2', false],
  ['4.0.0-rc.1', '4.0.0', true], ['4.0.0+local', '4.0.0+other', false]]) {
  test(`should agree across commands when running ${running} against ${recorded} (A6.5)`, t => {
    const f = started(t, { [index]: manifest({}, { skillVersion: recorded }) });
    const dir = path.dirname(f.write(runningVersion, running + '\n'));
    for (const part of ['scripts', 'data', 'assets/tools'])
      fs.cpSync(path.join(skill, part), path.join(dir, part), { recursive: true });
    f.draft('TODO.md', 'fixture\n');
    const run = (name, ...args) => f.node([path.join(dir, 'scripts', name + '.mjs'), ...args]);
    const before = tree(f.root);
    const j = success(run('detect'));
    assert.equal(j.skillVersion, running);
    assert.equal(j.mode, unsupported ? 'unsupported' : 'update');
    const diff = run('apply', 'diff', '--run-id', f.id, '--project', f.root);
    const plan = run('apply', 'prepare', '--run-id', f.id, '--mode', 'update');
    if (unsupported) {
      refused(diff, 3, 'APPLY_SKILL_OLDER');
      rejected(plan, 'APPLY_SKILL_OLDER', index);
      assert.deepEqual(tree(f.root), before);
    } else {
      success(diff);
      assert.equal(success(plan).changed, 1);
    }
  });
}

test('should preserve a prepared transaction when the running skill becomes older (A6.5)', t => {
  const f = started(t, { [index]: manifest({}, { skillVersion: '4.0.0' }) });
  f.draft('TODO.md', 'approved\n');
  const plan = success(f.prepare());
  const dir = path.dirname(f.write(runningVersion, '3.2.0\n'));
  for (const part of ['scripts', 'data', 'assets/tools'])
    fs.cpSync(path.join(skill, part), path.join(dir, part), { recursive: true });
  const apply = (...args) => f.node([path.join(dir, 'scripts/apply.mjs'), ...args, '--run-id', f.id]);
  assert.equal(success(apply('diff', '--project', f.root)).planSha256, plan.planSha256);
  assert.equal(success(apply('commit', '--approved-plan', plan.planSha256)).committed, true);
  assert.equal(f.get('TODO.md'), 'approved\n');
  assert.equal(success(apply('rollback')).complete, true);
  assert.equal(f.exists('TODO.md'), false);
  success(f.node([path.join(dir, 'scripts/lock.mjs'), 'release', '--run-id', f.id]));
});

const invented = 'fixture_body_never_print';
const save = f => { f.git('add', '-A'); f.git('commit', '-qm', invented); };
function history(f, options) {
  const r = f.script('detect', [], options);
  assert.doesNotMatch(r.stdout + r.stderr, /fixture_body_never_print/);
  return success(r);
}

for (const invalid of [false, true]) for (const cause of ['POLICY_JSON', 'POLICY_IO', null]) {
  test('should distinguish unknown paths from shipped protection with invalid manifest ' + invalid + ' and ' + cause + ' (A9.A6)', t => {
    const f = fixture(t, { 'package.json': '{}', 'old.pem': invented, [settings]: {} });
    save(f);
    f.write('new.pem', invented);
    f.write(index, manifest(cause ? { [policy]: full('old') } : {}, invalid ? { mode: 42 } : {}));
    if (cause === 'POLICY_JSON') f.write(policy, '{');
    const watched = ['old.pem', 'new.pem', ...(cause ? ['package.json', settings] : [])];
    const j = history(f, { preload: forbidReads(f, watched) });
    assert.equal(j.ai.manifest.status, invalid ? 'invalid' : 'current');
    const unknown = j.warnings.filter(w => /unknown|cannot (?:list|determine)|unable to (?:list|determine)/i.test(w) && /path|secret/i.test(w));
    assert.equal(unknown.length, Number(Boolean(cause)));
    if (cause) assert.ok(j.warnings[0].includes(cause), j.warnings.join('\n'));
    assert.equal(j.warnings.some(w => /tracked/i.test(w) && /stop|each|rotate/i.test(w)), !cause);
    assert.deepEqual(j.secrets.trackedSecretPaths, cause ? [] : ['old.pem']);
    assert.deepEqual(j.secrets.presentSecretPaths, cause ? [] : ['new.pem']);
    assert.deepEqual(j.secrets.history, cause ? [] : ['old.pem']);
  });
}

test('should list protected additions across branches, merges and replaced commits without content (A9.C4)', t => {
  const f = fixture(t, { 'gone.pem': invented, 'public': invented, '.env.example': invented, 'nested/.env.example': invented });
  save(f);
  const root = f.git('rev-parse', 'HEAD');
  f.git('rm', '-q', 'gone.pem');
  f.git('mv', 'public', 'renamed.pem');
  save(f);
  const substitute = f.git('commit-tree', 'HEAD^{tree}', '-m', 'replacement');
  f.git('checkout', '-qb', 'other');
  f.write('branch.pem', invented);
  save(f);
  f.git('checkout', '-q', 'main');
  f.git('checkout', '-qb', 'side');
  f.write('side', invented);
  save(f);
  f.git('checkout', '-q', 'main');
  f.write('copy.pem', invented);
  f.write('local.txt', invented);
  save(f);
  f.git('merge', '--no-commit', '--no-ff', 'side');
  f.write('merge.pem', invented);
  save(f);
  f.git('replace', root, substitute);
  f.git('config', 'log.showSignature', 'true');
  f.write(policy, protect('local.txt'));
  const names = ['branch.pem', 'copy.pem', 'gone.pem', 'local.txt', 'merge.pem', 'nested/.env.example', 'renamed.pem'];
  const j = history(f, { preload: forbidReads(f, [...names, '.env.example']) });
  assert.deepEqual(j.secrets.history, names);
  assert.equal(j.warnings.filter(w => /history/i.test(w)).length, 1);
});

test('should report empty history and warn on an incomplete clone (A9.C4)', t => {
  const f = fixture(t, { 'old.pem': invented });
  const empty = history(f);
  assert.deepEqual(empty.secrets.history, []);
  assert.ok(!empty.warnings.some(w => /history|shallow/i.test(w)));
  save(f);
  f.git('rm', '-q', 'old.pem');
  save(f);
  f.git('clone', '-q', '--depth=1', pathToFileURL(f.root).href, '../shallow');
  const j = history(f, { cwd: f.at('../shallow') });
  assert.ok(j.warnings.some(w => /shallow|incomplete|not (?:fully )?checked/i.test(w)));
});

for (const fault of ['ok', 'exit', 'partial']) {
  test('should use one bounded name-only history listing with result ' + fault + ' (A9.C4)', t => {
    const f = fixture(t, { 'plain': invented });
    save(f);
    const stub = listing(f, 'history', fault, fault === 'ok' ? '\0b.pem\0\0a.pem\0b.pem\0' : fault === 'exit' ? invented + '\0' : invented);
    const j = history(f, stub);
    assert.deepEqual(stub.observed()?.args, ['--no-replace-objects', '-c', 'log.showSignature=false', 'log', '--all',
      '-c', '--root', '--no-renames', '--no-mailmap', '--diff-filter=A', '--name-only', '--format=', '-z']);
    if (fault === 'ok') assert.deepEqual(j.secrets.history, ['a.pem', 'b.pem']);
    else assert.ok(j.warnings.some(w => /history/i.test(w) && /fail|incomplete|not|could|unable|cannot/i.test(w)));
  });
}

test('should leave out untracked names in node_modules but never a tracked one (4.2/node-modules)', t => {
  const f = fixture(t, { 'node_modules/a/ca.pem': 'x', 'pkg/node_modules/b/ca.pem': 'x', 'own.pem': 'x', 'node_modules2/c.pem': 'x', 'node_modules/t/tracked.pem': 'x' });
  f.git('add', '-f', '--', 'node_modules/t/tracked.pem');
  const { secrets } = success(f.script('detect'));
  assert.deepEqual([...secrets.presentSecretPaths].sort(), ['node_modules2/c.pem', 'own.pem']);
  assert.deepEqual(secrets.trackedSecretPaths, ['node_modules/t/tracked.pem']);
});

// ---- confirmed paths (4.3) ----
const npmrc = 'registry=https://registry.example.test/ ' + invented + '\n';
/** Runs confirm-paths in a fresh run and commits the plan; returns the prepared plan. */
function confirm(f, id, ...args) {
  const r = f.forRun(id);
  r.begin();
  success(r.script('confirm-paths', ['--run-id', id, ...args], { preload: forbidReads(f, ['.npmrc', 'ca.pem']) }));
  const plan = success(r.prepare());
  const shown = success(r.diff());
  success(r.commit(plan.planSha256));
  success(r.script('lock', ['release', '--run-id', id]));
  return shown;
}
const names = f => { const { trackedSecretPaths, history: past, confirmed } = history(f).secrets; return { tracked: trackedSecretPaths, past, confirmed }; };

test('should drop a confirmed path until its content changes when detect compares Git object ids (4.3/confirmed)', t => {
  const f = fixture(t, { '.npmrc': npmrc, 'ca.pem': invented });
  save(f);
  f.write('.npmrc', npmrc + '# two\n');
  save(f);
  const all = ['.npmrc', 'ca.pem'];
  assert.deepEqual(names(f), { tracked: all, past: all, confirmed: { tracked: [], history: [] } });
  const shown = confirm(f, 'run-current', '--path', '.npmrc');
  const op = shown.metadataOps.find(m => m.kind === 'manifest');
  assert.equal(op.before, null);
  assert.deepEqual(op.after.confirmedPaths, { '.npmrc': [f.git('rev-parse', 'HEAD:.npmrc')] });
  assert.deepEqual(names(f), { tracked: ['ca.pem'], past: all, confirmed: { tracked: ['.npmrc'], history: [] } });
  confirm(f, 'run-history', '--path', '.npmrc', '--history');
  assert.equal(JSON.parse(f.get(index)).confirmedPaths['.npmrc'].length, 2);
  const done = { tracked: ['ca.pem'], past: ['ca.pem'], confirmed: { tracked: ['.npmrc'], history: ['.npmrc'] } };
  assert.deepEqual(names(f), done);
  // A run that confirms nothing keeps the record.
  const plain = f.forRun('run-plain');
  plain.begin();
  plain.draft('TODO.md', '# notes\n');
  const plan = success(plain.prepare());
  success(plain.commit(plan.planSha256));
  success(plain.script('lock', ['release', '--run-id', 'run-plain']));
  assert.deepEqual(names(f), done);
  // A confirmation of another path keeps the first one.
  confirm(f, 'run-other', '--path', 'ca.pem', '--history');
  assert.deepEqual(names(f), { tracked: [], past: [], confirmed: { tracked: all, history: all } });
  for (const flag of ['assume-unchanged', 'skip-worktree']) {
    f.git('update-index', '--' + flag, '.npmrc');
    assert.deepEqual(names(f).tracked, ['.npmrc'], flag);
    f.git('update-index', '--no-' + flag, '.npmrc');
    assert.deepEqual(names(f).tracked, [], flag);
  }
  f.write('.npmrc', npmrc + 'changed\n');
  assert.deepEqual(names(f).tracked, ['.npmrc']); // not committed yet
  f.git('add', '.npmrc');
  assert.deepEqual(names(f).tracked, ['.npmrc']);
  save(f);
  assert.deepEqual(names(f), { tracked: ['.npmrc'], past: ['.npmrc'], confirmed: { tracked: ['ca.pem'], history: ['ca.pem'] } });
});

test('should count a version that only a merge or another branch holds when history is confirmed (4.3/confirmed-merge)', t => {
  const f = fixture(t, { '.npmrc': npmrc });
  save(f);
  f.git('checkout', '-qb', 'side');
  f.write('.npmrc', npmrc + 'side\n');
  save(f);
  f.git('checkout', '-q', 'main');
  f.write('other', 'x');
  save(f);
  f.git('merge', '-q', '--no-commit', '--no-ff', 'side');
  f.write('.npmrc', npmrc + 'only in the merge\n');
  save(f);
  f.write('.npmrc', npmrc);
  save(f);
  // A version that was put back on a merged side branch, and one on a branch that was never merged.
  f.git('checkout', '-qb', 'back');
  f.write('.npmrc', npmrc + 'put back\n');
  save(f);
  f.write('.npmrc', npmrc);
  save(f);
  f.git('checkout', '-q', 'main');
  f.write('other', 'y');
  save(f);
  f.git('merge', '-q', '--no-ff', '-m', 'x', 'back');
  f.git('branch', '-q', '-D', 'back', 'side');
  f.git('checkout', '-qb', 'open');
  f.write('.npmrc', npmrc + 'open\n');
  save(f);
  f.git('checkout', '-q', 'main');
  f.git('config', 'log.follow', 'true');
  confirm(f, 'run-now', '--path', '.npmrc');
  assert.deepEqual(names(f).past, ['.npmrc']);
  confirm(f, 'run-all', '--path', '.npmrc', '--history');
  assert.equal(JSON.parse(f.get(index)).confirmedPaths['.npmrc'].length, 5);
  assert.deepEqual(names(f).past, []);
});

test('should replace or withdraw an earlier call for the path when a run confirms it again (4.3/confirm-again)', t => {
  const odd = 'east.pem,west.pem';
  const f = fixture(t, { '.npmrc': npmrc, 'ca.pem': invented, 'east.pem': '1', 'west.pem': '2', [odd]: '3' });
  save(f);
  f.write('.npmrc', npmrc + '# two\n');
  save(f);
  f.begin();
  const request = '.ai/.run/' + f.id + '/manifest-metadata.json';
  const run = (...args) => f.script('confirm-paths', ['--run-id', f.id, ...args]);
  const versions = (...args) => success(run(...args)).versions;
  assert.deepEqual(versions('--path', '.npmrc', '--history'), { '.npmrc': 2 });
  assert.deepEqual(versions('--path', 'ca.pem'), { '.npmrc': 2, 'ca.pem': 1 });
  assert.deepEqual(versions('--path', '.npmrc'), { '.npmrc': 1, 'ca.pem': 1 });
  assert.deepEqual(versions('--path', 'ca.pem', '--withdraw'), { '.npmrc': 1 });
  assert.deepEqual(versions('--path', odd), { '.npmrc': 1, [odd]: 1 });
  assert.match(run('--path', 'ca.pem', '--withdraw').json.error, /no confirmation/);
  const plan = success(f.prepare());
  success(f.commit(plan.planSha256));
  success(f.script('lock', ['release', '--run-id', f.id]));
  const again = f.forRun('run-gone');
  again.begin();
  const late = (...args) => again.script('confirm-paths', ['--run-id', 'run-gone', '--path', '.npmrc', ...args]);
  fs.mkdirSync(f.at('.ai/.run/run-gone/confirm.busy'));
  assert.match(late('--withdraw').json.error, /another confirm-paths call/);
  fs.rmdirSync(f.at('.ai/.run/run-gone/confirm.busy'));
  assert.deepEqual(success(late('--withdraw')).versions, { [odd]: 1 });
  for (const more of [[], ['--history']]) assert.match(late(...more).json.error, /later run/); // nothing comes back
  assert.equal(f.exists('.ai/.run/run-gone/confirm.busy'), false);
  const gone = success(again.prepare());
  success(again.commit(gone.planSha256));
  success(again.script('lock', ['release', '--run-id', 'run-gone']));
  assert.deepEqual(Object.keys(JSON.parse(f.get(index)).confirmedPaths), [odd]);
  for (const bad of ['null', '[]', '{"confirmedPaths":[]}']) {
    f.write(request, bad);
    const r = run('--path', 'ca.pem');
    assert.equal(r.code, 2, r.stderr);
    assert.match(r.json.error, /invalid run request/);
  }
});

test('should refuse a confirmation that would not say what it means (4.3/confirm-refused)', t => {
  const f = fixture(t, { '.npmrc': npmrc, 'a.txt': 'x', 'config/.env.local': invented, '.env.d/x': invented });
  f.git('add', '-Af');
  f.git('commit', '-qm', 'x');
  f.write('new.pem', invented);
  f.begin();
  const run = (paths, ...more) => f.script('confirm-paths', ['--run-id', f.id, ...(paths ? ['--path', paths] : []), ...more]);
  for (const [paths, text, code] of [[null, /usage/, 1], ['config/.env.local', /environment file/, 3], ['.env.d/x', /environment file/, 3], ['a.txt', /not a protected path/, 3],
    ['new.pem', /uncommitted changes/, 3], ['none.pem', /not tracked/, 3]]) {
    const r = run(paths);
    assert.equal(r.code, code, r.stdout);
    assert.match(r.json.error, text);
  }
  f.write('.npmrc', npmrc + 'x');
  assert.match(run('.npmrc', '--history').json.error, /uncommitted changes/);
  assert.equal(f.exists('.ai/.run/' + f.id + '/manifest-metadata.json'), false);
  f.git('checkout', '-q', '--', '.npmrc');
  f.git('update-index', '--skip-worktree', '.npmrc');
  assert.match(run('.npmrc').json.error, /skip-worktree/);
  f.git('update-index', '--no-skip-worktree', '.npmrc');
  assert.equal(f.exists('.ai/.run/' + f.id + '/manifest-metadata.json'), false);
  f.git('clone', '-q', '--depth=1', pathToFileURL(f.root).href, '../shallow');
  f.write('../shallow/.ai/.run/run-s/x', '');
  assert.match(f.script('confirm-paths', ['--run-id', 'run-s', '--path', '.npmrc', '--history'], { cwd: f.at('../shallow') }).json.error, /shallow/);
  // The one version that a shallow clone has says nothing about the others.
  f.write('../shallow/' + index, manifest({}, { confirmedPaths: { '.npmrc': [f.git('rev-parse', 'HEAD:.npmrc')] } }));
  assert.deepEqual(history(f, { cwd: f.at('../shallow') }).secrets.confirmed, { tracked: ['.npmrc'], history: [] });
});

test('should call a manifest invalid when its confirmed paths are malformed (4.3/confirmed-shape)', t => {
  const f = fixture(t, { '.npmrc': npmrc });
  save(f);
  const id = f.git('rev-parse', 'HEAD:.npmrc');
  for (const [value, status] of [[{ '.npmrc': [id] }, 'current'], [{ '.npmrc': [] }, 'invalid'], [{ '.npmrc': ['abc'] }, 'invalid'], [{ '.npmrc': id }, 'invalid'],
    [{ '../x': [id] }, 'invalid'], [{ '.env.local': [id] }, 'invalid'], [[], 'invalid']]) {
    f.write(index, manifest({}, { confirmedPaths: value }));
    const j = history(f);
    assert.equal(j.ai.manifest.status, status, JSON.stringify(value));
    assert.deepEqual(j.secrets.trackedSecretPaths, status === 'current' ? [] : ['.npmrc']);
  }
});
