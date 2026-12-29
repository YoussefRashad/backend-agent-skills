import { renderSecurityControls } from '../scripts/render-permissions.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { blockHashes, parseBlocks, upsertBlock } from '../scripts/blocks.mjs';
import { mergeTemplateText } from '../scripts/env-keys.mjs';
import { atomicWrite, classifyEnvTemplate, secureDir, setFilesystemRoot } from '../scripts/lib.mjs';
import { hookIdentity, readManifest, readManagedMetadata, readOmissions } from '../scripts/ownership.mjs';
import { checkManifest } from '../scripts/schemas.mjs';
import {
  fixture, started, put, read, json, sha, full, keys, manifest, success, rejected, refused,
  linkDir, linkFile, forbidReads, runFile, request, staged, records, journal, rewritePlan, merge,
  policyPath as policy, settingsPath as settings, manifestPath as index, runtime, units,
  asset, skill, unsupportedSchema, provenance, tree, posixOnly,
} from './helpers/fixture.mjs';

const todo = 'TODO.md';
const lock = '.ai/.setup.lock/owner.json';
const inputs = 'transaction-inputs.json';
const managed = 'managed-keys.json';
const deny = 'permissions.deny';
const hook = { event: 'PreToolUse', matcher: '', command: 'check' };
const entry = { anchor: 'root', glob: 'private/**', note: 'local' };
const spec = { schema: 2, patterns: [entry] };
const merged = { ownership: 'merged' };
const backup = (f, file) => runFile(f, 'vault/backup/' + file);
const hasJournal = f => fs.existsSync(runFile(f, 'journal.json'));
const prepare = f => success(f.prepare()).planSha256;
const commit = f => success(f.commit(prepare(f)));
const approval = (r, ...targets) => rejected(r, 'APPLY_APPROVAL_REQUIRED', ...targets);

test('should keep two-dot names inside when checking files and real parent paths (A2.1)', t => {
  const f = fixture(t);
  const check = file => f.script('blocks', ['check', '--file', file]);
  for (const name of ['..private.json', '..data/input.json', '../outside.json']) f.write(name, '{}');
  for (const file of ['..private.json', '..data/input.json']) {
    const result = success(check(file));
    assert.equal(result.exists, true);
    assert.equal(result.file, file);
  }
  const outside = f.script('blocks', ['check', '--file', '../outside.json'], { preload: forbidReads(f, ['../outside.json']) });
  assert.ok(outside.code > 0 && outside.code !== 91, outside.stderr);
  assert.match(outside.stdout + outside.stderr, /traversal|outside|escape/);
});

for (const [kind, file, real, pattern] of [
  ['direct', '..private.json', '..private.json', '..private.json'],
  ['spelled', '..alias/input.json', 'ordinary/input.json', '..alias/input.json'],
  ['resolved', 'alias/input.json', '..data/input.json', '..data/input.json'],
]) {
  test(`should enforce the root pattern when the ${kind} input starts with two dots (A2.1)`, t => {
    const f = fixture(t, { [real]: 'fixture text' });
    if (file !== real) linkDir(path.dirname(f.at(real)), path.dirname(f.at(file)));
    f.draft('AGENTS.md', '');
    const upsert = (input, preload) => f.script('blocks', ['upsert', '--file', 'AGENTS.md', '--id', 'notes',
      '--content', input, '--run-id', f.id], { preload });
    success(upsert(file));
    f.write(policy, { schema: 2, patterns: [], projectPatterns: [{ anchor: 'root', glob: pattern }] });
    for (const prefix of ['nested/', '../']) success(upsert(f.write(prefix + pattern, 'allowed')));
    const r = upsert(file, forbidReads(f, [file, real]));
    assert.equal(r.code, 2, r.stderr || r.stdout);
    assert.match(r.json.error, /secret-pattern/);
  });
}

test('should require complete managed patterns when recording policy ownership (R79/C2/policy-schema)', () => {
  for (const value of [spec, { schema: 1, patterns: [{ anchor: 'root', glob: 'p', custom: [1] }] }]) {
    const copy = readManagedMetadata(policy, value);
    assert.deepEqual(copy, value);
    assert.notEqual(copy.patterns[0], value.patterns[0]);
  }
  for (const value of [{}, { patterns: [] }, { schema: 2 }, { ...spec, projectPatterns: [] }, { [deny]: [] }])
    assert.throws(() => readManagedMetadata(policy, value), { code: 'OWNERSHIP_FIELD' });
  assert.throws(() => readManagedMetadata(todo, null), { code: 'OWNERSHIP_TARGET' });
  assert.throws(() => readManagedMetadata(policy, null), { code: 'OWNERSHIP_SHAPE' });
  assert.throws(() => readManagedMetadata(policy, { schema: 1, patterns: [{ anchor: 'root', glob: 'a**' }] }), { code: 'POLICY_GLOBSTAR' });
});

test('should preserve permission duplicates but reject duplicate hook identities when reading settings (R79/C2/settings-schema)', () => {
  const data = { 'permissions.allow': ['a', 'a'], [deny]: ['d', 'd'], heldBack: [], hooks: [hook, { ...hook, matcher: ' ' }] };
  assert.equal(hookIdentity(hook), JSON.stringify(['PreToolUse', '', 'check']));
  for (const key of Object.keys(hook)) assert.notEqual(hookIdentity({ ...hook, [key]: hook[key] + ' ' }), hookIdentity(hook));
  const copy = readManagedMetadata(settings, data);
  assert.deepEqual(copy, data);
  assert.notEqual(copy.hooks[0], hook);
  for (const field of Object.keys(data)) for (const value of [null, 'x', [1]]) {
    assert.throws(() => readManagedMetadata(settings, { [field]: value }),
      { code: field === 'hooks' && Array.isArray(value) ? 'HOOK_IDENTITY' : 'OWNERSHIP_SHAPE' });
  }
  for (const bad of [null, [], {}, { ...hook, event: '' }, { ...hook, command: '' }, { ...hook, extra: 1 }])
    assert.throws(() => hookIdentity(bad), { code: 'HOOK_IDENTITY' });
  assert.throws(() => readManagedMetadata(settings, { hooks: [hook, hook] }), { code: 'HOOK_DUPLICATE' });
  assert.throws(() => readManagedMetadata(settings, { 'permissions.ask': [], hooks: null }), { code: 'OWNERSHIP_FIELD' });
});

test('should validate the entire omission list when matching exact identities (R86/C2/omissions)', () => {
  const upper = { ...entry, glob: 'PRIVATE/**' };
  for (const [patterns, code] of [[[entry, upper], 'OMISSIONS_DUPLICATE'],
    [[entry, { ...entry, glob: 'x**' }], 'POLICY_GLOBSTAR'], [null, 'OMISSIONS_SHAPE']])
    assert.throws(() => readOmissions(policy, { patterns }), { code });
  assert.throws(() => readOmissions(todo, {}), { code: 'OWNERSHIP_TARGET' });
  for (const [target, value] of [[policy, { patterns: [entry] }], [settings, { 'permissions.allow': ['a', 'A'], [deny]: [entry] }]]) {
    const result = readOmissions(target, value);
    assert.deepEqual(result, value);
    assert.notEqual(result, value);
    for (const invalid of [null, { other: [] }]) assert.throws(() => readOmissions(target, invalid), { code: 'OMISSIONS_SHAPE' });
  }
  assert.throws(() => readOmissions(settings, { 'permissions.allow': ['a', 'a'] }), { code: 'OMISSIONS_DUPLICATE' });
});

function readerManifest(schema) {
  return manifest({ [policy]: keys(spec), [todo]: { ...merged, extra: [1] },
    'AGENTS.md': { ownership: 'blocks', blocks: { a: sha('block') } }, 'CLAUDE.md': full('text') }, { schema, extra: true });
}

test('should return a detached manifest when reading schema 3 (R79/C2/manifest-schema)', t => {
  const m = readerManifest(3);
  const result = readManifest(m);
  assert.deepEqual(result, { sourceSchema: 3, needsUpdate: false, manifest: m });
  assert.notEqual(result.manifest.files[todo].extra, m.files[todo].extra);
  assert.deepEqual(checkManifest(m), []);
  for (const field of ['mode', 'sourceCommit']) {
    assert.throws(() => readManifest({ ...m, [field]: 4 }), { code: 'MANIFEST_INVALID' });
    assert.throws(() => readManifest({ ...m, [field]: undefined }), { code: 'MANIFEST_INVALID' });
  }
  const f = fixture(t, { [index]: m });
  assert.equal(success(f.script('detect')).ai.manifest.status, 'current');
  assert.equal(f.get(index), json(m));
});

for (const [label, fields] of [['absent', {}], ['valid', { mode: 'fresh', sourceCommit: null }],
  ['invalid mode', { mode: 4 }], ['invalid sourceCommit', { sourceCommit: 4 }]]) {
  test(`should refuse schema 2 before validating fields when headers are ${label} (4a R79/C2/manifest-schema)`, () => {
    const m = readerManifest(2);
    delete m.mode;
    delete m.sourceCommit;
    Object.assign(m, fields);
    const before = structuredClone(m);
    assert.throws(() => readManifest(m), {
      code: 'MANIFEST_SCHEMA', message: 'MANIFEST_SCHEMA: ' + unsupportedSchema, issues: [unsupportedSchema],
    });
    assert.deepEqual(checkManifest(m), [unsupportedSchema]);
    assert.deepEqual(m, before);
  });
}

for (const schema of [undefined, null, '2', '3', 1, 2.5, 4, [2], true]) {
  test(`should require numeric schema 3 when schema is ${JSON.stringify(schema)} (4a R79/C2/manifest-schema)`, t => {
    const m = manifest({}, { schema });
    if (schema === undefined) delete m.schema;
    const detail = 'schema must be 3';
    assert.throws(() => readManifest(m), {
      code: 'MANIFEST_SCHEMA', message: 'MANIFEST_SCHEMA: ' + detail, issues: [detail],
    });
    assert.deepEqual(checkManifest(m), [detail]);
    const f = started(t, { [index]: m });
    const before = tree(f.root);
    assert.equal(rejected(f.prepare(), 'MANIFEST_SCHEMA', index)[0].error, 'MANIFEST_SCHEMA: ' + detail);
    assert.deepEqual(tree(f.root), before);
  });
}

test('should require approval when replacing a v1 CLAUDE.md during adoption (4a R07)', t => {
  const file = 'CLAUDE.md';
  const f = started(t, { [file]: provenance });
  f.draft(file, 'replacement\n');
  const args = ['--mode', 'adopt'];
  rejected(f.prepare(args), 'APPLY_APPROVAL_REQUIRED', file);
  assert.equal(f.get(file), provenance);
  assert.equal(f.exists(index), false);
  success(f.prepareApproved([file], args));
});

test('should share reader issues when manifest fields or records are invalid (R79/C2/manifest-schema)', t => {
  for (const schema of [undefined, '3', 1, 4]) assert.throws(() => readManifest(manifest({}, { schema })), { code: 'MANIFEST_SCHEMA' });
  for (const m of [null, [], { schema: 3 }, manifest({}, { skill: '', agents: [1], codexSnippetSha256: 'bad' }),
    manifest({ [index]: merged, '../x': merged, [policy]: keys({}), [todo]: { ...merged, omissions: {} },
      'a.md': { ownership: 'blocks', blocks: { bad: 'x' } }, 'b.md': { ownership: 'full' } })]) {
    assert.throws(() => readManifest(m), e => {
      assert.deepEqual(e.issues, checkManifest(m));
      return e.code === 'MANIFEST_INVALID' && e.issues.length > 0;
    });
  }
  const f = fixture(t, { [index]: manifest({ [index]: merged }) });
  assert.equal(success(f.script('detect')).mode, 'invalid');
  refused(f.script('validate'), 1);
});

function documentRun(t, file = todo) {
  const f = started(t, { [file]: 'old\n' });
  f.draft(file, 'new\n');
  return f;
}
const approved = (f, target = todo) => success(f.prepareApproved([target])).planSha256;

test('should require the approved plan and draft bytes when committing (R02)', t => {
  const f = documentRun(t);
  const hash = approved(f);
  assert.equal(hash, sha(read(runFile(f, 'plan.json'))));
  f.draft(todo, 'unreviewed');
  refused(f.commit(hash), 4, 'APPLY_DRIFT');
  f.draft(todo, 'new\n');
  refused(f.apply('commit'), 1);
  rewritePlan(f, p => { p.ops[0].sourceSha256 = sha('another'); });
  refused(f.commit(hash), 4);
  assert.equal(f.get(todo), 'old\n');
  assert.equal(hasJournal(f), false);
});

test('should reject traversal when any writer receives an unsafe run id (R03a)', t => {
  const f = fixture(t, { 'names.json': [{ name: 'DUMMY', secret: true }] });
  for (const id of ['../../../escaped-env', '..', 'a/b', 'a\\b', '.hidden', 'x']) {
    for (const [script, ...args] of [['apply', 'init'], ['lock', 'acquire'],
      ['merge-claude-settings'], ['env-keys', 'merge', '--template', 'auto', '--keys', 'names.json']]) {
      assert.notEqual(f.script(script, [...args, '--run-id', id]).code, 0, script + id);
    }
  }
  assert.equal(f.exists('../escaped-env'), false);
});

test('should reject a linked run directory when its destination is inside the project (P15)', t => {
  const f = fixture(t, {}, { git: false });
  const root = setFilesystemRoot(f.root);
  const parts = ['.ai', '.run', f.id];
  assert.equal(secureDir(root, parts), null);
  fs.mkdirSync(f.at('real'));
  linkDir(f.at('real'), f.runDir);
  assert.throws(() => secureDir(root, parts), /link or junction rejected/);
  assert.equal(secureDir(root, ['real']), f.at('real'));
});

for (const dir of ['.ai', '.ai/.run']) {
  test(`should refuse init when ${dir} points outside the repository (R03b)`, t => {
    const f = fixture(t);
    const outside = f.at('../outside');
    fs.mkdirSync(outside);
    linkDir(outside, f.at(dir));
    if (dir === '.ai') assert.notEqual(f.script('lock', ['acquire', '--run-id', f.id]).code, 0);
    refused(f.apply('init'), 2);
    assert.deepEqual(fs.readdirSync(outside), []);
  });
}

for (const [id, dir] of [['R13a', 'vault/backup'], ['R13b', 'vault'], ['R13b', 'vault/backup/docs'], ['R13b', 'drafts']]) {
  test(`should keep both trees untouched when ${dir} is redirected (${id})`, t => {
    const target = 'docs/x.md';
    const f = documentRun(t, target);
    const hash = approved(f, target);
    const outside = f.at('../outside');
    fs.mkdirSync(outside);
    if (dir === 'vault') fs.mkdirSync(path.join(outside, 'backup'));
    if (dir === 'drafts') put(path.join(outside, todo), 'outside');
    fs.rmSync(runFile(f, dir), { recursive: true, force: true });
    linkDir(outside, runFile(f, dir));
    refused(dir === 'drafts' ? f.prepare() : f.commit(hash), dir.endsWith('docs') ? 5 : 2);
    assert.deepEqual(fs.readdirSync(dir === 'vault' ? path.join(outside, 'backup') : outside), dir === 'drafts' ? [todo] : []);
    assert.equal(f.get(target), 'old\n');
    assert.equal(f.exists(index), false);
  });
}

test('should leave the applied file when the backup directory is redirected (R13c)', t => {
  const f = documentRun(t);
  success(f.commit(approved(f)));
  const outside = f.at('../outside');
  put(path.join(outside, todo), 'outside');
  fs.renameSync(backup(f, ''), runFile(f, 'original'));
  linkDir(outside, path.resolve(backup(f, ''))); // no trailing slash: Linux refuses it for a new link
  refused(f.apply('rollback'), 6);
  assert.equal(f.get(todo), 'new\n');
});

for (const kind of ['symlink', 'hardlink']) {
  test(`should protect the victim of a backup leaf when it is a ${kind} (R13d)`, t => {
    const f = documentRun(t);
    const hash = approved(f);
    const victim = f.write('../victim', 'untouched');
    if (kind === 'symlink') {
      if (!linkFile(t, f, victim, backup(f, todo))) return;
    } else fs.linkSync(victim, backup(f, todo));
    if (kind === 'symlink') {
      refused(f.commit(hash), 5);
      assert.equal(f.get(todo), 'old\n');
    } else {
      // Atomic rename replaces a hard link without writing through it.
      success(f.commit(hash));
      assert.equal(read(backup(f, todo)), 'old\n');
      assert.equal(f.get(todo), 'new\n');
    }
    assert.equal(read(victim), 'untouched');
  });
}

const block = id => `<!-- project-setup:begin id=${id} -->\nbody\n<!-- project-setup:end id=${id} -->\n`;
for (const [kind, example] of [
  ['tilde fence', '  ~~~md\n```js\n' + block('example') + '  ~~~~  '],
  ['four backticks', '````md\n```\n' + block('example') + '````js\n' + block('sample') + '~~~~\n````'],
  ['inline code', '```npm test```'],
  ['a bullet with a fenced notes example', '- ```md\n' + block('notes').replace(/^(.+)/gm, '  $1') + '  ```'],
  ['consecutive numbered fences', '1) ```js\n   one\n   ```\n2) ~~~md\n   two\n   ~~~'],
  ['a bullet with inline code', '- Run `npm test`.'],
]) {
  test('should upsert exactly one visible block after ' + kind, () => {
    const original = 'before\n' + example + '\nafter\n';
    const upsert = text => upsertBlock(text, 'notes', 'body', 'md');
    const once = upsert(original);
    assert.equal(once, original + '\n' + block('notes'));
    assert.equal(upsert(once), once);
    const { blocks, errors } = parseBlocks(once);
    assert.deepEqual(errors, []);
    assert.deepEqual(blocks.map(b => b.id), ['notes']);
  });
}

const unclosed = 'before\n```js\ncode\n';
test('should refuse an upsert hidden by an unclosed code fence', () => {
  assert.throws(() => upsertBlock(unclosed, 'notes', 'body', 'md'), /unclosed code fence/i);
});

