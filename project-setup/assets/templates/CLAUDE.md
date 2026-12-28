@AGENTS.md

<!-- project-setup:begin id=claude -->
## Claude Code

- Start Claude Code at this repository's root: the directory of this CLAUDE.md, next to
  .claude/settings.json. A session started below it can run without the deny rules and
  AGENTS.md.
- Before any file read, Git command or project tool you MUST compare the session's original
  working directory (from the environment context, not the current directory after a cd)
  with the directory of the nearest loaded CLAUDE.md carrying this rule at or above it. Use
  only that context and loaded instruction locations; do not run Git or read files to find
  the root. Compare path components, case-insensitively on Windows, not a string prefix.
- If the start is clearly below that directory you MUST say the deny rules and shared rules
  may be absent, ask for a restart from the root, and stop. Changing directory is not a
  fix. A nested .claude/settings.json is not a root and MUST NOT be used to pass this stop.
- If the start is unknown or ambiguous you MUST NOT refuse and MUST NOT claim the controls
  are active.
- A delegated agent uses the start directory stated in its brief, not its own working
  directory. Stated and below the root: stop as above. Not stated: it is unknown, and you
  MUST say in your output that it was not given.
- Shared rules live in AGENTS.md (imported above). Put only Claude-specific notes here.
- Subagents `reviewer` and `docs-sync` in `.claude/agents/` load their canonical definition
  from `.ai/agents/`.
- permissions.deny in .claude/settings.json protects secret paths in a root-started session, at
  the supported tool layers. You MUST treat a denial as final: no fallback access.
<!-- project-setup:end id=claude -->
