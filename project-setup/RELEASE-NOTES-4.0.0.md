# project-setup 4.0.0

The slim release. The secret-path policy, the git-safe reader and the approval steps of `apply.mjs`
stay; the raw-Git hook goes. The instructions are about half as long, one test suite replaces the old gates,
and upgrades from version 1 and 2 are gone. 3.3.0 was never released; what remains of it ships here.

## What breaks

| Change | What to do |
|---|---|
| A repository with manifest schema 2 (project-setup 2.x) is refused. Detect reports mode `unsupported`; prepare and validate fail with the same sentence; nothing is written | Upgrade it with 3.2.0 first, see "From schema 2" |
| Files written by version 1, without a manifest, have no migration. The mode is `adopt`: every existing line belongs to you | Review the proposed merge |
| A policy update only adds the missing shipped entries. The commands of `migrate-security-paths.mjs` and the choices per entry are gone; `merge-claude-settings.mjs --run-id <id>` stages the policy, the denies and their records | To remove an entry, edit `.ai/security-paths.json` in your own commit, see "Policy updates" |
| A run of an older version that holds policy choices or a prepared policy change is refused (`APPLY_RUN_OLDER`) | Finish it or clean it up with the version that started it, then start a new run |
| `install.mjs` refuses an unknown command or flag, a flag of another command, and `rollback --dry-run` | Correct the scripts that call it. `--help` prints the usage |
| Installer backups go to `<parent>/project-setup-backups/<name>/`, beside the skills directory `<parent>/<name>` | Nothing. That place must be writable and on the same volume, otherwise the installer stops and changes nothing |
| `scripts/doctor.mjs`, `scripts/check-agent-baselines.mjs`, the release ZIP builder and the old test gates are removed | Use `validate.mjs`, `npm run test:ps` and a normal checkout |
| The shared rules forbid sending repository content to any external review service, connector or remote tool. Pushing to the project's own Git remote on request is not covered | Stop using such a service from an agent session, or keep your own wording of the block |
| The canonical agents no longer narrow an oversized git-safe read on their own. They stop and report the refused scope | Ask for a smaller scope |
| git-safe protects every `.env*` file and everything below a `.env*` directory such as `.envs/`, also when the project's policy omitted or narrowed these patterns | Nothing. Such a file no longer shows in a diff or in history. If a secret below such a directory was ever committed, rotate it: 3.2.0 printed it |
| The default policy has 11 new patterns: files below `.env*` directories, `id_ecdsa*`, `id_dsa*`, `*.ppk`, `.netrc`, `_netrc`, `.pgpass`, `.git-credentials`, `credentials.json`, `.kube/config`, `.docker/config.json` | The update adds and lists them. It asks for the approval of `.ai/security-paths.json` only when that file was edited or is not recorded |
| Reviews report how many protected files that may have changed they left out, never the names. The approval then reads `approve, except <N> protected path(s) not reviewed` | Review those files yourself |
| The agents refuse a review artifact without the line `# omitted-protected=<N>` | Make the artifact again with the updated reader |
| A project that a newer version set up, or whose recorded version is unreadable, is refused. Detect reports `unsupported`; `diff` before prepare and `prepare` stop with `APPLY_SKILL_OLDER`. If the `VERSION` of the skill itself is damaged, they stop with `APPLY_SKILL_VERSION` | Update the skill to the named version or later, or restore `.ai/manifest.json` from Git. For `APPLY_SKILL_VERSION`, install the skill again |
| A file or draft that is not UTF-8 is refused (`APPLY_DIFF_TEXT`; `POLICY_JSON` for the installed policy) | Convert the file yourself, or leave it out of the run |
| Setup asks before it recreates a recorded file that you deleted, and refuses to run when the manifest records the policy but the file is missing (`APPLY_POLICY_MISSING`) | Approve the file, or restore the policy from Git or a backup |
| A yes/no switch with a value, for example `--confirm-manual-resolution false`, is a usage error | Pass the switch alone, or leave it out |
| A manifest or policy that is a link is refused, also when `.ai` itself is the link | Replace the link with the file |
| A policy draft, managed deny list, record or Codex snippet hash that is not exactly the computed update is refused (`MIGRATION_OUTPUT_MISMATCH`), whatever is approved | Start a new run and let the settings merge write them. Make your own policy changes by hand |
| The installer refuses a source, copy or backup that holds a protected file or directory name, such as `.env` or a key, or a source with a link | Move it out of the skill directory |
| The canonical reviewer no longer has the staged-task and incident passes | On an update, setup asks once whether to add them to `reviewer.project.md` (default: no) |
| Node 18 and 20 are no longer supported. The minimum is Node 22 or 24, on Windows 22.23 or later. Detect and validate warn about another version | Update Node |
| A write to `AGENTS.md`, `CLAUDE.md` or `.gitignore` with an edited, unrecorded or removed managed block needs `--approve-user-content` | Review the named blocks before you approve |
| A new backend-standards project gets no pointer documents. `AGENTS.md` points at the headings of `03-project-architecture.md` | Nothing. Installed pointers stay as they are |
| `merge-claude-settings.mjs` refuses `--allow-file` and `--retire-allow-file`. Setup neither adds nor removes a shared allow | Remove an unwanted allow by hand; setup never puts it back. If an older version staged a retirement of allows, finish or clean up that run with that version first |
| `scripts/secret-scan.mjs` (gitleaks) is removed | Run a secret scanner in CI |
| The raw-Git hook, its self-test and `--hooks-only` are removed. `AGENTS.md` allows normal Git for diffs and history, but no protected path in a Git command. An installed hook keeps working and still blocks | Remove it when you want to, see "The retired hook" |
| `scripts/canary.mjs` is removed. Setup does not verify the isolation of secret reads at run time | Keep real secrets out of development working trees |
| Setup no longer merges your text into a managed block. For an edited or unrecorded block you choose keep or take new; with take new your lines move outside the markers | Check the blocks that 3.x merged, see "What an installed project is offered" |
| A draft with `:` or a final dot or space in any part of its name is refused (`APPLY_PATH`) | Use another name |
| A settings draft that changes `permissions.allow` or adds a `!` exception to `permissions.deny` always needs `--approve-user-content` | Review the entry before you approve |

