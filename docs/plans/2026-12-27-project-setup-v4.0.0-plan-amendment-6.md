# project-setup 4.0.0: amendment 6

Date: 2026-12-27. Status: frozen. Extends the 4.0.0 plan and its amendments 1 to 5.
Source: an independent evaluation of the final state. Changes 1 and 2 were reproduced; both defects are also in 3.2.0.
The owner approved the scope. Paths are relative to `project-setup/`.

## Why

git-safe is the reader that agents are told to trust. It prints secrets stored below a directory such as `.envs/`, and it
leaves protected files out of a review without saying so, so that a reviewer can approve code it never saw.

## What this supersedes

- The 4.0.0 plan and amendment 5 kept more secret patterns and a Node check out of scope. Changes 3 and 8 bring them in.
- The 4.0.0 plan and amendment 1 expect an ordinary update from 3.2.0 (and the 3.3.0 state, which has the same policy) to stage no
  policy draft and to ask nothing about it. The new defaults end that: the update stages the policy, its record
  moves from `full` to `keys`, and prepare asks for `--approve-user-content` for the policy path. Automatic `include` removes the
  coverage question only, not that approval.
- The rule that a tracked protected file always stops setup. Change 4 adds one confirmed way forward.
- The promise that review-diff never lets Git read protected content. It stays for every call that produces a patch. The
  names-only count of change 2 is the exception.

## Changes

1. **Files below a `.env*` directory** (`assets/tools/git-safe-core.mjs`, `data/secret-paths.json`). Today `**/.env*` matches
   only the last path component.
   - The fixed rule of git-safe becomes two entries, `**/.env*` and `**/.env*/**`, each added when the installed policy
     lacks it. An older or narrowed installed policy cannot switch either off.
   - The shipped defaults get `**/.env*/**` directly after `**/.env*`. The never-read set of `scripts/validate.mjs` gets it too.
   - The canonical agents, `assets/templates/AGENTS.md`, `references/security.md` and `SKILL.md` name such directories where they
     name `.env*` files. Phase 0 uses the installed reader only when the installed policy covers both
     entries, whatever version the manifest names, and otherwise reads no history: a declined runtime update can leave an old
     reader behind a new manifest.
2. **Omitted files are reported** (`assets/tools/review-diff.mjs`, `git-safe-core.mjs`, both canonical agents). Counts only. The
   new lines never name a file; exit codes and existing stdout lines stay.
   - `review-diff`: a second header line, always present, directly below the identity line and before the blank line:
     `# omitted-protected=<N>`. N counts distinct selected names that the effective policy protects, review artifacts
     excluded. With `--head`: names changed between merge-base and head. Without it: names from one
     `diff-index --name-only -z` against the merge-base, joined with the protected untracked files. With `--out` the line is in the artifact.
   - The exclusions of the patch call stay as they are and do not depend on the count. A failed or malformed inventory
     refuses the whole result. Git may read a file itself, clean filters included, to settle a doubtful timestamp,
     as `git status` does; a touched file with equal content may be counted. The documentation says "may have changed".
   - `diff`, `show` and `log -p`: when N is not 0, one line on stderr after a success. For `diff` and `show`:
     `git-safe: omitted <N> protected path(s) in the selected range; this output is not complete`. For `log -p`:
     `git-safe: omitted <N> protected path(s) in the whole selected history, also beyond -n`. `-n0`, `log` without `-p`,
     `ls`, `grep`, `cat` and `head` print nothing new.
   - Reviewer: the report begins with the identity line, then the count line, then the equal-head warning. When N is not 0, a verdict of
     `approve` is written as `approve, except <N> protected path(s) not reviewed`, never bare; every verdict lists
     `<N> protected path(s) not reviewed` under what could not be reviewed. An artifact without a count line comes from an older
     reader: both agents stop after its header, report the review as incomplete and ask for a new artifact. docs-sync reports the
     number too. Neither agent tries to find or open the files.
