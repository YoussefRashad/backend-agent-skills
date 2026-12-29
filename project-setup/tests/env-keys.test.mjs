import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { main, mergeTemplateText, parseEnvArgs } from '../scripts/env-keys.mjs';
import { classifyEnvTemplate, commentedEnvNames } from '../scripts/lib.mjs';
import { asset, fixture, forbidReads, json, linkDir, linkFile, manifest, put, sha, success, rewritePlan } from './helpers/fixture.mjs';

const template = '.env.example', policy = '.ai/security-paths.json';
const inspect = ['keys', '--template', 'auto'];
const merge = (file = 'names.json', id = 'run-0001') => ['merge', '--template', 'auto', '--keys', file, '--run-id', id];
const begin = '# project-setup:begin id=env-example', end = '# project-setup:end id=env-example';
const names = [{ name: 'NEW', required: true, secret: true, description: 'New', group: 'Auth' }];
const block = `${begin}\n# --- Auth ---\n# New (required, secret)\nNEW=\n${end}\n`;
const initial = 'TOKEN=fixture_value\nPORT=fixture_port\n';
const vault = f => path.join(f.runDir, 'vault/files', template);
const journal = f => path.join(f.runDir, 'journal.json');
const files = { [template]: initial, 'names.json': names };
const envProject = (t, extra = {}) => fixture(t, { ...files, ...extra }, { git: false });
const entry = (name, line, valueState) => ({ name, line, valueState });

function report(r, code) {
  assert.equal(r.code ?? r.exitCode, code, r.stderr || r.stdout);
  assert.equal(r.stderr, '');
  assert.doesNotMatch(r.stdout, /fixture_value|fixture_port|fixture_marker|injected/);
  const data = JSON.parse(r.stdout);
  assert.equal(data.ok, code === 0);
  return data;
}
function call(f, args, error) {
  const r = main(args, { projectRoot: f.root, cwd: f.root });
  const code = !error ? 0 : /_(USAGE|RUN_ID|TEMPLATE_INPUT)$/.test(error) ? 1 :
    /_(PROTECTED|JSON|SCHEMA|POLICY|MARKERS|QUOTE)$/.test(error) ? 3 : 2;
  const data = report(r, code);
  assert.equal(data.code, error);
  return data;
}

test('should emit only automatic selectors when showing CLI usage (R67/C9/commands)', t => {
  const r = report(fixture(t, {}, { git: false }).script('env-keys'), 1);
  assert.equal(r.code, 'ENV_USAGE');
  assert.match(r.error, /keys --template auto/);
  assert.match(r.error, /merge --template auto --keys <file> --run-id <id>/);
  assert.doesNotMatch(r.error, /\.env|--file/);
});

test('should parse automatic selection when options are reordered or implicit (R68/C9/arguments)', () => {
  for (const args of [['keys'], inspect]) {
    assert.deepEqual(parseEnvArgs(args), { command: 'keys', template: 'auto', keysFile: null, runId: null });
  }
  for (const [keysFile, runId] of [['names.json', 'review-1'], ['..\\x\\k.json', 'review1'], ['dir with space/k', 'Run.id_9-x'],
    ['/abs/k', 'a'.repeat(64)], ['-k.json', 'run1']]) {
    const parts = [['--template', 'auto'], ['--keys', keysFile], ['--run-id', runId]];
    for (const order of ['012', '021', '102', '120', '201', '210', '12', '21']) {
      const args = Object.freeze(['merge', ...Array.from(order, i => parts[i]).flat()]);
      const result = parseEnvArgs(args);
      assert.deepEqual(result, { command: 'merge', template: 'auto', keysFile, runId });
      assert.notEqual(parseEnvArgs(args), result);
    }
  }
});

for (const [code, rows] of Object.entries({
  ENV_USAGE: [[], null, ['keys', 1], ...['bogus', 'key', 'keys2', '--template auto keys', '--keys a merge', '--file x keys',
    'keys --bogus', 'keys --template=auto', 'keys --keys=x', 'keys --run-id=x', 'keys --template', 'keys --template --keys x',
    'keys --template auto --template .env', 'keys --keys x', 'keys --run-id valid', 'merge', 'merge --template auto',
    'merge --keys', 'merge --keys x', 'merge --run-id valid', 'merge --keys x --run-id', 'merge --keys --run-id valid',
    'merge --keys x --run-id=review', 'merge --keys x --keys y --run-id valid', 'merge --run-id valid --run-id review',
    'merge --run-id --run-id review'].map(s => s.split(' ')), ['keys', '--template', ''], merge(''), merge('x', '')],
  ENV_TEMPLATE_INPUT: [['keys', '--file', template], ['keys', '--filename'], ['keys', '--file=.env'], ['keys', '--bogus', '--file'],
    ['keys', '--template', '--file'], [...inspect, 'extra'], ['keys', template], ['merge', 'extra'], merge('--file'),
    ...['.env', template, '.env.sample', '.env.template', '.envrc', '.env-prod', 'config/.env.example', '/abs/.env.example',
      'C:\\abs\\.env.example', '../.env.example', '..\\.env.example', '.ENV.EXAMPLE', '.Env.Example',
      'AUTO', 'Auto', 'auto ', ' auto', 'automatic', 'none', 'default', 'fixture_marker'].flatMap(x =>
      [['keys', '--template', x], ['merge', '--template', x, ...merge().slice(3)], ['merge', ...merge().slice(3), '--template', x]])],
  ENV_RUN_ID: ['x', 'abc', 'a b', '..', '../escape', 'a/b', 'a\\b', '.hidden', '-lead', 'a..b', 'x'.repeat(65), 'bad id!', 'semi;colon', 'caf\u00e9-run-1'].map(id => merge('x', id)),
  RUN_ID_RESERVED: [...['review', 'REVIEW', 'Review', 'review.', 'review ', 'review..', 'rEvIeW. .'].map(id => merge('x', id)),
    ...[[], ['bogus'], ['merge', '--file', 'x'], ['keys', '--template', '.env'], ['keys', '--bogus'], ['keys']].map(a => [...a, '--run-id', 'review']),
    ['merge', '--run-id', 'review', '--run-id', 'valid']],
})) {
  test(`should return ${code} before project access when arguments are invalid (R68/C9/arguments)`, t => {
    const f = envProject(t);
    for (const args of rows) {
      assert.throws(() => parseEnvArgs(args), { code }, JSON.stringify(args));
      const data = report(main(args, { projectRoot: f.at('absent') }), 1);
      if (code === 'RUN_ID_RESERVED') assert.match(data.error, /^RUN_ID_RESERVED/);
      else assert.equal(data.code, code);
    }
    const cli = rows.find(a => a?.length && a.every(x => typeof x === 'string'));
    const r = f.script('env-keys', cli, { preload: forbidReads(f, [f.root]) });
    assert.deepEqual(report(r, 1), JSON.parse(main(cli).stdout));
  });
}

