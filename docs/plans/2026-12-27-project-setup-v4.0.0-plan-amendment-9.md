# project-setup 4.0.0: amendment 9

Date: 2026-12-27. Status: frozen. Extends the 4.0.0 plan and its amendments 1 to 8. Paths are relative to `project-setup/`.
Source: the last evaluation of the final state, and a debate of three models on over-engineering. The owner approved the scope: remove
what is not needed, fix the confirmed defects with little code, and accept five rare cases as documented limits. On 2026-12-27 the owner also decided to remove the raw-Git guard and to allow normal Git (part C). Amendment 10 holds the
second part, the policy update that only adds. Both are implemented and released together; the text below describes the state after both.

## What this supersedes

- The 4.0.0 plan: the canary; the sandbox comments that ask for a canary run; the merge of user text into a managed block; the row-by-row matcher
  corpus in the git-safe tests; tests of instruction wording; a mutation for every new condition; its restrictions on the lock and the runtime tools
  as far as A2, A4 and A5 need.
- Every rule of the frozen plans that installs, checks or repairs the raw-Git guard, or forbids normal Git to the agents of a project: rc1-c6, and the parts of the 4.0.0 plan and its amendments that build on it.
- Amendment 6 A6.3 and the sentence on `--approve-user-content` in "Automatic `include`": amendment 10 removes the section, and with it the defect that the
  sentence lost its scope.
- Amendment 7 C2, for a manifest or policy that changed since prepare; Amendment 7 A5 stays.
- Amendment 8 stays: its counting rule and limits do not change.

## Part A: defects

1. **Drift of the manifest or the policy stops first.** In `scripts/apply.mjs`, the prepared review and commit compare the raw hashes of
   the policy and the manifest with the plan after the lock, lifecycle, approved-hash and structure checks of today, before the current policy is parsed or used to judge the plan, and before any other
   project file or draft is opened. Absence is `null`; the raw hash of a manifest or policy that cannot be parsed counts as it is. A difference is `APPLY_DRIFT`, exit 4, with
   one row for each of the two, the policy first (`inputDrift`, then `DRIFT.manifest`). Only when both are equal follow the check for a recorded but missing policy and the complete drift report.
   Structural validation includes exactly one policy input: a missing or repeated one stays `APPLY_PLAN_INVALID` before the comparison. Unsafe paths and I/O errors keep their codes.
2. **A policy that is not UTF-8.** `parseSecurityPolicy` in `assets/tools/security-policy.mjs` refuses text that contains U+FFFD with the
   existing `POLICY_JSON`. The loader, and so detect, validate, blocks, the settings merge and the renderer, then fail closed as for any malformed policy; `apply.mjs`,
   `git-safe` and `review-diff` already refuse such a file. `env-keys.mjs` loads its refusal sets before `keys` opens an existing template too, not only before `merge`. A policy that really holds
   U+FFFD is refused as well; no shipped policy does. A file that is replaced between two reads of one run is not covered.
3. **The review shows the bytes it checked.** The prepared review compares every target, draft and request file that it reads again with the bound hash before it decodes them, and
   renders those bytes. A difference, a removal included, is `APPLY_DRIFT`, exit 4, and no review text is printed.
4. **Lock owner.** `checkLock` in `scripts/apply.mjs` reads `owner.json` through `readInRepo`, as `scripts/lock.mjs` does. A refusal prints only the string values of
   `runId`, `host`, `agent`, `acquiredAt` and `heartbeatAt`. An owner that cannot be read safely counts as no owner.
5. **Missing `VERSION`.** `lock.mjs acquire` reads the version before it creates the lock directory. A missing or unreadable file gives one message, to
   install the skill again, without a stack trace: exit 3 in `acquire`, and `APPLY_SKILL_VERSION`, exit 3, in prepare and both reviews. Commit, rollback, status, release and the
   handling of a malformed version stay.
6. **Detect with a policy that cannot be used.** Only when `policyFailure` is set: the cause is the first entry in `warnings`, also with a usable manifest; the lists of tracked and present
   secret paths are empty, with one warning that they are unknown; the warning about each tracked file does not appear. The matcher stays deny-all.
   No policy and no record of one is no failure: the shipped protection and the normal lists stay.

## Part B: removals

1. **The canary.** `scripts/canary.mjs`, its test, section 4 of `references/security.md` and every instruction to run it go. The report
   and `references/security.md` say that setup does not verify the isolation of secret reads at run time. `references/codex.md` keeps the read-only profile
   as an owner's choice that setup neither adds nor verifies; the comments of `scripts/render-permissions.mjs` say the same.
   Its uses in the test runner of the root `package.json`, in the tests of apply and validate, in `tests/mutate.mjs` and in eval 10 go too. The list of historical installer files in
   `tests/install.test.mjs` stays. Older projects can hold such files, so the `.ai/.canary/` line of the ignore block, its exclusion in validate and the token rule stay.
