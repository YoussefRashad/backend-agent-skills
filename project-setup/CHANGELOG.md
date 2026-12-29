# Changelog

## 4.3.1

An update from 4.3.0 needs no manual step.

- `env-keys.mjs` and the template review call `NAME=   # required` empty. Earlier versions took the comment for a value and could
  report the name as a possible real secret. Text directly behind the `#`, a comment with 16 mixed letters and digits in a row, and a
  URL with a password are still reported; a shorter secret, or a key split by other characters, inside a comment no longer is.

## 4.3.0

An update from 4.2.0 needs no manual step.

- The owner's confirmation that a tracked protected file, such as an `.npmrc` without a token, holds no secret is recorded once.
  `confirm-paths.mjs`, one path a call, stores the Git object ids of the confirmed contents in `.ai/manifest.json` (`confirmedPaths`) through the
  reviewed plan and reads no file body. Detect lists such a path under the new `secrets.confirmed`, no longer under
  `secrets.trackedSecretPaths`, and asks again when the content changes, also for an edit that Git was told to ignore. With `--history` it covers every
  earlier version; the path then also leaves `secrets.history`, and the same full run writes the Git rule that allows normal Git when
  no other path is left there. `--withdraw` removes a confirmation. The path stays protected. An `.env*` path is never recorded.
- The Git rule and its warning say that a file is protected by its name, not that a secret was found.
- The template review lists the names that are new as a comment (`commentedOut`).
- A session started in another repository reads nothing there before the user accepts it; an agent without the user returns
  the question.
- Smaller fixes: the instructions keep the blank lines at the ends of an existing block, `keys.json` holds only the new names, and detect no
  longer lists `.gitignore` as a run.

## 4.2.0

Improvements from the first real update to 4.1.0. An update from 4.1.0 needs no manual step.

- `env-keys.mjs merge` accepts `commentedOut: true` for a name whose empty value breaks the application and writes
  `# NAME=`. A name that the template holds only commented out stays so; the output lists it. Earlier versions added an
  empty assignment beside it. `assignedEmpty` lists the names that should be commented out but have an empty assignment. A
  description that reads like an assignment is refused.
- The template review shows only what changes: added and removed names, the number of unchanged ones, and the new comment
  lines and empty assignments. The text of any other new line is not shown. It replaces the full `before` and `after` lists.
- `prepare` and the bound `diff` say whether commit creates, changes or leaves `.ai/manifest.json`.
- `blocks.mjs drift` says for each block and full file whether it already holds the text of this version (`shipped`: `same`,
  `filled`, `differs` or null).
- Detect and the settings merge no longer repeat each allow warning. Detect leaves untracked names below `node_modules/` out
  of `secrets.presentSecretPaths`, and no longer prints `needsUpdate`, which was always false.
- Tracked protected paths are one question in the Phase 0 summary, on every run that writes: a file can have changed since the owner
  confirmed that it holds no secret. The question names the earlier confirmation. The "Environment names only" run asks it too.
- A session started in another repository says that the deny rules and shared rules of the target are not loaded, and asks.
- An update reads `claude-code.md` and `codex.md` only when a file of that tool changes or setup runs in it.
- Smaller texts: the place of the keys file, line endings of an unchanged wrapper, blank lines around a block body, open
  `TODO.md` items of earlier runs.

## 4.1.0

Small fixes after the first update of a real project. An update from 4.0.0 needs no manual step,
unless `.env.example` has a quoted value without a clear end: the owner corrects it first.

- `env-keys.mjs` and the template review no longer report a line inside a quoted multi-line value as a name. A quoted
  value without a clear end is refused (`ENV_TEMPLATE_QUOTE`, with the line number), because nobody can tell where the names go on. A name
  written as `NAME: value` counts as present.
- docs-sync lists new environment names, corrects `TODO.md` notes that the change made false, and checks its own edits
  with `review-diff`. A short "Environment names only" run adds the names to `.env.example`
  (`references/modes.md`).
- A rerun with the same version, no drift and a Git rule that is still safe asks before the full run. It says that the docs were not compared with
  the code.
- The Git rule in `AGENTS.md` is one fixed sentence, chosen from what detect found in the Git history.
- Detect ignores a plugin copy that `enabledPlugins` switches off with an explicit `false`. When the plugin or a settings
  layer is unknown, or another active path leads to the same copy, it still counts.
- Generated docs, `TODO.md` included, name the check or the code behind a claim about runtime behaviour, or say "unverified".
- A stricter severity rule of the project wins over the optional reviewer passes.
- The report names the `.prettierignore` entries that a project with Prettier needs. codex.md says that custom agents load
  only in a trusted project.

## 4.0.0

The slim release: the same protections, about half the instruction text, one test suite in CI. 3.3.0
was never released; what remains of it is listed last.

Breaking

- Manifest schema 2 is refused with an instruction to upgrade with 3.2.0 first (detect mode
  `unsupported`). Files of version 1 without a manifest are adopted as user content.
- A policy update only adds the missing shipped entries. `merge-claude-settings.mjs --run-id <id>` stages the policy, the
  denies and their records in one call; nobody chooses per entry. The owner removes an entry by hand.
- Prepare, both reviews and commit compute the update again and refuse any other policy, managed deny list, record or
  Codex snippet hash (`MIGRATION_OUTPUT_MISMATCH`). No approval bypasses it.