test('should inspect only the root template when launched below it (R68/C9/resolution)', t => {
  const other = ['.env.sample', '.env.template', 'nested/.env.example', 'nested/.env.sample'];
  const f = fixture(t, { [template]: 'ROOT=\n', ...Object.fromEntries(other.map(n => [n, 'OTHER=\n'])) });
  const preload = forbidReads(f, other);
  for (const cwd of [f.root, f.at('nested')]) {
    const d = report(f.script('env-keys', inspect, { cwd, preload }), 0);
    assert.deepEqual(d.keys, [entry('ROOT', 1, 'empty')]);
    assert.deepEqual(report(main(inspect, { projectRoot: f.root, cwd }), 0), d);
  }
});

for (const type of ['directory', 'junction', 'file symlink']) {
  const id = type === 'file symlink' ? 'R68/C9/resolution A20' : 'R68/C9/resolution';
  test(`should refuse both commands when the root template is a ${type} (${id})`, t => {
    const f = fixture(t, {}, { git: false });
    if (type === 'directory') fs.mkdirSync(f.at(template));
    else if (type === 'junction') linkDir(f.home, f.at(template));
    else if (!linkFile(t, f, f.write('alternate', 'OTHER=\n'), f.at(template))) return;
    for (const args of [inspect, merge()]) call(f, args, 'ENV_TEMPLATE_PATH');
  });
}

for (const alt of [undefined, '.env.sample', '.env.template', 'nested/.env.example']) {
  test(`should request manual creation when the root template is missing (${alt ?? 'empty'} R68/C9/missing)`, t => {
    const f = fixture(t, { [policy]: '{', 'secrets/input': 'fixture_marker' });
    if (alt) f.write(alt, 'OTHER=\n');
    const preload = forbidReads(f, [policy, 'secrets', ...(alt ? [alt] : [])]);
    for (const args of [inspect, merge(), merge('secrets/input')]) {
      const r = report(f.script('env-keys', args, { preload }), 0);
      assert.equal(r.manualSteps.length, 1);
      assert.match(r.manualSteps[0], /Template missing/);
      const fields = args[0] === 'keys' ? { keys: [], possibleRealSecrets: [] } :
        { changed: false, added: [], commentedOut: [], assignedEmpty: [], existingPossibleRealSecrets: [] };
      assert.deepEqual(r, { ok: true, file: template, exists: false, ...fields, containsValues: false, manualSteps: r.manualSteps });
    }
    call(f, ['keys', '--file', template], 'ENV_TEMPLATE_INPUT');
    assert.ok(!f.exists(template) && !f.exists(f.runDir));
  });
}

for (const eol of ['\n', '\r\n']) {
  test(`should report names and classifications only when values repeat with ${JSON.stringify(eol)} (R93/C9/values)`, t => {
    const input = ['EMPTY=', 'TOKEN=fixture_value', 'PORT=fixture_port', 'PLACE=<fixture_marker>', 'DUP=', 'DUP=fixture_value',
      '# fixture_marker', 'export SERVICE_URL="scheme://user:fixture_marker@example.invalid"', 'Q=""', "S=''", 'X=<REDACTED>'].join(eol);
    const f = fixture(t, { [template]: input });
    const expected = [entry('EMPTY', 1, 'empty'), entry('TOKEN', 2, 'possible-real-secret'), entry('PORT', 3, 'non-placeholder'),
      entry('PLACE', 4, 'placeholder'), entry('DUP', 5, 'empty'), entry('DUP', 6, 'non-placeholder'),
      entry('SERVICE_URL', 8, 'possible-real-secret'), entry('Q', 9, 'empty'), entry('S', 10, 'empty'), entry('X', 11, 'placeholder')];
    const r = report(f.script('env-keys', inspect), 0);
    assert.deepEqual(r.keys, expected);
    assert.deepEqual(r.possibleRealSecrets, ['TOKEN', 'SERVICE_URL']);
    assert.equal(r.containsValues, true);
    assert.equal(r.manualSteps.length, 1);
    assert.doesNotMatch(JSON.stringify(r), /<REDACTED>|example\.invalid/);
    assert.deepEqual(call(f, inspect), r);
    assert.equal(f.get(template), input);
  });
}

for (const [text, state] of [['', null], ['X=""', 'empty'], ['X=<fixture_marker>', 'placeholder'], ['X=<REDACTED>', 'placeholder']]) {
  test(`should distinguish placeholders from empties when inspecting ${JSON.stringify(text)} (R93/C9/values)`, t => {
    const r = call(envProject(t, { [template]: text }), inspect);
    assert.deepEqual(r.keys, state ? [entry('X', 1, state)] : []);
    assert.equal(r.containsValues, state === 'placeholder');
    assert.equal(r.manualSteps.length, Number(r.containsValues));
    assert.deepEqual(r.possibleRealSecrets, []);
  });
}

test('should preserve existing assignments when appending grouped names (R93/C9/merge)', () => {
  const wanted = Object.freeze([Object.freeze(names[0]), { name: 'OLD' }, { name: 'OUT' }, { name: 'NEW', group: 'ignored' },
    { name: 'X' }, { name: 'Y', group: 'Auth' }, { name: 'Z', group: '' }].map(Object.freeze));
  for (const eol of ['\n', '\r\n']) {
    const lines = a => a.join(eol) + eol;
    const prefix = ['OUT=untouched', begin, 'OLD=preserved'];
    const input = lines([...prefix, end, 'TAIL=1']);
    const expected = lines([...prefix, '# --- Auth ---', '# New (required, secret)', 'NEW=', '# (optional, non-secret)', 'Y=',
      '# --- Other ---', '# (optional, non-secret)', 'X=', '# (optional, non-secret)', 'Z=', end, 'TAIL=1']);
    assert.deepEqual(mergeTemplateText(input, wanted), { added: ['NEW', 'X', 'Y', 'Z'], commentedOut: [], assignedEmpty: [], text: expected });
    assert.deepEqual(mergeTemplateText(expected, wanted), { added: [], commentedOut: [], assignedEmpty: [], text: expected });
    const raw = '\uFEFFOUT=\r\nOLD=1\n';
    assert.deepEqual(mergeTemplateText(raw, [{ name: 'OUT' }]), { text: raw, added: [], commentedOut: [], assignedEmpty: [] });
  }
});

test('should reject malformed descriptions before validating markers when merging (R93/C9/merge)', () => {
  const bad = [null, undefined, {}, 'x', 5, true, [null], [[]], ['A'], [5], [{}], ...[5, '', '9BAD', 'A-B', 'A B', 'A=', 'a\nb', ' A', 'A '].map(name => [{ name }])];
  for (const field of ['required', 'secret', 'description', 'group', 'extra', 'Name', 'note']) {
    for (const value of [null, 1, 'a\nb', 'a\rb', 'a\0b']) bad.push([{ name: 'A', [field]: value }]);
  }
  for (const value of [...bad, ...[null, 'x', { name: 'bad name' }].map(row => [{ name: 'A' }, row])]) {
    assert.throws(() => mergeTemplateText(begin, value), { code: 'ENV_KEYS_SCHEMA' });
  }
});