3. **More secret patterns** (`data/secret-paths.json`): `**/id_ecdsa*`, `**/id_dsa*`, `**/*.ppk`, `**/.netrc`, `**/_netrc`,
   `**/.pgpass`, `**/.git-credentials`, `**/credentials.json`, `**/.kube/config`, `**/.docker/config.json`. The entries and metadata
   of the old patterns do not change. `*.tfvars` stays out because it often holds plain configuration.
   - **Baselines** (`scripts/migrate-security-paths.mjs`). The unedited default of 3.2.0, normalized hash
     `929e43a618fba062bc5950e5f91595fb197d4fcfc7e04ee02b6ce4dab80b3eca`, becomes a second known prior baseline, `v3.2.0`: the current default
     without the 11 entries of changes 1 and 3. `v3.0.0` is the current default without those 11 and the two of 3.2.0. As today, the
     current default wins a tie, and a prior list exists only when the desired policy holds all its added entries.
   - The automatic-include rule accepts `v3.2.0` like `v3.0.0`. An unedited project is offered only the new coverage.
4. **A tracked protected path that holds no secret** (`SKILL.md` Phase 0 step 2, `references/security.md`, detect's warning). The run
   still stops and lists the names; the root `.env.example` stays exempt. The user decides for each path, without the agent
   opening it:
   - a secret, or unsure: setup stays stopped until it is removed from Git and rotated;
   - the user confirms that this path holds no secret, for example source code, a public certificate or an example without
     values: setup may continue. Setup does not omit or narrow a pattern that protects a confirmed path. Agents do not
     read it, docs and reviews do not cover it, and the report lists it as a gap.
   - When the installed reader or policy does not protect the path, because an update of them was declined, the report says so.
     Moving the code out of that directory makes it reviewable.
5. **An older skill does not touch a newer project** (`scripts/lib.mjs`, `detect.mjs`, `apply.mjs`). One shared comparison by semantic
   version, prereleases included, build metadata ignored. When the `skillVersion` of a valid manifest is newer than the running
   `VERSION`, or is not a semantic version:
   - detect reports status and mode `unsupported`, treats the manifest as unusable for ownership as it does for schema 2, and
     gives one message: use project-setup `<recorded version>` or later, or, for an unreadable version, restore the manifest from
     Git. An unreadable value is `null` in the output and never printed. The schema 2 message does not change, and the
     evidence names the real cause.
   - When detect cannot read its own `VERSION` (`unknown` today), it warns that the versions were not compared.
   - `diff` before prepare and `prepare` refuse with `APPLY_SKILL_OLDER`, exit 3, before any draft is judged. Rollback, lock and
     the commit of a prepared plan do not change.
   - `SKILL.md` step 3: `unsupported` means stop and follow the message.
6. **Text that is not UTF-8** (`scripts/apply.mjs`). The existing `isText` rule is applied to the raw bytes of the installed file and
   of the draft, for draft and vault sources, before their first conversion to a string: in the analysis of
   `diff` and `prepare` after the path and secret refusals and before the template record, the action and the reasons; in the
   review of a prepared plan after the drift checks. The refusal is `APPLY_DIFF_TEXT`, exit 3, also for an action that would be
   `unchanged`, and names the target only. An installed policy that is not UTF-8 fails with `POLICY_JSON`, as in git-safe.
   The owner repairs the encoding or defers the file; setup never converts it.
7. **Deleted and changed files** (`scripts/apply.mjs`).
   - A `create` from a draft whose target has a record in the installed manifest needs `--approve-user-content`, for every
     ownership, with the reason `recorded file is missing from the project`. A first setup asks nothing new. A name that
     `--approve-user-content` cannot carry (it splits at commas) is restored by hand or deferred. A deleted
     environment template keeps its manual step.
   - A policy that is recorded but absent is refused in `diff` and `prepare` with `APPLY_POLICY_MISSING`, exit 3, whatever is
     approved: the owner restores it from Git or a backup. The review of a prepared plan and commit refuse a plan that was
     bound without the recorded policy in the same way; a policy that disappears after prepare stays drift, exit 4. Today only
     the instructions say so.
   - In commit, one read of the target, manifest included, before its backup and journal entry must give the hash that the
     plan approved (absent stays absent). Otherwise that file is not written and commit fails like any failure in the
     middle: exit 5, `appliedSoFar` (empty at the first write), rollback offered. A change between this check and the write
     itself remains possible; the release notes say so.
8. **Node version** (`scripts/lib.mjs`, `detect.mjs`, `validate.mjs`). Supported: 22 and 24; on Windows, 22 means 22.23 or later.
   Another version gives a warning in detect and a `warn` row `node-version` in validate, with the running version and the
   supported ones. Nothing is refused, exit codes stay, and a supported version adds no row. The comment in `lib.mjs`
   that names Node 18 is corrected.

The implement lane updates what this makes wrong in the references, `evals/evals.json`, `CHANGELOG.md`, `RELEASE-NOTES-4.0.0.md` and
root `TODO.md`, where it also records: a `merged` file that gains a managed block asks again on every update; `ls`, `grep` and
`log` without `-p` do not report omissions; the canary does not prove the new patterns; the guard does not see Git behind `xargs`,
`timeout`, `nohup`, `sudo` or `find -exec`.

## Out of scope

Shorter update reviews, a smaller instruction set, removal of the allow retirement, splitting `apply.mjs`, new guard parsing,
new canary paths, names of omitted files, and other secret patterns.

## Probes

Git for Windows, 2026-12-27: `diff-index --name-only -z` on a protected file with a required clean filter that fails exits 0, lists it when
its size or content may differ, and leaves the index file byte-identical. A clean filter that works can run once.

## Acceptance

- Each change has tests that fail before and pass after:
  - 1: `.envs/.production/.postgres`, `.env.d/prod`, a nested and an upper-case directory, for `cat`, `diff`, `show`, `log -p`, `ls`,
    `grep`, `review-diff` (tracked, staged, untracked, committed-head) and detect, with the current policy, the 3.2.0 policy and a
    policy that omits both entries. `src/env/x.ts` stays readable. The single-pattern expectations of the matcher stay.
  - 2: N of 0, 1 and several; only protected files changed; staged, deleted, untracked, ignored and selected by path; one name
    both staged as deleted and untracked counts once; `--out`; the 1 MiB limit with the new line; a review artifact is not counted; exact
    header lines and exact stderr; fixture names that occur nowhere else appear in no output; a failing and a working clean
    filter; an injected failure, broken framing and invalid UTF-8 of the names call give no output and no artifact; the index file unchanged; the tests that prove that no patch call reads protected content stay effective.
  - 3: every new pattern matches and a near miss does not. A fixture of the real 3.2.0 policy, checked against its hash, replaces
    the current policy in the 3.2.0 and 3.3.0 upgrade tests and mutations; the runtime-only update keeps its own test. Updates from unedited 3.0.0 (13 new entries) and 3.2.0 (11),
    an edited, a recorded and an unknown one, a missing added entry. One complete update from 3.2.0 with policy, settings and
    all seven runtime files (`review-diff.mjs` now differs too): approvals, rendered Claude and Codex controls, validate, rollback,
    and a second run without changes.
  - 5: older, equal, newer, numeric prereleases on both sides, build metadata, not a version (its value nowhere in the output), a
    protected `VERSION`, no manifest, schema 2; nothing written on refusal.
  - 6: a Windows-1256 file, UTF-16, a NUL byte, a byte order mark (accepted), a file that equals its draft only after lossy
    decoding, an environment template with matching record, a bad draft, a prepared plan, a bad policy.
  - 7: each ownership deleted, with and without approval; a deleted file with a comma in its name; an absent policy with a `full` and a `keys` record, with approval, and
    in a plan that was prepared without it; a file
    changed, created or deleted during commit at the first, a middle and the manifest write, also metadata-only; a rollback
    afterwards restores what was applied and keeps the user's change.
  - 8: 20, 22.22, 22.23, 23, 24 and 25 for Windows and Linux through a function that takes version and platform; the warning
    appears once in detect and once in validate with an injected version, and exit codes stay.
- Evals cover the instructions: both header lines and the qualified approval (11, 37), docs-sync, change 4 with a confirmed, an unsure
  and a mixed answer, and a declined runtime update followed by a second setup (6), and an artifact without a count line.
- One new mutation for every condition in code that one replacement can isolate; `P24`, `P38` and `P120` are adapted. All are caught. No size
  ceiling rises and no rule is lost.
- `npm run test:ps` passes on Windows and on Linux with Node 22 and 24.
- A live update from an unedited 3.2.0 project and a live fresh setup on throwaway repositories.
