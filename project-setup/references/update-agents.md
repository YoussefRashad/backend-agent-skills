# Updating installed agents and wrappers

Read this whenever `.ai/agents/`, `.claude/agents/` or `.codex/agents/` already holds a `reviewer`
or `docs-sync` file, in any mode. Get every decision below in Phase 0. A file with an open decision
gets no draft.

Read installed files only with the local file tools; a failed or denied read stops the step. A file
that the manifest records but that is missing on disk needs an explicit decision to recreate it.

If the user keeps an edited runtime member or a deleted one absent, draft neither agent and no wrapper (`SKILL.md`, Phase 1,
step 2). If dependent drafts were already staged, restart with a fresh run id
and leave out all four tools.

No old shipped copies are stored, so a difference can be old shipped text or a user edit. Do not
guess which: show it.

## Canonical agents (`.ai/agents/reviewer.md`, `docs-sync.md`)

- Hash matches a `full` manifest record: draft the shipped file (`references/docs-generation.md`, "Shared
  agents").
- Edited, not recorded or recorded as `merged`: show every added, changed and removed line against the shipped
  file and obtain **keep**, **take-new** or **merge**. Every customization gets an explicit answer;
  nothing is dropped silently, frontmatter included.
- Approved project-specific text moves to the project file before the canonical text is replaced:
  review rules to `.ai/agents/reviewer.project.md`, documentation rules to
  `.ai/agents/docs-sync.project.md` (`references/docs-generation.md`, "Project rule files").
- After a merge, request `merged` for that file in `ownership.json`. A `full` record would let the
  next update replace the user's lines without this question.
- A customization that relaxes a canonical rule MUST NOT move. It stays pending until the user drops
  it or keeps the whole file. A conflict with an existing project rule also stays pending.

## Wrappers

- An installed wrapper that differs at most in line endings needs no draft.
- For every other installed wrapper, show the differences from the shipped wrapper and obtain keep,
  take-new or merge. A matching `full` record does not prove that different description or
  instruction text is disposable: an earlier reviewed run may have added it.
- When an existing `reviewer` or `docs-sync` definition is replaced or merged, a backend-standards one
  included, its approved tool-neutral rules move to the `*.project.md` file above, so that both tools
  get them. A rule that conflicts with or relaxes a canonical rule stays pending.
- A merge starts from the complete shipped wrapper, with its restrictions and its stop when the
  canonical file is missing. Add only approved settings of that tool: a `model:` line, applicable
  tables, read-only profiles. For TOML placement see `references/codex.md`, "Merging a wrapper".
- A declined replacement and unrelated agents stay untouched.
- Offer merge only when the canonical definition is installed or staged. Otherwise the result is keep.
- Keep the file names: other skills launch `.claude/agents/reviewer.md`.

After the decisions, choose the text for a partial agent layer (`references/docs-generation.md`,
"Partial agent layer").

## Optional reviewer passes

On an update from 3.x, list `assets/agents/optional/reviewer-extended-passes.md` once in the Phase 0
summary: "removed from the canonical reviewer; append to `.ai/agents/reviewer.project.md`? (default:
no)". Do not add a pack the file already holds.

Stage **one** combined draft of `reviewer.project.md` for all approved changes to it: project rules,
review base and optional passes.

## Incomplete updates

Any kept or merged agent or wrapper is an incomplete update. Report it with its path and the
definition file it actually invokes, and never claim that every canonical instruction was upgraded.

A routine rerun with nothing changed stages no wrapper or project-file draft and ends in zero diff.
