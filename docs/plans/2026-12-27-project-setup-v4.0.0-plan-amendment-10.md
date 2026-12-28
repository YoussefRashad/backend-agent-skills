# project-setup 4.0.0: amendment 10

Date: 2026-12-27. Status: frozen. Extends the 4.0.0 plan and its amendments 1 to 9. Paths are relative to `project-setup/`.
Source: the debate on over-engineering after amendment 8. The owner approved the scope on 2026-12-27: a policy update only adds. Implemented and
released together with amendment 9.

## The rule

Setup computes the one correct result of a policy update from the installed files, the manifest and the shipped policy. A draft of the policy that is not exactly
this result is refused, before and after approval. This one comparison replaces the decisions, the evidence and the separate checks for a lost entry, a changed
schema and a created policy. Nobody chooses per entry. The owner removes or adds an entry by hand, in their own commit.

## What this supersedes

- The policy migration protocol of the rc1 plans: rc1-c3 (report, decisions, stage, evidence, tool-unit rows, write order, inspection rows), rc1-c4 (the place of these checks), rc1-c6 and rc1-c7
  (`--hooks-only`, its report fields and codes), rc1-c10 (the validate results that follow from them), rc1-c12 (the reviewed migration as an exception from the policy gate, and the proof of a created policy).
- The 4.0.0 plan and amendments 1, 2, 4, 6 and 7 where they require decisions, prior baselines, automatic `include`, the printed evidence, `migrate-security-paths.mjs report`, or put a simpler
  migration out of scope. Amendment 7 C2 (a recorded but missing policy) and the deferral rules of amendment 2 stay.
- The frozen documents and the release notes up to 3.2.0 are not edited.

## Part A: the computed result

One pure function in `scripts/migrate-security-paths.mjs` takes the installed policy text or null, its manifest record or null, and the shipped policy. It returns the resulting policy text and the lists
`added`, `omitted`, `ownerDeleted` and `coveredByProject`, and `edited`.

1. No installed policy: the result is the shipped file.
2. Otherwise the original JSON keeps everything: schema, order, unknown fields, project patterns, the owner's entries. Each shipped identity (anchor and glob, as the validator reads them) that is absent is appended to
   `patterns` in shipped order, with its anchor, except one that is recorded as omitted, recorded as managed but deleted by the owner, or present in `projectPatterns`. These three are named in the
   output. Nothing is removed, reordered or converted. When nothing is missing, there is no policy draft.
3. What setup installed before is known from a `keys` record, or from a `full` record whose hash matches the file. Any other case (an edited `full`, `merged`, `blocks`, no record) is an unknown baseline: every missing
   shipped entry is appended, and the approval in C2 lets the owner see and decline it.
4. `edited` means another normalized hash for `full`, a difference in the ordered managed entries, as the validator reads them, for `keys`, or an unknown baseline.
5. Without a write of the policy its record stays as it is, also when there is none. A created policy is `full`. A modified one keeps its kind, or is `merged` when it had no record; `full` gets the new hash. For `keys`, the recorded schema and list stay complete, deleted entries included, and only `added` is appended; the owner's entries are never taken over. That is how a deletion is remembered.

## Part B: one command

`merge-claude-settings.mjs --run-id <id> [--override-user-exceptions]` computes Part A, then the denies from the resulting policy, then writes the drafts and requests. The commands `report` and `stage` go, and
`migrate-security-paths.mjs` becomes a module. `--hooks-only`, bare or with a value, joins the removed flags that the command refuses as a usage error before it reads the project. The reviewed tool drafts are staged before it, so that it can list the tools without a draft.

1. `mergeManagedDenies` loses `dropOwnership`. A rule that is recorded as managed and absent from existing settings is not added again; it stays in the record and is named in `ownerDeleted`. When the whole settings file is absent, every rule is
   added, with the approval that recreating a recorded file needs today. Omissions, retained rules, held-back rules and conflicts work as today.
2. Requests: the deny and `keys` metadata as today; the hash of the Codex snippet, always; `transaction-inputs.json` with the settings when they have no draft, and, when the policy is written or any tool has a draft, with each tool that has none. When the settings need no change but have no record, the command itself stages their original bytes as the draft; the manual copy in `references/claude-code.md` goes.
3. A draft of the policy or the settings that already exists must equal the output of this call. A call with the override flag may also replace the output of a normal call. Anything else is `MIGRATION_DRAFT_CONFLICT`, exit 3, before
   anything is written, also when this call needs no draft. So a repeated or interrupted call gives the same bytes, and a later edit of the settings draft is never overwritten. Unrelated request fields survive.
