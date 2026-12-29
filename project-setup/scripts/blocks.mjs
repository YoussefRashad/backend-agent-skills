#!/usr/bin/env node
// Managed blocks: the only regions of a mixed-ownership text file the skill may rewrite.
// Everything outside the markers belongs to the user.
//
//   Markdown:   <!-- project-setup:begin id=security -->  ...  <!-- project-setup:end id=security -->
//   #-comment:  # project-setup:begin id=gitignore        ...  # project-setup:end id=gitignore
//
// JSON files have no comments; they use key-level merges instead (merge-claude-settings.mjs).
//
// CLI:
//   node blocks.mjs check  --file <repo-rel>
//   node blocks.mjs hashes --file <repo-rel>
//   node blocks.mjs drift  --file <repo-rel>              (compare against .ai/manifest.json)
//   node blocks.mjs upsert --file <repo-rel> --id <id> --content <path> --run-id <id> [--style md|hash]
//        writes the merged result to .ai/.run/<run-id>/drafts/<repo-rel>; never touches the target.
import fs from 'node:fs';
import path from 'node:path';
import {
  parseArgs, repoRoot, safeResolve, normalizeText, normalizedHash, detectEol, toPosix, loadEffectivePolicy,
  loadSecretSpec, isSecretPath, readJsonFile, ok, fail, validateRunId, secureDir, writeInRepo, readInRepo, assertNotSecretInput,
  controlFile, isEntryPoint, SHIPPED, SKILL_DIR,
} from './lib.mjs';

const MARKER = /^\s*(?:<!--\s*|#\s*)project-setup:(begin|end)\s+id=([A-Za-z0-9._-]+)\s*(?:-->)?\s*$/;

export function styleFor(relPath) {
  return /\.(md|markdown)$/i.test(relPath) ? 'md' : 'hash';
}

export function markers(id, style) {
  return style === 'md'
    ? [`<!-- project-setup:begin id=${id} -->`, `<!-- project-setup:end id=${id} -->`]
    : [`# project-setup:begin id=${id}`, `# project-setup:end id=${id}`];
}

/** The characters that opened the code fence which is open after `line`, or null. `fence` is the same before it. */
function fenceAfter(fence, line) {
  if (!fence) return line.match(/^\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)*(`{3,}(?=[^`]*$)|~{3,})/)?.[1] ?? null; // also after list markers
  const close = line.trim();
  return close.length >= fence.length && close === fence[0].repeat(close.length) ? null : fence;
}

/** Markdown without fenced code, block-level HTML comments and inline code: only there does an @path import count. */
export function activeText(text) {
  const out = [];
  let fence = null;
  let comment = false;
  for (let line of normalizeText(text).split('\n')) {
    if (!comment) {
      const inside = fence;
      fence = fenceAfter(fence, line);
      if (inside || fence) continue;
    }
    while (comment || /^ {0,3}<!--/.test(line)) {
      const end = line.indexOf('-->');
      comment = end === -1;
      line = comment ? '' : line.slice(end + 3);
      if (comment) break;
    }
    out.push(line.replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g, '')); // a run of backticks closes only with an equal run
  }
  return out.join('\n');
}

export function parseBlocks(text) {
  const lines = normalizeText(text).split('\n');
  const blocks = [];
  const errors = [];
  const seen = new Set();
  let open = null;
  let fence = null;
  lines.forEach((line, i) => {
    // Markers inside fenced code are documentation, not structure.
    const inside = fence;
    fence = fenceAfter(fence, line);
    if (inside || fence) return;
    const m = line.match(MARKER);
    if (!m) return;
    const [, kind, id] = m;
    if (kind === 'begin') {
      if (open) errors.push(`line ${i + 1}: begin id=${id} while id=${open.id} is still open (nesting is not allowed)`);
      else if (seen.has(id)) errors.push(`line ${i + 1}: duplicate block id=${id}`);
      else open = { id, startLine: i };
    } else {
      if (!open) errors.push(`line ${i + 1}: end id=${id} without matching begin`);
      else if (open.id !== id) errors.push(`line ${i + 1}: end id=${id} does not match open id=${open.id}`);
      else {
        blocks.push({ id, startLine: open.startLine, endLine: i, inner: lines.slice(open.startLine + 1, i).join('\n') });
        seen.add(id);
        open = null;
      }
    }
  });
  if (open) errors.push(`block id=${open.id} opened at line ${open.startLine + 1} is never closed`);
  return { blocks, errors, lines };
}

/**
 * Everything the user owns in a block-managed file: lines outside managed blocks, with each block
 * collapsed to a placeholder carrying its id (so removing or reordering blocks also counts as a change).
 */