for (const [label, lines] of Object.entries({
  unclosed: [begin], mismatch: [begin, '# project-setup:end id=other'], duplicate: [begin, end, begin, end],
  nested: ['# project-setup:begin id=outer', begin, end, '# project-setup:end id=outer'], stray: [end],
})) {
  test(`should reject malformed markers even without additions when ${label} (R93/C9/merge)`, () => {
    for (const list of [[], names]) assert.throws(() => mergeTemplateText(lines.join('\n'), list), { code: 'ENV_MARKERS' });
  });
}

test('should stage identical bytes on retry and retain the draft when no additions remain (R93/C9/merge)', t => {
  const f = envProject(t);
  const noOp = merge('empty.json');
  f.write('empty.json', [{ name: 'PORT' }]);
  assert.equal(call(f, noOp).changed, false);
  assert.ok(!f.exists(f.runDir));
  fs.mkdirSync(path.dirname(vault(f)), { recursive: true });
  for (const args of [merge(), merge(), noOp]) {
    const r = call(f, args);
    assert.deepEqual(r.added, args === noOp ? [] : ['NEW']);
    assert.equal(r.changed, args !== noOp);
    assert.deepEqual(r.existingPossibleRealSecrets, ['TOKEN']);
    assert.equal(r.containsValues, true);
    assert.equal(r.manualSteps.length, 1);
    assert.equal(f.get(vault(f)), initial + '\n' + block);
    assert.equal(f.get(template), initial);
  }
});

test('should check path then JSON then markers before run existence when merging (R93/C9/merge)', t => {
  const f = envProject(t, { [template]: begin, 'secrets/names': '{', 'bad.json': '{' });
  call(f, merge('secrets/names'), 'ENV_KEYS_PROTECTED');
  call(f, merge('bad.json'), 'ENV_KEYS_JSON');
  call(f, merge(), 'ENV_MARKERS');
  f.write(template, '');
  call(f, merge(), 'ENV_RUN_MISSING');
  assert.ok(!f.exists('.ai'));
});

test('should stage the same additions when ordinary inputs are external or aliased (R93/C9/keys-input)', t => {
  const f = envProject(t);
  const external = put(path.join(f.home, 'names.json'), names);
  linkDir(f.home, f.at('alias'));
  const sources = ['names.json', external, 'alias/names.json'];
  for (const [i, source] of sources.entries()) {
    const id = 'safe-' + i;
    const dir = f.at(`.ai/.run/${id}/vault/files`);
    fs.mkdirSync(dir, { recursive: true });
    assert.deepEqual(call(f, merge(source, id)).added, ['NEW']);
    assert.equal(f.get(path.join(dir, template)), initial + '\n' + block);
  }
});

test('should stage the same additions when the names input is a file symlink (R93/C9/keys-input A20)', t => {
  const f = envProject(t);
  if (!linkFile(t, f, put(path.join(f.home, 'names.json'), names), f.at('linked'))) return;
  fs.mkdirSync(path.dirname(vault(f)), { recursive: true });
  assert.deepEqual(call(f, merge('linked')).added, ['NEW']);
  assert.equal(f.get(vault(f)), initial + '\n' + block);
});

test('should refuse protected spellings and resolved destinations when loading names (R93/C9/keys-input)', t => {
  const f = envProject(t);
  const staged = put(path.join(path.dirname(vault(f)), 'stage.json'), names);
  const outside = put(path.join(f.home, 'secrets/names.json'), names);
  linkDir(path.dirname(staged), f.at('alias'));
  linkDir(path.dirname(outside), f.at('public'));
  for (const source of [template, staged, 'alias/stage.json', outside, 'public/names.json',
    f.write('.env.local', ''), put(path.join(f.home, '.env.keys'), ''), f.write('secrets/input', names)]) {
    call(f, merge(source), 'ENV_KEYS_PROTECTED');
  }
  for (const source of ['missing', f.home]) call(f, merge(source), 'ENV_KEYS_PATH');
  for (const data of ['', '{fixture_marker']) call(f, merge(f.write('bad.json', data)), 'ENV_KEYS_JSON');
  for (const data of [{}, null, [1], [null], ['X'], [{ name: 'X', extra: 'fixture_marker' }], [{ name: '9BAD' }],
    [{ name: 'X', required: 'yes' }], [{ name: 'X', description: 'a\nb' }], [{ name: 'X', group: 'a\0' }], [{ required: true }]]) {
    call(f, merge(f.write('bad.json', data)), 'ENV_KEYS_SCHEMA');
  }
  assert.ok(!f.exists(vault(f)));
});

test('should enforce the union when project and shipped policies disagree (R93/C9/keys-input)', t => {
  const f = envProject(t, { [policy]: { schema: 2, patterns: [{ anchor: 'any', glob: '**/*.private' }],
    projectPatterns: [{ anchor: 'any', glob: '**/local.json' }] } });
  for (const file of ['local.json', path.join(f.home, 'local.json'), '.env.keys']) {
    call(f, merge(f.write(file, names)), 'ENV_KEYS_PROTECTED');
  }
  call(f, merge(), 'ENV_RUN_MISSING');
  for (const bad of ['{fixture_marker', { schema: 99, patterns: [] }, { schema: 2, patterns: 'fixture_marker' }]) {
    f.write(policy, bad);
    call(f, merge(), 'ENV_POLICY');
  }
});

for (const [op, file, error] of [
  ['readFileSync', template, 'ENV_TEMPLATE_IO'], ['readFileSync', 'names.json', 'ENV_KEYS_IO'],
  ['readFileSync', policy, 'ENV_POLICY_IO'], ['renameSync', 'vault', 'ENV_VAULT_IO'],
]) {
  test(`should sanitize ${error} when filesystem access fails (${file === template ? 'R68/C9/resolution' : file === 'vault' ? 'R93/C9/vault' : 'R93/C9/keys-input'})`, t => {
    const f = envProject(t, { [policy]: asset('data/secret-paths.json') });
    fs.mkdirSync(path.dirname(vault(f)), { recursive: true });
    const original = fs[op];
    t.mock.method(fs, op, (...args) => {
      if ((op === 'renameSync' ? args[1] : args[0]) === (file === 'vault' ? vault(f) : f.at(file))) {
        throw Object.assign(new Error('injected'), { code: 'EIO' });
      }
      return original(...args);
    });
    call(f, merge(), error);
    if (file === template) call(f, inspect, error);
    assert.ok(!f.exists(vault(f)));
  });
}