- A run with policy choices or a prepared policy change from an older version is refused (`APPLY_RUN_OLDER`). Finish it or
  clean it up with that version.
- `install.mjs` refuses unknown commands and flags; `--help` prints the usage and changes nothing.
- Installer backups live beside the skills directory, in `project-setup-backups/`. Rollback still reads
  the old location. It refuses a backup with a link or a damaged `.meta.json`, also with
  `--accept-unverified-backup`.
- A project that a newer version set up, or whose recorded version is unreadable, is refused: detect mode
  `unsupported`, `APPLY_SKILL_OLDER` in `diff` before prepare and in `prepare`.
- `diff` before prepare and `prepare` refuse a skill whose own `VERSION` is not a version (`APPLY_SKILL_VERSION`).
- `review-diff` prints a second header line, `# omitted-protected=<N>`. The agents refuse an artifact without it.

Removed

- The version 1 and 2 migrations with their snapshots, the doctor, the agent baseline check and the
  release ZIP builder.
- The staged-task and incident passes of the canonical reviewer. They are an optional file now.
- The commands of `migrate-security-paths.mjs` with their choices per entry, the file `security-decisions.json` and the
  prior baselines. The file is a module now.
- The old test gates and the reconstructed views of earlier releases.
- `--allow-file` and `--retire-allow-file` of the settings merge: both are a usage error now. Setup neither adds nor
  removes a shared allow; the owner removes one by hand. Recorded allows and omissions stay valid.
- `scripts/secret-scan.mjs`, the optional gitleaks scan, and the gitleaks version in detect.
- New pointer documents on backend-standards projects. Installed pointers are kept.
- The raw-Git hook with its two guard files and its self-test, and `--hooks-only` of the settings merge. Setup leaves
  an installed hook and its files unchanged; detect lists the files (`ai.retiredTools`).
- The canary (`scripts/canary.mjs`). Setup does not verify the isolation of secret reads at run time.
- Merging user text into a managed block. For an edited or unrecorded block the choice is keep or take new.

Changed

- Agents no longer narrow an oversized read on their own: they stop and report the refused scope.
- Repository content never goes to an external review service, connector or remote tool.
- SKILL.md, the references, both root templates and both canonical agents are shorter. Each agent
  carries its own git-safe rules.
- The policy needs `--approve-user-content` only when it changes and was edited, or when nothing records what setup
  installed. An unedited one keeps its schema and ownership.
- A recorded policy entry (`keys` ownership) or managed deny that the owner deleted is named and not added again.
  Detect and validate warn about it (`policy-managed`); before, validate failed.
- Every plan that writes the policy needs all four reviewed runtime tools.
- Every installed wrapper that differs from the shipped one is shown, with keep, take new or merge.
- `AGENTS.md` allows normal Git for diffs and history, without naming a protected path. When protected files are listed
  in the Git history, or the check was incomplete, only git-safe may be used.
- Detect lists the protected names that the reachable Git history ever added (`secrets.history`), or warns that the
  check was incomplete.
- The installer checks each target again right before it changes it, and unchanged targets before it
  reports success. A failed run removes its partial files or names the ones it could not remove. It
  reads no file body, apart from the install metadata, of a copy with an unexpected top-level entry, or
  of an unversioned copy without consent.
- Detect applies the secret-path policy to user-level files that lie inside the repository, for example
  when `CODEX_HOME` or `CLAUDE_CONFIG_DIR` points there.
- git-safe protects every `.env*` file and everything below a `.env*` directory, whatever the installed policy says.
- New default secret patterns: files below `.env*` directories, `id_ecdsa*`, `id_dsa*`, `*.ppk`, `.netrc`, `_netrc`,
  `.pgpass`, `.git-credentials`, `credentials.json`, `.kube/config` and `.docker/config.json`.
- Omitted protected files are reported as a number, never by name: in the `review-diff` header, and on stderr by
  `diff`, `show` and `log -p`. The reviewer then writes a qualified approval.
- A tracked protected path still stops setup. The user may confirm for each path that it holds no secret; setup then
  continues and reports the path as a gap.
- Approved tool-neutral rules of a replaced or merged `reviewer` or `docs-sync` definition move to the
  shared `*.project.md` file. A merged wrapper starts from the complete shipped one.
- When an edited runtime member is kept, or a deleted one is not restored, the policy, the managed denies, both agents and their wrappers are not updated.
- `apply.mjs diff` shows a unified line diff with three lines of context instead of whole files. A new
  shipped file, and one that replaces an unedited shipped tool or agent (agents: from 3.2.0 on), is compared with its
  source in the skill: only the differences show, with the source, the versions and the hash of the written file.
- The `security` lists and the long managed lists in `apply.mjs diff` show what changes, and counts for the rest.
- The canonical agents hold no project name and are copied byte for byte.
- A settings draft that changes `permissions.allow` or adds a `!` exception to `permissions.deny` always needs
  `--approve-user-content`, also in a new file. So does a new settings file whose draft is not valid JSON.
- So does a draft that repeats an installed entry of `permissions.deny`: after an overlapping exception, the repeat cancels it.
- The settings merge recognizes every spelling of a `!` deny exception that prepare does: with white space before the
  `!`, before the tool, or with the `!` in front of the tool. A rule is reported as carved only by a later exception for
  the same tool whose path may overlap.
