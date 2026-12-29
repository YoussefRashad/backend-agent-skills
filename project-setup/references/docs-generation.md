# Generating documentation

All content comes from code you actually read. Docs are navigation maps, not copies of the codebase:
document conventions and where to look, not every file or method. Skip near-empty files. Before you write
that something is unknown or open, look for the answer in the project's own docs, and check it in the code.

## Drafting managed blocks

Draft a new file as the whole rendered template, except `.gitignore`. In an existing file, replace or
append one block at a time; `--content` names a file with the block body, without markers. A new body has no blank lines at its ends; for an existing block keep those it has:

```text
node <SKILL_DIR>/scripts/blocks.mjs upsert --file <path> --id <block> --content <file> --run-id <id>
```

For `.gitignore` always use this command, also when the file is absent: the template has no markers.
The block id is `gitignore` and the body `<SKILL_DIR>/assets/templates/gitignore-block.txt`.

## Root AGENTS.md (template: `assets/templates/AGENTS.md`)

At most 150 lines and well under 32 KiB (`references/codex.md`). It contains only what every task needs. Write paths in backticks, never `@path`: Codex
treats `@` as text and Claude would expand it eagerly through the `CLAUDE.md` import.

- `{{STACK_WITH_VERSIONS}}` and `{{RUNTIME_VERSION}}`: majors only, from the manifest's version
  range (`NestJS 11`, `Node 22`). A 0.x package is `0.x`. A range over several majors names them
  (`18 or 20`); an open-ended one is `18 or later`; an absent or non-numeric one is the name without
  a version. AGENTS.md MUST NOT restate exact versions: a patch bump would make the root file wrong.
- `{{DB_CHANGE_POLICY}}`: what the project actually does (ORM migrations, manual reviewed DDL,
  mixed), from migration folders, scripts, docs and DDL files. Do not impose migrations on a project
  that applies DDL manually; describe its policy and its review step.
- `{{GIT_RULE}}`: one of these lines, unchanged: the second when `secrets.history`, corrected by this run's `confirm-paths.mjs` calls, has a name or detect
  warned that the check failed or was incomplete, otherwise the first. Decide again on every run.

  > Normal Git is fine for diffs and history; never name a protected path in a Git command.

  > Read diffs and history only via `node .ai/tools/git-safe.mjs` (uncommitted changes: `review-diff --base HEAD`):
  > the Git history holds files protected by name, or its check was incomplete.

- `{{VERIFIED_COMMANDS}}`: real scripts with a one-line purpose. Mark destructive or
  production-affecting ones (`migration:run`, deploy scripts) with "ask before running".
- Navigation: remove the row of every document that does not exist, because `validate.mjs` fails on
  a missing target, and add a row for each existing project document that answers a common need. Keep the dangerous-modules and the money/auth/PII rows separate: the reviewer
  resolves both. Without nested instruction pairs, omit the `local-instructions` block. If the money/auth/PII row has no destination, keep the critical money rule and
  record the gap in `TODO.md`.

## Root CLAUDE.md (template: `assets/templates/CLAUDE.md`)

Setup MUST render the root-start rule from the template, also on an update when application code is
unchanged, because the root `CLAUDE.md` still loads in a session started below the root, while its
`@AGENTS.md` import may not. Setup MUST preserve the `@AGENTS.md` imports and user text outside
managed blocks. A missing or user-removed instruction file MUST NOT be silently recreated; ask
first. Kept old root instructions MUST be reported as an incomplete update.

If an existing `CLAUDE.md`, root or nested, has or gets an `AGENTS.md` beside it but does not import it,
propose `@AGENTS.md` as its first line. Claude does not see the shared rules without it. The
line is outside the managed blocks: add it to the draft as a user-content change with its own
approval. If it is declined, omit "(imported above)" from the `claude` block and report an
incomplete update; `validate.mjs` fails (`claude-import`).

If `CLAUDE.md` is a link to the `AGENTS.md` beside it, keep the link and add no import. At the root,
draft the `claude` block, without "(imported above)", into the real `AGENTS.md`. Run `blocks.mjs` on
`AGENTS.md` only and never draft the link: the scripts refuse to write through it.

### Partial agent layer