export function outsideContent(text) {
  const { blocks, errors, lines } = parseBlocks(text ?? '');
  if (errors.length) return { errors, outside: null, ids: [] };
  const out = [];
  let i = 0;
  for (const b of blocks) {
    out.push(...lines.slice(i, b.startLine), `<<project-setup block ${b.id}>>`);
    i = b.endLine + 1;
  }
  out.push(...lines.slice(i));
  return { errors: [], outside: out.join('\n'), ids: blocks.map((b) => b.id) };
}

export function blockHashes(text) {
  const { blocks, errors } = parseBlocks(text);
  const hashes = {};
  for (const b of blocks) hashes[b.id] = normalizedHash(b.inner);
  return { hashes, errors };
}

/** Replace (or append) one managed block. Returns text using the original EOL style. */
export function upsertBlock(text, id, inner, style) {
  const original = text ?? '';
  const eol = original ? detectEol(original) : '\n';
  const { blocks, errors, lines } = parseBlocks(original);
  if (errors.length) throw new Error(`refusing to edit a file with broken markers:\n${errors.join('\n')}`);
  const [begin, end] = markers(id, style);
  const body = normalizeText(inner).replace(/\n$/, '').split('\n');
  const existing = blocks.find((b) => b.id === id);
  let out;
  if (existing) {
    out = [...lines.slice(0, existing.startLine + 1), ...body, ...lines.slice(existing.endLine)];
  } else {
    const base = original ? lines.slice() : [];
    while (base.length && base[base.length - 1] === '') base.pop();
    out = [...base, ...(base.length ? [''] : []), begin, ...body, end];
  }
  let result = out.join('\n');
  if (!result.endsWith('\n')) result += '\n';
  if (!parseBlocks(result).blocks.some((b) => b.id === id)) throw new Error(`block id=${id} would be hidden by an unclosed code fence; close the fence first`);
  return eol === '\r\n' ? result.replace(/\n/g, '\r\n') : result;
}


/**
 * Whether `inner` holds the text of `template`: every fixed part between {{PLACEHOLDERS}}, in order, from the first
 * character to the last. A row that setup removed for this project counts as a difference.
 */
