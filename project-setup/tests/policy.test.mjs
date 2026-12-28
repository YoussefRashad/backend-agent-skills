import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { matchesPolicyPath, readSecurityPolicy, parseSecurityPolicy, policyEntryKey,
  validateRepoPath, policyEntriesMayOverlap } from '../assets/tools/security-policy.mjs';
import { globToRegExp, matchesAny, loadEffectivePolicy, isSecretPath } from '../scripts/lib.mjs';
import { checkSecurityPolicy } from '../scripts/schemas.mjs';
import { globsMayOverlap } from '../scripts/globs.mjs';
import { renderSecurityControls as render, CLAUDE_COMMAND_DENY } from '../scripts/render-permissions.mjs';
import { mergeManagedDenies } from '../scripts/merge-claude-settings.mjs';
import * as migration from '../scripts/migrate-security-paths.mjs';
import {
  fixture, started, read, put, asset, sha, json, full, keys, manifest, draftTools, savedTool,
  policyPath as policy, settingsPath as settings, manifestPath as index, prior, prior320, additions, units, runtime,
  success, refused, rejected, merge, staged, runFile, request, journal, records, rewritePlan, forbidReads, tree,
} from './helpers/fixture.mjs';

const root = glob => ({ anchor: 'root', glob });
const any = glob => ({ anchor: 'any', glob });
const spec = (patterns = [], projectPatterns = []) => ({ schema: 2, patterns, projectPatterns });
const shipped = asset('data/secret-paths.json');
const defaults = JSON.parse(shipped);
const anchored = readSecurityPolicy(defaults).policy.patterns;
const deny = 'permissions.deny';
const env = root('env/**');
const cert = root('cert/**');
const readEnv = 'Read(**/.env*)';
const matches = [
  ["A01", "root", "env/**", "env/key",true],
  ["A02", "root", "env/**", "src/env/key",false],
  ["A03", "any", "**/env/**", "env/key",true],
  ["A04", "any", "**/env/**", "src/env/key",true],
  ["A05", "root", "key.pem", "key.pem",true],
  ["A06", "root", "key.pem", "src/key.pem",false],
  ["A07", "any", "**/key.pem", "key.pem",true],
  ["A08", "any", "**/key.pem", "src/key.pem",true],
  ["A09", "root", "env/**", "env",false],
  ["A10", "root", "**", "src/file",true],
  ["W01", "root", "a/*/b", "a/x/b",true],
  ["W02", "root", "a/*/b", "a/x/y/b",false],
  ["W03", "root", "a/*/b", "a/b",false],
  ["W04", "root", "a/**/b", "a/b",true],
  ["W05", "root", "a/**/b", "a/x/y/b",true],
  ["W06", "root", "a/**/b", "x/a/b",false],
  ["W07", "root", "a/**", "a/b/c",true],
  ["W08", "root", "a/**", "a",false],
  ["W09", "root", "a/**/**/b", "a/b",true],
  ["W10", "root", "a/**/**/b", "a/x/y/b",true],
  ["W11", "any", "**/*.pem", ".pem",true],
  ["W12", "any", "**/*.pem", "x/key.pem",true],
  ["W13", "any", "**/*.pem", "x/key.pem.txt",false],
  ["W14", "root", "key?.pem", "key1.pem",true],
  ["W15", "root", "key?.pem", "key.pem",false],
  ["W16", "root", "key?.pem", "key12.pem",false],
  ["W17", "root", "a*b", "ab",true],
  ["W18", "root", "a*b", "a/x/b",false],
  ["W19", "root", "dir/*", "dir/.hidden",true],
  ["W20", "root", "dir/*", "dir/a\nb",true],
  ["W21", "root", "dir/?", "dir/😀",true],
  ["W22", "root", "a+b.(txt)", "a+b.(txt)",true],
  ["W23", "root", "a+b.(txt)", "abXtxt",false],
  ["W24", "root", "a|b", "a|b",true],
  ["W25", "root", "a.$^", "a.$^",true],
  ["W26", "any", "**/**/x", "x",true],
  ["W27", "root", "dir/?", "dir/\r",true],
  ["W28", "root", "dir/*", "dir/a\rb",true],
  ["W29", "root", "dir/?", "dir/ ",true],
  ["W30", "root", "dir/*", "dir/a b",true],
  ["C01", "any", "**/*.PEM", "src/Key.pem",true],
  ["C02", "root", "ENV/**", "env/Key",true],
  ["C03", "root", "ENV/**", "src/env/Key",false],
  ["C04", "root", "É.pem", "é.PEM",true],
  ["C05", "root", "é.pem", "é.pem",false],
  ["C06", "root", "K.pem", "k.pem",true],
  ["C07", "any", "**/secrets/**", "ſecrets/x",false],
  ["C08", "root", "i̇.pem", "İ.PEM",true],
  ["C11", "root", "?.pem", "İ.pem",false],
  ["B01", "any", "**/.env", ".env::$DATA",true],
  ["B02", "any", "**/.env", ".env.",true],
  ["B03", "any", "**/.env", ".env ",true],
  ["B04", "root", "secrets/**", "secrets::$INDEX_ALLOCATION/t",true],
  ["B05", "any", "**/.env", ".env. :$DATA",true],
  ["B06", "root", "notes.txt.", "notes.txt",true],
  ["B07", "root", "notes.txt", "notes.txt.",true],
  ["B08", "root", "secrets/t", "secrets::$INDEX_ALLOCATION/t. ",true],
  ["B09", "root", "foo", ":foo",false],
  ["B12", "root", "secrets/t", "secrets/.../t",false],
  ["E01", "any", "**/.env*", ".env",true],
  ["E02", "any", "**/.env*", ".env.local",true],
  ["E03", "any", "**/.env*", ".envrc",true],
  ["E04", "any", "**/.env*", ".env-prod",true],
  ["E05", "any", "**/.env*", ".env.example",true],
  ["E06", "any", "**/.env*", ".env.sample",true],
  ["E07", "any", "**/.env*", ".env.template",true],
  ["E08", "any", "**/.env*", "src/.envrc",true],
  ["E09", "any", "**/.env*", "src/deep/.env-prod",true],
  ["E10", "any", "**/.env*", "SRC/.ENVRC",true],
  ["E11", "any", "**/.env*", "src/.EnV.ExAmPlE",true],
  ["E12", "any", "**/.env*", "env",false],
  ["E13", "any", "**/.env*", "dotenv",false],
  ["E14", "any", "**/.env*", "x.env",false],
  ["E15", "any", "**/.env*", ".en",false],
  ["E16", "any", "**/.env*", ".envdir/file.txt",false],
  ["E17", "any", "**/.env*", ".env::$DATA",true],
  ["E18", "any", "**/.env*", ".env.",true],
  ["E19", "any", "**/.env*", ".env ",true],
];
const invalid = [
  ["G01", "root", "a**b", "POLICY_GLOBSTAR"],
  ["G02", "root", "key**.pem", "POLICY_GLOBSTAR"],
  ["G03", "root", "**x", "POLICY_GLOBSTAR"],
  ["G04", "root", "x**", "POLICY_GLOBSTAR"],
  ["G05", "root", "***", "POLICY_GLOBSTAR"],
  ["G06", "any", "**/a***b", "POLICY_GLOBSTAR"],
  ["G07", "any", "**/****/x", "POLICY_GLOBSTAR"],
  ["G08", "any", "**/[ab].pem", "POLICY_GLOB_SYNTAX"],
  ["G09", "any", "**/x].pem", "POLICY_GLOB_SYNTAX"],
  ["G10", "any", "**/{a,b}.pem", "POLICY_GLOB_SYNTAX"],
  ["G11", "root", "key\\*.pem", "POLICY_GLOB_SYNTAX"],
  ["G12", "root", "!key.pem", "POLICY_GLOB_SYNTAX"],
  ["G13", "root", "~/key.pem", "POLICY_GLOB_SYNTAX"],
  ["G14", "root", ":(glob)key.pem", "POLICY_GLOB_SYNTAX"],
  ["G15", "root", "@(key).pem", "POLICY_GLOB_SYNTAX"],
  ["G16", "root", "?(key).pem", "POLICY_GLOB_SYNTAX"],
  ["G17", "root", "/key.pem", "POLICY_GLOB_PATH"],
  ["G18", "root", "C:/key.pem", "POLICY_GLOB_PATH"],
  ["G19", "root", "C:key.pem", "POLICY_GLOB_PATH"],
  ["G20", "root", "./key.pem", "POLICY_GLOB_PATH"],
  ["G21", "root", "a/../key.pem", "POLICY_GLOB_PATH"],
  ["G22", "root", "a//key.pem", "POLICY_GLOB_PATH"],
  ["G23", "root", "a/", "POLICY_GLOB_PATH"],
  ["G24", "any", "key.pem", "POLICY_ANCHOR_ANY"],
  ["G25", "root", "**/key.pem", "POLICY_ANCHOR_ROOT"],
  ["G26", "root", "key*(1).pem", "POLICY_GLOB_SYNTAX"],
  ["G27", "root", "a/+(b)", "POLICY_GLOB_SYNTAX"],
];

const families = { A: 'R44/C1/anchors', W: 'R74/C1/corpus', B: 'R74/C1/case', C: 'R74/C1/case', E: 'R97/C1/environment-names' };

function checkControls(out, entries) {
  const rules = entries.map(e => `Read(${e.anchor === 'root' ? '/' : ''}${e.glob})`);
  assert.deepEqual(out.claude.readDeny, rules);
  assert.deepEqual(out.claude.commandDeny, CLAUDE_COMMAND_DENY);
  assert.deepEqual(out.claude.permissionsDeny, [...rules, ...CLAUDE_COMMAND_DENY]);
  assert.deepEqual(out.gitPathspecExcludes, entries.map(e => ':(exclude,glob,icase)' + e.glob));
  const sections = out.codexSnippet.split('.filesystem.":workspace_roots"]\n');
  assert.equal(sections.length, 3);
  for (const section of sections.slice(1))
    assert.deepEqual(section.split('\n').slice(0, entries.length), entries.map(e => JSON.stringify(e.glob) + ' = "deny"'));
}

