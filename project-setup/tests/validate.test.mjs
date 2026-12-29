import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as blocks from '../scripts/blocks.mjs';
import { main } from '../scripts/validate.mjs';
import { inspectSecurityState } from '../scripts/migrate-security-paths.mjs';
import { loadEffectivePolicy } from '../scripts/lib.mjs';
import { parseToml } from '../scripts/toml.mjs';
import { renderSecurityControls } from '../scripts/render-permissions.mjs';
import { envChildren, nodeVersion, asset, fixture, forbidReads, full, json, keys, linkDir, linkFile, manifest, put, sha, skill, success, prior, unsupportedSchema } from './helpers/fixture.mjs';

const policy = '.ai/security-paths.json', settings = '.claude/settings.json', meta = '.ai/manifest.json';
const wrapper = '.codex/agents/reviewer.toml';
const shipped = JSON.parse(asset('data/secret-paths.json'));
const anchored = p => p.patterns.map(e => ({ anchor: e.glob.startsWith('**/') ? 'any' : 'root', ...e }));
const resolved = (...projectPatterns) => ({ schema: 2, patterns: anchored(shipped), projectPatterns });
const managed = (p, omissions) => keys({ schema: p.schema, patterns: anchored(p) }, omissions);
const snippet = p => sha(renderSecurityControls(p).codexSnippet);
const targets = ['security-policy', 'git-safe-core', 'review-diff', 'git-safe']
  .map(x => '.ai/tools/' + x + '.mjs');
const core = targets[1];
const tools = Object.fromEntries(targets.map(p => [p, asset(p.replace('.ai/', 'assets/'))]));
const matcher = 'Bash', command = 'node local.mjs';
const identity = { event: 'PreToolUse', matcher, command };
const hookSettings = { hooks: { PreToolUse: [{ matcher, hooks: [{ type: 'command', command }] }] } };
const rows = (j, check) => j.results.filter(x => x.check === check);
const levels = (j, check) => rows(j, check).map(x => x.level);
const checks = j => j.results.map(x => x.check);
const project = (t, files) => fixture(t, { '.gitignore': '.claude/settings.local.json\nCLAUDE.local.md\n', ...files }, { git: false });

async function validate(f, exit = 0, { files = [] } = {}) {
  const result = await main([], { root: f.root, files });
  assert.equal(result.stderr, '');
  assert.doesNotMatch(result.stdout, /fixture_marker|injected/);
  const j = JSON.parse(result.stdout);
  assert.equal(result.exitCode, exit, json(j.results.filter(x => x.level === 'fail')));
  assert.equal(j.ok, exit === 0);
  for (const level of ['pass', 'warn', 'fail']) assert.equal(j.summary[level], j.results.filter(r => r.level === level).length);
  return j;
}

function failRead(t, file) {
  const original = fs.readFileSync;
  return t.mock.method(fs, 'readFileSync', (p, ...args) => {
    if (p === file) throw Object.assign(new Error('injected'), { code: 'EACCES' });
    return original(p, ...args);
  });
}

test('should fail bad TOML and deny types when a legacy hook also warrants a warning (R10)', async t => {
  const f = project(t, {
    [wrapper]: 'name="reviewer"\ndescription="x"\ndeveloper_instructions="""\nRead .ai/agents/reviewer.md\n',
    [settings]: { permissions: { deny: 'wrong' }, hooks: { PostToolUse: [{ matcher: 'Write', command: 'x' }] } },
  });
  const j = await validate(f, 1, { files: [wrapper] });
  assert.ok(levels(j, 'toml-syntax').includes('fail'));
  const errors = rows(j, 'json-schema').filter(x => x.level === 'fail');
  assert.ok(errors.some(x => x.detail.includes('permissions.deny')));
  assert.ok(rows(j, 'json-schema').some(x => x.level === 'warn' && /legacy shape/.test(x.detail)));
});

test('should accept valid settings when the Codex wrapper references an installed prompt (R10)', async t => {
  const f = project(t, { [policy]: shipped, [wrapper]: asset('assets/wrappers/codex-reviewer.toml'),
    '.ai/agents/reviewer.md': '# reviewer\n', [targets[3]]: '// fixture', [settings]: { permissions: { deny: ['Read(**/.env)'] } } });
  assert.deepEqual(levels(await validate(f, 0, { files: [wrapper] }), 'codex-agent'), ['pass']);
});

// Each row retains its original tomllib classification, including the unsupported subset.
const toml = [
  ['esc_q_multiline', 'invalid', "a = \"\"\"\nx \\q\n\"\"\"\n"],
  ['esc_q_basic', 'invalid', "a = \"x \\q\"\n"],
  ['esc_valid_all', 'valid', "a = \"\\b\\t\\n\\f\\r\\\"\\\\\\u00e9\\U0001F600\"\n"],
  ['esc_u_short', 'invalid', "a = \"\\u12\"\n"],
  ['esc_u_surrogate', 'invalid', "a = \"\\uD800\"\n"],
  ['line_ending_backslash', 'valid', "a = \"\"\"\nfoo \\\n   bar\"\"\"\n"],
  ['line_ending_backslash_trailing_ws', 'valid', "a = \"\"\"\nfoo \\   \n   bar\"\"\"\n"],
  ['backslash_space_not_eol', 'invalid', "a = \"\"\"foo \\ bar\"\"\"\n"],
  ['ml_unterminated', 'invalid', "a = \"\"\"\nabc\n"],
  ['ml_four_quotes', 'valid', "a = \"\"\"x\"\"\"\"\n"],
  ['ml_five_quotes', 'valid', "a = \"\"\"x\"\"\"\"\"\n"],
  ['ml_six_quotes', 'invalid', "a = \"\"\"x\"\"\"\"\"\"\n"],
  ['ml_literal_ok', 'valid', "a = '''\nC:\\path \\q\n'''\n"],
  ['basic_newline', 'invalid', "a = \"x\ny\"\n"],
  ['literal_newline', 'invalid', "a = 'x\ny'\n"],
  ['control_char', 'invalid', "a = \"x\u0001y\"\n"],
  ['tab_ok', 'valid', "a = \"x\ty\"\n"],
  ['ml_control', 'invalid', "a = \"\"\"x\u0007\"\"\"\n"],
  ['int_leading_zero', 'invalid', "a = 01\n"],
  ['int_double_underscore', 'invalid', "a = 1__2\n"],
  ['int_leading_underscore', 'invalid', "a = _1\n"],
  ['int_trailing_underscore', 'invalid', "a = 1_\n"],
  ['int_ok_underscore', 'valid', "a = 1_000\n"],
  ['hex_ok', 'valid', "a = 0xDEAD_beef\n"],
  ['hex_signed', 'invalid', "a = +0x1\n"],
  ['hex_empty', 'invalid', "a = 0x\n"],
  ['oct_bad_digit', 'invalid', "a = 0o8\n"],
  ['bin_ok', 'valid', "a = 0b1010\n"],
  ['float_ok', 'valid', "a = 6.626e-34\n"],
  ['float_trailing_dot', 'invalid', "a = 1.\n"],
  ['float_leading_dot', 'invalid', "a = .5\n"],
  ['float_exp_missing', 'invalid', "a = 1e\n"],
  ['float_inf', 'valid', "a = -inf\n"],
  ['float_nan', 'valid', "a = +nan\n"],
  ['float_underscore_dot', 'invalid', "a = 1_.5\n"],
  ['plus_zero', 'valid', "a = +0\n"],
  ['neg_leading_zero_float', 'invalid', "a = -01.5\n"],
  ['num_then_garbage', 'invalid', "a = 12abc\n"],
  ['arr_trailing_comma', 'valid', "a = [1, 2,]\n"],
  ['arr_missing_comma', 'invalid', "a = [1 2]\n"],
  ['arr_multiline_comments', 'valid', "a = [\n  1, # one\n  2,\n]\n"],
  ['arr_nested_mixed', 'valid', "a = [[1], ['x'], {b = 1}]\n"],
  ['arr_unclosed', 'invalid', "a = [1, 2\n"],
  ['arr_leading_comma', 'invalid', "a = [,1]\n"],
  ['arr_empty', 'valid', "a = []\n"],
  ['arr_double_comma', 'invalid', "a = [1,,2]\n"],
  ['inline_ok', 'valid', "a = {b = 1, c.d = 'x'}\n"],
  ['inline_trailing_comma', 'invalid', "a = {b = 1,}\n"],
  ['inline_newline', 'invalid', "a = {b = 1,\n c = 2}\n"],
  ['inline_extend', 'invalid', "a = {b = 1}\na.c = 2\n"],
  ['inline_extend_header', 'invalid', "a = {b = 1}\n[a.c]\n"],
  ['dup_key', 'invalid', "a = 1\na = 2\n"],
  ['dup_quoted_key', 'invalid', "a = 1\n\"a\" = 2\n"],
  ['dotted_then_header', 'invalid', "[x]\na.b = 1\n[x.a]\n"],
  ['header_then_dotted', 'invalid', "[x.a]\nb=1\n[x]\na.c = 1\n"],
  ['subtable_after_dotted', 'valid', "[f]\napple.color = 'red'\n[f.apple.texture]\nsmooth = true\n"],
  ['table_twice', 'invalid', "[a]\n[a]\n"],
  ['implicit_then_explicit', 'valid', "[a.b]\n[a]\nc = 1\n"],
  ['aot_ok', 'valid', "[[p]]\nn = 1\n[[p]]\nn = 2\n"],
  ['aot_static_conflict', 'invalid', "p = []\n[[p]]\n"],
  ['table_on_value', 'invalid', "a = 1\n[a]\n"],
  ['empty_key', 'invalid', "= 1\n"],
  ['bare_key_space', 'invalid', "a b = 1\n"],
  ['key_no_value', 'invalid', "a =\n"],
  ['header_trailing_garbage', 'invalid', "[a] x\n"],
  ['value_trailing_garbage', 'invalid', "a = \"x\" y\n"],
  ['comment_ok', 'valid', "a = 1 # c\n# only\n"],
  ['bool_case', 'invalid', "a = True\n"],
  ['quoted_empty_key', 'valid', "\"\" = 1\n"],
  ['multiline_key', 'invalid', "\"\"\"a\"\"\" = 1\n"],
  ['crlf_ok', 'valid', "a = 1\r\nb = 2\r\n"],
  ['bare_cr', 'invalid', "a = 1\rb = 2\n"],
  ['dotted_whitespace', 'valid', "a . b = 1\n"],
  ['date_local', 'unsupported', "a = 1979-05-27\n"],
  ['datetime', 'unsupported', "a = 1979-05-27T07:32:00Z\n"],
  ['time', 'unsupported', "a = 07:32:00\n"],
];
for (const [name, expected, text] of toml) {
  test(`should classify TOML as ${expected} when parsing ${name} (R16)`, () => {
    const { errors, unsupported } = parseToml(text);
    assert.equal(unsupported.length ? 'unsupported' : errors.length ? 'invalid' : 'valid', expected);
  });
}
for (const [check, value, reason] of [['toml-syntax', '"""\\q"""', /escape/], ['toml-unsupported', '"ok"\ncreated=2026-10-09', /./]]) {
  test(`should fail validation when a wrapper triggers ${check} (R16)`, async t => {
    const f = project(t, { [wrapper]: 'name="reviewer"\ndescription="x"\ndeveloper_instructions=' + value + '\n' });
    const j = await validate(f, 1, { files: [wrapper] });
    assert.deepEqual(levels(j, check), ['fail']);
    assert.match(rows(j, check)[0].detail, reason);
  });
}