for (const present of [true, false]) {
  test(`should leave user and project permissions untouched when template is ${present ? 'present' : 'missing'} (R93/C9/permissions)`, t => {
    const shared = '.claude/settings.json';
    const f = fixture(t, { [shared]: '{}', [policy]: asset('data/secret-paths.json'), 'names.json': names });
    if (present) f.write(template, 'PORT=\n');
    fs.mkdirSync(path.dirname(vault(f)), { recursive: true });
    const sentinels = ['.claude/settings.json', '.claude/settings.local.json', '.claude.json', '.codex/config.toml', '.codex/AGENTS.md']
      .map(name => put(path.join(f.home, name), 'fixture_marker'));
    const before = fs.readdirSync(f.home, { recursive: true }).sort();
    const preload = forbidReads(f, [f.home, shared]);
    for (const args of [inspect, merge()]) assert.equal(report(f.script('env-keys', args, { preload }), 0).exists, present);
    assert.deepEqual(fs.readdirSync(f.home, { recursive: true }).sort(), before);
    for (const file of sentinels) assert.equal(f.get(file), 'fixture_marker');
    assert.equal(f.get(shared), '{}');
    assert.equal(f.get(policy), asset('data/secret-paths.json'));
  });
}

for (const segment of ['.ai', '.run', 'run-0001', 'vault', 'files', template]) {
  test(`should prevent external staging when ${segment} is linked (R93/C9/vault R93/C9/keys-input)`, t => {
    const f = envProject(t);
    const parts = ['.ai', '.run', f.id, 'vault', 'files', template];
    const i = parts.indexOf(segment);
    const through = path.join(f.home, ...parts.slice(i + 1, -1));
    fs.mkdirSync(through, { recursive: true });
    linkDir(f.home, path.join(f.root, ...parts.slice(0, i + 1)));
    call(f, merge(), i === 0 ? 'ENV_POLICY_IO' : 'ENV_VAULT_PATH');
    assert.ok(!fs.existsSync(path.join(through, template)));
    assert.equal(f.get(template), initial);
  });
}

test('should refuse staging when the output leaf is a directory (R93/C9/vault)', t => {
  const f = envProject(t);
  fs.mkdirSync(vault(f), { recursive: true });
  call(f, merge(), 'ENV_VAULT_PATH');
  assert.deepEqual(fs.readdirSync(vault(f)), []);
});

function staged(t) {
  const f = fixture(t, files);
  f.begin();
  assert.deepEqual(report(f.script('env-keys', merge()), 0).added, ['NEW']);
  assert.equal(f.get(vault(f)), initial + '\n' + block);
  return f;
}

test('should review only names and restore exact bytes when a vault change is rolled back (R93/C9/vault R97/C9/template-boundary)', t => {
  const f = staged(t);
  const expected = [{ target: template, action: 'modify', classification: 'env-template',
    unchanged: 2, added: [entry('NEW', 7, 'empty')], removed: [], commentedOut: [],
    newLines: block.trimEnd().split('\n').slice(1, -1).map((text, i) => ({ line: i + 5, text })) }];
  const preview = report(f.diff(), 0);
  assert.equal(preview.prepared, false);
  assert.deepEqual(preview.files, []);
  assert.deepEqual(preview.vault, expected);
  const plan = report(f.prepare(), 0);
  assert.equal(plan.changed, 1);
  const reviewed = report(f.diff(), 0);
  assert.equal(reviewed.prepared, true);
  assert.equal(reviewed.planSha256, sha(f.get(path.join(f.runDir, 'plan.json'))));
  assert.equal(plan.planSha256, reviewed.planSha256);
  assert.deepEqual(reviewed.vault, expected);
  assert.equal(report(f.commit(plan.planSha256), 0).committed, true);
  assert.equal(f.get(template), initial + '\n' + block);
  assert.equal(report(f.apply('rollback'), 0).complete, true);
  assert.equal(f.get(template), initial);
});

for (const which of ['target', 'vault source']) {
  test(`should refuse commit when the ${which} changes after prepare (R93/C9/vault)`, t => {
    const f = staged(t);
    const plan = report(f.prepare(), 0);
    const target = which === 'target';
    f.write(target ? template : vault(f), 'CHANGED=\n');
    const r = report(f.commit(plan.planSha256), 4);
    assert.equal(r.code, 'APPLY_DRIFT');
    assert.deepEqual(r.drift, [{ target: template, what: target ? 'target changed since prepare' : 'draft changed after prepare (unreviewed content)' }]);
    assert.ok(!f.exists(journal(f)));
    assert.equal(f.get(template), target ? 'CHANGED=\n' : initial);
  });
}

const refused = [
  ['vault', 'docs/.env.sample', 'APPLY_VAULT_TARGET'], ['draft', template, 'APPLY_SECRET_TARGET'],
  ['vault', 'docs/.env.template', 'APPLY_VAULT_TARGET'], ['vault', 'docs/.env.example', 'APPLY_VAULT_TARGET'],
  ['vault', 'config/.env.example', 'APPLY_VAULT_TARGET'], ['vault', '.env.sample', 'APPLY_WRITE_SCOPE'],
  ['vault', 'docs/public.md', 'APPLY_VAULT_TARGET'],
];
if (process.platform === 'win32') refused.push(['vault', '.ENV.EXAMPLE', 'APPLY_VAULT_TARGET']);

for (const [origin, target, code] of refused) {
  test(`should reject ${origin} before reading when targeting ${target} (R97/C9/template-boundary)`, t => {
    const f = fixture(t, { [target]: initial });
    f.begin();
    const src = put(path.join(f.runDir, origin === 'vault' ? 'vault/files' : 'drafts', target), 'A=fixture_marker\n');
    const options = { preload: forbidReads(f, [target, src]) };
    assert.equal(report(f.diff(options), 3).code, code);
    const r = report(f.prepare([], options), 3);
    assert.equal(r.code, 'APPLY_PLAN_REJECTED');
    assert.deepEqual(r.errors.map(e => [e.target, e.code]), [[target, code]]);
    assert.ok(!f.exists(path.join(f.runDir, 'plan.json')));
  });
}

for (const [origin, target, code] of refused.slice(0, 2)) {
  test(`should refuse review and commit when a hash-approved plan contains forbidden ${origin} content (R97/C9/template-boundary)`, t => {
    const f = fixture(t, { [target]: initial });
    f.begin();
    f.draft('docs/ok.md', '# ok\n');
    success(f.prepare());
    const file = path.join(f.runDir, 'plan.json');
    const plan = JSON.parse(f.get(file));
    const source = (origin === 'vault' ? 'vault/files/' : 'drafts/') + target;
    const body = 'A=fixture_marker\n', preRawSha = sha(initial);
    const src = put(path.join(f.runDir, source), body);
    plan.ops.push({ target, origin, source, sourceSha256: sha(body), action: 'modify', preRawSha, eol: '\n',
      linesBefore: null, linesAfter: origin === 'vault' ? null : 1, uncommittedUserChanges: false,
      userContentChange: false, userContentReasons: [] });
    plan.sourceInventory.push({ target, origin });
    plan.inputs.push({ target, preRawSha });
    for (const rows of [plan.ops, plan.inputs, plan.sourceInventory]) rows.sort((a, b) => a.target < b.target ? -1 : 1);
    put(file, plan);
    const options = { preload: forbidReads(f, [target, src]) };
    assert.equal(report(f.diff(options), 3).code, code);
    assert.equal(report(f.commit(sha(json(plan)), options), 3).code, code);
    assert.ok(!f.exists(journal(f)) && !f.exists('docs/ok.md'));
    assert.equal(f.get(target), initial);
  });
}