An agent is canonical when its wrapper (shipped, merged or kept, also with a `model:` line) loads
`.ai/agents/<name>.md` first and that file is the shipped canonical definition. Otherwise it is
retained. A kept wrapper is an incomplete update in both cases. When both agents are canonical in
both tools, both templates stay as they are. Otherwise the managed blocks MUST state, per tool and
agent, what is really installed, and MUST NOT name a missing file.

Say it in two places: the "Subagents" item of the `claude` block, and the `agents` block of `AGENTS.md`, on its own line
directly after the paragraph that starts "Use these named agents". In both, one sentence names each
agent that does not load its canonical definition as an incomplete project-setup agent
update. Keep every template statement that is still true. A difference only in Codex leaves the `claude`
block unchanged.

Recompute both on every run. The report MUST name the managed blocks that a retained agent or kept
wrapper can edit.

### Edited managed blocks

For an edited or unrecorded block, show the installed and the new text and offer keep or take new. Setup
MUST NOT merge user text into a managed block. With take new, the user's exact lines move outside the
markers in the same draft, with approval. If it is unclear which lines are theirs, keep.

If one is kept, or a removed one stays absent, setup MUST NOT stage a draft for that file in this run:
apply rehashes every block of a file it rewrites, so any write clears the drift warning. An approved
take new or restoration resolves only its own block. The report MUST list a deferred file as an
incomplete update and name the blocks not redrafted.

## Directory-specific instructions (pairs)

Use them only where there is evidence of local rules (money flows, auth, PII, generated code).
Always create both `src/payments/AGENTS.md` (`assets/templates/nested-AGENTS.md`) and
`src/payments/CLAUDE.md` (`assets/templates/nested-CLAUDE.md`): Codex loads the first, Claude only
the second. Neither is guaranteed to load for every task, so the root `local-instructions` block
lists each path. Never move the critical rules into nested files only.

## Shared agents

Copy them as `SKILL.md`, Phase 1, step 5 says. Do not edit the canonical text: project rules go to the files
below, so an update keeps them. For installed agents, follow `references/update-agents.md`.

If the host refuses a draft below `.claude/agents/` or the copy of a canonical agent, do not work
around it. Give the user the exact copy commands; continue, lock held, after they confirm.

### Project rule files

`.ai/agents/reviewer.project.md` and `.ai/agents/docs-sync.project.md` belong to the project. Its
maintainers and an authorized setup or standards workflow MAY write them; docs-sync MUST NOT.
Project rules MAY add or tighten requirements; they MUST NOT relax a canonical restriction.

- Create or change one only for approved content: an approved project rule, a review base the user
  confirmed, or approved optional passes. Never synthesize one or copy it from a template.
- Preserve every existing line and append only the exact approved text. Do not deduplicate, rewrite
  or resolve a conflicting rule: show the collision and ask.
- Use the file's own line endings. If the last line has no newline, add one first; add no other
  separator. Apply normalizes a file with a BOM or mixed line endings, so do not promise
  byte-for-byte preservation there.
- Setup MUST request `merged` ownership, or a new file would be recorded as `full` and later treated
  as a managed agent. Merge `{ ".ai/agents/reviewer.project.md": "merged" }` into
  `.ai/.run/<id>/ownership.json` and keep other entries.

- `merged` is not permission to replace existing text. Pass `--approve-user-content` for the file
  only when prepare demands it; prepare rejects an unneeded approval.
- `validate.mjs` fails on a missing path only when it starts with `.ai/`, `docs/`, `.claude/` or
  `.codex/` and is a link without a fragment, or in backticks with the extension `md`, `json`, `toml`
  or `mjs`. Check every other moved reference by hand; a missing one needs a reviewed correction.

### Review base

The reviewer needs the base of a feature branch that has no PR. It is recorded in
`reviewer.project.md`.

- Show the evidence in the Phase 0 summary: an existing rule in `reviewer.project.md`, contributor
  docs, CI branch filters and the user's statement. Setup MUST ask the user to confirm the branch
  and MUST NOT record one on inference alone: a wrong base makes every review report another
  branch's changes.
- An existing base rule in any wording: append nothing. If it contradicts the evidence, report it
  and ask.
- Declined or unknown: write no record and add one `TODO.md` item under Missing Information. The
  reviewer then asks at each review.