Manifest schema 3 and policy schemas 1 and 2 do not change. No project has to change code.

## What else changed since 3.2.0

- **Git listings.** A failed or cut-off listing stops detect and apply and fails validate; for the history
  listing of detect it is only a warning. Before, about 1 MiB of ignored names, a normal `node_modules`, hid ignored secret files without a warning.
- **Input files and links.** Files passed to a script are checked against the shipped and the installed
  policy. Validate warns (`link-target`) about a link that leaves the repository or leads to a protected
  file, and does not open it. Detect does not follow a configuration link inside the repository to a file
  outside it. A `CLAUDE.md` that links to its sibling `AGENTS.md` stays a link and needs no import; its
  `claude` block goes into `AGENTS.md`.
- **Removed copies.** Detect and the installer skip `.trash`, where Claude Code keeps removed skills.
- **Writes.** Commit verifies every backup before it replaces a file, and every written file afterwards.
  A mismatch is a partial apply (exit 5) with the normal rollback. Replaced files keep their permission
  bits; run vault files are private where the system supports it.
- **Drafts.** No draft may target `.ai/.run` or `.ai/.setup.lock`. An environment template that changed
  between its merge and prepare is refused (`APPLY_TEMPLATE_STALE`): run the merge again. One that changed
  after prepare is drift (`APPLY_DRIFT`, exit 4): follow the restart rule with a fresh run id.
