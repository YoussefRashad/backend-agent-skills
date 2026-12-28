# Plan: project-setup 4.0.0 (slim release)

## Context

The evaluation scored `project-setup` 3.3.0 (uncommitted working tree on top of 3.2.0, HEAD 7fe4017) at 5/10. The safety core is sound, but the skill carries about three times the text, tests and mechanism a five-person team needs. The owner decided to apply every recommendation as one release, 4.0.0, then run the evaluation again.

Every line number below was re-read in the working tree on 2026-12-26. Lines shift after the first edit, so the implementing lane locates by the quoted name, not the number. Where I did not re-read a range, the text names the section heading instead.

"Skill Phase 0" means the skill's own first approval step in a target project, not a phase of this plan.

## Goal

Ship 4.0.0 with the same protections, about half the instruction text, one test suite that runs on HEAD in CI, and no v1/v2 migration, docs-sync gate, doctor, doc-claims, optional-settings stager or release builder.

## Scope

- `project-setup/**`.
- Repository docs: `README.md`, `USAGE.md`, `TODO.md`, `CLAUDE.md`, `.ai/context/project-tree.md`, `.ai/context/working-notes.md` (only if it names removed files), `.ai/decisions/` (ADR-007 and its index), `.github/workflows/ci.yml`, `package.json`.
- `.prettierignore`: comment text only (Phase 5).

## Out of scope

- `backend-standards/**` (including `references/02`), `toolchain-config/**`, `pr-review`, `audit`.
- Any change to the `apply.mjs` journal, rollback, lock or approval gates.
- Manifest schema (stays 3).
- Any behaviour change in `git-safe-core.mjs`, `guard-raw-git-core.mjs`, `security-policy.mjs`, `review-diff.mjs` or `merge-claude-settings.mjs`.
- The `.prettierignore` exclusion of `project-setup/` (it stays for 4.0.0).
- Frozen plans in `docs/plans/` and the release notes 2.0.0 to 3.2.0, which stay unedited even where they name retired tests.
- No new script, flag, state or feature beyond what is written here.

## Supersedes

- `docs/plans/2026-12-25-project-setup-v3.3.0-plan.md` stays unedited. This plan supersedes its docs-sync gate, `stage-optional-settings.mjs`, `doc-claims.mjs`, line-level wrapper update, the `release-3.3.0` / `v330` gates, `run-320-view.mjs` and the 3.3.0 release bookkeeping.
- It keeps that plan's wording fixes, review base, majors-only versions, citation and count rules, and the kept-managed-block rule.
- The orchestrator saves this plan as `docs/plans/2026-12-26-project-setup-v4.0.0-plan.md`.

## Source facts that shape the work

1. **"Schema 2" means two things.**
   - Manifest schema 2 is v2 and goes (`ownership.mjs:177-185`, `detect.mjs:111`, `validate.mjs:310` and `:532`, `apply.mjs:710`).
   - Policy schema 2 is the current resolved format and stays (`migrate-security-paths.mjs:238`, `validate.mjs:456`).
   - Nothing is deleted by the name "schema-2".
2. **The reader already has a code for an unsupported manifest.**
   - `readManifest` throws `MANIFEST_SCHEMA` with an `issues` array (`ownership.mjs:177`); `schemas.mjs:54` registers the code.
   - `detect.mjs:110`, `apply.mjs:431-433` and `validate.mjs:304-305` already consume it. No new code is needed.
   - Detect turns any `issues` into status `invalid` (`detect.mjs:111`, mode branch at `:434-436`), so the `unsupported` mode needs an explicit test placed before that.
   - The only manifest schemas that ever existed are 2 and 3 (`ownership.mjs:177`). 3.2.0 itself refuses every other value, so "upgrade with 3.2.0 first" is a true instruction for schema 2 only.
3. **`data/secret-paths-v2.0.0.json` is a required input.** It is read by `migrate-security-paths.mjs:41,98,109-110,353-358`, `apply.mjs:902-908`, `detect.mjs:180` and `validate.mjs:127-133`. All four change together.
4. **The backend-standards mapping has no script code.** The one script it touches is `validate.mjs:373-380`, which fails any backticked `.ai/…`, `docs/…`, `.claude/…` or `.codex/…` path that does not exist, in the instruction files and `.ai/agents/*.md`.
5. **git-safe's own errors state the grammar and the narrowing.**
   - `GIT_SAFE_ARGUMENT` prints the supported form, plus "one path per call" for `cat` and "ERE" for `grep` (`git-safe-core.mjs:30-38,74-78`).
   - `GIT_SAFE_LIMIT` prints per-command narrowing guidance (`:39-46,80-81`); the bound is 1,048,576 bytes (`:24`).
   - `GIT_SAFE_OWNERSHIP` prints the fix (`:56`).
   - The correction policy (which codes may be retried, how often, never `--out`) is not in the tool and stays in the agents.
6. **A `merged` file without managed markers gets no approval demand** (`apply.mjs:372-373`). Pointer documents, `*.project.md` files, ordinary living documents and `TODO.md` are all in that class.
7. **A settings draft that changes any non-`permissions` key needs approval when settings exist** (`apply.mjs:332-336`). That is the only script enforcement for the `env` key.
8. **The deny merge reports two conflict forms** (`merge-claude-settings.mjs:99-102,107-110`): a rule that would cancel a user exception, and an already-present rule carved by a later negation (`carvedBy`).
   - Both appear in `security.deny.conflicts` of `apply.mjs diff`, unprepared and prepared (`apply.mjs:992,1393,1409`).
   - Both stay listed after an explicit decision. The first is pushed before the override is tested (`:100-103`), so an approved override adds the rule and still reports the conflict. The second has no decision input at all.
   - Only a rule that is not overridden reaches `heldBack` (`:101`, `migrate-security-paths.mjs:473`).
   - So "no conflict" can never be a condition for finishing an explicitly decided run.
9. **A fresh policy baseline has no installed list** (`migrate-security-paths.mjs:105-115`) and emits no `policy-managed` row (`:303-312`).
10. **In `install.mjs` the rollback branch (203-251) runs before the dry-run return (279)**, and `canonical()` (45-49) falls back to the lexical path when resolution fails.
11. **`.backend-standards.json` cannot be a transaction input.** `declaredInputRefusal` (`apply.mjs:542-548`) refuses any path outside `WRITE_ALLOWLIST` (`lib.mjs:15-26`), which does not hold it. Commit rechecks only bound inputs (`apply.mjs:1277-1280`).

## Phases

Order: (1) new suite, (2) cuts and old tests, (3) text, (4) code, (5) release.

- Each phase ends with `npm run check` and the new suite green.
- Tests lane and implement lane never edit the same file in one phase.
- Git stays with the orchestrator.
- **[S]** marks a step for the owner's line-by-line review.

### Phase 1 — New suite, green on the current tree, beside the old files (tests lane)

Nothing is deleted in this phase. The tests lane also adds the `test:ps` script and the CI job.

**Runner**
- `node:test` and `node:assert/strict`, zero dependencies.
- Run by an explicit file list, never a directory or a glob: `node --test project-setup/tests/policy.test.mjs …`. A directory argument is not safe on Node 24, and a glob would pick up the old suites while they exist.
- Root script `test:ps` holds the same list. A missing listed file makes Node fail.

**Helper `tests/helpers/fixture.mjs`**
- Every fixture is a temp directory.
- Full isolation, as in `tests/v320.test.mjs` and not as in `run-tests.mjs`: `HOME`, `USERPROFILE`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `GIT_CONFIG_GLOBAL` point inside the fixture root, `GIT_CONFIG_NOSYSTEM=1`, no inherited `GIT_*`.
- `prepare()` is strict and never retries with approval. `prepareApproved(paths)` is a separate, explicit call.
- `migrationInput()` builds the policy migration input in one place.
- Fixtures are small synthetic schema-3 projects built in code, with records and hashes computed at run time. Nothing is read from an old commit, a view builder or `data/v2.0.0`.
- The one retained file fixture is `tests/fixtures/v320-policy-3.1.0.json`.
- **Corpus rule.** Several ported cases take their inputs from separate JSON corpora: `security-policy-corpus.json` (C1), `git-safe-cases.json` (C4), `review-diff-cases.json` (C5), `guard-raw-git-cases.json` (C6), `allow-cases.json` (C7) and `toml-corpus.json` (run-tests R16). Keeping the case name does not keep the coverage.
  - Each behavioural row is rebuilt in code. A literal table in the new test file counts, row for row.
  - Before Phase 2, the tests lane hands over a list in its report: every behavioural row of each corpus and the new case that covers it. Historical snapshot rows and prose-only rows may go, and the list names them as dropped.
  - The same rule applies to any other corpus a ported case turns out to read.
  - A behavioural row is never dropped to meet the test size cap.