2. **Alias check.** `scripts/apply.mjs`, from `asciiFold` to `isReservedTarget`, becomes one short rule. A target is
   refused when a component contains `:` or ends in a dot or a space; when it differs only by ASCII letter case
   from the policy, the settings, the manifest or a runtime target; or when it is the run folder, the lock or below them in any letter case. When
   the runtime catalog cannot be read, a target whose first two components are `.ai/tools` in any letter case, and that is not completely in lower case, is refused. Both callers, the sources and the declared inputs, keep their place in the order of checks and
   their codes. Names with `:` or a final dot or space are refused more widely than today; setup writes no such document.
3. **Tests that only pin prose** in `tests/budgets.test.mjs` go. What stays: the size limits, the reference check with its own cases, the runner check, the literal digests, the forbidden
   names, and text that a program or another agent matches exactly: the header lines and the verdict sentence of the review contract, the documented commands, the flags in
   `references/codex.md`, no `{{PROJECT_NAME}}` in the shipped agents, no `scripts/secret-scan.mjs`.
4. **Repeated tables.** In `tests/git-safe.test.mjs` the matcher and invalid-pattern tables keep A01, A02, A04, C01, B04, B07, B09, E05, E16 and G01, each for both policy collections. The complete tables stay
   in `tests/policy.test.mjs`; E16 stays false there for the single pattern and true in git-safe.
