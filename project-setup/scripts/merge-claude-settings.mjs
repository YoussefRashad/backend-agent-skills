#!/usr/bin/env node
// The one command that updates the security policy, the managed deny rules and their records. Writes drafts and requests only.
//
// Rules (see references/state-and-apply.md and references/claude-code.md):
//   - The policy only gains entries (addShippedEntries); the denies follow from the resulting policy.
//   - Only permissions.deny is touched; every other key, hooks included, is left byte-for-byte equivalent.
//   - User entries are never removed or reordered.
//   - Missing managed entries are APPENDED at the end of their array. Gitignore-style "!" negations carve
//     exceptions out of rules listed BEFORE them, so appending keeps user negations from weakening managed rules.
//   - A managed rule that already sits before a user negation is reported as a conflict, not "fixed".
//   - An identical pre-existing user deny stays USER-owned: reported in alreadyCovered, never claimed as managed.
//   - A recorded deny stays recorded. One that the owner removed from existing settings is named and never added again.
//   - No shared allow is ever added or removed: a shared allow lets Claude run repository code or arbitrary commands
//     without a prompt for the whole team. Existing ones are classified and reported (report.allows); the owner removes an
//     unwanted one by hand.
//
// Usage: node merge-claude-settings.mjs --run-id <id> [--override-user-exceptions]
// Importing this module only defines its exports; the CLI runs only when the file is the entry point.
import fs from 'node:fs';
import path from 'node:path';
import {
  parseArgs, repoRoot, ok, fail, validateRunId, secureDir, writeInRepo, readInRepo, loadEffectivePolicy,
  isSecretPath, toPosix, controlFile, sha256, SKILL_DIR, isEntryPoint,
} from './lib.mjs';
import { globsMayOverlap } from './globs.mjs';
import { renderSecurityControls } from './render-permissions.mjs';
import { readManifest } from './ownership.mjs';
import { inspectAllows } from './classify-allows.mjs';
import { addShippedEntries, denyRules, jsonText, keysRecord, readRuntimeUnits } from './migrate-security-paths.mjs';
import { parseSecurityPolicy, policyEntryKey, readSecurityPolicy } from '../assets/tools/security-policy.mjs';