- The Claude wrappers ask for literal Bash commands: Claude Code can refuse one with a variable or a loop, which ended a
  review without a verdict.
- The Codex snippet says "project-setup" without a version. A recorded older hash is reported as stale until the
  update is committed; the settings merge always requests the new one.
- When the host cuts the output of `apply.mjs diff`, the agent reads the saved file completely or stops.
- The minimum is Node 22 or 24, on Windows 22.23 or later. Detect and validate (`node-version`) warn about another
  version; nothing is refused.
- A `CLAUDE.md` that links to its sibling `AGENTS.md` stays a link; the `claude` block goes into
  `AGENTS.md`.
- Detect and the installer skip `.trash` when they look for other copies of the skill.
- One suite, `npm run test:ps`, runs in CI on Linux and Windows.

Fixed

- A long or failed Git listing is an error (for the history listing of detect a warning). Before, about 1 MiB of ignored names hid secret files from
  detect without a warning. The first unstaged file and both names of a rename now count as uncommitted.
- Input files are checked against the shipped and the installed policy. The manifest and the policy are
  never read through a link, and other files only when the link stays inside the repository.
- A write to a file with an edited, unrecorded or removed managed block needs `--approve-user-content`.
  Before, only text outside the blocks was checked.
- `apply.mjs diff` masks every `env` value of `.claude/settings.json` and refuses settings that are not
  valid JSON. The settings merge and `validate.mjs` no longer quote such a file in their messages.
- A prepared plan whose action and recorded target state disagree is refused as invalid.
- A manifest record with a malformed `blocks` field is refused for every ownership. Setup never wrote one.
- A new policy must be the shipped one.
- git-safe printed files below a directory such as `.envs/`, because `**/.env*` matches the last name only.
- An installed file or a draft that is not UTF-8 is refused (`APPLY_DIFF_TEXT`), also where lossy decoding made the
  two look equal. An installed policy that is not UTF-8 gives `POLICY_JSON`.
- Recreating a recorded file that was deleted needs `--approve-user-content`. A recorded policy that is missing is
  refused (`APPLY_POLICY_MISSING`), whatever is approved. Validate and every other script that reads the policy fail too
  (`POLICY_IO`, `ENV_POLICY_IO`) instead of using the shipped defaults; detect reports it as a warning.
- Commit compares each file with the approved hash right before its backup. A changed file is not written (exit 5).
- A metadata change of a control file that the policy protects is refused (`APPLY_SECRET_TARGET`) before it is read.
- A manifest or policy that changed or disappeared after prepare is drift, reported before either is parsed or
  another bound file is opened.
- `apply.mjs diff` after prepare shows only bytes whose hash it compared. A target, draft or request file that changed
  or disappeared is drift.
- A policy that is not UTF-8 is refused by every reader, and `env-keys.mjs keys` checks the policy before it opens the
  template.
- The lock check reads the owner file without following a link and prints only its known fields.
- `lock.mjs acquire` reads `VERSION` before it creates the lock (exit 3 when it cannot be read). A missing `VERSION`
  gives `APPLY_SKILL_VERSION` in `prepare` and in `diff`.
- With a `codexGlobScanMaxDepth` out of range, detect and validate report it beside the other policy rows.
- `prepare` stops (exit 2) when it cannot read an existing `plan.json`, and does not overwrite it.
- With a policy that cannot be used, detect names the cause first and says that the secret-path lists are unknown.
- Drafts with `:` or a final dot or space in any part of the name are refused (`APPLY_PATH`).
- A yes/no switch refuses a value: `--confirm-manual-resolution false` used to count as yes.
- Writes are complete or fail. Commit verifies each backup and each written file. Replaced files keep
  their permission bits; vault files are private where the system supports it.
- No draft may target the run area or the lock, and an environment template that changed after the merge
  is no longer overwritten (`APPLY_TEMPLATE_STALE` before prepare, `APPLY_DRIFT` after it).
- The installer refuses protected file and directory names, and links in its source, before it hashes or
  copies a tree. A linked matcher or policy is refused before it is loaded.
- A name that starts with two dots, such as `..data`, counts as inside its directory in every check.
- Detect does not read a configuration file through a link that leads out of the repository.
- `validate.mjs` counts the files it really scanned and no longer reports a Codex snippet that was never
  recorded.
- `validate.mjs` no longer reports prose such as `Password: required, at least 12 characters.` as a secret, and no longer
  requires a canonical prompt in Codex agents other than `reviewer` and `docs_sync`.
- `validate.mjs` warns, and no longer fails, on `@` text in `CLAUDE.md` that is not a path, such as `@Injectable`.
- Detect proposes `adopt` for a repository whose only AI configuration is Codex agents.
- Managed blocks follow nested code fences, and `blocks.mjs upsert` refuses a block that an unclosed fence would hide.
- Commit (exit 2) and rollback (exit 6) stop cleanly, before any change, when the lock cannot be refreshed.
- `lock.mjs acquire` and `heartbeat` report a failed write as JSON (exit 2). A failed acquire tries to remove the lock it created.
- `diff` and `prepare` report every coded error of the computed policy update, such as `RENDER_DEPTH`, without a stack trace.
- Detect and validate no longer count the templates of a skill copy or backup, or the drafts of a run, as instruction files.
- An `@` import in a `~~~` or longer code fence or in a block-level HTML comment no longer counts, and one after it does.
- `validate.mjs` no longer reports `[REDACTED]`, `***`, `this.config.jwtSecret` or `configService.get(...)` as a secret.
  A longer value that only starts like one is still reported.