const quoted = 'Read(a"b\nc/**)';
const warnings = ['Read(env/**)', 'Edit(cert/*)', 'Read(env/**)', 'Read(./rel)', 'Edit(src/**)', quoted];
const deny = ['Read(**/secrets/**)', 'Read(/abs/key)', 'Read(//abs2/key)', 'Read(~/ssh/key)', 'Edit(**/x)', 'Edit(/y)',
  'Edit(//z)', 'Edit(~/w)', 'Read(!env/keep)', 'Edit(!cert/keep)', 'Bash(rm -rf env/**)', 'Write(env/**)', 'Read', 'Edit', ...warnings];
const owned = keys({ 'permissions.deny': ['Read(env/**)', 'Read(./rel)'] });
for (const [kind, record] of [
  ['absent', undefined], ['exact', owned], ['merged', { ownership: 'merged' }], ['full', full('{}')],
  ['near', keys({ 'permissions.deny': ['Read(env/** )', 'read(env/**)', ' Read(env/**)', 'Read(Env/**)', 'Read(env/*)', 'Read(./rel/)'] })],
]) {
  test(`should warn in order for relative user denies when ownership is ${kind} (R46/C10/anchors)`, async t => {
    const j = await validate(project(t, { [meta]: manifest({ [settings]: record }), [settings]: { permissions: { deny } } }));
    const expected = record === owned ? ['Edit(cert/*)', 'Edit(src/**)', quoted] : warnings;
    const actual = rows(j, 'deny-anchor');
    assert.equal(actual.length, expected.length);
    actual.forEach((row, i) => {
      assert.equal(row.level, 'warn');
      assert.ok(row.detail.includes(JSON.stringify(expected[i])));
      assert.doesNotMatch(row.detail, /\n/);
    });
  });
}

test('should suppress anchor diagnostics when ownership is invalid or denies are absent (R46/C10/anchors)', async t => {
  for (const config of [undefined, {}, { permissions: { deny: [] } }, { permissions: { deny } }]) {
    const invalid = config?.permissions?.deny === deny;
    const f = project(t, { ...(config && { [settings]: config }), ...(invalid && { [meta]: '{' }) });
    assert.deepEqual(rows(await validate(f, invalid ? 1 : 0), 'deny-anchor'), []);
  }
});

function installed(t, p = shipped, record = managed(shipped), hash = snippet(p)) {
  return project(t, { ...tools, [policy]: p, [meta]: manifest({ [policy]: record }, hash === null ? {} : { codexSnippetSha256: hash }) });
}
const state = j => checks(j).filter(k => /^(policy-(?!schema)|codex-snippet)/.test(k));
for (const [change, edit, missing = false] of [
  ['glob', a => a[0].glob = '**/.envx*', true], ['note', a => a[0].note = 'changed'], ['kind', a => a[1].kind = 'changed'],
  ['deletion', a => a.pop(), true], ['order', a => a.reverse()], ['addition', a => a.push({ glob: '**/extra.secret' })],
]) {
  test('should report only absent identities after changing ' + change + ' (A10.D)', async t => {
    const p = structuredClone(shipped);
    edit(p.patterns);
    const j = await validate(installed(t, p));
    assert.deepEqual(state(j), ['policy-managed']);
    assert.deepEqual(levels(j, 'policy-managed'), [missing ? 'warn' : 'pass']);
  });
}

test('should match recorded entries when only formatting or scan depth changes (R49/C10/policy)', async t => {
  const p = { ...shipped, codexGlobScanMaxDepth: 9 };
  for (const text of [JSON.stringify(p), json(p).replaceAll('\n', '\r\n')]) {
    const f = installed(t, p);
    f.write(policy, text);
    const j = await validate(f, 0);
    assert.deepEqual(state(j), ['policy-managed']);
    assert.deepEqual(levels(j, 'policy-managed'), ['pass']);
  }
});

for (const depth of [0, 101]) {
  test('should keep reporting policy rows at invalid scan depth ' + depth + ' (A10.D)', t => {
    const text = json({ ...shipped, codexGlobScanMaxDepth: depth });
    const m = manifest({ [policy]: full(text) }, depth ? {} : { codexSnippetSha256: snippet(shipped) });
    const f = fixture(t, { ...tools, [policy]: text, [meta]: m });
    const detect = f.script('detect'), validate = f.script('validate');
    const direct = inspectSecurityState({ policy: text, manifest: m, settings: {}, shipped: json(shipped) });
    assert.doesNotMatch(detect.stderr + validate.stderr, /internal error/i);
    assert.equal(validate.code, 1);
    for (const result of [direct, success(detect).ai.securityPolicy, validate.json.results]) {
      const failures = result.filter(r => r.level === 'fail');
      assert.equal(failures.length, 1);
      assert.match(failures[0].detail, /RENDER_DEPTH: codexGlobScanMaxDepth must be an integer from 1 through 100/);
      assert.ok(result.some(r => r.check === 'policy-managed' && r.level === 'pass'));
    }
  });
}

for (const [kind, permissions] of [['invalid allow', { allow: 'Read' }], ['invalid deny', { deny: 'Read' }],
  ['invalid ask', { ask: [1] }], ['empty deny', { deny: [] }], ['absent']]) {
  test('should distinguish missing denies from unknown settings with ' + kind + ' (A10.D)', t => {
    const invalid = kind.startsWith('invalid');
    const rule = 'Read(alpha)';
    const m = manifest({ [settings]: keys({ 'permissions.deny': [rule] }), ...(invalid && { [policy]: full(json(shipped)) }) });
    const value = permissions ? { permissions } : {};
    const f = fixture(t, { [meta]: m, ...(permissions && { [settings]: value }), ...(invalid && { [policy]: shipped, ...tools }) });
    const direct = inspectSecurityState({ policy: invalid ? json(shipped) : null, manifest: m, settings: value, shipped: json(shipped) });
    const detect = success(f.script('detect')), validation = f.script('validate');
    assert.equal(validation.code, invalid ? 1 : 0, validation.stdout);
    const warnings = result => result.filter(r => r.check === 'policy-managed' && r.level === 'warn');
    const expected = warnings(direct);
    assert.equal(expected.length, invalid ? 0 : 1);
    if (!invalid) assert.ok(expected[0].detail.includes(rule));
    assert.deepEqual(warnings(detect.ai.securityPolicy), expected);
    assert.deepEqual(warnings(validation.json.results), expected);
  });
}

for (const status of ['valid', 'invalid', 'protected', 'absent', 'unreadable']) {
  for (const kind of ['known', 'unknown', 'deleted']) {
    test('should agree on ' + kind + ' policy entries with ' + status + ' settings (A10.D)', t => {
      const [omit, lost, covered, add, ...kept] = anchored(shipped).slice().reverse();
      const project = [covered, { anchor: 'root', glob: 'local/**' }];
      if (status === 'protected') project.push({ anchor: 'root', glob: settings });
      const p = { schema: 2, patterns: [...kept, { anchor: 'root', glob: 'owner/**' }], projectPatterns: project, local: 1 };
      const unknown = kind === 'unknown', deleted = kind === 'deleted';
      const record = unknown ? full('other') : keys({ schema: 2, patterns: deleted ? [lost, ...kept] : kept },
        { patterns: deleted ? [omit] : [omit, lost] });
      const rules = ['Read(alpha)', 'Read(beta)'];
      const m = manifest({ [policy]: record, [settings]: keys({ 'permissions.deny': rules }) }, { codexSnippetSha256: sha('old') });
      const f = fixture(t, { ...tools, [policy]: p, [meta]: m });
      if (status !== 'absent') f.write(settings, status === 'invalid' ? '{' : { permissions: { deny: deleted ? [] : rules } });
      const preload = forbidReads(f, status === 'protected' ? [settings] : []);
      if (status === 'unreadable') fs.appendFileSync(preload, `
const read = fs.readFileSync;
        fs.readFileSync = (p, ...args) => {
          if (p === ${JSON.stringify(f.at(settings))}) throw Object.assign(Error(), { code: 'EIO' });
          return read(p, ...args);
        };`);
      const validation = f.script('validate', [], { preload });
      const discovery = success(f.script('detect', [], { preload }));
      const failed = { invalid: 'json-syntax', protected: 'validation-protected', unreadable: 'validation-io' }[status];
      assert.equal(validation.code, failed ? 1 : 0, validation.stderr || validation.stdout);
      if (failed) {
        assert.deepEqual(levels(validation.json, failed), ['fail']);
        assert.ok(discovery.claude.allows.results.some(r => r.check === 'allow-input'));
      }
      const inspect = result => result.filter(r => /^(policy-(?!schema)|codex-snippet)/.test(r.check));
      const actual = inspect(validation.json.results);
      assert.deepEqual(inspect(discovery.ai.securityPolicy), actual);
      const level = (name, expected) => assert.deepEqual(levels({ results: actual }, name), expected);
      level('policy-baseline', unknown ? ['info'] : []);
      level('policy-version', ['info']);
      level('codex-snippet', ['info']);
      assert.ok(actual.every(r => ['policy-managed', 'policy-version', 'policy-baseline', 'codex-snippet'].includes(r.check)));
      const version = rows(validation.json, 'policy-version')[0].detail;
      for (const e of [lost, omit, covered, add])
        assert.equal(version.includes(e.glob), e === add || (unknown && e !== covered), version);
      const absent = !failed && (deleted || status === 'absent');
      const managed = rows(validation.json, 'policy-managed');
      if (deleted || absent) level('policy-managed', ['warn']);
      else if (!unknown || managed.length) level('policy-managed', ['pass']);
      const details = json(managed);
      assert.equal(details.includes(lost.glob), deleted);
      for (const rule of rules) assert.equal(details.includes(rule), absent);
      assert.doesNotMatch(details, /(owner|local)\/\*\*/i);
    });
  }
}

