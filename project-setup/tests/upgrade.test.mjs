import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseBlocks, upsertBlock } from '../scripts/blocks.mjs';
import { renderSecurityControls } from '../scripts/render-permissions.mjs';
import { readManifest } from '../scripts/ownership.mjs';
import {
  fixture, linkFile, journal, started, asset, prior, prior320, additions, sha, refused, tree, unsupportedSchema, full, keys, manifest, normalizedHash, runtime,
  success, rejected, draftTools, records, staged, runFile, merge, units, read, retired, savedTool, request, forbidReads,
  policyPath as policy, settingsPath as settings, manifestPath as index,
} from './helpers/fixture.mjs';

const version = asset('VERSION').trim();
const roots = ['AGENTS.md', 'CLAUDE.md'];
const reviewer = '.ai/agents/reviewer.md';
const sync = '.ai/agents/docs-sync.md';
const wrapper = '.claude/agents/reviewer.md';
const pointer = 'docs/development.md';
const project = '.ai/agents/reviewer.project.md';
const gate = '.ai/tools/docs-sync-gate.mjs';
const agent = asset('assets/agents/reviewer.md').replaceAll('\r\n', '\n');
const env = { CLAUDE_CODE_SUBAGENT_MODEL: 'owner-choice' };
const allow = ['Bash(npm test)'];
const group = (matcher, command) => ({ matcher, hooks: [{ type: 'command', command }] });
const oldHelpers = ['git-safe-core', 'review-diff', 'security-policy'].map(name => '.ai/tools/' + name + '.mjs');
const oldTools = { ...Object.fromEntries([...oldHelpers, ...retired].map(p => [p, savedTool(p)])),
  '.ai/tools/git-safe.mjs': asset('assets/tools/git-safe.mjs') };
const oldHook = { event: 'PreToolUse', matcher: 'Bash|PowerShell', command: 'node "$CLAUDE_PROJECT_DIR/' + retired[0] + '"' };
const installedEntry = group(oldHook.matcher, oldHook.command);
const gateGroup = matcher => group(matcher, 'node "$CLAUDE_PROJECT_DIR/.ai/tools/docs-sync-gate.mjs"');
const hooks = { PreToolUse: [installedEntry] };
const gateHooks = { PreToolUse: [installedEntry, gateGroup('Bash|PowerShell'), gateGroup('mcp__.*__create_pull_request')],
  SubagentStop: [gateGroup('docs-sync')] };

function instructions(file) {
  const template = asset('assets/templates/' + file).replaceAll('\r\n', '\n');
  const { blocks, lines, errors } = parseBlocks(template);
  assert.deepEqual(errors, []);
  assert.ok(blocks.length);
  const first = blocks[0].startLine;
  const last = blocks.at(-1).endLine;
  const body = lines.slice(first, last + 1);
  const old = [...body];
  for (const b of blocks.toReversed()) old.splice(b.startLine - first + 1, b.endLine - b.startLine - 1, 'previous ' + b.id);
  const wrap = rows => ['Owner heading  ', '', ...rows, '', 'Keep this line.', ''].join(file === 'CLAUDE.md' ? '\r\n' : '\n');
  const record = inner => ({ ownership: 'blocks', blocks: Object.fromEntries(blocks.map(b => [b.id, normalizedHash(inner(b))])) });
  return { blocks, before: wrap(old), after: wrap(body), original: record(b => 'previous ' + b.id), updated: record(b => b.inner) };
}

function installed(t, from) {
  const gated = from === '3.3.0';
  const source = ['3.0.0', '3.1.0'].includes(from) ? prior : prior320;
  const deny = renderSecurityControls(JSON.parse(source)).claude.permissionsDeny;
  const shared = { permissions: { allow, deny }, hooks: gated ? gateHooks : hooks, ...(gated && { env }) };
  const tools = from === '3.2.0' ? oldTools : runtime;
  const files = { ...tools, [policy]: source, [settings]: shared, [reviewer]: 'previous agent\n',
    [sync]: 'local unadopted agent\n', [wrapper]: 'owner wrapper edit\n',
    [pointer]: 'Routing paragraph\n', [project]: 'Local review rules\n', ...(gated && { [gate]: '// placeholder\n' }) };
  const recorded = {
    ...Object.fromEntries(Object.entries(tools).map(([name, body]) => [name, full(body)])),
    [policy]: full(source), [settings]: keys({ 'permissions.allow': allow, 'permissions.deny': deny, hooks: [oldHook] }),
    [reviewer]: full(files[reviewer]), [wrapper]: full(asset('assets/wrappers/claude-reviewer.md')),
    [pointer]: { ownership: 'merged' }, [project]: { ownership: 'merged' }, ...(gated && { [gate]: full(files[gate]) }),
  };
  for (const file of roots) {
    const doc = instructions(file);
    files[file] = doc.before;
    recorded[file] = doc.original;
  }
  const f = started(t, { ...files, [index]: manifest(recorded, { skillVersion: from, agents: ['claude', 'codex'] }) });
  return { f, files, shared, recorded };
}

