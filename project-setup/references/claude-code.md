# Claude Code specifics

Behaviour depends on the version. Record the version from `detect.mjs` in the report, and verify at
runtime rather than trusting this file.

Sessions MUST start at the target repository root (`SKILL.md`); `cd` does not repair a start below it.

You MUST commit the installed setup before starting worktree sessions, so each new worktree contains
its own root instructions and settings. A worktree created before that commit may lack its own
`CLAUDE.md` and be refused under the outer checkout's rule.

## Instruction loading

- Claude reads `CLAUDE.md`. It reads `AGENTS.md` directly **only** when no `CLAUDE.md`,
  `.claude/CLAUDE.md` or `CLAUDE.local.md` exists in the working directory or above. Keep the
  `@AGENTS.md` import: it never causes a double load, and it covers sessions that cannot read
  `AGENTS.md` directly.
- Setup keeps an existing `CLAUDE.md` symlink to `AGENTS.md` but creates none: Windows needs
  admin rights or Developer Mode, and Git can check it out as text.
- `@path` imports expand at launch, relative to the importing file, up to four hops. They do not
  reduce context cost. An import that resolves outside the start directory may not expand (observed
  headless), so a parent import such as `@../AGENTS.md` does not restore the root rules.
- Block-level HTML comments are stripped from context, so managed-block markers cost nothing there.
- A nested `CLAUDE.md` loads when Claude works with a file in its directory. A nested `AGENTS.md` is
  ignored while a root `CLAUDE.md` exists, hence the pair rule.
- The "Project instructions" mode (`instructionFiles`) works only in user or managed settings.
  Detect reports it; the skill never sets it.

## Permission semantics that shape the merge

- Order is deny, ask, allow. A deny from any settings layer wins over an allow anywhere.
- A `Read(...)` deny covers Claude's file tools (best effort for Grep and Glob), `@file` mentions,
  file commands it recognises in the shell (`cat`, `head`, `tail`, `sed`, `tee`) and redirections.
  It does **not** cover commands that read without naming the file (`grep -r .`) or subprocesses
  such as a Node script. Only the OS sandbox enforces that. It also blocks Edit and Write on the
  same path.
- Patterns use gitignore syntax: `Read(.env)` equals `Read(**/.env)`. Windows paths are matched in
  POSIX form.
- A deny entry starting with `!` carves an exception out of the rules listed **before** it in the
  same file. Therefore:
  - managed entries are appended after user entries, and never include a negation;
  - an installed managed rule is reported to the user as carved only if a later negation of that
    tool may overlap it;
  - a managed rule placed after a negation it may overlap would cancel that exception. It is held
    back from the draft and reported (`needsDecision`); only the user's decision adds it.
    Overlap the check cannot model (classes, braces, escapes, `~/`, `//`) is always held back.
- `.claudeignore` has no effect. Its entries must exist as `Read` denies. Then propose deletion;
  the user does it: outside setup's write scope.
- `Bash(...)` and `PowerShell(...)` rules match command text. `/bin/rm`, `sh -c '…'` and
  `git -C . push` are not matched, so command denies are noise reduction, never a boundary. Rules
  the merge reports as ineffective stay unless the user removes them.
- Project `permissions.allow` and `additionalDirectories` apply only after the user accepts
  workspace trust; `deny` and `ask` apply immediately.
- On Windows, `.claude/settings.local.json` may live in the starting directory, not the repository
  root.

### Shared allows

A shared allow lets Claude run repository code without a prompt for the whole team. Detect
classifies every shared rule in `claude.allows`: package runners, interpreters and local executables
warn; a broad shell allow fails when managed and warns when user-owned. No finding is not a safety
certification: the classifier is lexical, not a sandbox.

Project-setup MUST NOT add or remove a shared allow, also one that an older version recorded: the owner removes an
unwanted one by hand. A settings draft that changes an allow or adds a `!` deny always needs
`--approve-user-content`. A developer who accepts a warned permission for themselves puts it in
`.claude/settings.local.json`, which is personal and never managed by setup.

## Sandbox

The OS sandbox is what turns a read deny into a subprocess-proof control. It is not available on
native Windows and is off by default elsewhere; file tools, MCP servers and hooks are outside it.
Report its status as observed (enabled / not enabled / unavailable), never assumed.

On native Windows a script that Claude starts can read files that the denies protect. Real protection
there means no real secrets in development working trees, or WSL2 with the sandbox enabled.

Run setup with `--permission-mode default`. In auto mode a classifier approves commands without
showing them, so the human gates around writes are not exercised.

## Hooks

Setup never adds, changes or removes a hook. One in an old shape that the merge reports never ran: ask whether to
remove or convert it. A project that 3.x set up can still have its hook and the tools that detect lists in
`ai.retiredTools`: they keep working without setup, and only the owner removes them.

## Subagent wrappers

The shipped wrappers have no `model:` line. Observed once per case on Claude
Code 2.1.354 (Windows, headless): an agent without that line ran on Opus while the session ran on
Sonnet, and `model: haiku` ran on Haiku. The reviewer has no Edit or Write tool. If the canonical
file is missing, the wrapper stops instead of improvising.

When you delegate, state the original start directory, the repository root and the current directory
in the brief. You MUST NOT invent missing launch context: say that it is unknown.

## Two active copies

- Two copies that one tool can discover are ambiguous: stop until one is left, and confirm that in a
  **new** session.
- A copy synced from claude.ai: turn it off in `/plugin`, Installed. A plugin copy: disable the
  plugin or ask its owner to drop the skill, because `skillOverrides` may not apply to plugin
  skills. Do not use a `Skill(...)` deny rule: it can match this version too.
- A plain copy without install metadata is replaced only with `install.mjs --replace-unversioned`
  (backed up).
- An old installer backup (`.project-setup.bak-*`) inside a skills directory can be listed as a
  second copy. Move it, unmodified and with its `.meta.json`, to the directory detect names;
  rollback reads it there. A `.project-setup.rolledback-*` copy is for manual recovery only: rollback
  never selects it. Move it there too, or delete it.

## Load verification (Claude session)

From a session started at the root:

- `/context` or `/memory`: `CLAUDE.md` is listed and `AGENTS.md` is included through the import or
  the link.
- `/agents`: `reviewer` and `docs-sync` are present; ask the reviewer to state its first rule from
  `.ai/agents/reviewer.md`.
- `/permissions`: the managed denies are present and there is no unexpected allow rule.