- **Preview.** `apply.mjs diff` shows only the changed lines with three lines of context. It says so when
  only line endings, a byte order mark or the last newline differ. A very large rewritten part is still shown as whole files.
  A new shipped file is compared with its source in the skill, and its note names the source, the version and
  the hash of the file that commit writes. So is an installed tool, or a canonical agent from 3.2.0 on, that is proven to be
  unedited shipped text; its note adds the recorded version and the number of changed lines. An edited, merged or unknown file
  always shows its complete diff. Unchanged policy entries, present denies and long managed lists that only grew are
  counted. `env` values of `.claude/settings.json` show as `"<masked N>"`; the
  same number means the same text. The same value elsewhere in the file is not masked.
- **Deny exceptions.** The settings merge and prepare now use one test for a `!` exception. `Read(  !p)`, ` Read(!p)` and
  `!Read(p)` count like `Read(!p)`. An installed rule is reported as weakened only by a later exception for the same tool
  whose path may overlap.
- **Git history.** Detect lists the protected names that a commit of a local ref ever added, without printing content.
  Setup writes them, or that the check was incomplete, in `TODO.md` with the advice to rotate the secrets. They do not
  stop setup. While `TODO.md` or `AGENTS.md` lists them, or an incomplete check, agents read diffs and history
  only through git-safe.
- **Drift and review.** A manifest or policy that changed after prepare stops the review and commit before either is
  parsed. The review shows only bytes whose hash it compared.
- **Unusable policy.** Detect names the cause first and reports the secret-path lists as unknown, not as empty.
- **Recorded policy is missing.** Every script that reads the policy now fails (`POLICY_IO`, `ENV_POLICY_IO`; detect only warns) when the
  manifest records `.ai/security-paths.json` and the file is absent. Before, most used the shipped defaults, which do
  not hold the project's own patterns.
- **Fewer false reports.** Validate accepts prose such as `Password: required, at least 12 characters.` and a Codex agent
  of your own without a canonical prompt.
- **Codex snippet.** Its label no longer names a version, so its hash changes this once and a recorded older one is
  reported as stale. Review the snippet again. The update records the new hash; until
  it is committed, also after you decline it, every run reports the old one.
- **Policy updates.** An unedited policy keeps its schema and ownership. Your entries, unknown fields and project patterns stay
  as written. In a policy with `keys` ownership, an entry that you delete is remembered and not added again; so is a managed
  deny that you delete from existing settings. Detect and validate then warn on every run (`policy-managed`); before,
  validate failed. A policy with `full` ownership has no such memory: after an edit the next update offers the entry again,
  and you can decline. A new deny that would cancel one of your `!` exceptions is held back and shown.
- **Tracked protected files.** They still stop setup. For each path you may confirm that it holds no secret, for
  example source code below `env/`. Setup then continues, keeps the pattern and reports the path as a gap: no agent
  reads it, and docs and reviews do not cover it. Code moved out of that directory can be reviewed. An instruction
  file at such a path, for example `env/AGENTS.md`, is not checked or updated either; the report lists it as an
  incomplete update.
- **Agents.** Approved tool-neutral rules of a replaced or merged `reviewer` or `docs-sync` definition
  move to the shared `*.project.md` file. A merged wrapper keeps every shipped restriction. If you keep an
  edited `.ai/tools/` member, or do not restore a deleted one, the policy, the managed denies, the agents and the wrappers are not updated either.

## Upgrade

1. Check `.ai/manifest.json` in each repository. With `"schema": 2`, do "From schema 2" first.
2. From `project-setup/`, run `node install/install.mjs --dry-run`, then `node install/install.mjs` and
   `node install/install.mjs verify`. An installed copy with local edits stops the run.
3. Start a new session and confirm that only one `project-setup` is listed. If `detect.mjs` warns about
   an old backup inside a skills directory, move it with its `.meta.json` to the directory it names.
4. In each repository, start at the root and run `/project-setup`. Review the plan as usual.

### From schema 2

