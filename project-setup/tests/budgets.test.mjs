import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { asset, fixture, skill, retired } from './helpers/fixture.mjs';

// Plain runs load these files together. Optional files have individual LF byte limits.
const plain = [
  'SKILL.md',
  'references/modes.md',
  'references/docs-generation.md',
  'references/claude-code.md',
  'references/codex.md',
  'references/security.md',
  'references/report.md',
  'references/state-and-apply.md',
];
const ceilings = {
  'references/backend-standards.md': 9600,
  'references/update-agents.md': 4100,
  'assets/templates/AGENTS.md': 4400,
  'assets/templates/CLAUDE.md': 1800,
  'assets/agents/reviewer.md': 17200,
  'assets/agents/docs-sync.md': 11500,
  'evals/evals.json': 20600,
};
const lf = file => asset(file).replace(/\r\n?/g, '\n');
const bytes = file => Buffer.byteLength(lf(file));
const sum = values => values.reduce((a, b) => a + b, 0);

for (const [file, limit] of Object.entries(ceilings)) {
  test(`should fit ${limit} bytes when ${file} is normalized to LF (3g/size/${file})`, () => {
    const actual = bytes(file);
    assert.ok(actual <= limit, `${file}: ${actual} > ${limit} bytes`);
  });
}

test('should fit 68000 bytes when loading the plain run (3g/plain)', () => {
  const limit = 68000;
  const actual = sum(plain.map(bytes));
  assert.ok(actual <= limit, `plain run: ${actual} bytes, ceiling ${limit}`);
});

function filesUnder(dir) {
  return fs.readdirSync(path.join(skill, dir), { withFileTypes: true }).flatMap(entry => {
    const file = dir + '/' + entry.name;
    return entry.isDirectory() ? filesUnder(file) : entry.isFile() ? [file] : [];
  });
}

test('should fit 1000000 bytes when measuring the entire tests tree (3g/tests-bytes)', () => {
  const actual = sum(filesUnder('tests').map(bytes));
  assert.ok(actual <= 1000000, `tests: ${actual} bytes`);
});

test('should fit 15000 lines when counting the specs and helpers, unterminated lines too (3g/tests-lines)', () => {
  const counted = filesUnder('tests').filter(file => /^tests\/(?:[^/]+\.test\.mjs|helpers\/.+)$/.test(file));
  const actual = sum(counted.map(file => {
    const text = lf(file);
    return text.split('\n').length - Number(text.endsWith('\n') || !text);
  }));
  assert.ok(actual <= 15000, `specs and helpers: ${actual} lines`);
});