test('should use the installed bytes for any matching full record (A10.D)', async t => {
  const text = JSON.stringify({ ...shipped, local: true });
  const f = installed(t, shipped, full(text));
  f.write(policy, text);
  assert.ok(Object.values(loadEffectivePolicy(f.root)).includes(text));
  assert.deepEqual(state(await validate(f)), ['policy-managed']);
  for (const m of [undefined, manifest(), manifest({ [policy]: full('foreign') })]) {
    const j = await validate(project(t, { [policy]: shipped, ...(m && { [meta]: m }) }));
    assert.deepEqual(levels(j, 'policy-baseline'), ['info']);
    assert.deepEqual(levels(j, 'policy-version'), []);
  }
});
test('should recognize the shipped policy when its full hash is recorded (R81/C10/baseline)', async t => {
  const f = installed(t, shipped, full(asset('data/secret-paths.json')));
  assert.deepEqual(state(await validate(f, 0)), ['policy-managed']);
});

for (const count of [0, 1, 2]) {
  test('should respect omission set ' + count + ' for missing entries (A10.D)', async t => {
    const p = JSON.parse(prior);
    const missing = anchored(shipped).filter(e => !p.patterns.some(x => x.glob === e.glob));
    const patterns = [[], missing.slice(1), missing][count];
    const j = await validate(installed(t, p, managed(p, { patterns })));
    assert.deepEqual(levels(j, 'policy-managed'), ['pass']);
    assert.deepEqual(levels(j, 'policy-version'), count === 2 ? [] : ['info']);
  });
}

for (const change of ['project pattern', 'depth']) {
  test(`should flag stale snippet evidence until re-rendered when changing ${change} (R82/C10/snippet)`, async t => {
    const a = resolved({ anchor: 'root', glob: 'docs/a/**' });
    const b = structuredClone(a);
    if (change === 'depth') b.codexGlobScanMaxDepth = 11;
    else b.projectPatterns[0].glob = 'docs/b/**';
    assert.notEqual(snippet(a), snippet(b));
    for (const hash of [null, snippet(a), snippet(b)]) {
      const j = await validate(installed(t, b, managed(b), hash), 0);
      const notes = rows(j, 'codex-snippet');
      if (hash === null || hash === snippet(b)) assert.deepEqual(notes, []);
      else {
        assert.deepEqual(notes.map(x => x.level), ['info']);
        assert.match(notes[0].detail, /stale/);
      }
    }
  });
}

const protect = (...paths) => ({ ...shipped, patterns: [...shipped.patterns, ...paths.map(glob => ({ glob }))] });
const allowRows = j => j.results.filter(x => x.check.startsWith('allow-'));
const repoRule = 'Bash(npm test)';
for (const [kind, record, allow, expected] of [
  ['mixed', keys({ 'permissions.allow': [repoRule, 'Bash'] }),
    ['Bash(git status)', 'Read(docs/**)', 'WebFetch(domain:example.com)', repoRule, repoRule, 'Bash', 'PowerShell(npm run lint)', '*'],
    ['managed repo-code', 'managed repo-code', 'managed broad', 'user repo-code', 'user broad']],
  ['omitted', keys({}, { 'permissions.allow': [repoRule] }), [repoRule], ['user repo-code']],
  ['both', keys({ 'permissions.allow': ['Bash'] }, { 'permissions.allow': ['Bash'] }), ['Bash'], ['managed broad']],
  ['merged', { ownership: 'merged' }, ['Bash'], ['user broad']],
  ['full', full('{}'), ['PowerShell'], ['user broad']],
  ['removed', keys({ 'permissions.allow': ['Bash', repoRule] }), ['Bash(git status)'], []],
  ['missing', keys({ 'permissions.allow': ['Bash'] }), null, []],
]) {
  test(`should classify only active shared allows in order when ownership is ${kind} (R53/C10/reporting)`, async t => {
    const f = project(t, { [meta]: manifest({ [settings]: record }), ...(allow && { [settings]: { permissions: { allow } } }) });
    const j = await validate(f, Number(expected.includes('managed broad')));
    const a = allowRows(j);
    assert.deepEqual(a.map(x => [x.check, x.level]), [...expected.map(x =>
      ['allow-' + x.split(' ')[1], x === 'managed broad' ? 'fail' : 'warn']), ['allow-local', 'info']]);
    expected.forEach((x, i) => assert.ok(a[i].detail.includes('Shared ' + x.split(' ')[0] + ' allow')));
    const rules = (allow || []).filter(x => [repoRule, 'Bash', 'PowerShell', 'PowerShell(npm run lint)', '*'].includes(x));
    rules.forEach((rule, i) => assert.ok(a[i].detail.includes(JSON.stringify(rule))));
  });
}

for (const [why, files, reason, check] of [
  ['invalid manifest', { [meta]: '{', [settings]: '{' }, /invalid .*manifest/, 'json-syntax'],
  ['invalid JSON', { [settings]: '{' }, /invalid .*settings/, 'json-syntax'],
  ['malformed allow', { [settings]: { permissions: { allow: 'Bash' } } }, /ALLOW_SETTINGS/, 'json-schema'],
  ['protected', { [settings]: '{', [policy]: protect(settings) }, /protected/, 'validation-protected'],
  ['unreadable', { [settings]: '{}' }, /cannot read/, 'validation-io'],
  ['unsafe', { [policy]: protect(settings) }, /unsafe/, 'validation-path'],
  ['invalid policy', { [policy]: '{', [settings]: '{}' }, /protected/, 'validation-protected'],
  ['missing with invalid policy', { [policy]: '{' }, /protected/, 'policy-schema'],
]) {
  test(`should fail allow classification when inputs are ${why} (R53/C10/reporting)`, async t => {
    const f = project(t, files);
    if (why === 'unsafe') {
      put(path.join(f.home, 'settings.json'), '{}');
      linkDir(f.home, f.at('.claude'));
    }
    if (why === 'unreadable') failRead(t, f.at(settings));
    const j = await validate(f, 1);
    assert.ok(levels(j, check).includes('fail'));
    assert.deepEqual(allowRows(j).map(x => [x.check, x.level]), [['allow-input', 'fail'], ['allow-local', 'info']]);
    assert.match(allowRows(j)[0].detail, reason);
    if (!(settings in files)) assert.deepEqual(rows(j, 'validation-protected'), []);
  });
}

test('should keep parser details out of validation errors when settings JSON is invalid (A5.3)', async t => {
  const messages = new Set();
  for (const bad of ['{"env":injected}', '{"env":{"X":"fixture_marker", bad}}']) {
    const j = await validate(project(t, { [settings]: bad }), 1);
    const [failure] = rows(j, 'json-syntax');
    assert.equal(failure.level, 'fail');
    assert.ok(failure.detail);
    messages.add(failure.detail);
  }
  assert.equal(messages.size, 1);
});

test('should keep policy, anchor and allow rows ordered when multiple checks apply (R46/C10/anchors)', async t => {
  const j = await validate(project(t, { [policy]: shipped, [settings]: { permissions: { deny: ['Edit(src/**)'], allow: ['Bash'] } } }));
  assert.deepEqual(rows(j, 'codex-snippet'), []);
  const order = ['deny-anchor', 'allow-broad', 'allow-local'];
  assert.deepEqual(checks(j).filter(x => order.includes(x)), order);
});

test('should ignore personal settings and user profiles when checking snippet and allows (R82/C10/snippet R53/C10/reporting)', t => {
  const local = '.claude/settings.local.json';
  const f = fixture(t, { [policy]: shipped, [local]: { permissions: { allow: ['Bash'] } } });
  const config = put(path.join(f.codex, 'config.toml'), 'fixture_marker');
  const user = put(path.join(f.claude, 'settings.json'), 'fixture_marker');
  const before = [local, config, user].map(f.get);
  const j = success(f.script('validate', [], { preload: forbidReads(f, [local, f.home]) }));
  assert.deepEqual(allowRows(j).map(x => x.check), ['allow-local']);
  assert.deepEqual(levels(j, 'codex-snippet'), []);
  assert.deepEqual([local, config, user].map(f.get), before);
});

test('should validate the complete installation when schema 3 records match their files (R79/C10/schemas)', async t => {
  const records = Object.fromEntries(targets.map(p => [p, full(tools[p])]));
  records[policy] = managed(shipped);
  records[settings] = keys({ hooks: [identity], 'permissions.deny': ['Read(**/.env*)'] });
  const f = project(t, { ...tools, [meta]: manifest(records, { codexSnippetSha256: snippet(shipped) }),
    [settings]: { ...hookSettings, permissions: { deny: ['Read(**/.env*)'] } }, [policy]: shipped });
  const j = await validate(f, 0);
  assert.deepEqual(j.summary, { pass: 9, warn: 0, fail: 0 });
  assert.deepEqual(checks(j), ['json-schema', 'json-schema', 'policy-schema', 'secret-shaped-content',
    ...targets.map(() => 'runtime-unit'), 'policy-managed', 'allow-local']);
  assert.equal(j.runtimeEvidence, undefined);
});