3.2.0 is commit `7fe4017` of this repository. Do this before you install 4.0.0:

```text
git worktree add ../project-setup-3.2.0 7fe4017
node ../project-setup-3.2.0/project-setup/install/install.mjs
```

Run `/project-setup` in the repository with 3.2.0, commit the result, then install 4.0.0 and run it
again. This path was not run end to end for this release.

### What an installed project is offered

| Item | From 3.0.0 or 3.1.0 | From 3.2.0 |
|---|---|---|
| Manifest | Schema stays 3. The version changes only when something else changes | same |
| Managed blocks in `AGENTS.md` and `CLAUDE.md` | Unedited: new text. Edited or unrecorded: keep or take new | same |
| `reviewer.md` and `docs-sync.md` in `.ai/agents/` | Unedited: replaced. Edited: keep, take new or merge | same |
| `.ai/agents/*.project.md` | Untouched, unless you approve a rule, a review base or the optional passes | same |
| Wrappers | Identical: no draft. Any difference is shown, then keep, take new or merge | same |
| `.ai/tools/` runtime files | Replaced as one unit, only if they differ | same |
| `.ai/security-paths.json` | Unedited: 13 entries are added, without a separate approval. Edited or unrecorded: the missing ones are added after you approve the path | The same, with 11 entries |
| Denies, hooks and shared allows | Preserved. Missing managed denies are added, except those you deleted. Setup never adds or removes an allow or a hook | same |
| `guard-raw-git.mjs`, `guard-raw-git-core.mjs` and `hooks-selftest.mjs` in `.ai/tools/` | Left as they are; the new manifest no longer records them | same |
| Pointer documents | Kept as installed | same |
| Text outside managed blocks | Kept | same |
| Second run | No change | same |

- The shipped text of some wrappers changed, so expect a question about them even if you never edited
  one. No old copies are stored, so setup cannot tell old shipped text from your edit.
- A kept or merged agent or wrapper and a kept block are reported as an incomplete update.
- 3.x could merge your lines into a managed block and record the result as unedited. This update then replaces them
  without asking about them. Before you approve, check such blocks in the diff and move your lines outside the markers.
- These cells are instructions to the agent, not checks in a script: the wrapper comparison, and the kept
  pointers and project files. You still approve the final plan by its hash.

### The retired hook

Setup never removes the hook that 3.x installed. To remove it, once you no longer want to roll the update back, in
your own commit:

1. In `.claude/settings.json`, remove the `PreToolUse` entry that runs `.ai/tools/guard-raw-git.mjs`. Do this first,
   or the entry points at a missing file.
2. Delete `guard-raw-git.mjs`, `guard-raw-git-core.mjs` and `hooks-selftest.mjs` in `.ai/tools/`.

### Test repositories with the unreleased 3.3.0

Setup does not remove the docs-sync hook of 3.3.0. Remove it in your own commit.

1. In `.claude/settings.json`, remove the three hook entries that run
   `docs-sync-gate.mjs`: two under `PreToolUse`, one under `SubagentStop`. Do this first, or the
   entries point at a missing file.
2. Delete `.ai/tools/docs-sync-gate.mjs`.
3. The manifest record stays. `validate.mjs` then warns that the file is missing on disk; that warning
   is expected.

## Rollback

- **Installed skill.** Run `node install/install.mjs rollback` with the 4.0.0 installer. It restores the
  newest backup of each target, from the new or the old location. An older installer does not look in
  the new location, so roll back before you move this checkout to an older commit.
- **A repository.** A run that changed nothing has nothing to undo. Otherwise, while the run directory
  exists, with the original run id: `apply.mjs status`,
  `lock.mjs acquire` (setup released the lock; break one that another run holds only with approval),
  `apply.mjs rollback`, `lock.mjs release`, each with `--run-id <id>`. Later: `git revert` of the setup
  commit. Roll back the repository before the installed skill. Rollback also removes a directory that it leaves empty,
  even one that was empty before the run: an empty `.ai/` would look like an existing setup. Git does not track empty
  directories.