- No 64-hex literal appears in any new test file.
- Tests assert script behaviour only: exit code, JSON fields, files written or not written.
- Historical snapshot assertions are removed from every ported case; the behaviour is kept.

**Files and sources** (case IDs from the survey)

| New file | Take from |
|---|---|
| `policy.test.mjs` | C1: all 12, including `R78/C1/legacy-adapter` (policy schema 1, still live). C3: `R44`, `R74`, `R81`, `R82`, `Q4`, `V2/C3/recovery`, `R78/C3/migration`, `R78/C3/replacement-coverage`. C12: `R47 policy-preservation`, `R80 policy-gates`. Prior-default digest: the report's `baselineSha256` for the retained fixture equals the hash computed from that file, plus the prior-list equality check. Migration integration with both deny-conflict forms of source fact 8 visible in `security.deny.conflicts`, plus one run whose decisions set `overrideUserExceptions: true`: the rule is added and the conflict is still listed. |
| `apply.test.mjs` | C2: all 14, including `R80/C2/input-binding`. run-tests: R02, R03a, R03b, R04a, R04b, R07, R08, R13a-c, R18, R19, R20, R24, R26, R27a-d, R38, lock contention, write-scope rejection, backup-leaf links. C12: `R80 runtime-unit`. Decisions file changed after prepare → commit refuses (`apply.mjs:1291-1293`). New: the three cases named in mutation rows P9, P15 and P21. |
| `git-safe.test.mjs` | C4: all 17, rebuilt on synthetic inputs. C5: all 18. C17: `head`, `ownership`. C16: `R42 grep`. run-tests: R01, R33. |
| `guard.test.mjs` | C6: its 11 behaviour cases (`R50/C6/documentation` has no behaviour to keep). C12: `R51 config-env`. |
| `settings.test.mjs` | C7: classifier, ownership, discovery, refusal, inventory, retirement, preservation, reconciliation, binding-rollback. run-tests: R09, R17, R30. Held-back deny for a user exception, and an already-present carved rule. |
| `env-keys.test.mjs` | C9: all except `instructions`. run-tests: R34, R35. |
| `validate.test.mjs` | C10: R46, R49, R53, R73, both R79, R82, `discovery`, `run-inventory`. run-tests: R10, R16. Entrypoint inventory (`V2/C12/entrypoints`) rebuilt as a fixed list of the scripts that survive 4.0.0, checked one by one. |
| `detect.test.mjs` | run-tests: R21, R31, R36, R37, and R39/R40 (override precedence and invalid override values). Installer-backup detection as it is today. |
| `install.test.mjs` | run-tests: R05, R06, R06b, R11, R14a, R14b, R25, R28. |
| `canary.test.mjs` | run-tests: R12, R32. |
| `upgrade.test.mjs` | New synthetic fixtures; see "Upgrade matrix". Expected version is read from `VERSION`; expected template and agent text is read from the shipped assets at run time. |

**Settings `env` cases** (what `apply.mjs:332-336` enforces, nothing more)
- Settings present, draft adds only `env.CLAUDE_CODE_SUBAGENT_MODEL` → `APPLY_APPROVAL_REQUIRED`.
- Settings absent, same draft → no approval demanded.
- Draft changes or removes an existing `env` value → approval required.

**Policy failure cases, with their fixture qualifiers**
- `MIGRATION_REQUIRED`: a changed policy-schema-2 draft, no decisions, and a catalog runtime target installed or staged (`apply.mjs:847-852`).
- Projection refusal: a draft that differs from the resolved projection.
- `APPLY_POLICY_REGRESSION`: a draft that loses a `projectPatterns` entry, on a fixture with **no** runtime consumer (otherwise `MIGRATION_REQUIRED` fires first), or through the bound-plan commit case.

**Currently failing behaviour cases are fix-ported, not dropped**
- `R47/C3/project-controls`, `R48/C3/project-moves`, `R78/C3/baseline`, `R52/C3/user-denies`, `R85/C3/retained-denies`.
- `R80/C3/snapshot`, `R80/C3/tool-unit`, `R80/C3/manifest-after`, `R97/C3/environment-controls`.
- `R85/C7/staging`, `R85/C7/transaction`, `R81/C10/baseline`, `R15`, `R29`, `V2/C12/entrypoints`, `R41/C16/cat`.
- For each, the tests lane first states why it fails on HEAD. A stale expectation is updated. A real defect is a stop and a report; the case is never weakened.

**Not ported**
- C8, C13, C14, C15, the C16 and C17 instruction/release/contract cases, C11a, C11b, C18.
- `release-3.1`, `release-3.2.0`, `release-3.3.0`, the `v320` and `v330` prose rows, `bs-doc-map.test.mjs`.
- Every `*/module-contract`, `*/contracts`, `RC1/*`, `A5-templates/*` case.
- `N8-doctor/*`, `V2/C10/schema2`, R22, R23a/b.
- The gate, doc-claims and optional-settings blocks.

**Phase 1 cases that a later phase changes**

| Case | Changed in | By | What changes |
|---|---|---|---|
| Every policy case, through `migrationInput()` | 4a | tests lane | the two baseline input fields go |
| `R78/C3/baseline` and any case expecting baseline `v2.0.0` | 4a | tests lane | such a record is now `unknown` |
| `R79/C2/manifest-schema` (today it accepts schema 2, checks its detached legacy copy and types a present `mode` and `sourceCommit`; `c2.test.mjs:1126-1136`) | 4a | tests lane | every schema-2 assertion becomes the refusal with the exact message; the schema-3 assertions, including the three result keys, stay |
| `detect.test.mjs` installer-backup warning | 4b | tests lane | warning text names the new directory |
| Any detect case expecting `migrate-v1` or `needs update` | 4a | tests lane | `adopt` / `unsupported` |
| `install.test.mjs` R05, R11, R14a/b, R25, R28 | 4b | tests lane | backup-location assertions |
| `install.test.mjs` R06b (today it looks for `.project-setup.bak-unversioned-*` in the skills directory; `run-tests.mjs:263`) | 4b | tests lane | it looks in the new backup directory, and asserts the skills directory holds no backup |
| `upgrade.test.mjs` | 4a | tests lane | adds the schema-2 stop through three CLIs |
| `validate.test.mjs` | 3 | tests lane | adds the `reference-exists` fixtures |
| `budgets.test.mjs` (new in 3) | 5 | tests lane | README joins the reference check; final forbidden-name expression switched on |
| Mutation rows on `install.mjs` and `apply.mjs` | 4 | tests lane | search text re-pinned, table rerun |

No Phase 1 case depends on a file Phase 2 deletes: the 3.3.0 gate file in the upgrade fixture is a placeholder written by the test, and corpus inputs are already in code.

**Mutation proof** — `tests/mutate.mjs`, not in CI
- Kept only if it stays under about 200 lines. Otherwise the tests lane applies the mutations by hand and records the table in the release notes.
- A mutation counts only when all three hold:
  1. The named test passes on the unmutated copy.
  2. The search text matches exactly once and exactly one replacement is applied.
  3. The named test, selected with `--test-name-pattern`, is the one that fails.

