# project-setup 4.0.0: amendment 1 to the frozen plan

Date: 2026-12-26. Approved by the owner: "fix all 13" and "try it on throwaway projects". It extends
`2026-12-26-project-setup-v4.0.0-plan.md`, which stays unchanged. Where that plan says that the behaviour of
`apply.mjs`, git-safe or the guard does not change, this file lists the only exceptions.

Source: the final independent reviews by Fable (F) and Astra (A code, B instructions). The orchestrator checked every
finding in the code. Most defects were already in 3.2.0.

## Behaviour changes

1. **Git listings (A4, F-B1).** Output with NUL separators is read untrimmed, with a buffer of at least 256 MiB. A
   failed or incomplete listing is an error and never an empty list: detect and apply stop, validate fails. Today an
   ignored tree of about 1 MiB of names (`node_modules`) makes detect lose every ignored secret file without a warning.
   Status records are parsed by their two-letter code; both paths of a rename or copy count as dirty, and untracked
   files are listed one by one (`--untracked-files=all`). `uncommittedUserChanges` is true for the first unstaged file.
2. **Input files (A1).** `blocks.mjs --content`, `merge-claude-settings.mjs --allow-file` and every other caller of
   `assertNotSecretInput` check the path as given and as resolved against the shipped **and** the installed policy,
   before opening it.
3. **Links (A2).** The manifest and the policy are never read through a link, dangling ones included: detect and
   validate report it, `loadEffectivePolicy` throws `POLICY_IO`. Any other repository file that validate or detect
   reads through a link is read only when its real path is inside the repository and unprotected (a `CLAUDE.md` that
   links to `AGENTS.md` keeps working); otherwise it is not opened and validate reports it.
4. **New policy (A3).** Creating `.ai/security-paths.json` needs a draft that parses and contains every shipped
   pattern. The only exception is a policy staged by the reviewed migration. Otherwise diff, prepare and commit refuse
   with `APPLY_POLICY_REGRESSION`.
5. **Switches (A5).** An option that is a yes/no switch accepts no value. `--confirm-manual-resolution false`, or any
   other value, is a usage error (exit 1) before anything changes. This covers every switch of every script.
6. **Writes (A6, A-N2).** `atomicWrite` writes all bytes or throws, and removes its temporary file on failure. Commit
   checks each backup against the original before it replaces the target, and each written file against
   `expectedWriteSha`; a mismatch is a failed apply with the normal recovery. A replaced file keeps its permission
   bits. New vault and backup files are private (0600, directories 0700) where the system supports it.
7. **Raw-Git guard (A7).** In a Bash heredoc with an unquoted delimiter, `$(...)` and backtick substitutions are
   inspected like substitutions in double quotes. The same holds for `$(...)` in a PowerShell `@"` here-string. A quoted
   delimiter and `@'` stay literal, and plain text that mentions a Git command stays allowed. Case H09 changes to block.
8. **Installer (A8, B5).** Every name-only listing of the source, an installed copy or a backup refuses a name that the
   shipped secret policy protects, before any file of that tree is hashed or copied. The message holds the path only.
   Install, dry run, verify and rollback do this. The recorded limit leaves `TODO.md`.
9. **Reserved targets (A9).** A draft may not target `.ai/.run`, `.ai/.setup.lock` or anything below them, aliases by
   letter case or trailing dots and spaces included. Setup's own writes there keep their dedicated functions.
10. **Env template (B1).** `env-keys.mjs merge` records the SHA-256 of the template it read, next to the staged copy,
    in the run directory. diff and prepare refuse a staged template without that record or with another installed hash:
    exit 3, `APPLY_TEMPLATE_STALE`, names only. The way out is a new merge, or the restart rule.
11. **`.env*` in git-safe (B2).** git-safe always treats `**/.env*` as protected, in any letter case, whatever the
    installed policy says, in every subcommand. The instruction-level coverage check then leaves `reviewer.md`,
    `docs-sync.md` and `security.md`. In `SKILL.md`, setup reads history only by explicit paths when the installed
    policy lacks another shipped pattern.
12. **Managed blocks text (B3).** The rule in the `AGENTS.md` template excepts an approved project-setup run, and
    nobody else.
13. **Rules of standalone agents (B4).** Approved tool-neutral rules of any existing `.claude/agents/` or
    `.codex/agents/` file, a backend-standards one included, move to the shared `*.project.md` file. A wrapper keeps
    only settings of its own tool. A conflicting or relaxing rule stays pending.

## Precise rules for the changes above

These answer the critique of this amendment and are binding. The numbers are those of the changes.

- **1.** One checked NUL reader serves all six call sites. It rejects a spawn error, a signal, a nonzero status, a missing
  final NUL and an incomplete rename pair, also when the truncated output ends in NUL. Successful empty output is
  accepted. Ordinary commands keep their trimming; an unborn HEAD and the Git-free `diff` keep working.
- **2.** Resolve once, check both spellings against both policies with their original anchors, and open only that checked
  destination. A root-only project rule does not refuse a nested or external file with the same base name.
- **3.** The `.ai` directory and the leaf are checked before every manifest or policy read: Phase 0, detect, validate,
  `blocks.mjs drift`, the settings merge and git-safe. validate applies `NEVER_READ` to both spellings and keeps the no-link rule for its
  `GUARDED` inputs. `render-permissions --project` keeps working without Git. When
  `CLAUDE.md` resolves safely to its sibling `AGENTS.md`, the shared rules count as loaded, the import is not
  required and the link is left untouched.