const POLICY_REL = '.ai/security-paths.json';
const SETTINGS_REL = '.claude/settings.json';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const copy = (v) => JSON.parse(JSON.stringify(v));
const isStrings = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const err = (code, detail) => Object.assign(new Error(`${code}: ${detail}`), { code });
/** The one test for a deny exception: "!" first, or first inside the parentheses, each after optional spaces and tabs. */
export const isNegation = (r) => /^[ \t]*(?:!|[\w-]+\([ \t]*!)/.test(r);
// The tool and the path of a rule or an exception, without the "!" and the white space around them.
const RULE_HEAD = /^[ \t]*!?[ \t]*(\w+)\([ \t]*!?[ \t]*/;
const ruleTool = (r) => (r.match(RULE_HEAD) || [])[1];
const ruleBody = (r) => r.replace(RULE_HEAD, '').replace(/[ \t]*\)[ \t]*$/, '');
/** The exceptions in `list` that a managed file rule may meet: the same tool, and patterns not provably disjoint. */
const exceptionsTo = (rule, list) => (/^(Read|Edit)\(/.test(rule)
  ? list.filter((n) => isNegation(n) && ruleTool(n) === ruleTool(rule) && globsMayOverlap(ruleBody(rule), ruleBody(n))) : []);

/**
 * The pure deny merge. Renders the policy's desired denies once (minus Read denies of exactly omitted identities), appends
 * the missing ones unless the owner deleted them or a may-overlap user exception holds them back, and returns the merged
 * settings, the new managed metadata, the omissions and the DenyReport. `settings` undefined means that the file is absent:
 * then no rule counts as deleted. Synchronous; reads nothing; never mutates input.
 */
export function mergeManagedDenies({ settings: installed, managed, policy, omissions, overrideUserExceptions }) {
  const settings = installed === undefined ? { $schema: 'https://json.schemastore.org/claude-code-settings.json' } : installed;
  if (denyRules(settings) === null) throw err('DENY_SETTINGS', 'settings permissions must contain string arrays');
  const perms = settings.permissions || {};
  const prevManaged = isObj(managed) && isStrings(managed['permissions.deny']) ? managed['permissions.deny'] : [];
  const ownerDeleted = installed === undefined ? [] : [...new Set(prevManaged)].filter((r) => !(perms.deny ?? []).includes(r));

  // Settings deny omissions suppress the Read denies of exactly omitted identities (exact identity, not overlap).
  const omittedKeys = new Set(isObj(omissions) && Array.isArray(omissions['permissions.deny']) ? omissions['permissions.deny'].map((e) => policyEntryKey(e)) : []);
  const { policy: p, effectivePatterns } = readSecurityPolicy(policy);
  const suppressed = new Set(effectivePatterns.filter((e) => omittedKeys.has(JSON.stringify([e.anchor, e.glob]))).map((e) => {
    const s = e.sources[0];
    return `Read(${e.anchor === 'root' ? '/' : ''}${p[s.collection][s.index].glob})`;
  }));
  const desired = renderSecurityControls(policy).claude.permissionsDeny.filter((r) => !suppressed.has(r) && !ownerDeleted.includes(r));

  const deny = [...(perms.deny || [])];
  const report = { added: [], alreadyPresent: [], alreadyCovered: [], retained: [...prevManaged], ownerDeleted, heldBack: [], conflicts: [] };
  for (const rule of desired) {
    const idx = deny.indexOf(rule);
    if (idx === -1) {
      // Appending after a user negation silently cancels that exception for every path the rule covers.
      const cancels = exceptionsTo(rule, deny);
      if (cancels.length) {
        report.conflicts.push({ rule, overridesUserExceptions: cancels, effect: 'appending this rule cancels the user exception(s); decision required' });
        if (!overrideUserExceptions) { report.heldBack.push(rule); continue; }
      }
      deny.push(rule); report.added.push(rule); continue;
    }
    report.alreadyPresent.push(rule);
    if (!prevManaged.includes(rule)) report.alreadyCovered.push(rule);
    const laterNegations = exceptionsTo(rule, deny.slice(idx + 1));
    if (laterNegations.length) {
      report.conflicts.push({ rule, carvedBy: laterNegations, effect: 'user negations after this rule may exempt paths from it; review with the user' });
    }
  }
  const ownership = [...prevManaged, ...report.added.filter((r, i, a) => !prevManaged.includes(r) && a.indexOf(r) === i)];

  const out = copy(settings);
  if (report.added.length) out.permissions = { ...(out.permissions || {}), deny };
  return {
    settings: out,
    managed: { ...(isObj(managed) ? copy(managed) : {}), 'permissions.deny': ownership, heldBack: [...report.heldBack] },
    omissions: isObj(omissions) ? copy(omissions) : {},
    report,
  };
}

/**
 * The complete result of an update, from the installed policy text (null when absent), the installed settings (undefined
 * when absent), the installed manifest records and the shipped policy text. The command stages it and apply.mjs compares a
 * run with it. `managed` is the resulting list of a policy with keys ownership, else undefined.
 */
export function securityUpdate({ policy, settings, files, shipped, overrideUserExceptions }) {
  const update = addShippedEntries({ policy, record: files[POLICY_REL] ?? null, shipped });
  const result = parseSecurityPolicy(update.policy).policy;
  const recorded = keysRecord(files[POLICY_REL])?.managed;
  const owned = keysRecord(files[SETTINGS_REL]);
  return {
    ...update,
    unchanged: result.patterns.length - update.added.length,
    managed: recorded && { ...recorded, patterns: [...recorded.patterns, ...update.added] },
    deny: mergeManagedDenies({ settings, managed: owned?.managed ?? {}, policy: result, omissions: owned?.omissions ?? {}, overrideUserExceptions }),
    codexSnippetSha256: sha256(renderSecurityControls(result).codexSnippet),
  };
}

/**
 * Reads of the settings and the run's drafts and request files. Every read is preceded by the shipped-plus-installed refusal set
 * check and goes through the validated directory chain (a link or junction anywhere is refused, never followed). Absent
 * is null.
 */
function guardedReader(root, policies) {
  return (rel) => {
    if (policies.some((p) => isSecretPath(rel, p))) fail(`protected by the security policy: ${rel}`, 3);
    try { return readInRepo(root, rel); } catch (e) {
      if (e && typeof e.unsafePath === 'string') fail(`unsafe path: ${path.isAbsolute(e.unsafePath) ? toPosix(path.relative(root, e.unsafePath)) : e.unsafePath}`, 2);
      if (e && (e.code === 'ENOENT' || /directory missing/.test(e.message))) return null;
      return fail(`cannot read ${rel}`, 2);
    }
  };
}

// ---------------------------------------------------------------- CLI ----
function cli() {
  const argv = process.argv.slice(2);
  // The shared parser ignores unknown flags, so the three removed ones are refused here, in every spelling.
  if (argv.some((a) => /^--(?:(?:retire-)?allow-file|hooks-only)(?:=|$)/.test(a))) fail('setup neither adds nor removes a shared allow or a hook; the owner edits .claude/settings.json by hand');
  const args = parseArgs(argv, ['override-user-exceptions']);
  let runId;
  try { runId = validateRunId(args['run-id']); } catch (e) { fail(e.message); }
  const root = repoRoot();
  if (!root) fail('not inside a git repository');
  let runDir;
  try { runDir = secureDir(root, ['.ai', '.run', runId]); } catch (e) { fail(e.message, 2); }
  if (!runDir) fail('run not initialised; run apply.mjs init first');
  const overrideExceptions = Boolean(args['override-user-exceptions']);

  // Everything is read and checked before the first write.
  const dataFile = (name) => { try { return fs.readFileSync(path.join(SKILL_DIR, 'data', name), 'utf8'); } catch { return fail(`cannot read data/${name}`, 2); } };
  const shipped = dataFile('secret-paths.json');
  let policyState;
  let policies;
  try { policyState = loadEffectivePolicy(root); policies = [parseSecurityPolicy(shipped).policy, policyState.policy]; } catch (e) { if (!e.code) throw e; fail(e.message, e.code === 'POLICY_IO' ? 2 : 3); }
  const RUN = `.ai/.run/${runId}`;
  const read = guardedReader(root, policies);
  const installedBuf = read(SETTINGS_REL);
  const original = installedBuf === null ? null : installedBuf.toString('utf8');
  let settings; // undefined when the file is absent
  if (original !== null) {
    try { settings = JSON.parse(original.replace(/^\uFEFF/, '')); } catch { fail('.claude/settings.json is not valid JSON; refusing to merge (content not shown)', 3); }
  }
  let files = {};
  let mtext = null;
  try {
    const mpath = controlFile(root, 'manifest.json');
    if (mpath !== null) mtext = fs.readFileSync(mpath, 'utf8');
  } catch (e) { fail(`cannot read .ai/manifest.json: ${e.message}`, 2); }
  if (mtext !== null) {
    try { files = readManifest(JSON.parse(mtext.replace(/^\uFEFF/, ''))).manifest.files; } catch { fail('MANIFEST_INVALID: invalid manifest', 3); }
  }
  const catalog = dataFile('runtime-units.json');
  let units;
  try { units = readRuntimeUnits(JSON.parse(catalog)).units; } catch { fail('TOOL_CATALOG: invalid runtime unit catalog', 3); }

  /** One complete result with the draft of each control file, null for a file that needs none. */
  const compute = (overrideUserExceptions) => {
    const update = securityUpdate({ policy: policyState.text, settings, files, shipped, overrideUserExceptions });
    const changed = settings === undefined || update.deny.report.added.length > 0;
    return { update, changed, drafts: {
      [POLICY_REL]: update.policy === policyState.text ? null : Buffer.from(update.policy),
      // Unchanged settings without a record are staged as they are: a file gets a record only with a draft.
      [SETTINGS_REL]: changed ? Buffer.from(jsonText(original, update.deny.settings)) : files[SETTINGS_REL] ? null : installedBuf,
    } };
  };
  const keys = keysRecord(files[SETTINGS_REL]);
  let result;
  let normal;
  let allows; // the resulting settings, classified against the INSTALLED ownership and omissions, never a staged request
  try {
    result = compute(overrideExceptions);
    if (overrideExceptions) normal = compute(false);
    allows = inspectAllows({ settings: result.update.deny.settings, managed: keys?.managed ?? {}, omissions: keys?.omissions ?? {} });
  } catch (e) { if (!e.code) throw e; fail(e.message, 3); }
  const { update, changed, drafts } = result;
  const { settings: out, managed, report: dr } = update.deny;

  const draftRel = (target) => `${RUN}/drafts/${target}`;
  // Only the output of this call, or of a normal call before an override, may be staged already: a later edit is never lost.
  for (const target of [POLICY_REL, SETTINGS_REL]) {
    const staged = read(draftRel(target));
    if (staged !== null && ![drafts[target], normal?.drafts[target]].some((output) => output && staged.equals(output))) {
      fail(`MIGRATION_DRAFT_CONFLICT: the staged draft of ${target} is not the output of this command; start a new run`, 3);
    }
  }
  /** The content of a request file, or `empty`. Its other targets and fields survive. */
  const requested = (name, empty) => {
    const buf = read(`${RUN}/${name}`);
    if (buf === null) return empty;
    let value = null;
    try { value = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')); } catch { /* refused below, without the message */ }
    if (value === null || typeof value !== 'object' || Array.isArray(value) !== Array.isArray(empty)) fail(`invalid run request: ${name}`, 2);
    return value;
  };
  const undrafted = units.map((u) => u.target).filter((t) => read(draftRel(t)) === null);
  const inputs = [
    ...(drafts[SETTINGS_REL] ? [] : [SETTINGS_REL]),
    ...(drafts[POLICY_REL] || undrafted.length < units.length ? undrafted : []),
  ];
  const lists = requested('managed-keys.json', {});
  const requests = {
    'ownership.json': { ...requested('ownership.json', {}), [SETTINGS_REL]: 'keys' },
    // No permissions.allow or hooks field is ever requested, so the recorded ones are kept.
    'managed-keys.json': {
      ...lists,
      ...(drafts[POLICY_REL] && update.managed ? { [POLICY_REL]: update.managed } : {}),
      [SETTINGS_REL]: { ...lists[SETTINGS_REL], 'permissions.deny': managed['permissions.deny'], heldBack: managed.heldBack },
    },
    'manifest-metadata.json': { ...requested('manifest-metadata.json', {}), codexSnippetSha256: update.codexSnippetSha256 },
    ...(inputs.length ? { 'transaction-inputs.json': [...new Set([...requested('transaction-inputs.json', []), ...inputs])] } : {}),
  };

  const report = {
    added: { deny: dr.added, allow: [] }, alreadyPresent: dr.alreadyPresent, conflicts: dr.conflicts,
    ineffective: [], malformedHooks: [], info: [], heldBack: dr.heldBack, alreadyCovered: dr.alreadyCovered,
    retainedManagedDenies: dr.retained, ownerDeleted: dr.ownerDeleted, allows,
  };
  const denyNow = (out.permissions && out.permissions.deny) || [];
  const allowNow = (out.permissions && out.permissions.allow) || [];
  // Known-ineffective v1 entries: SQL is not a shell command; these patterns never match a real invocation.
  for (const rule of denyNow) {
    if (/^Bash\((DROP|TRUNCATE|DELETE|ALTER)\b/i.test(rule)) report.ineffective.push({ rule, why: 'SQL text is not a shell command; protect databases with least-privilege DB users' });
  }
  const negations = denyNow.filter(isNegation);
  if (negations.length) report.info.push({ userNegations: negations });
  const overlapping = allowNow.filter((a) => /^(Read|Edit)\(/.test(a));
  if (overlapping.length) report.info.push({ fileAllowRules: overlapping, note: 'deny is evaluated before allow, so managed Read denies still win' });
  // v1 emitted {"matcher": ..., "command": ...}; the current schema nests {"hooks":[{"type":"command","command":...}]}.
  for (const [event, entries] of Object.entries(out.hooks || {})) {
    (Array.isArray(entries) ? entries : []).forEach((h, i) => {
      if (h && typeof h === 'object' && 'command' in h && !('hooks' in h)) report.malformedHooks.push({ event, index: i, matcher: h.matcher ?? null, note: 'legacy shape; Claude Code does not run it. Ask the user: remove or convert.' });
    });
  }

  try {
    for (const [target, data] of Object.entries(drafts)) if (data) writeInRepo(root, draftRel(target), data);
    for (const [name, value] of Object.entries(requests)) writeInRepo(root, `${RUN}/${name}`, JSON.stringify(value, null, 2) + '\n');
  } catch (e) { fail(e.message, 2); }

  const needsDecision = report.conflicts.length > 0;
  const { added, omitted, ownerDeleted, coveredByProject, edited } = update;
  ok({
    changed, needsDecision,
    drafts: Object.keys(drafts).filter((t) => drafts[t]).map(draftRel),
    policy: { added, omitted, ownerDeleted, coveredByProject, edited },
    report,
    next: dr.heldBack.length ? 'Show conflicts to the user. Held-back rules are NOT in the draft. Re-run with --override-user-exceptions only if the user chooses to cancel their exceptions.'
      : needsDecision ? 'Show conflicts to the user: existing exceptions weaken each rule that lists carvedBy.' : undefined,
  });
}

if (isEntryPoint(import.meta.url)) cli();