function inputCommand(f, script, file, options) {
  const args = script === 'env-keys' ? merge(file) :
    ['--run-id', f.id, 'upsert', '--file', 'AGENTS.md', '--id', 'x', '--content', file];
  return f.script(script, args, options);
}

for (const [id, kind, scripts] of [
  ['R34', 'direct', ['blocks']], ['R34', 'external', ['blocks', 'env-keys']],
  ['R35', 'alias', ['blocks', 'env-keys']], ['R35', 'external alias', ['blocks', 'env-keys']],
  ['R35', 'protected directory', ['blocks']],
]) {
  for (const script of scripts) {
    test(`should refuse protected input before opening when ${script} receives a ${kind} path (${id})`, t => {
      const f = fixture(t, { [template]: '' });
      f.begin();
      const outside = kind.includes('external');
      const base = outside ? f.home : f.root;
      const rel = id === 'R34' ? (outside ? '.env.local' : '.env') : 'secrets/input.json';
      const file = put(path.join(base, rel), 'fixture_marker');
      let input = outside ? file : rel;
      if (kind.includes('alias')) {
        linkDir(path.dirname(file), path.join(base, 'ordinary'));
        input = outside ? path.join(base, 'ordinary/input.json') : 'ordinary/input.json';
      }
      const r = report(inputCommand(f, script, input, { preload: forbidReads(f, [input, file]) }), script === 'env-keys' ? 3 : 2);
      if (script === 'env-keys') assert.equal(r.code, 'ENV_KEYS_PROTECTED');
      else assert.match(r.error, /refusing to read a secret-pattern file/);
      assert.deepEqual(fs.readdirSync(path.join(f.runDir, 'drafts')), []);
      assert.ok(!f.exists(vault(f)));
    });
  }
}

test('should require a resolvable path when accepting ordinary block input (R35)', t => {
  const f = fixture(t);
  f.begin();
  const rel = 'notes/block.md';
  assert.match(report(inputCommand(f, 'blocks', rel), 2).error, /cannot be resolved/);
  f.write(rel, 'ordinary\n');
  success(inputCommand(f, 'blocks', rel));
  assert.match(f.get(path.join(f.runDir, 'drafts/AGENTS.md')), /ordinary/);
});

test('should reject a protected block before run lookup when the run is absent (R34)', t => {
  const f = fixture(t, { '.env': '' });
  const r = inputCommand(f, 'blocks', '.env', { preload: forbidReads(f, ['.env']) });
  assert.match(report(r, 2).error, /refusing to read a secret-pattern file/);
  assert.ok(!f.exists(f.runDir));
});

test('should reject a non-template vault target when reviewing a new file without a lock (R97/C9/template-boundary)', t => {
  const f = fixture(t, {}, { git: false });
  fs.mkdirSync(path.join(f.runDir, 'drafts'), { recursive: true });
  const file = put(path.join(f.runDir, 'vault/files/docs/new.md'), 'new');
  const r = f.diff({ preload: forbidReads(f, [file]) });
  assert.equal(report(r, 3).code, 'APPLY_VAULT_TARGET');
  assert.ok(!f.exists('docs/new.md'));
});

test('should rebuild the staged block from the project when a later merge requests different names (R93/C9/merge)', t => {
  const input = 'A=1\r\nB=\r\n';
  const f = envProject(t, { [template]: input });
  fs.mkdirSync(path.dirname(vault(f)), { recursive: true });
  for (const name of ['FIRST', 'SECOND']) {
    f.write('names.json', [{ name }]);
    assert.deepEqual(call(f, merge()).added, [name]);
    const lines = [begin, '# --- Other ---', '# (optional, non-secret)', name + '=', end, ''];
    assert.equal(f.get(vault(f)), input + '\r\n' + lines.join('\r\n'));
    assert.equal(f.get(template), input);
  }
});

test('should reject a protected spelling before opening when its alias points to an ordinary directory (R93/C9/keys-input)', t => {
  const f = fixture(t, files);
  const ordinary = put(path.join(f.home, 'names.json'), names);
  linkDir(f.home, f.at('secrets'));
  const input = 'secrets/names.json';
  const r = f.script('env-keys', merge(input), { preload: forbidReads(f, [ordinary, input, template]) });
  assert.equal(report(r, 3).code, 'ENV_KEYS_PROTECTED');
  assert.ok(!f.exists(vault(f)));
});

test('should reject a nonregular installed policy before reading names when policy lookup is unsafe (R93/C9/keys-input)', t => {
  const f = fixture(t, files);
  linkDir(f.home, f.at(policy));
  const r = f.script('env-keys', merge(), { preload: forbidReads(f, ['names.json', template, policy]) });
  assert.equal(report(r, 2).code, 'ENV_POLICY_IO');
  assert.ok(!f.exists(vault(f)));
});

for (const leaf of ['policy', 'vault']) {
  test(`should refuse a file symlink when the ${leaf} leaf is redirected (R93/C9/keys-input R93/C9/vault A20)`, t => {
    const f = envProject(t);
    const external = put(path.join(f.home, 'original'), asset('data/secret-paths.json'));
    fs.mkdirSync(path.dirname(vault(f)), { recursive: true });
    if (!linkFile(t, f, external, leaf === 'policy' ? f.at(policy) : vault(f))) return;
    call(f, merge(), leaf === 'policy' ? 'ENV_POLICY_IO' : 'ENV_VAULT_PATH');
    assert.equal(f.get(external), asset('data/secret-paths.json'));
  });
}