- `validate.mjs` also checks an `AGENTS.md` or `CLAUDE.md` in the repository root that Git ignores.
- An `@` import in inline code with several backticks, or in a comment indented by up to three spaces, no longer counts.
- A commit whose last journal save fails (exit 5) stays `partial`, so rollback works. Before, `status` could say `committed`.
- Rollback also removes the empty directories of a new file whose write failed.
- `lock.mjs` and `prepare` no longer fail when the system refuses the user name, as in the Codex sandbox on Windows.
- In Codex on Windows the user runs the commit and rollback commands in their own terminal: a `.codex/` created in the
  sandbox made Codex refuse every later command.
- `AGENTS.md` links the project's existing documents, and setup looks there before it calls something unknown.

Kept from the unreleased 3.3.0

- An edited managed block that is kept gets no draft for its file and is reported as an incomplete
  update.
- The reviewer never assumes the default branch. A confirmed review base is recorded in
  `.ai/agents/reviewer.project.md`.
- AGENTS.md states major versions only. Living documents cite file and symbol, not line numbers, and
  state no unverified counts.

See RELEASE-NOTES-4.0.0.md.

## 3.2.0

Fixes for findings 1 to 10 of the 3.1.0 live acceptance and the two 3.0.x reviewer residuals.
The items promised for 3.1.x in RELEASE-NOTES-3.1.0.md ship here, as a minor release, because
two shipped deny patterns, new MUST rules and a new detect output field are additive changes.

- Shipped secret-path policy: root-anchored `env/**` and `cert/**`. Setup's own reads refuse them
  as soon as 3.2.0 is installed; a project that tracks files there stops in Phase 0. A project
  fresh-installed by 3.0.0 or 3.1.0 is recognised as baseline `v3.0.0` and is offered exactly the
  two new coverage rows instead of a full re-review.
- Canonical reviewer: a broken critical or MUST-level rule in a money or state-integrity flow is
  rated HIGH or CRITICAL whatever its current reachability, and makes the verdict block.
- Root CLAUDE.md template: a delegated agent no longer refuses on its own working directory alone;
  root AGENTS.md template: the parent states the start directory in every delegation, and every
  agent keeps managed-block markers intact.
- Documentation mapping: one applicability rule for every mode, with configuration and compiler
  strictness proposals; four Subagents line variants and three agents-block sentences for a
  partial agent layer.
- `detect.mjs` reports installer backups inside the skills directories (`installerBackups`) with
  one warning per tool; the installer itself is unchanged.

Verification: tests/release-3.2.0.test.mjs, tests/v320.test.mjs and tests/bs-doc-map.test.mjs
run in the working tree; the historical gates run only in the reconstructed 3.1.0 view through
tests/run-310-view.mjs. CI runs none of them. The live measurements D1 to D10 ran on 2026-11-24; what they measured and
what stays unmeasured is in RELEASE-NOTES-3.2.0.md ("Measured", "Not measured").

See RELEASE-NOTES-3.2.0.md.

## 3.1.0

On a backend-standards project, `.ai/standards/03-project-architecture.md` (03) becomes the
documentation source of truth. Project-setup detects the layout separately from the setup mode
(a valid stamp, or the BS CLAUDE.md version sentence with its matching 03 import, or an exact
owner decision recorded in root AGENTS.md) and turns nine overlapping documents into
self-sufficient pointers to named 03 sections. Backend-standards itself is unchanged.

Safeguards: substantive content is inventoried and consolidated into 03 through one reviewed
transaction before any original is replaced; declined consolidation keeps the originals and is
reported incomplete. Malformed or conflicting signals hold activation. Pointers and changed 03
request merged ownership, and an undrafted 03 and the instruction files activation relies on are
declared as transaction inputs. A project where BS ran after project-setup is measured first and
then recovered per file (CLAUDE.md, reviewer wrapper, docs-sync wrapper). Read-only agents report
a missing destination in their output and write nothing.

Canonical agents, wrappers, templates, scripts, installer and release builder are unchanged.
Static checks: tests/bs-doc-map.test.mjs and tests/release-3.1.test.mjs. Live acceptance was
measured in both hosts from 2026-11-14 to 2026-11-22 (tests/live/BS-DOC-MAP-ACCEPTANCE.md; results
in docs/plans/2026-11-22-project-setup-v3.1-live-acceptance-results.md of the distribution
repository): reviewer and docs-sync routing held on both, but the Codex reviewer still rates the
seeded money defect INFO, so the claim is narrower than full cross-host compatibility.

Limitations: a later BS re-sync can overwrite consolidated 03 content and PS instructions or
wrappers; the stamp is reconfirmed before prepare but not bound atomically; no safe 03 size
ceiling is established.

See RELEASE-NOTES-3.1.0.md.

## 3.0.0

