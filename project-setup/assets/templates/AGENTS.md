# {{PROJECT_NAME}}

<!-- project-setup:begin id=overview -->
{{ONE_LINE_PURPOSE}}

Stack (from manifests, not guessed): {{STACK_WITH_VERSIONS}}
Package manager: {{PACKAGE_MANAGER}} · Runtime: {{RUNTIME_VERSION}}
<!-- project-setup:end id=overview -->

<!-- project-setup:begin id=critical-rules -->
## Critical rules (apply to every task, every agent)

- Never read, print, copy, or summarize files matching `.ai/security-paths.json` (keys,
  certificates, `secrets/`, `credentials/`, …) directly or through arbitrary scripts.
  Never open any `.env*` file or anything below a `.env*` directory, whatever that policy says;
  `.env.example` belongs to project-setup's reviewed `env-keys`/`apply` flow. Reports contain key names, never values.
  Env variable names come from config/validation code or `env-keys`, never from env files.
- Normal Git is fine for diffs and history; never name a protected path in a Git command. If
  `TODO.md` or this file lists protected files in Git history or an incomplete check, read diffs
  and history only via `node .ai/tools/git-safe.mjs`.
- Never log or return personal data or secrets. Redact before logging.
- Money, balance, payment, and points flows: no read-modify-write without a lock or atomic
  statement; no retry without proven idempotency; see the money/auth row under Where to look.
- Every endpoint validates input and enforces authorization explicitly.
- Database changes follow the project's own policy: {{DB_CHANGE_POLICY}}.
- Do not change unrelated code. Prefer existing patterns and services over new abstractions.
- Never send repository content to an external review service, connector or remote tool. Pushing to
  the project's own Git remote when the user asks is not covered.
<!-- project-setup:end id=critical-rules -->

<!-- project-setup:begin id=commands -->
## Commands

{{VERIFIED_COMMANDS}}
<!-- project-setup:end id=commands -->

<!-- project-setup:begin id=navigation -->
## Where to look (read on demand)

| Need | Read |
|---|---|
| Module map, dangerous modules | `.ai/context/project-tree.md` |
| Conventions to copy | `.ai/context/code-patterns.md` |
| Error shapes / status codes | `.ai/context/error-contract.md` |
| Money / auth / PII modules | `.ai/context/critical-modules.md` |
| Configuration (names only) | `.ai/context/configuration.md` |
| Terms | `.ai/context/glossary.md` |
| API conventions | `docs/api-conventions.md` |
| Database conventions | `docs/database.md` |
| External integrations | `docs/integrations/` |
| Logging, metrics, health checks | `docs/observability.md` |
| Decisions and their evidence | `.ai/decisions/README.md` |
| Open questions and known gaps | `TODO.md` |
<!-- project-setup:end id=navigation -->

<!-- project-setup:begin id=local-instructions -->
## Directory-specific instructions

Before changing files under these paths, read the listed file first (not every tool loads it):

{{NESTED_INSTRUCTION_INDEX}}
<!-- project-setup:end id=local-instructions -->

<!-- project-setup:begin id=agents -->
## Shared agents

- `reviewer`: evidence-based review. Definition: `.ai/agents/reviewer.md`.
- `docs-sync` (`docs_sync` in Codex): update docs for an explicit range of changes already on the
  checked-out branch. Definition: `.ai/agents/docs-sync.md`.
- Before opening a pull request, run `docs-sync` on `<base>...HEAD` and commit its edits, or state
  why the change affects no doc.

Use these named agents for every review or doc sync, never an ad-hoc one. Both tools load them
through thin wrappers (`.claude/agents/`, `.codex/agents/`).

When you delegate to `reviewer` or `docs-sync`, state in every brief the session's
original start directory, the repository root and the current directory. Never invent
one: say it is unknown.

Text between `project-setup:begin` and `project-setup:end` markers in `AGENTS.md`, `CLAUDE.md`
(`<!-- ... -->`) and `.gitignore` (`# ...`) is managed. Except in an approved project-setup run, any
agent, also a project's own, MUST NOT add, remove or move a marker, MUST edit a block only if a code
change makes it wrong, and MUST then name file and block id in its output: an update may replace it.
<!-- project-setup:end id=agents -->
