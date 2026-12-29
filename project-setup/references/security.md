# Security: secrets, reviews and proving controls

## 1. Secret paths

`data/secret-paths.json` holds the shipped defaults. A project's effective policy is its installed
`.ai/security-paths.json`: the managed `patterns` plus the project's own `projectPatterns`. Rendered
controls and git-safe use the effective policy; git-safe also protects every `.env*` file and
everything below a `.env*` directory, whatever that policy says. Setup's own refusal set is wider: the shipped defaults **and** the installed policy,
whatever the project omitted. An invalid, linked or unreadable installed policy fails closed. For policy
changes see `references/state-and-apply.md`, "Policy changes". Never hand-edit rendered output
in a project.

The defaults cover `env/` and `cert/` only at the root: `**/env/**` would also match configuration code
such as `src/config/env/*.ts`.

`.env.example` is protected on purpose: real values often end up in templates, so no agent reads any
`.env*` file. The one exception is the reviewed env-keys and apply flow (`SKILL.md`, rule
2); it authorizes no other script and no change to user-level denies.

`.gitignore` does not protect files that are already tracked. Each path in `secrets.trackedSecretPaths` needs the
user's decision before any draft, on every run that writes. Name an earlier confirmation
(`TODO.md`, the last report) in the question:

- A secret, or unsure: stopped until it is removed from Git and rotated.
- The user confirms that it holds no secret (source code, a public certificate, an example without
  values): setup may continue. Never omit or narrow a pattern that protects it. Agents do not read
  it, docs and reviews do not cover it, and the report lists it as a gap, also saying so when a declined
  update leaves it unprotected.

Ask too whether every earlier version is free of secrets, and record each answer after `init`, before the drafts:

```text
node <SKILL_DIR>/scripts/confirm-paths.mjs --run-id <id> --path <path> [--history | --withdraw]
```

`--history` only if the user said it of every version. The manifest then holds their Git object ids. Until other
content appears, detect does not ask about the path, and leaves it out of `secrets.history` once every version is
recorded. `--withdraw` when the user no longer vouches for a path: it counts as unconfirmed again.

`secrets.history` lists every other protected name that a commit of a local ref ever added, without reading
content. The check sees no secret in another
file, no submodule and no ref that was not fetched.

## 2. Diffs, history and committed files

Setup, the reviewer and docs-sync read diffs, history and committed files only through
`node .ai/tools/git-safe.mjs <command>`, except detect's check and `confirm-paths.mjs` (names and object ids). Until it is installed, setup reads
nothing else (`SKILL.md`, Phase 0). Its four files are reviewed and staged as one unit. Its error text lists
the supported forms. Other work may use normal Git
under the critical rules of `AGENTS.md`.

`head` prints the checkout's resolved HEAD commit ID. Reviewers MUST use it, compare full IDs and
stop if identity cannot be established: otherwise the equal-head warning silently disappears.

- `-n<k>` limits log content, not the names-only policy inventory, which walks the full range.
- `diff`, `show` and `log -p` print the number of omitted protected paths on stderr when it is not zero; `ls`, `grep` and
  `log` without `-p` do not.
- Paths are literal and relative to the repository root. Secret checks ignore case; Git object
  lookup does not. The reader needs the installed policy and refuses an unknown policy schema.
- Requires Git 2.31 or later. The reader keeps the user's global and system Git configuration,
  including `safe.directory`, and removes keys injected through the environment.
- An English "detected dubious ownership" failure in root discovery gives `GIT_SAFE_OWNERSHIP`. Localized text, a
  preceding warning or an older Git gives `GIT_SAFE_REPOSITORY`, which does not prove that the
  repository is absent. Agents MUST stop on both, without fallback access or an automatic
  configuration change; the fix is in `references/codex.md`, "Git ownership
  in the Codex Windows sandbox".
- Path rules are not a content scanner: secret content copied or hard-linked to an allowed path can
  still appear in a review diff.

### Trusted reviews (the orchestrator's side)

```text
node .ai/tools/git-safe.mjs review-diff --base <ref> [--head <ref>] [--out <file>] [-- <paths>...]
```

- Start every review from a trusted checkout. Review another person's branch through its resolved
  commit objects (`--head`) from the trusted base checkout; never check it out, create a worktree
  for it or start an agent session there.
- With `--head`, local changes are excluded. Without it, the result is the merge-base against the
  working state: staged, unstaged and non-ignored untracked files. Clean or process filters
  configured for tracked files may run; they are trusted configuration.
- Untracked files are shown raw. One with a NUL byte in its first 8,000 bytes is one binary line; a
  text file over 1 MiB is refused.
- A protected selector is refused; protected files below a selected directory are omitted. The second
  header line, `# omitted-protected=<N>`, counts those that may have changed; a touched
  file with equal content may count. An artifact without that line comes from an older reader: make a new one.
- Output, header included, is limited to 1 MiB and refused whole above it. A refused result, an
  empty or partial artifact or a narrowed subset is not a completed review: after narrowing, record
  the reviewed subset and the scope still unreviewed.
- The orchestrator, never a reviewer, may use `--out`, never shell redirection, with a new file directly
  under `.ai/.run/review/`, for example `20261019T123456789Z.diff`. If the name exists, stop; do not retry.

## 3. Load verification

Use "Load verification" in `references/claude-code.md` or `references/codex.md`, for the tool you
run in.

## 4. Capability report

One table per run, filled from observations only:

| Control | Claude Code <ver> | Codex <ver> |
|---|---|---|
| Instructions loaded (AGENTS.md via import / native) | verified / not verified | … |
| Shared agents load canonical definitions | … | … |
| Command isolation (OS sandbox) | enabled / not enabled / unavailable | profile active / legacy sandbox / none (+backend) |
| Isolation of secret reads | not verified by setup | not verified by setup |

A control that failed, is inconclusive or is not verified is a gap; an established state is
not.