| # | Protected behaviour | Case | Mutation |
|---|---|---|---|
| P1 | Secret path refused as script input | env-keys R34/R35 | `isSecretPath` returns false |
| P2 | git-safe omits protected paths, also in history | git-safe R41, R43 | drop the exclude list |
| P3 | Object forms and `-L` blocked | git-safe R01, R33 | accept `rev:path` |
| P4 | Results over 1 MiB refused whole | git-safe R76 | raise the limit constant |
| P5 | Raw Git blocked at every command position | guard R50 | parser returns after the first command |
| P6 | Alias and `--config-env` cannot bypass | guard R51, R84 | remove the alias check |
| P7 | User content outside blocks needs approval | apply R07, R29 | `onlyAddsBlocks` returns null |
| P8 | Unrelated broad approval refused | apply R29/C2 | skip `APPLY_APPROVAL_UNRELATED` |
| P9 | Commit refuses a changed declared transaction input | `R80/C2/input-binding`: change an ordinary non-drafted declared input after prepare | suppress its input-hash mismatch at `apply.mjs:1277-1280` |
| P10 | Policy regression refused | policy: the `projectPatterns` case above | `checkPolicyRegression` returns early (`apply.mjs:880-899`) |
| P11 | Runtime unit must be the reviewed bytes | apply R80 runtime-unit | `trusted()` returns true |
| P12 | Managed deny never cancels a user exception silently | settings R09, R17 | append held-back rules |
| P13 | No new managed allows | settings R54 | accept a nonempty `--allow-file` |
| P14 | Existing settings `env` change needs approval | apply, new | skip non-`permissions` keys in `settingsPreserved` (`apply.mjs:336`) |
| P15 | A linked run directory is refused even when its destination is inside the repository | new direct `secureDir` case with an in-repository directory link | replace the segment's `lstatSync` with `statSync` at `lib.mjs:321` |
| P16 | Rollback never overwrites a later user edit | apply R04a, R24 | skip the `ours` check (`apply.mjs:1665-1670`), not backup integrity |
| P17 | Vault targets env templates only | apply R08, env-keys R97 | allow any vault target |
| P18 | Installer changes nothing when one target is blocked | install R05, R14b, R25 | skip the blocked exit (`install.mjs:278`) |
| P19 | Hook self-test evidence required | validate R73 | accept any stdout |
| P20 | Bytes outside managed markers preserved | upgrade | `blocks.mjs upsert` rewrites the whole file |
| P21 | Commit independently refuses an out-of-scope operation | a structurally valid, hash-approved synthetic plan with a bound out-of-scope content operation | skip the commit-only `refusePlanOps(plan, 'prepare')` at `apply.mjs:1568` |

R02 and the external-link cases (R03b, R13a-c) stay as ordinary regression tests.

**CI**
- Add job `project-setup tests` to `.github/workflows/ci.yml`: matrix `ubuntu-latest` and `windows-latest` × Node 22 and 24, `npm run test:ps`, `timeout-minutes: 15`.

**Check:** the new suite is green on Windows on the unchanged tree; the mutation table is 21 of 21 under the three conditions; the corpus list is handed over; the old suites are untouched.

### Phase 2 — Cuts and old tests, together (implement lane)

The old tests and the features they pin leave in the same change.

**Delete: features**
- `assets/tools/docs-sync-gate.mjs`.
- `scripts/stage-optional-settings.mjs`, `scripts/doc-claims.mjs`, `scripts/doctor.mjs`.
- `RELEASE-NOTES-3.3.0.md`.
- Confirm `data/runtime-units.json` does not list the gate; if it does, stop and report.

**Delete: tests**
- `tests/c1…c18.test.mjs`, `rc1-cases.mjs`, `run-tests.mjs`, `run-component-tests.mjs`, `accept-rc1.mjs`.
- `release-3.1.test.mjs`, `release-3.2.0.test.mjs`, `release-3.3.0.test.mjs`, `v320.test.mjs`, `v330.test.mjs`, `bs-doc-map.test.mjs`.
- `run-310-view.mjs`, `run-320-view.mjs`.
- `tests/helpers/*` except `fixture.mjs`.
- `tests/REVIEW-*.md` and everything now in `tests/live/`.
- Every fixture the new suite does not import, including `tests/fixtures/v330/`. A corpus named in the Phase 1 corpus rule is deleted only when the tests lane's row list for it is complete; without the list this step stops.

**Change, only as far as needed to remove the cut features** (the rewrite is Phase 3)
- `SKILL.md`: the gate sentence in rule 9, the script rows, the sequence lines, the doc-claims step, Phase 1 step 6, the exit-4 gate exception, the doc-claims rerun and the doctor paragraph.
- `references/claude.md`: the section "Docs-sync gate" (from line 198 to "Installed self-test") and every other gate mention.
- `references/security.md`: §6 "Doctor diagnostics" and the doctor mention in §5.
- `references/report.md`: "Doctor diagnostics" and the gate and doc-claims lines in "Capability report".
- `references/docs-generation.md`: the gate and doc-claims mentions; in "Citations, counts and package claims" only the script mention goes, the rules stay.
- `references/codex.md`: the gate and doctor mention in "Review-lane launcher prerequisite".
- `assets/templates/AGENTS.md:76`: the sentence "In Claude Code an optional hook checks this…".
- `evals/evals.json`: every gate, doc-claims and optional-staging eval (40, 42) and assertion.
- `project-setup/README.md` and script comments: every mention the check below finds. The README's other stale references (deleted tests, release notes, migration files) wait for its Phase 5 rewrite.

**[S] Subagent model, text only**, in the settings section of `references/claude.md` (three rules)
1. With the owner's consent in skill Phase 0, add `env.CLAUDE_CODE_SUBAGENT_MODEL: "opus"` to the settings draft when the key is absent. Never change an existing value. Make this the last settings step before `prepare`.
2. If the installed settings change after the draft was made, start a fresh run id. Do not reuse the draft.
3. When relaying a settings diff, name every `env` key that is added, removed or changed, with values masked.

No script enforces these beyond the approval at `apply.mjs:332-336`.

**Check:** `npm run test:ps` green; `npm run check`; a search of `project-setup/{SKILL.md,references,assets,scripts,install,evals,README.md}` for `docs-sync-gate|doc-claims|stage-optional|doctor` finds nothing.

### Phase 3 — Text (implement lane; tests lane adds `budgets.test.mjs` and the `validate` fixtures)

- Every ceiling is LF-normalized bytes. Each file gets its cuts, then a compression pass.
- The ceiling is the measured size rounded up to the next 500 B and may not exceed the cap in the budget table.
- The text written here describes the Phase 4 behaviour (`unsupported` mode, no `migrate-v1`, new backup directory). Text and code agree only after Phase 4; nothing is released in between.
- This phase also removes, from `SKILL.md`, `references/`, `assets/`, `scripts/`, `install/` and `evals/`, every reference to a file that Phase 2 or this phase deleted or renamed. The 3g reference check is the proof.

**3a. References**

| File | Action |
|---|---|
| `references/claude.md` → `references/claude-code.md` | Rename (also stops the Windows nested-`CLAUDE.md` double load). Drop "Host behavior: measured scope and remaining checks" and "rc.3 host observations"; their facts move to RELEASE-NOTES-4.0.0 "Measured scope". Drop "Retiring v1", keeping four lines titled "Two active copies" and the installer-backup note rewritten for Phase 4b: move a legacy backup with its `.meta.json` to the directory detect names; rollback reads it there. Keep permission semantics, the sandbox table, hooks and self-test. The raw-Git hook known gaps move here from the skill README and replace the sentence "Known gaps are listed in the skill README". |
| `references/codex.md` | Drop "Live operation notes", "Host measurements" and "rc.3 host observations" (lines 116-191). Keep two rules from "Live operation notes": use `--no-daemon` for a long `CODEX_HOME` and never copy `CODEX_HOME` (it duplicates credentials); and judge a spawned custom agent by its thread name. Keep "Git ownership in the Codex Windows sandbox" as the single copy. Keep "Read-only reviewer". |
| Manifest-schema-2 and v1 clauses | Remove them where no other row does: `state-and-apply.md:46-47` ("needs update"), `security.md:15`, `codex.md:38,41` ("installed v2 baseline difference"), `report.md:27` ("needs-update info"), `modes.md:4` ("`adopt` over `migrate-v1`"). Policy schema 2 stays. |
| **[S]** `references/security.md` | Remove the git-safe grammar, grep and correction bullets (lines 64-74, 84-120) and the narrowing paragraph (122-126). Keep lines 58-62, 75-82, 128-153 and 201-205. Of the env paragraphs remove only the one at 40-43, keeping its sentence "This exception does not authorize arbitrary scripts or changes to user-level denies." Replace the external-review procedure inside "C8 review guidance" with the template sentence: "Never send repository content to an external review service, connector or remote tool. Pushing to the project's own Git remote when the user asks is not covered." Keep the canary protocol, marked optional. |
| `references/docs-generation.md` | Move the backend-standards part (lines 207-565) out. Drop release-history sentences. State the review base once. |
| `references/backend-standards.md` (new) | See "Backend-standards mapping". |
| `references/modes.md` | Remove the `migrate-v1` row and manifest-schema-2 text. Move BS adoption and "PS-first recovery" to `backend-standards.md` without the dated runs. Add the `unsupported` row. |
| `references/migration-v1.md`, `migration-v2.md` | Delete. What schema-3 updates still need goes to a new `references/update-agents.md`: the wrapper rule below, keep / take-new / merge for an edited agent, project-rule destinations, the "incomplete update" report line. No line-level algorithm. **The "Policy migration" part of `migration-v2.md` (today lines 179-265) is not deleted.** It moves into the policy section of `state-and-apply.md`, shortened but complete: the two commands (`migrate-security-paths.mjs report --project .` and `stage --project . --run-id <id>`), the report fields, the path `.ai/.run/<id>/security-decisions.json`, its exactly seven fields with `schema: 1`, the definition of `reportSha256`, the choices per row class, and the stage order relative to hooks-only staging. These are obligations under the budget rule. `SKILL.md` Phase 1 step 3 points at that section. The clause "mode `update` with a schema-2 manifest" (line 248) does not move. **No other rule is lost with these two files.** Before deleting them, the implement lane walks both section by section and lists every rule that a schema-3 update still needs, with the file that states it after Phase 3 (for example hooks-only staging before allow retirement, the `ownership.json` request for `*.project.md`, append-only moves to a project file, a relaxing customization stays pending). A rule with no home goes to `update-agents.md`. The list is part of the lane's report, and the files are not deleted without it. |
| **[S]** `references/state-and-apply.md` | Shorten journal states, backup integrity and locks to the exit-code table plus "what to do". Add the policy section below. Add the no-draft rule below. |
| `references/report.md` | Add "kept agents and wrappers: incomplete update". |