for (const schema of [2, '2', 1, 2.5, 4, undefined]) {
  test(`should fail manifest validation when schema is ${JSON.stringify(schema)} (4a R79/C10/schemas)`, async t => {
    const m = manifest({ [core]: full(tools[core]) }, { schema });
    const j = await validate(project(t, { ...tools, [settings]: hookSettings, [meta]: m }), 1);
    const detail = schema === 2 ? unsupportedSchema : 'schema must be 3';
    assert.deepEqual(rows(j, 'json-schema').filter(r => r.level === 'fail').map(r => r.detail), [meta + ': ' + detail]);
    assert.deepEqual(rows(j, 'manifest-version'), []);
    assert.doesNotMatch(json(j), /schema 2 needs update/i);
  });
}

for (const [why, m, reason] of [
  ['policy with settings', manifest({ [policy]: keys({ 'permissions.deny': [] }) }), /OWNERSHIP_FIELD/],
  ['settings with policy', manifest({ [settings]: keys({ patterns: [] }) }), /OWNERSHIP_FIELD/],
  ['missing matcher', manifest({ [settings]: keys({ hooks: [{ event: 'PreToolUse', command }] }) }), /HOOK_IDENTITY/],
  ['extra hook option', manifest({ [settings]: keys({ hooks: [{ ...identity, timeout: 5 }] }) }), /HOOK_IDENTITY/],
  ['duplicate hook', manifest({ [settings]: keys({ hooks: [identity, identity] }) }), /HOOK_DUPLICATE/],
  ['noncanonical key', manifest({ '../x': { ownership: 'merged' } }), /POLICY_PATH_CANONICAL/],
  ['unknown schema', manifest({}, { schema: 4 }), /schema/], ['wrong skill', manifest({}, { skill: 'other' }), /skill/],
  ['array root', [], /root must be an object/], ['malformed JSON', '{fixture_marker', /not valid JSON/],
]) {
  test(`should discard the whole manifest when it contains ${why} (R79/C10/schemas)`, async t => {
    const j = await validate(project(t, { [meta]: m }), 1);
    const errors = j.results.filter(x => x.check.startsWith('json-'));
    assert.deepEqual(errors.map(x => x.level), ['fail']);
    assert.match(errors[0].detail, reason);
    assert.deepEqual(rows(j, 'manifest-version'), []);
  });
}

for (const [kind, input, code] of [
  ['malformed', '{fixture_marker', 'POLICY_JSON'], ['unsupported', { schema: 3, patterns: [] }, 'POLICY_SCHEMA'],
  ['array', [], 'POLICY_ROOT'], ['directory', null, 'POLICY_IO'], ['unreadable', shipped, 'POLICY_IO'], ['linked', null, 'POLICY_IO'],
]) {
  test(`should suppress policy and runtime conclusions when the policy is ${kind} (R79/C10/schemas)`, async t => {
    const f = project(t, input && { [policy]: input });
    if (kind === 'directory') fs.mkdirSync(f.at(policy), { recursive: true });
    if (kind === 'linked') {
      put(path.join(f.home, 'security-paths.json'), shipped);
      linkDir(f.home, f.at('.ai'));
    }
    if (kind === 'unreadable') failRead(t, f.at(policy));
    const j = await validate(f, 1);
    assert.deepEqual(levels(j, 'policy-schema'), ['fail']);
    assert.ok(rows(j, 'policy-schema')[0].detail.includes(code));
    assert.deepEqual(state(j), []);
    assert.deepEqual(rows(j, 'runtime-unit'), []);
    assert.deepEqual(rows(j, 'runtime-catalog'), []);
  });
}

test('should read fixed controls when protected candidates are excluded (R79/C10/schemas)', t => {
  const broken = '<!-- project-setup:begin id=x -->\n';
  const privateFile = 'docs/private/note.md', publicFile = 'docs/public/note.md';
  const f = fixture(t, { [policy]: protect(policy, meta, 'docs/private/**'), [meta]: manifest(),
    [privateFile]: broken, [publicFile]: broken, 'AGENTS.md': '# project\n' });
  const run = paths => {
    const r = f.script('validate', [], { preload: forbidReads(f, paths) });
    assert.equal(r.code, 1, r.stderr);
    return r.json;
  };
  const j = run([privateFile]);
  assert.deepEqual(levels(j, 'json-schema'), ['pass']);
  assert.deepEqual(levels(j, 'policy-schema'), ['pass']);
  assert.deepEqual(rows(j, 'markers').map(x => x.detail.split(':')[0]), [publicFile]);
  f.write(policy, '{');
  const bad = run([privateFile, publicFile, 'AGENTS.md']);
  assert.deepEqual(rows(bad, 'markers'), []);
  assert.deepEqual(levels(bad, 'json-schema'), ['pass']);
});

test('should exclude manifest-only paths from reads when the manifest is invalid (R79/C10/schemas)', t => {
  const file = 'docs/only.txt';
  const f = fixture(t, { [file]: 'fixture_marker', [meta]: manifest({ [file]: full('old'), 'docs/missing': full('x') }, { skillVersion: 5 }) });
  const r = f.script('validate', [], { preload: forbidReads(f, [file]) });
  assert.equal(r.code, 1);
  assert.deepEqual(rows(r.json, 'drift'), []);
  assert.deepEqual(levels(r.json, 'json-schema'), ['fail']);
});

test('should check all runtime members in catalog order when files have local edits (R79/C10/runtime-unit)', async t => {
  const f = project(t, Object.fromEntries(targets.map(p => [p, 'throw new Error("fixture_marker");'])));
  const j = await validate(f, 0);
  assert.deepEqual(rows(j, 'runtime-unit').map(x => [x.detail.split(':')[0], x.level]), targets.map(p => [p, 'pass']));
});

for (const [kind, files, exit, level] of [
  ['inactive', { [meta]: manifest() }, 0, null], ['policy schema 1', { [policy]: shipped }, 0, 'info'],
  ['policy schema 2', { [policy]: resolved() }, 1, 'fail'], ['agents only', { '.ai/agents/r.md': '# r' }, 1, 'info'],
  ['tools only', { '.ai/tools/other': '' }, 0, 'info'],
]) {
  test(`should assign the correct severity to missing runtime members when installation is ${kind} (R79/C10/runtime-unit)`, async t => {
    const j = await validate(project(t, files), exit);
    assert.deepEqual(levels(j, 'runtime-unit'), level ? Array(4).fill(level) : []);
    if (!(policy in files)) {
      assert.deepEqual(state(j), []);
      assert.deepEqual(rows(j, 'policy-schema'), []);
    }
    if (kind === 'agents only') {
      assert.deepEqual(levels(j, 'security-tooling'), ['fail', 'fail']);
      assert.ok(checks(j).indexOf('security-tooling') < checks(j).indexOf('runtime-unit'));
    }
    if (level === 'fail') assert.equal(j.summary.fail, 4);
  });
}

for (const p of [undefined, shipped, resolved()]) {
  test(`should prioritize a missing recorded member when policy schema is ${p?.schema ?? 'absent'} (R79/C10/runtime-unit)`, async t => {
    const files = p ? { ...tools, [policy]: p } : {};
    delete files[targets[2]];
    const f = project(t, { ...files, [meta]: manifest({ [targets[2]]: full('installed') }) });
    const j = await validate(f, 1);
    assert.equal(j.summary.fail, 1);
    assert.deepEqual(levels(j, 'runtime-unit'), targets.map(x => x === targets[2] ? 'fail' : p ? 'pass' : 'info'));
    const row = rows(j, 'runtime-unit')[2];
    assert.equal(row.level, 'fail');
    assert.match(row.detail, /review-diff.*manifest records/);
    assert.deepEqual(levels(j, 'drift'), ['warn']);
    assert.ok(checks(j).indexOf('drift') < checks(j).indexOf('runtime-unit'));
  });
}

for (const [kind, target, reason] of [
  ['protected', targets[1], /protected/], ['protected and missing', targets[2], /protected/],
  ['unreadable', targets[0], /could not be read/], ['directory', targets[3], /unsafe/],
]) {
  test(`should fail only the affected member when ${target} is ${kind} (R79/C10/runtime-unit)`, async t => {
    const files = { ...tools, [policy]: kind.startsWith('protected') ? protect(target) : shipped };
    if (kind.includes('missing') || kind === 'directory') delete files[target];
    const f = project(t, files);
    if (kind === 'directory') fs.mkdirSync(f.at(target));
    if (kind === 'unreadable') failRead(t, f.at(target));
    const j = await validate(f, 1);
    assert.deepEqual(levels(j, 'runtime-unit'), targets.map(x => x === target ? 'fail' : 'pass'));
    assert.match(rows(j, 'runtime-unit')[targets.indexOf(target)].detail, reason);
  });
}

test('should refuse every member when the tools directory is a junction (R79/C10/runtime-unit)', async t => {
  const f = project(t, { [policy]: protect(core) });
  for (const p of targets) put(path.join(f.home, path.basename(p)), tools[p]);
  linkDir(f.home, f.at('.ai/tools'));
  const j = await validate(f, 1);
  assert.deepEqual(levels(j, 'runtime-unit'), Array(4).fill('fail'));
  for (const r of rows(j, 'runtime-unit')) assert.match(r.detail, /unsafe/);
});

for (const what of ['directory', 'unreadable']) {
  test(`should fail manifest validation when manifest is ${what} (R79/C10/schemas)`, async t => {
    const f = project(t, tools);
    if (what === 'directory') fs.mkdirSync(f.at(meta), { recursive: true });
    else failRead(t, f.write(meta, manifest()));
    const j = await validate(f, 1);
    assert.deepEqual(levels(j, what === 'directory' ? 'validation-path' : 'validation-io'), ['fail']);
  });
}

