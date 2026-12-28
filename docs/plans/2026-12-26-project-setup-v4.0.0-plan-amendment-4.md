# project-setup 4.0.0: amendment 4

Date: 2026-12-26. Status: frozen. Extends the 4.0.0 plan and its amendments 1 to 3.
Source: the last full review. The owner approved these five fixes. Paths are relative to `project-setup/`.

## Changes

1. **`@` text in `CLAUDE.md`** (`scripts/validate.mjs`, check `claude-import-target`). Trailing dots do not belong to
   the token. A missing target is a `fail` when the token starts with `./` or `../`, or ends in `.md`, `.mdc`, `.txt`,
   `.json`, `.yaml`, `.yml` or `.toml` in any letter case. Every other missing target, such as `@Injectable` or
   `@nestjs/typeorm`, is a `warn` that says: put it in backticks if it is not an import. An existing target gives
   no row. The check `claude-import` does not change.
2. **Refused wrapper drafts** (`references/docs-generation.md`, "Shared agents"). When the host refuses a write below
   `.claude/agents/` in the drafts folder, the agent does not work around it. It gives the user the exact copy commands
   and continues, with the lock held, after the user confirms.
3. **Rollback commands in the report** (`references/report.md`). The `lock.mjs acquire` command names
   `--agent <claude|codex>`.
4. **Wrapper comment** (`assets/wrappers/codex-reviewer.toml`). The comment says that `references/codex.md` belongs to the
   project-setup skill.
5. **Codex agents without other files** (`scripts/detect.mjs`, `references/modes.md`). Without a manifest, root
   `CLAUDE.md`, root `AGENTS.md`, version 1 docs and Claude agents, a file in `.codex/agents/` gives the mode `adopt`
   instead of `fresh` or `empty-repo`. `AGENTS.md` with Codex agents and no `CLAUDE.md` stays `add-claude`.

## Out of scope

A script that stages the drafts, a simpler policy migration, splitting `apply.mjs`, and masking `env` values in the
preview. They wait for a later release.

## Acceptance

- Changes 1 and 5 have tests that fail before and pass after: decorators, scoped packages with and without a trailing dot, a
  missing path in both forms, an existing import with a trailing dot, text in backticks; Codex agents alone, in an
  empty repository, and beside `AGENTS.md`.
- One mutation each for changes 1 and 5. `npm run test:ps` passes on Windows and on Linux with Node 22 and 24. All
  mutations are caught. No size ceiling rises and no rule is lost to make room.