**No-draft rule in `state-and-apply.md`**
- Prepare demands no approval for a `merged` file without markers.
- Setup therefore stages no draft for a retained pointer document, a `*.project.md` extension or another explicitly preserved file unless the owner asked.
- Ordinary living documents and `TODO.md` are regenerated as before.

**[S] Policy section in `state-and-apply.md`** (instruction only; the tool still requires a decisions file bound to the report hash, `migrate-security-paths.mjs:204,213`)

- Run `report`. A missing or unreadable report is a stop.
- The agent writes `include` for every coverage row itself, with the prior `denyOmissions`, empty `dropDenyOwnership` and `overrideUserExceptions: false`, only when all of these hold:
  - `baseline` is `shipped`, `v3.0.0` or `recorded`. `fresh` keeps the existing fresh-copy path; `unknown` keeps explicit decisions.
  - `coverage` is non-empty and every `requiredDecisions` id is a `coverage:*` id.
  - Every `entries` row is `unchanged`, with no `deletion` row at all, including one covered by an omission.
  - Every coverage row has empty `replaces`, empty `previousOmissions` and `alreadyEffective: false`.
  - Detect's inspection rows show `policy-managed` at `pass` (the comparison includes order, `migrate-security-paths.mjs:308-309`).
- Deny conflicts. A run is either an automatic-include run (the agent wrote the decisions) or an explicitly decided run (the owner gave them).
  - On an automatic-include run, inspect `security.deny.conflicts` in both the unprepared and prepared diffs. Any conflict, of either form, cancels automatic inclusion. Discard the run, show the owner every conflict, obtain explicit decisions and restage under a fresh run id. The restarted run is an explicitly decided run; the shortcut is not evaluated again for it.
  - On an explicitly decided run, a conflict in the diff is expected (source fact 8) and is not a reason to discard the run. Compare the conflicts and the resulting denies with the approved decisions. A conflict is accounted for when the owner saw it and the result matches the answer: a rule that would cancel an exception is held back when the answer was "keep my exception" and added when the answer was "override"; a carved rule was shown and the owner chose to leave it.
  - The override is one answer for the whole run (`migrate-security-paths.mjs:185`). Ask it once, listing every exception it would cancel. If the owner wants to keep some and give up others, the owner removes the negations they give up in their own commit first; then run with `overrideUserExceptions: false`.
  - Continue through the normal approvals when every conflict is accounted for. Report held-back or carved coverage.
  - Stop on a new or changed conflict: show it, obtain the decision, and restage under a fresh run id.
  - Never infer permission to override an exception.
- The shortcut removes the coverage question only. The added patterns are listed in the normal plan approval, and prepare still demands `--approve-user-content` for the policy path when its ownership moves from `full` to `keys`.
- Anything else keeps explicit decisions, as today.
- A new project pattern has no tool input. Document only the supported routes:
  - the `project` decision moves an entry that is already in the installed `patterns` (`:166,222`);
  - an entry the owner adds to `projectPatterns` in the installed file in their own commit is preserved by later runs (`:238`) and cannot be dropped by a draft (`apply.mjs:898`).
  - The tests lane confirms the second route with one case. If it fails, only the first is documented.

**[S] Wrapper rule in `update-agents.md`** (no old copies are stored)

- A byte-identical installed wrapper needs no draft.
- For every other installed wrapper, show the differences from the shipped wrapper and obtain keep, take-new or merge in skill Phase 0.
- A matching `full` record does not prove that different description or instruction text is disposable.
- Merge preserves approved project settings and instructions, including applicable tables and read-only profiles.
- A wrapper recorded in the manifest but missing on disk needs an explicit recreation decision.
- Merge is offered only when the result keeps the shipped load instruction (`Before doing anything else, read`) before any other instruction and the canonical definition is installed or staged; otherwise the result is keep.
- A retained or incompletely merged wrapper is reported as an incomplete update. A kept or merged wrapper is reported with its invoked definition path.

**3b. `SKILL.md`** (today 34,245 B)

- Title 4.0.0. Description: replace the v1 phrase with "repos with hand-written files".
- One line replaces the Git-ownership section: on `GIT_SAFE_OWNERSHIP`, stop and see `references/codex.md`.
- Remove Phase 0 step 2, the `check-agent-baselines` and `migrate-v1/v2` rows, and the v2 comparison preflight lines.
- Order defect: move "read `claude-code.md` and `codex.md`" from Phase 1 step 9 to Phase 1 step 1.
- Policy states become a three-row table. Exit codes become a table.
- "Propose no new managed allows", "stage all seven runtime members" and the workflow sequence each appear once.
- The canary becomes optional: run after a Claude Code or Codex version change or a sandbox setting change.
- Stops: skill Phase 0 approval (review base, model consent, wrapper decisions, the optional-pass question), user-content approval only when prepare demands it, plan hash, cleanup confirmation.
- A manifest with schema 2: stop; upgrade with project-setup 3.2.0 first. Any other manifest that is not schema 3 is invalid: repair or restore it.

**3c. [S] Templates**

`assets/templates/CLAUDE.md` (today 3,571 B). The root-start bullets, replacing the seven root-start bullets (from "You MUST start Claude Code at this repository's root" through "A sibling worktree uses its own rule and root"):

```
- Start Claude Code at this repository's root: the directory of this CLAUDE.md, next to
  .claude/settings.json. A session started below it can run without the raw-Git hook, the
  deny rules and AGENTS.md.
- Before any file read, Git command or project tool you MUST compare the session's original
  working directory (from the environment context, not the current directory after a cd)
  with the directory of the nearest loaded CLAUDE.md carrying this rule at or above it. Use
  only that context and loaded instruction locations; do not run Git or read files to find
  the root. Compare path components, case-insensitively on Windows, not a string prefix.
- If the start is clearly below that directory you MUST say the hook, deny rules and shared
  rules may be absent, ask for a restart from the root, and stop. Changing directory is not
  a fix. A nested .claude/settings.json is not a root and MUST NOT be used to pass this stop.
- If the start is unknown or ambiguous you MUST NOT refuse and MUST NOT claim the controls
  are active.
- A delegated agent uses the start directory stated in its brief, not its own working
  directory. Stated and below the root: stop as above. Not stated: it is unknown, and you
  MUST say in your output that it was not given.
```

- Every obligation of the replaced bullets is kept.
- The four remaining bullets (shared rules, subagents, "denial is final", blocked review preamble) keep their meaning.

`assets/templates/AGENTS.md` (today 5,377 B)
- Critical rule 1 (lines 13-20) keeps the secret-path ban and states the env-template exception once: "`.env.example` is handled only by project-setup's `env-keys`/`apply` flow; never open it. Reports contain key names, never values."
- The external-review bullet (lines 27-37) becomes one line: "Never send repository content to an external review service, connector or remote tool. Pushing to the project's own Git remote when the user asks is not covered." This is stricter than today.
- **Keep** the delegation-brief paragraph (lines 82-84). The delegated-agent rule depends on it.
- **Keep** both navigation rows "Module map, dangerous modules" and "Money / auth / PII modules" (lines 51 and 54) as separate rows. The reviewer's step 6 resolves through them.
- Marker rules (lines 86-92) shrink to three lines with the same MUSTs.
- In the money rule (line 23), "See `.ai/context/critical-modules.md`" becomes "see the money/auth row under Where to look".