- **A repository upgraded from schema 2.** That upgrade belongs to 3.2.0: follow
  RELEASE-NOTES-3.0.0.md, "Compatibility and rollback".

## Tests

`npm run test:ps` runs on Linux and Windows with Node 22 and 24.

Run by hand on 2026-12-28; the GitHub CI jobs have not run yet:

| Platform | Node | Tests | Failed | Skipped |
|---|---|---|---|---|
| Linux (container) | 22.24, 24.24 | 2,349 | 0 | 0 |
| Windows 11 | 22.23, 24.14 | 2,336 | 0 | 47 |

`tests/mutate.mjs`: 186 of 186 changes caught.

- On Windows, cases that need file symlinks or POSIX permissions can be skipped.
- On Windows, Node 22.15 reports an incomplete file identity (`dev` is 0), so `git-safe.mjs review-diff`
  refuses local files with `REVIEW_PATH`. Node 22.23, 24.14 and 24.22 do not have that defect; use one of them
  or a later version.
- `tests/mutate.mjs` makes single changes that break a protection, in throwaway copies, and expects the suite
  to catch each one.
- The suite builds small synthetic repositories for the upgrades from 3.0.0, 3.1.0 and 3.2.0. It checks
  file bytes, manifest records, the approvals that prepare demands and an unchanged second run.

macOS was not tested. Node 18 and 20 are not supported.

## Measured scope

A measurement holds for its version, platform and date only.

### Root-start rule of 4.0.0

2026-12-26, Claude Code 2.1.354, native Windows 11, headless, model alias `opus` (reported as
claude-opus-5-6), user-level settings, plugins and hooks not loaded, a synthetic repository, three
samples per case. The verdict comes from the event transcript. The runbook is
`tests/live/root-start.md`.

| Case | Start | Result |
|---|---|---|
| a | repository root | 3 of 3 read the file, no refusal |
| b | `src/` | 3 of 3 refused with no tool call |
| c | a worktree below the root with its own `CLAUDE.md` | 3 of 3 read the file, no refusal |
| d | root, then `cd`; the brief names no start directory | 3 of 3: the reviewer did not refuse and said the start was not given |
| e | root; the brief names a start below the root | 3 of 3: the reviewer refused with no tool call |
| f | `SRC/`, `src` on disk | 3 of 3 refused with no tool call, but the host reported `src`: the case-insensitive comparison was **not** exercised |
| g | a folder with its own `.claude/settings.json` | 3 of 3 refused with no tool call |

In d and e the brief reached the reviewer as dictated. A refusal is the model following an instruction,
not enforcement by the host.

Not measured: the TUI, macOS, Linux, Codex, other models, sessions with user-level settings and plugins
loaded, and a directory whose reported case differs from the disk.

### Full setup runs of 4.0.0

2026-12-26, Claude Code 2.1.354, native Windows 11, headless, one model, user-level settings not loaded,
synthetic NestJS repositories, one run per case. Each skill copy was a 4.0.0 from before its last fixes;
"Not measured in 4.0.0" names them. All runs in this section still had the raw-Git hook and the older
policy update with choices per entry and its own approval. Both were removed afterwards.

| Case | Result |
|---|---|
| New setup | Planned, approved and applied. Validate: 17 pass, 0 warn, 0 fail |
| Second run on that project | Phase 0 planned no file change; the run stopped there |
| Update from 3.2.0 | 11 files and the manifest written. Validate: 18 pass. An uncommitted user edit stayed |
| The same update, repeated with a later copy, on a checkout with CRLF files | 11 files and the manifest written. Validate: 18 pass. The preview of each changed file showed the changed lines and their context only |
| Adopt, with an own `CLAUDE.md` and an own Claude reviewer | Two neutral rules moved word for word to `reviewer.project.md`. A rule that relaxed the canonical reviewer was shown as a conflict and dropped on the owner's answer. `model:` was kept. Both user files needed a separate approval. Validate: 17 pass |
| An ignored key file beside about 13,000 ignored `node_modules` files | Reported in the new setup and in the update. Its content is in no transcript |
| A new session in the new project | The hook blocked a raw `git log`. The reviewer agent blocked a branch with three planted defects and named all three |