for (const [id, anchor, glob, file, expected] of matches) {
  test(`should ${expected ? 'match' : 'exclude'} ${id} when applied in either collection (${families[id[0]]} R74/C3/rendering)`, () => {
    const entry = { anchor, glob };
    for (const p of [spec([entry]), spec([], [entry])]) {
      assert.equal(matchesPolicyPath(file, p), expected);
      assert.equal(isSecretPath(file, p), expected);
      assert.equal(policyEntryKey(entry), JSON.stringify([anchor, glob.toLowerCase()]));
      checkControls(render(p), [entry]);
    }
  });
}
for (const [id, anchor, glob, code] of invalid) {
  test(`should reject ${id} when validating a standalone or indexed glob (R45/C1/grammar R74/C3/rendering)`, () => {
    const bad = { anchor, glob };
    assert.throws(() => policyEntryKey(bad), { code });
    assert.throws(() => policyEntriesMayOverlap(bad, env), { code });
    assert.throws(() => policyEntriesMayOverlap(env, bad), { code });
    for (const field of ['patterns', 'projectPatterns']) {
      const p = { ...spec(), [field]: [env, bad] };
      assert.throws(() => render(p), e => e.code === code && e.message.includes(field + '[1]'));
      assert.throws(() => matchesPolicyPath('env/a', p), { code });
    }
  });
}

test('should finish a long non-match when wildcards repeat (R74/C1/corpus)', t => {
  const f = fixture(t, {}, { git: false });
  const url = new URL('../assets/tools/security-policy.mjs', import.meta.url);
  const r = f.node(['--input-type=module', '-e', `import { matchesPolicyPath } from '${url}';
    console.log(matchesPolicyPath('a'.repeat(8192), ${JSON.stringify(spec([root('*a*a*a*a*a*a*a*a*b')]))}));`]);
  assert.equal(success(r), false);
});

test('should reject malformed policy data in reader order when fields are missing or inconsistent (R45/C1/schema)', () => {
  for (const [code, values] of [
    ['POLICY_ROOT', [undefined, null, [], 1, new Date(), new Map(), Object.create({}), new Proxy({}, {})]],
    ['POLICY_SCHEMA', [{}, ...[0, 3, '2', null].map(schema => ({ schema }))]],
    ['POLICY_PATTERNS', [{ schema: 2 }, spec(null), spec({}), spec('x')]],
    ['POLICY_PROJECT_PATTERNS', [{ schema: 2, patterns: [] }, spec([], null), spec([], 'x'), spec([], {})]],
    ['POLICY_ENTRY', [spec([null]), spec([[]]), spec(['x'])]],
    ['POLICY_GLOB', [spec([{}]), spec([root('')]), spec([root(3)]), spec([root(null)])]],
    ['POLICY_ANCHOR', [spec([{ glob: 'a' }]), ...['', 'Root', null, 1].map(anchor => spec([{ anchor, glob: 'a' }]))]],
  ]) for (const value of values) {
    assert.throws(() => readSecurityPolicy(value), e => {
      assert.deepEqual(checkSecurityPolicy(value), [e.message]);
      return e.code === code;
    });
  }
  assert.deepEqual(checkSecurityPolicy(spec()), []);
  assert.equal(matchesPolicyPath('x', spec()), false);
  assert.throws(() => parseSecurityPolicy(1), { code: 'POLICY_TEXT' });
  for (const text of ['', '{', '{"x":1,}', '\uFEFF\uFEFF' + json(spec())])
    assert.throws(() => parseSecurityPolicy(text), { code: 'POLICY_JSON' });
  assert.deepEqual(parseSecurityPolicy('\uFEFF' + json(spec())), readSecurityPolicy(spec()));
});

test('should copy JSON data without invoking user code when reading metadata (R45/C1/schema)', () => {
  const cycle = {};
  cycle.self = cycle;
  const trap = () => assert.fail('user code executed');
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  for (const extra of [cycle, undefined, 1n, NaN, Infinity, trap, Symbol(), new Date(), new Map(), Object.create({}),
    new Proxy({}, { ownKeys: trap }), revoked.proxy, { [Symbol()]: 1 }, Object.defineProperty({}, 'hidden', { value: 1 }),
    Object.defineProperty({}, 'x', { get: trap }), Array(1), Object.assign([], { extra: 1 }),
    Object.defineProperty([], '0', { get: trap }), Object.setPrototypeOf([], {}), { toJSON: trap }])
    assert.throws(() => readSecurityPolicy({ ...spec(), extra }), { code: 'POLICY_VALUE' });
  const shared = Object.freeze(JSON.parse('{"__proto__":{"x":1}}'));
  const value = Object.assign(Object.create(null), spec(), { x: shared, y: shared, z: Object.setPrototypeOf([1], null) });
  const result = readSecurityPolicy(Object.freeze(value)).policy;
  assert.deepEqual(result.x, shared);
  assert.notEqual(result.x, result.y);
  assert.equal(Object.getPrototypeOf(result.x), Object.prototype);
  assert.deepEqual(result.z, [1]);
});

test('should infer anchors without writing when reading a schema 1 policy (R78/C1/legacy-adapter V2/C1/source-helpers)', t => {
  const old = { schema: 1, patterns: [{ glob: 'Env/**' }, { glob: '**/*.pem' }], extension: [1] };
  const f = fixture(t, { [policy]: old });
  const snapshot = loadEffectivePolicy(f.root);
  assert.equal(snapshot.sourceSchema, 1);
  assert.deepEqual(snapshot.policy, { ...spec([root('Env/**'), any('**/*.pem')]), extension: [1] });
  assert.deepEqual(snapshot.effectivePatterns.map(e => e.glob), ['env/**', '**/*.pem']);
  assert.equal(f.get(policy), json(old));
  assert.throws(() => readSecurityPolicy({ schema: 1, patterns: [root('**/x')] }), { code: 'POLICY_LEGACY_ANCHOR' });
  assert.throws(() => isSecretPath('a', {}), { code: 'POLICY_SCHEMA' });
});

test('should retain source locations and first spelling when identities repeat (R74/C1/deduplication R44/C3/anchors)', () => {
  const first = root('Env/**');
  const p = spec([first, cert, env], [env, any('**/Env/**')]);
  const result = readSecurityPolicy(p);
  assert.deepEqual(result.effectivePatterns[0], { ...env, sources: [
    { collection: 'patterns', index: 0 }, { collection: 'patterns', index: 2 }, { collection: 'projectPatterns', index: 0 }] });
  assert.deepEqual(result.policy, p);
  checkControls(render(p), [first, cert, any('**/Env/**')]);
  checkControls(render(spec([env], [first])), [env]);
  checkControls(render(spec()), []);
  assert.equal(matchesPolicyPath('x/env/a', p), true);
  assert.equal(matchesPolicyPath('x/env/a', spec([env])), false);
  assert.throws(() => readSecurityPolicy(spec([first, any('Env/**')])), { code: 'POLICY_ANCHOR_ANY' });
});

test('should preserve exact path spelling when structural validation succeeds (R75/C1/path-validation)', () => {
  for (const name of [' name ', 'a./b ', 'a/CON', 'docs/#x', 'a/b::$DATA', 'r\u00e9sum\u00e9.md'])
    assert.equal(validateRepoPath(name), name);
  for (const [code, names] of [['TYPE', [null, '', 1]], ['NUL', ['a\0b']], ['ABSOLUTE', ['/a', '\\a', 'C:a', 'Z:/a']],
    ['CANONICAL', ['a\\b', './a', 'a/.', 'a/../b', '../a', 'a//b', 'a/']]]) for (const name of names) {
    assert.throws(() => validateRepoPath(name), { code: 'POLICY_PATH_' + code });
    assert.equal(isSecretPath(name, spec()), true);
  }
});

test('should defer ambiguous exceptions when overlap cannot be excluded (V2/C1/exception-overlap)', () => {
  for (const [left, right, expected] of [
    [env, root('docs/*.md'), false], [any('**/.env'), root('docs/r\u00e9sum\u00e9.md'), false],
    [any('**/\u{1f600}.pem'), any('**/?.pem'), true], [any('**/.env'), any('**/.env::$DATA'), true],
    [any('**/*.pem'), any('**/a.txt.'), false], [root('a/**'), root('a'), false],
  ]) {
    assert.equal(policyEntriesMayOverlap(left, right), expected);
    assert.equal(policyEntriesMayOverlap(right, left), expected);
  }
  for (const exception of ['!~/public/*', '!//public/*', '!a**b', '!a***b', '', null])
    assert.equal(globsMayOverlap('**/*.pem', exception), true);
  for (const [rule, exc, expected] of [['/env/**', '!env', true], ['**/key.pem', '!key.pem.', true],
    ['**/.env', '!.env::$DATA', true], ['**/.env', '!README.md', false], ['**/*.pem', '!a.txt.', false],
    ['a**b', '!docs/README.md', true], ['**/\u{1f600}.pem', '!?.pem', true], ['**/secrets/**', '!README.md', true]])
    assert.equal(globsMayOverlap(rule, exc), expected);
});

test('should render installed project protections when the project is specified (R47/C3/project-controls)', t => {
  const f = fixture(t);
  const cli = (...args) => f.script('render-permissions', [...args, '--project', f.root]);
  assert.deepEqual(success(cli()), { ok: true, source: 'data/secret-paths.json', ...render(defaults) });
  const p = spec([any('**/.env*')], [env, cert]);
  f.write(policy, p);
  const out = success(cli('json'));
  assert.equal(out.source, policy);
  checkControls(out, [...p.patterns, env, cert]);
  assert.equal(cli('codex-snippet').stdout, out.codexSnippet);
  assert.equal(cli('pathspec').stdout, out.gitPathspecExcludes.join('\n') + '\n');
  f.write(policy, '{');
  refused(cli(), 3, 'POLICY_JSON');
  fs.unlinkSync(f.at(policy));
  fs.mkdirSync(f.at(policy));
  refused(cli(), 2, 'POLICY_IO');
  for (const args of [['json', 'json'], ['bad'], ['--project']]) refused(cli(...args), 1, 'RENDER_USAGE');
});

