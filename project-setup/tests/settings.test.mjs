import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { classifyAllow, inspectAllows } from '../scripts/classify-allows.mjs';
import { globsMayOverlap } from '../scripts/globs.mjs';
import { globToRegExp } from '../scripts/lib.mjs';
import {
  asset, fixture, started, success, refused, read, keys, full, manifest,
  tree, merge, request, runFile, staged, forbidReads, linkDir,
  policyPath as policy, settingsPath as settings, manifestPath as index, runtime,
} from './helpers/fixture.mjs';

const allow = 'permissions.allow';
const deny = 'permissions.deny';
const a = 'Bash(npm test)';
const b = 'Bash(*)';
const c = 'Read(docs/**)';
const user = 'Read(local)';
const shared = list => ({ permissions: { allow: list, deny: ['Read(user)'] }, hooks: {} });
const managed = { [allow]: [a, c, b], [deny]: ['Read(user)'] };
const record = { ...keys(managed), extension: true };
const draft = 'drafts/' + settings;
const inventory = f => success(f.script('detect')).claude.allows;
const base = (t, list = [user, a, c]) => started(t, { [settings]: shared(list), [index]: manifest({ [settings]: record }) });

// Slots stand for raw tokens. Equal slots must keep the same mask across both sides, regardless of numbering order.
const tokens = {
  A: '"orchid_marker"', B: '"iris_marker"', C: '"quoted_marker\\"}{]"',
  D: '9007199254740992', E: '9007199254740993', F: '"\\u006a_marker"', G: '"\\u006A_marker"',
  H: 'true', I: 'false', J: 'null', K: '"true"', L: '"public copy"',
};
const expand = line => line.replace(/@([A-Z])/g, (_, id) => tokens[id]) + '\n';
const hidden = /orchid_marker|iris_marker|quoted_marker|900719925474099[23]|(?:006[aA]|j)_marker|injected/;

for (const [kind, before, after, approve = before !== null] of [
  ['added key', '{"env":{"KEEP":@A}}', '{"env":{"KEEP":@A, "ADD":@B}}'],
  ['removed key', '{"env":{"DROP":@B,"KEEP":@A}}', '{"env":{"KEEP":@A}}'],
  ['changed key', '{"env":{"K":@A}}', '{"env":{"K":@B}}'],
  ['unchanged key', '{"env":{"K":@A},"visible":1}', '{"env":{"K":@A},"visible":2}'],
  ['nested values and quoted braces', '{"env":{}}', '{"env" : {"X":[@C,{"Y":[@H, @I,@J,@K,@C]}]}}'],
  ['scalar env', '{"env":@A}', '{"env":@J}'],
  ['duplicate env', '{}', '{"env":{"K":@A,"K":@B}, "env":{"X":@A}}'],
  ['escaped env name', '{}', '{"\\u0065nv":{"K":@A}}'],
  ['equal parsed numbers', '{"env":{"N":@D}}', '{"env":{"N":@E}}', false],
  ['equal parsed escapes', '{"env":{"S":@F}}', '{"env":{"S":@G}}', false],
  ['byte order mark', '\uFEFF{"env":{"X":@A}}', '\uFEFF{"env":{"X":@B}}'],
  ['new file', null, '{"env":{"K":@A}}'],
  ['same value outside env', null, '{"env":{"K":@L}, "other":{"env":"public copy"},"z":1,"z":2}'],
]) {
  test('should mask only raw env values when reviewing settings with ' + kind + ' (A5.3)', t => {
    const f = started(t, before === null ? {} : { [settings]: expand(before) });
    f.draft(settings, expand(after));
    const preview = f.diff();
    const prepared = approve ? f.prepareApproved([settings]) : f.prepare();
    const hash = success(prepared).planSha256;
    const bound = f.diff();
    for (const r of [preview, prepared, bound]) assert.doesNotMatch(r.stdout + r.stderr, hidden);
    assert.doesNotMatch(read(runFile(f, 'plan.json')), hidden);
    assert.equal(success(bound).planSha256, hash);
    for (const review of [success(preview), bound.json]) {
      const [{ diff, note }] = review.files;
      assert.match(note, /env/i);
      const lines = diff.split('\n').slice(2).filter(line => /^[+-]/.test(line));
      const expected = [...(before === null ? [] : ['-' + before]), '+' + after.replace(/^\uFEFF/, '')];
      const ids = expected.join('').match(/@[A-Z]/g), masks = new Map();
      const restored = lines.map(line => line.replace(/"<masked (\d+)>"/g, (_, n) => {
        const id = ids.shift();
        if (!masks.has(n)) masks.set(n, id);
        return masks.get(n);
      }));
      assert.deepEqual(restored, expected);
      assert.equal(new Set(masks.values()).size, masks.size);
    }
    success(f.commit(hash));
    assert.equal(f.get(settings), expand(after).replace(/^\uFEFF/, ''));
  });
}