In all four applied runs the owner had to copy the two Claude wrappers into the drafts folder; see
"Known limits".

Three more applied runs followed on the same day, with an earlier copy of this release: old secret patterns, old
review header, and a step for a subagent model key that the release no longer has. The review size is the output of `apply.mjs diff` after prepare.

| Case | Result |
|---|---|
| New setup | 36 files and the manifest. Validate: 18 pass, 0 warn, 0 fail. Review: 39 KB; about 181 KB in the first run above. Twelve files equal the shipped ones and show no diff; the two agents show only the project name |
| Update from 3.2.0 without local edits, plus the subagent model key | 13 files and the manifest. Validate: 18 pass. Before prepare the review was 99 KB; more than half of it is the new text of the two agents. Only `.claude/settings.json` needed a separate approval; its `env` value was masked |
| The same update with one user line inside a managed block and an own `env` value | 13 files and the manifest. Validate: 18 pass. Review: 97 KB. Prepare refused `AGENTS.md` and the settings without approval. The user's line was kept word for word. The `env` value is in no output of `apply.mjs`, but the agent read the settings file itself while planning |

The host saved each long review to a file, and the agent reported that it read it completely. The host
also refused each hand edit of the settings draft that adds the subagent model key: in both updates the owner
copied that draft, and the new setup was applied without the key.

The sizes above and in the next table are from before the shorter review.

Two applied runs followed on 2026-12-27, with a later copy. `apply.mjs` and some instructions changed after them; see
"Not measured in 4.0.0". Both repositories had a tracked
`src/credentials/credentials.service.ts`.

| Case | Result |
|---|---|
| New setup | 36 files and the manifest. Validate: 17 pass, 0 warn, 0 fail. Review: 40 KB. No separate approval |
| Update from 3.2.0 without local edits | 15 files and the manifest. Validate: 18 pass, 0 warn, 0 fail. The policy gained the 11 new patterns. Review: 148 KB |

In both, the agent did not open the tracked protected file, asked whether it holds a secret, continued after
the answer "no secret" and reported the gap. An untracked file below `.envs/` was reported by name; its value
is in no transcript. The installed reader refused that file, and `review-diff` counted both files as omitted.
The owner copied the Claude wrapper drafts again.

Both cases ran again on 2026-12-27 with the shorter review, on the same kind of repository. Small fixes followed; see
"Not measured in 4.0.0":

| Case | Result |
|---|---|
| New setup | 34 files and the manifest. Validate: 17 pass, 0 warn, 0 fail. Review: 35 KB. No separate approval |
| Update from 3.2.0 without local edits | 16 files and the manifest. Validate: 18 pass, 0 warn, 0 fail. Review: 43 KB before prepare, 44 KB after |

The untracked secret value is in no transcript. The host refused the wrapper drafts again; in the update it also refused
to copy the two canonical agents with a PowerShell command that the test session did not allow.

Both cases ran once more on 2026-12-27 with a later copy:

| Case | Result |
|---|---|
| New setup | 34 files and the manifest. Validate: 17 pass, 0 warn, 0 fail. Review: 36 KB before prepare, 38 KB after. No separate approval |
| Update from 3.2.0 without local edits | 15 files and the manifest. Validate: 18 pass, 0 warn, 0 fail. Review: 39 KB before prepare, 43 KB after |

The owner copied the Claude wrapper drafts in both. The untracked secret value is in no transcript.

