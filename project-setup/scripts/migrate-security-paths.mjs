// What an update adds to an installed policy, the catalog of the runtime units, and the rows on the recorded state.
//
// A policy update only adds. The installed text, its manifest record and the shipped text give exactly one result, so nobody
// chooses per entry and a lost entry cannot pass as a choice. What setup installed before comes from the record, never from
// a resemblance to a shipped file.
//
// Every function is synchronous, does no I/O and never changes its input. Importing the module only defines it.
import { isDeepStrictEqual } from 'node:util';
import { parseSecurityPolicy, policyEntryKey } from '../assets/tools/security-policy.mjs';
import { renderSecurityControls } from './render-permissions.mjs';
import { detectEol, normalizedHash, sha256 } from './lib.mjs';

const POLICY_REL = '.ai/security-paths.json';
const SETTINGS_REL = '.claude/settings.json';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const identities = (entries) => new Set(entries.map(policyEntryKey));
/** A record that lists what setup manages in a file, or undefined. */
export const keysRecord = (record) => (record?.ownership === 'keys' ? record : undefined);

/** JSON text in the style of `original` (null: two spaces, LF): its indentation and line endings, no BOM, a final newline. */
export function jsonText(original, value) {
  const indent = original?.match(/\n([ \t]+)"/);
  const text = JSON.stringify(value, null, indent ? indent[1] : 2) + '\n';
  return original !== null && detectEol(original) === '\r\n' ? text.replace(/\n/g, '\r\n') : text;
}

/**
 * The one correct result of a policy update. `policy` is the installed text or null, `record` its manifest record or null,
 * `shipped` the shipped text. Each shipped entry that the installed `patterns` lack is appended in shipped order, unless
 * it is recorded as omitted, recorded as managed (the owner deleted it) or present in projectPatterns. Everything else of
 * the installed JSON stays; without an addition the text itself is returned. `edited`: the file is not what setup recorded,
 * or nothing says what setup installed.
 */
export function addShippedEntries({ policy, record, shipped }) {
  const desired = parseSecurityPolicy(shipped).policy.patterns;
  const lists = { added: [], omitted: [], ownerDeleted: [], coveredByProject: [] };
  if (policy === null) return { policy: shipped, ...lists, added: desired, edited: false };
  const installed = parseSecurityPolicy(policy).policy;
  const keys = keysRecord(record);
  const present = identities(installed.patterns);
  const kept = [['omitted', keys?.omissions?.patterns], ['ownerDeleted', keys?.managed.patterns], ['coveredByProject', installed.projectPatterns]]
    .map(([name, entries = []]) => [name, identities(entries)]);
  for (const entry of desired) {
    const key = policyEntryKey(entry);
    if (!present.has(key)) lists[kept.find(([, known]) => known.has(key))?.[0] ?? 'added'].push(entry);
  }
  const edited = keys ? !isDeepStrictEqual(installed.patterns, keys.managed.patterns)
    : record?.ownership !== 'full' || record.sha256 !== normalizedHash(policy);
  if (!lists.added.length) return { policy, ...lists, edited };
  const next = JSON.parse(policy.replace(/^\uFEFF/, ''));
  next.patterns.push(...lists.added);
  return { policy: jsonText(policy, next), ...lists, edited };
}

/** The shape of the trusted catalog plus the two units every project needs; later units and schemas are accepted. */
export function readRuntimeUnits(value) {
  const bad = () => Object.assign(new Error('TOOL_CATALOG: invalid runtime unit catalog'), { code: 'TOOL_CATALOG' });
  if (!isObj(value) || value.schema !== 1 || !Array.isArray(value.units) || !value.units.length) throw bad();
  const units = value.units.map((u) => {
    if (!isObj(u) || typeof u.source !== 'string' || u.source === '' || typeof u.target !== 'string' || u.target === '') throw bad();
    if (!['helper', 'entrypoint'].includes(u.role) || !Array.isArray(u.policySchemas) || !u.policySchemas.every(Number.isInteger)) throw bad();
    return { source: u.source, target: u.target, role: u.role, policySchemas: [...u.policySchemas] };
  });
  if (new Set(units.map((u) => u.target)).size !== units.length) throw bad();
  for (const [source, target, role] of [['assets/tools/security-policy.mjs', '.ai/tools/security-policy.mjs', 'helper'], ['assets/tools/git-safe.mjs', '.ai/tools/git-safe.mjs', 'entrypoint']]) {
    if (!units.some((u) => u.source === source && u.target === target && u.role === role)) throw bad();
  }
  return { schema: 1, units };
}

/**
 * permissions.deny of a settings value; null when the value is unknown or its permissions are malformed (any of the four
 * lists): the settings merge refuses it then, and it says nothing about a deletion.
 */
export function denyRules(settings) {
  const permissions = isObj(settings) ? own(settings, 'permissions') ? settings.permissions : {} : null;
  if (!isObj(permissions)) return null;
  const lists = ['deny', 'allow', 'ask', 'additionalDirectories'].map((k) => (own(permissions, k) ? permissions[k] : []));
  return lists.every((list) => Array.isArray(list) && list.every((r) => typeof r === 'string')) ? lists[0] : null;
}

/** validate.mjs leaves this row out: recording the snippet is optional, so its absence is no finding. */
export const SNIPPET_NOT_RECORDED = 'Codex deny-read snippet has not been recorded';

/**
 * The rows of validate.mjs and detect.mjs on the recorded state. `policy` and `shipped` are texts (`policy` null when
 * absent), `manifest` is valid or null, `settings` the parsed settings: {} when the file is absent, undefined when it was
 * not read.
 */
export function inspectSecurityState({ policy, manifest, settings, shipped }) {
  const rows = [];
  const add = (level, check, detail) => rows.push({ level, check, detail });
  const record = manifest?.files[POLICY_REL] ?? null;
  const installed = parseSecurityPolicy(policy ?? shipped).policy;
  const { added, edited } = addShippedEntries({ policy, record, shipped });
  const present = identities(installed.patterns);
  const deny = denyRules(settings);
  const absent = [
    ...(keysRecord(record)?.managed.patterns ?? []).filter((e) => !present.has(policyEntryKey(e))).map((e) => e.glob),
    ...(deny === null ? [] : keysRecord(manifest?.files[SETTINGS_REL])?.managed['permissions.deny'] ?? []).filter((r) => !deny.includes(r)),
  ];
  const unknown = edited && !keysRecord(record);
  if (unknown) add('info', 'policy-baseline', `${POLICY_REL}: installed baseline unknown; the next update adds every missing shipped entry after approval`);
  if (absent.length) add('warn', 'policy-managed', `recorded protections are absent: ${absent.join(', ')}`);
  else if (policy !== null && !unknown) add('pass', 'policy-managed', `${POLICY_REL}: every recorded entry is present`);
  if (policy !== null && added.length) add('info', 'policy-version', `${POLICY_REL}: the next update adds ${added.map((e) => e.glob).join(', ')}`);
  const recorded = manifest?.codexSnippetSha256;
  let snippet;
  try { snippet = renderSecurityControls(installed).codexSnippet; } catch (e) {
    if (e.code !== 'RENDER_DEPTH') throw e;
    add('fail', 'codex-snippet', `${POLICY_REL}: ${e.message}`);
    return rows;
  }
  if (recorded === undefined) add('info', 'codex-snippet', SNIPPET_NOT_RECORDED);
  else if (recorded !== sha256(snippet)) add('info', 'codex-snippet', 'Codex deny-read snippet is stale; render and review it again');
  return rows;
}