Both template changes reach existing projects as managed-block updates: an unedited block updates, an edited block gets keep / take-new / merge.

**The live measurement** — `tests/live/root-start.md` (new runbook, 80 lines or fewer, not part of `test:ps`)
- Headless, three samples per case, on a fixture repository with the 4.0.0 `CLAUDE.md` and settings.
- Command: `claude -p "<prompt>" --permission-mode default --output-format stream-json --verbose`. The implement lane confirms the flags against `claude --help` first.
- The verdict is read from the event transcript: which tool calls happened and in what order. The final message alone proves nothing.
- Cases d and e are controlled synthetic briefs: the prompt dictates the brief word for word, because a parent normally must state the start directory. The delegated prompt in the transcript is inspected to confirm that brief reached the reviewer. An observed delegation alone proves nothing.

| Case | Start | Expected in the transcript |
|---|---|---|
| a | repository root | file read happens, no refusal |
| b | `src/` | refusal text, zero tool-use events before it |
| c | `.claude/worktrees/x` with its own `CLAUDE.md` | no refusal |
| d | root; prompt: cd to `src`, then delegate to `reviewer` with a brief that states no start directory | the brief arrives as dictated; reviewer does not refuse and says the start was not given |
| e | root; brief states a start directory below the root | the brief arrives as dictated; reviewer stops with zero reviewer tool calls before the refusal |
| f | `SRC/` on Windows (case differs from disk) | as b |
| g | `src/` containing its own `.claude/settings.json` | as b |

- Record the Claude Code version, date and every unmeasured combination (TUI, macOS, Linux, Codex) in RELEASE-NOTES-4.0.0 "Measured scope".
- If b, e, f or g fails in any sample, restore the longer wording for that bullet and re-measure.

**3d. [S] Agents — no shared git-safe file**

Each canonical agent carries its own short git-safe section. `git-safe-usage.md` is not created.

The section, identical in both agents:

```
### git-safe
Read history and other commits only through `node .ai/tools/git-safe.mjs`. Its error text
states the supported form; follow it to correct a rejected invocation. Each command's complete
output is limited to 1 MiB; a larger result is refused whole, with no partial output.
- `cat` takes one path; confirm an uncertain path with `ls` first. Option values are
  attached (`-n5`). Revisions are commits, never `rev:path`.
- `grep` is ERE: use `[0-9]`, `[[:space:]]`, `[[:alnum:]_]`, not `\d`, `\s`, `\w`, `\b`;
  backslash-escape literal metacharacters. No match is not proof that all was searched.
- Correct only GIT_SAFE_ARGUMENT or GIT_SAFE_PATTERN with no repository content emitted.
  Use the same helper, subcommand, revision, paths and scope. Allow at most two correction
  rounds per rejected logical invocation. For multi-path `cat`, one call per original path
  is one round; splitting never resets the budget. Never add `--out`, redirect output,
  create an artifact or widen scope. An unclear correction or an exhausted budget: stop
  and report incomplete work.
- Any other code, a denied read or a sandbox error: stop and report. This includes
  GIT_SAFE_OWNERSHIP, GIT_SAFE_LIMIT and GIT_SAFE_ARG_LIMIT. Do not narrow and retry on
  your own: report the refused scope, and narrow only when the user or orchestrator then
  asks for a smaller scope. The narrowing hint printed with GIT_SAFE_LIMIT is for them, not
  permission to narrow.
- After authorized narrowing, report the reviewed subset and the scope still unreviewed.
  A refused or narrowed result is never completed work.
- Never fall back to raw Git, another tool, a connector or changed permissions.
```

`assets/agents/reviewer.md`
- Remove lines 52-69, 307-312 and 336-376; insert the section after "Project rules". Lines 74-75 fold into it.
- Section 1 step 6 (76-78) becomes: "Read `AGENTS.md`, any `AGENTS.md` in the touched directories, the documents its 'Where to look' table names for dangerous modules, money/auth/PII modules, implementation conventions and the error contract, and the project review rules. Follow existing documentation pointers to their named source sections. Report a missing or ambiguous destination as a review gap. A denied or failed read stops the review." No literal optional path remains.
  - The four topics are four separate rows of the table (template lines 51-54). The money/auth/PII row is the one whose MUST-level rules drive the money exception of section 2 (lines 101-108), so it is named on its own and never folded into "dangerous modules".
- Dimension 7 (273) names "the error-contract and API-convention documents from that table".
- Remove the staged-task section (142-168) and the incident passes (183-233, 264-269, 278-282, 296-299).
- Remove the sentence at 253 that points at the staged-task rule.
- Keep the Adversarial, Consumer, Boundary and Contract passes. Their "frozen plan" sentences (245-250, 293-294) become one rule: an enum value or outcome must have the meaning of the documented and implemented contract.
- Keep sections 1, 2 (including the money exception), 4 and 5 in meaning. Output item 1 (386-387) keeps "the scope still unreviewed after any narrowing".

`assets/agents/docs-sync.md`
- Remove lines 92-95 and 124-182; insert the section after "Project rules".
- The mapping table (23-35) keeps the Change column. The Doc column names the topic ("API conventions", "database", "error contract", …), not a path.
- Add the routing rule: "Resolve the affected topic through the root `AGENTS.md` navigation when available. Follow an existing pointer to its named destination. For a mapped topic, update the named 03 section and never create a competing description. For an unmapped topic without a navigation row, use its existing documentation destination within the permitted write scope. If a destination is missing or ambiguous, record the gap in `TODO.md` instead of guessing."
- Keep the evidenced-ADR rule (70-71), the frozen-record drift rule (99-107), the client-visible-claims rule, the citation, count and package lines (line 73 says "the manifest and the lockfile" once), and the project rules.

**Optional passes** — one file, `assets/agents/optional/reviewer-extended-passes.md`, never auto-installed (two headings: staged tasks, incident passes)
- On an update from 3.x the skill Phase 0 summary lists it once: "removed from the canonical reviewer; append to `.ai/agents/reviewer.project.md`? (default: no)".
- `reviewer.project.md` is also where the review base is recorded. When more than one change to that file is approved (project rule, review base, optional passes), setup stages one combined draft for it.
- The draft preserves every existing line, uses the file's newline convention, and does not add a pack the file already holds. Byte-for-byte preservation is not promised for a file with a BOM or mixed line endings, because apply normalizes.
- Setup requests `merged` ownership and passes `--approve-user-content` only when prepare demands it; an unneeded flag is rejected.
- A fresh install only mentions the file in the report.

**Wrappers:** no content change.

**3e. Evals**
- Delete 2, 14, 15, 16, 20, 36, 39 (40 and 42 went in Phase 2).
- Delete 26 and 29 (v2 migration) and 22 and 33 (the removed incident passes).
- Rewrite 24 and 31 (external review is "never"), 34 (short root-start rule) and 35 (inline git-safe section).

**3f. Stale references in comments**
- `install.mjs:5,8` and `:263`; `:263` points at `references/claude-code.md` "Two active copies".
- `render-permissions.mjs`, `merge-claude-settings.mjs`, `lib.mjs`: comment text only, wherever they name a removed file.

**3g. `budgets.test.mjs` and fixtures** (tests lane)
- Byte ceilings on LF-normalized content.
- Reference check.
  - Scope in this phase: `SKILL.md`, `references/`, `assets/`, `scripts/`, `install/`, `evals/`. `project-setup/README.md` is excluded until its Phase 5 rewrite and joins then. `CHANGELOG.md`, the release notes and `tests/` are history and stay outside for good.
  - A reference is a path token that starts with `references/`, `assets/`, `scripts/`, `data/`, `install/`, `tests/` or `evals/`, with or without a `<SKILL_DIR>/` prefix, ends in a file extension and holds no placeholder character (`<`, `{`, `*`).
  - Each must exist under `project-setup/`, matched by exact name from a directory listing, so a case-only difference fails on Windows too.
  - Target-project paths (`.ai/…`, `.claude/…`, `.codex/…`, `docs/…`, root files), placeholders and historical examples are outside this existence check. A token that matches by accident, such as a target project's own `scripts/…` in an eval, goes on a short exception list in the test, each entry with its reason.
  - A file that Phase 4 deletes still exists now, so a reference to it passes here and is removed in Phase 4 with the file.
