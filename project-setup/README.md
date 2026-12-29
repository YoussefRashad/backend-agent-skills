# project-setup 4.1.0 - skill source

The single source of the shared Claude Code + Codex `project-setup` skill. Edit it here, never in an
installed copy. RELEASE-NOTES-4.0.0.md says what breaks after 3.x, how to upgrade, what was measured and
how to go back. CHANGELOG.md lists what 4.1.0 changed.

Secret-path controls work at the tool level. They are not an OS security boundary: on native Windows
a subprocess started by an agent can still read secret files. Keep real secrets out of development
working trees.

```
SKILL.md              entrypoint: workflow, rules
VERSION, CHANGELOG.md
references/           loaded by the agent when a step says so
assets/               agent definitions, wrappers, templates, project tools (git-safe)
data/                 shipped secret paths; list of the runtime files
scripts/              Node scripts without dependencies, JSON output
install/install.mjs   installer            (not installed)
tests/                one test suite       (not installed)
evals/                agent-level scenarios (not installed)
```

## Using it on a repository

- You MUST start Claude Code at the root of the target repository. A session started below the root
  can run without the deny rules and the shared rules, and `cd` does not repair it. Stop
  and restart at the root before any file read, Git command or project tool.
- You MUST commit the installed setup before you start worktree sessions. A worktree created before
  that commit may have no `CLAUDE.md` of its own, and is then refused under the outer checkout's rule.
- Normal Git may be used in the project. It can print a protected file that Git tracks or once tracked: the
  critical rules of `AGENTS.md` say when to read only through git-safe.
- `GIT_SAFE_OWNERSHIP` in the Codex Windows sandbox: see `references/codex.md`, "Git ownership in the
  Codex Windows sandbox".
- On a backend-standards project, `.ai/standards/03-project-architecture.md` owns the architecture
  facts: see `references/backend-standards.md`.

## Install

Supported: Node 22 and 24, on Windows 22.23 or later. Run from `project-setup/`:

```text
node install/install.mjs --dry-run              show the plan; change nothing
node install/install.mjs                        install or update both tools
node install/install.mjs --replace-unversioned  also replace a copy without install metadata
node install/install.mjs verify                 exit 0 only if every target matches this source
node install/install.mjs rollback               restore the newest backup of each target
node install/install.mjs --help
```

The default targets are `~/.claude/skills` and `~/.agents/skills`. Change them with
`--targets claude,codex`, `--claude-dir <dir>` and `--codex-dir <dir>`. Each command accepts only its
own flags; an unknown one changes nothing.

| Exit | Meaning |
|---|---|
| 0 | Done |
| 1 | Usage error, or an unusable source or target |
| 2 | A plugin also provides project-setup. Handle it, then pass `--plugin-handled` |
| 3 | Blocked; nothing was changed. The output gives the reason for each target |
| 4 | Staging, switch or rollback failed. The output says whether everything was put back |
| 5 | `verify` found a difference |
| 6 | Rollback is not possible; nothing was changed |

- All targets are checked before one changes. An installed copy with a local edit or an unexpected
  top-level entry blocks the run: move the edit to this source, or remove the copy.
- A file or directory name that the shipped secret policy protects, in this source, an installed copy or
  a backup, stops every command before a file of that tree is hashed or copied. The message names the
  path only. A link among the source files to install also stops every command.
- Backups live beside the skills directory, outside skill discovery: for `~/.claude/skills` that is
  `~/.claude/project-setup-backups/skills/`. The directory must be writable and on the same volume.
- Installers before 4.0.0 kept backups inside the skills directory. Rollback still reads them there.
  A host can list such a backup as a second skill; `detect.mjs` says where to move it, together with
  its `.meta.json`.
- Rollback restores a backup only when its recorded digest matches. A backup without a digest needs
  `--accept-unverified-backup`: inspect it by hand first. That flag does not accept a backup that
  contains a link or has a damaged `.meta.json`. Any backup of a target with damaged metadata stops the
  rollback, also an older one, because it is then not certain which backup is the newest.
- The check for a plugin copy uses `CLAUDE_CONFIG_DIR` when it is set. The default target does not: pass
  `--claude-dir`.

After an install, start a new session in each tool and confirm that only one `project-setup` is
listed.

## Trusted-checkout reviews

Review other people's branches with the reviewer from your base branch, or on GitHub. Never open an
agent session on someone else's branch. An untrusted checkout controls agent definitions,
instructions, settings, hooks, the security policy and executable helpers, so starting an agent there
already gives that branch control of the session. Project-setup cannot detect or prevent that mistake.

- The reviewer stays in the trusted base checkout and reads the other branch through resolved commit
  objects: `review-diff --base <ref> --head <ref>`, then `git-safe.mjs cat`, `ls` and `grep` at the
  resolved head. It never checks out, switches to, fetches or creates a worktree for that branch.
- An excluded file, such as `.envrc`, can still be executable. Exclusion from agent reads is not a
  safety review: a human must review such code before running or trusting it. The header line
  `# omitted-protected=<N>` of `review-diff` counts such files that may have changed and names none.
- Path rules are not a content scanner. They cannot detect secret content that was copied or
  hard-linked to an allowed path, and cannot guarantee that a review diff is free of secrets.

## Review-lane launcher prerequisite

An external launcher for a Codex review lane must meet this before it starts a worker. Instructions
alone cannot. The agent-side wording is in `references/codex.md`, "Review-lane launcher
prerequisite".

- Disable apps and plugins with `--disable apps --disable plugins`, and each MCP server defined in
  configuration with `-c mcp_servers.<name>.enabled=false`. Do not name plugin-provided servers:
  disabling plugins removes them, and naming them can make Codex fail to load its configuration.
- Run `codex mcp list --json` with the worker's flags, effective directory, configuration and
  profile. Refuse to launch unless every listed server has `enabled: false`. If discovery or this
  check fails, the lane is not ready.
- Do not read authentication files for this check. Keep the user's profile and settings: no
  ignore-user-config shortcut, no full access, no weaker sandbox to make the lane start.
- Configuration coverage and zero observed connector calls do not prove that a tool is absent. Record
  that evidence separately.

## Tests

From the repository root:

```text
npm run test:ps                       the whole suite, with node --test
npm run check                         format and version stamps of the repository
node project-setup/tests/mutate.mjs   manual: breaks protections one at a time, in throwaway copies
```

CI runs `test:ps` on Linux and Windows with Node 22 and 24. It does not run `mutate.mjs` or the live
measurement in `tests/live/root-start.md`; run them before a release that changes a protection or the
root-start rule. Fixtures live in the temp directory.

The suite checks scripts, file bytes, sizes and references. It does not prove that Claude Code or
Codex loads or obeys anything. `PROJECT_SETUP_TEST_FAILPOINT` injects installer failures for the
tests; leave it unset.