test('should stage nothing when blocks upsert encounters an unclosed code fence', t => {
  const f = started(t, { 'AGENTS.md': unclosed, 'body.md': 'body' });
  const r = f.script('blocks', ['upsert', '--file', 'AGENTS.md', '--id', 'notes', '--content', 'body.md', '--run-id', f.id]);
  assert.ok(r.code > 0);
  assert.match(r.stdout + r.stderr, /unclosed code fence/i);
  assert.doesNotMatch(r.stdout + r.stderr, /(?:\n|\\n)\s*at /);
  assert.deepEqual(tree(runFile(f, 'drafts')), {});
  assert.equal(f.get('AGENTS.md'), unclosed);
});

const recordedBlocks = text => ({ ownership: 'blocks', blocks: blockHashes(text).hashes });
for (const [target, before, after] of [
  ['AGENTS.md', 'user\n' + block('a'), block('a')],
  ['CLAUDE.md', 'note\n', 'edit\n' + block('a')],
  ['AGENTS.md', block('a') + block('b'), block('a')],
  ['AGENTS.md', block('a') + block('b'), block('b') + block('a')],
  ['.claude/agents/reviewer.md', 'local\n', asset('assets/wrappers/claude-reviewer.md')],
]) {
  test(`should require approval when changing ${target} outside its blocks (R07 R29, ${after === block('a') ? before.startsWith('user') ? 'user section' : 'removal' : 'edit'})`, t => {
    const record = recordedBlocks(before);
    const f = started(t, { [target]: before,
      ...(Object.keys(record.blocks).length && { [index]: manifest({ [target]: record }) }) });
    f.draft(target, after);
    approval(f.prepare(), target);
    const wrong = refused(f.prepareApproved([todo]), 3, 'APPLY_PLAN_REJECTED');
    assert.deepEqual(wrong.errors.map(e => e.code), ['APPLY_APPROVAL_REQUIRED', 'APPLY_APPROVAL_UNRELATED']);
    assert.equal(success(f.prepareApproved([target])).ops[0].userContentChange, true);
  });
}

test('should keep outside text when only managed blocks change (R07 R29)', t => {
  const f = started(t, { 'AGENTS.md': 'user\n' + block('a'), '.gitignore': 'build/\n', [todo]: 'old\n',
    [index]: manifest({ [todo]: merged, 'AGENTS.md': recordedBlocks(block('a')) }) });
  f.draft('AGENTS.md', 'user\n' + block('a').replace('body', 'new'));
  f.draft('.gitignore', 'build/\n\n# project-setup:begin id=ignore\ncache/\n# project-setup:end id=ignore\n');
  f.draft(todo, 'changed\n');
  const p = success(f.prepare());
  assert.deepEqual(p.ops.map(o => o.userContentChange), [false, false, false]);
  success(f.commit(p.planSha256));
  assert.equal(f.get('AGENTS.md'), 'user\n' + block('a').replace('body', 'new'));
  assert.equal(records(f)[todo].ownership, 'merged');
});

const tracked = block('orchid'), extra = block('iris');
const local = tracked.replace('body', 'owner_marker'), replacement = tracked.replace('body', 'draft_marker');
for (const [state, record, installed, draft] of [
  ['edited and kept', tracked, local, local],
  ['edited and replaced', tracked, local, replacement],
  ['edited and restored', tracked, local, tracked],
  ['unrecorded and kept', '', local, local],
  ['unrecorded and replaced', '', local, replacement],
  ['removed and kept absent', tracked, '', ''],
  ['removed and restored', tracked, '', tracked],
]) {
  test(`should require approval when a block is ${state} beside an intact block (A5.2)`, t => {
    const target = 'AGENTS.md', intact = block('tulip');
    const f = started(t, { [target]: intact + installed, [index]: manifest({ [target]: recordedBlocks(intact + record) }) });
    f.draft(target, intact + draft + extra);
    const [error] = approval(f.prepare(), target);
    const [op] = success(f.prepareApproved([target])).ops;
    for (const reason of [error.error, op.userContentReasons.join(' ')]) {
      assert.match(reason, /\borchid\b/);
      assert.doesNotMatch(reason, /tulip|iris|owner_marker|draft_marker|[a-f0-9]{64}/i);
    }
  });
}

for (const [state, record, before, after, expected] of [
  ['the only recorded block was removed', recordedBlocks(tracked), '', extra, true],
  ['the file has no record', undefined, local, replacement, true],
  ['a merged file has a block', merged, local, replacement, true],
  ['a merged file lost its only recorded block', { ...merged, blocks: recordedBlocks(tracked).blocks }, '', extra, true],
  ['a merged file has an empty block map', { ...merged, blocks: {} }, 'old\n', 'new\n', false],
  ['a merged record has null blocks', { ...merged, blocks: null }, local, replacement, 'MANIFEST_INVALID'],
  ['a merged record has a list of blocks', { ...merged, blocks: [] }, local, replacement, 'MANIFEST_INVALID'],
  ['a full file has a block', full(local), local, replacement, false],
  ['a new block follows a recorded block', recordedBlocks(tracked), tracked, tracked + extra, false],
]) {
  test(`should check block ownership when ${state} (A5.2)`, t => {
    const target = 'CLAUDE.md';
    const m = manifest({ [target]: record });
    const f = started(t, { [target]: before, [index]: m });
    f.draft(target, after);
    if (expected === 'MANIFEST_INVALID') {
      const [error] = rejected(f.prepare(), expected, index);
      assert.equal(error.error, 'MANIFEST_INVALID: invalid manifest');
      assert.throws(() => readManifest(m), {
        code: expected, issues: [`files["${target}"].blocks must map ids to sha256 hex`],
      });
      return;
    }
    if (expected) assert.match(approval(f.prepare(), target)[0].error, /\borchid\b/);
    const [op] = success(expected ? f.prepareApproved([target]) : f.prepare()).ops;
    assert.equal(op.userContentChange, expected);
    if (expected) assert.match(op.userContentReasons.join(' '), /\borchid\b/);
  });
}

for (const own of [undefined, 'merged']) {
  test(`should record ${own ?? 'full'} when a merged canonical agent is written with ${own ? 'a merged request' : 'no request'} (agent-merge)`, t => {
    const agent = '.ai/agents/reviewer.md';
    const f = started(t, { [agent]: 'shipped\n', [index]: manifest({ [agent]: full('shipped\n') }) });
    f.draft(agent, 'shipped v4\nuser line\n');
    if (own) request(f, 'ownership.json', { [agent]: own });
    if (own) approval(f.prepare(), agent);
    const plan = success(own ? f.prepareApproved([agent]) : f.prepare());
    success(f.commit(plan.planSha256));
    assert.equal(records(f)[agent].ownership, own ?? 'full');
    success(f.apply('cleanup'));
    success(f.script('lock', ['release', '--run-id', f.id]));
    f.begin();
    const before = f.get(agent);
    f.draft(agent, lfSource(agent));
    const [{ diff }] = reviewedWrite(f);
    assert.equal(replay(before, diff, agent).text, f.get(agent));
  });
}

const model = { CLAUDE_CODE_SUBAGENT_MODEL: 'existing' };
for (const [name, before, after] of [
  ['adding', {}, { env: model }], ['changing', { env: model }, { env: { CLAUDE_CODE_SUBAGENT_MODEL: 'new' } }],
  ['removing', { env: model }, {}],
]) {
  test(`should require approval when ${name} settings env in an existing file (P14)`, t => {
    const f = started(t, { [settings]: before });
    f.draft(settings, after);
    approval(f.prepare(), settings);
    assert.equal(success(f.prepareApproved([settings])).ops[0].userContentChange, true);
  });
}
test('should accept env without approval when settings are absent (P14)', t => {
  const f = started(t);
  f.draft(settings, { env: model });
  assert.equal(success(f.prepare()).ops[0].userContentChange, false);
});

test('should protect existing keys when appending permissions (R29 R29/C2/approval-noop)', t => {
  const base = { $schema: 'local', permissions: { allow: ['a'], deny: ['x', 'y'] }, hooks: {} };
  const f = started(t, { [settings]: base });
  f.draft(settings, { ...base, permissions: { ...base.permissions, deny: ['x', 'y', 'z'] } });
  assert.equal(success(f.prepare()).ops[0].userContentChange, false);
  for (const edit of [{ $schema: 'other' }, { hooks: null }, ...[{ deny: ['x'] }, { deny: ['y', 'x'] }, { allow: [] }]
    .map(change => ({ permissions: { ...base.permissions, ...change } }))]) {
    f.draft(settings, { ...base, ...edit });
    approval(f.prepare(), settings);
  }
});

test('should require approval when replacing malformed permissions (R38)', t => {
  const f = started(t);
  for (const [before, after] of [[{ deny: 'x' }, { deny: [] }], [{ deny: 'x' }, { deny: ['d'] }],
    [[], { deny: ['d'] }], [{ allow: {} }, { allow: [] }]]) {
    f.write(settings, { permissions: before });
    f.draft(settings, { permissions: after });
    assert.match(approval(f.prepare(), settings)[0].error, /malformed/);
  }
  f.write(settings, { permissions: { deny: 'x' } });
  f.draft(settings, { permissions: { deny: 'x', allow: ['a'] } });
  approval(f.prepare(), settings);
  f.draft(settings, { permissions: { deny: 'x' }, $schema: 'fixture' });
  prepare(f);
});

for (const [target, code, vault = false] of [
  ['src/x.ts', 'APPLY_WRITE_SCOPE'], ['docs/node_modules/a', 'APPLY_WRITE_DENIED'],
  [index, 'APPLY_MANIFEST_DRAFT'], ['.env.example', 'APPLY_SECRET_TARGET'],
  ['docs/secrets/file', 'APPLY_SECRET_TARGET'], ['docs/readme.md', 'APPLY_VAULT_TARGET', true],
  ['docs/secrets/file', 'APPLY_VAULT_TARGET', true],
]) {
  test(`should refuse ${target} when staged in ${vault ? 'vault' : 'drafts'} (R02/C2/diff-safety ${vault ? 'R08' : 'S09'})`, t => {
    const f = started(t);
    const source = vault ? request(f, 'vault/files/' + target, 'X=\n') : f.draft(target, 'X=\n');
    const options = { preload: forbidReads(f, target === index ? [source] : [source, target]) };
    refused(f.diff(options), 3, code);
    rejected(f.prepare([], options), code, target);
    assert.equal(f.exists(target), false);
  });
}

test('should refuse non-text drafts when rendering a review (R02/C2/diff-safety)', t => {
  const f = started(t);
  for (const body of ['x\0y', Buffer.from([0xff])]) {
    f.draft(todo, body);
    refused(f.diff(), 3, 'APPLY_DIFF_TEXT');
  }
  fs.mkdirSync(f.at(todo));
  refused(f.diff(), 3, 'APPLY_TARGET_TYPE');
  rejected(f.prepare(), 'APPLY_TARGET_TYPE', todo);
});

test('should refuse duplicate targets when a vault and a draft overlap (R02/C2/diff-safety)', t => {
  const f = started(t);
  f.draft(todo, 'x');
  request(f, 'vault/files/' + todo, 'y');
  refused(f.diff(), 3, 'APPLY_DUPLICATE_TARGET');
  rejected(f.prepare(), 'APPLY_DUPLICATE_TARGET', todo);
});

test('should protect installed project patterns when the draft would remove them (R02/C2/diff-safety)', t => {
  const target = 'docs/private.md';
  const f = started(t, { [policy]: { schema: 2, patterns: [], projectPatterns: [{ ...entry, glob: target }] } });
  f.draft(policy, { schema: 1, patterns: [] });
  f.draft(target, 'private');
  refused(f.diff(), 3, 'APPLY_SECRET_TARGET');
  rejected(f.prepareApproved([policy]), 'APPLY_SECRET_TARGET', target);
});

// Replay unified hunks using the old text only. Keep CR bytes and apply the standard
// no-newline marker to the preceding record, including a shared context line.
function replay(before, diff, label) {
  const old = before.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const out = [], hunks = [];
  assert.equal(typeof diff, 'string', label);
  const rows = diff.split('\n');
  assert.match(rows[0], /^--- /, label);
  assert.match(rows[1], /^\+\+\+ /, label);
  assert.equal(rows.pop(), '', label);
  let pos = 0, edits = 0;
  for (let i = 2; i < rows.length;) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(rows[i++]);
    assert.ok(header, label + ': ' + rows[i - 1]);
    const [, a, n = '1', b, m = '1'] = header;
    const start = Number(a) - Number(n !== '0'), next = Number(b) - Number(m !== '0');
    assert.ok(start >= pos && start <= old.length, label);
    out.push(...old.slice(pos, start));
    assert.equal(out.length, next, label);
    pos = start;
    const signs = [];
    while (i < rows.length && !rows[i].startsWith('@@ ')) {
      const row = rows[i++], sign = row[0];
      assert.match(row, /^[ +\-]/, label);
      const partial = rows[i] === '\\ No newline at end of file';
      if (partial) i++;
      const line = row.slice(1) + (partial ? '' : '\n');
      if (sign !== '+') assert.equal(old[pos++], line, label);
      if (sign !== '-') out.push(line);
      if (sign !== ' ') edits++;
      signs.push(sign);
    }
    assert.equal(pos - start, Number(n), label);
    assert.equal(out.length - next, Number(m), label);
    hunks.push(signs.join(''));
  }
  assert.ok(edits > 0, label);
  return { text: out.concat(old.slice(pos)).join(''), edits, hunks };
}

const reviewer = '.ai/agents/reviewer.md';
const shippedSources = new Map([
  ...units.map(u => [u.target, u.source]),
  [policy, 'data/secret-paths.json'],
  [reviewer, 'assets/agents/reviewer.md'],
  ['.ai/agents/docs-sync.md', 'assets/agents/docs-sync.md'],
  ['.claude/agents/reviewer.md', 'assets/wrappers/claude-reviewer.md'],
  ['.claude/agents/docs-sync.md', 'assets/wrappers/claude-docs-sync.md'],
  ['.codex/agents/reviewer.toml', 'assets/wrappers/codex-reviewer.toml'],
  ['.codex/agents/docs_sync.toml', 'assets/wrappers/codex-docs_sync.toml'],
]);
const lfSource = target => asset(shippedSources.get(target)).replaceAll('\r\n', '\n');

function reviewedWrite(f, approvals = []) {
  const preview = success(f.diff());
  const hash = approvals.length ? success(f.prepareApproved(approvals)).planSha256 : prepare(f);
  const review = success(f.diff());
  assert.equal(review.planSha256, hash);
  assert.deepEqual(review.files, preview.files);
  success(f.commit(hash));
  return review.files;
}

test('should compare each new shipped target to its own source when drafts use CRLF (A5.1)', t => {
  const f = started(t);
  for (const target of shippedSources.keys()) if (target !== policy) f.draft(target, lfSource(target).replaceAll('\n', '\r\n'));
  success(merge(f));
  f.draft(policy, lfSource(policy).replaceAll('\n', '\r\n'));
  const other = 'docs/reviewer.md';
  f.draft(other, lfSource(reviewer));
  const files = reviewedWrite(f);
  for (const [target, source] of shippedSources) {
    const { action, diff, note } = files.find(o => o.target === target);
    assert.equal(action, 'create');
    assert.ok(diff === null, target);
    assert.equal(f.get(target), lfSource(target));
    for (const field of [source, asset('VERSION').trim(), sha(f.get(target))]) assert.ok(note?.includes(field), target);
  }
  assert.equal(replay('', files.find(o => o.target === other).diff, other).text, f.get(other));
});

test('should compare an edited new agent to its shipped source (A7.B2)', t => {
  const f = started(t);
  const source = shippedSources.get(reviewer), before = lfSource(reviewer);
  const draft = before + 'Owner line\n';
  f.draft(reviewer, draft.replaceAll('\n', '\r\n'));
  const [{ diff, note }] = reviewedWrite(f);
  assert.ok(diff?.split('\n')[0].includes(source));
  for (const field of [source, asset('VERSION').trim(), sha(draft)]) assert.ok(note?.includes(field));
  const result = replay(before, diff, reviewer);
  assert.equal(result.text, f.get(reviewer));
  assert.equal(result.edits, 1);
});

for (const [state, record, approve] of [
  ['recorded', full('installed\n'), false], ['edited', full('older\n'), true],
  ['unrecorded', undefined, true], ['merged', merged, false],
]) {
  test(`should diff against installed bytes when modifying ${state} runtime and agent files (A5.1)`, t => {
    const targets = [units[0].target, reviewer], before = 'installed\r\n';
    const f = started(t, { ...runtime, [targets[0]]: before, [reviewer]: before,
      [index]: manifest(Object.fromEntries(targets.map(target => [target, record]))) });
    request(f, inputs, units.slice(1).map(u => u.target));
    for (const target of targets) f.draft(target, lfSource(target));
    const files = reviewedWrite(f, approve ? targets : []);
    for (const target of targets) {
      const { action, diff } = files.find(o => o.target === target);
      assert.equal(action, 'modify');
      if (state === 'recorded' && target in runtime) assert.equal(diff, null);
      else assert.equal(replay(before, diff, target).text, f.get(target));
    }
  });
}

for (const [from, to] of [['modify', 'create'], ['create', 'modify']]) {
  test(`should reject a prepared ${from} when rewritten as ${to} (A5.1)`, t => {
    const f = started(t, from === 'modify' ? { [reviewer]: 'installed\n' } : {});
    f.draft(reviewer, lfSource(reviewer));
    if (from === 'modify') approved(f, reviewer);
    else prepare(f);
    const hash = rewritePlan(f, p => { p.ops[0].action = to; });
    for (const r of [f.diff(), f.commit(hash)]) refused(r, 1, 'APPLY_PLAN_INVALID');
  });
}