function draftUpdate(f) {
  for (const file of roots) {
    let text = f.get(file);
    for (const { id, inner } of instructions(file).blocks) text = upsertBlock(text, id, inner, 'md');
    f.draft(file, text);
  }
  f.draft(reviewer, agent);
}

const update = ['--mode', 'update'];

for (const command of ['detect', 'prepare', 'validate']) {
  test(`should stop without writes when ${command} sees a schema 2 upgrade (4a upgrade)`, t => {
    const m = manifest({ 'CLAUDE.md': full('owner\n') }, { schema: 2, skillVersion: '2.0.0' });
    delete m.mode;
    delete m.sourceCommit;
    const f = started(t, { [index]: m, 'CLAUDE.md': 'owner\n' });
    if (command === 'prepare') f.draft('CLAUDE.md', 'new\n');
    const before = tree(f.root);
    const r = command === 'prepare' ? f.prepare(update) : f.script(command);
    assert.deepEqual(tree(f.root), before);
    if (command === 'detect') {
      const j = success(r);
      assert.equal(j.mode, 'unsupported');
      assert.deepEqual(j.ai.manifest, { schema: 2, skillVersion: '2.0.0', mode: null,
        status: 'unsupported', errors: [unsupportedSchema] });
      assert.ok(j.warnings.includes(unsupportedSchema));
      assert.equal(Object.hasOwn(j, 'plan'), false);
    } else if (command === 'prepare') {
      const [error] = rejected(r, 'MANIFEST_SCHEMA', index);
      assert.equal(error.error, 'MANIFEST_SCHEMA: ' + unsupportedSchema);
    } else {
      const j = refused(r, 1);
      assert.equal(j.ok, false);
      assert.deepEqual(j.results.filter(x => x.check === 'json-schema' && x.level === 'fail').map(x => x.detail),
        [index + ': ' + unsupportedSchema]);
      assert.ok(!j.results.some(x => x.check === 'manifest-version'));
    }
  });
}

function rerun(f) {
  success(f.apply('cleanup'));
  success(f.script('lock', ['release', '--run-id', f.id]));
  f.begin();
}