const inputs = ['blocks', 'env-keys'];
for (const tool of inputs) {
  for (const kind of ['direct', 'spelling', 'destination', 'shipped only']) {
    test(`should refuse input before opening when ${tool} sees ${kind} protection (M2)`, t => {
      const projectPatterns = [{ anchor: 'root', glob: 'restricted/input.json' }];
      const f = fixture(t, { [template]: '', [policy]: { schema: 2, patterns: [], projectPatterns } });
      f.begin();
      const file = f.write((kind === 'shipped only' ? 'secrets' : kind === 'spelling' ? 'public' : 'restricted') + '/input.json', 'fixture_marker');
      let input = file;
      if (kind === 'spelling' || kind === 'destination') {
        const alias = f.at(kind === 'spelling' ? 'restricted' : 'public');
        linkDir(path.dirname(file), alias);
        input = path.join(alias, 'input.json');
      }
      const r = inputCommand(f, tool, input, { preload: forbidReads(f, [input, file]) });
      const j = report(r, tool === 'env-keys' ? 3 : 2);
      if (tool === 'env-keys') assert.equal(j.code, 'ENV_KEYS_PROTECTED');
      else assert.match(j.error, /secret-pattern/);
      assert.deepEqual(fs.readdirSync(path.join(f.runDir, 'drafts')), []);
    });
  }
  for (const place of ['nested', 'external', 'root']) {
    test(`should ${place === 'root' ? 'refuse' : 'accept'} ${place} input when ${tool} sees a root-only basename (M2 anchor)`, t => {
      const projectPatterns = [{ anchor: 'root', glob: 'input.json' }];
      const f = fixture(t, { [template]: '', [policy]: { schema: 2, patterns: [], projectPatterns } });
      f.begin();
      const file = put(path.join(place === 'external' ? f.home : f.at(place === 'root' ? '.' : place), 'input.json'),
        tool === 'env-keys' ? names : []);
      if (place !== 'root') success(inputCommand(f, tool, file));
      else report(inputCommand(f, tool, file, { preload: forbidReads(f, [file]) }), tool === 'env-keys' ? 3 : 2);
    });
  }
  test(`should open only the checked destination when ${tool} resolves a safe alias (M2 once)`, t => {
    const f = fixture(t, { [template]: '', [policy]: JSON.parse(asset('data/secret-paths.json')) });
    f.begin();
    f.write('real/input.json', tool === 'env-keys' ? names : []);
    linkDir(f.at('real'), f.at('alias'));
    const file = f.at('alias/input.json');
    const preload = put(path.join(f.tmp, 'resolve.mjs'), `import fs from 'node:fs';
      const input = ${JSON.stringify(file)};
      let calls = 0;
      const native = fs.realpathSync.native, read = fs.readFileSync;
      fs.realpathSync.native = function(p, ...args) {
        if (p === input && ++calls > 1) process.exit(93);
        return native(p, ...args);
      };
      fs.readFileSync = function(p, ...args) {
        if (p === input) process.exit(91);
        return read(p, ...args);
      };
      process.on('exit', () => { if (calls !== 1) process.exitCode = 93; });`);
    success(inputCommand(f, tool, file, { preload }));
  });
}

// Discover the single new run-level record by its two public digests. The filename and JSON field names are private.
const mergedBytes = initial + '\n' + block;
function binding(f) {
  const candidates = fs.readdirSync(f.runDir, { withFileTypes: true }).filter(d => d.isFile())
    .map(d => path.join(f.runDir, d.name)).filter(p => f.get(p).includes(sha(mergedBytes)));
  assert.equal(candidates.length, 1, 'expected one template record outside vault/files');
  const record = candidates[0];
  assert.ok(f.get(record).includes(sha(initial)));
  assert.doesNotMatch(f.get(record), /fixture_value|fixture_port/);
  return record;
}

function stale(r) {
  const j = report(r, 3);
  assert.deepEqual(j.errors?.map(e => e.code) ?? [j.code], ['APPLY_TEMPLATE_STALE']);
}

for (const phase of ['diff', 'prepare']) {
  for (const change of ['installed edit', 'installed EOL', 'deleted template', 'staged edit', 'staged EOL', 'missing record', 'invalid record', 'wrong installed hash', 'wrong staged hash']) {
    test(`should reject ${phase} when merge is followed by ${change} (M10 stale)`, t => {
      const f = staged(t);
      if (change === 'deleted template') fs.unlinkSync(f.at(template));
      else if (change.startsWith('installed')) f.write(template, change.endsWith('EOL') ? initial.replaceAll('\n', '\r\n') : 'PORT=fixture_marker\n');
      else if (change.startsWith('staged')) put(vault(f), change.endsWith('EOL') ? mergedBytes.replaceAll('\n', '\r\n') : 'ALT=fixture_marker\n');
      else {
        const record = binding(f);
        if (change === 'missing record') fs.unlinkSync(record);
        else if (change === 'invalid record') put(record, '{fixture_marker');
        else put(record, f.get(record).replace(sha(change.includes('installed') ? initial : mergedBytes), sha('wrong')));
      }
      stale(phase === 'prepare' ? f.prepare() : f.diff());
      assert.ok(!f.exists(journal(f)) && !f.exists(path.join(f.runDir, 'plan.json')));
    });
  }
  test(`should reject ${phase} when a template was staged without a merge (M10 absent)`, t => {
    const f = fixture(t, files);
    f.begin();
    put(vault(f), mergedBytes);
    stale(phase === 'prepare' ? f.prepare() : f.diff());
  });
}

test('should bind the exact record bytes when preparing a staged template (M10 digest)', t => {
  const f = staged(t);
  const record = binding(f);
  success(f.prepare());
  assert.ok(f.get(path.join(f.runDir, 'plan.json')).includes(sha(f.get(record))));
});

for (const phase of ['prepared diff', 'commit']) {
  for (const change of ['record removal', 'record whitespace', 'installed EOL', 'staged EOL']) {
    test(`should refuse ${phase} before writes when prepare is followed by ${change} (M10 drift)`, t => {
      const f = staged(t);
      const record = change.startsWith('record') && binding(f);
      const hash = success(f.prepare()).planSha256;
      if (change === 'record removal') fs.unlinkSync(record);
      else if (record) put(record, f.get(record) + '\n');
      else if (change === 'installed EOL') f.write(template, initial.replaceAll('\n', '\r\n'));
      else put(vault(f), mergedBytes.replaceAll('\n', '\r\n'));
      assert.equal(report(phase === 'commit' ? f.commit(hash) : f.diff(), 4).code, 'APPLY_DRIFT');
      assert.ok(!f.exists(journal(f)) && !f.exists('.ai/manifest.json'));
    });
  }
}

test('should use the edited template when a new merge refreshes both hashes (M10 retry)', t => {
  const f = staged(t);
  const record = binding(f);
  const edit = initial + 'LOCAL=\n';
  f.write(template, edit);
  report(f.script('env-keys', merge()), 0);
  assert.ok(f.get(record).includes(sha(edit)) && f.get(record).includes(sha(edit + '\n' + block)));
  success(f.diff());
  success(f.commit(success(f.prepare()).planSha256));
  assert.equal(success(f.script('env-keys', inspect)).keys.some(e => e.name === 'LOCAL'), true);
});

test('should leave the stale draft unusable when a second merge adds nothing after a user edit (M10 restart)', t => {
  const f = staged(t);
  f.write(template, initial + 'NEW=\n');
  const r = f.script('env-keys', merge());
  if (r.code === 0) assert.equal(report(r, 0).changed, false);
  else assert.match(r.stdout, /restart/i);
  stale(f.diff());
  stale(f.prepare());
});