5. **Mutation table.** `tests/mutate.mjs` keeps one row for each distinct condition that, when broken, breaks one of the five protections
   (secret paths, approval, the user's text, no smaller protection, rollback). Rows for report fields, wording,
   the prose exemption of validate, installer messages and repeated variants go, and rows whose code or test changed are pointed to the new code or removed. About 100 to 150 rows are expected. The runner stays. A1 to A3 follow the same rule.
6. **Repeated instructions.** `SKILL.md`: the layout and command index that repeat a later step; the meaning of `<SKILL_DIR>`, the Node versions and how a script is called stay. `references/claude-code.md`:
   the old measurement goes to the release notes. No rule may go.
7. **Merging into a managed block.** For an edited or unrecorded block, setup offers "keep" or "take new". It shows the installed and the new text. With "take new", the
   exact lines of the user move outside the markers in the same draft, with their approval; when it is not clear which lines are the user's, the choice is "keep". Setup never merges user text into a managed block, and the
   rule that a kept block defers the whole file stays. `references/modes.md`, `references/docs-generation.md`, `references/state-and-apply.md` and `SKILL.md` follow, without code. The release notes tell owners of 3.x projects to check the
   blocks that were merged before; the matching entry leaves root `TODO.md`. The choices for a whole file (agents, wrappers) stay.

## Part C: normal Git

The guard is a parser for two shells that covers Claude only, fails open and has known gaps. git-safe stays: the reviewer and docs-sync agents build on its exact head, its bounded diff and its list of omitted paths.

1. **The guard goes.** `guard-raw-git.mjs`, `guard-raw-git-core.mjs`, `hooks-selftest.mjs`, their catalog entries and tests, the self-test and its fields in validate and the report, `canonicalHookAppend`, `hookGuardReviewed` and the
   approval exemption in `apply.mjs`, and the hook instructions go. No deny rule replaces it. The shape check of `hooks` in `scripts/schemas.mjs` and the reading of recorded hooks in `scripts/ownership.mjs` stay.
2. **A project that has the guard.** Setup neither changes nor removes what 3.x installed: the hook in the settings, its record and the three files. The guard keeps working there without the rest of setup. Detect names the installed files, and the release
   notes tell the owner how to remove them in their own commit: first the entry in `.claude/settings.json`, then the files, once a rollback of the update is no longer wanted.
   `readManifest` leaves the three file records out of what it returns. So the next manifest that is written has none, validate has no row for them, and nothing else in the manifest engine changes. The three paths join `WRITE_DENYLIST` and stay targets of the letter-case check of B2: a draft can never replace a guard that is still
   active. `mergeManagedHooks` and the hook request go; a recorded `hooks` field is kept as it is and not judged. `references/modes.md` skips the three files in the questions on drift, replacement and restoration.
3. **The instruction.** The `AGENTS.md` template says: normal Git may be used for diffs and history; never name a protected path in a Git command; when `TODO.md` or this file lists protected files in the Git history, or an incomplete check of it, read diffs and
   history only through git-safe. When `TODO.md` cannot be written, setup proposes that entry below the managed block of `AGENTS.md`; if that is declined too, the report says that the update is incomplete. The `CLAUDE.md` template loses the lines on the hook. The reviewer and docs-sync agents and their wrappers keep git-safe as it is. The rule for setup itself in `SKILL.md` stays, except for the check below.
4. **The history check in detect.** One call, through `gitNul`: `git --no-replace-objects -c log.showSignature=false log --all -c --root --no-renames --no-mailmap --diff-filter=A --name-only --format= -z`. It gives every path that a reachable commit ever added, merges included, and prints no
   content; empty records are ignored. (`rev-list --objects` was probed and misses a file whose content equals another file.) The protected names among them, without `.env.example` at the root, are `secrets.history`, sorted and unique, with one warning when there are any. A failed listing, or a
   shallow clone, is a warning that the history was not, or not completely, checked; it is never an empty list without a word. With a policy that cannot be used, A6 applies. The Phase 0 summary shows the names, and setup writes them, or that the check was incomplete, in `TODO.md`, "Security Concerns", as
   part of its plan, with the advice to rotate the secrets. They do not stop setup. A repository without a commit gives an empty list.

What this accepts, for the release notes: a protected file that is committed after setup, or that is on a branch under review, can be shown by normal Git until the next setup run; the reviewer agent still omits it. The check
sees names, not secrets in other files. Submodules and refs that were not fetched are not checked.

## Documented limits

Root `TODO.md` gets one line for each. The owner accepted them on 2026-12-27.

- A file that becomes protected during the seconds of a commit is still written.
- Rollback restores or removes a file that setup wrote, also when the owner protected it afterwards. It prints no content.
- A project pattern that covers the run folder does not stop the review from printing a draft.
- A duplicate key in `.claude/settings.json`: the last one counts, and the diff shows the lost line.
- `init` rewrites `.ai/.run/.gitignore`, which is setup's own file.

## Out of scope

One analysis for prepare, review and commit; the installer; the copy scan in detect; the TOML parser; `review-diff --out`; the
evals beyond what the changes make wrong.

## Acceptance

- Each defect of part A has a test that fails before and passes after; what is refused already keeps its regression test.
  - A1: with a read trap, a changed, added, removed and invalid manifest and policy, alone and together, in the prepared review and in commit, for a normal plan and a metadata-only plan; a first setup without either; other drift keeps its complete report. The older tests that expect another report follow.
  - A2: a Latin-1 policy with a non-ASCII pattern in every reader named above and in both commands of `env-keys.mjs`; the shipped and the 3.2.0 policy hold no U+FFFD. Before the change, the
    3.2.0 `security-policy.mjs` is saved with the other old tools in `tests/fixtures/3.2.0/tools/`, and the fixture installs it.
  - A3: a target, a draft and a request file that change or disappear between the check and the rendering.
  - A4: a linked owner file; extra and nested fields; a good commit keeps the owner's fields. A5: missing and unreadable, and a retry that gets the lock after the file is back.
  - A6: a damaged policy and a recorded missing one, each with a valid and an invalid manifest; no policy and no record.
- B2: the existing alias cases stay refused; upper-case control paths, names with a colon and with a final dot or space, the unreadable catalog; the targets of a new setup and an update stay accepted.
- C1: no name of the guard is left in the active scripts, instructions, evals and tests, except in the list of retired files, detect and the refusal of `--hooks-only`. Frozen plans, older release notes and changelog sections, fixtures and the historical installer list are not searched.
  The root test command loses `guard.test.mjs`; its assertions on hook records, metadata approval and protected inputs move to the remaining suites; tests that use a guard file for a protection that stays use `git-safe-core.mjs`; fixed inventories follow.
- C2: before the assets are deleted, the 3.2.0 guard files are saved in `tests/fixtures/3.2.0/tools/`, and the fixture builds a real 3.2.0 installation from them, independent of the new catalog. An update leaves the hook and its record as the same JSON values and the three files byte for byte, and its manifest has no
  record of the files; a second run changes nothing; the first run is then rolled back, with its journal kept, and every byte is the old one. Validate passes with the old and the new manifest, with the files present and deleted. A draft for a retired file is refused, also while the hook is active.
- C4: a protected file that was deleted, renamed, copied with equal content, added only on another branch, and added only in a merge commit; the root `.env.example`; an empty repository; a shallow clone; a failed listing; `log.showSignature` set; a replacement ref. No content is printed.
- The lane lists every deleted test and group of mutation rows with its reason. No test of a remaining protection goes.
- The instruction limits are set once, after both amendments; the sizes with amendment 9 alone are measured first, for the reductions that amendment 10 names. Each one becomes its measured size, and the limit of the plain run their sum with at most 100 bytes of room. `CHANGELOG.md`, `RELEASE-NOTES-4.0.0.md`, `README.md`, the evals, root `TODO.md` and
  `.ai/context/project-tree.md` follow.
- In the complete repository, on Windows and Linux with Node 22 and 24: `npm run check` and `npm run test:ps`; once, `node project-setup/tests/mutate.mjs`, with every row caught.