test('should enforce the scan-depth boundary when rendering both profiles (R74/C3/rendering)', () => {
  for (const depth of [0, 101, 1.1, '6', null])
    assert.throws(() => render({ ...spec(), codexGlobScanMaxDepth: depth }), { code: 'RENDER_DEPTH' });
  for (const depth of [1, 100])
    assert.equal(render({ ...spec(), codexGlobScanMaxDepth: depth }).codexSnippet.split('glob_scan_max_depth = ' + depth).length, 3);
});

test('should render root and environment protections when using shipped defaults (R97/C3/environment-controls)', t => {
  const out = success(fixture(t).script('render-permissions'));
  checkControls(out, anchored);
  for (const glob of ['**/.env*', '**/*.cert', '**/.htpasswd', 'env/**', 'cert/**'])
    assert.ok(anchored.some(e => e.glob === glob));
  for (const glob of ['**/.env', '**/.env.*']) assert.ok(!anchored.some(e => e.glob === glob));
  for (const [id, , , file, expected] of matches.filter(r => r[0].startsWith('E')))
    assert.equal(matchesPolicyPath(file, defaults), id === 'E16' || expected, file);
});

const old = any('**/.env');
const policyDraft = 'drafts/' + policy, settingsDraft = 'drafts/' + settings;
const inputs = 'transaction-inputs.json', managed = 'managed-keys.json', metadata = 'manifest-metadata.json';
const override = '--override-user-exceptions';
const snippet = p => sha(render(p).codexSnippet);
const denies = p => render(p).claude.permissionsDeny;
const config = deny => ({ permissions: { deny } });
const toolPaths = Object.keys(runtime);
const recorded = (patterns, omissions, schema = 2) => keys({ schema, patterns }, omissions && { patterns: omissions });
function additionsFor(text) {
  const existing = JSON.parse(text).patterns;
  return anchored.filter(e => !existing.some(x => x.glob === e.glob));
}
const added320 = additionsFor(prior320);

test('should append only absent identities in shipped order and keep both anchors (A10.A)', () => {
  const extra = any('**/env/**'), a = root('a'), b = root('b');
  const local = { ...old, note: 'custom' };
  const before = { ...spec([local, old, extra], [root('B'), cert]), extension: [1] };
  const removed = root('removed');
  const record = recorded([local, old, extra, a, removed], [root('CERT/**'), root('SKIP'), any('**/tail'), root('env/*')]);
  const input = { policy: json(before), record, shipped: json(spec([env, root('skip'), a, old, b, removed, root('tail')])) };
  const copy = structuredClone(input);
  const out = migration.addShippedEntries(input);
  assert.deepEqual(input, copy);
  assert.deepEqual(JSON.parse(out.policy), { ...before, patterns: [...before.patterns, env, root('tail')] });
  assert.deepEqual({ ...out, policy: null }, { policy: null, added: [env, root('tail')], omitted: [root('skip')],
    ownerDeleted: [a, removed], coveredByProject: [b], edited: true });
});

for (const [label, text, record, edited] of [
  ['new', null, null, false],
  ['normalized full', prior320.replace(/\r?\n/g, '\r\n').trimEnd(), full(prior320), false],
  ['arbitrary matching full', json(spec([old])), full(json(spec([old]))), false],
  ['edited full', prior320, full(shipped), true],
  ['merged', prior320, { ownership: 'merged' }, true],
  ['blocks', prior320, { ownership: 'blocks', blocks: {} }, true],
  ['unrecorded', prior320, null, true],
  ['legacy keys', prior320, recorded(parseSecurityPolicy(prior320).policy.patterns, null, 1), false],
  ['current keys', json(spec(anchored)), recorded(anchored), false],
  ['reordered keys', json(spec(anchored.toReversed())), recorded(anchored), true],
  ['changed note', json(spec(anchored.with(0, { ...anchored[0], note: 'local' }))), recorded(anchored), true],
  ['owner field and project', json({ ...spec(anchored, [old]), owner: 1 }), recorded(anchored), false],
]) {
  test('should compute the exact additions and edit state for ' + label + ' (A10.A)', () => {
    const input = { policy: text, record, shipped };
    const out = migration.addShippedEntries(input);
    const added = text === null ? anchored : additionsFor(text);
    assert.deepEqual(out.added, added);
    assert.equal(out.edited, edited);
    if (text === null || !added.length) assert.equal(out.policy, text ?? shipped);
    else {
      const expected = JSON.parse(text);
      expected.patterns.push(...added);
      assert.deepEqual(JSON.parse(out.policy), expected);
    }
  });
}

const before320 = JSON.parse(prior320), legacy = parseSecurityPolicy(prior320).policy.patterns;
const owner = any('**/env/**');
for (const [label, before, record, approval] of [
  ['creation', null, null, false],
  ['schema 1 keys', before320, recorded(legacy, null, 1), false],
  ['schema 2 keys', spec(legacy), recorded(legacy), false],
  ['edited full', before320, full(shipped), true],
  ['merged', before320, { ownership: 'merged' }, true],
  ['blocks', before320, { ownership: 'blocks', blocks: {} }, true],
  ['unrecorded', before320, null, true],
  ['owner additions', { ...spec([...legacy, owner], [added320[0]]), custom: ['x'] }, recorded(legacy), true],
  ['owner deletion', spec(legacy.slice(1)), recorded(legacy, [added320[0]]), true],
  ['owner reorder', spec(legacy.toReversed()), recorded(legacy), true],
]) {
  test('should commit only the computed update for ' + label + ' (A10.A/C2)', t => {
    const f = started(t, { ...runtime, ...(before && { [policy]: before }), ...(record && { [index]: manifest({ [policy]: record }) }) });
    success(merge(f));
    const added = before?.projectPatterns?.length || record?.omissions ? added320.slice(1) : added320;
    const expected = before ? { ...before, patterns: [...before.patterns, ...added] } : defaults;
    assert.ok(f.exists(runFile(f, policyDraft)), 'expected a policy draft');
    assert.deepEqual(staged(f, policyDraft), expected);
    assert.deepEqual(staged(f, settingsDraft).permissions.deny, denies(expected));
    if (approval) rejected(f.prepare(), 'APPLY_APPROVAL_REQUIRED', policy);
    else rejected(f.prepareApproved([policy]), 'APPLY_APPROVAL_UNRELATED', policy);
    const preview = success(f.diff());
    const p = success(approval ? f.prepareApproved([policy]) : f.prepare());
    assert.equal(Object.hasOwn(staged(f, 'plan.json'), 'security'), false);
    assert.equal(f.exists(runFile(f, 'security-decisions.json')), false);
    assert.ok(preview.security);
    assert.deepEqual(success(f.diff()).security, preview.security);
    success(f.commit(p.planSha256));
    assert.deepEqual(JSON.parse(f.get(policy)), expected);
    const result = !before || record?.ownership === 'full' ? full(f.get(policy))
      : record?.ownership === 'keys' ? { ...record, managed: { ...record.managed, patterns: [...legacy, ...added] } }
      : record ?? { ownership: 'merged' };
    assert.deepEqual(records(f)[policy], result);
    assert.equal(JSON.parse(f.get(index)).codexSnippetSha256, snippet(expected));
  });
}

test('should remember a deleted deny even with override and keep retired rules (A10.B1)', () => {
  const retired = 'Read(retired)', owned = [retired, readEnv];
  for (const overrideUserExceptions of [true, false]) {
    const r = mergeDenies([retired], owned, { overrideUserExceptions });
    assert.deepEqual(r.settings.permissions.deny, [retired, ...denies(defaults).filter(d => d !== readEnv)]);
    assert.deepEqual(r.managed[deny], [...owned, ...r.report.added]);
    assert.deepEqual(r.report.ownerDeleted, [readEnv]);
  }
});

const mergeDenies = (list, owned, changes = {}) => mergeManagedDenies({
  policy: defaults, settings: { permissions: { deny: list } }, managed: { [deny]: owned },
  omissions: {}, overrideUserExceptions: false, ...changes,
});

test('should leave identical user rules unowned when merging desired denies (R52/C3/user-denies)', () => {
  const list = [readEnv, readEnv, ...render(defaults).claude.permissionsDeny.slice(1)];
  const r = mergeDenies(list, []);
  assert.deepEqual(r.settings.permissions.deny, list);
  assert.deepEqual(r.report.added, []);
  assert.deepEqual(r.managed[deny], []);
  assert.deepEqual(r.report.alreadyCovered, list.slice(1));
  const omissions = { 'permissions.allow': ['a'], [deny]: [env] };
  const skipped = mergeDenies([], [], { omissions });
  assert.deepEqual(skipped.omissions, omissions);
  assert.ok(!skipped.report.added.includes('Read(/env/**)'));
  for (const permissions of [null, [], { deny: 'x' }, { allow: [1] }])
    assert.throws(() => mergeDenies([], [], { settings: { permissions } }), { code: 'DENY_SETTINGS' });
});

// C4 names the lists but leaves the policy container and the count labels open.
function checkSummary(security, expected) {
  assert.ok(security);
  const summary = [security, ...Object.values(security)].find(o => Array.isArray(o?.coveredByProject));
  assert.ok(summary, json(security));
  for (const key of ['added', 'ownerDeleted', 'omitted', 'coveredByProject'])
    assert.deepEqual(summary[key], expected[key] ?? []);
  assert.ok(Object.entries(summary).some(([key, value]) => /unchanged/i.test(key) && value === expected.unchanged));
}

// Reviews may abbreviate a proven prefix, but the saved plan needs the complete lists.
function checkPrefix(value, before, added) {
  const values = Object.values(value);
  assert.ok(!Array.isArray(value) && values.length <= 2);
  assert.ok(values.includes(before.length) || values.includes(before.length + added.length));
  assert.deepEqual(values.find(Array.isArray) ?? [], added);
}