const invalidSettings = ['{"env":injected}', '{"env":{"X":"orchid_marker", bad}}'];
for (const side of ['installed', 'draft', 'both']) {
  test('should refuse invalid JSON without quoting settings when malformed on ' + side + ' (A5.3)', t => {
    const messages = new Set();
    for (const bad of invalidSettings) {
      const f = started(t, { [settings]: side === 'draft' ? '{}' : bad });
      f.draft(settings, side === 'installed' ? '{}' : bad);
      const preview = f.diff();
      const prepared = side === 'both' ? f.prepare() : f.prepareApproved([settings]);
      success(prepared);
      const bound = f.diff();
      for (const r of [preview, prepared, bound]) assert.doesNotMatch(r.stdout + r.stderr, hidden);
      assert.doesNotMatch(read(runFile(f, 'plan.json')), hidden);
      for (const r of [preview, bound]) messages.add(refused(r, 3, 'APPLY_DIFF_TEXT').error);
    }
    assert.ok(messages.size === 1 && [...messages][0]);
  });
}

for (const [side, code] of [['installed', 'DENY_SETTINGS'], ['draft', 'MIGRATION_OUTPUT_MISMATCH']]) {
  test('should preserve migration precedence when settings JSON is invalid on ' + side + ' (A5.3)', t => {
    const f = started(t, runtime);
    success(merge(f));
    if (side === 'installed') f.write(settings, invalidSettings[0]);
    else f.draft(settings, invalidSettings[0]);
    const r = f.diff();
    refused(r, 3, code);
    assert.doesNotMatch(r.stdout + r.stderr, hidden);
  });
}

test('should keep parser details out of merge errors when settings JSON is invalid (A5.3)', t => {
  const messages = invalidSettings.map(bad => {
    const r = merge(started(t, { [settings]: bad }));
    assert.doesNotMatch(r.stdout + r.stderr, hidden);
    return refused(r, 3).error;
  });
  assert.ok(messages[0]);
  assert.equal(messages[0], messages[1]);
});