Final release. The skill source is the rc.4 content; only the version number and the release
headings change. C17 reviewer HEAD identity and Git ownership diagnostics were measured on the
published rc.4 on 2026-11-02 (Windows 11, Claude Code 2.1.311 and 2.1.316, codex-cli 0.163.0).

Every required review completed with the equal-head warning evaluated through git-safe head.
The Git ownership failure was content-free without a grant and the review succeeded with the
exact fixture grant. Two measurement criteria were not met and are recorded as residuals, not
fixed here: the Codex reviewer rated the seeded lost update INFO in two of two runs, and a
Claude reviewer refused to start after the parent changed into a subdirectory (the L16 launch
rule, now seen in the TUI).

Manifest schema 3, policy schemas, approval and rollback behavior remain unchanged.

See RELEASE-NOTES-3.0.0.md. Publication remains a separate authorized action.

## 3.0.0-rc.4

C17 addresses the reviewer HEAD-routing defect and the Codex elevated-sandbox ownership
failure measured on rc.3. git-safe head resolves checkout HEAD without a raw-Git exception.
The reviewer still stops when identity cannot be established and evaluates the existing
equal-head warning.

Git's recognized dubious-ownership refusal now returns GIT_SAFE_OWNERSHIP with a fixed
remedy. Environment-injected configuration remains stripped. The user supplies any
trusted-checkout safe.directory grant through effective global or system configuration.

Living references record the 2026-10-26/27 Windows measurements and their version scopes.
R83-e and A3/L10 passed on rc.3; final 3.0.0 requires the rc.4 host measurements.
Manifest schema 3, policy schemas, approval and rollback behavior remain unchanged.

See RELEASE-NOTES-3.0.0-rc.4.md. Publication remains a separate authorized action.

## 3.0.0-rc.3

C16 addresses the R83-e subdirectory-launch failure and the A3/L10 incomplete-review failure.
Root Claude instructions require a repository-root session start and refuse work after a
positively established subdirectory start. This is an instruction mitigation, not host
enforcement; nested Claude templates remain unchanged.

git-safe grep now uses extended regular expressions and a content-free pattern probe after
a status-128 content failure with empty stdout. cat remains one path per call, with clearer
usage text.
Canonical reviewer and docs-sync instructions permit bounded correction of GIT_SAFE_ARGUMENT
and GIT_SAFE_PATTERN rejections only; other failed or denied reads still stop.
Both Codex wrappers recognize that canonical exception; their other restrictions and both
Claude wrappers remain unchanged.

Living references record the dated Windows host measurements and their limitations.
The hooks-selftest entry-guard comment now marks 8.3 short-name behavior untested.
Manifest schema 3, policy schemas, ownership, approval and rollback behavior are unchanged.

R83-e and A3/L10 require re-measurement after this candidate is released. See
RELEASE-NOTES-3.0.0-rc.3.md. Publication remains a separate authorized action.

## 3.0.0-rc.2

Review rules candidate: Adversarial, Consumer, Boundary and Contract passes; reachable
findings beyond the plan and sibling-instance checks; recorded-drift documentation updates.
Adds capture-once validation, per-item isolation, guarded stack prerequisites, real-validator
fallback checks, outcome contracts, trusted log classification and computed-overflow handling.
Adds external-review prerequisites, blocked-preamble guidance and generated testing standards.

C14 adds the optional docs-sync project-rules hook with reviewed merged ownership and documents
backend-standards adoption without losing project rules, Claude imports or the version stamp.
It also closes the C13 prose-check command and fence residuals. Backend-standards 3.0.0 and
toolchain-config integration remain separate work.

External-review prerequisites also reach installed projects through the root AGENTS.md managed
block. They remain instructions, not an automated preflight or permission to transmit content.

C15 adds client-visible value and response-path checks to docs-sync, with same-claim repairs
across permitted living docs. The reviewer adds Adversarial pass checks for hand-copied value
sets without exhaustiveness guards, preserving normal severity for misread fallbacks.

Manifest schema 3 remains unchanged. V2 validation rejects schema 3;
this is not a retrofitted pre-write guard in every old command.
Roll back project state with the tooling used for the update before reverting the installed skill.
Existing projects receive the instructions through reviewed managed updates.

Automated acceptance and pending host measurements are described in
RELEASE-NOTES-3.0.0-rc.2.md. Publication remains a separate authorized action.

## 3.0.0-rc.1

Security and permissions candidate: anchored policy migration, trusted-checkout review,
raw-Git hooks, managed-allow retirement, script-only template handling and doctor diagnostics.
Manifest schema 3 requires a paired skill/project upgrade. V2 validation rejects schema 3;
this is not a retrofitted pre-write guard in every old command.
Roll back project state with rc.1 tooling before reverting the installed skill.
Automated acceptance and pending host measurements are described in
RELEASE-NOTES-3.0.0-rc.1.md. Publication remains a separate authorized action.

Review corrections: a rerun never copies the shipped policy defaults over an installed policy, and
apply refuses a policy draft that is invalid, lowers the schema or drops installed entries outside
the reviewed migration workflow (APPLY_POLICY_REGRESSION, exit 3). The never-read boundary is the
shipped defaults plus the installed policy. Other spellings of a protected target (ASCII case, a
trailing dot or space, a ":" stream suffix; the control files, the manifest and every catalog
runtime target) are refused with APPLY_PATH (unsafe path: <target>, exit 3). Script entry checks
accept junction and real-path launches, the raw-Git hook blocks --config-env alias overrides, and
stale wording is corrected.