test('should show the exact exceptions and only the appended metadata in both reviews (A10.C4)', t => {
  const [omit, covered, ...added] = added320;
  const p = spec(legacy.slice(1), [covered]);
  const list = denies(p);
  const f = started(t, { ...runtime, [policy]: p, [settings]: config(list),
    [index]: manifest({ [policy]: recorded(legacy, [omit]), [settings]: keys({ [deny]: list, heldBack: [] }) }) });
  success(merge(f));
  const preview = success(f.diff());
  checkSummary(preview.security, { added, omitted: [omit], ownerDeleted: [legacy[0]], coveredByProject: [covered],
    unchanged: legacy.length - 1 });
  const plan = success(f.prepareApproved([policy]));
  const review = success(f.diff());
  assert.deepEqual(review.security, preview.security);
  for (const [target, key, before, extra] of [[policy, 'patterns', legacy, added],
    [settings, deny, list, added.map(e => 'Read(' + e.glob + ')')]]) {
    const op = review.metadataOps.find(o => o.target === target);
    checkPrefix(preview.metadataRequests.managedKeys[target][key], before, extra);
    checkPrefix(op.before.managed[key], before, []);
    checkPrefix(op.after.managed[key], before, extra);
    assert.deepEqual(staged(f, 'plan.json').manifestAfter.files[target].managed[key], [...before, ...extra]);
  }
  success(f.commit(plan.planSha256));
});

const current = denies(defaults);
const matching = keys({ [deny]: current, heldBack: [] });
const stable = { ...runtime, [policy]: shipped, [settings]: config(current) };
const currentManifest = (record = full(shipped), extra = {}) => manifest({
  ...(record && { [policy]: record }), [settings]: matching, ...extra,
}, { codexSnippetSha256: snippet(defaults) });

for (const record of [full('owner changed the policy'), null]) {
  test('should keep unchanged policy bytes and ' + (record ? 'the old full record' : 'no record') + ' (A10.A5)', t => {
    const f = started(t, { ...stable, [index]: currentManifest(record) });
    success(merge(f));
    assert.equal(f.exists(runFile(f, policyDraft)), false);
    f.draft('TODO.md', 'updated\n');
    success(f.commit(success(f.prepare()).planSha256));
    assert.equal(f.get(policy), shipped);
    assert.deepEqual(records(f)[policy], record ?? undefined);
  });
}

for (const hasRecord of [true, false]) {
  test('should bind unchanged settings with record ' + hasRecord + ' across retries (A10.B2)', t => {
    const text = JSON.stringify(config(current)) + '  \r\n';
    const m = currentManifest();
    if (!hasRecord) delete m.files[settings];
    const f = started(t, { ...stable, [settings]: text, [index]: m });
    success(merge(f));
    const first = tree(f.runDir);
    success(merge(f));
    assert.deepEqual(tree(f.runDir), first);
    assert.equal(f.exists(runFile(f, settingsDraft)), !hasRecord);
    if (hasRecord) {
      assert.ok(f.exists(runFile(f, inputs)), 'missing settings binding');
      assert.deepEqual(staged(f, inputs), [settings]);
    } else {
      assert.equal(read(runFile(f, settingsDraft)), text);
      rejected(f.prepare(), 'APPLY_APPROVAL_REQUIRED', settings);
    }
    assert.equal(staged(f, metadata).codexSnippetSha256, snippet(defaults));
    const plan = success(hasRecord ? f.prepare() : f.prepareApproved([settings]));
    assert.equal(success(f.commit(plan.planSha256)).committed, !hasRecord);
    assert.equal(f.get(settings), text);
    assert.deepEqual(records(f)[settings].managed[deny], hasRecord ? current : []);
  });
}

test('should recreate every recorded deny only when settings are absent (A10.B1)', t => {
  const f = started(t, { ...runtime, [policy]: shipped, [index]: currentManifest() });
  success(merge(f));
  assert.deepEqual(staged(f, settingsDraft).permissions.deny, current);
  rejected(f.prepare(), 'APPLY_APPROVAL_REQUIRED', settings);
  success(f.commit(success(f.prepareApproved([settings])).planSha256));
  assert.deepEqual(JSON.parse(f.get(settings)).permissions.deny, current);
});

test('should bind only undrafted tools even without a policy change and preserve unrelated requests (A10.B2)', t => {
  const f = started(t, { ...stable, [index]: currentManifest() });
  f.draft(toolPaths[0], runtime[toolPaths[0]]);
  request(f, inputs, ['TODO.md']);
  request(f, managed, { [settings]: { 'permissions.allow': ['a'] } });
  request(f, 'ownership.json', { 'TODO.md': 'merged' });
  for (let i = 0; i < 2; i++) {
    success(merge(f));
    assert.deepEqual(staged(f, inputs).sort(), ['TODO.md', settings, ...toolPaths.slice(1)].sort());
    assert.equal(staged(f, 'ownership.json')['TODO.md'], 'merged');
    assert.deepEqual(staged(f, managed)[settings]['permissions.allow'], ['a']);
  }
});

function conflict(f, ...args) {
  const before = tree(f.root);
  const r = merge(f, ...args);
  assert.deepEqual(tree(f.root), before);
  refused(r, 3);
  assert.match(r.stdout + r.stderr, /MIGRATION_DRAFT_CONFLICT/);
}

for (const target of [policy, settings]) for (const needed of [true, false]) {
  test('should refuse a foreign ' + target + ' draft with change needed ' + needed + ' (A10.B3)', t => {
    const f = started(t, needed ? runtime : { ...stable, [index]: currentManifest() });
    if (target === settings && needed) success(merge(f));
    f.draft(target, target === policy ? json(defaults) + ' ' : { ...config(current), local: 1 });
    conflict(f);
    conflict(f, override);
  });
}

test('should resume after every completed file write with identical draft and request bytes (A10.B3)', t => {
  const files = { ...runtime, [policy]: prior320, [index]: manifest({ [policy]: recorded(legacy, null, 1) }) };
  const base = started(t, files);
  success(merge(base));
  const expected = tree(base.runDir);
  const names = fs.readdirSync(base.runDir, { recursive: true }).filter(name => fs.statSync(runFile(base, name)).isFile());
  for (const name of names) {
    const f = started(t, files);
    const preload = f.write('../interrupt.cjs', "const fs = require('node:fs'), rename = fs.renameSync;" +
      "fs.renameSync = (a,b) => { rename(a,b); if (b === " + JSON.stringify(runFile(f, name)) +
      ") throw Object.assign(Error('injected'), { code: 'EIO' }); };");
    refused(f.script('merge-claude-settings', ['--run-id', f.id], { preload }), 2);
    assert.equal(read(runFile(f, name)), read(runFile(base, name)));
    success(merge(f));
    assert.deepEqual(tree(f.runDir), expected);
  }
  for (const file of [policyDraft, settingsDraft, inputs, managed, metadata]) assert.ok(base.exists(runFile(base, file)), file);
});

test('should refuse corrupt inputs without any writes (A10.B4)', t => {
  const f = started(t, { [policy]: prior });
  for (const [target, bad] of [
    [index, ['null', '{', manifest({}, { schema: 4 }), ...[{}, { sha256: 'bad' }].map(x => manifest({ [policy]: { ownership: 'full', ...x } }))]],
    [policy, ['{', 'null', { schema: 5, patterns: [] }]],
    [settings, ['{', null, ...[{ deny: [false] }, { ask: 'Read' }, { additionalDirectories: [1] }].map(permissions => ({ permissions }))]],
  ]) {
    for (const value of bad) {
      f.write(target, value);
      const before = tree(f.root);
      const r = merge(f);
      refused(r, 3);
      if (target === index) assert.match(r.json.error, /MANIFEST_INVALID/);
      if (target === settings && value?.permissions) assert.equal(r.json.error, 'DENY_SETTINGS: settings permissions must contain string arrays');
      assert.deepEqual(tree(f.root), before);
    }
    fs.unlinkSync(f.at(target));
  }
});

test('should defer declined settings and dependent files in a fresh documents-only run (A10)', t => {
  const f = previous(t, { ...runtime, [settings]: {} });
  const snapshot = () => [policy, settings, ...toolPaths].map(p => f.get(p));
  const before = snapshot();
  draftTools(f);
  f.draft('.ai/agents/reviewer.md', 'deferred\n');
  success(merge(f));
  success(f.script('lock', ['release', '--run-id', f.id]));
  const next = f.forRun('run-0002');
  next.begin();
  next.draft('TODO.md', 'document only\n');
  success(next.diff());
  const p = success(next.prepare());
  assert.equal(success(next.diff()).planSha256, p.planSha256);
  success(next.commit(p.planSha256));
  assert.deepEqual(journal(next), ['TODO.md', index]);
  assert.deepEqual(snapshot(), before);
  assert.equal(f.exists('.ai/agents/reviewer.md'), false);
  assert.deepEqual(records(f)[policy], full(prior));
});

test('should leave installed deny omissions out of both the draft and the record (A10.B)', t => {
  const rule = 'Read(/env/**)', omitted = { [deny]: [env] };
  const f = started(t, { ...runtime, [policy]: shipped, [settings]: {},
    [index]: currentManifest(full(shipped), { [settings]: keys({ [deny]: [] }, omitted) }) });
  success(merge(f));
  const list = current.filter(d => d !== rule);
  assert.deepEqual(staged(f, settingsDraft).permissions.deny, list);
  success(f.commit(success(f.prepare()).planSha256));
  assert.deepEqual(records(f)[settings].omissions, omitted);
  assert.deepEqual(records(f)[settings].managed[deny], list);
});