const rules = [
  ["A01", "*", "broad"],
  ["A02", "Bash", "broad"],
  ["A03", "PowerShell", "broad"],
  ["A04", "Bash(*)", "broad"],
  ["A05", "PowerShell(*)", "broad"],
  ["A06", "Bash( ** )", "broad"],
  ["A07", "Bash(:*)", "broad"],
  ["A08", "Bash(* git)", "broad"],
  ["A09", "Bash(npm run *)", "repo-code"],
  ["A10", "Bash(npm test*)", "repo-code"],
  ["A11", "Bash(npm start*)", "repo-code"],
  ["A12", "Bash(npm:*)", "repo-code"],
  ["A13", "Bash(npm*)", "repo-code"],
  ["A14", "Bash(npm install)", "repo-code"],
  ["A15", "Bash(npm i)", "repo-code"],
  ["A16", "Bash(npm t)", "repo-code"],
  ["A17", "Bash(npm x)", "repo-code"],
  ["A18", "Bash(npm run-script check)", "repo-code"],
  ["A19", "Bash(npm restart)", "repo-code"],
  ["A20", "Bash(npm stop)", "repo-code"],
  ["A21", "Bash(npm rebuild)", "repo-code"],
  ["A22", "Bash(npm pack)", "repo-code"],
  ["A23", "Bash(npm publish)", "repo-code"],
  ["A24", "Bash(npm --prefix . run test)", "repo-code"],
  ["A25", "Bash(yarn *)", "repo-code"],
  ["A26", "Bash(pnpm *)", "repo-code"],
  ["A27", "Bash(npx eslint *)", "repo-code"],
  ["A28", "Bash(node .ai/tools/*)", "repo-code"],
  ["A29", "Bash(node .ai/tools/git-safe.mjs *)", "repo-code"],
  ["A30", "Bash(node:*)", "repo-code"],
  ["A31", "Bash(node --test)", "repo-code"],
  ["A32", "Bash(node -e \"require('./task')\")", "repo-code"],
  ["A33", "Bash(\"./scripts/check.sh\" *)", "repo-code"],
  ["A34", "PowerShell(.\\scripts\\check.ps1 *)", "repo-code"],
  ["A35", "Bash(../scripts/check *)", "repo-code"],
  ["A36", "Bash(scripts/check.sh)", "repo-code"],
  ["A37", "Bash(node_modules/.bin/jest *)", "repo-code"],
  ["A38", "PowerShell(scripts\\check.cmd)", "repo-code"],
  ["A39", "Bash(make *)", "repo-code"],
  ["A40", "Bash(make)", "repo-code"],
  ["A41", "Bash(bash scripts/check.sh)", "repo-code"],
  ["A42", "Bash(sh scripts/check.sh)", "repo-code"],
  ["A43", "Bash(bash -c *)", "repo-code"],
  ["A44", "Bash(pwsh -File *)", "repo-code"],
  ["A45", "Bash(pwsh x.ps1)", "repo-code"],
  ["A46", "PowerShell(powershell x.ps1)", "repo-code"],
  ["A47", "PowerShell(pwsh -Command *)", "repo-code"],
  ["A48", "Bash(NPM.CMD run test)", "repo-code"],
  ["A49", "Bash(\"/usr/bin/node\" \"scripts/check.mjs\")", "repo-code"],
  ["A50", "Bash(git status)", "other"],
  ["A51", "Bash(git status:*)", "other"],
  ["A52", "Bash(gh pr view *)", "other"],
  ["A53", "Bash(node --version)", "other"],
  ["A54", "Bash(npm --version)", "other"],
  ["A55", "Bash(pwsh -Version)", "other"],
  ["A56", "Read(**)", "other"],
  ["A57", "Write", "other"],
  ["A58", "Bash()", "other"],
  ["A59", "bash(*)", "other"],
  ["A60", "Bash(\"unterminated)", "other"],
  ["A61", "Bash(\"./scripts/it's-ok.sh\" *)", "repo-code"],
  ["A62", "Bash('scripts/\"quoted\".cmd' *)", "repo-code"],
  ["A63", "PowerShell(C:\\tools\\check.cmd)", "other"],
  ["A64", "Bash(pwsh --help)", "other"],
  ["A65", "Bash(*:*)", "broad"],
  ["A66", "Bash(node)", "other"],
  ["A67", "Bash(npm)", "other"],
  ["A68", "Bash(bash)", "other"],
  ["A69", "Bash(eslint *)", "other"],
  ["A70", "Bash(git commit *)", "other"],
  ["A71", "Bash(ts-node *)", "other"],
  ["A72", "Bash(~/bin/check)", "repo-code"],
  ["A73", "Bash($TOOLS/check)", "repo-code"],
  ["A74", "PowerShell(c:\\tools\\check.cmd)", "other"],
];

for (const [id, rule, classification] of rules) {
  test(`should classify ${id} as ${classification} when either owner supplies it (R53/C7/classifier)`, () => {
    for (const ownership of ['managed', 'user']) {
      const actual = classifyAllow(rule, ownership);
      const level = classification === 'other' ? 'none' : classification === 'broad' && ownership === 'managed' ? 'fail' : 'warn';
      const detail = actual.detail;
      if (level === 'none') assert.equal(detail, null);
      else {
        assert.ok(detail.includes(JSON.stringify(rule)));
        assert.doesNotMatch(detail, /[\r\n]/);
      }
      assert.deepEqual(actual, { rule, ownership, classification, level, detail });
    }
  });
}

test('should reject invalid inputs before classification when several fields are malformed (R53/C7/classifier)', () => {
  for (const args of [[null, 'user'], ['*', 'unknown']]) assert.throws(() => classifyAllow(...args), { code: 'ALLOW_INPUT' });
  const valid = { settings: {}, managed: {}, omissions: {} };
  for (const [patch, code] of [[{ extra: true }, 'ALLOW_INPUT'], [{ settings: { permissions: [] }, managed: null }, 'ALLOW_SETTINGS'],
    [{ settings: shared([1]) }, 'ALLOW_SETTINGS'], [{ managed: null }, 'OWNERSHIP_SHAPE'], [{ omissions: null }, 'OMISSIONS_SHAPE']])
    assert.throws(() => inspectAllows({ ...valid, ...patch }), { code });
});