test('should refuse a new shipped target when it appears after the drift check (A5.1)', t => {
  const f = started(t);
  const draft = f.draft(reviewer, lfSource(reviewer));
  prepare(f);
  fs.mkdirSync(path.dirname(f.at(reviewer)), { recursive: true });
  // The first read binds the draft. The second loads the bytes for the prepared review.
  const preload = put(path.join(f.tmp, 'appear.mjs'), `import fs from 'node:fs';
    const read = fs.readFileSync;
    let count = 0;
    fs.readFileSync = function (file, ...args) {
      if (file === ${JSON.stringify(draft)} && ++count === 2) fs.writeFileSync(${JSON.stringify(f.at(reviewer))}, 'late');
      return read(file, ...args);
    };`);
  const r = f.diff({ preload });
  assert.equal(f.get(reviewer), 'late');
  refused(r, 4, 'APPLY_DRIFT');
});

function previews(t, pairs) {
  const f = fixture(t, {}, { git: false });
  const expected = new Map();
  for (const [i, pair] of pairs.entries()) {
    const file = 'docs/case-' + i + '.md';
    expected.set(file, pair);
    f.write(file, pair[0]);
    f.draft(file, pair[1]);
  }
  const { files } = success(f.diff());
  assert.deepEqual(files.map(o => o.target).sort(), [...expected.keys()].sort());
  return files.map(file => {
    const { target, diff } = file;
    const [before, draft, edits] = expected.get(target);
    // Commit keeps the line endings of the installed file and ends the text with a newline.
    const text = draft.replace(/\r\n/g, '\n');
    const lf = text.endsWith('\n') ? text : text + '\n';
    if (file.action === 'unchanged') { assert.equal(diff, null, target); return { file }; }
    const after = before.includes('\r\n') ? lf.replace(/\n/g, '\r\n') : lf;
    const label = target + ' ' + JSON.stringify([before, after]);
    const result = replay(before, diff, label);
    assert.equal(result.text, after, label);
    if (edits !== undefined) assert.equal(result.edits, edits, label);
    return { ...result, file };
  });
}

test('should reconstruct each draft when insertions and deletions have repeated neighbours (A2.10)', t => {
  const pairs = [['', 'first\n', 1], ['last\n', '', 2], ['one\n\n', '\n', 1],
    ['a\nb\na\nb\n', 'b\na\nb\na\n', 2], ['A\nB\nC\nD\n', 'X\nB\nC\nY\n', 4]];
  for (const size of [1, 2, 5, 8, 15]) {
    const lines = Array.from({ length: size }, (_, i) => ['same\n', '\n', 'same\n', 'other\n'][i % 4]);
    for (let i = 0; i <= size; i++) {
      const copy = lines.slice();
      copy.splice(i, 0, i % 2 ? 'same\n' : '@@ inserted\n');
      pairs.push([lines.join(''), copy.join(''), 1], [copy.join(''), lines.join(''), 1]);
    }
  }
  previews(t, pairs);
});

test('should show only the changed line when the installed file has CRLF and the draft has LF (A2.10)', t => {
  const [result] = previews(t, [['a\r\nb\r\nc\r\n', 'a\nX\nc\n', 2]]);
  assert.deepEqual(result.hunks, [' -+ ']);
});

test('should show three context lines when separate changes shift the next hunk (A2.10)', t => {
  const lines = Array.from({ length: 24 }, (_, i) => i + '\n');
  const changed = lines.slice();
  changed.splice(18, 1);
  changed.splice(5, 0, 'extra\n');
  const [result] = previews(t, [[lines.join(''), changed.join(''), 2]]);
  assert.deepEqual(result.hunks, ['   +   ', '   -   ']);
});

test('should reconstruct exact bytes when text has no final newline or mixed endings (A2.10)', t => {
  previews(t, [['', 'x'], ['x', ''], ['a\nb', 'a\nc'], ['a\nb', 'x\nb'], ['a\r\nb\n', 'a\r\nc\n']]);
});

for (const [kind, a, b] of [['line endings', 'a\r\nb\r\n', 'a\nb\n'], ['last newline', 'a\nb', 'a\nb\n']]) {
  test('should state the difference without a diff when drafts differ only in the ' + kind + ' (A2.10)', t => {
    for (const { file } of previews(t, [[a, b], [b, a]])) {
      const notice = kind === 'line endings' ? /CRLF|line.?endings?|EOL/i : /newline/i;
      assert.match(JSON.stringify(file), notice);
    }
  });
}

test('should show a stable redacted review when preparing a mixed draft (R02/C2/diff-output R08 R86/C2/mixed-transaction)', t => {
  const f = started(t, { [todo]: 'old\r\n', 'docs/a.md': 'same\n',
    '.env.example': 'PORT=3210\n', 'names.json': [{ name: 'X' }] });
  f.draft(todo, 'new\n');
  f.draft('docs/a.md', 'same\n');
  f.draft('docs/b.md', 'B\n');
  success(f.script('env-keys', ['merge', '--template', 'auto', '--keys', 'names.json', '--run-id', f.id]));
  const review = success(f.diff());
  assert.deepEqual(review.files, [
    { target: todo, action: 'modify', diff: '--- "a/TODO.md"\n+++ "b/TODO.md"\n@@ -1,1 +1,1 @@\n-old\r\n+new\r\n' },
    { target: 'docs/a.md', action: 'unchanged', diff: null },
    { target: 'docs/b.md', action: 'create', diff: '--- /dev/null\n+++ "b/docs/b.md"\n@@ -0,0 +1,1 @@\n+B\n' },
  ]);
  assert.deepEqual(review.vault, [{ target: '.env.example', action: 'modify', classification: 'env-template',
    unchanged: 1, added: [{ name: 'X', line: 6, valueState: 'empty' }], removed: [], commentedOut: [], newLines: [
      { line: 4, text: '# --- Other ---' }, { line: 5, text: '# (optional, non-secret)' }, { line: 6, text: 'X=' }] }]);
  assert.equal(review.prepared, false);
  assert.equal(review.metadataOps, null);
  assert.equal(fs.existsSync(runFile(f, 'plan.json')), false);
  const hash = approved(f);
  const result = f.diff();
  assert.deepEqual(success(result), { ...review, prepared: true, planSha256: hash, metadataOps: [], metadataRequests: null,
    manifest: { target: '.ai/manifest.json', action: 'create' } });
  assert.doesNotMatch(JSON.stringify(result.json.vault), /3210/);
  assert.equal(f.get(todo), 'old\r\n');
  success(f.commit(hash));
  assert.equal(f.get(todo), 'new\r\n');
  assert.equal(f.exists('.env.example'), true);
  assert.equal(records(f)['docs/a.md'], undefined);
  assert.deepEqual(journal(f), ['.env.example', todo, 'docs/b.md', index]);
});

test('should require approval without exposing values when editing an existing template (R29)', t => {
  const f = started(t, { '.env.example': 'PORT=30123\n', 'names.json': [{ name: 'EXTRA', secret: false }] });
  success(f.script('env-keys', ['merge', '--template', 'auto', '--keys', 'names.json', '--run-id', f.id]));
  prepare(f);
  boundTemplate(f, 'PORT=30123\n', 'PORT=40123\n');
  const r = f.prepare();
  approval(r, '.env.example');
  assert.doesNotMatch(r.stdout + r.stderr, /30123|40123/);
});

test('should review without spawning git when the root has spaces and no repository (R02/C2/no-git)', t => {
  const f = started(t);
  f.draft(todo, 'text\n');
  const preload = put(path.join(f.tmp, 'no-git.mjs'), `import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    for (const key of ['exec','execSync','execFile','execFileSync','spawn','spawnSync']) cp[key] = () => process.exit(92);
    syncBuiltinESMExports();`);
  const root = f.at('../root with spaces');
  for (const prepared of [false, true]) {
    if (prepared) prepare(f);
    fs.mkdirSync(root, { recursive: true });
    fs.cpSync(f.at('.ai'), path.join(root, '.ai'), { recursive: true });
    for (const [project, cwd] of [[root, f.tmp], ['.', root]]) {
      const review = success(f.apply('diff', ['--project', project], { cwd, preload }));
      assert.equal(review.prepared, prepared);
      assert.equal(review.files[0].target, todo);
    }
  }
});

test('should reject unrelated approvals when the target is unchanged (R29/C2/approval-noop P8)', t => {
  const f = started(t, { [todo]: 'same\n', [index]: manifest({ [todo]: merged }) });
  f.draft(todo, 'same\n');
  for (const unrelated of ['*', 'docs/', 'docs/other.md', todo])
    rejected(f.prepareApproved([unrelated]), 'APPLY_APPROVAL_UNRELATED', unrelated);
  const before = f.get(lock);
  const hash = prepare(f);
  assert.equal(staged(f, 'plan.json').manifestAfter, null);
  assert.equal(success(f.commit(hash)).committed, false);
  assert.equal(hasJournal(f), false);
  assert.equal(f.get(lock), before);
  assert.equal(f.get(index), json(manifest({ [todo]: merged })));
  success(f.script('lock', ['release', '--run-id', f.id]));
  refused(f.commit(hash), 2);
});

test('should create no manifest when an empty run commits (R29/C2/approval-noop)', t => {
  const f = fixture(t);
  refused(f.diff(), 2, 'APPLY_RUN_MISSING');
  f.begin();
  assert.deepEqual(success(f.diff()).files, []);
  assert.equal(commit(f).committed, false);
  assert.equal(f.exists(index), false);
  assert.equal(hasJournal(f), false);
});

const ordinary = 'docs/input.md';
for (const [before, after] of [['old', 'changed'], [null, 'added'], ['old', null]]) {
  test(`should refuse commit when a declared input is ${after ?? 'removed'} after prepare (R80/C2/input-binding P9)`, t => {
    const f = started(t, before ? { [ordinary]: before } : {});
    f.draft(todo, 'new\n');
    request(f, inputs, [ordinary]);
    const hash = prepare(f);
    assert.deepEqual(staged(f, 'plan.json').inputs.find(i => i.target === ordinary),
      { target: ordinary, preRawSha: before && sha(before) });
    if (after) f.write(ordinary, after);
    else fs.unlinkSync(f.at(ordinary));
    const owner = f.get(lock);
    for (const r of [f.commit(hash), f.diff()])
      assert.deepEqual(refused(r, 4, 'APPLY_DRIFT').drift, [{ target: ordinary, what: 'transaction input changed since prepare' }]);
    assert.equal(f.exists(todo), false);
    assert.equal(hasJournal(f), false);
    assert.equal(f.get(lock), owner);
  });
}

test('should report drift once per role in order when multiple bindings change (R80/C2/input-binding)', t => {
  const f = started(t, { [todo]: 'same\n' });
  f.draft(todo, 'same\n');
  request(f, inputs, [todo, ordinary]);
  const hash = prepare(f);
  f.write('unbound.md', 'unrelated');
  assert.equal(success(f.commit(hash)).committed, false);
  f.write(todo, 'edit');
  f.write(ordinary, 'new');
  f.draft(todo, 'edit');
  f.draft('docs/extra.md', 'extra');
  request(f, 'ownership.json', {});
  for (const r of [f.diff(), f.commit(hash)]) assert.deepEqual(refused(r, 4, 'APPLY_DRIFT').drift.map(d => d.target),
    ['.ai/.run/' + f.id, todo, ordinary, todo, 'ownership.json']);
  assert.equal(hasJournal(f), false);
});

for (const [target, code] of [['src/main.ts', 'APPLY_WRITE_SCOPE'], ['docs/secrets/x', 'APPLY_SECRET_TARGET']]) {
  test(`should reject a bound operation when a hash-approved plan targets ${target} (${target.startsWith('src/') ? 'P21 ' : ''}R80/C2/input-binding R02/C2/diff-safety)`, t => {
    const f = started(t);
    f.draft('docs/new.md', 'body\n');
    prepare(f);
    fs.unlinkSync(runFile(f, 'drafts/docs/new.md'));
    f.draft(target, 'body\n');
    const hash = rewritePlan(f, p => {
      p.ops[0].target = target;
      p.ops[0].source = 'drafts/' + target;
      p.sourceInventory[0].target = target;
      p.inputs.find(i => i.target === 'docs/new.md').target = target;
      delete p.manifestAfter.files['docs/new.md'];
      p.manifestAfter.files[target] = target.startsWith('docs/') ? merged : full('body\n');
    });
    const owner = f.get(lock);
    const options = { preload: forbidReads(f, [f.at(target), runFile(f, 'drafts/' + target)]) };
    refused(f.commit(hash, options), 3, code);
    refused(f.diff(options), 3, code);
    assert.equal(f.exists(target), false);
    assert.equal(hasJournal(f), false);
    assert.equal(f.get(lock), owner);
  });
}

test('should reject inconsistent bindings when a plan is rehashed (R80/C2/input-binding)', t => {
  const f = started(t);
  f.draft(todo, 'change');
  request(f, inputs, [ordinary]);
  prepare(f);
  const original = staged(f, 'plan.json');
  for (const edit of [
    p => p.inputs.pop(), p => p.inputs.shift(), p => p.inputs.push(p.inputs[0]),
    p => p.inputs.push({ target: 'docs/extra', preRawSha: null }),
    p => p.ops[0].preRawSha = sha('wrong'), p => p.metadata.transactionInputs = [1],
  ]) {
    request(f, 'plan.json', original);
    const hash = rewritePlan(f, edit);
    for (const r of [f.diff(), f.commit(hash)]) refused(r, 1, 'APPLY_PLAN_INVALID');
  }
  const hash = rewritePlan(f, p => { delete p.planSchema; });
  refused(f.commit(hash), 1, 'APPLY_PLAN_SCHEMA');
  assert.equal(hasJournal(f), false);
  commit(f);
});


test('should record only approved ownership when metadata is added after prepare (R15)', t => {
  const f = documentRun(t);
  const hash = approved(f);
  for (const [target, value, code] of [[todo, 'keys', 'APPLY_OWNERSHIP_VALUE'], [todo, 'bad', 'APPLY_OWNERSHIP_VALUE'],
    ['src/x', 'full', 'APPLY_METADATA_UNKNOWN']]) {
    request(f, 'ownership.json', { [target]: value });
    rejected(f.prepare(), code, target);
  }
  request(f, 'ownership.json', { [todo]: 'full' });
  assert.equal(refused(f.commit(hash), 4, 'APPLY_DRIFT').drift[0].target, 'ownership.json');
  const plan = success(f.prepareApproved([todo]));
  assert.deepEqual(plan.ownershipOverrides, { [todo]: 'full' });
  request(f, managed, { [settings]: { [deny]: [] } });
  refused(f.commit(plan.planSha256), 4, 'APPLY_DRIFT');
  assert.equal(f.get(todo), 'old\n');
  fs.unlinkSync(runFile(f, managed));
  success(f.commit(plan.planSha256));
  assert.deepEqual(records(f)[todo], full('new\n'));
});

for (const [name, key, value] of [['ownership.json', 'ownership', {}], [managed, 'managedKeys', {}],
  ['omissions.json', 'omissions', {}], ['manifest-metadata.json', 'manifestMetadata', {}], [inputs, 'transactionInputs', []]]) {
  test(`should bind presence and raw bytes when reading ${name} (R15/C2/metadata-binding)`, t => {
    const f = started(t);
    const missing = prepare(f);
    for (const [data, code] of [['{', 'APPLY_INPUT_JSON'], ['null', 'APPLY_INPUT_SHAPE']]) {
      request(f, name, data);
      rejected(f.prepare(), code, name);
    }
    const file = request(f, name, value);
    refused(f.commit(missing), 4, 'APPLY_DRIFT');
    const hash = prepare(f);
    const { metadata } = staged(f, 'plan.json');
    assert.deepEqual(metadata[key], value);
    assert.equal(metadata[key + 'Sha256'], sha(json(value)));
    request(f, name, json(value) + ' ');
    for (const r of [f.diff(), f.commit(hash)]) assert.equal(refused(r, 4, 'APPLY_DRIFT').drift[0].target, name);
    fs.unlinkSync(file);
    refused(f.commit(hash), 4, 'APPLY_DRIFT');
    assert.equal(hasJournal(f), false);
  });
}

test('should reject unsafe or duplicate paths when declaring inputs (R15/C2/metadata-binding)', t => {
  const f = started(t);
  for (const [list, code] of [[[ordinary, ordinary], 'APPLY_INPUT_SHAPE'], [['../x'], 'APPLY_PATH'],
    [['.ai/.run/a'], 'APPLY_PATH'], [['src/x'], 'APPLY_WRITE_SCOPE'], [['docs/secrets/x'], 'APPLY_PATH'],
    [['.codex/config.toml'], 'APPLY_WRITE_DENIED']]) {
    request(f, inputs, list);
    refused(f.diff(), 3, code);
    assert.equal(refused(f.prepare(), 3, 'APPLY_PLAN_REJECTED').errors[0].code, code);
  }
});

for (const state of ['present', 'deleted', 'absent']) for (const phase of ['prepare', 'stored plan']) {
  test(`should refuse protected metadata alone in ${phase} when settings are ${state} (F2)`, t => {
    const f = started(t, { [index]: manifest({ [settings]: keys({}) }) });
    if (state !== 'absent') f.write(settings, {});
    request(f, managed, { [settings]: { hooks: [hook] } });
    const plan = success(f.prepare());
    assert.deepEqual(plan.ops, []);
    assert.equal(plan.metadataOps[0].target, settings);
    success(f.diff());
    const protectedPolicy = { ...spec, projectPatterns: [{ anchor: 'root', glob: settings }] };
    f.write(policy, protectedPolicy);
    if (state === 'deleted') fs.unlinkSync(f.at(settings));
    const options = { preload: forbidReads(f, [settings]) };
    if (phase === 'prepare') return rejected(f.prepare([], options), 'APPLY_SECRET_TARGET', settings);
    const hash = rewritePlan(f, p => { p.inputs.find(i => i.target === policy).preRawSha = sha(json(protectedPolicy)); });
    for (const r of [f.diff(options), f.commit(hash, options)]) refused(r, 1, 'APPLY_PLAN_INVALID');
  });
}
test('should require explicit ownership when adopting unchanged settings (R86/C2/metadata-only)', t => {
  const f = started(t, { [settings]: {} });
  f.draft(settings, {});
  request(f, 'ownership.json', { [settings]: 'keys' });
  approval(f.prepare(), settings);
  const p = success(f.prepareApproved([settings]));
  assert.equal(p.changed, 0);
  assert.deepEqual(p.metadataOps.map(o => [o.target, o.before, o.after, o.requiresApproval]),
    [[settings, null, keys({}), true]]);
  success(f.commit(p.planSha256));
  assert.deepEqual(journal(f), [index]);
  assert.deepEqual(records(f), { [settings]: keys({}) });
});