## 2.0.0
Release of the `2.0.0-rc.13` source, unchanged in function. Only `VERSION` and release documentation changed
(`RELEASE-NOTES-2.0.0.md`, `README.md` status and limitations, this entry, the version placeholder in
`tests/live/LIVE-ACCEPTANCE.md`). Final review of rc.13: "no remaining findings within scope; ready for 2.0.0".
Known environmental limitation, documented and not a release blocker: on Windows native, secret-path controls stop
the agents' tools and commands that name a file, but not a subprocess that reads files itself; see
`RELEASE-NOTES-2.0.0.md`.

## 2.0.0-rc.13
Single fix from the rc.12 Windows review (no design change, no features). Regression test R40.
- P2 detect: only the documented `skillOverrides` states (`on`, `off`, `name-only`, `user-invocable-only`, exact
  spelling) take part in the precedence merge. Invalid values (null, booleans, numbers, objects, arrays, other
  strings, other case or surrounding whitespace) are skipped, so the lower valid value stays in effect, and they are
  reported in `invalidOverrides` and as warnings. rc.12 let an invalid higher-layer value displace a valid lower
  "off" and re-count a disabled copy.

## 2.0.0-rc.12
Single fix from the rc.11 Windows review (no design change, no features). Regression test R39.
- P2 detect: `skillOverrides` values are merged per key in precedence order (user -> shared project -> project-local)
  and only keys whose effective value is "off" disable a copy. rc.11 collected any "off" from any layer, so a
  higher-precedence "on"/"name-only" was ignored and an active copy could be dropped from conflict accounting.
  Managed policy and command-line settings are not visible to detect and are not inferred.

## 2.0.0-rc.11
Fixes from the scoped rc.10 Windows review (no design change, no new agents). Regression tests R35–R38.
- P1 secret-input guard: checks the canonical destination as well as the spelling (a junction/symlink alias of a
  protected directory, inside or outside the repo, is refused); refuses input that cannot be resolved; callers read the
  canonical path. rc.10 copied synthetic secret bytes into a draft through `innocent -> secrets`.
- P2 detect overrides: a `skillOverrides` key disables a copy only if it equals that copy's runtime identity
  (`project-setup` for user/repo, `anthropic-skills:project-setup` for claude.ai-synced). Plugin skills are never
  reported as disabled by `skillOverrides` (excluded by Claude Code); a note explains instead.
- P2 detect links: linked skill folders are reported (tools follow them), de-duplicated by canonical target; the
  scanner never recurses through links (no cycles) and ignores dangling links.
- P2 prepare: a present-but-malformed user `permissions`, `permissions.allow` or `permissions.deny` value is user
  content; replacing or "repairing" it needs `--approve-user-content`.

## 2.0.0-rc.10
Fixes from the first live acceptance run (Windows 11, Claude Code 2.1.295, Codex 0.160.1) plus a self-review.
Regression tests R29–R34. No design change, no new agents.

Live findings
- prepare (P1): pre-existing files the skill does not own (no manifest entry, no managed blocks) could be changed
  without `--approve-user-content` (live: v1 `CLAUDE.md` and `.claude/agents/reviewer.md` in migrate-v1). Now any
  change to such a file other than adding new managed blocks needs explicit approval; managed files may not lose or
  reorder blocks; `.claude/settings.json` drafts must keep every user key and only append to `permissions.allow/deny`.
  A rejected target no longer cascades into a misleading "not a target" ownership error.
- validate: problems in user-owned settings keys (hooks, env, an existing `$schema`) are warnings. Live: a legacy hook
  the user chose to keep made validation fail. Broken managed permissions still fail.
- detect: scans nested `skills/synced/<id>/` folders for both tools; honours Claude `skillOverrides: "off"` and Codex
  `config.toml` `[[skills.config]] enabled = false`; reports profile-only disables without discounting them; warns
  when the repo copy itself is disabled; finds `claude.cmd` / `.exe` shims; reports when running inside Claude Code.
- canary: re-running `setup` for a run id replaced entries instead of duplicating them (live: 8 results for 4 files).
- AGENTS.md template names the custom agents and forbids ad-hoc substitutes (live: Codex once spawned `review_range`).
- Codex snippet header and `references/codex.md`: on the non-admin Windows sandbox Codex 0.160.1 refuses to start with
  the deny-read profile (measured).

Self-review (gaps found before handing over)
- `blocks.mjs upsert --content`, `merge-claude-settings --allow-file`, `env-keys --keys` refuse secret-pattern files
  before opening them. rc.9 copied a secret into a draft (`--content .env`) and printed its value in a JSON parse
  error (`--allow-file .env`). Verified on rc.9.
- git-safe blocks `-L`/`--line-range`/`--contents` (prints file content directly). Defense in depth: rc.9 was not
  exploitable because git refuses `-L` together with the pathspec git-safe always adds.

Documentation
- `references/claude.md`: three ways v1 reaches a session and how to retire each; CLAUDE_CONFIG_DIR does not isolate
  claude.ai-synced skills; `--continue` keeps the old skill list; measured protection matrix on Windows native;
  use `--permission-mode default` for setup.