test('should match exact installed ownership when rules differ by case or whitespace (R53/C7/ownership)', t => {
  const list = [a, a.toUpperCase(), a + ' ', b];
  const m = keys({ [allow]: [a.toUpperCase(), b] }, { [allow]: [b, a] });
  const f = fixture(t, { [settings]: shared(list), [index]: manifest({ [settings]: m }) });
  const report = inventory(f);
  assert.deepEqual(report.rules.map(r => r.ownership), ['user', 'managed', 'user', 'managed']);
  assert.deepEqual(report.omitted, [b, a]);
  assert.equal(report.rules.at(-1).level, 'fail');
  for (const value of [full('file'), keys({ [deny]: [b] })]) {
    f.write(index, manifest({ [settings]: value }));
    assert.deepEqual(inventory(f).rules.map(r => r.ownership), list.map(() => 'user'));
  }
});

test('should list absent and repeated identities when inspecting installed allows (R85/C7/inventory R53/C7/discovery)', t => {
  const meta = { [allow]: [a, c, b, a] };
  const f = started(t, { [settings]: shared([a, c, '*']), [index]: manifest({ [settings]: keys(meta) }),
    '.claude/settings.local.json': shared(['personal-only']) });
  const found = success(f.script('detect'));
  const report = found.claude.allows;
  const expected = [[a, true, 'repo-code', 'warn'], [c, true, 'other', 'none'], [b, false, 'broad', 'fail'], [a, true, 'repo-code', 'warn']]
    .map(([rule, present, classification, level]) => ({ rule, present, classification, level }));
  assert.deepEqual(report.managed, expected);
  assert.deepEqual(report.results.map(r => [r.check, r.level]), [['allow-repo-code', 'warn'], ['allow-broad', 'warn'], ['allow-local', 'info']]);
  assert.deepEqual(found.warnings.filter(w => /allow/.test(w)), ['2 shared allow rule(s) need a look: see claude.allows.results']);
  assert.ok(report.rules.every(r => !('detail' in r)));
  assert.deepEqual(report.rules.map(r => r.rule), [a, c, '*']);
  fs.unlinkSync(f.at(settings));
  assert.deepEqual(inventory(f).managed, expected.map(r => ({ ...r, present: false })));
  assert.deepEqual(inventory(f).rules, []);
});

test('should fail discovery without reading shared settings when the path is unsafe or protected (R53/C7/discovery)', t => {
  const f = started(t, { [settings]: shared([a]) });
  assert.equal(inventory(f).rules[0].ownership, 'user');
  const preload = forbidReads(f, [settings]);
  const check = pattern => {
    const report = success(f.script('detect', [], { preload })).claude.allows;
    assert.equal(report.rules, null);
    assert.deepEqual(report.results.map(r => r.check), ['allow-input', 'allow-local']);
    assert.match(report.results[0].detail, pattern);
  };
  for (const value of ['{', { schema: 1, patterns: [{ glob: settings }] }]) {
    f.write(policy, value);
    check(/protected/);
  }
  f.write(index, '{');
  check(/manifest/);
  fs.unlinkSync(f.at(policy));
  fs.unlinkSync(f.at(index));
  f.write(settings, '{');
  assert.match(inventory(f).results[0].detail, /invalid/);
  fs.renameSync(f.at('.claude'), f.at('../outside'));
  linkDir(f.at('../outside'), f.at('.claude'));
  check(/unsafe/);
  refused(merge(f), 2);
});

for (const flag of ['--allow-file', '--retire-allow-file', '--hooks-only']) for (const form of ['separate', 'equals', 'bare']) {
  test(`should reject ${form} ${flag} before reading or writing (A7.1)`, t => {
    const f = base(t);
    const file = f.write('selection.json', [a]);
    const args = form === 'separate' ? [flag, file] : form === 'equals' ? [flag + '=' + file] : [flag];
    const before = tree(f.root);
    const r = f.script('merge-claude-settings', ['--run-id', f.id, ...args], { preload: forbidReads(f, [file, policy, settings, index]) });
    assert.deepEqual(tree(f.root), before);
    refused(r, 1);
  });
}