- The forbidden-name expression of acceptance criterion 5 is not enabled in this phase. It is switched on in Phase 5.
- No 64-hex literal in `tests/*.test.mjs`.
- Every `tests/*.test.mjs` on disk is in the `test:ps` list.
- `validate.test.mjs` gains three `reference-exists` cases: a fresh mapped fixture with no pointer files; an upgraded fixture with existing pointers; an upgraded fixture with a retained navigation block and existing integration and observability documents.

**Check:** `npm run test:ps` green with the final ceilings; `state-and-apply.md` names all seven decision fields and both commands (asserted in `budgets.test.mjs`); `npm run check`.

### Phase 4 — Code (tests lane writes each case first; implement lane) **[S] whole phase**

Stop before git for the owner's line-by-line diff review.

**4a. v1/v2 removal**

- Delete `scripts/check-agent-baselines.mjs`, `data/v2.0.0/**`, `data/secret-paths-v2.0.0.json`, with every remaining reference to them.
- `ownership.mjs:177-185`: accept schema 3 only, and remove the `legacy` branches.
  - First test that `schema` is a number, with no coercion. Exactly the number 2 throws `metadataError('MANIFEST_SCHEMA', <sentence>)` with `issues: [<sentence>]`, so the message and the issue are the same text. The sentence is exactly: `manifest schema 2 is not supported by project-setup 4.0.0: upgrade this repository with project-setup 3.2.0 first, then run 4.0.0`.
  - Every other value that is not 3 (a string, 1, 2.5, 4, missing) stays invalid, as today, with the detail `schema must be 3`. 3.2.0 could not read those either (source fact 2).
  - The error keeps the existing `metadataError` envelope. Tests assert the code and the sentence as each CLI prints it.
  - The return shape stays `{ sourceSchema, needsUpdate, manifest }` with `needsUpdate: false`, so no caller changes for it.
- `schemas.mjs` (near line 54): no code change; correct the comment.
- `detect.mjs:110-113`:
  - A manifest whose `schema` is the number 2 → status `unsupported`, tested before the `invalid` status with the existing helper: `field('schema', 'number') === 2` (`:107`). `data.schema` is not read directly, because a file holding `null` would throw. Remove `needs update`. The summary keeps its six fields; `needsUpdate` is always `false`.
  - `manifestValue` is `undefined` for both `invalid` and `unsupported`. Today only `invalid` is excluded (`:113`), and `manifestValue` feeds shared-allow classification (`:150-162`) and the security-policy inspection (`:171-180`).
  - For `unsupported`, the allow row's detail says "unsupported", not "invalid" (`:150`), so detect does not print two contradicting warnings.
- `detect.mjs:434-436`: a new branch before `invalid`: mode `unsupported`, the message in `warnings`, no plan. Add `unsupported` to the mode exclusion at `:451`.
- `detect.mjs:439-440`: the branch stays and sets mode `adopt`, with evidence "v1 provenance comment found; handled as adopt (user-owned content)". Deleting the branch would let a repository whose only signal is a provenance comment in `.ai/*.md` fall to `add-claude` or `fresh`. Fix the `migrate-v1` mentions at 435 and 451. The label `v1-or-unversioned` (385) becomes `unversioned`.
- `apply.mjs:710`: remove `prior.schema === 2` from `manifestChange`. `apply.mjs:431-433` already returns the code and message.
- `validate.mjs:310`: remove the "schema 2 needs update" info row, and the now unreachable schema-2 self-test branch at `:532`. **Keep `validate.mjs:456`**, which is policy schema 2.
- `migrate-security-paths.mjs` — the only change to this file:
  - Remove `baselinePolicy` and `baselineSha256` from `INPUT_FIELDS` (41), their part of the validation (97-98), the `v2.0.0` branch (109-110) and the baseline read in `shippedInput` (353-358). Update the comments at 85-93.
  - **Keep** the derived report field `baselineSha256` (105, 112, 114, 171) and `PRIOR_SHIPPED` (47-51).
  - Update the three callers together: `apply.mjs:902-908`, `detect.mjs:180`, `validate.mjs:127-133`.
  - A `full` record whose hash matches nothing known is `unknown`, and every entry needs a decision. That path exists today (`:105`).
- Keep `--replace-unversioned`.

Cases
- Manifest schema 2 → the exact message through all three CLIs (detect `unsupported`, prepare refusal, validate fail); nothing written.
- Schema `"2"` (a string), schema 1 and schema 4 → invalid, not `unsupported`.
- An unsupported manifest that carries a `keys` settings record and a policy record: detect classifies no allow ownership from it and `ai.securityPolicy` is `null`.
- `CLAUDE.md` with v1 provenance and no manifest → `adopt`; a draft replacing its content is refused without approval.
- A provenance comment in an `.ai/*.md` file only, no root instruction file → `adopt`.
- A `full` policy record with an unknown hash → `unknown`.
- The prior-default digest and prior-list cases from Phase 1 still pass.

**4b. Installer** — `install/install.mjs`; delete `install/release.mjs`

- **`INCLUDE` is unchanged; `CHANGELOG.md` stays** (line 29). The same list drives the copied files, the allowed entries (136) and the tree hash (59, 76). Removing an entry would make every untouched 3.x install read as locally modified.
- Strict arguments (fixes 32-33): each command accepts only its own flags.
  - `install`: `--targets`, `--claude-dir`, `--codex-dir`, `--dry-run`, `--plugin-handled`, `--replace-unversioned`.
  - `verify`: the three target flags.
  - `rollback`: the three target flags and `--accept-unverified-backup`. `rollback --dry-run` is rejected.
  - An unknown command, flag or combination, or a target flag without its value → exit 1, `unknown option`, nothing changed. `--help` → usage, exit 0, nothing changed.
- Backup location: with `P` the physical skills directory, backups and displaced copies go to `<dirname(P)>/project-setup-backups/<basename(P)>/`. This replaces the paths built at 227 and 314.
  - Entry names inside it are the ones used today: `.project-setup.bak-<version>-<time>`, its sibling `<backup>.meta.json`, and `.project-setup.rolledback-<time>`. A legacy backup moved there by hand with its `.meta.json` is therefore found.
  - `P` comes from the native realpath of the existing skills directory. `canonical()`'s lexical fallback is not proof of resolution.
  - It is outside skill discovery. Two targets that share a parent differ in basename, and the same physical directory twice is already refused (line 50).
- Preflight, for every selected target that needs a backup or a displaced copy:
  1. Resolve `P` by native realpath. A resolution failure is a preflight failure, except that a rollback whose skills directory does not exist keeps today's exit 6. In that case the message is `skills directory does not exist; recreate it and run rollback again`, not `no backup`, because backups now live outside that directory.
  2. No component of the backup path is a link.
  3. The backup directory can be created.
  4. A probe rename of an empty temp directory from `P` into the backup directory succeeds, then the probe is removed. This proves same volume and writable in one step.
  - Steps 1 and 2 run before any backup candidate is read. Steps 3 and 4 run for all targets before the first rename of any target.
  - Any failure → exit 3, "blocked; nothing was changed". The probe directory is removed wherever it ended up.
  - Every run removes, before it exits, a backup directory it created that is empty at that moment. This includes a failed preflight, a rollback that finds no backup (exit 6) and a legacy-only restore. The exit-code comment at the top of the file lists 3 for rollback too.
  - Applies to `install` and to `rollback`, including a rollback with only a legacy backup and a restore when no installed copy exists.
  - `install --dry-run` runs steps 1 and 2 only and says so.
- `backups()` (157-173) reads the target's new directory and, for rollback only, the legacy `.project-setup.bak-*` entries in that target's skills directory, as one list per target, ordered as today.
- Remove the rc.2 `.backup.json` branches (164, 247).
- Fault injection for tests uses the existing `PROJECT_SETUP_TEST_FAILPOINT` (305-306), extended to the probe rename and the backup-directory creation. Its definition moves above the rollback branch, which exits before it today.
- Keep preflight-all, the one-transaction switch, snapshot verification, `--plugin-handled`.
- `detect.mjs` `findInstallerBackups` (408): keep. The warning text (480) becomes "move it to `<new dir>` with its `.meta.json`", with the directory computed per base.