test('should require approval only for destructive changes when patching metadata (R86/C2/metadata-only R86/C2/omissions)', t => {
  const meta = { [deny]: ['a', 'b'], hooks: [hook] };
  const f = started(t, { [index]: manifest({ [settings]: keys(meta), [policy]: keys(spec) }),
    [settings]: {}, [policy]: { ...spec, projectPatterns: [] } });
  for (const patch of [{ 'permissions.allow': ['c'] }, { hooks: [hook, { ...hook, command: 'x' }] }]) {
    request(f, managed, { [settings]: patch });
    const [op] = success(f.prepare()).metadataOps;
    assert.equal(op.requiresApproval, false);
    assert.deepEqual(op.after, keys({ ...meta, ...patch }));
  }
  for (const patch of [{ hooks: [] }, { hooks: [{ ...hook, event: 'Other' }] }]) {
    request(f, managed, { [settings]: patch });
    approval(f.prepare(), settings);
  }
  request(f, managed, {});
  request(f, 'omissions.json', { [settings]: { 'permissions.allow': [] } });
  approval(f.prepare(), settings);
  success(f.commit(approved(f, settings)));
  assert.deepEqual(records(f)[settings], keys(meta, { 'permissions.allow': [] }));
  assert.deepEqual(journal(f), [index]);
});

test('should refuse incompatible ownership when requests would rebaseline a file (R86/C2/mixed-transaction)', t => {
  const f = started(t, { [index]: manifest({ [todo]: merged, [settings]: keys({}) }) });
  for (const target of [todo, settings]) {
    request(f, 'ownership.json', { [target]: 'full' });
    rejected(f.prepare(), 'APPLY_METADATA_TARGET', target);
  }
  request(f, inputs, [ordinary]);
  request(f, 'ownership.json', { [ordinary]: 'full' });
  rejected(f.prepare(), 'APPLY_METADATA_UNKNOWN', ordinary);
  request(f, 'ownership.json', { [settings]: 'full' });
  f.draft(settings, {});
  request(f, managed, { [settings]: {} });
  rejected(f.prepare(), 'APPLY_METADATA_OWNERSHIP', settings);
  request(f, managed, {});
  approval(f.prepare(), settings);
  success(f.commit(approved(f, settings)));
  assert.deepEqual(records(f)[settings], full(json({})));
});

function mixed(t) {
  const m = manifest({ [settings]: keys({ 'permissions.allow': ['a'] }), [todo]: merged }, { custom: 'keep' });
  const f = started(t, { [settings]: {}, [todo]: 'old\n', [index]: json(m).replaceAll('\n', '\r\n') });
  f.draft(todo, 'new\n');
  request(f, managed, { [settings]: { 'permissions.allow': [] } });
  request(f, 'omissions.json', { [settings]: { 'permissions.allow': ['a'] } });
  return f;
}

test('should journal the manifest last when combining content and metadata (R86/C2/mixed-transaction R79/C2/manifest-schema)', t => {
  const f = mixed(t);
  const old = f.get(index);
  approval(f.prepare(), settings);
  const review = success(f.diff());
  assert.deepEqual(review.metadataRequests.managedKeys[settings]['permissions.allow'], []);
  assert.deepEqual(review.metadataRequests.omissions[settings]['permissions.allow'], ['a']);
  const p = success(f.prepareApproved([' .claude\\settings.json ']));
  assert.deepEqual(p.metadataOps.map(o => o.target), [settings]);
  assert.deepEqual(success(f.diff()).metadataOps, p.metadataOps);
  success(f.commit(p.planSha256));
  assert.deepEqual(journal(f), [todo, index]);
  assert.equal(JSON.parse(f.get(index)).schema, 3);
  assert.equal(JSON.parse(f.get(index)).custom, 'keep');
  assert.deepEqual(records(f)[settings], keys({ 'permissions.allow': [] }, { 'permissions.allow': ['a'] }));
  success(f.apply('rollback'));
  assert.equal(f.get(index), old);
  assert.equal(f.get(todo), 'old\n');
  refused(f.prepare(), 7);
});

const core = '.ai/tools/git-safe-core.mjs';
test('should refuse unreviewed bytes when staging the runtime unit (R80/C12/runtime-unit P11)', t => {
  const f = started(t);
  for (const [target, body] of Object.entries(runtime)) f.draft(target, body);
  f.draft(core, runtime[core] + '\n// changed\n');
  rejected(f.prepare(), 'TOOL_UNIT_UNREVIEWED', core);
  refused(f.diff(), 3, 'TOOL_UNIT_UNREVIEWED');
  fs.unlinkSync(runFile(f, 'drafts/' + core));
  rejected(f.prepare(), 'TOOL_UNIT_UNREVIEWED', core);
  f.write(core, 'old\n');
  request(f, inputs, [core]);
  rejected(f.prepare(), 'TOOL_UNIT_UNREVIEWED', core);
  f.draft(core, runtime[core]);
  approval(f.prepare(), core);
  request(f, 'ownership.json', { [core]: 'full' });
  success(f.commit(approved(f, core)));
  for (const [target, body] of Object.entries(runtime)) {
    assert.equal(f.get(target).replaceAll('\r\n', '\n'), body.replaceAll('\r\n', '\n'));
    assert.deepEqual(records(f)[target], full(body));
  }
});

for (const cmd of ['acquire', 'heartbeat']) {
  test('should report a failed owner write on lock ' + cmd + ' (A11.A4)', t => {
    const f = fixture(t);
    const acquire = () => success(f.script('lock', ['acquire', '--run-id', f.id]));
    if (cmd === 'heartbeat') acquire();
    const r = f.script('lock', [cmd, '--run-id', f.id], fault(f, 'renameSync', f.at(lock), 'fail'));
    assert.doesNotMatch(r.stdout + r.stderr, /(?:\n|\\n)\s*at /);
    const failure = refused(r, 2);
    assert.equal(failure?.ok, false);
    assert.ok(failure.error);
    if (cmd === 'acquire') {
      assert.match(r.stdout, /break --confirm-unknown-owner/);
      assert.equal(f.exists('.ai/.setup.lock'), false);
      assert.equal(acquire().acquired, true);
    }
  });
}

test('should acquire, recognize and release a lock when os.userInfo throws', t => {
  const f = fixture(t);
  for (const [env, expected] of [
    [{ USERNAME: 'alice', USER: 'bob' }, 'alice'],
    [{ USER: 'bob' }, 'bob'],
    [{}, 'unknown'],
  ]) {
    // Windows gives a child process the real USERNAME even when it is left out, so the preload sets both names.
    const preload = put(path.join(f.tmp, expected + '.mjs'), `import os from 'node:os';
      delete process.env.USERNAME; delete process.env.USER; Object.assign(process.env, ${JSON.stringify(env)});
      os.userInfo = () => {
        throw Object.assign(new Error('uv_os_get_passwd failed'), { code: 'ERR_SYSTEM_ERROR', info: { code: 'ENOMEM' } });
      };`);
    const options = { preload };
    const acquired = success(f.script('lock', ['acquire', '--run-id', f.id], options));
    assert.equal(acquired.acquired, true);
    assert.ok(acquired.owner.host.endsWith(':' + expected));
    const status = success(f.script('lock', ['status'], options));
    assert.equal(status.owner.runId, f.id);
    assert.equal(status.sameHost, true);
    assert.equal(success(f.script('lock', ['release', '--run-id', f.id], options)).released, true);
  }
});

test('should allow only the owner or a confirmed break when a lock is held (S05 R26)', t => {
  const f = fixture(t);
  success(f.script('lock', ['acquire', '--run-id', f.id]));
  for (const args of [['acquire', '--run-id', 'another'], ['break', '--confirm-run-id', 'another'], ['break', '--confirm-unknown-owner']])
    refused(f.script('lock', args), 2);
  success(f.script('lock', ['break', '--confirm-run-id', f.id]));
  assert.equal(f.git('status', '--porcelain'), '');
});

for (const [name, value] of [['corrupt', '{'], ['missing', null], ['invalid', {}], ['empty id', { runId: '' }]]) {
  test(`should keep an unverifiable lock when owner data is ${name} (R26)`, t => {
    const f = started(t);
    if (value) f.write(lock, value);
    else fs.unlinkSync(f.at(lock));
    for (const id of [f.id, 'another']) refused(f.script('lock', ['release', '--run-id', id]), 2);
    assert.equal(success(f.script('lock', ['status'])).ownerReadable, false);
    refused(f.commit('x'), 2);
    refused(f.script('lock', ['break']), 2);
    success(f.script('lock', ['break', '--confirm-unknown-owner']));
    assert.equal(f.exists('.ai/.setup.lock'), false);
  });
}

test('should preserve later edits when a backed-up write was interrupted (R04a P16)', t => {
  const f = started(t, { [todo]: 'later\n' });
  put(backup(f, todo), 'old\n');
  request(f, 'journal.json', { runId: f.id, committed: false, entries: [
    { target: todo, existed: true, state: 'backed-up', preRawSha: sha('old\n'), expectedWriteSha: sha('new\n') },
  ] });
  refused(f.apply('rollback'), 6);
  assert.equal(f.get(todo), 'later\n');
  f.write(todo, 'new\n');
  success(f.apply('rollback'));
  assert.equal(f.get(todo), 'old\n');
});

test('should retain backups until manual confirmation when rollback skips a later edit (R04b)', t => {
  const f = documentRun(t);
  success(f.commit(approved(f)));
  f.write(todo, 'later');
  assert.deepEqual(refused(f.apply('rollback'), 6).skipped.map(s => s.target), [todo]);
  assert.equal(f.get(todo), 'later');
  assert.equal(success(f.apply('status')).rollbackComplete, false);
  refused(f.apply('cleanup'), 6);
  assert.equal(read(backup(f, todo)), 'old\n');
  success(f.apply('cleanup', ['--confirm-manual-resolution']));
  assert.equal(fs.existsSync(f.runDir), false);
});

test('should verify backup integrity before restoring when the contents have changed (R24)', t => {
  const f = documentRun(t);
  success(f.commit(approved(f)));
  for (const value of ['oldX\n', '', 'new\n', 'ol']) {
    put(backup(f, todo), value);
    assert.match(refused(f.apply('rollback'), 6).skipped[0].reason, /pre-run hash/);
    assert.equal(success(f.apply('status')).state, 'rollback-incomplete');
    assert.equal(read(backup(f, todo)), value);
    assert.equal(f.get(todo), 'new\n');
  }
  put(backup(f, todo), 'old\n');
  success(f.apply('rollback'));
  assert.equal(f.get(todo), 'old\n');
});

function checkBlocked(f) {
  const next = 'run-0002';
  const change = (from, to) => {
    success(f.script('lock', ['release', '--run-id', from]));
    success(f.script('lock', ['acquire', '--run-id', to]));
  };
  change(f.id, next);
  success(f.script('apply', ['init', '--run-id', next]));
  const r = f.script('apply', ['prepare', '--run-id', next, '--mode', 'update']);
  assert.equal(refused(r, 7).unresolved[0].runId, f.id);
  change(next, f.id);
}

for (const [id, state] of [['R18', 'partial'], ['R19', 'rollback-incomplete']]) {
  test(`should block retries until recovery when the run is ${state} (${id})`, t => {
    const f = started(t, { 'docs/a': 'old\n', 'docs/b': 'old\n' });
    for (const name of ['docs/a', 'docs/b']) f.draft(name, 'new\n');
    const hash = success(f.prepareApproved(['docs/a', 'docs/b'])).planSha256;
    fs.mkdirSync(backup(f, 'docs/b'), { recursive: true });
    refused(f.commit(hash), 5);
    fs.rmdirSync(backup(f, 'docs/b'));
    assert.equal(f.get('docs/a'), 'new\n');
    assert.equal(f.get('docs/b'), 'old\n');
    if (id === 'R19') {
      f.write('docs/a', 'later');
      refused(f.apply('rollback'), 6);
    }
    const before = read(runFile(f, 'journal.json'));
    assert.equal(refused(f.prepare(), 7).state, state);
    refused(f.commit(hash), 7);
    assert.equal(read(runFile(f, 'journal.json')), before);
    checkBlocked(f);
    if (id === 'R19') f.write('docs/a', 'new\n');
    success(f.apply('rollback'));
    assert.equal(f.get('docs/a'), 'old\n');
    assert.equal(f.get('docs/b'), 'old\n');
    success(f.apply('cleanup'));
  });
}

test('should permit re-prepare after drift only when no journal exists (R20)', t => {
  const f = started(t);
  f.draft(todo, 'first\n');
  const hash = prepare(f);
  f.draft(todo, 'second\n');
  assert.equal(refused(f.commit(hash), 4, 'APPLY_DRIFT').error,
    'changes since prepare; nothing was written. If only a draft or run file changed, prepare again and get approval again; otherwise start a new run.');
  assert.equal(hasJournal(f), false);
  const next = prepare(f);
  success(f.commit(next));
  const before = read(runFile(f, 'journal.json'));
  assert.equal(refused(f.prepare(), 7).state, 'committed');
  refused(f.commit(next), 7);
  assert.equal(read(runFile(f, 'journal.json')), before);
  assert.equal(f.get(todo), 'second\n');
});

function fault(f, method, target, action, skip = 0) {
  return { preload: put(path.join(f.tmp, 'fault.mjs'), `import fs from 'node:fs';
    const orig = fs.${method};
    let count = 0;
    fs.${method} = function (...args) {
      if (String(args.at(-1)) === ${JSON.stringify(target)} && ++count ${action === 'failOnce' ? '===' : '>='} ${skip + 1}) {
        ${action === 'exit' ? 'process.exit(137)' : action === 'crash' ? 'orig(...args); process.exit(137)' :
          "throw Object.assign(new Error('injected'), {code:'EIO'})"}
      }
      return orig(...args);
    };`) };
}

for (const cmd of ['commit', 'rollback']) {
  test('should stop before changing files when the heartbeat fails on ' + cmd, t => {
    const f = mixed(t);
    const hash = approved(f, settings);
    const rollback = cmd === 'rollback';
    const files = () => [todo, settings, index].map(f.get);
    const original = files();
    if (rollback) success(f.commit(hash));
    const before = files();
    const journalPath = runFile(f, 'journal.json');
    const saved = rollback && read(journalPath);
    const backups = rollback && tree(backup(f, ''));
    const opts = fault(f, 'renameSync', f.at(lock), 'fail');
    const r = rollback ? f.apply('rollback', [], opts) : f.commit(hash, opts);
    assert.equal(refused(r, rollback ? 6 : 2)?.ok, false, r.stdout);
    assert.doesNotMatch(r.stdout + r.stderr, /(?:\n|\\n)\s*at /);
    assert.deepEqual(files(), before);
    if (!rollback) return assert.equal(hasJournal(f), false);
    assert.equal(read(journalPath), saved);
    assert.deepEqual(tree(backup(f, '')), backups);
    assert.equal(success(f.apply('rollback')).complete, true);
    assert.deepEqual(files(), original);
  });
}

for (const cmd of ['prepare', 'diff', 'commit']) {
  test('should preserve an unreadable plan on ' + cmd + ' (A10.C)', t => {
    const f = started(t);
    f.draft(todo, 'before\n');
    prepare(f);
    const hash = rewritePlan(f, p => { p.security = null; });
    const plan = runFile(f, 'plan.json');
    const before = fs.readFileSync(plan);
    if (cmd === 'prepare') f.draft(todo, 'after\n');
    const opts = fault(f, 'readFileSync', plan, 'failOnce');
    const r = cmd === 'prepare' ? f.prepare([], opts) : cmd === 'diff' ? f.diff(opts) : f.commit(hash, opts);
    refused(r, 2, cmd === 'diff' ? 'APPLY_DIFF_IO' : undefined);
    assert.deepEqual(fs.readFileSync(plan), before);
    assert.equal(hasJournal(f), false);
    assert.equal(f.exists(todo), false);
  });
}

for (const [id, method, target, action, skip] of [
  ['R27a', 'renameSync', todo, 'fail'], ['R27b', 'rmSync', 'docs/new.md', 'fail'],
  ['R27c', 'renameSync', todo, 'exit'], ['R27d', 'renameSync', 'journal.json', 'fail', 1],
  ['V2/C2/recovery', 'renameSync', index, 'fail'],
]) {
  test(`should resume rollback when ${method} stops at ${target} (${id})`, t => {
    const f = mixed(t);
    f.draft('docs/new.md', 'created\n');
    const before = f.get(index);
    success(f.commit(approved(f, settings)));
    const file = target === 'journal.json' ? runFile(f, target) : f.at(target);
    const rb = f.apply('rollback', [], fault(f, method, file, action, skip));
    refused(rb, action === 'exit' ? 137 : 6);
    const state = success(f.apply('status')).state;
    assert.equal(state, action === 'exit' || skip ? 'rollback-in-progress' : 'rollback-incomplete');
    if (id === 'R27a') assert.match(rb.json.skipped[0].reason, /I\/O error/);
    if (id === 'R27b') assert.equal(f.exists(target), true);
    refused(f.apply('cleanup'), 6);
    assert.equal(read(backup(f, todo)), 'old\n');
    checkBlocked(f);
    assert.equal(success(f.apply('rollback')).complete, true);
    assert.equal(f.get(todo), 'old\n');
    assert.equal(f.get(index), before);
    assert.equal(f.exists('docs/new.md'), false);
    assert.equal(success(f.apply('status')).state, 'rolled-back');
    success(f.apply('cleanup'));
  });
}