4. Codes that stay: 1 usage; 2 unsafe path, I/O, `POLICY_IO`; 3 for an invalid manifest, settings, policy or tool catalog.

## Part C: prepare, both reviews and commit

One function runs at all four places, on the bytes that the run binds. Commit computes, it writes no result of it.

1. It runs when the plan writes the policy, requests a snippet hash, or changes the policy record, the recorded denies, `heldBack` or the omissions of the policy or the denies, and when a recorded or held-back deny appears in or disappears from the settings. It reads the resulting records; when no manifest is written, those of the present one. Other work on settings and metadata keeps its rules. It judges what commit will install: the draft of a file that is
   created or modified, otherwise the bound installed file; an operation marked `unchanged` never counts as a draft. Then:
   - the resulting policy must be the computed one, byte for byte apart from line endings, also when the plan does not write it;
   - `permissions.deny`, the recorded denies and `heldBack` must together match one complete result of `mergeManagedDenies` on the installed settings, the normal or the override one. The review prints that one;
   - the policy record and the snippet hash must be the computed ones, and the omissions of the policy and the denies the installed ones. The owner changes an omission by hand.

   Otherwise `MIGRATION_OUTPUT_MISMATCH`, exit 3. No approval bypasses it. Setup always sets up Claude Code and Codex, so there is no exemption for one host.
2. The policy needs `--approve-user-content` exactly when it is modified and `edited` is true. No instruction lets an agent pass the flag by itself. The approval rules of the settings and of metadata stay, without the exemption for the hook.
3. `checkCompleteUnit` also runs when the policy is created or modified: every catalog tool must be the reviewed one, drafted or as a bound input. `runtimeOrder` stays: the helper first, the policy after the tools, the manifest last. The separate schema
   check goes; the catalog test asserts that every tool reads both schemas.
4. The printed `security` holds the lists of Part A, the number of unchanged entries, the added, held-back, conflicting and owner-deleted denies, the number of present and retained ones, and the snippet hash. `plan.json` has no `security` field and the run no `security-decisions.json`.

`checkPolicyRegression`, `needsMigrationWorkflow`, `securityEvidence`, `createdByMigration`, `migrationInput`, `commitToolUnit`, `classifySecurityMigration`, `resolveSecurityMigration`, `readDecisions`, `checkSecurityToolUnit`, `PRIOR_SHIPPED`, `writeOrder`,
`hooksOnlyCli`, their codes and their messages go. The implement lane searches each removed name in scripts, tests, helpers, evals and instructions until none is left; the historical installer list in `tests/install.test.mjs` stays.

A run of an older version, known by a `security-decisions.json` in its folder or a `security` field in its plan, is refused by prepare, both reviews and commit; only the presence is checked. It is finished or cleaned up with that version.
The release notes say so.

## Part D: validate and detect

`loadEffectivePolicy` also returns the installed text. Both pass it, and the settings that they already read, to the same inspection, which does no I/O.

- `policy-version` (info): shipped entries that the next update would add. `policy-baseline` (info): an unknown baseline.
- `policy-managed`: `pass`, or `warn` with the name of each recorded entry and each recorded deny that is absent. Today such a difference fails. After a removal by hand it would fail forever, so it warns on every run, and the Phase 0 summary
  lists it. Settings that are protected, invalid or unreadable are reported as today, not as deletions.
- The owner's entries, unknown fields and project patterns cause no row. The snippet rows stay.

## Cases