- `references/codex.md`: subagents default-on, judge by thread name, user skills visible under custom CODEX_HOME,
  `--no-daemon` for SUN_LEN, measured profile refusal.
- `references/security.md`: run canaries in a lab folder (AGENTS.md makes in-project attempts inconclusive).
- `references/modes.md`: update mode never rephrases unchanged facts (zero diff).
- `references/migration-v1.md`: expected `--approve-user-content` for v1 files.
- `tests/live/LIVE-ACCEPTANCE.md`: setup rules learned live.

## 2.0.0-rc.9
Two recovery fixes from the rc.8 Windows review (no design change). Regression tests R27a–d, R28; R11 updated.
- P1 apply rollback: `inProgress` is written to the journal before the first change, every restored file is
  checkpointed, per-file rename/write/delete errors are captured (backup kept, entry unresolved), and completion is
  recorded only if the final journal write succeeds. New state `rollback-in-progress` blocks prepare/commit in every
  run; `cleanup` now fails closed for any state other than fresh/committed/rolled-back/aborted-before-write unless
  `--confirm-manual-resolution`. Previously an I/O error left `committed: true`, a new run could start, and cleanup
  deleted the only recovery copy.
- P2 installer rollback: every selected backup is verified before any target changes — the full-directory snapshot
  digest recorded when the copy was moved aside (new), or, for installed-copy backups, inventory + no links + install
  tree hash. Undigested legacy backups are refused unless `--accept-unverified-backup`. Previously a corrupted
  backup was restored and reported as ok.

## 2.0.0-rc.8
Fixes from the consolidated rc.7 Windows review (no design change). Regression tests R24–R26.
- P1 apply rollback: backup bytes must match the journal's pre-run hash before the target is touched; altered,
  truncated, partial or wrong-file backups leave target and backup as found and make the rollback incomplete (exit 6).
- P2 installer rollback: one transaction across targets (registered before the first mutation, phase recorded,
  full revert on any failure, measured end state of every target reported; backups/displaced copies kept if the
  revert itself fails). Exit 4 now covers a reverted rollback as well as a reverted install.
- P2 lock: missing, unreadable, or malformed `owner.json` is unknown ownership; release fails closed (exit 2), even
  for the claimed owner. Recovery is a separate `break --confirm-unknown-owner`, which cannot break a lock whose
  owner is known. `status` reports `ownerReadable`.
- reviewer: findings must be reachable in the current code; hypothetical future components go to Open questions or
  INFO suggestions (from the live Claude review of the fixture).
- detect: `installsNote` states the install list is a filesystem scan; SKILL.md Phase 0 confirms active copies from
  the running tool's own skill list (live Codex showed a synced location the scan cannot see).

## 2.0.0-rc.7
Two targeted fixes from the rc.6 Windows review (no design change).
- detect / installer: paths are canonicalised with `fs.realpathSync.native` when available (new `canonicalPath` in
  lib) before de-duplication. The JS `realpathSync` can keep Windows 8.3 short names, so one directory was counted as
  two (R21 failed on Windows). R21 now also covers a link/junction alias everywhere and an explicit 8.3 alias on
  Windows.
- make-fixture: generated `live-env.ps1` / `live-env.sh` first remove every inherited `GIT_*` variable (GIT_DIR,
  GIT_WORK_TREE, GIT_INDEX_FILE, GIT_CONFIG_COUNT/KEY_n/VALUE_n, GIT_CONFIG_PARAMETERS, ...), then set the isolated
  values. New R23a (sh) / R23b (PowerShell) source the generated files under a hostile environment and run real git
  (rev-parse, commit, author, signature, remaining variables). Each skips when its shell is not on PATH.

## 2.0.0-rc.6
Acceptance-kit and detector fixes from the rc.5 preflight review (no design change). Regression tests R21–R22.
- detect: skill copies are grouped per tool (Claude: user/repo/plugin; Codex: ~/.agents, legacy CODEX_HOME, repo);
  a warning is raised only for two copies visible to the same tool (`installConflicts`). Honours
  `CLAUDE_CONFIG_DIR` and `CODEX_HOME` for user-level locations and settings.
- tests/live/make-fixture.mjs: the wallet fixture now contains a real, executable lost-update defect in one of two
  neutral, randomly assigned change commits and a behaviour-preserving control change; no hint comments. An oracle
  executes base/control/defective ledgers under concurrency at creation time and the fixture fails to build unless
  the proof holds. Expected findings and the oracle live in `<out>.meta/`, outside the fixture tree.
  Full git isolation (inherited GIT_* dropped, generated global config, empty hooks/templates, signing off, fixed
  dates) plus `live-env.ps1/.sh` for live-test terminals.
- LIVE-ACCEPTANCE: L08/L10 review concrete SHA ranges (defective and control) with identical neutral prompts and a
  scoring rule applied only after all reviews are recorded; the empty `HEAD~0..HEAD` range is gone.

## 2.0.0-rc.5
Documentation only (rc.4 Windows review, P3). `references/state-and-apply.md` crash/interruption guidance now matches
the lifecycle guard: recover the unresolved run, then retry with a new run id; same-id `prepare` only when no journal
was created. Added the `aborted-before-write` row to the lifecycle table. No changes to skill code.
- Added `tests/live/` (not installed): `make-fixture.mjs` and `LIVE-ACCEPTANCE.md` for isolated live Claude/Codex
  acceptance testing.