for (const phase of ['prepared diff', 'commit']) {
  for (const side of ['installed', 'staged']) {
    test(`should recheck the ${side} digest when ${phase} receives a rebound operation (M10 rebound)`, t => {
      const f = staged(t);
      success(f.prepare());
      const bytes = (side === 'installed' ? initial : mergedBytes).replaceAll('\n', '\r\n');
      f.write(side === 'installed' ? template : vault(f), bytes);
      const hash = rewritePlan(f, plan => {
        const op = plan.ops.find(o => o.target === template);
        if (side === 'staged') op.sourceSha256 = sha(bytes);
        else {
          op.preRawSha = sha(bytes);
          plan.inputs.find(i => i.target === template).preRawSha = sha(bytes);
        }
      });
      const r = phase === 'commit' ? f.commit(hash) : f.diff();
      assert.equal(report(r, 4).code, 'APPLY_DRIFT');
      assert.ok(!f.exists(journal(f)) && !f.exists('.ai/manifest.json'));
    });
  }
}

test('should refuse creation when a missing template has only a hand-staged copy (M10 missing)', t => {
  const f = fixture(t);
  f.begin();
  put(vault(f), mergedBytes);
  stale(f.diff());
  stale(f.prepare());
  assert.equal(f.exists(template), false);
});

test('should bind what merge read when the installed file changes during staging (M10 race)', t => {
  const f = fixture(t, files);
  f.begin();
  const preload = put(path.join(f.tmp, 'change.mjs'), `import fs from 'node:fs';
    const original = fs.readFileSync;
    fs.readFileSync = function(file, ...args) {
      const data = original(file, ...args);
      if (file === ${JSON.stringify(f.at(template))}) fs.writeFileSync(file, 'LOCAL=fixture_marker\\n');
      return data;
    };`);
  report(f.script('env-keys', merge(), { preload }), 0);
  binding(f);
  stale(f.prepare());
});

for (const [kind, eol] of [['LF', '\n'], ['CRLF', '\r\n'], ['CR', '\r']]) {
  test(`should never report a line inside a quoted value as a name with ${kind} (4.1/quoted)`, t => {
    const lines = ['PORT=', 'PRIVATE_KEY="-----BEGIN FIXTURE-----', 'fixture_valueA=', 'injected=', '-----END FIXTURE-----" # note',
      "PLAIN='one", "fixture_marker=two'", 'TICK=`a', 'fixture_marker=`', 'dashed-name="x', 'fixture_marker=" ',
      'YAML: "x', 'fixture_marker="', 'export ESCAPED="a \\"', 'fixture_marker=\\"', '"', 'EMPTY="', '"',
      'PATH1="C:\\dir\\"', "LOOSE='don't'", 'JOINED="a" "b"', 'NOTE=it\'s "fine', '# OLD="x', 'LAST=', '',
      'NEXT=', '', "'below", "fixture_marker='", 'BARE=', 'plain: x', 'SPLIT="a\u2028b"'];
    const f = envProject(t, { [template]: lines.join(eol) });
    const expected = [entry('PORT', 1, 'empty'), entry('PRIVATE_KEY', 2, 'possible-real-secret'),
      entry('PLAIN', 6, 'non-placeholder'), entry('TICK', 8, 'non-placeholder'), entry('YAML', 12, 'non-placeholder'), entry('ESCAPED', 14, 'non-placeholder'),
      entry('EMPTY', 17, 'empty'), entry('PATH1', 19, 'non-placeholder'), entry('LOOSE', 20, 'non-placeholder'),
      entry('JOINED', 21, 'non-placeholder'), entry('NOTE', 22, 'non-placeholder'), entry('LAST', 24, 'empty'),
      entry('NEXT', 26, 'non-placeholder'), entry('BARE', 30, 'empty'), entry('plain', 31, 'non-placeholder'),
      entry('SPLIT', 32, 'non-placeholder')];
    assert.deepEqual(call(f, inspect).keys, expected);
  });
}

test('should add no second assignment for a name written with a colon (4.1/colon)', () => {
  for (const text of ['NEW: x\n', 'NEW: "first\nlast"\n', 'export NEW:\n"x"\n'])
    assert.deepEqual(mergeTemplateText(text, names), { text, added: [], commentedOut: [], assignedEmpty: [] });
  assert.deepEqual(mergeTemplateText('NEW:x\n', names).added, ['NEW']);
});

test('should see an assignment after a Unicode line separator (4.1/separator)', () => {
  for (const eol of ['\u2028', '\u2029'])
    assert.deepEqual(classifyEnvTemplate(`# note${eol}A="first\nfixture_tail=\nlast"\nNEXT=`).map(x => x.name), ['A', 'NEXT']);
});

test('should refuse a Unicode line separator in a description or group (4.1/separator-input)', () => {
  for (const field of ['description', 'group']) for (const eol of ['\u2028', '\u2029'])
    assert.throws(() => mergeTemplateText('A=\n', [{ name: 'NEW', [field]: `x${eol}PORT=1` }]), { code: 'ENV_KEYS_SCHEMA' });
});

test('should refuse a merge that would write inside a quoted value (4.1/block-in-value)', () => {
  const text = `# project-setup:begin id=env-example\nA="first\n# project-setup:end id=env-example\nlast"\n`;
  assert.throws(() => mergeTemplateText(text, names), { code: 'ENV_MARKERS' });
});

test('should refuse a template when a quoted value never closes (4.1/quote-end)', t => {
  for (const text of ['A=\n"fixture_value\ninjected=\n', 'A="fixture_value\ninjected=\n', "x-y='fixture_value\ninjected=\n", 'A="say \\"fixture_value\ninjected=\n',
    'A="fixture_value\ninjected=\nB="x"\n']) {
    const f = fixture(t, { ...files, [template]: text });
    f.begin();
    assert.equal(call(f, inspect, 'ENV_TEMPLATE_QUOTE').line, 1);
    call(f, merge(), 'ENV_TEMPLATE_QUOTE');
    assert.equal(fs.existsSync(vault(f)), false);
    assert.equal(f.get(template), text);
  }
});

for (const withTodo of [false, true]) {
  test(`should apply an environment-names run that stages ${withTodo ? 'the template and TODO.md' : 'only the template'} (4.1/names-run)`, t => {
    const merged = { ownership: 'merged' };
    const f = fixture(t, { ...files, [template]: 'PORT=\n', 'TODO.md': '- NEW\n',
      '.ai/manifest.json': manifest({ [template]: merged, 'TODO.md': merged }, { mode: 'update' }) });
    f.begin();
    assert.deepEqual(call(f, merge()).added, ['NEW']);
    if (withTodo) f.draft('TODO.md', 'none\n');
    const args = ['--mode', 'update', '--agents', 'claude,codex'];
    const { planSha256, ops } = success(f.prepare(args));
    const targets = [template, ...(withTodo ? ['TODO.md'] : [])];
    assert.deepEqual(ops.map(o => o.target), targets);
    assert.equal(success(f.diff()).planSha256, planSha256);
    assert.deepEqual(success(f.commit(planSha256)).written.map(w => w.target), [...targets, '.ai/manifest.json']);
    assert.equal(f.get(template), 'PORT=\n\n' + block);
    assert.equal(f.get('TODO.md'), withTodo ? 'none\n' : '- NEW\n');
    success(f.script('validate'));
    success(f.script('lock', ['release', '--run-id', f.id]));
  });
}

