# Codex specifics

Several features are beta upstream. Record the Codex version
from `detect.mjs` and verify at runtime.

## Instructions and skills

- Codex reads `AGENTS.md` files from the project root down to the directory where it was started,
  closer files later. `AGENTS.override.md` exists upstream; the skill never creates one.
- Project docs load up to a byte budget (32 KiB by default). Content past it is not seen.
  `validate.mjs` fails above 32 KiB and warns above 150 lines.
- There is no import syntax. `@path` is plain text; put paths in backticks and say when to read
  them.
- Skills load from `.agents/skills` (working directory up to the repository root) and from user and
  admin locations. The installer's default is `~/.agents/skills`; pass `--codex-dir` if your build
  uses another. Never let two copies with the same name be discoverable.
- Use `--no-daemon` with a long `CODEX_HOME` path: the background server fails on it. Never copy
  `CODEX_HOME` to shorten the path; that duplicates credentials.

## Custom agents (`.codex/agents/*.toml`)

- Required keys: `name`, `description`, `developer_instructions`. Other config keys act as a config
  layer for that agent.
- Wrapper names are `reviewer` and `docs_sync` (files `reviewer.toml`, `docs_sync.toml`). Do not
  reuse the built-in names `default`, `worker` or `explorer`.
- Codex spawns a custom agent only when asked ("spawn the reviewer agent to review <range>"). Judge
  success by the thread name in `/agent` (`/root/reviewer`): Codex can create an ad-hoc agent and
  still report that the custom one ran.
- **Never put `sandbox_mode` in a wrapper.** It makes Codex use legacy sandbox settings instead of
  permission profiles, which silently drops deny-read rules for that agent.
- Each wrapper loads its canonical definition first and stops if that file is missing or unreadable.
  It also carries the local-read, no-connector and no-fallback rules, so they apply before that
  read.

### Merging a wrapper

`references/update-agents.md` decides keep, take-new or merge. A merge starts from the complete
shipped file. Compare the installed top-level keys and tables with it and list every one it does not
define, including `default_permissions`, for approval. Put kept top-level
keys immediately before the `developer_instructions = """` line and kept tables after the last line.
These need an explicit decision, never silent removal: a key both versions define with different
values, a user-added `sandbox_mode`, and syntax that `scripts/toml.mjs` reports as an error or
unsupported.

### Read-only reviewer (the owner's choice)

Subagents inherit the parent session's permissions. For an OS-enforced read-only reviewer, the owner
adds the `project-setup-readonly` profile from the snippet to their user config, verifies it, and only
then adds `default_permissions = "project-setup-readonly"` to `.codex/agents/reviewer.toml`. Setup
neither adds nor verifies it. Without it the reviewer is read-only by instruction only; the report
says so.

## Permission profiles (secret protection)

`render-permissions.mjs codex-snippet --project .` prints a profile that extends `:workspace` with a
deny rule for every secret pattern, plus a read-only variant. The user pastes it after
review.

- Profiles do not combine with legacy settings. If any loaded config has `sandbox_mode` or
  `[sandbox_workspace_write]`, or `--sandbox` is passed, the profile is inactive. `detect.mjs`
  warns only about `sandbox_mode` with `default_permissions`; also check
  `hasSandboxWorkspaceWriteTable` in its output.
- Deny globs are expanded once, before the sandbox starts, to a limited depth. Files created later
  may not be covered.
- On native Windows with the non-admin ("unelevated") sandbox, Codex 0.160.1 **refused to start**
  with this profile: do not add it there. Without a profile, a shell read and a subprocess both read
  every protected test file. Report the backend Codex shows.
- Profiles cover local sandboxed commands only, not MCP servers, connectors, web search or browser
  tools.

The skill never creates or edits `.codex/config.toml`. If one exists, say in the Phase 0 summary
what matters (for example, it sets `sandbox_mode`).

## Review-lane launcher prerequisite

An external launcher for a Codex review lane MUST disable apps and plugins with
`--disable apps --disable plugins`, and every config-defined MCP server with
`-c mcp_servers.<name>.enabled=false`; it MUST NOT name a plugin-provided one. It MUST run
`codex mcp list --json` with the worker's options, directory, configuration and profile, and MUST NOT
launch if a listed server is enabled, the command fails, or its output or the effective configuration is
unclear. It MUST NOT read authentication files, ignore the user's configuration, use full access or weaken
the sandbox. Report identifiers and disable coverage only; they do not prove that a tool is absent.

## Git ownership in the Codex Windows sandbox

The elevated Windows sandbox can run Git as a separate Windows user, and git-safe removes the
`safe.directory` entry that Codex injects through the environment. Git then refuses the checkout.
For a checkout they trust, the user can add its exact absolute path:

```powershell
git config --global --add safe.directory 'C:/path/to/trusted-checkout'
```

- Use the path as `git rev-parse --show-toplevel` prints it, with forward slashes.
- The grant must be in configuration that the sandbox's Git reads. `--global` writes the file named
  by `GIT_CONFIG_GLOBAL` when it is set (Git 2.32 or later). An administrator can add a system entry
  instead.
- Grant only the exact checkout. `safe.directory = *` disables the check for every repository, and
  an exact entry beside it does not narrow it.

Setup and review agents MUST NOT write global or system Git configuration, or keep injected
configuration, to get past this refusal. They MUST stop and report `GIT_SAFE_OWNERSHIP`. After the user resolves it, start a new review
attempt.

## Applying from the Codex Windows sandbox

The sandbox runs commands as a separate Windows user. A `.codex/` that a sandboxed command creates belongs to
that user; Codex then cannot protect it and refuses every later command (`setup refresh had errors`). An
existing `.codex/` is write-protected, so the commit fails there.

Do everything up to the plan approval in the session. Then you MUST NOT run `apply.mjs commit` or
`apply.mjs rollback` in the sandbox: give the user the exact command, with absolute paths, to run in their own
terminal at the repository root. Keep the lock and end your turn. When they report the output, follow the exit table of
Phase 3; validate only after a successful commit. If `.codex/` was already created in the sandbox, the user takes ownership of it.

## Load verification (Codex session)

- Start Codex at the repository root; ask it to quote the first bullet of the `critical-rules`
  block.
- Custom agents load only when the user's Codex settings trust the project. An isolated run
  without the user configuration loads none.
- Ask it to spawn `reviewer` on a tiny range and state where its definition came from
  (`.ai/agents/reviewer.md`).
- Confirm that only one `project-setup` skill is discoverable.
