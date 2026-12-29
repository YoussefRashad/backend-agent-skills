# State, ownership, policy changes and apply

## Ownership

| Ownership | Applies to | The skill may | On drift |
|---|---|---|---|
| `full` | canonical `.ai/agents/*.md`, `.ai/tools/*`, a wrapper or policy setup created | Regenerate when unchanged | Ask before replacing user edits |
| `blocks` | `AGENTS.md`, `CLAUDE.md`, `.gitignore` | Rewrite inside its blocks only | Per block; prepare asks |
| `keys` | `.claude/settings.json`, a policy recorded so by an older version | Append missing managed entries | Report; never remove or reorder without approval |
| `merged` | living docs, `*.project.md`, an agent after an approved merge, `.env.example`, other pre-existing files without markers | Targeted, reviewed edits | Not tracked |

- A matching hash means only that the skill's region is as the skill left it: **no** permission to
  rewrite the whole file, no proof of template-only content.
- An unrecorded file without markers that existed before setup wrote it, also a wrapper or canonical
  agent, becomes and stays `merged`. Not the settings or a file that gains managed
  blocks: they take the ownership of their own row.
- Broken block markers stop the run for that file. Markers do not nest and ids are unique.
- An ownership transition or an omission change needs approval even when no byte changes, and
  commits with the content.
- Hashes ignore BOM, CRLF and the final newline. Written files keep their line endings.

## No-draft rule

Prepare asks **no** approval for an existing `merged` file without installed or recorded blocks, so no
script protects it. Recreating a missing recorded file needs `--approve-user-content` (a name with a
comma: restore by hand or defer). Setup MUST NOT stage a draft for a retained pointer
document, a `*.project.md` extension or another explicitly preserved file unless the owner asked
(approving a project rule, review base or optional pass is asking). Ordinary living documents and
`TODO.md` are regenerated.

Build every draft from the file's current content, uncommitted changes included. Prepare flags those
(`uncommittedUserChanges`): show them.

## Policy changes

Never copy the shipped defaults over an installed `.ai/security-paths.json`. One command stages the
policy, the denies and their records. Stage the reviewed tool drafts before it, any other settings edit after it:

```text
node <SKILL_DIR>/scripts/merge-claude-settings.mjs --run-id <id>
```

An update only adds missing shipped entries. The owner removes or adds an entry, or changes an
omission, by hand in their own commit. Show the lists in the output:

- `added`: the new entries.
- `omitted`, `ownerDeleted`: recorded as omitted, or deleted by the owner; not added again. Say that a
  path no other pattern covers is unprotected. A deletion is remembered only for a policy recorded as
  `keys`; any other policy gets the entry again. The deny report has its own `ownerDeleted`.
- `coveredByProject`: already in `projectPatterns`.
- `edited: true`: the policy is not what setup recorded, or its baseline is unknown (edited `full`,
  `merged`, unrecorded: every missing entry is added). A change needs `--approve-user-content`, only
  after the owner approved.

`MIGRATION_DRAFT_CONFLICT` (a staged draft is not this output) and `MIGRATION_OUTPUT_MISMATCH` (the
plan is not the computed update; no approval helps): start a new run.

**Declining** the policy update, the settings change or replacing or restoring a tool: a fresh run
without this command, the tool drafts and the agents and wrappers. Report an incomplete update.

### Exception conflicts

On `needsDecision: true` show the owner every conflict:

- `overridesUserExceptions`: the managed deny would cancel a user exception, so it is held back.
  `--override-user-exceptions` adds every such rule: only after the owner approved each affected
  exception. To give up only some, the owner first removes those negations in their own commit.
- `carvedBy`: a later user exception weakens an installed rule. The flag does not change it. Report
  the owner's choice.

Compare `security.deny` in both diffs with the answers. On a new or changed conflict stop, ask and restart.

### Project patterns

Only the owner edits `projectPatterns`, in their own commit.

## Prepare, review, commit

- `ownership.json`, `managed-keys.json`, `omissions.json`, `manifest-metadata.json` and
  `transaction-inputs.json` in the run directory are embedded in the plan with their hashes. Merge new
  entries in; keep the others.
- `transaction-inputs.json` lists unchanged files the change depends on: only unprotected paths in
  setup's write scope.
- `apply.mjs diff` never calls Git and writes nothing. Before prepare it is an unapproved preview;
  then it names `planSha256` and refuses changed inputs. Settings `env` values are masked. Review
  metadata operations even when no byte changes.
- An entry whose note names a shipped source shows only the difference from it and replaces no user
  text, except text added to the 3.2.0 project-name line that the note prints: check it.
  Full texts: the installed file, the draft, that source.
- A managed list that only grew shows its old count and the added entries. `count: 0` means the old list
  was absent or empty, not that the entries are new. `managed-keys.json` or `plan.json` holds all.
- Vault files show only what changes: names with value classifications, names new as a comment (`commentedOut`), new comment lines and empty assignments. Never
  open them. `manifest` says what commit does with `.ai/manifest.json`. A staged template
  that is not a merge of the installed bytes is refused (`APPLY_TEMPLATE_STALE`, exit 3): merge again.
- Exit 3 only of `prepare` and of `diff` before it: `APPLY_SKILL_OLDER` (use the named version; if
  unreadable, the owner restores the manifest).
- Exit 3 also of a later `diff`: `APPLY_SKILL_VERSION` (install the skill again), `APPLY_POLICY_MISSING`
  (`commit` too; the owner restores it), `APPLY_DIFF_TEXT` (not UTF-8: the owner repairs or defers the
  file; never convert it), `POLICY_JSON` (the same for the installed policy).
- `APPLY_PATH` refuses the run area, the lock, another case of the policy, settings, manifest or
  runtime files, and a name part with `:` or a final dot or space.
- A no-op run writes nothing, not even a manifest or journal. Commit still needs the lock.

## Run states and recovery

A run writes at most once and its journal is never reset. `apply.mjs status --run-id <id>` shows:

| State | What to do |
|---|---|
| `fresh` (no journal; also after exit 2 or 4) | Only here may the same run id prepare again, unless the restart rule applies |
| `committed` | More changes: a new run id. Undo: `rollback` |
| `partial` (exit 5), `rollback-in-progress` | `rollback` (it resumes); every other run is refused until resolved |
| `rollback-incomplete` (exit 6) | Resolve the skipped files with the user, then `rollback` again |
| `rolled-back`, `aborted-before-write` | Retry with a new run id |

- Rollback undoes only this run's writes. A file changed afterwards, or a backup that does not
  match its recorded hash, is left alone and reported. Never force old content over it.
- Rollback needs that run's lock, which a finished run released (`references/report.md`, "Rollback").
  If another run holds it, see "Lock and concurrency" first.
- Roll back several runs newest first, and the project before the installed skill.
- `cleanup` deletes the backups. It refuses an unresolved run; `--confirm-manual-resolution` is the
  user's decision.
- Journal lost: make a new reviewed run. Never edit manifest hashes by hand.
- A leftover `<file>.ps-tmp-*` can be deleted.

## Lock and concurrency

One setup run per checkout, with either tool; use worktrees for parallel work. Before you acquire the
lock for a new run id, release the old one. No timeout proves an owner gone: show the user a
held lock (`lock.mjs status`). Only after approval run `lock.mjs break --confirm-run-id <owner's id>`, then check that run with
`apply.mjs status`. If the owner is unreadable, `release` and `apply` refuse; use
`break --confirm-unknown-owner` only after the user confirms no run is active. So too for an
old owner named `review` or an alias; `.ai/.run/review` stays.