const catalog = JSON.parse(asset('data/runtime-units.json'));
for (const [file, check, variants] of [
  ['runtime-units.json', 'runtime-catalog', [null, '{', { ...catalog, schema: 99 },
    { ...catalog, units: catalog.units.filter(x => x.target !== targets[3]) }]],
  ['secret-paths.json', 'policy-baseline', [null, '{', { schema: 99 }]],
]) {
  for (const [i, replacement] of variants.entries()) {
    const id = check === 'runtime-catalog' ? 'R79/C10/runtime-unit' : 'R49/C10/policy';
    test(`should fail ${check} when ${file} is ${['missing', 'malformed', 'unsupported', 'incomplete'][i]} (${id})`, async t => {
      const f = installed(t);
      const original = fs.readFileSync;
      t.mock.method(fs, 'readFileSync', (p, ...args) => {
        // Keep the initial protection read intact. Only the later inspection input is broken.
        if (p !== path.join(skill, 'data', file) || (check === 'policy-baseline' && args[0] === 'utf8'))
          return original(p, ...args);
        if (replacement === null) throw Object.assign(new Error('injected'), { code: 'ENOENT' });
        const text = typeof replacement === 'string' ? replacement : json(replacement);
        return args[0] ? text : Buffer.from(text);
      });
      const j = await validate(f, 1);
      assert.deepEqual(levels(j, check), ['fail']);
      if (check === 'runtime-catalog') assert.deepEqual(rows(j, 'runtime-unit'), []);
      else assert.deepEqual(state(j), [check]);
    });
  }
}

for (const others of [[], ['.env.sample', '.env.template', 'nested/.env.example', 'nested/.env.sample']]) {
  test(`should identify only the root template when tracking ${others.length} alternatives (V2/C10/discovery R67/C9/commands)`, t => {
    const names = ['.env.example', ...others];
    const f = fixture(t, Object.fromEntries(names.map(n => [n, 'X=fixture_marker\n'])));
    f.git('add', '--', ...names);
    const j = success(f.script('detect', [], { preload: forbidReads(f, names) }));
    assert.deepEqual(j.secrets.envTemplates, ['.env.example']);
    assert.deepEqual(j.secrets.trackedSecretPaths, others);
    const tracked = j.warnings.findIndex(x => /TRACKED/.test(x));
    const template = j.warnings.findIndex(x => x.includes('env-keys.mjs keys --template auto'));
    assert.ok(template >= 0);
    assert.doesNotMatch(j.warnings[template], /\.env/);
    assert.equal(tracked >= 0, others.length > 0);
    assert.ok(tracked < template);
    assert.doesNotMatch(json(j), /fixture_marker/);
    assert.ok(j.claude.allows.results.some(x => x.check === 'allow-local'));
  });
}

test('should omit review artifacts without opening them when listing runs (V2/C10/run-inventory)', t => {
  const f = fixture(t, { '.ai/.run/run-0001/plan.json': {}, '.ai/.run/.gitignore': '*', '.ai/.run/review/sentinel': 'fixture_marker' });
  const j = success(f.script('detect', [], { preload: forbidReads(f, ['.ai/.run/review']) }));
  assert.deepEqual(j.ai.runs, ['run-0001']);
  assert.doesNotMatch(json(j), /fixture_marker/);
});

test('should preserve listing order when excluding review aliases (V2/C10/run-inventory)', t => {
  const f = fixture(t);
  fs.mkdirSync(f.at('.ai/.run'), { recursive: true });
  const preload = put(path.join(f.tmp, 'listing.mjs'), `import fs from 'node:fs';
    const list = fs.readdirSync;
    fs.readdirSync = (dir, ...args) => dir === ${JSON.stringify(f.at('.ai/.run'))}
      ? ['run-0001', 'review', 'REVIEW', 'Review', 'review.', 'review ', 'review. .', 'review...', 'review-1', 'abc']
      : list(dir, ...args);`);
  assert.deepEqual(success(f.script('detect', [], { preload })).ai.runs, ['run-0001', 'review-1', 'abc']);
});

// Fixed inventory for 4.0.0. An added file cannot silently change what gets exercised.
const guarded = [
  ['scripts/blocks', ['check', '--file', 'NOTES.md'], 0, r => assert.deepEqual(r.json, { ok: true, file: 'NOTES.md', exists: true, blocks: [], errors: [] })],
  ['scripts/env-keys', ['keys', '--template', 'auto'], 0, r => {
    assert.equal(r.json.exists, false);
    assert.equal(r.json.file, '.env.example');
    assert.deepEqual(r.json.keys, []);
  }],
  ['scripts/merge-claude-settings', [], 1, r => assert.match(r.json.error, /^invalid run id/)],
  ['scripts/confirm-paths', [], 1, r => assert.match(r.json.error, /^invalid run id/)],
  ['scripts/render-permissions', ['pathspec'], 0, r => assert.deepEqual(r.stdout.trim().split('\n'),
    shipped.patterns.map(x => ':(exclude,glob,icase)' + x.glob))],
  ['scripts/validate', ['--bogus'], 2, r => assert.equal(r.json.code, 'VALIDATE_USAGE')],
];
const unconditional = [
  ['scripts/apply', ['diff'], 1, r => assert.equal(r.json.code, 'APPLY_DIFF_USAGE')],
  ['scripts/detect', [], 0, r => assert.equal(r.json.skillVersion, asset('VERSION').trim())],
  ['scripts/lock', ['status'], 0, r => assert.equal(r.json.held, false)],
  ['assets/tools/git-safe', ['unknown'], 2, r => assert.match(r.stderr, /GIT_SAFE_COMMAND/)],
  ['install/install', ['invalid'], 1, r => assert.match(r.json.error, /unknown option/)],
];
const libraries = ['scripts/migrate-security-paths', 'scripts/classify-allows', 'scripts/globs', 'scripts/lib', 'scripts/ownership', 'scripts/schemas',
  'scripts/toml', 'assets/tools/git-safe-core', 'assets/tools/review-diff', 'assets/tools/security-policy'];
const entries = [...guarded, ...unconditional];
const inventory = [...libraries, ...entries.map(([name]) => name)].map(x => x + '.mjs');

function alternatePaths(f, rel) {
  const copy = path.join(f.tmp, 'skill copy'), alias = path.join(f.tmp, 'link');
  for (const file of [...inventory, 'VERSION', 'data/secret-paths.json', 'data/runtime-units.json']) {
    put(path.join(copy, file), asset(file));
  }
  put(path.join(copy, 'SKILL.md'), '# fixture\n');
  linkDir(copy, alias);
  const absolute = path.join(copy, rel);
  const paths = [absolute, path.relative(f.root, absolute), path.join(alias, rel)];
  if (process.platform === 'win32') paths.push(absolute.slice(0, -4).toUpperCase() + '.mjs');
  else if (rel === 'scripts/blocks.mjs') {
    const link = path.join(f.tmp, 'blocks-link.mjs');
    fs.symlinkSync(absolute, link);
    paths.push(link);
  }
  return paths;
}

for (const [name, args, code, check] of entries) {
  test(`should run the same CLI when launching ${name} through alternate paths (V2/C12/entrypoints)`, t => {
    const f = fixture(t, { 'NOTES.md': '# notes\n' });
    const rel = name + '.mjs';
    const run = file => f.node([file, ...args], { input: '' });
    const direct = run(path.join(skill, rel));
    assert.equal(direct.code, code, direct.stderr || direct.stdout);
    if (name.startsWith('assets/')) assert.equal(direct.stdout, '');
    else assert.equal(direct.stderr, '');
    if (direct.json) assert.equal(direct.json.ok, code === 0);
    check(direct);
    for (const file of alternatePaths(f, rel)) assert.deepEqual(run(file), direct, file);
  });
}

for (const name of [...libraries, ...guarded.map(([name]) => name)]) {
  test(`should stay silent when importing ${name} with unrelated argv (V2/C12/entrypoints)`, t => {
    const f = fixture(t, {}, { git: false });
    const url = pathToFileURL(path.join(skill, name + '.mjs')).href;
    const probe = f.write('import.mjs', `const variants = [null, process.argv[1], ${JSON.stringify(path.join(skill, 'scripts/lib.mjs'))}, 'missing'];
      for (const [i, arg] of variants.entries()) {
        if (arg === null) process.argv.length = 1;
        else process.argv[1] = arg;
        await import(${JSON.stringify(url)} + '?probe=' + i);
        if (process.exitCode !== undefined) throw new Error('unexpected exit code');
      }
      process.stdout.write('done');`);
    assert.deepEqual(f.node([probe]), { code: 0, stdout: 'done', stderr: '', json: null });
  });
}

test('should still require git-safe when agents have a schema 1 policy (R79/C10/runtime-unit)', async t => {
  const f = project(t, { '.ai/agents/reviewer.md': '# reviewer', [policy]: shipped });
  const j = await validate(f, 1);
  assert.deepEqual(levels(j, 'security-tooling'), ['fail']);
  assert.match(rows(j, 'security-tooling')[0].detail, /git-safe\.mjs/);
  assert.deepEqual(levels(j, 'runtime-unit'), Array(4).fill('info'));
  assert.ok(checks(j).indexOf('security-tooling') < checks(j).indexOf('runtime-unit'));
});

test('should report the baseline when the policy is valid but absent from the manifest (R49/C10/policy)', async t => {
  const f = project(t, { ...tools, [meta]: manifest(), [policy]: shipped });
  const j = await validate(f, 0);
  assert.deepEqual(levels(j, 'policy-baseline'), ['info']);
});

test('should preserve the manifest control when failed policy loading forbids every runtime read (R79/C10/schemas)', t => {
  const f = fixture(t, { ...tools, [meta]: manifest(), [policy]: '{', [settings]: '{}' });
  const r = f.script('validate', [], { preload: forbidReads(f, [settings, '.ai/tools']) });
  assert.equal(r.code, 1, r.stderr);
  assert.deepEqual(levels(r.json, 'json-schema'), ['pass']);
  assert.deepEqual(rows(r.json, 'runtime-unit'), []);
});

const ignoredInstructions = [
  '.claude/skills/project-setup/assets/templates/AGENTS.md',
  '.claude/.project-setup.bak-3.2.0-1/assets/templates/CLAUDE.md',
  '.agents/.project-setup.rolledback-4.0.0-1/assets/templates/AGENTS.md',
  '.ai/.run/run-0001/drafts/AGENTS.md',
];
const ownInstructions = [
  '.claude/skills/other/AGENTS.md',
  '.agents/skills/project-setup/AGENTS.md',
  'my-project-setup/assets/templates/AGENTS.md',
];
const instructions = Object.fromEntries([...ignoredInstructions, ...ownInstructions].map(file =>
  [file, '`docs/missing.md`\n<!-- project-setup:begin id=notes -->\n']));