test('should direct the claude block to AGENTS.md when documenting the sibling link (A2.8)', () => {
  const paragraphs = asset('references/docs-generation.md').split(/\r?\n\s*\r?\n/);
  assert.ok(paragraphs.some(p => /\b(?:sym)?links?\b/i.test(p) && /imported above/i.test(p)
    && /(?:claude`? block|block `?claude`?)[^.]*\bAGENTS\.md/i.test(p)),
  'Explain how to put the claude block in AGENTS.md without the import claim for a link');
});

test('should preserve the link and produce no second write when CLAUDE.md links to AGENTS.md (A2.8)', t => {
  const shared = 'AGENTS.md', alias = 'CLAUDE.md', owner = 'Owner instructions\n';
  const f = fixture(t, { [shared]: owner, ...runtime });
  if (!linkFile(t, f, f.at(shared), f.at(alias))) return;
  const link = fs.readlinkSync(f.at(alias));
  const { inner } = instructions(alias).blocks.find(b => b.id === 'claude');
  const body = inner.replace(' (imported above)', '');
  const content = f.write('../claude-block.md', body);
  const draft = file => f.script('blocks', ['upsert', '--file', file, '--id', 'claude',
    '--content', content, '--run-id', f.id]);
  const drift = () => success(f.script('blocks', ['drift', '--file', shared]));
  f.begin();
  const unsafe = draft(alias);
  assert.notEqual(unsafe.code, 0);
  assert.match(unsafe.stderr + unsafe.stdout, /link/i);
  const expected = owner + '\n<!-- project-setup:begin id=claude -->\n' + body + '\n<!-- project-setup:end id=claude -->\n';
  assert.doesNotMatch(expected, /@AGENTS\.md|imported above/);
  let saved;
  for (const first of [true, false]) {
    if (!first) rerun(f);
    assert.equal(success(draft(shared)).file, shared);
    assert.equal(f.get(shared), first ? owner : expected);
    assert.equal(fs.readFileSync(runFile(f, 'drafts/' + shared), 'utf8'), expected);
    assert.equal(fs.existsSync(runFile(f, 'drafts/' + alias)), false);
    const plan = success(f.prepare(first ? ['--mode', 'adopt'] : update));
    assert.deepEqual([plan.changed, plan.metadataChanged, plan.unchanged], first ? [1, 0, 0] : [0, 0, 1]);
    assert.deepEqual(plan.ops.map(o => o.target), first ? [shared] : []);
    const review = success(f.diff());
    assert.deepEqual(review.files.map(o => [o.target, o.action]), [[shared, first ? 'modify' : 'unchanged']]);
    if (!first) assert.equal(review.files[0].diff, null);
    assert.equal(success(f.commit(plan.planSha256)).committed, first);
    if (first) {
      assert.deepEqual(journal(f), [shared, index]);
      saved = f.get(index);
    } else {
      assert.equal(fs.existsSync(runFile(f, 'journal.json')), false);
      assert.equal(f.get(index), saved);
    }
    assert.equal(fs.readlinkSync(f.at(alias)), link);
    assert.equal(f.get(shared), expected);
    assert.equal(records(f)[alias], undefined);
    assert.deepEqual(records(f)[shared], { ownership: 'blocks', blocks: { claude: normalizedHash(body) } });
    assert.deepEqual(drift().blocks, [{ id: 'claude', state: 'unchanged', shipped: 'same' }]);
    const result = success(f.script('validate'));
    assert.deepEqual(result.results.filter(r => ['drift', 'claude-import'].includes(r.check)), []);
  }
});

for (const from of ['3.0.0', '3.1.0', '3.2.0', '3.3.0']) {
  test(`should preserve outside bytes and retained records when upgrading ${from} (upgrade P20)`, t => {
    const { f, files, shared, recorded } = installed(t, from);
    const added = files[policy] === prior ? [...additions, 'env/**', 'cert/**'] : additions;
    draftUpdate(f);
    for (const file of roots) assert.equal(fs.readFileSync(runFile(f, 'drafts/' + file), 'utf8'), instructions(file).after);
    const coverage = JSON.parse(asset('data/secret-paths.json')).patterns.map(e => e.glob).filter(g => added.includes(g));
    assert.equal(coverage.length, files[policy] === prior ? 13 : 11);
    draftTools(f);
    success(merge(f));
    if (!shared.env) {
      assert.ok(f.exists(runFile(f, 'drafts/' + settings)), 'missing updated denies');
      const base = staged(f, 'drafts/' + settings);
      f.draft(settings, { ...base, env });
    }
    if (!shared.env) rejected(f.prepare(update), 'APPLY_APPROVAL_REQUIRED', settings);
    const plan = success(shared.env ? f.prepare(update) : f.prepareApproved([settings], update));
    assert.equal(success(f.diff()).planSha256, plan.planSha256);
    success(f.commit(plan.planSha256));
    const m = JSON.parse(f.get(index));
    assert.equal(m.schema, 3);
    assert.equal(m.skillVersion, version);
    for (const file of roots) {
      assert.equal(f.get(file), instructions(file).after);
      assert.deepEqual(m.files[file], instructions(file).updated);
    }
    assert.equal(f.get(reviewer), agent);
    assert.deepEqual(m.files[reviewer], full(agent));
    for (const name of [sync, wrapper, pointer, project, ...Object.keys(runtime), ...(from === '3.3.0' ? [gate] : [])]) {
      if (name in runtime) {
        assert.equal(f.get(name), runtime[name]);
        assert.deepEqual(m.files[name], full(runtime[name]));
      } else {
        assert.equal(f.get(name), files[name]);
        assert.deepEqual(m.files[name], recorded[name]);
      }
    }
    const denied = [...shared.permissions.deny, ...coverage.map(g => 'Read(' + (g.startsWith('**/') ? '' : '/') + g + ')')];
    assert.deepEqual(JSON.parse(f.get(settings)), { ...shared, env, permissions: { allow, deny: denied } });
    assert.deepEqual(m.files[settings].managed['permissions.allow'], allow);
    assert.deepEqual(m.files[settings].managed['permissions.deny'], denied);
    assert.deepEqual(m.files[settings].managed.hooks, [oldHook]);
    const p = JSON.parse(f.get(policy));
    assert.equal(p.schema, 1);
    assert.deepEqual(p.patterns.slice(-added.length).map(e => e.glob), coverage);
    assert.deepEqual(m.files[policy], full(f.get(policy)));
    const before = f.get(index);
    rerun(f);
    draftUpdate(f);
    const second = success(f.prepare(update));
    assert.deepEqual([second.changed, second.metadataChanged, second.unchanged], [0, 0, 3]);
    assert.deepEqual(success(f.diff()).files.map(x => x.diff), [null, null, null]);
    assert.equal(success(f.commit(second.planSha256)).committed, false);
    assert.equal(f.get(index), before);
  });
}

test('should leave the old version intact when a run changes nothing (upgrade)', t => {
  const { f } = installed(t, '3.2.0');
  const before = f.get(index);
  assert.equal(success(f.commit(success(f.prepare(update)).planSha256)).committed, false);
  assert.equal(f.get(index), before);
});

test('should require approval when replacing an edited adopted agent (upgrade)', t => {
  const { f } = installed(t, '3.2.0');
  f.write(reviewer, 'owner edit\n');
  f.draft(reviewer, agent);
  rejected(f.prepare(update), 'APPLY_APPROVAL_REQUIRED', reviewer);
  assert.equal(f.get(reviewer), 'owner edit\n');
  success(f.commit(success(f.prepareApproved([reviewer], update)).planSha256));
  assert.deepEqual(records(f)[reviewer], full(agent));
});

test('should leave the gate record and warn when the owner removes the 3.3.0 placeholder (upgrade)', t => {
  const { f, shared, recorded } = installed(t, '3.3.0');
  f.draft(settings, { ...shared, hooks });
  rejected(f.prepare(update), 'APPLY_APPROVAL_REQUIRED', settings);
  success(f.commit(success(f.prepareApproved([settings], update)).planSha256));
  assert.equal(f.get(gate), '// placeholder\n');
  assert.deepEqual(JSON.parse(f.get(settings)), { ...shared, hooks });
  fs.unlinkSync(f.at(gate));
  assert.deepEqual(records(f)[gate], recorded[gate]);
  const result = f.script('validate');
  assert.ok(result.json.results.some(r => r.level === 'warn' && r.check === 'drift' && r.detail.includes(gate)), result.stderr);
});

const policy320 = 'kp5Dphj7oGK8WVDl+RWV+xl9T8/H4E7gK2zk2rgLPso=';
test('should pin the measured 3.2.0 policy fixture (A6.3)', () => {
  assert.equal(Buffer.from(normalizedHash(prior320), 'hex').toString('base64'), policy320);
});

const previousTools = t => installed(t, '3.2.0').f;

test('should allow two successive template additions when the vault manages the block (A5.2)', t => {
  const f = started(t, { '.env.example': '# Fixture\n' });
  for (const names of [['ORCHID'], ['ORCHID', 'IRIS']]) {
    if (names.length > 1) rerun(f);
    f.write('names.json', names.map(name => ({ name })));
    success(f.script('env-keys', ['merge', '--template', 'auto', '--keys', 'names.json', '--run-id', f.id]));
    const plan = success(f.prepare());
    const [entry] = success(f.diff()).vault;
    assert.deepEqual(entry.added.map(row => row.name), names.slice(-1));
    assert.equal(plan.ops[0].userContentChange, false);
    success(f.commit(plan.planSha256));
  }
});

test('should update four staged members without approval when only runtime and instructions are staged (A6.3)', t => {
  const f = previousTools(t);
  const retained = records(f);
  draftUpdate(f);
  draftTools(f);
  const p = success(f.prepare(update));
  const plan = staged(f, 'plan.json');
  for (const file of roots) assert.equal(plan.ops.find(o => o.target === file).userContentChange, false);
  assert.deepEqual(plan.ops.filter(o => o.target in runtime).map(o => o.target).sort(), Object.keys(runtime).sort());
  assert.deepEqual(plan.ops.filter(o => o.target in runtime && o.action === 'modify').map(o => o.target).sort(), [...oldHelpers].sort());
  assert.ok(!plan.ops.some(o => [settings, policy].includes(o.target)));
  assert.equal(success(f.diff()).planSha256, p.planSha256);
  success(f.commit(p.planSha256));
  const after = records(f);
  for (const [target, body] of Object.entries(runtime)) {
    assert.equal(f.get(target), body);
    assert.deepEqual(after[target], full(body));
  }
  for (const target of [policy, settings, wrapper, sync, project, pointer]) assert.deepEqual(after[target], retained[target]);
  const before = f.get(index);
  rerun(f);
  draftUpdate(f);
  draftTools(f);
  const second = success(f.prepare(update));
  assert.deepEqual([second.changed, second.metadataChanged, second.unchanged], [0, 0, 7]);
  assert.deepEqual(success(f.diff()).files.map(x => x.diff), Array(7).fill(null));
  assert.equal(success(f.commit(second.planSha256)).committed, false);
  assert.equal(f.get(index), before);
});

test('should require only the edited helper when one old runtime member changed locally (M-upgrade edit)', t => {
  const f = previousTools(t);
  const edited = oldHelpers[0];
  f.write(edited, '// owner edit\n');
  draftTools(f);
  rejected(f.prepare(update), 'APPLY_APPROVAL_REQUIRED', edited);
  assert.equal(f.get(edited), '// owner edit\n');
  success(f.commit(success(f.prepareApproved([edited], update)).planSha256));
  assert.deepEqual(records(f)[edited], full(runtime[edited]));
});
for (const custom of [false, true]) test('should upgrade twice and roll back 3.2.0 with ' + (custom ? 'keys' : 'full') + ' ownership (A10)', t => {
  const { f, m } = release320(t);
  const originalPolicy = JSON.parse(prior320);
  const managed = originalPolicy.patterns.map(e => ({ ...e, anchor: e.glob.startsWith('**/') ? 'any' : 'root' }));
  const [removed, deleted] = managed.slice(2, 4);
  const omitted = { anchor: 'any', glob: '**/.pgpass' };
  const exception = 'Read(!demo/.netrc)', held = 'Read(**/.netrc)', gone = 'Read(' + deleted.glob + ')';
  const field = 'permissions.deny';
  if (custom) {
    m.files[policy] = keys({ schema: 1, patterns: managed }, { patterns: [omitted] });
    f.write(index, m);
    originalPolicy.patterns.splice(2, 1);
    f.write(policy, originalPolicy);
    const config = JSON.parse(f.get(settings));
    config.permissions.deny = [...config.permissions.deny.filter(d => d !== gone), exception];
    f.write(settings, config);
  }
  const targets = [index, policy, settings, ...Object.keys(runtime)];
  const snapshot = () => {
    const files = tree(f.root);
    delete files['.ai']['.run'];
    delete files['.ai']['.setup.lock'];
    return files;
  };
  const original = snapshot();
  function upgrade() {
    draftTools(f);
    success(merge(f));
    const security = success(f.diff()).security;
    assert.ok(security, 'both reviews must show the security changes');
    const summary = JSON.stringify(security);
    if (custom) {
      for (const name of [removed.glob, omitted.glob, gone, exception, held]) assert.ok(summary.includes(name), name);
    }
    const controls = renderSecurityControls(staged(f, 'drafts/' + policy));
    assert.ok(JSON.stringify(security).includes(sha(controls.codexSnippet)));
    for (const glob of additions.filter(g => !custom || g !== omitted.glob)) {
      assert.ok(controls.claude.readDeny.includes('Read(' + glob + ')'));
      assert.equal(controls.codexSnippet.split(JSON.stringify(glob) + ' = "deny"').length, 3);
    }
    if (custom) rejected(f.prepare(update), 'APPLY_APPROVAL_REQUIRED', policy);
    const plan = success(custom ? f.prepareApproved([policy], update) : f.prepare(update));
    const ops = staged(f, 'plan.json').ops;
    assert.deepEqual(ops.map(o => o.target).sort(), targets.slice(1).sort());
    assert.deepEqual(ops.filter(o => o.action === 'modify').map(o => o.target).sort(), [policy, settings, ...oldHelpers].sort());
    assert.deepEqual(success(f.diff()).security, security);
    success(f.commit(plan.planSha256));
    const result = JSON.parse(f.get(policy));
    const added = result.patterns.slice(originalPolicy.patterns.length);
    assert.deepEqual(result, { ...originalPolicy, patterns: [...originalPolicy.patterns, ...added] });
    assert.deepEqual(added.map(e => e.glob).sort(), additions.filter(g => !custom || g !== omitted.glob).sort());
    assert.ok(added.every(e => e.anchor === 'any'));
    assert.deepEqual(records(f)[policy], custom
      ? keys({ schema: 1, patterns: [...managed, ...added] }, { patterns: [omitted] }) : full(f.get(policy)));
    assert.equal(JSON.parse(f.get(index)).codexSnippetSha256, sha(controls.codexSnippet));
    const installed = JSON.parse(f.get(settings)).permissions.deny;
    if (custom) {
      assert.ok(installed.includes(exception) && !installed.includes(held) && !installed.includes(gone));
      const rec = records(f)[settings].managed;
      assert.ok(rec[field].includes(gone) && !rec[field].includes(exception));
      assert.ok(rec.heldBack.includes(held));
    } else {
      assert.deepEqual([...installed].sort(), [...controls.claude.permissionsDeny].sort());
      assert.deepEqual(records(f)[settings].managed[field], installed);
    }
    for (const [name, body] of Object.entries(runtime)) {
      assert.equal(f.get(name), body);
      assert.deepEqual(records(f)[name], full(body));
    }
    assert.deepEqual(JSON.parse(f.get(settings)).hooks, hooks);
    assert.deepEqual(records(f)[settings].managed.hooks, [oldHook]);
    for (const name of retired) {
      assert.equal(f.get(name), oldTools[name]);
      assert.ok(!(name in records(f)));
    }
    validateRetired(f);
  }
  upgrade();
  const after = snapshot();
  const firstJournal = f.get(runFile(f, 'journal.json'));
  success(f.script('lock', ['release', '--run-id', f.id]));
  const next = f.forRun('run-0002');
  next.begin();
  draftTools(next);
  success(merge(next));
  success(next.diff());
  const second = success(next.prepare(update));
  assert.deepEqual([second.changed, second.metadataChanged], [0, 0]);
  assert.equal(success(next.diff()).planSha256, second.planSha256);
  assert.equal(success(next.commit(second.planSha256)).committed, false);
  assert.equal(fs.existsSync(runFile(next, 'journal.json')), false);
  assert.deepEqual(snapshot(), after);
  assert.equal(f.get(runFile(f, 'journal.json')), firstJournal);
  success(f.script('lock', ['release', '--run-id', next.id]));
  success(f.script('lock', ['acquire', '--run-id', f.id]));
  success(f.apply('rollback'));
  assert.deepEqual(snapshot(), original);
});

test('should leave policy and settings untouched when staging only the four runtime files (A6.3)', t => {
  const f = previousTools(t);
  const snapshot = () => [policy, settings].map(name => [f.get(name), records(f)[name]]);
  const before = snapshot();
  draftTools(f);
  const plan = success(f.prepare(update));
  assert.deepEqual([plan.changed, plan.unchanged], [3, 1]);
  assert.deepEqual(success(f.diff()).files.map(o => o.target).sort(), Object.keys(runtime).sort());
  success(f.commit(plan.planSha256));
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(journal(f).slice(0, -1).sort(), [...oldHelpers].sort());
  assert.equal(journal(f).at(-1), index);
});

for (const present of [true, false]) {
  test('should keep 3.2.0 allows and omissions through update when broad allow present is ' + present + ' (A7.A1)', t => {
    const { f, shared, recorded } = installed(t, '3.2.0');
    const field = 'permissions.allow', broad = 'Bash(*)', omitted = ['Read(retired)'];
    const owned = [...allow, broad];
    const meta = recorded[settings];
    meta.managed[field] = owned;
    meta.omissions = { [field]: omitted };
    f.write(index, manifest(recorded, { skillVersion: '3.2.0' }));
    const actual = present ? owned : allow;
    f.write(settings, { ...shared, env, permissions: { ...shared.permissions, allow: actual } });
    f.write('CLAUDE.md', '@AGENTS.md\n' + f.get('CLAUDE.md'));
    const active = success(f.script('detect')).claude.allows;
    assert.equal(active.managed.find(r => r.rule === broad).present, present);
    assert.deepEqual(active.omitted, omitted);
    assert.equal(active.results.some(r => r.check === 'allow-broad' && r.level === 'fail'), present);
    draftTools(f);
    success(merge(f));
    assert.deepEqual(JSON.parse(f.get(settings)).permissions.allow, actual);
    const plan = success(f.prepare(update));
    assert.equal(success(f.commit(plan.planSha256)).committed, true);
    const installedSettings = JSON.parse(f.get(settings));
    assert.deepEqual(installedSettings.permissions.allow, actual);
    assert.deepEqual(installedSettings.env, env);
    assert.deepEqual(records(f)[settings].managed[field], owned);
    assert.deepEqual(records(f)[settings].omissions[field], omitted);
    const r = f.script('validate');
    const j = present ? refused(r, 1) : success(r);
    assert.deepEqual(j.results.filter(r => r.level === 'fail').map(r => r.check), present ? ['allow-broad'] : []);
  });
}

const agents = [reviewer, sync];
const wrappers = [wrapper, '.claude/agents/docs-sync.md', '.codex/agents/reviewer.toml', '.codex/agents/docs_sync.toml'];
function release320(t, edited = false) {
  const f = previousTools(t);
  const m = JSON.parse(f.get(index));
  const drafts = new Map();
  const install = (target, text, record = full(text)) => { f.write(target, text); m.files[target] = record; };
  const name = edited ? 'Fixture. Keep this owner instruction' : 'Fixture';
  for (const target of agents) {
    const suffix = target.slice(4);
    install(target, asset('tests/fixtures/3.2.0/' + suffix).replace('{{PROJECT_NAME}}', name));
    drafts.set(target, asset('assets/' + suffix));
  }
  for (const target of wrappers) {
    const suffix = 'wrappers/' + target.slice(1).replace('/agents/', '-');
    install(target, asset('tests/fixtures/3.2.0/' + suffix));
    drafts.set(target, asset('assets/' + suffix));
  }
  // The frozen prompts refer to these project documents.
  for (const name of ['api-conventions', 'database', 'observability']) f.write('docs/' + name + '.md', '# Fixture\n');
  for (const name of ['critical-modules', 'error-contract', 'project-tree', 'configuration', 'glossary', 'code-patterns'])
    f.write('.ai/context/' + name + '.md', '# Fixture\n');
  f.write('CLAUDE.md', '@AGENTS.md\n' + f.get('CLAUDE.md'));
  f.write(index, m);
  return { f, install, name, m, drafts };
}

function completeUpdate(t, edited = false) {
  const { f, install, name, m, drafts } = release320(t, edited);
  const files = [...Object.keys(runtime), ...roots, policy, settings, ...agents, ...wrappers, '.gitignore', 'TODO.md', project, pointer];
  for (const [target, body] of drafts) f.draft(target, body);
  const ignore = asset('assets/templates/gitignore-block.txt').trimEnd();
  const old = 'CLAUDE.local.md';
  install('.gitignore', upsertBlock('', 'ignore', old, 'hash'), { ownership: 'blocks', blocks: { ignore: normalizedHash(old) } });
  f.draft('.gitignore', upsertBlock(f.get('.gitignore'), 'ignore', ignore, 'hash'));
  install('TODO.md', '# TODO\n', { ownership: 'merged' });
  f.draft('TODO.md', '# TODO\n\nCheck the updated instructions.\n');
  for (const target of [project, pointer]) f.draft(target, f.get(target));
  f.write(index, m);
  const edits = [oldHelpers[0], reviewer, wrapper, roots[0]];
  if (edited) for (const target of edits) {
    const text = f.get(target), line = 'Owner change in ' + target;
    f.write(target, target === roots[0] ? text.replace('previous overview', line) : text + line + '\n');
  }
  draftUpdate(f);
  draftTools(f);
  success(merge(f));
  const plan = runFile(f, 'plan.json');
  const preview = f.diff();
  success(preview);
  assert.equal(fs.existsSync(plan), false);
  const args = [...update, '--agents', 'claude,codex'];
  const hash = success(edited ? f.prepareApproved(edits, args) : f.prepare(args)).planSha256;
  const bytes = read(plan);
  assert.equal(sha(bytes), hash);
  const bound = f.diff();
  assert.equal(success(bound).planSha256, hash);
  assert.equal(read(plan), bytes);
  for (const r of [preview, bound]) {
    assert.deepEqual(r.json.files.map(o => o.target).sort(), [...files].sort());
    if (!edited) {
      const bytes = Buffer.byteLength(r.stdout);
      t.diagnostic((r.json.prepared ? 'bound' : 'preview') + ' review bytes ' + bytes);
      assert.ok(bytes <= 50000, 'review bytes ' + bytes);
    }
    for (const target of edits) if (edited)
      assert.ok(r.json.files.find(o => o.target === target).diff?.includes('Owner change in ' + target), target);
    for (const target of [settings, policy, ...roots, ...wrappers, '.gitignore', 'TODO.md'])
      assert.match(r.json.files.find(o => o.target === target).diff, /^--- /);
    for (const target of [...oldHelpers, ...agents].filter(t => !(edited && edits.includes(t)))) {
      const { diff, note } = r.json.files.find(o => o.target === target);
      assert.equal(diff, null, target);
      const source = units.find(u => u.target === target)?.source ?? target.replace('.ai/', 'assets/');
      for (const field of [source, '3.2.0', sha(read(runFile(f, 'drafts/' + target)))]) assert.ok(note?.includes(field), target);
      if (agents.includes(target)) assert.ok(note.includes(f.get(target).split('\n').find(l => l.includes(name))));
    }
  }
  assert.deepEqual(bound.json.files, preview.json.files);
  success(f.commit(hash));
  for (const target of agents) {
    assert.equal(f.get(target), asset(target.replace('.ai/', 'assets/')));
    assert.deepEqual(records(f)[target], full(f.get(target)));
  }
}
test('should fit both complete 3.2.0 reviews in 50000 UTF-8 bytes (A7.B1)', t => completeUpdate(t));
test('should show local edits and the old project line in both reviews (A7.B1)', t => completeUpdate(t, true));

function validateRetired(f) {
  for (const present of [true, false]) {
    if (!present) for (const file of retired) fs.unlinkSync(f.at(file));
    const result = success(f.script('validate'));
    for (const file of retired) assert.ok(!JSON.stringify(result.results).includes(file), file);
  }
  for (const file of retired) f.write(file, oldTools[file]);
}

test('should report installed legacy files and ignore only their manifest records (A9.C2)', t => {
  const f = previousTools(t);
  const raw = JSON.parse(f.get(index));
  const expected = structuredClone(raw);
  for (const file of retired) delete expected.files[file];
  assert.deepEqual(readManifest(raw).manifest, expected);
  for (const file of retired) assert.ok(file in raw.files);
});

test('should validate the old manifest with or without retired files (A9.C2)', t => {
  validateRetired(release320(t).f);
});

test('should identify only present legacy files without opening them (A9.C2)', t => {
  const f = previousTools(t);
  for (const missing of [null, ...retired]) {
    if (missing) fs.unlinkSync(f.at(missing));
    f.git('add', '-A', '--', '.ai/tools');
    f.git('commit', '-qm', 'fixture');
    const result = JSON.stringify(success(f.script('detect', [], { preload: forbidReads(f, retired) })));
    for (const file of retired) assert.equal(result.includes(file.split('/').at(-1)), f.exists(file), file);
  }
});

for (const active of [false, true]) {
  test('should refuse writes to retired files with active hook ' + active + ' (A9.C2)', t => {
    const f = active ? previousTools(t) : started(t);
    for (const file of retired) for (const name of [file, file.replace(/[^/]+$/, s => s.toUpperCase())]) {
      const draft = f.draft(name, 'fixture');
      const opts = { preload: forbidReads(f, [draft, file]) };
      const code = name === file ? 'APPLY_WRITE_DENIED' : 'APPLY_PATH';
      refused(f.diff(opts), 3, code);
      rejected(f.prepareApproved([name], [], opts), code, name);
      fs.unlinkSync(draft);
    }
  });
}

test('should require approval for every hook edit and for dropping a recorded hook (A9.C1)', t => {
  const before = group('Bash', 'node local.mjs');
  const withHooks = (...entries) => ({ hooks: { PreToolUse: entries } });
  const f = started(t, { ...oldTools, [settings]: withHooks(before), [index]: manifest({ [settings]: keys({ hooks: [oldHook] }) }) });
  const custom = structuredClone(installedEntry);
  custom.hooks[0].timeout = 9;
  for (const entries of [[before, installedEntry], [installedEntry, before], [before, custom],
    [before, { ...installedEntry, matcher: 'Bash' }], [before, installedEntry, installedEntry]]) {
    f.draft(settings, withHooks(...entries));
    rejected(f.prepare([], { preload: forbidReads(f, retired) }), 'APPLY_APPROVAL_REQUIRED', settings);
  }
  f.draft(settings, withHooks(before, installedEntry));
  for (const declared of [retired.slice(0, 1), retired.slice(0, 2)]) {
    request(f, 'transaction-inputs.json', declared);
    rejected(f.prepare([], { preload: forbidReads(f, retired) }), 'APPLY_WRITE_DENIED', ...declared.sort());
  }
  request(f, 'transaction-inputs.json', []);
  f.draft(settings, withHooks(before));
  request(f, 'managed-keys.json', { [settings]: { hooks: [] } });
  rejected(f.prepare(), 'APPLY_APPROVAL_REQUIRED', settings);
  success(f.commit(success(f.prepareApproved([settings])).planSha256));
  assert.deepEqual(records(f)[settings].managed.hooks, []);
});

test('should say whether each installed block holds the text of this version (4.2/shipped)', t => {
  const ids = ['agents', 'critical-rules'];
  const template = Object.fromEntries(instructions('AGENTS.md').blocks.map(b => [b.id, b.inner]));
  const wrap = (id, inner) => `<!-- project-setup:begin id=${id} -->\n${inner}\n<!-- project-setup:end id=${id} -->\n`;
  const filled = template['critical-rules'].replace('{{GIT_RULE}}', 'One rule.').replace('{{DB_CHANGE_POLICY}}', 'manual DDL');
  const states = (agents, critical, extra = '') => {
    const text = wrap('agents', agents) + wrap('critical-rules', critical) + extra;
    const f = fixture(t, { 'AGENTS.md': text, '.ai/manifest.json': manifest({ 'AGENTS.md': { ownership: 'blocks',
      blocks: Object.fromEntries([...ids, 'mine'].map(id => [id, normalizedHash(id)])) } }) });
    return Object.fromEntries(success(f.script('blocks', ['drift', '--file', 'AGENTS.md'])).blocks.map(b => [b.id, b.shipped]));
  };
  assert.deepEqual(states(template.agents, filled, wrap('mine', 'x')), { agents: 'same', 'critical-rules': 'filled', mine: null });
  assert.deepEqual(states(template.agents.replace(/\n/g, '\r\n'), filled), { agents: 'same', 'critical-rules': 'filled', mine: null });
  for (const [from, to] of [['Database changes', 'Schema changes'], ['## Critical rules', '## Rules'], [/is not covered\.$/, 'is not covered. More.']])
    assert.equal(states(template.agents + '\nold line', filled.replace(from, to))['critical-rules'], 'differs');
  assert.equal(states(template.agents + '\nold line', filled).agents, 'differs');
});

test('should compare a full file with the shipped one when drift is checked (4.2/shipped-full)', t => {
  const reviewer = '.ai/agents/reviewer.md', tool = '.ai/tools/git-safe.mjs', other = 'docs/own.md';
  const nested = 'src/pay/CLAUDE.md';
  const texts = { [nested]: asset('assets/templates/nested-CLAUDE.md'), [reviewer]: 'old\n', [tool]: asset('assets/tools/git-safe.mjs'), [other]: 'own\n' };
  const f = fixture(t, { ...texts, '.ai/manifest.json': manifest(Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, full(v)]))) });
  for (const [file, shipped] of [[nested, 'same'], [reviewer, 'differs'], [tool, 'same'], [other, null]])
    assert.deepEqual(success(f.script('blocks', ['drift', '--file', file])), { ok: true, file, ownership: 'full', userModified: false, shipped });
});

test('should know every block that setup ships, nested and linked files included (4.2/shipped-places)', t => {
  const inner = (file, id) => parseBlocks(asset('assets/templates/' + file)).blocks.find(b => b.id === id)?.inner;
  const cases = [['CLAUDE.md', 'claude', inner('CLAUDE.md', 'claude'), 'same'], ['AGENTS.md', 'claude', inner('CLAUDE.md', 'claude').replace(' (imported above)', ''), 'same'],
    ['.gitignore', 'gitignore', asset('assets/templates/gitignore-block.txt').trimEnd(), 'same'],
    ...['AGENTS.md', 'CLAUDE.md'].flatMap(file => parseBlocks(asset('assets/templates/nested-' + file)).blocks
      .map(b => ['src/pay/' + file, b.id, b.inner, 'same'])), ['src/pay/AGENTS.md', 'agents', 'x', null]];
  assert.ok(cases.length >= 5);
  for (const [file, id, text, shipped] of cases) {
    const f = fixture(t, { [file]: upsertBlock('', id, text, file === '.gitignore' ? 'hash' : 'md'),
      '.ai/manifest.json': manifest({ [file]: { ownership: 'blocks', blocks: { [id]: normalizedHash(text), gone: normalizedHash('x') } } }) });
    assert.deepEqual(success(f.script('blocks', ['drift', '--file', file])).blocks,
      [{ id, state: 'unchanged', shipped }, { id: 'gone', state: 'removed-by-user', shipped: null }]);
  }
});