test('should write a commented-out line when an empty value breaks the application (4.2/commented)', () => {
  const rows = [{ name: 'LIMIT', required: true, commentedOut: true, description: 'Limit' }, { name: 'PLAIN' }];
  const first = mergeTemplateText('A=1\n', rows);
  assert.deepEqual(first.added, ['LIMIT', 'PLAIN']);
  assert.match(first.text, /\n# Limit \(required, non-secret; an empty value breaks the application\)\n# LIMIT=\n# \(optional, non-secret\)\nPLAIN=\n/);
  assert.deepEqual(classifyEnvTemplate(first.text).map(e => e.name), ['A', 'PLAIN']);
  assert.deepEqual([...commentedEnvNames(first.text)], ['LIMIT']);
  // A later run keeps it commented out, also when its row forgets the field, and says so.
  for (const later of [rows, [{ name: 'LIMIT' }, { name: 'LIMIT' }, { name: 'PLAIN' }]])
    assert.deepEqual(mergeTemplateText(first.text, later), { text: first.text, added: [], commentedOut: ['LIMIT'], assignedEmpty: [] });
});

test('should count only a real commented assignment as commented out (4.2/commented-names)', () => {
  for (const line of ['# NEW=', '#NEW=x', '  ## export NEW = 1']) {
    assert.deepEqual([...commentedEnvNames(line + '\n')], ['NEW']);
    assert.deepEqual(mergeTemplateText(line + '\n', names), { text: line + '\n', added: [], commentedOut: ['NEW'], assignedEmpty: [] });
    assert.deepEqual(mergeTemplateText(line + '\nNEW=\n', names).commentedOut, []); // assigned as well
  }
  for (const text of ['# NEW: a note\n', 'OLD=1 # NEW=\n', '# set NEW=1\n', 'A="first\n# NEW=\nlast"\n'])
    assert.deepEqual(mergeTemplateText(text, names).added, ['NEW']);
  assert.throws(() => mergeTemplateText('', [{ name: 'A', commentedOut: 'yes' }]), { code: 'ENV_KEYS_SCHEMA' });
});

test('should refuse a commented-out line that would land inside a quoted value (4.2/commented-in-value)', () => {
  const text = `${begin}\nA="first\n${end}\nlast"\n`;
  assert.throws(() => mergeTemplateText(text, [{ name: 'NEW', commentedOut: true }]), { code: 'ENV_MARKERS' });
});

test('should name an empty assignment that should be commented out (4.2/assigned-empty)', () => {
  const rows = ['EMPTY', 'SET', 'GONE'].map(name => ({ name, commentedOut: true }));
  const r = mergeTemplateText('EMPTY=\nSET=5\nPLAIN=\n', [...rows, { name: 'PLAIN' }]);
  assert.deepEqual([r.added, r.commentedOut, r.assignedEmpty], [['GONE'], [], ['EMPTY']]);
  assert.match(r.text, /^EMPTY=\nSET=5\n/); // the owner changes the line, never the script
  for (const value of ['', '""', "''", ' # note', '#note', '""#note', "'' # note"])
    assert.deepEqual(mergeTemplateText(`EMPTY=${value}\n`, rows.slice(0, 1)).assignedEmpty, ['EMPTY'], value);
  for (const value of ['0', ' x # note', '"# note"', '"\n#x\n"'])
    assert.deepEqual(mergeTemplateText(`EMPTY=${value}\n`, rows.slice(0, 1)).assignedEmpty, [], value);
});

test('should call a value empty when only a plain comment follows the name (4.3.1/comment-only)', t => {
  const state = line => classifyEnvTemplate(line + '\n')[0].valueState;
  for (const line of ['TOKEN=        # required \u2014 private bucket', 'TOKEN= # value', 'TOKEN=# note', 'TOKEN=\t#', 'export TOKEN = # a # b', 'TOKEN: # note', 'PORT= # note',
    'TOKEN= # see https://docs.example.test/v2/authentication', 'TOKEN= # at least sixteencharacters long', 'TOKEN=## note',
    'TOKEN= # same as AWS_S3_PRIVATE_BUCKET_NAME', 'TOKEN= # a base64-encoded-32-byte-value', 'TOKEN= # see https://docs.example.test:8443/@team/help',
    'TOKEN= # see http://localhost:8025?to=qa@example.test', 'TOKEN= # see http://localhost:8025#qa@example.test',
    'TOKEN= # fixture0value0a'])
    assert.equal(state(line), 'empty', line);
  // A value typed behind the sign, or a key inside the comment, is still reported.
  for (const line of ['TOKEN=#fixture', 'TOKEN= #fixture', 'TOKEN= # fixture0value0ab', 'TOKEN= # key_fixturevaluefixture0', 'TOKEN= # was scheme://user:fixture@host.invalid', 'TOKEN=x # note'])
    assert.equal(state(line), 'possible-real-secret', line);
  const long = 'TOKEN= # ' + '0'.repeat(200000);
  const since = Date.now();
  assert.equal(state(long), 'empty');
  assert.ok(Date.now() - since < 2000, 'a long comment takes linear time');
  assert.equal(state('PORT= #5'), 'non-placeholder');
  assert.equal(state('TOKEN="# note"'), 'possible-real-secret');
  const r = call(envProject(t, { [template]: 'PRIVATE_BUCKET=   # required\nPORT= # note\n' }), inspect);
  assert.deepEqual([r.containsValues, r.possibleRealSecrets, r.manualSteps], [false, [], []]);
});

test('should refuse a description that reads like an assignment (4.2/description)', () => {
  for (const description of ['TTL = seconds', 'TTL=5', '# export TTL=x'])
    assert.throws(() => mergeTemplateText('', [{ name: 'NEW', description }]), { code: 'ENV_KEYS_SCHEMA' });
  assert.deepEqual(mergeTemplateText('', [{ name: 'NEW', description: 'use a=b form' }]).added, ['NEW']);
});

test('should report the commented-out names in the command output (4.2/cli)', t => {
  const f = fixture(t, { [template]: '# OFF=\nEMPTY=\n', 'names.json': [{ name: 'OFF' }, { name: 'EMPTY', commentedOut: true }, { name: 'NEW', commentedOut: true }] });
  f.begin();
  const r = report(f.script('env-keys', merge()), 0);
  assert.deepEqual([r.added, r.commentedOut, r.assignedEmpty], [['NEW'], ['OFF'], ['EMPTY']]);
});