test('should omit only skill templates and run drafts from detect (A11.A1)', t => {
  const f = fixture(t, { ...instructions, '.ai/.run/.gitignore': '*\n' });
  f.git('add', '--', ignoredInstructions[0]);
  const found = success(f.script('detect')).instructionFiles.map(item => item.path);
  assert.deepEqual(found.sort(), [...ownInstructions].sort());
});

test('should check only project instructions for size, references and blocks (A11.A1)', async t => {
  const f = project(t, { ...instructions, '.ai/.run/.gitignore': '*\n' });
  const j = await validate(f, 1, { files: Object.keys(instructions) });
  for (const file of ignoredInstructions) assert.ok(!j.results.some(r => r.detail.includes(file)), file);
  for (const check of ['agents-size', 'reference-exists', 'markers'])
    assert.deepEqual(rows(j, check).map(r => r.detail.split(':')[0]).sort(), [...ownInstructions].sort(), check);
});

test('should check ignored root instructions and skip ignored vendor instructions in the CLI', t => {
  const f = fixture(t, { '.gitignore': '/CLAUDE.md\nvendor/\n', 'AGENTS.md': '', 'CLAUDE.md': '',
    'vendor/x/AGENTS.md': '', 'vendor/x/CLAUDE.md': '' });
  const { json: j, code } = f.script('validate');
  assert.deepEqual(levels(j, 'claude-import'), ['fail']);
  assert.deepEqual(levels(j, 'agents-size'), ['pass']);
  assert.ok(!j.results.some(r => r.detail.includes('vendor/x/')));
  assert.equal(code, 1);
});

const examples = [
  ['one-line comment', '<!-- @AGENTS.md -->'],
  ['multi-line comment', '<!--\n@AGENTS.md\n-->'],
  ['tilde fence', '~~~md\n@AGENTS.md\n~~~'],
  ['four backticks', '````md\n```\n@AGENTS.md\n````'],
  ['inline code', 'Use ` @AGENTS.md ` here'],
  ['comment in a fence', '- ```md\n<!--\n@AGENTS.md\n```'],
  ['fence in a comment', '<!--\n~~~\n@AGENTS.md\n-->'],
];
const unclosed = '<!--\n@AGENTS.md\n';
for (const [kind, body] of examples) {
  test('should keep imports only outside ' + kind + ' (A11.A2)', () => {
    assert.doesNotMatch(blocks.activeText(body), /@AGENTS\.md/);
    assert.match(blocks.activeText(body + '\n@AGENTS.md\n'), /@AGENTS\.md/);
  });
}

test('should hide imports only between equal backtick runs (A11.A2)', () => {
  assert.doesNotMatch(blocks.activeText('``@AGENTS.md``'), /@AGENTS\.md/);
  assert.match(blocks.activeText('Use `` @AGENTS.md ```'), /@AGENTS\.md/);
});

test('should ignore comments indented by up to three spaces (A11.A2)', () => {
  for (const n of [1, 2, 3, 4])
    assert.equal(blocks.activeText(' '.repeat(n) + '<!-- @AGENTS.md -->').includes('@AGENTS.md'), n === 4);
});

test('should ignore imports through EOF in an unclosed comment (A11.A2)', () => {
  assert.doesNotMatch(blocks.activeText(unclosed), /@AGENTS\.md/);
});

const closed = examples.map(([, body]) => body).join('\n') + '\n';
const hidden = closed + '<!-- @missing.md -->\n' + unclosed;
const imports = {
  'CLAUDE.md': hidden, 'AGENTS.md': hidden,
  'pkg/CLAUDE.md': closed + '@AGENTS.md\n@missing.md\n', 'pkg/AGENTS.md': closed + '@guide.md\n',
};

test('should count only active sibling imports in detect (A11.A2)', t => {
  const f = fixture(t, imports);
  const found = success(f.script('detect')).instructionFiles;
  assert.equal(found.find(i => i.path === 'CLAUDE.md').importsAgentsMd, false);
  assert.equal(found.find(i => i.path === 'pkg/CLAUDE.md').importsAgentsMd, true);
});

test('should check only active sibling imports, targets and AGENTS imports in validate (A11.A2)', async t => {
  const j = await validate(project(t, imports), 1, { files: Object.keys(imports) });
  for (const [check, level, file] of [['claude-import', 'fail', 'CLAUDE.md'],
    ['claude-import-target', 'fail', 'pkg/CLAUDE.md'], ['agents-imports', 'warn', 'pkg/AGENTS.md']]) {
    assert.deepEqual(levels(j, check), [level], check);
    assert.ok(rows(j, check)[0].detail.startsWith(file + ':'), check);
  }
});

for (const token of ['@Injectable()', '@nestjs/typeorm', '@nestjs/typeorm.', '@example.ts']) {
  test(`should warn when CLAUDE.md mentions ${token} (A4.1)`, async t => {
    const f = project(t, { 'CLAUDE.md': `Use ${token}\n` });
    const j = await validate(f, 0, { files: ['CLAUDE.md'] });
    assert.deepEqual(levels(j, 'claude-import-target'), ['warn']);
    const { detail } = rows(j, 'claude-import-target')[0];
    assert.match(detail, /backticks/i);
    assert.match(detail, /not an import/i);
    assert.doesNotMatch(detail, /@nestjs\/typeorm\./);
  });
}

for (const target of ['../missing', './missing', 'docs/missing.md', 'missing.MdC', 'missing.txt',
  'missing.JSON', 'missing.YaMl...', 'missing.yml', 'missing.toml']) {
  test(`should fail when CLAUDE.md imports missing @${target} (A4.1)`, async t => {
    const file = 'pkg/CLAUDE.md';
    const f = project(t, { [file]: `Read @${target}\n` });
    const j = await validate(f, 1, { files: [file] });
    assert.deepEqual(levels(j, 'claude-import-target'), ['fail']);
  });
}

for (const [condition, body] of [
  ['imports an existing file with a trailing dot', 'Read @guide.md.'],
  ['quotes text in backticks', 'Use `@Injectable()`, `@nestjs/typeorm` and `@./missing`.'],
]) {
  test(`should emit no target row when CLAUDE.md ${condition} (A4.1)`, async t => {
    const f = project(t, { 'CLAUDE.md': body + '\n', 'guide.md': 'Guide\n' });
    const j = await validate(f, 0, { files: ['CLAUDE.md', 'guide.md'] });
    assert.deepEqual(rows(j, 'claude-import-target'), []);
  });
}

test('should still require the sibling import when CLAUDE.md says @AGENTS.md. (A4.1)', async t => {
  const f = project(t, { 'CLAUDE.md': 'Read @AGENTS.md.\n', 'AGENTS.md': 'Shared rules\n' });
  const j = await validate(f, 1, { files: ['CLAUDE.md', 'AGENTS.md'] });
  assert.deepEqual(levels(j, 'claude-import'), ['fail']);
  assert.deepEqual(rows(j, 'claude-import-target'), []);
});

const architecture = '.ai/standards/03-project-architecture.md';
const mappedTopics = {
  '.ai/context/project-tree.md': 'Module layout; Landmines',
  '.ai/context/critical-modules.md': 'Authentication and authorization; Database, including Money; Landmines',
  '.ai/context/error-contract.md': 'API surface',
  '.ai/context/configuration.md': 'Configuration',
  '.ai/context/glossary.md': 'Domain glossary',
  'docs/api-conventions.md': 'API surface; Authentication and authorization',
  'docs/database.md': 'Database, including Schema changes and Money; Module layout',
  'docs/observability.md': 'Observability; Health, shutdown, deployment',
  'docs/integrations/vendor.md': 'Outbound integrations; Observability',
};

function mappedProject(t, layout) {
  const template = asset('assets/templates/AGENTS.md');
  const mapping = asset('references/backend-standards.md');
  const routing = mapping.match(/^> (Readers and agents .+)$/m)[1];
  const headings = new Set(Object.values(mappedTopics).flatMap(names => names.split('; ')));
  const docs = {
    'CLAUDE.md': asset('assets/templates/CLAUDE.md'),
    '.ai/agents/reviewer.md': asset('assets/agents/reviewer.md'),
    '.ai/agents/docs-sync.md': asset('assets/agents/docs-sync.md'),
    '.ai/context/code-patterns.md': '# Patterns\n',
    '.ai/decisions/README.md': '# Decisions\n',
    'TODO.md': '# Gaps\n',
    [architecture]: Array.from(headings, name => '## ' + name + '\n').join('\n'),
  };
  const navigation = template.match(/<!-- project-setup:begin id=navigation -->[\s\S]*?<!-- project-setup:end id=navigation -->/)[0];
  assert.ok(navigation.includes('`docs/integrations/`'), 'missing navigation row for integrations');
  let block = navigation.replace('docs/integrations/', 'docs/integrations/vendor.md');
  if (layout === 'retained') {
    // An owner-written row beside the shipped ones.
    block = block.replace('<!-- project-setup:end id=navigation -->', '| Vendor runbook | `docs/integrations/vendor.md` |\n$&');
  }
  if (layout === 'pointers') {
    const note = mapping.match(/^> (Some entries below .+)$/m)[1];
    block = block.replace('| Need |', note + '\n\n| Need |');
  }
  for (const [file, names] of Object.entries(mappedTopics)) {
    assert.ok(block.includes('`' + file + '`'), 'missing navigation row for ' + file);
    const destination = '`' + architecture + '` — ' + names;
    if (layout === 'fresh') {
      // Redirect only navigation. Stale optional paths anywhere else must still fail.
      block = block.replace('`' + file + '`', destination);
    } else if (layout === 'pointers') {
      docs[file] = '<!-- project-setup:documentation-pointer v=1 -->\n' + destination + '\n';
    } else {
      docs[file] = '# Existing documentation\n';
    }
  }
  docs['AGENTS.md'] = template.replace(navigation, block)
    .replace('<!-- project-setup:end id=critical-rules -->', routing + '\n$&');
  const mode = layout === 'fresh' ? 'fresh' : 'update';
  const f = project(t, { ...docs, ...tools, [policy]: shipped, [meta]: manifest({}, { mode }) });
  return { f, files: Object.keys(docs) };
}