test('should ignore old requests when merging in a new run (A7.1)', t => {
  const f = base(t);
  const old = '.ai/.run/old-0001';
  for (const name of ['managed-keys', 'omissions', 'ownership']) f.write(old + '/' + name + '.json', '{');
  request(f, 'managed-keys.json', { [settings]: { [allow]: [a] } });
  const r = success(f.script('merge-claude-settings', ['--run-id', f.id], { preload: forbidReads(f, [old]) }));
  assert.deepEqual(r.report.allows.managed.map(r => r.rule), [a, c, b]);
  assert.deepEqual(staged(f, 'managed-keys.json')[settings][allow], [a]);
  assert.deepEqual(staged(f, draft).permissions.allow, [user, a, c]);
});

const envRule = 'Read(**/.env*)';
for (const exception of ['.env.example', '*.example', '**/*.example', '.env.?xample', '*', '[.]env.example']) {
  test(`should hold back the managed deny when it would cancel ${exception} (R09 R17 P12)`, t => {
    const negation = `Read(!${exception})`;
    const rules = ['Read(.env.*)', negation];
    const f = started(t, { [settings]: { permissions: { deny: rules } } });
    const { needsDecision, report, next } = success(merge(f));
    assert.match(next, /--override-user-exceptions/);
    assert.equal(needsDecision, true);
    assert.deepEqual(report.conflicts.find(x => x.rule === envRule).overridesUserExceptions, [negation]);
    assert.ok(report.heldBack.includes(envRule));
    assert.ok(!report.added.deny.includes(envRule));
    const denied = staged(f, draft).permissions.deny;
    assert.deepEqual(denied.slice(0, 2), rules);
    assert.ok(!denied.includes(envRule));
    const overridden = success(merge(f, '--override-user-exceptions'));
    assert.ok(overridden.report.added.deny.includes(envRule));
    assert.deepEqual(overridden.report.heldBack, []);
    assert.equal(overridden.needsDecision, true);
    assert.doesNotMatch(overridden.next, /^\s*$|--override-user-exceptions/);
  });
}

test('should report a carved rule when its negation comes later (R09)', t => {
  const rules = [envRule, 'Read(!demo/.env.example)', 'Read(**/.env*/**)'];
  const f = started(t, { [settings]: { permissions: { deny: rules } } });
  const { report, needsDecision, next } = success(merge(f));
  assert.deepEqual(report.conflicts.find(r => r.rule === envRule).carvedBy, [rules[1]]);
  assert.equal(needsDecision, true);
  assert.doesNotMatch(next, /^\s*$|--override-user-exceptions/);
  assert.deepEqual(staged(f, draft).permissions.deny.slice(0, rules.length), rules);
  assert.deepEqual(report.heldBack, []);
});

test('should append disjoint rules when a user exception has limited reach (R17)', t => {
  for (const name of ['docs/README.md', '/README.md', 'README.md']) {
    const f = started(t, { [settings]: { permissions: { deny: [`Read(!${name})`] } } });
    const r = success(merge(f));
    assert.ok(!r.report.heldBack.includes(envRule));
    if (name === 'README.md') assert.ok(r.report.heldBack.includes('Read(**/secrets/**)'));
    else assert.deepEqual(r.report.heldBack, []);
  }
});

test('should never report disjoint globs when a concrete witness matches both (R17)', () => {
  const parts = ['a', 'docs', 'config', 'secrets', 'public', 'x', 'y', '.env', '.env.example', '.env.local', 'README.md',
    'k.pem', 'k.pem.txt', 'id_rsa', 'id_rsa.pub', 'a.json', '.npmrc', 'credentials', '.ai', '.run', 'r1', 'vault', 'y.z', 'env.md'];
  const paths = [...parts, '.ai/.run/r1/vault/a'];
  for (const x of parts) for (const y of parts) for (const z of ['', '/.env.example', '/k.pem', '/a.json', '/y.z']) paths.push(x + '/' + y + z);
  for (const { glob } of JSON.parse(asset('data/secret-paths.json')).patterns) {
    const matches = paths.filter(p => globToRegExp(glob).test(p));
    for (const exc of ['*.example', '*.md', 'docs/**', 'README.md', '*.json', 'config/*', '?env*', 'secrets', 'x/*/y.*', '*.pem.txt', '.env*', 'id_*', '**/public/*']) {
      if (matches.some(p => globToRegExp(exc).test(p))) assert.ok(globsMayOverlap(glob, exc), glob + ' ' + exc);
    }
  }
});