for (const [file, invalid] of [['manifest.json'], ['runtime-units.json'], ['secret-paths.json'], ['runtime-units.json', true]]) {
  test('should stage nothing for ' + (invalid ? 'invalid ' : 'unreadable ') + file + ' (A10.B4)', t => {
    const f = started(t, { [policy]: shipped, [index]: manifest() });
    const preload = f.write('../read.cjs', `const fs = require('node:fs'), read = fs.readFileSync;
      fs.readFileSync = (p, ...args) => {
        if (require('node:path').basename(String(p)) !== '${file}') return read(p, ...args);
        if (${!!invalid}) return '{}';
        throw Object.assign(Error('fixture'), { code: 'EIO' });
      };`);
    const before = tree(f.root);
    const r = f.script('merge-claude-settings', ['--run-id', f.id], { preload });
    assert.deepEqual(tree(f.root), before);
    assert.doesNotMatch(r.stderr + r.stdout, /^\s+at /m);
    refused(r, invalid ? 3 : 2);
    if (invalid) assert.match(r.json.error, /TOOL_CATALOG/);
  });
}

for (const [target, value, code] of [
  [policy, { ...defaults, codexGlobScanMaxDepth: 101 }, 'RENDER_DEPTH'],
  [settings, config([false]), 'DENY_SETTINGS'],
]) for (const op of ['diff', 'prepare']) {
  test(`should report ${code} on ${target} after merge without writes on ${op} (A11.A4)`, t => {
    const f = started(t, runtime);
    success(merge(f));
    f.write(target, value);
    const before = tree(f.root);
    const r = f[op]();
    assert.doesNotMatch(r.stdout + r.stderr, /(?:\n|\\n)\s*at /);
    if (op === 'diff') assert.equal(refused(r, 3, code).target, target);
    else rejected(r, code, target);
    assert.deepEqual(tree(f.root), before);
  });
}

test('should require the shipped bytes for a new policy even without consumers (A10.C1)', t => {
  const f = started(t);
  for (const p of ['{', spec([root('x**')]), spec(), { ...defaults, patterns: defaults.patterns.slice(1) },
    { ...defaults, local: true }, spec(anchored), spec(anchored.slice(1), [anchored[0]]),
    spec(anchored.map(e => e.glob === env.glob ? owner : e))]) {
    f.draft(policy, p);
    mismatch(f.diff());
  }
});

test('should reject a missing snippet even with a complete policy and settings (A10.C1)', t => {
  const f = policyOnly(t);
  fs.unlinkSync(runFile(f, metadata));
  mismatch(f.diff());
});

// A complete installed result makes each isolated change observable, even without a command or manifest write.
function mismatch(r) {
  const j = refused(r, 3);
  assert.ok([j?.code, ...(j?.errors ?? []).map(e => e.code)].includes('MIGRATION_OUTPUT_MISMATCH'), r.stdout);
}

const local = root('private/**');
for (const [kind, change] of [
  ['one fewer', p => p.patterns.pop()], ['one more', p => p.patterns.push(owner)],
  ['changed field', p => p.extension = 2], ['new schema', p => p.schema = 2],
  ['lost project pattern', p => p.projectPatterns.pop()], ['new project pattern', p => p.projectPatterns.push(owner)],
  ['narrow project pattern', p => p.projectPatterns[0] = root('private/one')],
  ['different anchor', p => p.projectPatterns[0] = any('**/private/**')],
  ['move project entry', p => p.patterns.push(p.projectPatterns.pop())],
  ['order', p => p.patterns.reverse()], ['format alone', () => {}],
]) {
  test('should reject a policy with ' + kind + ' even with approval (A10.C1)', t => {
    const p = { schema: 1, patterns: anchored, projectPatterns: [local], extension: 1 };
    const list = denies(p);
    const f = started(t, { ...runtime, [policy]: p, [settings]: config(list),
      [index]: manifest({ [policy]: full(json(p)), [settings]: keys({ [deny]: list, heldBack: [] }) },
        { codexSnippetSha256: snippet(p) }) });
    request(f, inputs, [...toolPaths, settings]);
    change(p);
    f.draft(policy, kind === 'format alone' ? JSON.stringify(p) : json(p));
    const preview = f.diff(), approved = f.prepareApproved([policy]);
    mismatch(preview);
    mismatch(approved);
  });
}

const heldRule = 'Read(**/.netrc)', exception = 'Read(!demo/.netrc)', retained = 'Read(retired)', present = 'Read(**/*.pem)', deleted = 'Read(**/*.key)';
const carved = 'Read(!demo/x.pem)';
const existing = [exception, present, retained, carved];
function candidate(t, mode = false) {
  const owned = [present, retained, deleted];
  const f = started(t, { ...stable, [settings]: config(existing), [index]: currentManifest(full(shipped),
    { [settings]: keys({ [deny]: owned, heldBack: [] }) }) });
  const added = current.filter(d => !owned.includes(d) && (mode || d !== heldRule));
  const list = [...existing, ...added];
  const meta = { [deny]: [...owned, ...added], heldBack: mode ? [] : [heldRule] };
  return { f, list, meta };
}

for (const [kind, edit, mode] of [
  ['missing added', a => a.pop()], ['missing present', a => a.splice(1, 1)], ['missing retained', a => a.splice(2, 1)],
  ['new trailing exception', a => a.push('Read(!example.pem)')], ['deleted restored', a => a.push(deleted)],
  ['held back restored', a => a.push(heldRule)], ['override with normal metadata', (a, m) => { m[deny].splice(m[deny].indexOf(heldRule), 1); m.heldBack.push(heldRule); }, true],
  ['normal with override metadata', (a, m) => { m[deny].splice(m[deny].indexOf('Read(**/_netrc)'), 0, heldRule); m.heldBack = []; }],
  ['false deny record', (a, m) => m[deny].push('Read(forged)')],
  ['lost ownership', (a, m) => m[deny].splice(2, 1)], ['false heldBack', (a, m) => m.heldBack.pop()],
]) {
  test('should refuse inconsistent denies with ' + kind + ' (A10.C1)', t => {
    const { f, list, meta } = candidate(t, mode);
    edit(list, meta);
    f.draft(settings, config(list));
    request(f, managed, { [settings]: meta });
    mismatch(f.diff());
  });
}

for (const mode of [false, true]) {
  test('should bind one complete deny result with override ' + mode + ' in both reviews (A10.B/C4)', t => {
    const { f, list, meta } = candidate(t, mode);
    success(merge(f));
    if (mode) {
      success(merge(f, override));
      conflict(f);
    }
    assert.deepEqual(staged(f, settingsDraft).permissions.deny, list);
    const preview = success(f.diff()).security;
    assert.ok(preview);
    const shown = preview.deny;
    assert.deepEqual(shown.heldBack, meta.heldBack);
    assert.deepEqual(shown.added, list.slice(existing.length));
    assert.deepEqual(shown.ownerDeleted, [deleted]);
    assert.deepEqual(shown.conflicts.find(c => c.rule === heldRule).overridesUserExceptions, [exception]);
    assert.deepEqual(shown.conflicts.find(c => c.rule === present).carvedBy, [carved]);
    for (const [word, n] of [['present', 1], ['retained', 3]])
      assert.ok(Object.entries(shown).some(([k, v]) => k.toLowerCase().includes(word) && v === n), json(shown));
    assert.ok(json(preview).includes(snippet(defaults)));
    const p = success(f.prepare());
    assert.deepEqual(success(f.diff()).security, preview);
    success(f.commit(p.planSha256));
    assert.deepEqual(records(f)[settings], keys(meta));
    assert.deepEqual(JSON.parse(f.get(settings)).permissions.deny, list);
  });
}

for (const approve of [false, true]) {
  test('should reject a rebound mismatch at all four checks with approval ' + approve + ' (A10.C1)', t => {
    const f = started(t, { ...stable, [index]: currentManifest() });
    const content = { $schema: 'local', ...config(current), ...(approve && { local: 1 }) };
    const bad = json({ ...content, ...config(current.slice(1)) });
    const prepare = () => approve ? f.prepareApproved([settings]) : f.prepare();
    f.draft(settings, bad);
    const preview = f.diff(), attempt = prepare();
    f.draft(settings, content);
    success(prepare());
    f.draft(settings, bad);
    const hash = rewritePlan(f, p => { p.ops.find(o => o.target === settings).sourceSha256 = sha(bad); });
    const review = f.diff(), commit = f.commit(hash);
    for (const r of [preview, attempt, review, commit]) mismatch(r);
    assert.equal(f.exists(runFile(f, 'journal.json')), false);
    assert.deepEqual(JSON.parse(f.get(settings)), config(current));
  });
}

for (const target of [policy, settings]) for (const kind of ['added', 'removed', 'changed']) {
  test('should refuse ' + kind + ' omissions for ' + target + ' alone (A10.C1)', t => {
    const key = target === policy ? 'patterns' : deny;
    const m = currentManifest(recorded(anchored, null, 1));
    if (kind !== 'added') m.files[target].omissions = { [key]: [local] };
    const f = started(t, { ...stable, [index]: m });
    request(f, inputs, [settings]);
    request(f, 'omissions.json', { [target]: { [key]: kind === 'removed' ? [] : [owner] } });
    mismatch(f.prepareApproved([target]));
  });
}

for (const [kind, target, patch] of [
  ['policy record', policy, { schema: 1, patterns: anchored.slice(1) }],
  ['deny ownership', settings, { [deny]: current.slice(1) }], ['heldBack', settings, { heldBack: ['Read(fake)'] }],
]) {
  test('should refuse an isolated change to ' + kind + ' (A10.C1)', t => {
    const f = started(t, { ...stable, [index]: currentManifest(recorded(anchored, null, 1)) });
    request(f, inputs, [settings]);
    request(f, managed, { [target]: patch });
    mismatch(f.diff());
  });
}

for (const [kind, list, held] of [
  ['recorded appears', current.slice(1), []], ['recorded disappears', current, []],
  ['held appears', [exception, ...current.filter(d => d !== heldRule)], [heldRule]], ['held disappears', [exception, ...current], [heldRule]],
]) {
  test('should check settings alone when a deny ' + kind + ' (A10.C1)', t => {
    const record = keys({ [deny]: held.length ? current.filter(d => d !== heldRule) : current, heldBack: held });
    const f = started(t, { ...stable, [settings]: config(list), [index]: currentManifest(full(shipped), { [settings]: record }) });
    const rule = held.length ? heldRule : readEnv;
    const changed = list.includes(rule) ? list.filter(d => d !== rule) : [...list, rule];
    f.draft(settings, config(changed));
    mismatch(f.diff());
  });
}