test('should leave targets intact when the initial rollback marker fails (R27d)', t => {
  const f = mixed(t);
  success(f.commit(approved(f, settings)));
  const after = f.get(index);
  refused(f.apply('rollback', [], fault(f, 'renameSync', runFile(f, 'journal.json'), 'fail')), 6);
  assert.equal(f.get(todo), 'new\n');
  assert.equal(f.get(index), after);
});

test('should stay partial when only the final journal save fails', t => {
  const f = documentRun(t);
  // Skip creation and two saves each for TODO.md and the manifest.
  const opts = fault(f, 'renameSync', runFile(f, 'journal.json'), 'failOnce', 5);
  assert.deepEqual(refused(f.commit(approved(f), opts), 5).appliedSoFar, [todo, index]);
  assert.equal(success(f.apply('status')).state, 'partial');
  success(f.apply('rollback'));
  assert.equal(f.get(todo), 'old\n');
  assert.equal(f.exists(index), false);
});

test('should leave no new directory after rollback when saving the first journal entry fails', t => {
  const f = started(t);
  f.draft('docs/note.md', 'new');
  const opts = fault(f, 'renameSync', runFile(f, 'journal.json'), 'failOnce', 1);
  refused(f.commit(prepare(f), opts), 5);
  success(f.apply('rollback'));
  assert.equal(f.exists('docs'), false);
});

test('should remove empty parents on rollback when the first write fails', t => {
  const f = started(t), target = 'docs/deep/note.md';
  f.draft(target, 'new');
  refused(f.commit(prepare(f), fault(f, 'renameSync', f.at(target), 'failOnce')), 5);
  assert.deepEqual(fs.readdirSync(f.at('docs/deep')), []);
  success(f.apply('rollback'));
  assert.equal(f.exists('docs'), false);
});

for (const target of ['journal.json', todo, index]) for (const action of ['fail', 'crash']) {
  test(`should restore exact bytes when commit hits ${action} at ${target} (V2/C2/recovery)`, t => {
    const f = mixed(t);
    const before = f.get(index);
    const file = target === 'journal.json' ? runFile(f, target) : f.at(target);
    const r = f.commit(approved(f, settings), fault(f, 'renameSync', file, action));
    refused(r, action === 'crash' ? 137 : target === 'journal.json' ? 2 : 5);
    assert.equal(f.get(todo), target === index || (action === 'crash' && target === todo) ? 'new\n' : 'old\n');
    assert.equal(hasJournal(f), target !== 'journal.json' || action === 'crash');
    if (hasJournal(f)) {
      refused(f.prepare(), 7);
      success(f.apply('rollback'));
    }
    assert.equal(f.get(index), before);
    assert.equal(f.get(todo), 'old\n');
    assert.equal(f.get(settings), json({}));
  });
}

test('should classify every assignment without returning values when reviewing a synthetic template (R02/C2/diff-output)', t => {
  const lines = ['# comment', 'export FOO=bar', 'Q1="quoted"', "Q2='single'", 'EMPTYQ=""',
    'URL=sample://fixture:synthetic@invalid/db', 'SECRET_KEY=', 'NAME = spaced', 'DUP=1', 'DUP=2',
    'INLINE=value # trailing comment', 'PLACEHOLDER=changeme', 'HOLDER=<your-value>', 'NOEQ',
    '  INDENT=1', '9BAD=1', 'A.B=1', 'API_KEY=synthetic-marker', 'TOK=xxxx', 'Y=your_thing',
    'R=REDACTED', 'STAR=***', 'T=todo', ''];
  const expected = [
    ['FOO', 2, 'non-placeholder'], ['Q1', 3, 'non-placeholder'], ['Q2', 4, 'non-placeholder'],
    ['EMPTYQ', 5, 'empty'], ['URL', 6, 'possible-real-secret'], ['SECRET_KEY', 7, 'empty'],
    ['NAME', 8, 'non-placeholder'], ['DUP', 9, 'non-placeholder'], ['DUP', 10, 'non-placeholder'],
    ['INLINE', 11, 'non-placeholder'], ['PLACEHOLDER', 12, 'placeholder'], ['HOLDER', 13, 'placeholder'],
    ['INDENT', 15, 'non-placeholder'], ['A.B', 17, 'non-placeholder'], ['API_KEY', 18, 'possible-real-secret'],
    ['TOK', 19, 'placeholder'], ['Y', 20, 'placeholder'], ['R', 21, 'placeholder'], ['STAR', 22, 'placeholder'], ['T', 23, 'placeholder'],
  ].map(([name, line, valueState]) => ({ name, line, valueState }));
  for (const eol of ['\n', '\r\n']) assert.deepEqual(classifyEnvTemplate(lines.join(eol)), expected);
  for (const bad of [null, undefined, 5, {}, [], Buffer.from('X=')])
    assert.throws(() => classifyEnvTemplate(bad), { code: 'ENV_TEMPLATE_TEXT' });
  assert.deepEqual(classifyEnvTemplate(''), []);
  const f = started(t, { '.env.example': lines.join('\r\n') });
  const report = f.script('env-keys', ['keys', '--template', 'auto']);
  assert.deepEqual(success(report).keys, expected);
  assert.deepEqual(report.json.possibleRealSecrets, ['URL', 'API_KEY']);
  assert.equal(report.json.containsValues, true);
  assert.doesNotMatch(report.stdout, /synthetic-marker|fixture:synthetic/);
  boundTemplate(f, lines.join('\r\n'), 'EMPTY=\nPLACE=<value>\nTOKEN=synthetic-marker\nPORT=3000\n');
  const [review] = success(f.diff()).vault;
  const added = [
    { name: 'EMPTY', line: 1, valueState: 'empty' }, { name: 'PLACE', line: 2, valueState: 'placeholder' },
    { name: 'TOKEN', line: 3, valueState: 'possible-real-secret' }, { name: 'PORT', line: 4, valueState: 'non-placeholder' },
  ];
  const id = e => e.name + ' ' + e.valueState;
  assert.deepEqual(review.added, added.filter(a => !expected.some(e => id(e) === id(a))));
  assert.deepEqual(review.removed, expected.filter(e => !added.some(a => id(e) === id(a))));
  assert.equal(review.unchanged + review.added.length, added.length);
});

test('should refuse a linked draft parent when reviewing or committing a prepared run (R02/C2/diff-safety)', t => {
  const f = started(t);
  f.draft('docs/item.md', 'draft\n');
  const hash = prepare(f);
  const dir = runFile(f, 'drafts/docs');
  fs.renameSync(dir, f.at('../other'));
  linkDir(f.at('../other'), dir);
  for (const r of [f.diff(), f.commit(hash)]) refused(r, 2, 'APPLY_PATH');
  assert.equal(hasJournal(f), false);
  assert.equal(f.exists('docs/item.md'), false);
});

test('should fail closed when listing drafts encounters an I/O error (R02/C2/diff-safety)', t => {
  const f = started(t);
  f.draft(todo, 'new\n');
  const hash = prepare(f);
  const preload = put(path.join(f.tmp, 'io.mjs'), `import fs from 'node:fs';
    const original = fs.readdirSync;
    fs.readdirSync = function (file, ...args) {
      if (file === ${JSON.stringify(runFile(f, 'drafts'))}) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return original(file, ...args);
    };`);
  refused(f.diff({ preload }), 2, 'APPLY_DIFF_IO');
  refused(f.commit(hash, { preload }), 2, 'APPLY_INPUT_IO');
  const result = refused(f.prepare([], { preload }), 3, 'APPLY_PLAN_REJECTED');
  assert.equal(result.errors[0].code, 'APPLY_INPUT_IO');
  assert.equal(hasJournal(f), false);
});

test('should leave a legacy manifest intact when prepare would only upgrade its schema (4a R79/C2/manifest-schema)', t => {
  const legacy = manifest({ [todo]: { ...merged, custom: 1 }, 'AGENTS.md': { ownership: 'blocks', blocks: { a: sha('a') } } },
    { schema: 2, extra: [1] });
  delete legacy.mode;
  delete legacy.sourceCommit;
  const raw = JSON.stringify(legacy) + '\r\n';
  const f = started(t, { [index]: raw });
  const before = tree(f.root);
  assert.equal(rejected(f.prepare(), 'MANIFEST_SCHEMA', index)[0].error, 'MANIFEST_SCHEMA: ' + unsupportedSchema);
  assert.deepEqual(tree(f.root), before);
  assert.equal(f.get(index), raw);
});

test('should restore the exact manifest when only its snippet changes (R79/C2/manifest-schema R86/C2/metadata-only V2/C2/recovery)', t => {
  const original = manifest({ [todo]: { ...merged, custom: 1 }, 'AGENTS.md': { ownership: 'blocks', blocks: { a: sha('a') } } },
    { extra: [1] });
  const raw = JSON.stringify(original) + '\r\n';
  const data = asset('data/secret-paths.json');
  const f = started(t, { [index]: raw, [policy]: data });
  const controls = renderSecurityControls(JSON.parse(data));
  const hash = sha(controls.codexSnippet);
  f.write(settings, { permissions: { deny: controls.claude.permissionsDeny } });
  request(f, inputs, [settings]);
  request(f, 'manifest-metadata.json', { codexSnippetSha256: hash });
  const p = success(f.prepare());
  assert.deepEqual(p.ops, []);
  assert.deepEqual(p.metadataOps.map(o => o.target), [index]);
  success(f.commit(p.planSha256));
  assert.deepEqual(journal(f), [index]);
  assert.deepEqual(records(f), original.files);
  assert.equal(JSON.parse(f.get(index)).codexSnippetSha256, hash);
  assert.deepEqual(Object.keys(records(f)), ['AGENTS.md', todo]);
  assert.deepEqual(JSON.parse(f.get(index)).extra, [1]);
  success(f.apply('rollback'));
  assert.equal(f.get(index), raw);
});

test('should preserve a later manifest edit when rolling back a mixed commit (V2/C2/recovery)', t => {
  const f = mixed(t);
  const before = f.get(index);
  success(f.commit(approved(f, settings)));
  const later = f.get(index) + ' ';
  f.write(index, later);
  assert.deepEqual(refused(f.apply('rollback'), 6).skipped.map(s => s.target), [index]);
  assert.equal(f.get(index), later);
  assert.equal(f.get(todo), 'old\n');
  assert.equal(read(backup(f, index)), before);
});

const reservedDirs = ['.run', '.setup.lock'];
const badTargets = [
  ...reservedDirs.flatMap(reserved => {
    const exact = '.ai/' + reserved;
    return [exact, exact.toUpperCase(), exact + '/note.md', '.ai/' + reserved.toUpperCase() + '/note.md',
      exact + '. /note.md', exact + ':stream', '.AI. /' + reserved + '. :stream/note.md', '.ai:stream/' + reserved];
  }),
  ...[policy, index, settings, ...Object.keys(runtime)].map(p => p.toUpperCase()),
  'docs/a:b.md', 'docs/a:b/note', 'docs/end.', 'docs/end ', 'docs/dir./note', 'docs/dir /note',
];
for (const target of badTargets) {
  const materialize = process.platform !== 'win32' || !/:|[ .](?:\/|$)/.test(target);
  test(`should refuse declared input when it names ${target} (M9 input)`, t => {
    const f = started(t);
    request(f, inputs, [target]);
    refused(f.diff(), 3, 'APPLY_PATH');
    assert.deepEqual(refused(f.prepare(), 3, 'APPLY_PLAN_REJECTED').errors.map(x => x.code), ['APPLY_PATH']);
  });
  // Some aliases cannot be materialized as files on NTFS. They are still valid strings in requests and plans.
  if (materialize) {
    test(`should refuse draft before reading when it targets ${target} (M9 draft)`, t => {
      const f = started(t);
      const source = f.draft(target, 'fixture_marker');
      const options = { preload: forbidReads(f, [source]) };
      refused(f.diff(options), 3, 'APPLY_PATH');
      rejected(f.prepare([], options), 'APPLY_PATH', target);
      assert.equal(hasJournal(f), false);
    });
  }
  test(`should recheck bound operations before reads when a plan targets ${target} (M9 plan)`, t => {
    const f = started(t);
    const original = '.ai/note.md';
    const source = f.draft(original, 'fixture_marker\n');
    prepare(f);
    fs.unlinkSync(source);
    if (materialize) f.draft(target, 'fixture_marker\n');
    const hash = rewritePlan(f, p => {
      p.ops[0].target = p.sourceInventory[0].target = target;
      p.ops[0].source = 'drafts/' + target;
      p.inputs.find(i => i.target === original).target = target;
      p.manifestAfter.files[target] = p.manifestAfter.files[original];
      delete p.manifestAfter.files[original];
    });
    const opts = { preload: forbidReads(f, [runFile(f, 'drafts/' + target)]) };
    const owner = f.get(lock);
    for (const r of [f.diff(opts), f.commit(hash, opts)]) refused(r, 3, 'APPLY_PATH');
    assert.equal(hasJournal(f), false);
    assert.equal(f.get(lock), owner);
  });
}

for (const reserved of reservedDirs) {
  const exact = '.ai/' + reserved;
  test(`should allow neighbours when ${reserved} is a prefix or a later component (M9 allowed)`, t => {
    const f = started(t);
    const neighbor = exact + 'ner/note.md';
    const ordinary = '.ai/ordinary/' + reserved + '/note.md';
    f.write(ordinary, 'read only\n');
    request(f, inputs, [ordinary]);
    f.draft(neighbor, 'ordinary\n');
    success(f.diff());
    commit(f);
    assert.equal(f.get(neighbor), 'ordinary\n');
    assert.equal(f.get(ordinary), 'read only\n');
  });
}

for (const fault of ['short', 'zero', 'error', 'rename']) {
  test(`should keep writes atomic when the filesystem returns ${fault} (M6 atomic)`, t => {
    const f = fixture(t, { [todo]: 'before' }, { git: false });
    const bytes = Buffer.from('after \u2603\n');
    const write = fs.writeSync, rename = fs.renameSync;
    let calls = 0, thrown;
    if (fault === 'rename') t.mock.method(fs, 'renameSync', (a, b) => {
      if (b === f.at(todo)) throw Object.assign(Error('fixture'), { code: 'EIO' });
      return rename(a, b);
    });
    else t.mock.method(fs, 'writeSync', (fd, buf, offset = 0, length = buf.length - offset, pos) => {
      if (!Buffer.isBuffer(buf) || fd < 3) return write(fd, buf, offset, length, pos);
      calls++;
      if (fault === 'error' || calls > bytes.length + 1) throw Error('injected');
      if (fault === 'zero') return 0;
      return write(fd, buf, offset, Math.min(2, length), pos);
    });
    try { atomicWrite(f.at(todo), bytes); } catch (e) { thrown = e; }
    t.mock.restoreAll();
    if (fault !== 'rename') assert.ok(calls > 0);
    if (fault === 'short') assert.ifError(thrown);
    else assert.ok(thrown);
    if (fault === 'zero') assert.equal(calls, 1);
    assert.equal(f.get(todo), thrown ? 'before' : bytes.toString());
    assert.deepEqual(fs.readdirSync(f.root), [todo]);
  });
}

for (const where of ['backup', 'target', 'manifest']) {
  test(`should fail commit and preserve later edits when ${where} bytes change during rename (M6 integrity)`, t => {
    const target = 'docs/deep/note.md';
    const f = started(t, { [target]: 'before\n', [index]: manifest({ [target]: full('before\n') }) });
    f.draft(target, 'after\n');
    const hash = prepare(f);
    const victim = where === 'backup' ? backup(f, target) : f.at(where === 'target' ? target : index);
    const preload = put(path.join(f.tmp, 'corrupt.mjs'), `import fs from 'node:fs';
      const rename = fs.renameSync;
      fs.renameSync = (a, b) => {
        rename(a, b);
        if (b === ${JSON.stringify(victim)}) fs.writeFileSync(b, 'later edit\\n');
      };`);
    const result = refused(f.commit(hash, { preload }), 5);
    assert.match(result.recovery, /rollback/);
    const j = staged(f, 'journal.json');
    assert.equal(j.committed, false);
    assert.ok(!j.entries.some(e => e.target === (where === 'manifest' ? index : target) && e.state === 'applied'));
    assert.ok(!result.appliedSoFar.includes(where === 'manifest' ? index : target));
    if (where === 'backup') {
      assert.equal(f.get(target), 'before\n');
      success(f.apply('rollback'));
    } else {
      assert.equal(f.get(victim), 'later edit\n');
      refused(f.apply('rollback'), 6);
      assert.equal(f.get(victim), 'later edit\n');
    }
    assert.equal(f.get(target), where === 'target' ? 'later edit\n' : 'before\n');
  });
}

// Inspect the requested modes even on systems that do not enforce POSIX bits.
test('should reuse the original mode when opening a replacement file (M6 open)', t => {
  const f = fixture(t, { [todo]: 'old' }, { git: false });
  const target = f.at(todo);
  const stat = fs.lstatSync, open = fs.openSync;
  t.mock.method(fs, 'lstatSync', (file, ...args) =>
    file === target ? { isFile: () => true, mode: 0o100751 } : stat(file, ...args));
  const modes = [];
  t.mock.method(fs, 'openSync', (file, flags, mode) => {
    if (flags === 'wx') modes.push(mode);
    return open(file, flags, mode);
  });
  atomicWrite(target, 'new');
  assert.deepEqual(modes, [0o751]);
});

