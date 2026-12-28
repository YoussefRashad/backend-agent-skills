# project-setup 4.0.0: amendment 7

Date: 2026-12-27. Status: frozen. Extends the 4.0.0 plan and its amendments 1 to 6.
Source: three independent evaluations of the state after amendment 6. The owner approved the scope: remove and shorten, do not add
features. Paths are relative to `project-setup/`.

## Why

The three evaluations agree: the protection is good, the skill is too large. A person must approve a 148 KB review for an update
in which they edited nothing, so the approval is not a real one. Several steps serve features that setup no longer has. The
evaluations also found six defects that this amendment closes.

## What this supersedes

- Amendment 6 put a shorter update review, a smaller instruction set, the removal of the allow retirement and new guard parsing out of
  scope. The first three and change C5 are in scope now.
- Amendment 5, change 1: every `modify` keeps the diff against the installed text, runtime files included, and a rendered agent shows
  the line with the project name. Part B replaces both. Amendment 2's preview that can be rebuilt from the output now names the files that hold
  the complete values.
- The 4.0.0 plan: the workflow sequence appears once in `SKILL.md` (the numbered phases replace the diagram), and approval, rollback and
  guard behaviour stay as they are (C1 and C5 change two of them).
- The 4.0.0 plan allows synthetic fixtures only. The size test may use the text of the 3.2.0 agents and changed tools as checked-in fixture files;
  no test reads Git history, and a file that did not change since 3.2.0 is taken from the current source.
- Every rule of the 4.0.0 plan and its amendments that requires `--allow-file`, `--retire-allow-file`, the subagent model step,
  `secret-scan.mjs`, the six fixed sentences of a partial agent layer, or the complete evidence in the printed review.

## Part A: removals

1. **Allow retirement.** `scripts/merge-claude-settings.mjs` loses `--retire-allow-file`, `--allow-file`, their selection, staging and
   order-guard code and the `ALLOW_STAGE_*`, `ALLOW_BROAD`, `ALLOW_REPO_CODE` and `ALLOW_NEW` codes. Both flags are refused as a usage error
   before any write, never ignored.
   - The refusal covers both spellings (`--flag value`, `--flag=value`): the shared parser ignores unknown flags.
   - Setup neither adds nor removes a shared allow. Detect and validate classify them as today, so a recorded broad allow that is present
     still fails validate. The recorded allows and allow omissions of older manifests stay valid and unchanged in the record.
   - The owner removes an unwanted allow by hand. A recorded allow that the owner removed is never put back, and it blocks neither
     merge, prepare, commit nor validate.
   - A run of an older version with a staged retirement is finished or cleaned up with that version; the release notes say so.
     A new run never reads its request files.
   - The step leaves `SKILL.md` (Phase 0 step 8 and the summary included), `references/claude-code.md` and `references/report.md`.
2. **Subagent model step.** The consent question, the step and the report line go. Setup never touches `env`. The masking of `env`
   values in the review and the rule to name changed `env` keys stay.
3. **`scripts/secret-scan.mjs`** goes, with the gitleaks version in detect, its section, its report row, its tests and the sentence about it in
   the `$comment` of `data/secret-paths.json`. The report claims nothing about secret content. The rule "never write no secrets" stays. The
   list of the files that older releases installed keeps the name, and the linked-entrypoint test moves to another script. The 3.2.0 fixtures and constants keep the old text.
4. **`segmentsIntersect`** in `scripts/globs.mjs` goes; only tests used it. The Unicode and overlap assertions beside it stay.
5. **Instructions** (no rule is lost that is not named here):
   - `SKILL.md`: the workflow diagram goes; the numbered phases hold the order.
   - `references/docs-generation.md`, "Partial agent layer": only the six fixed sentences go. In the same two places, one free sentence
     names each agent that does not load its canonical definition, as an incomplete update. Everything else there stays, also
     that a difference only in Codex leaves the `claude` block unchanged.
   - `references/codex.md`, "Review-lane launcher prerequisite": shortened to its MUST rules. It stays there, because the
     installer leaves the README out.
   - `references/claude-code.md`: the root-start rule that repeats `SKILL.md` becomes one sentence. The worktree rule stays.