test('should fail reference-exists when a retained agent points to a missing optional document (A19)', async t => {
  const { f, files } = mappedProject(t, 'retained');
  const agent = '.ai/agents/reviewer.md';
  f.write(agent, f.get(agent) + '\nSee `docs/integrations/retired.md`.\n');
  const j = await validate(f, 1, { files });
  assert.deepEqual(rows(j, 'reference-exists'), [{
    level: 'fail', check: 'reference-exists', detail: '.ai/agents/reviewer.md: docs/integrations/retired.md not found',
  }]);
});

for (const [layout, condition] of [
  ['fresh', 'a fresh mapped project has no pointers'],
  ['pointers', 'an upgrade keeps existing documentation pointers'],
  ['retained', 'an upgrade retains navigation and existing integration and observability documents'],
]) {
  test(`should resolve all instruction and agent references when ${condition} (3g/reference-exists/${layout})`, async t => {
    const { f, files } = mappedProject(t, layout);
    const j = await validate(f, 0, { files });
    assert.deepEqual(rows(j, 'reference-exists'), []);
  });
}

for (const [read, skipped] of [[0, 0], [1, 0], [0, 2], [1, 2]]) {
  test(`should count ${read} reads when ${skipped} generated files are unavailable (M-small scan)`, async t => {
    const body = 'ordinary\n';
    const names = [...(read ? ['docs/read.md'] : []), ...(skipped ? ['docs/absent.md', 'secrets/unread.md'] : [])];
    const f = project(t, {
      'docs/read.md': body, 'secrets/unread.md': 'fixture_marker',
      [meta]: manifest(Object.fromEntries(names.map(n => [n, full(body)]))),
    });
    const j = JSON.parse((await main([], { root: f.root, files: [] })).stdout);
    const result = rows(j, 'secret-shaped-content');
    assert.deepEqual(result.map(x => x.level), ['pass']);
    assert.match(result[0].detail, new RegExp(`\\b${read}\\b[^,;]*scanned|scanned\\s+${read}\\b`, 'i'));
    assert.match(result[0].detail, new RegExp(`\\b${skipped}\\b[^,;]*skipped|skipped[: ]+${skipped}\\b`, 'i'));
  });
}

test('should report the missing manifest without naming v2 when blocks checks drift (M-small drift)', t => {
  const f = fixture(t, { 'AGENTS.md': 'owner\n' });
  const r = f.script('blocks', ['drift', '--file', 'AGENTS.md']);
  assert.equal(r.code, 1);
  assert.match(r.json.error, /manifest\.json/);
  assert.doesNotMatch(r.json.error, /\bv2\b/i);
  f.write(meta, manifest());
  assert.equal(success(f.script('blocks', ['drift', '--file', 'AGENTS.md'])).managed, false);
});

const switches = [
  ['apply', ['cleanup'], '--confirm-manual-resolution'],
  ['lock', ['break'], '--confirm-unknown-owner'],
  ['merge-claude-settings', [], '--override-user-exceptions'],
  ['validate', [], '--json'],
  ...['--help', '--dry-run', '--replace-unversioned', '--plugin-handled', '--accept-unverified-backup']
    .map(flag => ['install', [flag === '--accept-unverified-backup' ? 'rollback' : 'install'], flag]),
];
for (const [script, base, flag] of switches) {
  for (const [kind, args] of [['separate', [flag, 'false']], ['attached', [flag + '=true']],
    ['repeated', [flag, '0', flag]], ['last', [flag, flag, 'yes']]]) {
    test(`should reject ${kind} values before project access when ${script} receives ${flag} (M5)`, t => {
      const f = fixture(t);
      const prefix = script === 'install' ? [...base, '--targets', 'claude', '--claude-dir', f.claude] :
        script === 'validate' || script === 'lock' ? base : [...base, '--run-id', f.id];
      const preload = put(path.join(f.tmp, 'usage.mjs'), `import cp from 'node:child_process';
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        cp.spawnSync = () => process.exit(92);
        for (const name of ['readFileSync', 'readdirSync', 'openSync', 'lstatSync', 'statSync', 'existsSync', 'mkdirSync']) {
          const original = fs[name];
          fs[name] = (p, ...args) => {
            if (typeof p === 'string' && p.startsWith(${JSON.stringify(f.tmp)})) process.exit(91);
            return original(p, ...args);
          };
        }
        syncBuiltinESMExports();`);
      const r = script === 'install' ? f.node([path.join(skill, 'install/install.mjs'), ...prefix, ...args], { preload }) :
        f.script(script, [...prefix, ...args], { preload });
      assert.equal(r.code, 1, r.stderr || r.stdout);
      assert.equal(f.exists(f.runDir), false);
    });
  }
}

test('should preserve a recovery journal when cleanup receives false (M5 cleanup)', t => {
  const f = fixture(t);
  f.begin();
  const journal = put(path.join(f.runDir, 'journal.json'), '{');
  const result = f.apply('cleanup', ['--confirm-manual-resolution', 'false']);
  assert.equal(result.code, 1);
  assert.equal(f.get(journal), '{');
  success(f.apply('cleanup', ['--confirm-manual-resolution']));
  assert.ok(!f.exists(f.runDir));
});

test('should preserve the other usage exit when validate receives an unknown flag (M5 usage)', t => {
  const f = fixture(t);
  assert.deepEqual(f.script('validate', ['--json']), f.script('validate'));
  for (const args of [['--unknown'], ['--json', '--unknown'], ['--json', '--json']]) {
    const r = f.script('validate', args);
    assert.equal(r.code, 2);
    assert.equal(r.json.code, 'VALIDATE_USAGE');
  }
});

function controlLink(t, rel, kind) {
  const f = fixture(t, { 'AGENTS.md': 'ordinary\n', '.gitignore': '.ai/\n' });
  f.begin();
  const dest = path.join(f.home, path.basename(rel));
  if (!kind.startsWith('dangling')) put(dest, rel === policy ? shipped : manifest());
  if (kind === 'dangling junction leaf') {
    const missing = path.join(f.home, 'gone');
    fs.mkdirSync(missing);
    linkDir(missing, f.at(rel));
    fs.rmdirSync(missing);
  } else if (kind.endsWith('directory')) {
    fs.renameSync(f.at('.ai'), f.at('original'));
    if (kind === 'dangling directory') {
      const missing = path.join(f.home, 'gone');
      fs.mkdirSync(missing);
      linkDir(missing, f.at('.ai'));
      fs.rmdirSync(missing);
    } else linkDir(f.home, f.at('.ai'));
  } else if (!linkFile(t, f, dest, f.at(rel))) return;
  return { f, options: { preload: forbidReads(f, [rel, dest]) } };
}

for (const rel of [meta, policy]) {
  for (const kind of ['directory', 'dangling directory', 'dangling junction leaf', 'leaf', 'dangling leaf']) {
    for (const command of ['detect', 'validate', 'blocks', 'merge-claude-settings',
      ...(rel === policy ? ['git-safe', 'render-permissions', 'loadEffectivePolicy'] : [])]) {
      test(`should refuse ${rel} through a ${kind} link when ${command} loads controls (M3)`, t => {
        const control = controlLink(t, rel, kind);
        if (!control) return;
        const { f, options } = control;
        if (command === 'loadEffectivePolicy') {
          const read = fs.readFileSync;
          let opened = false;
          t.mock.method(fs, 'readFileSync', (p, ...args) => {
            if (p === f.at(policy) || p === path.join(f.home, path.basename(policy))) {
              opened = true;
              throw Error('unexpected policy read');
            }
            return read(p, ...args);
          });
          assert.throws(() => loadEffectivePolicy(f.root), { code: 'POLICY_IO' });
          assert.equal(opened, false);
          return;
        }
        const r = command === 'git-safe' ? f.node([path.join(skill, 'assets/tools/git-safe.mjs'), 'head'], options) :
          f.script(command, command === 'blocks' ? ['drift', '--file', 'AGENTS.md'] :
            command === 'merge-claude-settings' ? ['--run-id', f.id] :
            command === 'render-permissions' ? ['json', '--project', f.root] : [], options);
        assert.notEqual(r.code, 91, r.stderr);
        if (command === 'detect') {
          const j = success(r);
          if (rel === policy) assert.ok(j.ai.securityPolicy?.some(x => x.level === 'fail' && /POLICY_IO/.test(x.detail)) ||
            j.warnings.some(w => /POLICY_IO/.test(w)), r.stdout);
          else assert.equal(j.ai.manifest?.status, 'invalid');
        } else if (command === 'validate') {
          assert.equal(r.code, 1);
          assert.ok(r.json.results.some(x => x.level === 'fail' && x.detail.includes(rel)), r.stdout);
        } else if (command === 'git-safe') {
          assert.equal(r.code, 2);
          assert.match(r.stderr, /GIT_SAFE_POLICY_IO/);
          assert.equal(r.stdout, '');
        } else {
          assert.ok(r.code > 0 && r.json?.ok === false, r.stderr || r.stdout);
          if (command === 'render-permissions') assert.equal(r.json.code, 'POLICY_IO');
          if (command === 'blocks') assert.doesNotMatch(r.json.error, /^no \.ai\/manifest/);
        }
      });
    }
  }
}