for (const kind of ['directory', 'backup', 'template']) {
  test(`should request private permissions when creating a vault ${kind} (M6 open)`, t => {
    const target = 'docs/deep/note.md';
    const f = started(t, { [target]: 'before\n', [index]: manifest({ [target]: full('before\n') }),
      '.env.example': 'PORT=\n', 'names.json': [{ name: 'NEW' }] });
    const file = kind === 'template' ? runFile(f, 'vault/files/.env.example') : backup(f, target);
    const directory = kind === 'directory';
    const preload = put(path.join(f.tmp, 'permissions.mjs'), `import fs from 'node:fs';
      const method = ${JSON.stringify(directory ? 'mkdirSync' : 'openSync')};
      const original = fs[method];
      const target = ${JSON.stringify(directory ? path.dirname(file) : file + '.ps-tmp-')};
      let observed = false;
      fs[method] = function (p, ...args) {
        if (method === 'mkdirSync' ? p === target && !args[0]?.recursive : typeof p === 'string' && p.startsWith(target)) {
          observed = true;
          if (method === 'mkdirSync' ? args[0]?.mode !== 0o700 : args[1] !== 0o600) process.exit(95);
        }
        return original(p, ...args);
      };
      process.on('exit', () => { if (!observed) process.exitCode = 96; });`);
    if (kind === 'template') {
      success(f.script('env-keys', ['merge', '--template', 'auto', '--run-id', f.id, '--keys', 'names.json'], { preload }));
    } else {
      f.draft(target, 'after\n');
      success(f.commit(prepare(f), { preload }));
    }
  });
}

test('should set permissions before replacement when an existing target has a custom mode (M6 mode)', posixOnly, t => {
  const f = started(t, { [todo]: 'old\n' });
  fs.chmodSync(f.at(todo), 0o751);
  f.draft(todo, 'new\n');
  const hash = approved(f);
  const preload = put(path.join(f.tmp, 'mode.mjs'), `import fs from 'node:fs';
    const rename = fs.renameSync;
    fs.renameSync = (a, b) => {
      if (b === ${JSON.stringify(f.at(todo))} && (fs.statSync(a).mode & 0o777) !== 0o751) process.exit(94);
      return rename(a, b);
    };`);
  success(f.commit(hash, { preload }));
  assert.equal(fs.statSync(f.at(todo)).mode & 0o777, 0o751);
  success(f.apply('rollback'));
  assert.equal(fs.statSync(f.at(todo)).mode & 0o777, 0o751);
});

test('should create private vault files and nested backups when umask permits public access (M6 private)', posixOnly, t => {
  const target = 'docs/deep/note.md';
  const f = fixture(t, { [target]: 'before\n', [index]: manifest({ [target]: full('before\n') }),
    '.env.example': 'PORT=\n', 'names.json': [{ name: 'NEW' }] });
  const vault = runFile(f, 'vault');
  const preload = put(path.join(f.tmp, 'private.mjs'), `import fs from 'node:fs';
    process.umask(0);
    const vault = ${JSON.stringify(vault)};
    for (const name of ['mkdirSync', 'openSync']) {
      const original = fs[name];
      fs[name] = function(p, ...args) {
        const r = original(p, ...args);
        if (typeof p === 'string' && (p === vault || p.startsWith(vault + '/'))) {
          const stat = name === 'mkdirSync' ? fs.statSync(p) : fs.fstatSync(r);
          if ((stat.mode & 0o777) !== (stat.isDirectory() ? 0o700 : 0o600)) process.exit(95);
        }
        return r;
      };
    }`);
  success(f.script('lock', ['acquire', '--run-id', f.id]));
  success(f.apply('init', [], { preload }));
  success(f.script('env-keys', ['merge', '--template', 'auto', '--run-id', f.id, '--keys', 'names.json'], { preload }));
  f.draft(target, 'after\n');
  success(f.commit(prepare(f), { preload }));
  for (const name of ['', 'files', 'backup', 'backup/docs', 'backup/docs/deep'])
    assert.equal(fs.statSync(path.join(vault, name)).mode & 0o777, 0o700);
  for (const name of ['files/.env.example', 'backup/.env.example', 'backup/' + target, 'backup/' + index])
    assert.equal(fs.statSync(path.join(vault, name)).mode & 0o777, 0o600);
});

// R29 and the classifier exercise independent gates after a successful template provenance check.
// Use the actual merge record, replacing only the staged digest for the synthetic reviewed bytes.
function boundTemplate(f, original, synthetic) {
  const rows = [{ name: 'EXTRA', secret: false }];
  f.write('names.json', rows);
  success(f.script('env-keys', ['merge', '--template', 'auto', '--keys', 'names.json', '--run-id', f.id]));
  const digest = sha(mergeTemplateText(original, rows).text);
  const records = fs.readdirSync(f.runDir, { withFileTypes: true })
    .filter(d => d.isFile() && d.name !== 'plan.json' && read(runFile(f, d.name)).includes(digest));
  assert.equal(records.length, 1, 'merge must write the template binding');
  const record = runFile(f, records[0].name);
  put(record, read(record).replace(digest, sha(synthetic)));
  request(f, 'vault/files/.env.example', synthetic);
}

for (const target of ['.ai/.run/not-ours/note.md', '.ai/.SETUP.LOCK. :data/note.md']) {
  test(`should reject forged declared inputs before reads when a plan binds ${target} (M9 bound input)`, t => {
    const f = started(t);
    const ordinary = '.ai/notes.md';
    request(f, inputs, [ordinary]);
    prepare(f);
    request(f, inputs, [target]);
    const hash = rewritePlan(f, p => {
      p.metadata.transactionInputs = [target];
      p.metadata.transactionInputsSha256 = sha(json([target]));
      p.inputs.find(i => i.target === ordinary).target = target;
    });
    const opts = { preload: forbidReads(f, [target]) };
    for (const r of [f.diff(opts), f.commit(hash, opts)]) refused(r, 1, 'APPLY_PLAN_INVALID');
    assert.equal(hasJournal(f), false);
  });
}

function runningSkill(f, version, options) {
  const dir = path.join(f.tmp, 'skill');
  put(path.join(dir, 'VERSION'), version);
  for (const part of ['scripts', 'data', 'assets/tools'])
    fs.cpSync(path.join(skill, part), path.join(dir, part), { recursive: true });
  return (name, ...args) => f.node([path.join(dir, 'scripts', name + '.mjs'), ...args, '--run-id', f.id], options);
}

for (const [state, installed] of [['no', null], ['a newer', { skillVersion: '5.0.0' }], ['a schema 2', { schema: 2 }]]) {
  for (const version of ['v4.0.0', '', 'fixture_bad_version']) {
    test(`should refuse before project reads when VERSION is ${version || 'empty'} with ${state} manifest (A6.5)`, t => {
      const f = started(t, installed ? { [index]: manifest({}, installed) } : {});
      const source = f.draft(todo, 'new\n');
      const run = runningSkill(f, version, { preload: forbidReads(f, [index, policy, todo, source]) });
      const before = tree(f.root);
      const results = [run('apply', 'diff', '--project', f.root), run('apply', 'prepare', '--mode', installed ? 'update' : 'fresh')];
      assert.deepEqual(tree(f.root), before);
      for (const r of results) {
        const failure = refused(r, 3, 'APPLY_SKILL_VERSION');
        assert.equal(failure.error, 'the VERSION of this skill is not a version: install the skill again');
        if (version) assert.ok(!(r.stdout + r.stderr).includes(version));
      }
    });
  }
}

for (const version of ['4.0.0-rc.1', '4.0.0+local']) {
  test(`should bind the running version when VERSION is ${version} (A6.5)`, t => {
    const f = started(t);
    f.draft(todo, 'new\n');
    const run = runningSkill(f, version);
    assert.equal(success(run('apply', 'diff', '--project', f.root)).prepared, false);
    success(run('apply', 'prepare', '--mode', 'fresh'));
    assert.equal(staged(f, 'plan.json').manifestAfter.skillVersion, version);
  });
}

for (const next of ['', '3.2.0']) {
  test(`should bind only the checked version or refuse when VERSION changes to ${next || 'empty'} after one read (A6.5)`, t => {
    const f = started(t);
    f.draft(todo, 'new\n');
    const file = path.join(f.tmp, 'skill', 'VERSION');
    const first = '4.0.0+checked';
    const preload = put(path.join(f.tmp, 'version.mjs'), `import fs from 'node:fs';
      const read = fs.readFileSync;
      let changed = false;
      fs.readFileSync = function (p, ...args) {
        const bytes = read(p, ...args);
        if (!changed && p === ${JSON.stringify(file)}) {
          changed = true;
          fs.writeFileSync(p, ${JSON.stringify(next)});
        }
        return bytes;
      };`);
    const before = tree(f.root);
    const r = runningSkill(f, first, { preload })('apply', 'prepare', '--mode', 'fresh');
    assert.equal(read(file), next);
    if (r.code !== 0) {
      assert.ok(r.json?.code, r.stderr || r.stdout);
      return assert.deepEqual(tree(f.root), before);
    }
    const plan = staged(f, 'plan.json');
    assert.deepEqual([plan.skillVersion, plan.manifestAfter.skillVersion], [first, first]);
  });
}

test('should preserve a prepared transaction when VERSION becomes invalid (A6.5)', t => {
  const f = started(t);
  f.draft(todo, 'new\n');
  const hash = prepare(f);
  const run = runningSkill(f, 'v4.0.0');
  assert.equal(success(run('apply', 'diff', '--project', f.root)).planSha256, hash);
  assert.equal(success(run('apply', 'commit', '--approved-plan', hash)).committed, true);
  assert.equal(success(run('apply', 'rollback')).complete, true);
  assert.equal(success(run('apply', 'status')).state, 'rolled-back');
  success(run('lock', 'release'));
});

for (const version of ['5.0.0', '4.3.2-alpha.2', 'fixture_unreadable']) {
  test(`should refuse before judging drafts when the manifest records ${version} (A6.5)`, t => {
    const f = started(t, { [index]: manifest({}, { skillVersion: version }) });
    const source = f.draft(todo, Buffer.from([255]));
    const options = { preload: forbidReads(f, [source]) };
    const before = tree(f.root);
    const diff = f.diff(options);
    const plan = f.prepare([], options);
    assert.deepEqual(tree(f.root), before);
    refused(diff, 3, 'APPLY_SKILL_OLDER');
    rejected(plan, 'APPLY_SKILL_OLDER', index);
    assert.doesNotMatch(diff.stdout + diff.stderr + plan.stdout + plan.stderr, /fixture_unreadable/);
  });
}

for (const version of [null, '3.99.0', '4.0.0', '4.3.1-rc.11', '4.3.1', '4.3.1+owner']) {
  test(`should allow review and prepare when the recorded version is ${version ?? 'absent with no manifest'} (A6.5)`, t => {
    const f = started(t, version ? { [index]: manifest({}, { skillVersion: version }) } : {});
    f.draft(todo, 'new\n');
    assert.equal(success(f.diff()).files[0].action, 'create');
    assert.equal(success(f.prepare()).changed, 1);
  });
}

function templateBytes(f, original, draft) {
  f.write('.env.example', original);
  request(f, 'vault/files/.env.example', draft);
  const record = { schema: 1, templateSha256: sha(original), stagedSha256: sha(draft) };
  request(f, 'env-template.json', record);
  return sha(json(record));
}

const invalidText = Buffer.concat([Buffer.from('FIXTURE=invented_marker'), Buffer.from([0xc7, 0xe1, 0xda, 0xd1, 0xc8, 0xed, 0xc9])]);
for (const [kind, before, after] of [
  ['Windows-1256', invalidText, 'safe\n'], ['UTF-16', Buffer.from('\ufefftext', 'utf16le'), 'safe\n'],
  ['NUL', 'invented_marker\0after', 'safe\n'], ['lossy equality', invalidText, invalidText.toString('utf8')],
  ['identical invalid bytes', invalidText, invalidText], ['bad draft', 'safe\n', invalidText],
  ['new bad draft', null, invalidText], ['new NUL draft', null, 'a\0b'],
]) {
  test(`should reject non-text bytes before approval when a file has ${kind} (A6.6)`, t => {
    const f = started(t, before === null ? {} : { [todo]: before });
    f.draft(todo, after);
    const initial = tree(f.root);
    const diff = f.diff();
    const plan = f.prepare();
    assert.deepEqual(tree(f.root), initial);
    assert.match(refused(diff, 3, 'APPLY_DIFF_TEXT').error, /TODO\.md/);
    rejected(plan, 'APPLY_DIFF_TEXT', todo);
    assert.doesNotMatch(diff.stdout + diff.stderr + plan.stdout + plan.stderr, /invented_marker|drafts\/|\ufffd/);
  });
}

for (const side of ['installed', 'draft']) {
  test(`should reject ${side} vault bytes when the template record matches or is stale (A6.6)`, t => {
    const f = started(t);
    templateBytes(f, side === 'installed' ? invalidText : 'A=\n', side === 'draft' ? invalidText : 'B=\n');
    for (const stale of [false, true]) {
      if (stale) request(f, 'env-template.json', {});
      const diff = f.diff(), plan = f.prepare();
      refused(diff, 3, 'APPLY_DIFF_TEXT');
      rejected(plan, 'APPLY_DIFF_TEXT', '.env.example');
      assert.doesNotMatch(diff.stdout + diff.stderr + plan.stdout + plan.stderr, /invented_marker|vault\/|\ufffd/);
    }
  });

  for (const vault of [false, true]) {
    test(`should check drift before ${side} encoding when reviewing a prepared ${vault ? 'vault' : 'draft'} file (A6.6)`, t => {
      const target = vault ? '.env.example' : todo;
      const f = started(t, { [target]: 'A=\n' });
      if (vault) templateBytes(f, 'A=\n', 'B=\n');
      else f.draft(target, 'B=\n');
      success(f.prepareApproved([target]));
      const original = side === 'installed' ? invalidText : 'A=\n';
      const draft = side === 'draft' ? invalidText : 'B=\n';
      const digest = vault && templateBytes(f, original, draft);
      if (!vault) {
        f.write(target, original);
        f.draft(target, draft);
      }
      refused(f.diff(), 4, 'APPLY_DRIFT');
      rewritePlan(f, plan => {
        plan.ops[0].preRawSha = plan.inputs.find(i => i.target === target).preRawSha = sha(original);
        plan.ops[0].sourceSha256 = sha(draft);
        if (vault) plan.templateRecordSha256 = digest;
      });
      const diff = f.diff();
      refused(diff, 3, 'APPLY_DIFF_TEXT');
      assert.ok(diff.stdout.includes(target));
      assert.doesNotMatch(diff.stdout + diff.stderr, /invented_marker|vault\/|drafts\/|\ufffd/);
    });
  }
}

test('should accept UTF-8 with a byte order mark when comparing and creating drafts (A6.6)', t => {
  const f = started(t, { [todo]: '\ufeffold\n' });
  f.draft(todo, 'old\n');
  f.draft('docs/new.md', '\ufeffnew\n');
  assert.deepEqual(success(f.diff()).files.map(o => o.action), ['unchanged', 'create']);
  const p = success(f.prepare());
  assert.deepEqual([p.changed, p.unchanged], [1, 1]);
  assert.equal(success(f.diff()).prepared, true);
});

test('should refuse malformed policy bytes when replacement decoding would produce valid JSON (A6.6)', t => {
  for (const bytes of [
    Buffer.concat([Buffer.from('{"$comment":"'), invalidText, Buffer.from('","schema":1,"patterns":[]}')]),
    Buffer.from(json({ ...spec, projectPatterns: [{ anchor: 'root', glob: 'caf\u00e9/**' }] }), 'latin1'),
  ]) {
    const f = started(t, { [policy]: bytes });
    f.draft(todo, 'safe\n');
    refused(f.diff(), 3, 'POLICY_JSON');
    rejected(f.prepare(), 'POLICY_JSON', policy);
  }
});

test('should refuse a protected target first when its draft contains invalid bytes (A6.6)', t => {
  const f = started(t);
  const target = 'docs/private.key';
  f.draft(target, invalidText);
  refused(f.diff(), 3, 'APPLY_SECRET_TARGET');
  rejected(f.prepare(), 'APPLY_SECRET_TARGET', target);
});

const deletedReason = 'recorded file is missing from the project';
for (const [target, record, draft] of [[todo, full('old'), 'old'], ['AGENTS.md', { ownership: 'blocks', blocks: { x: sha('old') } }, 'new'],
  [settings, keys({ [deny]: [] }), '{}\n'], ['docs/intro.md', merged, 'new']]) {
  test(`should require explicit restoration when a ${record.ownership} file was deleted (A6.7)`, t => {
    const f = started(t, { [index]: manifest({ [target]: record }) });
    f.draft(target, draft);
    assert.equal(success(f.diff()).files[0].action, 'create');
    const [error] = approval(f.prepare(), target);
    assert.ok(error.error.includes(deletedReason), error.error);
    assert.equal(f.exists(target), false);
    const p = success(f.prepareApproved([target]));
    assert.deepEqual(p.ops[0].userContentReasons, [deletedReason]);
    success(f.commit(p.planSha256));
    assert.ok(f.exists(target));
    success(f.apply('rollback'));
    assert.equal(f.exists(target), false);
  });
}

test('should refuse split approvals when a deleted filename contains a comma (A6.7)', t => {
  const target = 'docs/a,b.md';
  const f = started(t, { [index]: manifest({ [target]: merged }) });
  f.draft(target, 'restore\n');
  approval(f.prepare(), target);
  const { errors } = refused(f.prepareApproved([target]), 3, 'APPLY_PLAN_REJECTED');
  assert.ok(errors.some(e => e.target === target && e.code === 'APPLY_APPROVAL_REQUIRED'));
  assert.equal(fs.existsSync(runFile(f, 'plan.json')), false);
});

test('should leave manual creation in place when a recorded environment template is absent (A6.7)', t => {
  const target = '.env.example';
  const f = started(t, { [index]: manifest({ [target]: merged }), 'names.json': [{ name: 'EXTRA' }] });
  const result = success(f.script('env-keys', ['merge', '--template', 'auto', '--keys', 'names.json', '--run-id', f.id]));
  assert.match(result.manualSteps[0], /Template missing/);
  assert.equal(fs.existsSync(runFile(f, 'vault/files/' + target)), false);
});

