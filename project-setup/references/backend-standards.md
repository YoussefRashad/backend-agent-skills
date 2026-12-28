# Backend-standards projects

On a backend-standards (BS) project, `.ai/standards/03-project-architecture.md` (03) owns the
architectural facts. Project-setup points at its headings instead of writing a second description,
because two descriptions of one fact drift apart. The mapping never changes the detected mode.

## 1. When this applies

Read this reference when detect or Phase 0 finds any of: `.backend-standards.json`; 03, or an import
of it; the owner-decision sentence below; an installed pointer marker
(`<!-- project-setup:documentation-pointer v=1 -->`); a BS version sentence or any other BS
provenance.

The signals:

- **Stamp**: root `.backend-standards.json`, an object with `appliedBy: "backend-standards"` and a
  valid semantic version. BS's existing-project procedure may write none.
- **Sentence**: in `CLAUDE.md`, one line "Applied from the `backend-standards` skill, version
  `<version>`." with a concrete semantic version, together with the import
  `@.ai/standards/03-project-architecture.md`.
- **Owner decision**: this exact standalone sentence in root `AGENTS.md`, outside every managed
  block:

  ```text
  Documentation layout decision: use .ai/standards/03-project-architecture.md as the source of truth for project-setup mapped documentation.
  ```

| Signals | Treatment |
|---|---|
| Readable 03 and a valid stamp; other signals agree or are absent | Activate |
| Readable 03, no stamp, valid sentence and matching import | Activate; show both in Phase 0 |
| Readable 03 and the exact owner decision | Activate unless current evidence conflicts |
| BS provenance but no 03 | Hold the affected generation; report incomplete BS documentation |
| 03 alone | Ask for a decision; generate no competing document meanwhile |
| Malformed stamp, another `appliedBy`, contradictory versions, repeated or conflicting sentences, inconsistent imports | Hold. No other signal overrides the conflict |
| The owner confirms that 03 is unrelated | Ordinary documentation rules; claim no ownership of 03 |
| Installed pointers, but a signal disappeared | Keep the pointers and report; never expand them |
| No accepted signal | Ordinary documentation rules |

- A denied, unsafe, malformed or unreadable signal is not an absent one. A denied read of 03 is a
  stop.
- Setup MUST NOT infer BS provenance from the file name of 03 alone, and MUST NOT repair or create
  the stamp.
- The signals grant no extra read, write or ownership permission.
- Setup MUST propose the owner-decision sentence only as a reviewed change that the owner approves.
  Approximate wording, a quotation or another file does not count; conflicting or duplicate records
  are held.
- Phase 0 MUST show the signals, the resulting treatment, the detected mode and every open decision,
  then stop for approval.

## 2. Mapped projects

On an activated project, setup generates no overlapping document and no new pointer. The `AGENTS.md`
navigation rows of mapped topics, integrations and observability included, name
`.ai/standards/03-project-architecture.md` plus the heading. Setup never writes into 03. A fact that
03 is missing goes to `TODO.md` for the owner.

| Ordinary document | Headings in 03 |
|---|---|
| `.ai/context/project-tree.md` (modules, dangerous modules) | Module layout; Landmines |
| `.ai/context/critical-modules.md` (money, auth, PII) | Authentication and authorization; Database, including Money (`01` §6); Landmines |
| `.ai/context/error-contract.md` | API surface |
| `.ai/context/configuration.md` | Configuration |
| `.ai/context/glossary.md` | Domain glossary |
| `docs/api-conventions.md` | API surface; Authentication and authorization |
| `docs/database.md` | Database, including Schema changes and Money (`01` §6); Module layout |
| `docs/observability.md` | Observability; Health, shutdown, deployment |
| `docs/integrations/<vendor>.md` | Outbound integrations; Observability |

- Not mapped, generated as usual: `code-patterns.md`, `development-rules.md`,
  `docs/business-rules/`, ADRs and their index, `TODO.md`, the instruction files and nested pairs.
  They refer to 03 for architectural facts.
- Keep the money/auth/PII row separate from the dangerous-modules row.
- Instruction files keep short critical rules, the stack, the DB-change policy and commands. They
  MUST agree with 03.