const testFiles = () => fs.readdirSync(path.join(skill, 'tests'), { withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith('.test.mjs'))
  .map(entry => 'tests/' + entry.name);

test('should contain no literal digest when scanning every test source (3g/hex)', () => {
  assert.deepEqual(testFiles().filter(file => /[a-f0-9]{64}/i.test(asset(file))), []);
});

test('should list every test explicitly when running test:ps (3g/runner)', () => {
  const args = JSON.parse(asset('../package.json')).scripts['test:ps'].trim().split(/\s+/);
  assert.deepEqual(args.slice(2).sort(), testFiles().map(file => 'project-setup/' + file).sort());
});

const sources = ['SKILL.md', 'README.md', ...['references', 'assets', 'scripts', 'install', 'evals'].flatMap(filesUnder)];
const forbiddenNames = /migrate-v1|migration-v1|migration-v2|check-agent-baselines|v2\.0\.0|doctor\.mjs|docs-sync-gate|doc-claims|stage-optional|release\.mjs|references\/claude\.md|git-safe-usage/g;

test('should find no forbidden names when scanning skill sources and README (5/forbidden-names)', () => {
  assert.deepEqual(sources.flatMap(file => {
    const names = new Set(asset(file).match(forbiddenNames));
    return [...names].map(name => `${file}: ${name}`);
  }), []);
});

test('should exclude retired tools and commands from active sources (A9.B1 C1)', () => {
  const files = [...sources, 'data/runtime-units.json', ...filesUnder('tests').filter(file =>
    !file.startsWith('tests/fixtures/') && file !== 'tests/budgets.test.mjs')];
  const names = retired.map(p => path.basename(p, '.mjs'));
  const removed = /canonicalHookAppend|hookGuardReviewed|mergeManagedHooks|hooksOnly|RAW_GIT_HOOK|hookSelfTest|claudeHookLoading|raw[- ]git (?:hook|guard)|canary\.mjs|secret-scan\.mjs/i;
  const violations = [];
  for (const file of files) {
    let body = lf(file);
    if (file === 'tests/install.test.mjs') body = body.replace(/^    \.\.\.\['(?:git-safe-core|apply)',.*$/gm, '');
    if (removed.test(file + '\n' + body) || (file.startsWith('evals/') && /\bcanar(?:y|ies)\b/i.test(body))) violations.push(file);
    if (!['scripts/merge-claude-settings.mjs', 'tests/settings.test.mjs'].includes(file) && body.includes('--hooks-only'))
      violations.push(file);
    if (file === 'scripts/detect.mjs') continue;
    if (['scripts/lib.mjs', 'scripts/ownership.mjs', 'tests/helpers/fixture.mjs'].includes(file))
      body = body.replace(/(['"])(?:\.ai\/tools\/)?([\w-]+)(?:\.mjs)?\1/g, (s, _, n) => names.includes(n) ? '' : s);
    if (names.some(n => (file + '\n' + body).includes(n))) violations.push(file);
  }
  assert.deepEqual([...new Set(violations)], []);
});

// A target project's docs/scripts/... is not a skill path.
const reference = /(?<![\w./\\-])(?:<SKILL_DIR>\/)?((?:references|assets|scripts|data|install|tests|evals)\/[\w./@+-]+\.[a-z0-9]+)(?![\w/@+*<{-]|\.[\w./-])/gi;

function exactFile(root, target) {
  let dir = root;
  const parts = target.split('/');
  for (const [i, name] of parts.entries()) {
    const entry = fs.readdirSync(dir, { withFileTypes: true }).find(e => e.name === name);
    if (i === parts.length - 1) return entry?.isFile() === true;
    if (!entry?.isDirectory()) return false;
    dir = path.join(dir, name);
  }
}

function brokenReferences(root, text) {
  return Array.from(text.matchAll(reference), match => match[1]).filter(file => !exactFile(root, file));
}

test('should resolve each skill path with exact casing when scanning skill sources and README (3g/references)', () => {
  assert.deepEqual(sources.flatMap(file => brokenReferences(skill, asset(file)).map(ref => `${file}: ${ref}`)), []);
});

for (const [id, condition, text, expected] of [
  ['missing', 'a prefixed file is absent', '`<SKILL_DIR>/references/gone.md`', ['references/gone.md']],
  ['case', 'only filename case differs', '[guide](references/Guide.md)', ['references/Guide.md']],
  ['directory', 'only directory case differs', 'References/guide.md', ['References/guide.md']],
  ['exact', 'both forms match exactly', 'references/guide.md <SKILL_DIR>/references/guide.md', []],
  ['placeholder', 'a path has a placeholder', 'scripts/<name>.mjs assets/{role}.md tests/*.test.mjs', []],
  ['project', 'a path belongs to the target', 'docs/scripts/missing.js .ai/assets/guide.md CLAUDE.md', []],
]) {
  test(`should report ${expected.length} broken references when ${condition} (3g/ref/${id})`, t => {
    const f = fixture(t, { 'references/guide.md': '' }, { git: false });
    assert.deepEqual(brokenReferences(f.root, text), expected);
  });
}

const state = lf('references/state-and-apply.md');
test('should fill the Git rule of AGENTS.md from two fixed sentences (4.1/git-rule)', () => {
  assert.ok(lf('assets/templates/AGENTS.md').includes('\n- {{GIT_RULE}}\n'));
  const rules = lf('references/docs-generation.md').split('\n\n').filter(p => p.startsWith('  > '));
  assert.deepEqual(rules.map(p => p.replace(/^ *> /gm, '').replaceAll('\n', ' ')), [
    'Normal Git is fine for diffs and history; never name a protected path in a Git command.',
    'Read diffs and history only via `node .ai/tools/git-safe.mjs` (uncommitted changes: `review-diff --base HEAD`): '
      + 'the Git history holds files protected by name, or its check was incomplete.',
  ]);
});

test('should document the policy update command (A10)', () => {
  assert.ok(state.includes('node <SKILL_DIR>/scripts/merge-claude-settings.mjs --run-id <id>'));
});

test('should preserve the review headers and verdict consumed by agents (A6.2)', () => {
  const reviewer = lf('assets/agents/reviewer.md');
  const omitted = '# omitted-protected=<N>';
  assert.ok(reviewer.includes('# review-diff mode=<mode> base=<B> head=<H> merge-base=<M>'));
  for (const name of ['reviewer', 'docs-sync']) {
    const agent = lf('assets/agents/' + name + '.md');
    assert.ok(agent.includes(omitted));
    assert.ok(!agent.includes('{{PROJECT_NAME}}'));
  }
  assert.ok(reviewer.includes('approve, except <N> protected path(s) not reviewed'));
});

test('should retain the Codex launcher commands and flags (A7.A5)', () => {
  for (const rule of ['--disable apps', '--disable plugins', 'mcp_servers.', 'codex mcp list --json'])
    assert.ok(lf('references/codex.md').includes(rule), rule);
});