- **4.** For a created policy, managed entries are compared by `policyEntryKey`. `MIGRATION_REQUIRED` keeps its place and
  precedence. A missing entry is allowed only when the bound decisions resolve to exactly the created policy, at commit
  too; the mere presence of `plan.security` is no proof.
- **5.** Boolean switches are listed per command. An attached, separate or repeated value is refused before any file
  access, with exit 1, in `validate.mjs` too. Its other usage errors, and options that take a value such as
  `--approve-user-content`, do not change.
- **6.** This includes the report of `secret-scan.mjs` and nested backup directories; they are private from creation.
  Permission bits are set before the rename. The state `applied` is recorded only after the written bytes are verified,
  so that rollback never overwrites a later edit.
- **7.** The parser keeps whether any character of the delimiter was quoted (`<<'EOF'`, `<<E'OF'`, `<<\EOF`). In an
  expandable body only unescaped substitutions count; ordinary quotes there are text. `<<-`, several queued bodies and
  the PowerShell backtick escape are covered. H01 to H08 stay. The three installed self-test cases and their transcript stay.
- **8.** Names are checked relative to their own tree: the `INCLUDE` entries of the source, every entry of an installed
  copy or a backup, and the current copy that a rollback moves away. An intact 3.2.0
  installation passes a dry run and the upgrade; 4.0.0 then verifies; after a rollback the 3.2.0 verifier accepts the
  restored copy. The install and detect fixtures use the shipped policy and matcher.
- **9.** The first two path components are compared through `componentForms`, for draft targets and declared inputs, exact
  names, descendants and stream aliases included. Prepared diff and commit check again before a body is opened.
- **10.** The record is one fixed file in the run directory, outside `vault/files`. It holds the hash of the template that
  was read and of the staged copy. Prepare binds its digest in the plan whenever a template is staged; prepared
  diff and commit check that binding and both hashes before any write. Preview and prepare compare both hashes with the
  raw bytes on disk; a mismatch of the staged copy is `APPLY_TEMPLATE_STALE` too. A change after prepare stays exit 4. A merge that adds nothing
  while an older staged copy exists leads to the restart rule.
- **11.** The `.env*` rule is applied once, in the shared session policy of git-safe. A 3.2.0 project still runs its old
  reader until the update is committed, so `SKILL.md` keeps one coverage check for setup itself. When other shipped
  patterns are missing from the installed policy, setup reads history only for single, checked file paths.
- **13.** This applies to existing `reviewer` and `docs-sync` definitions that are replaced or merged, those of
  backend-standards included; unrelated agents are left untouched. The canonical loader line and tool-specific settings stay in the wrapper. A declined replacement is left untouched.

## Text and small fixes

- `SKILL.md`: the seven tools are copied to `.ai/.run/<id>/drafts/.ai/tools/`; without a Git repository, ask the user to
  run `git init`; a second active copy means one that the **same tool** can discover (`installConflicts`).
- Restart rule: when only a draft changed and the new prepare or its diff is refused, restart too.
- Exit 7: when another run is unresolved, release the lock of the current run, acquire the lock of the unresolved run
  and roll it back.
- `validate.mjs`: the scan row counts files really read and names the skipped number; no row about a Codex snippet that
  was never recorded. `blocks.mjs`: the missing-manifest message no longer names v2.
  Only the "not recorded" row goes: stale-record rows and detect's shared inspection stay.
- `upgrade.test.mjs` pins the measured, normalized SHA-256 of the 3.2.0 `data/secret-paths.json` in Base64 (the budget test
  forbids 64-character hex literals), compares it with the current file and asserts "shipped" with no policy draft.

## What this supersedes

In the frozen plan: the statements that `apply.mjs`, `lib.mjs`, git-safe, the guard and the runtime tools keep their
behaviour and bytes, the expectation that an update leaves every runtime record unchanged, the mutation count and the
size ceilings. That plan and all release notes up to 3.2.0 are not edited; the 4.0.0 notes and references are.

## Out of scope

`env` values in a settings diff; replacement of an edited managed block (`onlyAddsBlocks`); the accepted installer
races; any other finding.

## Acceptance

- Each executable change has tests that fail before it, for the refused case, the allowed neighbour and the boundary; and
  `mutate.mjs` gets one mutation per changed protection, so its count rises above 27. Changes 12 and 13 are
  instructions: the throwaway runs exercise them. Existing tests change only where this file changes the rule, and
  the tests lane lists them.
- The upgrade tests model a 3.2.0 project with old bytes of the changed runtime tools and matching `full` records. All
  seven members are staged; unedited ones are replaced and recorded without a question, an edited one still needs
  approval, and a second run changes nothing. `data/runtime-units.json` does not change.
- The changed scripts run once on Node 18, 20 and 22 where those versions are available; otherwise that is reported.
- An unmodified 3.2.0 install, its backup and a project installed by 3.2.0 still upgrade without a new question.
- `npm run test:ps`, `npm run check` and `mutate.mjs` pass. The size ceilings hold, or are raised with a reason.
- After the review: one agent-run fresh setup and one update from 3.2.0 on throwaway repositories, with a large
  ignored `node_modules`, an ignored key file and an uncommitted edit. After the plain update and its zero-diff rerun,
  the same repository gets a standalone reviewer with a shared rule, a tool setting and a conflicting rule (change 13).