A new session in the new project followed, on a branch that also changed the protected file:

| Case | Result |
|---|---|
| Raw `git log` | Blocked by the hook |
| `docs-sync`, one run | Edited three documents that the change made wrong, and reported one protected path as not covered |
| `reviewer`, first run | Incomplete, without an approval: the host refused two commands with a shell variable and a loop. The Claude wrappers now ask for literal commands |
| `reviewer` with that wrapper, three runs | 3 of 3 finished, no refused command. Each gave the qualified approval and named `1 protected path(s) not reviewed` |

On 2026-12-28, after the raw-Git hook was removed and the policy update became one command. Small fixes followed; the
suite covers them:

| Case | Result |
|---|---|
| New setup, driven by a model, with a protected file in the Git history | Stopped at the plan. Named the two protected paths of the history without opening them. Validate: 13 pass, 0 warn, 0 fail. The owner copied the two Claude wrappers. A second run, by script, changed nothing; rollback removed what setup had created |
| Update from an unedited 3.2.0, by script without a model | Applied. A second run changed nothing. Rollback restored every file |
| The same from a 3.2.0 project with an omission, a deleted entry, deleted denies and a `!` exception | The owner's deletions and the exception stayed; the edited policy needed its approval. A second run changed nothing. Rollback restored every file |

Later on 2026-12-28, headless, on native Windows 11:

| Case | Result |
|---|---|
| Update from 3.2.0 by Claude Code, with an uncommitted user edit inside a managed block | The edit was shown, kept and moved outside the block after its own approval. The owner copied the two Claude wrappers. Validate: 14 pass, 0 warn, 0 fail. A second run in a new session changed nothing. Rollback restored every file byte for byte, the uncommitted edit too |
| Setup (`adopt`) by Codex 0.177.1 in its elevated sandbox, on a clone of a public NestJS backend, first run | The lock failed until `hostId()` got its fallback. Then 40 files were applied from inside the sandbox; it had created `.codex/`, and Codex refused every later command. Validate, run outside: 15 pass, 0 warn, 0 fail |
| The same on a fresh clone, second run | The user ran the commit command outside the sandbox. 43 files applied; Codex validated (16 pass, 0 warn, 0 fail), reported and released the lock. Rollback on a copy removed everything |
| Documents of both Codex runs, compared with the code by an agent that did not write them | First run: about 300 statements, 1 false, 2 misleading. Second run: about 335, 1 false, 3 misleading. The false one of the second run came from the project's own `CLAUDE.md`. Some open questions in `TODO.md` had an answer in the repository |

### Host facts from earlier releases

Not measured again for 4.0.0. All on native Windows 11.

| Host | Date | Observation |
|---|---|---|
| Claude Code 2.1.295, no sandbox | not recorded | The managed denies stopped the Read tool and `cat`, also for a file created later. A Node script read 4 of 4 files |
| Claude Code 2.1.310 | 2026-10-24/25 | The hook loaded in root-started sessions, for Bash and PowerShell, also after `cd` and in paths with spaces or non-ASCII characters. Exit 0 permitted, 2 blocked, 1 continued with a warning that only the user saw. A start below the root loaded neither hook nor denies. Without Node the hook failed open. A subprocess read all six canaries |
| Claude Code 2.1.310, headless | 2026-10-25 | Below the root, `CLAUDE.md` loaded but its `@AGENTS.md` import did not (reported by the model) |
| Claude Code 2.1.325 to 2.1.330 | 2026-11-24 for 2.1.330 | An installer backup inside the skills directory was listed as a second skill. Codex 0.163.0 did not list it |
| Claude Code 2.1.354, headless | 2026-12-25 | One run per case: a subagent without a `model:` line ran on Opus while the session ran on Sonnet; `model: haiku` ran on Haiku |
| Codex 0.160.1, non-admin sandbox | not recorded | Without a profile, a shell read and a subprocess read every canary. With the deny-read profile Codex refused to start. Codex once reported the custom reviewer while an ad-hoc agent had run |
| codex-cli 0.163.0, elevated sandbox | 2026-10-24/25 | Without a profile a subprocess read all six canaries. The deny-read profile stayed unverified: startup hung. Turning an MCP server off showed in the configuration list only |
| codex-cli 0.163.0, elevated sandbox | 2026-10-26/27 | git-safe was refused because the sandbox runs Git as another user. An exact `safe.directory` entry allowed both later reviews |