- Confirmed: append exactly one list item:

  ```text
  - The base of a PR is its target branch. For a feature branch with no PR and no named base, use `origin/<branch>`.
  ```

## `.ai/context/`

| File | Content | Source |
|---|---|---|
| `project-tree.md` | Module map, dependencies, flagged dangerous modules | `src/` walk; each module's controller and service only |
| `critical-modules.md` | Money, balance, payment, points, auth and PII modules: invariants, locking, idempotency, review notes | Entities, services, guards; the user's answers |
| `code-patterns.md` | How controllers, services, repositories, DTOs and guards are written here | 2–3 real examples of each |
| `error-contract.md` | Error shapes, exception filters, status mapping | Filters, pipes, handlers. If inconsistent: describe, propose one in `TODO.md` |
| `configuration.md` | Variable, required, secret or not, used by, description, source; never values | Config and validation code, `env-keys.mjs` |
| `glossary.md` | Domain terms, enum values, abbreviations | Entity, enum and service names |
| `development-rules.md` | Scope discipline, backward compatibility, reuse of patterns, testing and test-run rules | Code style, linter config and the rules below |

Requiredness or secrecy that stays unknown is written `unknown` here and listed in `TODO.md`.

Setup puts these testing rules in `development-rules.md`, on an update too, even when no code
changed:

- For each rule "X is invalid, unknown or rejected when Y", tests MUST cover Y absent, Y present but
  inconsistent, and the boundary. Every documented promise MUST have a test that proves it.
- Agents MUST run only the specs they touch. Only one full-suite or acceptance run MUST run at a
  time.
- A red run counts as caused by load only when another test run was observably running at the same
  time. Record the overlap and rerun alone: the isolated result counts, and a red isolated rerun is
  a failure.

Add only the missing requirements through a reviewed edit. Keep equivalent wording and stricter
project rules, and show conflicts for a decision.

Do not re-add a document the user removed; if you cannot tell removal from "never generated", ask.
An empty repository gets no context document until code exists.

## `.ai/decisions/` (template `assets/templates/adr.md`)

Write an ADR only with evidence of an intentional choice: a design doc, an explicit code comment, a
commit or PR rationale, or a repeated constraint the code enforces. The `Evidence` line is
mandatory. Without evidence, describe the technology in the context docs and add the missing
rationale to `TODO.md`. Keep `.ai/decisions/README.md` as an index.

## `docs/`

- `api-conventions.md`: versioning, response envelope, pagination, filter and sort, auth headers,
  rate limits, error format.
- `database.md`: ORM, entities and key relationships, the change policy as practiced, transaction
  patterns and isolation levels in money and state flows. For PostgreSQL flag (document, never
  execute) blocking DDL, table rewrites, `NOT NULL` without default or backfill, non-`CONCURRENTLY`
  index builds, and rename or drop without a compatibility window.
- `observability.md`: what exists (logger, correlation IDs, metrics, health checks, redaction). Gaps
  go to `TODO.md`.
- `integrations/<vendor>.md`: purpose, auth approach (no credentials), endpoints used, timeouts,
  retry policy, **idempotency (never document a retry as safe without confirming it)**, circuit
  breaking and fallback, logging and redaction, quirks from code comments.
- `business-rules/<flow>.md`: only when the domain is clear from code. Behaviour that looks like a
  bug is a `TODO.md` item, never a rule.

Living docs (`docs/`, `.ai/context/`, `.ai/decisions/`, `TODO.md`) get `merged` ownership by
default. Write an `ownership.json` entry only to override it.

## `TODO.md` (template `assets/templates/TODO.md`)

Every item: file:line where possible, what to confirm, never a secret value. Keep the open items of earlier runs;
remove one only after you checked that it is resolved.

## Citations, counts and package claims

- Living docs MUST cite a file and a symbol, never a line number: it is wrong after the next edit
  above it. `TODO.md` items keep file:line.
- A generated doc, `TODO.md` included, MUST NOT state a count of specs, tests, usages, call sites, modules,
  endpoints or files unless a named project command or check verifies it.
- A claim about runtime behaviour, in `TODO.md` too (boot failures, required names), MUST
  name the check that was run or the code that was read. Otherwise write "unverified".
- A claim that a package is not installed, or was read at a version, MUST put the package name and
  that state on one line.