test('should render installed policy when the project has no Git directory (M3 no Git)', t => {
  const f = project(t, { [policy]: resolved({ anchor: 'root', glob: 'local/**' }) });
  const r = f.script('render-permissions', ['json', '--project', f.root]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /local\//);
});

for (const target of ['../outside.txt', 'secrets/private.txt', 'auth.json', 'project-only.txt', 'absent.txt']) {
  for (const command of ['detect', 'validate']) {
    if (command === 'detect' && target === 'auth.json') continue; // NEVER_READ is specific to validation.
    test(`should withhold linked instructions when ${command} sees ${target} (M3 unsafe)`, t => {
      const f = fixture(t, { [policy]: resolved({ anchor: 'root', glob: 'project-only.txt' }) });
      if (target !== 'absent.txt') f.write(target, 'fixture_marker');
      if (!linkFile(t, f, f.at(target), f.at('CLAUDE.md'))) return;
      const r = f.script(command, [], { preload: forbidReads(f, ['CLAUDE.md', target]) });
      assert.notEqual(r.code, 91, r.stderr);
      assert.doesNotMatch(r.stdout, /fixture_marker/);
      if (command === 'detect') assert.equal(success(r).instructionFiles.find(i => i.path === 'CLAUDE.md').bytes, null);
      else assert.ok(r.json.results.some(x => x.level !== 'pass' && x.detail.includes('CLAUDE.md')), r.stdout);
    });
  }
}

// A directory junction preserves the basename. Model just the canonical filename for
// this branch on hosts without file link privileges. The real link cases follow.
for (const command of ['detect', 'validate']) {
  test(`should accept shared rules when ${command} resolves both sibling names to AGENTS.md (M3 canonical)`, t => {
    const f = fixture(t, { 'AGENTS.md': 'shared rules\n', 'CLAUDE.md': 'placeholder\n' });
    const preload = put(path.join(f.tmp, 'canonical.mjs'), `import fs from 'node:fs';
      const real = fs.realpathSync.native;
      fs.realpathSync.native = (file, ...args) =>
        real(file === ${JSON.stringify(f.at('CLAUDE.md'))} ? ${JSON.stringify(f.at('AGENTS.md'))} : file, ...args);`);
    const result = success(f.script(command, [], { preload }));
    if (command === 'validate') assert.deepEqual(levels(result, 'claude-import'), []);
    else {
      const doc = result.instructionFiles.find(i => i.path === 'CLAUDE.md');
      assert.equal(doc.bytes, 13);
      assert.equal(doc.importsAgentsMd, true);
    }
  });
}

for (const sibling of [true, false]) {
  test(`should ${sibling ? 'accept shared rules' : 'require an import'} when CLAUDE.md links to ${sibling ? 'its sibling' : 'another file'} (M3 sibling)`, t => {
    const f = fixture(t, { 'AGENTS.md': 'shared rules\n', 'elsewhere/AGENTS.md': 'other\n' });
    const file = f.at('CLAUDE.md');
    const dest = f.at(sibling ? 'AGENTS.md' : 'elsewhere/AGENTS.md');
    if (!linkFile(t, f, dest, file)) return;
    const doc = success(f.script('detect')).instructionFiles.find(i => i.path === 'CLAUDE.md');
    assert.equal(doc.importsAgentsMd, sibling);
    assert.equal(doc.bytes, sibling ? 13 : 6);
    const r = f.script('validate');
    assert.deepEqual(levels(r.json, 'claude-import'), sibling ? [] : ['fail']);
    assert.equal(r.code, sibling ? 0 : 1);
    assert.equal(fs.lstatSync(file).isSymbolicLink(), true);
    assert.equal(fs.realpathSync.native(file), dest);
  });
}

test('should refuse a linked helper when a guarded target resolves inside the project (M3 guarded)', t => {
  const f = fixture(t, { ...tools, [policy]: shipped });
  fs.renameSync(f.at(core), f.at('ordinary.mjs'));
  if (!linkFile(t, f, f.at('ordinary.mjs'), f.at(core))) return;
  const r = f.script('validate', [], { preload: forbidReads(f, [core, 'ordinary.mjs']) });
  assert.equal(r.code, 1, r.stderr);
  assert.ok(r.json.results.some(x => x.level === 'fail' && x.detail.includes(core)), r.stdout);
});

for (const [alias, real, kind] of [
  ['alias', '../outside', 'external'], ['alias', 'secrets', 'shipped'], ['alias', 'local', 'project'],
  ['alias', '.sandbox-secrets', 'resolved NEVER_READ'], ['.sandbox-secrets', 'ordinary', 'spelled NEVER_READ'],
  ['local', 'ordinary', 'spelled project'], ['alias', 'ordinary', 'safe'],
]) {
  test(`should ${kind === 'safe' ? 'read' : 'withhold'} an instruction when its directory link is ${kind} (M3 directory body)`, async t => {
    const file = alias + '/AGENTS.md';
    const f = project(t, { [policy]: resolved({ anchor: 'root', glob: 'local/**' }) });
    const body = f.write(real + '/AGENTS.md', 'fixture_marker\n');
    linkDir(path.dirname(body), f.at(alias));
    const reads = [];
    const read = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (p, ...args) => {
      if (p === f.at(file) || p === body) {
        reads.push(p);
        if (kind !== 'safe') throw Error('unexpected content read');
      }
      return read(p, ...args);
    });
    const j = JSON.parse((await main([], { root: f.root, files: [file] })).stdout);
    if (kind === 'safe') {
      assert.ok(reads.length);
      assert.deepEqual(levels(j, 'agents-size'), ['pass']);
    } else {
      assert.deepEqual(reads, []);
      assert.deepEqual(levels(j, 'agents-size'), []);
      if (!kind.startsWith('spelled')) assert.ok(j.results.some(x => x.detail.includes(file) && x.check !== 'claude-pairing'));
      if (kind === 'external') assert.ok(rows(j, 'link-target').some(x => x.detail.includes(file) && /leaves the repository/.test(x.detail)));
    }
  });
}

test('should skip every environment descendant when the installed policy omits both rules (A6.1)', t => {
  const names = [...envChildren, 'src/env/x.ts'];
  const files = Object.fromEntries(names.map(name => [name, 'fixture\n']));
  const records = Object.fromEntries(names.map(name => [name, full(files[name])]));
  const f = fixture(t, { ...files, [policy]: { schema: 2, patterns: [], projectPatterns: [] }, [meta]: manifest(records) });
  // Remove the shipped fallback too, so only the fixed never-read set can stop the read.
  const [cli] = alternatePaths(f, 'scripts/validate.mjs');
  put(path.resolve(path.dirname(cli), '../data/secret-paths.json'), prior);
  const result = f.node([cli], { preload: forbidReads(f, envChildren) });
  assert.notEqual(result.code, 91, result.stderr);
  assert.match(rows(result.json, 'secret-shaped-content')[0].detail, /^1 generated files scanned, 4 skipped/);
});

for (const invalid of [false, true]) {
  test(`should preserve exit ${Number(invalid)} when validate reports Node support (A6.8)`, t => {
    const f = fixture(t, invalid ? { [meta]: '{' } : {});
    for (const version of ['v20.19.1', 'v24.1.0']) {
      const r = f.script('validate', [], { preload: nodeVersion(f, version) });
      assert.equal(r.code, Number(invalid), r.stderr || r.stdout);
      const found = rows(r.json, 'node-version');
      assert.deepEqual(found.map(row => row.level), version.startsWith('v20') ? ['warn'] : []);
      if (found.length) {
        assert.ok(found[0].detail.includes(version));
        assert.match(found[0].detail, /22.*24/);
      }
    }
  });
}

test('should distinguish prose from assigned values on each line (A7.C3)', async t => {
  const accepted = ['Password: required, at least 12 characters.', 'Webhook secret: configured per vendor',
    'Secret: Optional. More details', 'passwd: case-sensitive; see docs', 'API_KEY: required for tests',
    'password=[REDACTED]', 'password=[masked_value-here please]', 'password=***', 'password=********',
    'password: this.config.jwtSecret', "password=this.config.get('jwt.secret')", 'secret: this.config.jwtSecret!',
    "token: configService.getOrThrow('x')", 'Password: this.config.jwtSecret.',
    "password: configService.get<string>('x')", "password=this.configService.getOrThrow<string>('x')",
    '{password:this.config.jwtSecret}',
    'password=this.config.jwtSecret', "password=configService.get('NAME')", "password=configService.getOrThrow('NAME')"];
  const hits = ['= required for tests', ':required for tests', ': "required for tests"', ": 'required for tests'",
    ': requ1red for tests', ': requ!red for tests', ': requIred for tests', ': REQUIRED for tests',
    ': required', ': required,', ': required.', ': required;', ': required.. for tests', ': required 3 times',
    ': required, see secret=fixture1', '=[Zx81kkQp0!', '=*Zx81kkQp0!', '=this.Zx81kkQp0!',
    '="this.is.my-demo#42"', '=configService.get-demo', '=this.a.b.c-demo1',
    '="this.is.demo!42"', '="this.is.demo?42"', '=configService.get!1234', "='this.config.jwtSecret'",
    '=[REDACTED]Zx81kkQp0', '=[masked123]', '=***Zx81kkQp0', '=this.singleMember', ': hunter2hunter2', '=[REDACTED] secret=fixture1'].map(s => 'Password' + s);
  const file = 'AGENTS.md';
  const j = await validate(project(t, { [file]: [...accepted, ...hits].join('\n') }), 1, { files: [file] });
  assert.deepEqual(rows(j, 'secret-shaped-content').map(r => r.detail),
    hits.map((_, i) => file + ':' + (accepted.length + i + 1) + ' (assigned-secret)'));
});

for (const [name, prompt, failure] of [
  ['local', 'Inspect docs'], ['local', '.ai/agents/ok.md .ai/agents/gone.md'],
  ['local', '.ai/agents/gone.md .ai/agents/ok.md', 'wrapper-target'],
  ['reviewer', 'Inspect docs', 'wrapper-target'], ['docs_sync', 'Inspect docs', 'wrapper-target'],
  ['local', '', 'codex-agent-schema'], ['local', 'syntax', 'toml-syntax'], ['local', 'sandbox', 'codex-agent-sandbox'],
]) {
  test('should check the first prompt reference for ' + name + ' with ' + (prompt || 'empty instructions') + ' (A7.C4)', async t => {
    const rel = '.codex/agents/' + name + '.toml';
    const text = 'name="local"\ndescription="fixture"\ndeveloper_instructions="' + prompt + '"' +
      (prompt === 'syntax' ? '\nx="' : prompt === 'sandbox' ? '\nsandbox_mode="read-only"' : '');
    const f = project(t, { [rel]: text, '.ai/agents/ok.md': '# prompt', [policy]: shipped, [targets[3]]: 'fixture' });
    const j = await validate(f, failure ? 1 : 0, { files: [rel] });
    assert.deepEqual(j.results.filter(r => r.level === 'fail').map(r => r.check), failure ? [failure] : []);
  });
}