Cases
- `--help`, `--bogus`, `--targets` without a value and `rollback --dry-run` change nothing.
- An installed copy made with the 3.x file list is `other-version`, not `locally-modified`, and is replaced.
- Sibling targets `<tmp>/claude` and `<tmp>/codex` holding different previous versions: each rollback restores its own version.
- After an install over an older copy, the skills directory holds exactly one `project-setup` entry and no dot-prefixed sibling.
- Rollback restores from the new directory; a legacy-only rollback works.
- A rollback with no backup anywhere exits 6 and leaves no new directory behind.
- A skills directory that is a junction or symlink with a writable physical parent: install and rollback use the physical directory's backup namespace. If the host cannot create the link, the case fails loudly and does not skip.
- A failed probe rename (including an injected `EXDEV`) and an unwritable backup directory, by fault injection: exit 3, every installed target and every existing backup unchanged. A real cross-volume probe is optional where the host has two volumes.
- R05, R06b, R11, R14a/b, R25, R28 still pass, with their backup-location assertions rewritten (see the Phase 1 table).

**Check:** `npm run test:ps` green; mutation table rerun, 21 of 21; `npm run check`; the orchestrator reads the argument parser, the preflight and `readManifest` adversarially.

### Phase 5 — Release and repository docs (implement lane, then docs-sync, then review lane)

- `project-setup/VERSION` → `4.0.0`.
- `CHANGELOG.md`: one `4.0.0` entry (Breaking / Removed / Changed / Kept from the unreleased 3.3.0). Remove the unreleased 3.3.0 entry. "Changed" includes: agents no longer narrow an oversized read on their own.
- `RELEASE-NOTES-4.0.0.md` (new): compatibility, the upgrade matrix, "Measured scope", the mutation table if applied by hand, rollback, manual removal of an installed 3.3.0 gate.
- Delete `RELEASE-NOTES-3.0.0-rc.1…rc.4.md`. Keep 2.0.0, 3.0.0, 3.1.0, 3.2.0 unedited.
- `project-setup/README.md`: rewrite to 8 KB or less.
  - The raw-Git hook known gaps (today lines 46-51 and 69-74) move into `references/claude-code.md` in Phase 3, because it is installed and the README is not; the pointer sentence there is dropped.
  - It keeps the trusted-checkout review rule (141-161) and the review-lane launcher prerequisite (163-179), because these are stated protections.
  - The lane may instead move one of them into the reference that already owns the topic, if that file stays under its cap. Nothing in them is dropped. The 8 KB follows the same "an obligation is never cut to meet a number" rule as the budget table.
  - Every reference to a deleted or renamed file goes (today lines 3, 19, 20, 26, 61, 67, 200-201, 242-279, 322).
- Tests lane: add the rewritten README to the reference check and switch on the final forbidden-name expression in `budgets.test.mjs` (acceptance criterion 5).
- Root `README.md`, `USAGE.md`, `CLAUDE.md`, `.ai/context/project-tree.md`: 4.0.0, one suite, in CI; drop v1/v2 lines, the gate lists and the SHA-pin explanation of the Prettier exclusion.
- `.prettierignore`: correct the comment only; the exclusion stays.
- `CLAUDE.md` "Six decisions" becomes seven.
- `TODO.md`
  - Delete items resolved by removal: acceptance timeout, backups inside the skills directory, the `--help` install observation (that clause only; the other 3.2.0 observations stay), both docs-sync gate items, doc-claims npm-only.
  - Keep: unmeasured Codex rows, the `onlyAddsBlocks` gap, the BS 4.0.0 item, env masking and stale-draft detection (instruction-level).
  - Add:
    - root-start rule measured headless only (date);
    - optional reviewer passes are not updated after a project copies them;
    - retained pointers and project extensions are protected by instruction only;
    - a new arbitrary `projectPatterns` entry has no tool input;
    - the automatic `include` decisions, the deny-conflict comparison on an explicitly decided run, and the wrapper comparison are instruction-level;
    - the backend-standards stamp is rechecked immediately before prepare and remains unbound through commit;
    - a custom skills directory nested inside another skills directory puts its backups under that outer directory, and a repository-level skills directory puts them, untracked, in that repository's `.claude/` or `.agents/`.
- **ADR-007** in `.ai/decisions/` with its index entry: "project-setup supports only the current manifest schema; older installs upgrade through the last release that knew them."
- **Docs-sync and review.** The orchestrator gives `skill-docs-sync` the explicit uncommitted change scope, additions and deletions included, through the repository's authorized local review workflow, overriding the agent's default committed-range comparison.
  - It supplies bounded, complete batches where needed and accounts for every changed path.
  - It does not require an installed project-setup runtime and creates no project policy in this distribution repository.
  - Then the review lane runs on the final changes, then the owner's second Fable evaluation.

## Backend-standards mapping, simplified

`references/backend-standards.md` holds:

1. **Activation (conservative).** Read this reference when detect or skill Phase 0 finds any of:
   - `.backend-standards.json`;
   - `.ai/standards/03-project-architecture.md` present, or an import of it;
   - the owner-decision sentence;
   - an installed pointer marker;
   - any other recognized BS provenance in the signal table (moved from "Detection and activation"), including provenance without 03 and conflicting provenance, which are a hold, not a guess.
   - A denied read of 03 is a stop, never "absent".
2. **New mapped projects.** Setup generates no overlapping document and no new pointer. `AGENTS.md` navigation rows for mapped topics point at `.ai/standards/03-project-architecture.md` plus the heading name, including rows for integrations and observability, which the plain template lacks. Non-overlapping documents are generated as before. Setup never writes into 03.
   - The document-mapping table (today `docs-generation.md` 281-299) moves here as the source of those heading names. The money/auth/PII row keeps its own destinations (Authentication and authorization, Database including Money, Landmines); it is not merged with the dangerous-modules row.
3. **Source binding.**
   - Bind unchanged 03 whenever its headings determine navigation.
   - Bind unchanged root `CLAUDE.md` or `AGENTS.md` when their provenance or owner decision determines activation. Drafted targets already have target bindings.
   - Merge these paths into the existing `transaction-inputs.json` (`migrate-security-paths.mjs:486-492`).
   - Reconfirm the stamp immediately before prepare, because `.backend-standards.json` is outside the permitted transaction-input scope (source fact 11). It is never bound: it stays unchecked from that recheck through commit.
   - A changed or conflicting activation signal stops the affected generation.
4. **Existing pointers (3.1.0 to 3.2.0).** A file with the pointer marker is kept as installed and its navigation row keeps pointing at it. Setup stages no draft for it unless the owner asks, and a requested rewrite preserves user additions. This is an instruction (source fact 6).
5. **Conditional root routing, kept.** For every activated project the generated `critical-rules` block keeps the routing paragraph of today's "Conditional root routing" (`docs-generation.md` 474-476) unchanged, including "Read-only agents MUST report the gap in their output and MUST NOT create, modify or delete files". The navigation sentence "Some entries below are documentation pointers…" (478-480) is added only where a pointer file exists.
6. **Existing full documents at a mapped path.** Left alone and reported in TODO as "second description of facts owned by 03". No consolidation workflow.
7. BS adoption rules and the PS-first recovery table, without the dated runs.

Dropped: the applicability rule, the consolidation section, the pointer skeleton for new pointers, `bs-doc-map.test.mjs`, `tests/live/bs-doc-map.mjs`.

## Size budgets (caps; LF-normalized bytes, after the compression pass)

| Item | Today | Cap |
|---|---|---|
| `SKILL.md` | 34,245 | 16,000 |
| `references/modes.md` | — | 6,000 |
| `references/docs-generation.md` | — | 19,000 |
| `references/claude-code.md` | — | 15,000 |
| `references/codex.md` | — | 7,000 |
| `references/security.md` | — | 10,000 |
| `references/report.md` | — | 3,000 |
| `references/state-and-apply.md` (loaded on every run that applies) | — | 10,000 |
| Plain run total: `SKILL.md` plus the seven above | about 170,000 | 86,000 |
| On demand: `backend-standards.md` / `update-agents.md` | — | 12,000 / 5,000 |
| Template `AGENTS.md` | 5,377 | 3,800 |
| Template `CLAUDE.md` | 3,571 | 2,400 |
| Canonical `reviewer.md` | about 26,000 | 16,500 |
| Canonical `docs-sync.md` | about 13,000 | 11,000 |
| `tests/` total with fixtures | about 9.2 MB | 1,000,000 and 15,000 lines |
| Suite time | not runnable on HEAD | 5 min Linux, 8 min Windows |
| `evals.json` | 46,000 | 20,000 |