- Match a heading by its text after removing a leading section number and extra spaces; keep
  parentheses. Match a subheading inside its parent. Write the heading as it stands in 03. If it is
  missing, renamed or ambiguous, ask: do not pick a similar one and do not generate a full document
  instead.
- In a repository without source files, `empty-repo` rules apply.

### Routing paragraph

Every activated project gets this paragraph in the `critical-rules` block of root `AGENTS.md`,
unchanged:

> Readers and agents MUST follow documentation pointers to their named source sections before relying on or updating the topic. For BS-mapped documentation, `.ai/standards/03-project-architecture.md` owns the facts; pointer files contain navigation only. All agents, including reviewer and docs-sync, MUST follow that routing. Documentation-writing agents MUST update the affected source sections instead of expanding a pointer, because separate descriptions drift. If a destination is missing or unclear, documentation-writing agents MUST record the gap in root `TODO.md` within their authorized scope and resolve the destination before changing the affected documented facts. Read-only agents MUST report the gap in their output and MUST NOT create, modify or delete files. Other readers MUST report the gap to the documentation owner. These duties preserve each actor's write boundary.

Only where a pointer file exists, add to the navigation block:

> Some entries below are documentation pointers; follow their source links and named headings.

## 3. Source binding

- Bind unchanged 03 whenever its headings determine navigation. Bind unchanged root `CLAUDE.md` or
  `AGENTS.md` when its sentence or owner decision determines activation. A drafted file is already
  bound.
- Merge these paths into the array in `.ai/.run/<id>/transaction-inputs.json`; keep the existing
  entries.
- `.backend-standards.json` cannot be bound: it is outside the permitted scope. Reconfirm it
  immediately before prepare. It stays unchecked from then through commit; say so in the report.
- A changed or conflicting activation signal stops the affected generation.

## 4. Existing documents at mapped paths

- **Pointer** (it has the marker): keep it as installed and keep its navigation row. Stage no draft
  unless the owner asks; a requested rewrite preserves user additions. No script enforces this
  (`references/state-and-apply.md`, "No-draft rule"). Do not recreate a pointer the user deleted;
  ask.
- **Full document**: leave it alone and add a `TODO.md` item: "second description of facts owned by
  03". Do not move its content.

## 5. Adopting a BS setup

- Setup MUST preserve the BS-marked block of `CLAUDE.md` as project content, hand edits included. BS
  markers give project-setup no ownership.
- Setup MUST keep the `@` imports of `.ai/standards/` and the version line in `CLAUDE.md`. Codex
  reads such imports as plain text, so do not move them to `AGENTS.md`. Shared rules may be proposed
  separately.
- Setup MUST offer the reviewed replacement of BS's standalone `reviewer` and `docs-sync` files
  through `references/update-agents.md`, with a decision for every rule and frontmatter setting
  (`model`, `tools`). Approved tool-neutral rules move to the shared `*.project.md` files; the wrapper
  keeps only settings of its own tool. When it is declined, keep the file and report an incomplete
  agent update. The mapping still applies.
- Add no docs-sync project rule only to enable this routing.

## 6. BS ran after project-setup

BS writes `CLAUDE.md` from its own template and copies two Claude agents, so it can overwrite
project-setup files. Observe what happened before you propose repairs. Record for each file:
overwritten, merged or unchanged, with evidence; the output of `validate.mjs` and
`blocks.mjs drift`; which definition each agent invokes. A missing import shows as a `claude-import`
failure, a removed block as `removed-by-user`.

| File | Recovery |
|---|---|
| Root `CLAUDE.md` | Propose a reviewed merge with exactly one `@AGENTS.md` import and the current `claude` block, root-start rule included. Preserve BS imports, version line, commands and user text. Do not assume that a merge kept every rule. |
| `.claude/agents/reviewer.md`, `docs-sync.md` | A separate decision for each, through `references/update-agents.md`. |
| `.ai/agents/*`, Codex wrappers, `AGENTS.md`, settings, runtime, manifest | Check for collateral changes. An unaffected file stays unchanged; a changed one gets its normal decision. |

Missing blocks are not silently recreated, and marker errors stop for repair. A `CLAUDE.md` that is
kept deficient is an incomplete result. `apply.mjs rollback` of the recovery run returns to the
state after BS; it does not undo BS. A later BS sync can overwrite these files again: record that in
`TODO.md`.