## Part B: a review that a person can read

`scripts/apply.mjs` changes only what `diff` prints, before and after prepare. The checks, `plan.json`, the plan hash, the approvals and
the exit codes stay.

1. **Unedited shipped files.** A `modify` is shown like a new shipped file today (the draft against its source in the skill, `diff: null` when
   equal) only when the replaced text is proven to be shipped text:
   - a runtime tool whose installed file matches the hash of its `full` record, because setup never installs other bytes there;
   - `.ai/agents/reviewer.md` or `docs-sync.md` with a matching `full` record whose normalized text is a known shipped text: the current source,
     or one of two constants, the hashes of the 3.2.0 files. For 3.2.0 the project name in its one fixed line is put back to
     `{{PROJECT_NAME}}` first, and the note prints that installed line, because a user can have added text in it. A matching record alone is no proof: a forgotten `merged` request records the user's lines as `full`.

   The note gives the recorded version, the source, the number of lines added and removed against the installed file, and the sha256 that
   commit writes. In every other case the complete diff stays: an edited, unknown or unrecorded text, another ownership,
   wrappers, blocks, settings, policy, every project document. The prepared review reads the bound manifest for this.
2. **Canonical agents without a project name.** `assets/agents/*.md` lose `{{PROJECT_NAME}}` and are copied byte for byte, without reading
   them, like the runtime tools. The rules for edited installed agents stay.
3. **Security evidence.** The printed `security` holds: the baseline and its hash, the source schema, the number of unchanged entries, every
   entry that is not unchanged, the coverage rows, the added, already covered, held-back, conflicting and ownership-dropped denies,
   the numbers of already present and retained denies, and the hash of the Codex snippet. The rest (the rendered controls, the tool-unit
   rows, the decision choices) is no longer printed; `files` names each tool that changes.
4. **Metadata.** One rule for `patterns` and `permissions.deny` below `managed`, in `metadataRequests` and `metadataOps`: a list that equals the
   installed record, or only appends to it, is printed as its count plus the appended entries; no installed list counts as an empty
   one. Any other change prints both lists completely. Every other field stays complete.

`references/state-and-apply.md` replaces its sentence about new shipped files with what a short entry means and where the full text is:
the installed file, the draft and the skill's source; `managed-keys.json` or `plan.json`; `migrate-security-paths.mjs report`.

## Part C: defects