const ownRead = 'Read(demo/x.pem)', ownEdit = 'Edit(!demo/x.pem)';
for (const [edit, before, after] of [
  ['duplicate', [present, carved], [present, carved, present]],
  ['duplicate owner', [present, ownRead, carved], [present, ownRead, carved, ownRead]],
  ['move', [present, carved], [carved, present]],
  ['owner only', [present, carved], ['Read(local)', present, carved]],
  ['move Edit exception', [present, ownEdit], [ownEdit, present]],
]) {
  test('should check settings alone for a deny edit across an exception: ' + edit + ' (A10.C1)', t => {
    const withRules = rules => config([...current.filter(r => r !== present), ...rules]);
    const f = started(t, { ...stable, [settings]: withRules(before), [index]: currentManifest() });
    f.draft(settings, withRules(after));
    success(f.diff());
    rejected(f.prepare(), 'APPLY_APPROVAL_REQUIRED', settings);
    const reason = edit.startsWith('duplicate') ? 'draft repeats an entry of permissions.deny'
      : 'draft removes or reorders existing permissions.deny entries';
    assert.deepEqual(success(f.prepareApproved([settings])).ops[0].userContentReasons, [reason]);
  });
}

for (const kind of ['current', 'behind', 'wrong hash', 'unbound settings', 'unchanged request']) {
  test('should check a snippet-only request with ' + kind + ' (A10.C1)', t => {
    const text = kind === 'behind' ? prior320 : shipped;
    const m = currentManifest(full(text));
    if (kind !== 'unchanged request') m.codexSnippetSha256 = sha('stale');
    const f = started(t, { ...stable, [policy]: text, [index]: m });
    if (kind !== 'unbound settings') request(f, inputs, [settings]);
    request(f, metadata, { codexSnippetSha256: kind === 'wrong hash' ? sha('wrong') : snippet(JSON.parse(text)) });
    if (!['current', 'unchanged request'].includes(kind)) return mismatch(f.prepare());
    const preview = success(f.diff()).security;
    assert.ok(preview);
    const p = success(f.prepare());
    assert.deepEqual(success(f.diff()).security, preview);
    assert.equal(success(f.commit(p.planSha256)).committed, kind === 'current');
    assert.equal(JSON.parse(f.get(index)).codexSnippetSha256, snippet(defaults));
  });
}

function policyOnly(t) {
  const next = { ...before320, patterns: [...before320.patterns, ...added320] };
  const list = denies(next);
  const f = started(t, { ...runtime, [policy]: prior320, [settings]: config(list),
    [index]: manifest({ [policy]: full(prior320), [settings]: keys({ [deny]: list, heldBack: [] }) }) });
  request(f, metadata, { codexSnippetSha256: snippet(next) });
  request(f, inputs, [settings, ...toolPaths]);
  f.draft(policy, next);
  return f;
}

for (const state of ['edited', 'missing', 'unbound', 'outdated', 'current']) {
  test('should check a policy-only change with one ' + state + ' tool (A10.C3)', t => {
    const f = policyOnly(t), tool = toolPaths[1];
    if (state === 'missing') fs.unlinkSync(f.at(tool));
    if (state === 'edited') f.write(tool, 'owner edit\n');
    if (state === 'outdated') f.write(tool, savedTool(tool));
    if (state === 'unbound') request(f, inputs, [settings, ...toolPaths.filter(p => p !== tool)]);
    if (state === 'current') {
      success(f.diff());
      const p = success(f.prepare());
      success(f.diff());
      success(f.commit(p.planSha256));
      assert.deepEqual(journal(f), [policy, index]);
    } else {
      refused(f.diff(), 3, 'TOOL_UNIT_UNREVIEWED');
      rejected(f.prepare(), 'TOOL_UNIT_UNREVIEWED', tool);
    }
  });
}

test('should refuse a removed policy draft even with its requests intact (A10.C1)', t => {
  const f = policyOnly(t);
  fs.unlinkSync(runFile(f, policyDraft));
  mismatch(f.diff());
});

test('should judge installed bytes when a policy modify becomes unchanged (A10.C1)', t => {
  const f = policyOnly(t);
  success(f.prepare());
  const hash = rewritePlan(f, p => { p.ops.find(o => o.target === policy).action = 'unchanged'; });
  const review = f.diff(), commit = f.commit(hash);
  mismatch(review);
  mismatch(commit);
  assert.equal(f.get(policy), prior320);
});

for (const kind of ['file', 'field']) {
  test('should refuse an older run by the presence of its ' + kind + ' alone (A10.C)', t => {
    const f = started(t);
    f.draft('TODO.md', 'doc\n');
    const p = success(f.prepare());
    const old = 'security-decisions.json';
    const check = r => assert.ok(r.code > 0 && r.code !== 91 && !/at file:/.test(r.stderr), r.stdout + r.stderr);
    const hash = kind === 'file' ? p.planSha256 : rewritePlan(f, p => { p.security = null; });
    if (kind === 'file') request(f, old, '{');
    const opts = kind === 'file' ? { preload: forbidReads(f, [runFile(f, old)]) } : {};
    const review = f.diff(opts), commit = f.commit(hash, opts), prepare = f.prepare([], opts);
    for (const r of [review, commit, prepare]) check(r);
    if (kind === 'file') {
      fs.unlinkSync(runFile(f, 'plan.json'));
      check(f.diff(opts));
      check(f.prepare([], opts));
    }
    assert.equal(f.exists('TODO.md'), false);
  });
}

test('should refuse protected transaction inputs before reading them (A10.B/C)', t => {
  for (const target of [settings, ...toolPaths.slice(0, 2)]) {
    const f = started(t, { ...runtime, [target]: 'unread', [policy]: { ...before320, projectPatterns: [root(target)] } });
    const preload = forbidReads(f, [target]);
    const r = f.script('merge-claude-settings', ['--run-id', f.id], { preload });
    if (target === settings || r.code) refused(r, 3);
    request(f, inputs, [target]);
    refused(f.diff({ preload }), 3);
    refused(f.prepare([], { preload }), 3);
  }
});

test('should validate the tool catalog and require support for both policy schemas (A10.C3)', () => {
  const catalog = { schema: 1, units };
  assert.deepEqual(migration.readRuntimeUnits(catalog), catalog);
  for (const u of units) assert.deepEqual(u.policySchemas, [1, 2]);
  for (const list of [[], units.slice(1), [...units, units[0]], units.with(0, { ...units[0], role: 'entrypoint' })])
    assert.throws(() => migration.readRuntimeUnits({ ...catalog, units: list }), { code: 'TOOL_CATALOG' });
});

for (const state of ['before migration', 'after explicit omissions']) {
  test('should escalate tracked env and cert paths when installed rules lack both ' + state + ' (A17)', t => {
    const f = started(t, { [policy]: prior, [index]: manifest({ [policy]: full(prior) }) });
    const names = ['cert/x', 'env/x'];
    if (state === 'after explicit omissions') {
      f.write(index, manifest({ [policy]: recorded(parseSecurityPolicy(prior).policy.patterns, [env, cert], 1) }));
    }
    const installed = JSON.parse(f.get(policy));
    for (const name of names) {
      assert.equal(matchesPolicyPath(name, installed), false);
      f.write(name, 'fixture_marker\n');
    }
    f.git('add', '--', ...names);
    const j = success(f.script('detect', [], { preload: forbidReads(f, names) }));
    assert.equal(j.mode, 'update');
    assert.deepEqual(j.secrets.trackedSecretPaths, names);
    assert.ok(j.warnings.some(w => /TRACKED.*stop/i.test(w)));
    assert.doesNotMatch(json(j), /fixture_marker/);
  });
}
for (const tool of ['Read', 'Edit']) for (const override of [false, true]) {
  for (const [kind, form] of Object.entries({ plain: 'T(!p)', spaces: 'T(  !p)', indent: ' T(!p)', leading: '!T(p)',
    tabs: '\tT(\t!p)', mixed: ' \t!T(p)' }))
  test(`should match ${kind} ${tool} exceptions in merge with override ${override} (F4)`, t => {
    const exception = (p, name = tool) => form.replace('T', name).replace('p', p);
    const hit = '.env.sample.pem', matches = [exception(hit)], rule = tool + '(**/.env*)', carved = tool + '(**/*.pem)';
    const other = tool === 'Read' ? 'Edit' : 'Read', clear = tool + '(**/*.pfx)';
    const list = [exception('first.pem'), carved, ...matches, exception('docs/note.md'), exception(hit, other), '!' + hit,
      exception('sample.pfx', other), '!sample.pfx'];
    const files = { [settings]: { permissions: { deny: list } } }, owner = { [settings]: keys({ [deny]: [carved] }) };
    const f = started(t, { ...files, [index]: manifest(owner) });
    // The shipped renderer only proposes Read. Supply equivalent Edit rules at its boundary.
    const preload = tool === 'Edit' ? put(path.join(f.tmp, 'edit.mjs'), `import { registerHooks } from 'node:module';
      registerHooks({ load(url, context, next) {
        if (!url.endsWith('/render-permissions.mjs')) return next(url, context);
        return { format: 'module', shortCircuit: true, source:
          'import { renderSecurityControls as render } from "' + url + '?original"; export * from "' + url + '?original";' +
          'export function renderSecurityControls(p) { const out = render(p); out.claude.permissionsDeny = out.claude.permissionsDeny.map(r => r.replace(/^Read/, "Edit")); return out; }' };
      }});`) : undefined;
    const report = success(f.script('merge-claude-settings',
      ['--run-id', f.id, ...(override ? ['--override-user-exceptions'] : [])], { preload })).report;
    const added = report.added.deny, conflict = r => report.conflicts.find(c => c.rule === r);
    assert.deepEqual(conflict(rule)?.overridesUserExceptions, matches);
    assert.deepEqual(conflict(carved)?.carvedBy, matches);
    assert.equal(report.heldBack.includes(rule), !override);
    assert.equal(added.includes(rule), override);
    assert.ok(added.includes(clear) && !report.heldBack.includes(clear) && !conflict(clear));
    assert.deepEqual(staged(f, 'drafts/' + settings).permissions.deny, [...list, ...added]);
  });
}
function previous(t, files = {}, records = {}) {
  return started(t, { [policy]: prior, ...files, [index]: manifest({ [policy]: full(prior), ...records }) });
}
test('should refuse forged records or headers when verifying manifestAfter (R80/C3/manifest-after)', t => {
  const f = previous(t, { 'TODO.md': 'local\n' }, { 'TODO.md': full('local\n') });
  draftTools(f);
  success(merge(f));
  const hash = success(f.prepare()).planSha256;
  const plan = staged(f, 'plan.json');
  for (const edit of [
    m => m.files.extra = full('x'), m => delete m.files['TODO.md'], m => m.files['TODO.md'].sha256 = sha('forged'),
    m => m.skillVersion = 'other', m => m.sourceCommit = 'other', m => m.agents = [],
  ]) {
    request(f, 'plan.json', plan);
    const forged = rewritePlan(f, p => edit(p.manifestAfter));
    refused(f.commit(forged), 4, 'APPLY_MANIFEST_MISMATCH');
    assert.equal(fs.existsSync(runFile(f, 'journal.json')), false);
    assert.equal(f.get(policy), prior);
  }
  request(f, 'plan.json', plan);
  success(f.commit(hash));
});