| Installed | Result |
|---|---|
| No policy, none recorded | the shipped file, `full`, no approval |
| No policy, but recorded | `POLICY_IO`, as amendment 7 C2 |
| Unedited 3.2.0 or 3.0.0/3.1.0 default | 11 or 13 entries added; stays schema 1 and `full`; no approval |
| Unedited `keys`, schema 1 or 2 | entries added; the record grows; no approval |
| `keys` with an omission, a deleted entry or a deleted deny | stays absent and is named; approval when the file is edited and gains an entry |
| An entry, a field or a project pattern of the owner | kept as written; a pattern equal to a shipped one is not added twice |
| `env/**` and `**/env/**` | two identities, both stay |
| Edited `full`, `merged`, `blocks` or no record | unknown baseline: all missing entries, with approval |
| Invalid manifest or policy | refused, nothing written |
| A `!` exception that a new deny would cancel | held back and shown. The agent uses the override flag only after the owner approved each affected exception; the reviews show whether the rule was added or held back |
| Second run after the commit | nothing to change |

If the owner declines the policy update, the change of the settings, or the replacement of an edited tool, a fresh run leaves out this command, the tool drafts and the agents and wrappers that depend on them (amendment 2). What is installed stays, and the report lists the incomplete update. No flag is needed.

## Instructions and size

`references/state-and-apply.md`, "Policy changes": what stays is never to copy the defaults over an installed policy, the one command, the meaning of the lists, the unknown baseline, declining, the exception conflicts, and "Project patterns".
`SKILL.md`, `references/claude-code.md`, `references/modes.md`, `references/report.md`, `README.md`, the evals, `CHANGELOG.md`, `RELEASE-NOTES-4.0.0.md`, root `TODO.md` and `.ai/context/project-tree.md` follow; no text names decisions, evidence,
`report` or `stage` any more. `state-and-apply.md` ends at or below 8,000 bytes and the plain run at least 3,000 bytes below what amendment 9 leaves. The freed room is not filled.

## Decided against

- A check for each kind of loss, and choices per entry: the comparison with the computed result covers them.
- Making a deletion in an edited `full` policy durable. The next update offers the entry again; the owner declines.
- Refreshing only the snippet hash of a policy that is behind. The command brings both up to date; after a declined update the snippet row keeps saying that it is stale.
- A test for a changed order inside an approved `plan.json`: the approved hash covers it, as today.

## Out of scope

The TOML parser, `review-diff --out`, the installer, one analysis path in `apply.mjs`, new secret patterns.

## Acceptance

- A second run without changes passes both reviews and commit, without a journal and with the same manifest bytes. A declined settings change, and a run with documents only, commit without this command.
- Every row of the table has a test through the last step that it reaches. A changed behaviour fails before and passes after; protected cases that pass today keep their tests, moved to the one command where they used the old ones.
- C1, on the shared comparison: a policy draft with one entry fewer, one more, a changed field, another schema, a lost project pattern; a removed policy draft with the metadata kept; settings that lack an added, an already present or a retained deny, or add a new `!` after them;
  a held-back or deleted deny put back by hand in the draft; override denies with normal metadata and the reverse; false deny metadata; an added, removed or changed omission; a wrong snippet hash. One mismatch runs through prepare, both reviews and commit, with and without approval. Also: settings that are not bound; an operation
  rewritten to `unchanged`; an edited `full` policy that needs no entry and keeps its record; a snippet-only update of a current policy, and one of a policy that is behind (refused); one outdated tool beside current ones; a new project pattern; unrelated metadata work, which stays accepted.
- C2: no approval for a created and an unedited policy; approval for each edited case. C3: a policy-only change with an edited, a missing and an unbound tool; the journal order of a complete update.
- B: a write failure after each file and then the same command; the override after a normal call, and a normal call after an override; a foreign policy draft and an edited settings draft, also when no draft is needed; unchanged settings, with and without a record, each with a repeated call; absent settings.
- An older run by its decisions file and by its plan field. `--hooks-only` in both forms.
- D: each row with a valid, an invalid, a protected and an absent settings file.
- The lane lists every deleted test with its reason. Mutation rows: the policy comparison, the deny comparison, the metadata and snippet comparison, the approval condition, the owner-deleted deny, the draft conflict, the trigger of `checkCompleteUnit`.
- The checks of amendment 9 in the complete repository. The scripts lose clearly more lines than they gain; the lane reports both numbers per file.
- Live, on throwaway repositories: an update from an unedited 3.2.0 project, and one from a 3.2.0 project with a `keys` record, one omission, one deleted entry, one deleted deny and one `!` exception. For both a second run, with a new run id, that changes nothing, and then, with the journal of the first run kept, a rollback of
  the first run that restores tools, policy, settings and manifest.