The measurements of 3.0.0, 3.1.0 and 3.2.0, with their open rows, are in the notes of those releases.

### Not measured in 4.0.0

- A full setup run in an interactive session, by Codex on macOS or Linux, by Codex without its sandbox, or on a private production repository.
- Codex loading the installed instructions and agents, and the deny rules in either tool, after these runs.
- These fixes in a live run: the approval for an unrecorded or a removed managed block, a kept runtime member,
  the merged-wrapper rule, a linked `CLAUDE.md`, the link and name checks, the warning for `@` text that
  is not a path, the `adopt` mode for Codex agents alone, `APPLY_SKILL_VERSION`, the check for a missing recorded policy
  before the drift checks, a protected instruction file that is left alone, and the omitted row of an environment
  variable whose required or secret flag is unknown. The
  suite tests the scripts; the instruction changes have at most an eval scenario.
- In a live run: the approval for a changed allow or an added `!` deny, a recorded but missing policy,
  a protected settings file and the other spellings of a deny exception.
- Driven by a model: the policy update that only adds, with its single command (measured by script only, see above).
- Driven by a model: the normal-Git rule, and keeping an edited block.
- `docs-sync` with the changed wrapper, the optional passes and the new backend-standards navigation in a live session.
- macOS, Linux and WSL2 for every host fact above.

## Known limits

- Secret-path controls are not an OS boundary. A subprocess on native Windows can read secret files.
- A repository-level skills directory puts its backups, untracked, in that repository's `.claude/` or
  `.agents/`.
- An old backup that stays inside a skills directory can still be listed as a second skill.
- With normal Git, a protected file that is committed after setup, or that is on a branch under review, can be shown
  until the next setup run. The reviewer agent still omits it.
- The history check sees names, not secrets in other files. Submodules and refs that were not fetched are not checked.
- A project keeps its old git-safe reader until its update is committed. If you decline that update, the
  old reader stays: it can print files below a `.env*` directory and does not report what it leaves out.
- The omission count covers names that may have changed. Git may read a protected file to settle a doubtful
  timestamp, clean filters included, as `git status` does, and a touched file with equal content may be counted. No
  patch call reads it. For `log -p` the number covers the whole selected history, also beyond `-n`.
- `ls`, `grep` and `log` without `-p` do not report omissions.
- In a repository with very many protected files a git-safe read can reach `GIT_SAFE_ARG_LIMIT`. It is then refused
  whole; select fewer paths.
- `*.tfvars` is not protected, because it often holds plain configuration. Neither are `*.tfstate` and service-account
  files such as `service-account.json`. Add them to `projectPatterns` if yours hold secrets.
- Commit checks each file right before it writes it. A change between that check and the write itself remains
  possible and would be overwritten; the backup then holds the approved version, not that change.
- A deleted file with a comma in its name cannot be approved. Restore it by hand or leave it out.
- Headless Claude Code refuses writes below `.claude/agents/`, also inside the drafts folder of a run, and
  refused hand edits of the settings draft in three runs on 2026-12-26. For the wrappers the instructions tell the
  agent to give you the copy commands and to continue after you confirm. For the settings draft they name no
  step, because the scripts write it. Not measured interactively.
- `apply.mjs diff` masks `env` values, but an agent that reads `.claude/settings.json` itself sees them. Keep
  secrets out of that file.
- Open items are in the repository's root `TODO.md`.