for (const outcome of ['complete', 'partial', 'later edit']) {
  test(`should recover a coupled migration through one journal when the outcome is ${outcome} (V2/C3/recovery)`, t => {
    const reader = '.ai/tools/git-safe.mjs';
    const f = previous(t, { [reader]: 'old\n', [settings]: {} }, { [reader]: full('old\n') });
    const before = f.get(index);
    draftTools(f);
    success(merge(f));
    const hash = success(f.prepare()).planSha256;
    if (outcome === 'partial') {
      fs.mkdirSync(runFile(f, 'vault/backup/' + settings), { recursive: true });
      refused(f.commit(hash), 5);
      refused(f.prepare(), 7);
    } else {
      success(f.commit(hash));
      assert.deepEqual(journal(f), [...units.map(u => u.target), settings, policy, index]);
    }
    if (outcome === 'later edit') {
      f.write(settings, 'edit');
      refused(f.apply('rollback'), 6);
      assert.equal(f.get(settings), 'edit');
      assert.equal(read(runFile(f, 'vault/backup/' + settings)), json({}));
    } else {
      success(f.apply('rollback'));
      assert.equal(f.get(settings), json({}));
    }
    assert.equal(f.get(policy), prior);
    assert.equal(f.get(reader), 'old\n');
    assert.equal(f.get(index), before);
    for (const { target } of units) if (target !== reader) assert.equal(f.exists(target), false);
  });
}

test('should retain platform casing and basename rules for generic globs (V2/C1/source-helpers)', () => {
  assert.equal(globToRegExp('Docs/**').test('docs/a'), process.platform === 'win32');
  assert.equal(globToRegExp('a**b').test('a/x/b'), true);
  assert.equal(matchesAny('src/deep/README.md', ['README.md']), true);
});

test('should retain legacy project entries without adding coverage when reading schema 1 (R78/C1/legacy-adapter)', () => {
  const p = { schema: 1, patterns: [{ glob: old.glob }], projectPatterns: [{ glob: env.glob }] };
  const snapshot = readSecurityPolicy(p);
  assert.deepEqual(snapshot.policy, spec([old], [env]));
  assert.equal(matchesPolicyPath('nested/env/a', p), false);
  assert.equal(matchesPolicyPath('.env.example', p), false);
  assert.equal(matchesPolicyPath('env/a', p), true);
  assert.deepEqual(readSecurityPolicy(snapshot.policy), { ...snapshot, sourceSchema: 2 });
  assert.throws(() => readSecurityPolicy({ ...p, projectPatterns: {} }), { code: 'POLICY_PROJECT_PATTERNS' });
  for (const entry of [any('x'), root('**/x')])
    assert.throws(() => readSecurityPolicy({ ...p, patterns: [entry] }), { code: 'POLICY_LEGACY_ANCHOR' });
});

test('should reject corrupt installations instead of falling back when reading migration inputs (R78/C3/baseline R47/C12/policy-preservation)', t => {
  const f = previous(t);
  f.write(policy, '{');
  f.draft(policy, defaults);
  rejected(f.prepare(), 'POLICY_JSON', policy);
  refused(f.diff(), 3, 'POLICY_JSON');
  fs.unlinkSync(f.at(policy));
  fs.mkdirSync(f.at(policy));
  rejected(f.prepare(), 'APPLY_INPUT_IO', policy);
  refused(f.diff(), 2, 'APPLY_DIFF_IO');
});

test('should bind unchanged reviewed tools when a migration needs no runtime drafts (R80/C3/snapshot)', t => {
  const f = previous(t, runtime);
  success(merge(f));
  const hash = success(f.prepare()).planSha256;
  assert.ok(f.exists(runFile(f, inputs)), 'missing tool bindings');
  assert.deepEqual(staged(f, inputs).sort(), Object.keys(runtime).sort());
  const reader = units[0].target;
  f.write(reader, runtime[reader] + '// edited\n');
  for (const r of [f.commit(hash), f.diff()]) assert.deepEqual(refused(r, 4, 'APPLY_DRIFT').drift,
    [{ target: reader, what: 'transaction input changed since prepare' }]);
  assert.equal(f.get(policy), prior);
});

test('should demand approval for both local runtime edits when staging reviewed replacements (R80/C3/tool-unit)', t => {
  const helper = '.ai/tools/security-policy.mjs';
  const reader = '.ai/tools/git-safe.mjs';
  const f = previous(t, { [helper]: 'local', [reader]: 'edited' }, { [reader]: full('original') });
  draftTools(f);
  success(merge(f));
  rejected(f.prepare(), 'APPLY_APPROVAL_REQUIRED', reader, helper);
  success(f.prepareApproved([reader, helper]));
});

test('should recheck trusted capabilities and candidate bytes when committing a migration (R80/C3/tool-unit)', t => {
  const f = previous(t);
  draftTools(f);
  success(merge(f));
  const hash = success(f.prepare()).planSha256;
  const owner = f.get('.ai/.setup.lock/owner.json');
  const reader = units.find(u => u.target === '.ai/tools/git-safe.mjs');
  for (const [source, replacement, code] of [
    ['data/runtime-units.json', '{}', 'TOOL_CATALOG'],
    [reader.source, '// new trusted bytes\n', 'TOOL_UNIT_UNREVIEWED'],
  ]) {
    const preload = put(path.join(f.tmp, 'trusted.mjs'), `import fs from 'node:fs';
      const original = fs.readFileSync;
      fs.readFileSync = function (file, enc) {
        if (String(file).replaceAll('\\\\', '/').endsWith('/' + ${JSON.stringify(source)})) {
          const text = ${JSON.stringify(replacement)};
          return enc ? text : Buffer.from(text);
        }
        return original.apply(this, arguments);
      };`);
    refused(f.commit(hash, { preload }), 3, code);
    refused(f.diff({ preload }), 3, code);
    assert.equal(f.get('.ai/.setup.lock/owner.json'), owner);
    assert.equal(fs.existsSync(runFile(f, 'journal.json')), false);
  }
  const forged = rewritePlan(f, p => { p.ops.find(o => o.target === reader.target).action = 'unchanged'; });
  for (const r of [f.diff(), f.commit(forged)]) refused(r, 1, 'APPLY_PLAN_INVALID');
  assert.equal(f.exists(reader.target), false);
});

test('should recheck installed runtime bytes when an unchanged member has a matching precondition (A5.1)', t => {
  const reader = '.ai/tools/git-safe.mjs', local = '// installed edit\n';
  const f = previous(t, { [reader]: local });
  draftTools(f);
  success(merge(f));
  success(f.prepareApproved([reader]));
  const hash = rewritePlan(f, p => {
    const op = p.ops.find(o => o.target === reader);
    assert.equal(op.preRawSha, sha(local));
    op.action = 'unchanged';
  });
  for (const r of [f.diff(), f.commit(hash)]) refused(r, 3, 'TOOL_UNIT_UNREVIEWED');
  assert.equal(f.get(reader), local);
  assert.equal(fs.existsSync(runFile(f, 'journal.json')), false);
});

test('should preserve all old metadata when extending the measured defaults (A6.3)', () => {
  const before = JSON.parse(prior320);
  before.$comment = before.$comment.replace(/ Secret scanning.*$/, '');
  assert.deepEqual({ ...defaults, patterns: defaults.patterns.filter(e => !additions.includes(e.glob)) }, before);
  assert.equal(defaults.patterns.length, before.patterns.length + additions.length);
  assert.deepEqual(defaults.patterns.slice(0, 2).map(e => e.glob), ['**/.env*', '**/.env*/**']);
  assert.equal(matchesPolicyPath('ops/main.tfvars', defaults), false);
});