## 2.0.0-rc.4
Fix from the rc.3 Windows review (no design change). Regression tests R18–R20.
- P1 run lifecycle: a run writes at most once and its journal is never reset. prepare/commit are refused (exit 7)
  once the run has a journal (committed, partial, rolled back, aborted mid-commit), and in any run while another run
  is partial or rollback-incomplete. Retries use a new run id. `status` reports `state`.
  Previously, re-preparing and committing a partially applied run replaced its journal, and a later rollback
  reported `complete` while leaving earlier writes in place.

## 2.0.0-rc.3
Fixes from the rc.2 Windows review (no design changes, no new agents). Regression tests R13–R17.
- P1 run-dir links: every read/write in the run, lock, and canary areas is re-validated from the repository root at
  the moment it happens (`secureDir` refuses any other anchor); linked leaf files refused; exclusive temp + rename;
  commit checks the run chain before the first write (exit 2). Covers `vault/backup` replaced after init, `vault`,
  nested backup dirs, drafts, rollback restore source, and pre-placed backup symlinks.
- P1 installer: each target is journalled before its first mutation; failure in any phase (before backup, backup
  metadata, install rename) restores that target and all earlier ones; the reported end state is re-measured.
  Backup metadata moved next to the backup; unexpected entries in an installed copy count as local modification.
  Failpoint env renamed to `PROJECT_SETUP_TEST_FAILPOINT=<target>:<phase>`.
- P2 ownership binding: `ownership.json` / `managed-keys.json` validated at prepare, embedded in the plan with
  hashes; commit uses the embedded copy and aborts if either changed.
- P2 TOML: new strict TOML 1.0 parser (`scripts/toml.mjs`) replaces the subset validator; agrees with Python
  `tomllib` on a 76-case corpus (verdicts and values); date/time = unsupported = failure.
- P2 wildcard exceptions: sound glob overlap (`scripts/globs.mjs`) replaces sample-path matching; unmodelled
  syntax defers. Soundness property-tested against the matcher used elsewhere.

## 2.0.0-rc.2
Implementation fixes from the rc.1 review (no design changes, no new agents). Each item has a regression test in
`tests/run-tests.mjs` (R01–R12).
- git-safe: revision arguments must resolve to commits (blocks `HEAD:.env`, `:.env`, blob/tree ids); `--no-index`,
  `--stdin`, `--pathspec-from-file`, `--git-dir`, `-O` blocked; pathspec/config-altering git env removed; excludes icase.
- apply: prepare records each draft's SHA-256 and prints `planSha256`; commit requires `--approved-plan` and aborts
  (exit 4, nothing written) if the plan or any draft changed.
- Run ids validated everywhere; `.ai` / run / lock / canary directories reject symlinks and junctions and must
  resolve inside the repo.
- Rollback undoes only the run's own writes (journal keeps pre-hash and expected-write hash); any skipped file makes
  it incomplete (exit 6) and cleanup refuses without `--confirm-manual-resolution`.
- Installer: preflights all targets, never changes anything if one is blocked, detects local edits regardless of
  version, refuses to replace unversioned (v1) copies without `--replace-unversioned`, switches all targets with
  revert on failure, non-zero exit codes, `verify` exits 5 on mismatch, rollback picks the newest backup by time.
- apply rejects drafts that change content outside managed blocks (or user-edited full files) unless the file is
  explicitly approved with `--approve-user-content`.
- Vault accepts env templates only.
- Settings merge holds back managed denies that would cancel a user `!` exception and reports them (`needsDecision`).
- validate: real TOML-subset parse for Codex wrappers; shape checks for `.claude/settings.json` and the manifest;
  `ok:false` + exit 1 on any failure.
- canary probe/verify without canaries: exit 3, verdict INCONCLUSIVE.

## 2.0.0-rc.1
Shared Claude Code + Codex setup.
- AGENTS.md is canonical; CLAUDE.md imports it. Nested instruction files are created as AGENTS.md/CLAUDE.md pairs.
- Canonical agents in `.ai/agents/` with thin Claude (`.claude/agents/*.md`) and Codex (`.codex/agents/*.toml`) wrappers.
- One secret list (`data/secret-paths.json`) renders Claude denies, a Codex permission-profile snippet, and git pathspec excludes.
- No agent reads any `.env*` file; `env-keys.mjs` exposes key names and value classification only.
- Transactional apply: drafts → prepare → reviewed diff → commit (re-verify, backup, journal, manifest last) → rollback.
- Ownership model: full files, managed blocks, managed keys, merged living docs. Line-ending-insensitive hashing.
- Modes: fresh, empty-repo, migrate-v1 (provenance only), adopt, add-claude, update.
- Canary protocol and capability report: controls are claimed only where measured.
- Fixes from v1: `.claudeignore` (no effect) retired; malformed PostToolUse hook reported; SQL "Bash" denies reported as
  ineffective; no automatic allow-listing of package scripts; DB change policy detected instead of imposed;
  TypeScript version taken from manifest/lockfile, not tsconfig.