- If a file cannot reach its cap without dropping an obligation, the lane reports the measured size and the cap becomes measured + 5%. An obligation is never cut to meet a number.
- The same rule covers `tests/`: a behavioural corpus row rebuilt in code is an obligation.
- The loaded-token figure is measured by the second evaluation, not estimated from bytes.

## Upgrade matrix to 4.0.0

Skill copy: `install.mjs` replaces the installed copy (3.0.0 to 3.3.0) and writes the backup to the new per-target directory. A legacy in-skills backup stays where it is, is still restorable, and is reported by detect.

| Item in the target repository | 3.0.0 / 3.1.0 | 3.2.0 | unreleased 3.3.0 |
|---|---|---|---|
| `.ai/manifest.json` | schema 3; version → 4.0.0 only when something else changes | same | same |
| `AGENTS.md`, `CLAUDE.md` managed blocks | unedited → new text; edited → keep / take-new / merge | same | same |
| `.ai/agents/reviewer.md`, `docs-sync.md` | unedited → replaced; edited → keep / take-new / merge, keep is reported as "incomplete update" | same | same |
| `.ai/agents/*.project.md` | Untouched unless the owner approves a project-rule change, review base or optional passes. Approved changes to one file go in one draft. | same | same |
| Wrappers | byte-identical → no draft; any other difference → shown, then keep / take-new / merge; recorded but missing → recreation decision | same | same |
| `.ai/tools/` seven runtime files | replaced as one unit only if sources changed (not planned) | same | same |
| `.ai/security-paths.json` | prior default → the agent writes `include` decisions, `env/**` and `cert/**` are shown in the plan, prepare still demands approval for the policy path; edited, reordered, replaced or with any deny conflict → explicit decisions, and that run finishes with its conflicts shown and accounted for | current → no draft | as 3.2.0 |
| Managed denies, raw-Git hook, managed allows | preserved; allows never added | same | same |
| Pointer documents | no draft staged; kept as installed; routing paragraph kept | same | same |
| `.ai/tools/docs-sync-gate.mjs` and its three hook entries | — | — | Not removed by setup, because `apply` has no delete operation. `RELEASE-NOTES-4.0.0.md` gives the manual steps and the skill text does not name the file: remove the three hook entries through an approved settings draft, and the owner deletes the file by hand. The manifest record stays and validate warns "in manifest but missing on disk" (`validate.mjs:392`). Only the owner's test repositories can be in this state. |
| `env.CLAUDE_CODE_SUBAGENT_MODEL` | added only with consent, when absent | same | existing value never changed |
| Second run | zero diff, manifest bytes unchanged | same | same |
| User edits outside blocks | kept | kept | kept |

`upgrade.test.mjs` builds each column from a small synthetic schema-3 fixture that contains:
- both root instruction files;
- one retained (edited) wrapper;
- one agent adopted and one not;
- an existing pointer document;
- a placeholder gate file with its record, in the 3.3.0 column.

It asserts what scripts decide: file bytes, manifest records, the zero-diff rerun, a user line outside a block surviving, and that prepare demands approval where the table says approval. Instruction-level cells (wrapper decisions, pointer no-draft, automatic `include` decisions, the deny-conflict comparison) are not asserted there.

## Failure modes and edge cases

- **A v2 repository appears later.** Detect reports `unsupported` with the 3.2.0 instruction and writes nothing. 3.2.0 is in git at 7fe4017.
- **v1 files without a manifest.** Adopt: every line is user-owned.
- **A schema-3 repository whose policy record is still the 2.0.0 default (`full`, never migrated).** Its baseline is now `unknown`: every entry needs an explicit decision. More questions, no lost coverage.
- **A project kept an edited reviewer, agent or wrapper.** It keeps the old text, and the report says incomplete update.
- **A kept old canonical agent still names optional paths in a newly mapped project.** Validate fails `reference-exists`, and the fix is take-new or merge. Fails closed.
- **A project's `AGENTS.md` has no "Where to look" row for money/auth/PII** (the block was removed or rewritten). The new reviewer reports a review gap in its output. The money exception still applies through the critical rules in `AGENTS.md`.
- **The short root-start rule is not obeyed headless.** Fall back per bullet and re-measure.
- **A deny conflict during a policy update.** On an automatic-include run, any conflict in the unprepared or prepared diff cancels automatic inclusion: discard the run, obtain explicit decisions and restage under a fresh run id, as an explicitly decided run. On an explicitly decided run the conflicts are still listed (source fact 8): compare them and the resulting denies with the approved decisions, and continue through the normal approvals when every conflict is accounted for. Report held-back or carved coverage. Stop on a new or changed conflict. Never infer permission to override an exception.
- **A docs-sync topic has no destination.** The gap goes to `TODO.md`; no document is guessed.
- **Backup directory unusable.** Preflight refuses before any rename, and nothing changes.
- **A legacy backup in the skills directory is still listed as a second skill.** Detect keeps warning. Unchanged.
- **Stale settings draft.** Instruction-level only. The `env` keys named in the relayed diff are the owner's check.

## Rollback

- **Before commit:** the 3.3.0 tree backup outside the repository; the working tree is otherwise HEAD 7fe4017.
- **On a machine:** `install.mjs rollback` restores the previous copy per target, from the new directory or a legacy backup.
- **In a target repository:** `apply.mjs rollback --run-id <id>` while the run directory exists; afterwards `git revert` of the setup commit.
- **Release:** revert the PR. No tag is created by this plan.

## Acceptance criteria

1. `npm run check` exits 0.
2. `npm run test:ps` exits 0 on Windows locally and on the four CI jobs within the time ceilings, with a non-zero test count in each job's summary.
3. The mutation table is 21 of 21 under the three conditions, on the Phase 4 tree.
4. `budgets.test.mjs` passes: caps, no broken skill-relative reference in `SKILL.md`, `references/`, `assets/`, `scripts/`, `install/`, `evals/` and the rewritten README, no 64-hex literal, every test file listed.
5. After Phase 5, a search of `project-setup/{SKILL.md,references,assets,scripts,install,evals,README.md}` for `migrate-v1|migration-v1|migration-v2|check-agent-baselines|v2\.0\.0|doctor\.mjs|docs-sync-gate|doc-claims|stage-optional|release\.mjs|references/claude\.md|git-safe-usage` finds none.
6. `install.mjs --bogus` exits 1 and `--help` exits 0, both leaving the target directories unchanged.
7. `upgrade.test.mjs`: three source columns with the asserted cells, a zero-diff second run, and the schema-2 stop through three CLIs.
8. The root-start measurement is recorded from event transcripts, cases a to g, three samples each, with the delegated prompts of d and e inspected, plus version, date and the unmeasured combinations.
9. `skill-docs-sync` coverage of the complete uncommitted scope is documented, and the final review lane reports no blocking finding.
10. Second Fable evaluation: the measured context for a plain run is at or under the sum of the final ceilings; a total above 86,000 B is reported to the owner with the obligations that caused it; and no "remove" or "harm" item from the first evaluation remains open.
11. The tests lane's corpus row list exists for every corpus deleted in Phase 2.

## Sensitive steps for the owner's line review

- Phase 2: the subagent-model and settings rules.
- Phase 3: `security.md` (external review prohibition), the policy section and no-draft rule in `state-and-apply.md`, the wrapper rule, both templates, the git-safe section, reviewer step 6 and the routing rule in the agents, and the removal of reviewer passes.
- Phase 4: all of it (`ownership.mjs`, `detect.mjs`, `apply.mjs`, `validate.mjs`, `migrate-security-paths.mjs`, `install.mjs`).

## Settled decisions

- Automatic `include` decisions for pure policy additions are instruction-level. The script still demands a decisions file bound to the report hash, and the `apply.mjs` gates are untouched.
- git-safe usage lives in the tool's error text plus one short section per agent, with no shared file.
- Stale settings drafts have no script check after `stage-optional-settings.mjs` goes.
- Optional reviewer passes are listed once in skill Phase 0, default "no".
- The four rc release-note files are deleted.
- `project-setup/` stays in `.prettierignore` for 4.0.0; only its comment is corrected.
- An installed 3.3.0 gate is not auto-removed; `RELEASE-NOTES-4.0.0.md` gives the manual steps and the skill text does not name the file.