for (const [glob, hit, miss] of [
  ['**/.env*/**', '.envs/sub/x', 'envs/sub/x'],
  ['**/id_ecdsa*', 'id_ecdsa.pub', 'id_ecds'], ['**/id_dsa*', 'id_dsa.old', 'id_ds'],
  ['**/*.ppk', 'sample.ppk', 'sample.ppkx'], ['**/.netrc', '.netrc', '.netrc.txt'],
  ['**/_netrc', '_netrc', '_netrcx'], ['**/.pgpass', '.pgpass', '.pgpass.old'],
  ['**/.git-credentials', '.git-credentials', '.git-credential'],
  ['**/credentials.json', 'credentials.json', 'credentials.jsonc'],
  ['**/.kube/config', '.kube/config', '.kube/configs'],
  ['**/.docker/config.json', '.docker/config.json', '.docker/config.json.bak'],
]) {
  test(`should match only intended names when applying ${glob} (A6.3)`, () => {
    assert.ok(anchored.some(e => e.anchor === 'any' && e.glob === glob));
    for (const prefix of ['', 'pkg/sub/']) {
      assert.ok(matchesPolicyPath(prefix + hit, defaults));
      assert.ok(matchesPolicyPath(prefix + hit.toUpperCase(), defaults));
      assert.equal(matchesPolicyPath(prefix + miss, defaults), false);
    }
  });
}

test('should review a stale v3 snippet again after a label-only change (A7.C6)', t => {
  const f = started(t, stable);
  request(f, inputs, [settings]);
  const cmd = () => f.script('render-permissions', ['codex-snippet', '--project', f.root]);
  const r = cmd();
  success(r);
  assert.doesNotMatch(r.stdout, /project-setup v3/);
  const old = r.stdout.replace(/project-setup(?=: Codex| reviewer\)|\))/g, 'project-setup v3');
  assert.equal(old.split('project-setup v3').length, 4);
  const m = { ...currentManifest(), codexSnippetSha256: sha(old) };
  f.write(index, m);
  const stale = () => success(f.script('detect')).ai.securityPolicy.some(row => row.check === 'codex-snippet' && /stale/.test(row.detail));
  assert.equal(stale(), true);
  request(f, 'manifest-metadata.json', { codexSnippetSha256: sha(r.stdout) });
  assert.equal(success(f.diff()).metadataRequests.manifestMetadata.codexSnippetSha256, sha(r.stdout));
  const p = success(f.prepare());
  assert.ok(json(success(f.diff()).metadataOps).includes(sha(r.stdout)));
  success(f.commit(p.planSha256));
  assert.equal(stale(), false);
});

test('should skip the scanner version probe during discovery (A7.A3)', t => {
  const f = fixture(t);
  const preload = put(path.join(f.tmp, 'probe.mjs'), `import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const spawn = cp.spawnSync;
    cp.spawnSync = (bin, ...args) => {
      if (/^gitleaks/i.test(bin)) process.exit(91);
      return spawn(bin, ...args);
    };
    syncBuiltinESMExports();`);
  assert.doesNotMatch(json(success(f.script('detect', [], { preload }))), /gitleaks/i);
});

function consumerArgs(f, cmd, args) {
  const cli = [...args];
  if (cmd === 'render-permissions') cli.push('--project', f.root);
  if (cmd === 'merge-claude-settings' || args[0] === 'merge') cli.push('--run-id', f.id);
  return cli;
}
const nested = 'pkg/AGENTS.md', names = 'names.json', template = '.env.example';
const localPolicy = spec([], [nested, settings, names].map(root));
const missingRecord = full(json(localPolicy));
const consumers = [
  ['detect', []], ['validate', []], ['blocks', ['check', '--file', nested]],
  ['merge-claude-settings', []],
  ['env-keys', ['keys', '--template', 'auto']], ['env-keys', ['merge', '--template', 'auto', '--keys', names]],
  ['render-permissions', ['json']],
];
const accented = json(spec([root('caf\u00e9/**')]));
const latin1 = Buffer.from(accented, 'latin1');
test('should refuse replacement characters even in otherwise valid policy text (A9.A2)', t => {
  for (const text of [prior320, asset('data/secret-paths.json'), accented]) {
    assert.ok(!text.includes('\uFFFD'));
    assert.doesNotThrow(() => parseSecurityPolicy(text));
  }
  const f = fixture(t, { [policy]: latin1 }, { git: false });
  assert.throws(() => parseSecurityPolicy(accented.replace('\u00e9', '\uFFFD')), { code: 'POLICY_JSON' });
  assert.throws(() => loadEffectivePolicy(f.root), { code: 'POLICY_JSON' });
});

for (const [cmd, args] of consumers) {
  test('should stop before body reads on a Latin-1 pattern in ' + [cmd, ...args].join(' ') + ' (A9.A2)', t => {
    const f = started(t, { [policy]: latin1, [nested]: 'fixture', [settings]: {}, [names]: [], [template]: 'X=\n' });
    const r = f.script(cmd, consumerArgs(f, cmd, args), { preload: forbidReads(f, [nested, settings, names, template]) });
    if (cmd === 'detect') assert.match(json(success(r)), /POLICY_JSON/);
    else if (cmd === 'validate') assert.ok(refused(r, 1).results.some(x =>
      x.level === 'fail' && x.check === 'policy-schema' && x.detail.includes('POLICY_JSON')));
    else {
      refused(r, 3);
      assert.match(r.stdout + r.stderr, cmd === 'env-keys' ? /ENV_POLICY/ : /POLICY_JSON/);
    }
  });
}

for (const [cmd, args] of consumers) {
  test('should fail before body reads when policy disappears for ' + [cmd, ...args].join(' ') + ' (A7.C2)', t => {
    const f = started(t, { [nested]: 'fixture\n', [settings]: {}, [names]: [], [template]: '', [policy]: localPolicy,
      [index]: manifest({ [policy]: missingRecord }) });
    const preload = forbidReads(f, [nested, settings, names, template]);
    if (cmd === 'merge-claude-settings') success(f.script('detect', [], { preload }));
    fs.unlinkSync(f.at(policy));
    const cli = consumerArgs(f, cmd, args);
    if (cmd === 'env-keys') {
      // An absent template returns early, before the second policy check.
      fs.unlinkSync(f.at(template));
      refused(f.script(cmd, cli, { preload }), 2, 'ENV_POLICY_IO');
      f.write(template, '');
    }
    for (const m of [manifest({ [policy]: missingRecord }), manifest({ [policy]: keys({ schema: 2, patterns: [] }) }, { skillVersion: '9.0.0' }),
      { files: { [policy]: null } }]) {
      f.write(index, m);
      const r = f.script(cmd, cli, { preload });
      if (cmd === 'detect') assert.match(json(success(r)), /POLICY_IO/);
      else if (cmd === 'validate') assert.ok(refused(r, 1).results.some(x =>
        x.level === 'fail' && x.check === 'policy-schema' && x.detail.includes('POLICY_IO: the manifest records')));
      else {
        refused(r, 2);
        assert.match(r.stdout + r.stderr, cmd === 'env-keys' ? /ENV_POLICY_IO/ : /POLICY_IO/);
      }
    }
  });
}

for (const missing of ['file', 'directory']) {
  test(`should recheck the manifest before env merge fallback for a missing ${missing} (F3)`, t => {
    const f = started(t, { [names]: [], [template]: '', [policy]: localPolicy, [index]: manifest({ [policy]: missingRecord }) });
    const preload = forbidReads(f, [names]);
    fs.appendFileSync(preload, `
    const stat = fs.lstatSync, policy = ${JSON.stringify(f.at(policy))};
    let hideDir = ${missing === 'directory'}, removed = false;
    fs.lstatSync = (p, ...args) => {
      const result = stat(p, ...args);
      const hide = hideDir && p === path.dirname(policy);
      if (!removed && (hide || p === policy)) { fs.unlinkSync(policy); removed = true; }
      if (hide) { hideDir = false; throw Object.assign(Error(), { code: 'ENOENT' }); }
      return result;
    };
    syncBuiltinESMExports();`);
    const merge = () => f.script('env-keys', ['merge', '--template', 'auto', '--keys', names, '--run-id', f.id], { preload });
    refused(merge(), 2, 'ENV_POLICY_IO');
    assert.equal(f.exists(policy), false);
    if (missing === 'file') refused(merge(), 2, 'ENV_POLICY_IO'); // Also enter the fallback with a single policy check.
  });
}
test('should explain recovery only for a missing recorded policy (F8)', t => {
  const f = started(t, { [index]: manifest({ [policy]: missingRecord }) });
  const render = () => refused(f.script('render-permissions', ['json', '--project', f.root]), 2, 'POLICY_IO').error;
  const result = merge(f);
  refused(result, 2);
  for (const message of [render(), result.stdout + result.stderr]) for (const word of [/manifest/i, /record/i, /missing/i, /restor/i, /Git/i, /backup/i])
    assert.match(message, word);
  fs.mkdirSync(f.at(policy));
  assert.equal(render(), 'POLICY_IO: cannot read security policy: ' + policy);
});
test('should use shipped fallback only without a recorded missing policy (A7.C2)', t => {
  const f = fixture(t);
  for (const m of [undefined, '{', 'null', manifest(), { files: { [policy + '.old']: missingRecord } }]) {
    if (m !== undefined) f.write(index, m);
    assert.doesNotThrow(() => assert.equal(loadEffectivePolicy(f.root).source, 'skill'));
  }
  f.write(index, { files: { [policy]: false } });
  assert.throws(() => loadEffectivePolicy(f.root), { code: 'POLICY_IO' });
  f.write(policy, localPolicy);
  assert.equal(loadEffectivePolicy(f.root).source, 'project');
});

test('should keep the shipped fallback across consumers without a policy record (A7.C2)', t => {
  for (const withManifest of [false, true]) {
    const f = started(t, { [nested]: '# fixture\n', [settings]: {}, [template]: '', [names]: [],
      ...(withManifest ? { [index]: manifest({ [nested]: full('# fixture\n') }) } : {}) });
    assert.doesNotMatch(json(success(f.script('detect'))), /POLICY_IO/);
    assert.doesNotMatch(json(success(f.script('validate'))), /POLICY_IO/);
    success(f.script('blocks', ['check', '--file', nested]));
    success(f.script('render-permissions', ['json', '--project', f.root]));
    for (const args of [['keys'], ['merge', '--keys', names, '--run-id', f.id]])
      success(f.script('env-keys', [...args, '--template', 'auto']));
    success(f.script('merge-claude-settings', ['--run-id', f.id]));
  }
});