export function holdsTemplate(inner, template) {
  const text = normalizeText(inner);
  const parts = normalizeText(template).split(/\{\{[A-Z_]+\}\}/);
  const last = parts.pop();
  if (parts.length === 0) return text === last;
  if (!text.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (const part of parts.slice(1)) {
    const found = text.indexOf(part, at);
    if (found === -1) return false;
    at = found + part.length;
  }
  return text.length - last.length >= at && text.endsWith(last);
}

/**
 * The installed text against what this version ships for it. 'same': equal. 'filled': every fixed part of the template is
 * there, but old text beside a filled-in value would not show. 'differs'. null: this version ships nothing for it.
 */
function shippedState(rel, id, text) {
  const asset = (...p) => fs.readFileSync(path.join(SKILL_DIR, ...p), 'utf8');
  let template;
  if (id === null) {
    const source = SHIPPED.get(rel) ?? JSON.parse(asset('data', 'runtime-units.json')).units.find((u) => u.target === rel)?.source
      ?? (/\/CLAUDE\.md$/.test(rel) ? 'assets/templates/nested-CLAUDE.md' : undefined);
    template = source && asset(...source.split('/'));
  } else if (rel === '.gitignore' && id === 'gitignore') template = asset('assets', 'templates', 'gitignore-block.txt');
  else if (/(?:^|\/)(?:AGENTS|CLAUDE)\.md$/.test(rel)) {
    // The `claude` block is in AGENTS.md when CLAUDE.md is a link to it. Setup drops "(imported above)" there.
    const names = rel.includes('/') ? [`nested-${path.posix.basename(rel)}`] : [rel, 'CLAUDE.md'];
    template = names.flatMap((name) => parseBlocks(asset('assets', 'templates', name)).blocks).find((b) => b.id === id)?.inner;
    if (rel === 'AGENTS.md' && id === 'claude') template = template.replace(' (imported above)', '');
  }
  if (template === undefined) return null;
  return !holdsTemplate(text, template) ? 'differs' : normalizeText(text) === normalizeText(template) ? 'same' : 'filled';
}

// ---------------------------------------------------------------- CLI ----
if (isEntryPoint(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  const root = repoRoot();
  if (!root) fail('not inside a git repository');
  if (!args.file || args.file === true) fail('--file is required');
  const spec = loadSecretSpec();
  // The refusal set: the shipped defaults plus the effective project policy (as apply's refusal
  // set). A malformed installed policy fails closed with the policy reader's error.
  let project;
  try { project = loadEffectivePolicy(root).policy; } catch (e) { if (!e.code) throw e; fail(e.message, e.code === 'POLICY_IO' ? 2 : 3); }
  const isSecret = (p) => isSecretPath(p, spec) || isSecretPath(p, project);
  const { abs, rel } = safeResolve(root, String(args.file));
  if (isSecret(rel)) fail(`refusing to read a secret-pattern path: ${rel}`);
  // An existing regular file is also checked under its native real path, BEFORE its content is
  // opened, so a permitted spelling that resolves to a protected name (a hard link, an 8.3 or case alias) is refused.
  // A missing permitted target stays usable by upsert; link and junction refusal stays safeResolve's.
  let st = null;
  try { st = fs.lstatSync(abs); } catch { st = null; }
  if (st && st.isFile()) {
    let realRel = '';
    try { realRel = toPosix(path.relative(fs.realpathSync.native(root), fs.realpathSync.native(abs))); } catch { realRel = ''; }
    if (realRel === '' || realRel.startsWith('../') || realRel === '..' || path.isAbsolute(realRel) || isSecret(realRel)) {
      process.stdout.write(JSON.stringify({ ok: false, code: 'POLICY_INPUT_ALIAS', error: 'refusing to read a secret-pattern path through an alias' }, null, 2) + '\n');
      process.exit(2);
    }
  }
  const current = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;

  if (cmd === 'check') {
    const { blocks, errors } = parseBlocks(current ?? '');
    ok({ file: rel, exists: current !== null, blocks: blocks.map((b) => b.id), errors });
  } else if (cmd === 'hashes') {
    ok({ file: rel, ...blockHashes(current ?? '') });
  } else if (cmd === 'drift') {
    let mpath;
    try { mpath = controlFile(root, 'manifest.json'); } catch (e) { fail(`cannot read .ai/manifest.json: ${e.message}`, 2); }
    if (mpath === null) fail('no .ai/manifest.json; drift needs a project that project-setup manages');
    const entry = readJsonFile(mpath).files?.[rel];
    if (!entry) { ok({ file: rel, managed: false }); }
    else if (current === null) { ok({ file: rel, managed: true, deleted: true }); }
    else if (entry.ownership === 'full') {
      const now = normalizedHash(current);
      ok({ file: rel, ownership: 'full', userModified: now !== entry.sha256, shipped: shippedState(rel, null, current) });
    } else if (entry.ownership === 'blocks') {
      const { hashes, errors } = blockHashes(current);
      const inner = new Map(parseBlocks(current).blocks.map((b) => [b.id, b.inner]));
      const report = Object.entries(entry.blocks || {}).map(([id, sha]) => ({
        id, state: hashes[id] === undefined ? 'removed-by-user' : hashes[id] === sha ? 'unchanged' : 'edited-by-user',
        shipped: inner.has(id) ? shippedState(rel, id, inner.get(id)) : null,
      }));
      ok({ file: rel, ownership: 'blocks', markerErrors: errors, blocks: report });
    } else ok({ file: rel, ownership: entry.ownership, note: 'use the merge script report for key-level ownership' });
  } else if (cmd === 'upsert') {
    for (const k of ['id', 'content', 'run-id']) if (!args[k] || args[k] === true) fail(`--${k} is required`);
    let runId;
    try { runId = validateRunId(args['run-id']); } catch (e) { fail(e.message); }
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(String(args.id))) fail('invalid block id');
    const style = args.style || styleFor(rel);
    let contentPath;
    try { contentPath = assertNotSecretInput(args.content, [spec, project]); } catch (e) { fail(e.message, 2); }
    const inner = fs.readFileSync(contentPath, 'utf8');
    let result;
    try { result = upsertBlock(current, String(args.id), inner, style); } catch (e) { fail(e.message, 3); }
    let draftsRoot;
    try { draftsRoot = secureDir(root, ['.ai', '.run', runId, 'drafts']); } catch (e) { fail(e.message, 2); }
    if (!draftsRoot) fail('run not initialised; run apply.mjs init first');
    const draftRel = `.ai/.run/${runId}/drafts/${rel}`;
    // If a draft already exists (several blocks in one file), build on it. Paths re-validated from the repo root.
    let existingDraft = null;
    try { existingDraft = readInRepo(root, draftRel).toString('utf8'); } catch (e) { if (e.code !== 'ENOENT' && !/directory missing/.test(e.message)) fail(e.message, 2); }
    if (existingDraft !== null) {
      try { result = upsertBlock(existingDraft, String(args.id), inner, style); } catch (e) { fail(e.message, 3); }
    }
    try { writeInRepo(root, draftRel, result); } catch (e) { fail(e.message, 2); }
    const draftPath = path.join(root, draftRel);
    ok({ file: rel, draft: path.relative(root, draftPath).split(path.sep).join('/'), block: String(args.id) });
  } else {
    fail('usage: blocks.mjs check|hashes|drift|upsert --file <path>');
  }
}