const installedPolicy = { ...spec, projectPatterns: [] };
function removedPolicy(t, record = keys(spec)) {
  const f = started(t, { [index]: manifest(record ? { [policy]: record } : {}), [policy]: installedPolicy, [ordinary]: 'input', [todo]: 'same' });
  request(f, inputs, [ordinary]);
  f.draft(todo, 'same');
  const hash = prepare(f);
  fs.unlinkSync(f.at(policy));
  const rebind = () => rewritePlan(f, plan => { plan.inputs.find(i => i.target === policy).preRawSha = null; });
  return { f, hash, rebind };
}

const manifestChanges = [
  ['manifest bytes change', f => f.write(index, f.get(index) + ' ')],
  ['manifest drops the policy', f => f.write(index, manifest())],
  ['manifest becomes invalid', f => f.write(index, '{')],
  ['manifest disappears', f => fs.unlinkSync(f.at(index))],
];
const policyDrift = [{ target: policy, what: 'transaction input changed since prepare' }];
const manifestDrift = [{ target: index, what: 'manifest changed since prepare' }];
function policyReadTraps(f) {
  const watched = [inputs, managed, 'ownership.json', 'omissions.json', 'manifest-metadata.json', 'drafts/' + todo];
  return { preload: forbidReads(f, [todo, ordinary, settings, runFile(f, 'drafts/' + settings), runFile(f, 'drafts/' + policy), ...watched.map(name => runFile(f, name))]) };
}

for (const command of ['bound review', 'commit']) {
  const review = command === 'bound review';
  for (const [change, edit, record] of [...manifestChanges, ['manifest never recorded the policy', null, null]]) {
    test(`should report control drift in ${command} when the ${change} (A9.A1)`, t => {
      const { f, hash } = removedPolicy(t, record);
      edit?.(f);
      f.write(ordinary, 'changed');
      const options = policyReadTraps(f);
      const before = tree(f.root);
      const r = review ? f.diff(options) : f.commit(hash, options);
      assert.deepEqual(refused(r, 4, 'APPLY_DRIFT').drift, edit ? [...policyDrift, ...manifestDrift] : policyDrift);
      assert.deepEqual(tree(f.root), before);
    });
  }

  for (const [which, target, nth, bound] of [
    ['first manifest', index, 1], ['second manifest', index, 2], ['policy', policy, 1],
    ['manifest with a bound policy', index, 1, true], ['previously bound policy', policy, 1, true],
  ]) {
    test(`should fail closed when ${command} faces a one-time error on the ${which} read (A6.7)`, t => {
      const { f, hash, rebind } = removedPolicy(t);
      const approved = bound ? hash : rebind();
      const count = path.join(f.tmp, 'reads');
      const preload = put(path.join(f.tmp, 'busy.mjs'), `import fs from 'node:fs';
        const read = fs.readFileSync;
        let n = 0;
        fs.readFileSync = function (p, ...args) {
          if (p === ${JSON.stringify(f.at(target))}) {
            fs.writeFileSync(${JSON.stringify(count)}, String(++n));
            if (n === ${nth}) throw Object.assign(Error('busy'), { code: 'EBUSY', syscall: 'open', path: p });
          }
          return read(p, ...args);
        };`);
      const before = tree(f.root);
      const r = review ? f.diff({ preload }) : f.commit(approved, { preload });
      // With a single snapshot the missing policy stops the command before a second manifest read.
      if (nth === 2 && read(count) === '1') refused(r, 3, 'APPLY_POLICY_MISSING');
      else refused(r, 2, review ? 'APPLY_DIFF_IO' : 'APPLY_INPUT_IO');
      assert.equal(read(count), '1');
      assert.deepEqual(tree(f.root), before);
    });
  }
}

for (const [change, edit] of [
  ...manifestChanges,
  ['manifest becomes a directory', f => { fs.unlinkSync(f.at(index)); fs.mkdirSync(f.at(index)); }],
  ['policy appears', f => f.write(policy, installedPolicy)],
]) {
  test(`should refuse the bound plan when the ${change} after prepare (A6.7)`, t => {
    const { f, rebind } = removedPolicy(t);
    const hash = rebind();
    edit(f);
    const before = tree(f.root);
    for (const r of [f.diff(), f.commit(hash)]) {
      if (change === 'manifest becomes a directory' && r.code === 2) continue;
      const { drift } = refused(r, 4, 'APPLY_DRIFT');
      if (change.startsWith('manifest')) assert.deepEqual(drift, [{ target: index, what: 'manifest changed since prepare' }]);
    }
    assert.deepEqual(tree(f.root), before);
  });
}

for (const record of [full(json(installedPolicy)), keys(spec)]) {
  test(`should refuse even approved drafts when a ${record.ownership} policy is missing (A6.7)`, t => {
    const f = started(t, { [index]: manifest({ [policy]: record }) });
    for (const draft of [false, true]) {
      if (draft) f.draft(policy, installedPolicy);
      const before = tree(f.root);
      refused(f.diff(), 3, 'APPLY_POLICY_MISSING');
      rejected(f.prepare(), 'APPLY_POLICY_MISSING', policy);
      rejected(f.prepareApproved([policy]), 'APPLY_POLICY_MISSING', policy);
      assert.deepEqual(tree(f.root), before);
    }
  });

  test(`should distinguish drift from prior absence when a prepared plan records a ${record.ownership} policy (A6.7)`, t => {
    const { f, hash, rebind } = removedPolicy(t, record);
    const removed = tree(f.root);
    const options = policyReadTraps(f);
    for (const r of [f.diff(options), f.commit(hash, options)]) assert.deepEqual(refused(r, 4, 'APPLY_DRIFT').drift, policyDrift);
    assert.deepEqual(tree(f.root), removed);
    const rebound = rebind();
    const before = tree(f.root);
    for (const r of [f.diff(options), f.commit(rebound, options)]) refused(r, 3, 'APPLY_POLICY_MISSING');
    assert.deepEqual(tree(f.root), before);
  });
}

for (const kind of ['normal', 'metadata']) for (const change of ['changed', 'added', 'removed', 'invalid']) {
  test('should stop at ' + change + ' controls in a ' + kind + ' plan (A9.A1)', async t => {
    const adding = change === 'added';
    const original = { [policy]: json(installedPolicy), [index]: json(manifest({ [settings]: keys({}) })) };
    const f = started(t, { ...(!adding && original), [ordinary]: 'input', [settings]: {} });
    request(f, inputs, [ordinary]);
    if (kind === 'normal') f.draft(todo, 'draft');
    else if (adding) {
      f.draft(settings, {});
      request(f, 'ownership.json', { [settings]: 'keys' });
    } else request(f, managed, { [settings]: { hooks: [hook] } });
    const plan = success(kind === 'metadata' && adding ? f.prepareApproved([settings]) : f.prepare());
    assert.equal(plan.changed, Number(kind === 'normal'));
    if (kind === 'metadata') assert.equal(plan.metadataChanged, 1);
    const options = policyReadTraps(f);
    f.write(ordinary, 'unrelated drift');
    for (const controls of [[policy], [index], [policy, index]]) {
      for (const file of [policy, index]) {
        const edit = controls.includes(file);
        if (edit ? change === 'removed' : adding) fs.rmSync(f.at(file), { force: true });
        else f.write(file, edit && change === 'invalid' ? '{' : original[file] + (edit ? ' ' : ''));
      }
      const before = tree(f.root);
      const expected = [...policyDrift, ...manifestDrift].filter(d => controls.includes(d.target));
      for (const cmd of ['review', 'commit']) await t.test(cmd + ' ' + controls.join(', '), () => {
        const r = cmd === 'review' ? f.diff(options) : f.commit(plan.planSha256, options);
        assert.deepEqual(refused(r, 4, 'APPLY_DRIFT').drift, expected);
        assert.deepEqual(tree(f.root), before);
      });
    }
  });
}

test('should check structure before drift and drift before a newly protective policy (A9.A1)', t => {
  const f = started(t);
  request(f, inputs, [ordinary]);
  f.draft(todo, 'first setup');
  const hash = prepare(f);
  const plan = staged(f, 'plan.json');
  assert.equal(success(f.diff()).planSha256, hash);
  f.write(policy, '{');
  for (const count of [0, 2]) {
    const p = structuredClone(plan);
    p.inputs = p.inputs.flatMap(i => i.target === policy ? Array(count).fill(i) : [i]);
    request(f, 'plan.json', p);
    const opts = { preload: forbidReads(f, [policy, index, ordinary]) };
    for (const r of [f.diff(opts), f.commit(sha(json(p)), opts)]) refused(r, 1, 'APPLY_PLAN_INVALID');
  }
  request(f, 'plan.json', plan);
  f.write(policy, { ...spec, projectPatterns: [ordinary, todo].map(glob => ({ anchor: 'root', glob })) });
  const opts = policyReadTraps(f);
  for (const r of [f.diff(opts), f.commit(hash, opts)]) assert.deepEqual(refused(r, 4, 'APPLY_DRIFT').drift, policyDrift);
  fs.unlinkSync(f.at(policy));
  success(f.commit(hash));
});

test('should report drift of a drafted policy as target drift (A9.A1)', t => {
  const f = started(t, { [policy]: installedPolicy });
  f.draft(policy, installedPolicy);
  const hash = prepare(f);
  f.write(policy, '{');
  const opts = policyReadTraps(f);
  for (const r of [f.diff(opts), f.commit(hash, opts)]) assert.deepEqual(refused(r, 4, 'APPLY_DRIFT').drift,
    [{ target: policy, what: 'target changed since prepare' }]);
});

for (const [condition, exit, code, forged] of [
  ['a changed target', 3, 'APPLY_POLICY_MISSING'],
  ['a changed draft', 3, 'APPLY_POLICY_MISSING'],
  ['a linked parent', 2, 'APPLY_PATH'],
  ['a reserved path', 3, 'APPLY_PATH', '.ai/.run/other/item.md'],
  ['a forged operation', 3, 'APPLY_WRITE_SCOPE', 'src/item.js'],
]) {
  test(`should report ${code} first when a plan bound without its recorded policy has ${condition} (A6.7)`, t => {
    const target = 'docs/item.md';
    const f = started(t, { [index]: manifest({ [policy]: keys(spec) }), [policy]: installedPolicy, [target]: 'original' });
    const source = f.draft(target, 'original');
    prepare(f);
    fs.unlinkSync(f.at(policy));
    const hash = rewritePlan(f, plan => {
      plan.inputs.find(i => i.target === policy).preRawSha = null;
      if (forged) {
        plan.inputs.find(i => i.target === target).target = forged;
        plan.ops[0].target = plan.sourceInventory[0].target = forged;
        plan.ops[0].source = 'drafts/' + forged;
      }
    });
    if (condition === 'a changed target') f.write(target, 'edited');
    if (condition === 'a changed draft') put(source, 'edited');
    if (condition === 'a linked parent') {
      fs.renameSync(f.at('docs'), f.at('../other'));
      linkDir(f.at('../other'), f.at('docs'));
    }
    const options = { preload: forbidReads(f, [forged ?? target, forged ? runFile(f, 'drafts/' + forged) : source]) };
    const before = tree(f.root);
    if (code === 'APPLY_POLICY_MISSING') for (const r of [f.diff(), f.commit(hash)]) refused(r, exit, code);
    for (const r of [f.diff(options), f.commit(hash, options)]) refused(r, exit, code);
    assert.deepEqual(tree(f.root), before);
  });
}

// Change the file after preflight, just as the journal reports all earlier writes applied.
function duringCommit(f, target, completed, change) {
  return { preload: put(path.join(f.tmp, 'edit.mjs'), `import fs from 'node:fs';
    const rename = fs.renameSync;
    const read = fs.readFileSync;
    const target = ${JSON.stringify(f.at(target))};
    const journal = ${JSON.stringify(runFile(f, 'journal.json'))};
    let armed = false, reads = 0;
    fs.renameSync = function (from, to) {
      const result = rename(from, to);
      if (to === target) armed = false;
      if (to === journal && !armed) {
        const { entries } = JSON.parse(read(to, 'utf8'));
        if (entries.length === ${completed} && entries.every(e => e.state === 'applied')) {
          armed = true;
          ${change === 'deleted' ? 'fs.unlinkSync(target);' : change === 'none' ? '' :
            "fs.writeFileSync(target, 'owner edit');"}
        }
      }
      return result;
    };
    fs.readFileSync = function (file, ...args) {
      if (armed && file === target) fs.writeFileSync('../reads', String(++reads));
      return read(file, ...args);
    };`) };
}

for (const position of ['first', 'middle', 'manifest', 'metadata-only manifest']) {
  for (const change of ['changed', 'created', 'deleted']) {
    test(`should preserve the owner edit when the ${position} target is ${change} during commit (A6.7)`, t => {
      const names = position === 'metadata-only manifest' ? [] : ['docs/a.md', 'docs/b.md', 'docs/c.md'];
      const target = position === 'first' ? names[0] : position === 'middle' ? names[1] : index;
      const files = { [index]: manifest(), ...Object.fromEntries(names.map(name => [name, 'before\n'])) };
      if (change === 'created') delete files[target];
      const f = started(t, files);
      const initial = [...names, index].map(name => f.exists(name) ? f.get(name) : null);
      for (const name of names) f.draft(name, 'after\n');
      const approvals = names.filter(name => f.exists(name));
      if (!names.length) {
        f.write(settings, {});
        f.draft(settings, {});
        request(f, 'ownership.json', { [settings]: 'keys' });
        approvals.push(settings);
      }
      const p = success(approvals.length ? f.prepareApproved(approvals) : f.prepare());
      assert.deepEqual(p.ops.map(o => o.target), names);
      if (!names.length) assert.equal(p.metadataChanged, 1);
      const previous = names.slice(0, target === index ? names.length : names.indexOf(target));
      const result = f.commit(p.planSha256, duringCommit(f, target, previous.length, change));
      const failure = refused(result, 5);
      assert.deepEqual(failure.appliedSoFar, previous);
      assert.match(failure.recovery, /rollback/);
      assert.deepEqual(journal(f), previous);
      assert.equal(fs.existsSync(backup(f, target)), false);
      for (const name of previous) assert.equal(f.get(name), 'after\n');
      const expected = change === 'deleted' ? null : 'owner edit';
      assert.equal(f.exists(target) ? f.get(target) : null, expected);
      assert.equal(success(f.apply('rollback')).complete, true);
      for (const [i, name] of [...names, index].entries())
        assert.equal(f.exists(name) ? f.get(name) : null, name === target ? expected : initial[i]);
    });
  }
}

for (const target of [todo, index]) {
  test(`should read once for comparison and backup when committing an existing ${target} (A6.7)`, t => {
    const f = started(t, { [index]: manifest(), [todo]: 'original\r\n' });
    const before = f.get(target);
    f.draft(todo, 'after\n');
    success(f.commit(approved(f), duringCommit(f, target, target === todo ? 0 : 1, 'none')));
    assert.equal(f.get('../reads'), '1');
    assert.equal(read(backup(f, target)), before);
  });
}

test('should retain the schema 2 diagnostic when a newer version is also recorded (A6.5)', t => {
  const f = started(t, { [index]: manifest({}, { schema: 2, skillVersion: '5.0.0' }) });
  f.draft(todo, 'new\n');
  const before = tree(f.root);
  assert.deepEqual(success(f.script('detect')).ai.manifest.errors, [unsupportedSchema]);
  refused(f.diff(), 3, 'MANIFEST_SCHEMA');
  rejected(f.prepare(), 'MANIFEST_SCHEMA', index);
  assert.deepEqual(tree(f.root), before);
});

test('should leave new files unapproved when the manifest records only another path (A6.7)', t => {
  const f = started(t, { [index]: manifest({ 'docs/old.md': merged }) });
  f.draft(todo, 'new\n');
  const [op] = success(f.prepare()).ops;
  assert.equal(op.userContentChange, false);
  assert.deepEqual(op.userContentReasons, []);
});

test('should refuse out-of-scope paths first when a draft also has invalid encoding (A6.6)', t => {
  const f = started(t);
  const target = 'src/main.ts';
  f.draft(target, invalidText);
  refused(f.diff(), 3, 'APPLY_WRITE_SCOPE');
  rejected(f.prepare(), 'APPLY_WRITE_SCOPE', target);
});

for (const action of ['create', 'modify']) {
  for (const [kind, patch, expected] of [
    ['allow', { allow: ['Read(local)'] }, /allow/i],
    ['empty allow', { allow: [] }, /allow/i],
    ['indented tool', { deny: [' Read(!local)'] }, /deny/i],
    ['tab exception', { deny: ['Edit(\t!local)'] }, /deny/i],
    ['indented bang', { deny: ['\t!Edit(local)'] }, /deny/i],
    ['no tool', { deny: ['!local'] }, /deny/i],
    ['leading exception', { deny: ['!Read(local)'] }, /negat|exception|deny/i],
    ['tool exception', { deny: ['Edit(!local)'] }, /negat|exception|deny/i],
    ['spaced exception', { deny: ['Other(  !local)'] }, /negat|exception|deny/i],
    ['ordinary', { deny: ['Read(x!y)', 'Edit(abc(!x))'] }, null],
  ]) {
    test('should check ' + kind + ' on settings ' + action + ' (A7.C1)', t => {
      const f = started(t, action === 'create' ? {} : { [settings]: {} });
      f.draft(settings, { permissions: patch });
      if (expected) assert.match(approval(f.prepare(), settings)[0].error, expected);
      const p = success(expected ? f.prepareApproved([settings]) : f.prepare());
      const [op] = p.ops;
      assert.equal(op.action, action);
      assert.equal(op.userContentChange, !!expected);
      if (expected) assert.match(op.userContentReasons.join(' '), expected);
      success(f.commit(p.planSha256));
    });
  }
}