1. **Allow and exception entries in a settings draft.** For a `create` and a `modify` of `.claude/settings.json`: any change of
   `permissions.allow`, and an added deny that is a negation (starts with `!`, or has `!` directly after the tool's opening parenthesis and optional spaces),
   needs `--approve-user-content` with its own reason, also when another reason applies. For these two reasons only, a created file is
   compared with an empty one. Appended ordinary denies and the managed hook stay exempt; malformed values are judged as today.
2. **Recorded policy is missing.** One shared decision in `scripts/lib.mjs`: `.ai/security-paths.json` is absent and the manifest is a JSON
   object whose `files` names it, whatever else is wrong with that manifest. Then `loadEffectivePolicy` throws `POLICY_IO`, and `readState` of
   `migrate-security-paths.mjs`, which reads the policy itself, fails the same way before `stage` opens its decisions file; `loadRefusalSets` of `env-keys.mjs` fails with its
   `ENV_POLICY_IO`. So detect, validate, blocks,
   the settings merge, the migration, the environment template step and the renderer fail closed before they read a project body. When the
   installed policy is absent, validate calls `loadEffectivePolicy(root)`, not `null`, and routes `POLICY_IO` through `policyIo()` before it computes
   `protectionUnknown`. No manifest, no record or a manifest that is not JSON: as today. The codes of `apply.mjs` stay.
3. **Prose is not a secret** (`scripts/validate.mjs`, `assigned-secret`). `Password: required, at least 12 characters.` and
   `Webhook secret: configured per vendor` fail validate today. Not reported any more: after a colon and a space, an unquoted word (letters and
   hyphens, lower case after its first letter, judged case-sensitively), optionally one `,`, `.` or `;`, and then a space and a letter. Everything
   else is reported as today: `=`, no space, quotes, digits, symbols, mixed case, and a word or a word with punctuation at the end of the line.
4. **Other Codex agents.** The canonical-prompt requirement applies to `.codex/agents/reviewer.toml` and `docs_sync.toml` only. Another agent
   file fails it only when the first reference that the existing matcher finds does not exist, as Claude agents do today. The syntax, schema and
   sandbox checks stay for all.
5. **`git fetch -p` and `git pull -p`** (`assets/tools/guard-raw-git-core.mjs`): the option `-p` after exactly `fetch` or `pull` (lower case) and before `--` means
   prune and is allowed. `--patch`, `-p` before the subcommand or with any other subcommand, and an alias stay blocked. The
   sentence about it in `references/claude-code.md` follows.
6. **Snippet text.** `render-permissions.mjs` prints "project-setup" instead of "project-setup v3" in its three places. A recorded older
   hash is then reported as stale, as today, and the snippet is printed and reviewed again.

The evaluations also reported that rollback removes a directory that was empty before the run. This stays: without it, a rolled-back
setup is detected as an existing one. Git does not track empty directories. `references/state-and-apply.md` or the release notes say so.

## Size limits

New ceilings in `tests/budgets.test.mjs`, in bytes: `SKILL.md` 16,700; `claude-code.md` 11,250; `codex.md` 6,450; `docs-generation.md` 13,000;
`security.md` 8,550; `report.md` 3,100; the plain run 75,300. The others stay. Where the named cuts are not enough, wording may be
tightened, but no rule may go. The freed room is not filled with other text.

## Out of scope

The environment-template step (the owner keeps it), one analysis path in `apply.mjs`, a simpler policy migration, fewer modes, a redesign of the evals, the installer,
other guard parsing, new secret patterns. The implement lane records these in root `TODO.md`, with: a real multi-line value in
`.env.example` can show the end of a line as a name; `review-diff` and `grep` over the whole repository refuse from about 150 tracked protected
files on; `status` and `rollback` give a stack trace for a damaged journal; `cleanup` does not check the lock. It deletes the
entries that this amendment resolves, and updates `CHANGELOG.md`, `RELEASE-NOTES-4.0.0.md`, `README.md` and the evals.

## Acceptance

- Every changed behaviour of parts A, B and C has tests that fail before and pass after. Tests of removed code go, and no test of a remaining
  protection goes with them: the lane lists every deleted test with its reason.
- A1: both flags refused with nothing written; manifests of 3.2.0 with managed allows and omissions through update, commit and validate, with the
  allow present and removed by hand; the recorded allows and allow omissions unchanged.
- B: a complete update from an unedited 3.2.0 fixture prints at most 50,000 bytes of UTF-8 output in each of the two reviews; the fixture
  holds the real 3.2.0 agents and tools and stages every file of a normal update. With one edited line in a runtime
  tool, an agent, a wrapper and a managed block, that line is in the output. An agent whose approved merge was recorded
  as `full` shows the complete diff, and so does a record with another hash or ownership. A 3.2.0 agent with an instruction added in the project-name line shows that line. Every entry that this run adds, removes,
  reorders, omits, holds back or reports as a conflict is in the output by name. The review before prepare leaves
  `plan.json` absent, the one after it leaves its bytes and hash unchanged.
- C1: allow added, removed, reordered, in a created and a changed file; both negation forms; an ordinary deny; the approval reason beside another
  one. C2: with a read trap, no project body is opened in any consumer: a nested instruction file and settings that only the project policy
  protects, a deletion between detect and a merge, `report` and `stage` of the migration, a manifest of a newer version, an invalid one that names the policy; no record. C3: each
  exempt and each reported form above, also an exempt word followed by a reported value on the same line. C4: an own agent without a reference, with a good and with a broken one; both shipped names
  without one. C5: both commands, `--prune`, options before and after, `FETCH`, `git -p fetch`, after `--`, `--patch`, `log -p`, `add -p`, `stash -p`, an alias.
- New mutations for each new condition; mutations of removed code go. All are caught.
- `npm run check` and `npm run test:ps` pass on Windows and on Linux with Node 22 and 24. A live update from an unedited 3.2.0 project and a live
  fresh setup on throwaway repositories, with the review sizes in the release notes.