test('should warn when a legacy hook is user-owned (R30)', t => {
  const f = fixture(t, { [policy]: asset('data/secret-paths.json'), '.ai/agents/reviewer.md': '# r\n',
    '.ai/tools/git-safe.mjs': '//\n', '.gitignore': '.claude/settings.local.json\nCLAUDE.local.md\n',
    [settings]: { permissions: { deny: [envRule] }, hooks: { PostToolUse: [{ matcher: 'Write', command: 'x' }] } } });
  const v = success(f.script('validate'));
  assert.ok(v.results.some(r => r.level === 'warn' && /legacy shape/.test(r.detail)));
  f.write(settings, { permissions: { deny: envRule } });
  assert.ok(refused(f.script('validate'), 1).results.some(r => r.level === 'fail' && /permissions\.deny/.test(r.detail)));
});

test('should leave an omitted identity user-owned when the user re-adds it (R85/C7/transaction R86/C7/reconciliation)', t => {
  const f = base(t);
  f.write(index, manifest({ [settings]: keys({ [allow]: [c, b] }, { [allow]: [a] }) }));
  const report = success(merge(f)).report;
  assert.deepEqual(report.allows.omitted, [a]);
  assert.equal(report.allows.rules.find(r => r.rule === a).ownership, 'user');
  assert.deepEqual(staged(f, draft).permissions.allow, [user, a, c]);
  assert.equal(staged(f, 'managed-keys.json')[settings][allow], undefined);
});

test('should leave existing hook records alone and never install a hook (A9.C1)', t => {
  for (const existing of [undefined, [], { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'local' }] }] }]) {
    const f = started(t, { ...runtime, [settings]: { hooks: existing } });
    const result = success(merge(f));
    assert.deepEqual(staged(f, draft).hooks, existing);
    assert.equal(result.report.hooks, undefined);
    assert.equal(staged(f, 'managed-keys.json')[settings].hooks, undefined);
    success(f.commit(success(f.prepare()).planSha256));
    assert.deepEqual(JSON.parse(f.get(settings)).hooks, existing);
  }
});

test('should stop before protected settings and request reads during merge (A9.C1)', t => {
  const f = base(t);
  for (const target of [settings, ...['ownership.json', 'managed-keys.json'].map(name => '.ai/.run/' + f.id + '/' + name)]) {
    f.write(policy, { schema: 2, patterns: [], projectPatterns: [{ anchor: 'root', glob: target }] });
    if (target !== settings) f.write(target, {});
    const before = tree(f.root);
    const r = f.script('merge-claude-settings', ['--run-id', f.id], { preload: forbidReads(f, [target]) });
    refused(r, 3);
    assert.deepEqual(tree(f.root), before);
  }
});

test('should leave installed settings untouched on read or draft write failure (A9.C1)', t => {
  const f = base(t);
  const original = f.get(settings);
  for (const op of ['readFileSync', 'openSync']) {
    const preload = f.write('../inject.mjs', `import fs from 'node:fs';
      const original = fs.${op};
      fs.${op} = function (file, ...args) {
        if (String(file).startsWith(${JSON.stringify(op === 'readFileSync' ? f.at(settings) : runFile(f, draft) + '.ps-tmp-')}))
          throw Object.assign(Error('fixture'), { code: 'EIO' });
        return original.call(this, file, ...args);
      };`);
    refused(f.script('merge-claude-settings', ['--run-id', f.id], { preload }), 2);
    assert.equal(f.get(settings), original);
    assert.equal(f.exists(runFile(f, draft)), false);
  }
});

test('should not consult an allow omission request during normal merge (A7.A1)', t => {
  const f = base(t);
  const file = request(f, 'omissions.json', { [settings]: { [allow]: ['Read(omitted)'] } });
  const before = read(file);
  success(f.script('merge-claude-settings', ['--run-id', f.id], { preload: forbidReads(f, [file]) }));
  assert.equal(read(file), before);
  assert.deepEqual(staged(f, draft).permissions.allow, [user, a, c]);
});

test('should leave env absent and preserve user values in ordinary settings drafts (A7.A2)', t => {
  for (const initial of [undefined, {}, { env: { CLAUDE_CODE_SUBAGENT_MODEL: 'keep', LOCAL: 'unchanged' } }]) {
    const f = started(t, initial && { [settings]: initial });
    success(merge(f));
    assert.deepEqual(staged(f, draft).env, initial?.env);
  }
});