test('should approve removal of empty allow but preserve an unchanged empty allow (F5)', t => {
  const permissions = { allow: [] }, f = started(t, { [settings]: { permissions } });
  f.draft(settings, { permissions: { ...permissions, deny: ['Read(local)'] } });
  assert.deepEqual(success(f.prepare()).ops[0].userContentReasons, []);
  f.draft(settings, { permissions: {} });
  assert.match(approval(f.prepare(), settings)[0].error, /allow/i);
  assert.deepEqual(success(f.prepareApproved([settings])).ops[0].userContentReasons, ['draft changes permissions.allow']);
});
for (const action of ['create', 'modify']) {
  test(`should require one invalid draft reason on settings ${action} (F7)`, t => {
    const f = started(t, action === 'create' ? {} : { [settings]: {} });
    f.draft(settings, '{');
    approval(f.prepare(), settings);
    assert.deepEqual(success(f.prepareApproved([settings])).ops[0].userContentReasons, ['draft .claude/settings.json is not valid JSON']);
  });
}
test('should keep independent settings reasons alongside other changes (A7.C1)', t => {
  const allow = ['a', 'b'], deny = ['Read(!kept)'];
  const f = started(t, { [settings]: { permissions: { allow, deny }, custom: 1 } });
  for (const next of [['a'], ['b', 'a'], [...allow, 'c'], undefined]) {
    f.draft(settings, { permissions: { allow: next, deny: [...deny, '!extra'] }, custom: 2 });
    const error = approval(f.prepare(), settings)[0].error;
    const reasons = success(f.prepareApproved([settings])).ops[0].userContentReasons;
    assert.ok(reasons.length >= 3, reasons.join(' '));
    for (const kind of [/allow/i, /negat|exception|deny/i, /custom/i]) {
      assert.match(error, kind);
      assert.ok(reasons.some(s => kind.test(s)));
    }
  }
  f.draft(settings, { permissions: { allow, deny: [...deny, 'Read(ok)'] }, custom: 1 });
  assert.deepEqual(success(f.prepare()).ops[0].userContentReasons, []);
});

test('should compare only proven agents to the source on modify (A7.B1)', t => {
  const current = lfSource(reviewer);
  for (const state of ['current', 'wrong hash', 'merged', 'unrecorded', 'unknown full']) {
    const before = state === 'unknown full' ? current + 'User instruction\n' : current;
    const record = state === 'merged' ? merged : state === 'unrecorded' ? undefined :
      full(state === 'wrong hash' ? 'different' : before);
    const f = started(t, { [reviewer]: before, [index]: manifest({ [reviewer]: record }, { skillVersion: '3.2.0' }) });
    f.draft(reviewer, current + 'Draft delta\n');
    const [{ diff, note }] = reviewedWrite(f, ['unrecorded', 'wrong hash'].includes(state) ? [reviewer] : []);
    assert.equal(replay(before, diff, reviewer).text, f.get(reviewer));
    assert.equal(diff.split('\n')[0].includes(shippedSources.get(reviewer)), state === 'current', state);
    if (state === 'current') assert.ok(note.includes(sha(f.get(reviewer))));
  }
});

test('should report installed line counts and committed digest with a shipped comparison (A7.B1)', t => {
  const file = units[0].target;
  const next = lfSource(file).replaceAll('\n', '\r\n');
  const before = '// previous one\r\n// previous two\r\n' + next.split('\r\n').slice(3).join('\r\n');
  const f = started(t, { ...runtime, [file]: before, [index]: manifest({ [file]: full(before) }, { skillVersion: '3.2.0' }) });
  request(f, inputs, units.slice(1).map(u => u.target));
  f.draft(file, lfSource(file));
  const [{ diff, note }] = reviewedWrite(f);
  assert.equal(diff, null);
  assert.equal(f.get(file), next);
  for (const value of [sha(next), units[0].source, '3.2.0']) assert.ok(note?.includes(value));
  assert.match(note, /(?:\+|added\D{0,6})3\b|\b3 (?:lines? )?added/i);
  assert.match(note, /(?:-|removed\D{0,6})2\b|\b2 (?:lines? )?removed/i);
});

test('should show full installed diffs for matching wrapper and document records (A7.B1)', t => {
  const targets = [...shippedSources.keys()].filter(p => /wrappers\//.test(shippedSources.get(p))).concat('docs/reviewer.md');
  const old = Object.fromEntries(targets.map(p => [p, 'installed line in ' + p + '\n']));
  const f = started(t, { ...old, [index]: manifest(Object.fromEntries(targets.map(p => [p, full(old[p])]))) });
  for (const p of targets) f.draft(p, lfSource(shippedSources.has(p) ? p : reviewer));
  for (const { target, diff } of reviewedWrite(f)) assert.equal(replay(old[target], diff, target).text, f.get(target));
});

test('should retain both permission reasons on a restored settings file (A7.C1)', t => {
  const f = started(t, { [index]: manifest({ [settings]: keys({}) }) });
  f.draft(settings, { permissions: { allow: ['Read(local)'], deny: ['Read(!local)'] } });
  approval(f.prepare(), settings);
  const reasons = success(f.prepareApproved([settings])).ops[0].userContentReasons;
  assert.ok(reasons.length >= 3);
  for (const pattern of [/missing|removed|delet/i, /allow/i, /negat|exception|deny/i]) assert.ok(reasons.some(s => pattern.test(s)));
});

test('should distinguish new exceptions from existing exceptions and ordinary denies (A7.C1)', t => {
  const allow = ['a', 'b'], deny = ['Read(!keep)'];
  const f = started(t, { [settings]: { permissions: { allow, deny } } });
  for (const patch of [{ allow: ['a'] }, { allow: allow.toReversed() }, { deny: [...deny, ...deny] }]) {
    f.draft(settings, { permissions: { allow, deny, ...patch } });
    const reason = patch.allow ? /allow/i : /negat|exception|deny/i;
    assert.match(approval(f.prepare(), settings)[0].error, reason);
    assert.ok(success(f.prepareApproved([settings])).ops[0].userContentReasons.some(s => reason.test(s)));
  }
});

test('should show user text outside the one legacy project line even with a matching full record (A7.B1)', t => {
  const f = started(t);
  const files = {};
  for (const target of [reviewer, '.ai/agents/docs-sync.md']) {
    const original = asset(target.replace('.ai/', 'tests/fixtures/3.2.0/')).replace('{{PROJECT_NAME}}', 'Fixture');
    const text = original + 'Owner instruction\n';
    f.write(target, text);
    files[target] = full(text);
    f.draft(target, lfSource(target));
  }
  f.write(index, manifest(files, { skillVersion: '3.2.0' }));
  const old = Object.fromEntries(Object.keys(files).map(t => [t, f.get(t)]));
  for (const { target, diff } of reviewedWrite(f)) assert.equal(replay(old[target], diff, target).text, f.get(target));
});

function race(f, file, change) {
  return f.write('../race.mjs', `import fs from 'node:fs';
    const read = fs.readFileSync, target = ${JSON.stringify(file)};
    let checked = false;
    fs.readFileSync = function (p, ...args) {
      const bytes = read(p, ...args);
      if (!checked && p === target) {
        checked = true;
        if (${change === 'removed'}) fs.unlinkSync(p);
        else if (${change === 'line endings'}) fs.writeFileSync(p, bytes.toString().replace(/\\r?\\n/, m => m === '\\n' ? '\\r\\n' : '\\n'));
        else if (${change === 'edited'}) fs.appendFileSync(p, ' ');
        else fs.writeFileSync(p, Buffer.from([255, ...Buffer.from('late_marker')]));
      }
      return bytes;
    };`);
}

for (const change of ['line endings', 'edited']) {
  test('should refuse drift of a bound runtime input after checking: ' + change + ' (A10.C3)', t => {
    const f = started(t, runtime);
    success(merge(f));
    const hash = prepare(f);
    const target = units[0].target;
    const preload = race(f, f.at(target), change);
    const before = tree(f.root);
    for (const run of [() => f.diff({ preload }), () => f.commit(hash, { preload })]) {
      const r = run();
      assert.notEqual(f.get(target), runtime[target]);
      f.write(target, runtime[target]);
      assert.deepEqual(tree(f.root), before);
      assert.deepEqual(refused(r, 4, 'APPLY_DRIFT').drift, [{ target, what: 'transaction input changed since prepare' }]);
    }
  });
}

for (const part of ['target', 'draft', 'request']) for (const change of ['edited', 'invalid', 'removed']) {
  test('should withhold the prepared review when the ' + part + ' is ' + change + ' after checking (A9.A3)', t => {
    const f = started(t, { [todo]: 'old_marker\n' });
    const draft = f.draft(todo, 'review_marker\n');
    if (part === 'request') {
      for (const [file, text] of Object.entries(runtime)) f.write(file, text);
      success(merge(f));
    }
    approved(f);
    success(f.diff());
    const file = { target: f.at(todo), draft, request: runFile(f, managed) }[part];
    const preload = race(f, file, change);
    const r = f.diff({ preload });
    assert.equal(fs.existsSync(file), change !== 'removed');
    if (change === 'invalid') assert.ok(f.get(file).includes('late_marker'));
    assert.doesNotMatch(r.stdout + r.stderr, /(?:old|late|review)_marker|--- |"files"\s*:/);
    refused(r, 4, 'APPLY_DRIFT');
  });
}

for (const kind of ['file', 'directory']) test('should treat a linked owner ' + kind + ' as unknown without opening it (A9.A4)', t => {
  const f = started(t);
  f.draft(todo, 'new');
  const hash = prepare(f);
  const outside = f.write('../owner.json', f.get(lock));
  fs.unlinkSync(f.at(lock));
  if (kind === 'directory') linkDir(f.home, f.at(lock));
  else if (!linkFile(t, f, outside, f.at(lock))) return;
  const r = f.commit(hash, { preload: forbidReads(f, [lock, outside]) });
  assert.equal(refused(r, 2).owner ?? null, null);
  assert.equal(hasJournal(f), false);
});

test('should restrict owner disclosure on refusal and preserve fields on commit (A9.A4)', t => {
  const f = started(t);
  f.draft(todo, 'new');
  const hash = prepare(f);
  const owner = { ...JSON.parse(f.get(lock)), custom: 'private_marker', nested: { host: 'private_marker' } };
  const { host, agent, acquiredAt, heartbeatAt } = owner;
  const publicFields = { runId: 'another', host, agent, acquiredAt, heartbeatAt };
  for (const bad of [null, { ...owner, ...publicFields }, { ...owner, ...publicFields, agent: owner.nested, host: 42 }]) {
    if (bad) f.write(lock, bad);
    else fs.unlinkSync(f.at(lock));
    const r = f.commit(hash);
    const shown = refused(r, 2).owner ?? null;
    const expected = bad && Object.fromEntries(Object.entries(publicFields).filter(([k]) => typeof bad[k] === 'string'));
    assert.deepEqual(shown, expected);
    assert.doesNotMatch(r.stdout + r.stderr, /private_marker/);
  }
  f.write(lock, owner);
  success(f.commit(hash));
  const saved = JSON.parse(f.get(lock));
  assert.equal(typeof saved.heartbeatAt, 'string');
  assert.deepEqual({ ...saved, heartbeatAt }, owner);
});

for (const problem of ['missing', 'unreadable']) {
  for (const command of ['acquire', 'prepare', 'preview', 'review']) {
    test('should give one reinstall diagnostic for ' + problem + ' VERSION in ' + command + ' (A9.A5)', t => {
      const f = fixture(t);
      const version = asset('VERSION');
      const run = runningSkill(f, version);
      const file = path.join(f.tmp, 'skill', 'VERSION');
      if (command !== 'acquire') {
        f.begin();
        f.draft(todo, 'draft');
        if (command === 'review') prepare(f);
      }
      fs.unlinkSync(file);
      if (problem === 'unreadable') fs.mkdirSync(file);
      const r = command === 'acquire' ? run('lock', command) : command === 'prepare' ?
        run('apply', command, '--mode', 'fresh') : run('apply', 'diff', '--project', f.root);
      if (command === 'acquire') {
        assert.equal(f.exists('.ai/.setup.lock'), false);
        if (problem === 'unreadable') fs.rmdirSync(file);
        put(file, version);
        assert.equal(success(run('lock', command)).acquired, true);
      }
      refused(r, 3, command === 'acquire' ? undefined : 'APPLY_SKILL_VERSION');
      assert.doesNotMatch(r.stdout + r.stderr, /\n\s*at |ENOENT|EISDIR|node:fs/);
      assert.equal((r.stdout + r.stderr).match(/re-?install|install[^\n]*again/gi)?.length, 1);
    });
  }
  test('should finish a prepared transaction with ' + problem + ' VERSION (A9.A5)', t => {
    const f = started(t);
    f.draft(todo, 'new');
    const hash = prepare(f);
    const run = runningSkill(f, asset('VERSION'));
    const file = path.join(f.tmp, 'skill', 'VERSION');
    fs.unlinkSync(file);
    if (problem === 'unreadable') fs.mkdirSync(file);
    success(run('apply', 'commit', '--approved-plan', hash));
    success(run('apply', 'status'));
    assert.equal(success(run('apply', 'rollback')).complete, true);
    success(run('lock', 'release'));
  });
}

test('should limit the mixed-case fallback to the tools directory when the catalog is unreadable (A9.B2)', t => {
  const f = started(t);
  const run = runningSkill(f, asset('VERSION'));
  const catalog = path.join(f.tmp, 'skill', 'data', 'runtime-units.json');
  const relatives = ['.ai/tools/Local.mjs', '.AI/TOOLS/local.mjs', '.ai/Tools/nested/local.mjs', '.AI/TOOLS'];
  request(f, inputs, [relatives[0]]);
  success(run('apply', 'prepare', '--mode', 'fresh'));
  fs.unlinkSync(catalog);
  for (const target of relatives) {
    request(f, inputs, [target]);
    rejected(run('apply', 'prepare', '--mode', 'fresh'), 'APPLY_PATH', target);
  }
  request(f, inputs, ['.ai/tools/local.mjs', '.ai/toolset/Local.mjs', 'docs/.ai/tools/Local.mjs']);
  success(run('apply', 'prepare', '--mode', 'fresh'));
  f.draft(relatives[0], 'local');
  rejected(run('apply', 'prepare', '--mode', 'fresh'), 'APPLY_PATH', relatives[0]);
});

test('should allow exact controls, tools and ordinary names with internal dots or spaces (A9.B2)', t => {
  const f = started(t, runtime);
  request(f, inputs, [settings, policy, index, ...Object.keys(runtime)]);
  f.draft('docs/Release notes.v1.md', 'ok');
  const hash = prepare(f);
  success(f.diff());
  success(f.commit(hash));
});

test('should show no value of a template line that is new in the review (4.2/new-lines)', t => {
  const f = started(t, { '.env.example': 'PORT=3210\n' });
  boundTemplate(f, 'PORT=3210\n', 'PORT=3210\nPORT=3210\n# TOKEN=synthetic-marker\n# note\nTOKEN=synthetic-marker\nNEXT=\n');
  const r = f.diff();
  const [review] = success(r).vault;
  assert.deepEqual(review.newLines, [[2, '<not shown>'], [3, '<not shown>'], [4, '# note'], [5, '<not shown>'], [6, 'NEXT=']]
    .map(([line, text]) => ({ line, text })));
  assert.deepEqual(review.added.map(e => e.line), [2, 5, 6]);
  assert.deepEqual(review.commentedOut, ['TOKEN']);
  assert.doesNotMatch(r.stdout, /synthetic-marker|3210/);
  const lines = (before, after) => {
    const g = started(t, { '.env.example': before });
    boundTemplate(g, before, after);
    const d = g.diff();
    assert.doesNotMatch(d.stdout, /synthetic/);
    return success(d).vault[0].newLines;
  };
  // Lines of a new quoted value, a URL with a password, and a change that is no pure insertion show no text.
  assert.deepEqual(lines('A=\n', 'A=\nB="x\n# synthetic\nsynthetic64=\n"\n').map(l => l.text), Array(4).fill('<not shown>'));
  assert.deepEqual(lines('A=\n', 'A=\n# postgres://u:synthetic@h/db\n'), [{ line: 2, text: '<not shown>' }]);
  assert.deepEqual(lines('A=\nB=\n', 'A=\n# synthetic\n'), [{ line: 2, text: '<not shown>' }]);
  // Unicode line ends shift no line number, and blank lines that a merge drops do not hide its new lines.
  for (const eol of ['\u2028', '\u2029'])
    assert.deepEqual(lines('A=\n', `A=\n# n${eol}B="x\n# synthetic\n"\n`).at(-2), { line: 4, text: '<not shown>' });
  for (const before of ['', 'A=\n\n\n', '# project-setup:begin id=env-example\nA=\n\n# project-setup:end id=env-example\n']) {
    const after = mergeTemplateText(before, [{ name: 'LIMIT', commentedOut: true, description: 'Limit' }]).text;
    assert.deepEqual(lines(before, after).map(l => l.text),
      ['# --- Other ---', '# Limit (optional, non-secret; an empty value breaks the application)', '# LIMIT=']);
    for (const l of lines(before, after)) assert.equal(after.split('\n')[l.line - 1], l.text);
  }
  // The new line is found by its place, not by its text: the old value below holds the same line.
  assert.deepEqual(lines('A=\nV="x\nFLAG=\n"\n', 'A=\nFLAG=\nV="x\nFLAG=\n"\n'), [{ line: 2, text: 'FLAG=' }]);
});

test('should say in prepare and diff what commit does with the manifest (4.2/manifest-action)', t => {
  let f = started(t, {});
  f.draft('docs/a.md', 'A\n');
  assert.equal('manifest' in success(f.diff()), false); // unknown before prepare
  for (const action of ['create', 'modify', 'unchanged', 'same bytes']) {
    if (action !== 'create') {
      f = started(t, { [index]: f.get(index), 'docs/a.md': 'A\n' });
      // A new record; nothing at all; other content of a merged file, which has no hash in its record.
      const [file, text] = { modify: ['docs/b.md', 'B\n'], unchanged: ['docs/a.md', 'A\n'], 'same bytes': ['docs/a.md', 'C\n'] }[action];
      f.draft(file, text);
    }
    const plan = success(f.prepare());
    const expected = { target: '.ai/manifest.json', action: action === 'same bytes' ? 'unchanged' : action };
    assert.deepEqual(plan.manifest, expected);
    assert.deepEqual(success(f.diff()).manifest, expected);
    success(f.commit(plan.planSha256));
  }
});
