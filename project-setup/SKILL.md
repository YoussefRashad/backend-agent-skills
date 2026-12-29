---
name: project-setup
description: Set up, migrate, or update shared AI-agent scaffolding for a backend repository so Claude Code and Codex work from the same rules - AGENTS.md as the shared source of truth, CLAUDE.md importing it, shared reviewer and docs-sync agents with thin per-tool wrappers, secret-path protection for both tools, and project docs generated from the actual code. Use this whenever the user wants to set up, install, initialize, re-run, upgrade, or migrate project setup, AGENTS.md, CLAUDE.md, agent docs, or reviewer/docs-sync agents in a repo, including repos with hand-written files and new or empty repos. Treats the codebase as sensitive (fintech-grade), never reads secrets, enforces plan-and-confirm gates, and changes documentation and agent configuration only.
---

# project-setup 4.3.1

Read this file fully, a reference only when a step says so.

In Claude Code you MUST start at the target repository root. Compare the session's original working
directory (from the environment context) with that root. If it is clearly
below the root, you MUST stop before any further read, Git command or write and ask for a
restart from the root: the deny rules and shared rules may be absent, and changing directory
does not load them. In another repository, first say that the target's deny rules and shared rules are not
loaded, and read nothing there until the user accepts that; an agent without the user returns the question. An unknown start is no reason to refuse and no proof that the controls are active.

## Non-negotiable rules

1. **Documentation and agent configuration only.** Never change application code, tests,
   dependencies, migrations, schema, infrastructure or CI/CD. Findings go to `TODO.md`.
   `scripts/apply.mjs` enforces a write allowlist; do not write project files any other way.
2. **Never read secrets.** No tool, command or script you write may open a path matched by
   `data/secret-paths.json` (`.env*` files and directories, keys, certificates, `secrets/`, `credentials/`, `.npmrc`, the
   run vault) **or** by the installed `.ai/security-paths.json` (`patterns` and `projectPatterns`).
   An invalid or unreadable installed policy is an error, never a reason to read. The only exception
   is the reviewed `env-keys.mjs` and `apply.mjs` flow for the root `.env.example`; agents MUST NOT
   open it. Setup also reads and prints the `VERSION` of its own running copy when a project pattern
   covers it. If a value
   surfaces anyway, do not repeat or store it; report file and variable name only. Read files under
   `contentRiskFiles` for structure only; never reproduce their values.
3. **Nothing is overwritten silently.** Content goes to drafts, is reviewed as a diff, and is
   applied by `apply.mjs commit`. The skill owns only its managed blocks, settings and
   policy entries, and files it created in full. Everything else is the user's: merged, never
   replaced.
4. **Evidence or nothing.** Never invent architecture, business rules, ADR rationale, security
   controls or behaviour. Label inferences *inferred*. A dependency is not evidence of a decision.
   Gaps go to `TODO.md`.
5. **Generated is not verified.** Distinguish *generated*, *statically validated* and *verified at
   runtime in <tool>*. Claim a security control only for the paths, tools and version tested. A
   model's refusal is inconclusive.
6. **Read incrementally.** Listings and targeted reads; never bulk-load the codebase.
7. **No retry recommendation without verified idempotency**, in any generated doc.
8. **Project scope only.** Never write user-level or managed configuration
   (`~/.claude/settings.json`, `~/.codex/config.toml`, `requirements.toml`). Give the user reviewed
   snippets. Install only on explicit request.
9. **No git state changes.** Never commit, push, stash, reset, restore, checkout or clean.
10. **Trusted checkout, local reads, no fallback.** An untrusted checkout controls agents,
    instructions, settings, hooks, the policy and executable helpers, so run setup and reviews only
    from a trusted one. Read repository content only with the local file tools and git-safe; never
    through an MCP server, connector, browser or remote service, and never send it to one. A failed
    or denied read stops the step: do not retry it through another tool, change the sandbox or
    request full access. The bounded git-safe correction in the canonical agents covers only
    `GIT_SAFE_ARGUMENT` and `GIT_SAFE_PATTERN`; do not extend it. Before you review another person's
    branch, read `references/security.md`, "Trusted reviews".

On `GIT_SAFE_OWNERSHIP`, stop and see `references/codex.md`, "Git ownership in the Codex Windows
sandbox".

## Scripts

Node 22 or 24 (Windows: 22.23 or later), JSON output. Run them from the repository root as
`node "<SKILL_DIR>/scripts/<name>.mjs" ...`; `<SKILL_DIR>` is this file's directory.

## Workflow

Use one run id like `ps-<yyyymmdd>-<4 random chars>` for the whole run. `review` and its aliases
(other case, trailing dots or spaces) are reserved: never use or clean these as setup runs.

Stop for the user at four points: the Phase 0 approval; `--approve-user-content`, only when prepare
demands it; the plan hash (in Codex on Windows the user then runs the commit); the cleanup. Any error or conflict named below is also a stop.

### Phase 0 — Discover (read-only), then STOP

1. Before detect or any other content read: stop if `.ai`, `.ai/manifest.json` or
   `.ai/security-paths.json` is a link. If the manifest records a policy under `files` that is absent,
   stop: the owner restores it from Git or a backup.
2. Run `detect.mjs` and act on every warning first. Without a Git repository, have the user run
   `git init`. A held lock (`references/state-and-apply.md`, "Lock and concurrency") stops the run. So do two
   `project-setup` copies that the same tool can discover (`installConflicts`;
   `references/claude-code.md`, "Two active copies"). Open no protected path; put all of `secrets.trackedSecretPaths`
   as one question in the summary of step 10, and record a confirmation (`references/security.md`, section 1). Names in
   `secrets.history` do not stop setup.
   A run that skips that summary asks before its first approval, or lists them in its report if it writes nothing.
3. Classify the mode with `references/modes.md`. `unsupported`: stop and follow
   detect's message. `invalid`: stop; repair or restore it.
   - The Git rule in `AGENTS.md` does not fit detect's history result: full run only.
   - Only new environment names: follow "Environment names only" there instead.
   - Mode `update` and the recorded version is this one: run `validate.mjs`. If it gives no `fail` and no `drift` or
     `policy-managed` warning, **stop**, unless the user asked for a full run. Report that the
     version is current and validate found no drift in tracked content, every warning, and what was **not** checked: the docs
     against the code, and updates declined earlier. Ask: stop, `docs-sync` on a range, or the full run.
4. Read every unprotected instruction file in full (`AGENTS.md`, `CLAUDE.md`, nested ones,
   `.claude/agents/*`, `.codex/agents/*`), `README.md` and the `docs/` and `.ai/` indexes. Never open,
   check or draft a protected one; report it as an incomplete update. Existing decisions outrank your
   inferences.
5. Read only: the manifest (`package.json` or equivalent), the lockfile name, `tsconfig.json`,
   `docker-compose.yml` (structure only), the `src/` listing and the framework entrypoint.
6. During setup never read a diff, history or committed content with raw Git, names-only forms
   included; only detect and `confirm-paths.mjs` do. Before the installed reader exists, read none and use only
   `git --no-optional-locks status --short` and `git ls-files`; afterwards use
   `node .ai/tools/git-safe.mjs`, but only if the installed policy covers both `**/.env*` and
   `**/.env*/**`, whatever version the manifest names; otherwise read no history. If another shipped
   pattern is missing, read history only for single file paths checked against `data/secret-paths.json`.
7. On any backend-standards signal, read `references/backend-standards.md` and add its assessment to
   the summary: `.backend-standards.json`; `.ai/standards/03-project-architecture.md` or an import of
   it; a `backend-standards` version line or marker, a `project-setup:documentation-pointer` marker
   or a "Documentation layout decision:" line in any instruction file or doc. With installed or
   recorded agents or wrappers, read `references/update-agents.md` and prepare its decisions.
8. Report the risky rules in `claude.allows`. Setup neither adds nor removes a shared allow. Never edit
   `.claude/settings.local.json`.
9. Gather the review-base evidence (`references/docs-generation.md`, "Review base").
10. Present this summary and **stop until the user explicitly approves**:

```
## Mode: <mode>  (evidence: …)
## Project
- Name · framework (version) · language (version) · ORM · DB · cache/queue · auth
- DB change policy as practiced: <ORM migrations | manual DDL | mixed> (evidence)
- Review base: <origin/branch to confirm | recorded in reviewer.project.md | unknown> (evidence)
## Existing AI configuration
- files found, ownership, conflicts in meaning (not mere differences)
- each edited agent or wrapper: the differences, and keep / take-new / merge
- each edited or unrecorded block: the installed and the new text, and keep / take-new
- `ai.retiredTools`: tools of 3.x that setup leaves unchanged
- update from 3.x: optional reviewer passes (default: no)
## Tools & environment
- Claude Code <version|not found> · Codex <version|not found> · OS/shell
- Codex user config: legacy sandbox vs profiles · Claude instruction-files mode
## Security findings (names only)
- `secrets.trackedSecretPaths`: secret or not, for each, and in every version; any earlier confirmation
- protected paths, present and in the Git history, or that this check was incomplete
- recorded protections that are absent (`policy-managed` warnings)
## Assumptions / Unknowns
- new environment names: required, secret, and whether an empty value breaks the application
## Plan
- files to create / merge / leave untouched, in order; policy entries to add
```

### Phase 1 — Draft (after approval)

1. Only now read `docs-generation.md` and `state-and-apply.md` in `references/`, and `claude-code.md` and
   `codex.md`; on an update read one of these two only if a file of that tool changes or you run in it. Then run `lock.mjs acquire --run-id <id> --agent <claude|codex>`
   and `apply.mjs init --run-id <id>`.
2. Runtime tools. Copy the four files in `data/runtime-units.json` byte for byte to
   `.ai/.run/<id>/drafts/.ai/tools/` as one reviewed unit, without reading them. If the user declines to
   replace or restore a member, draft no tool, agent or wrapper and skip step 3: they rely on the new
   reader. Report an incomplete update.
3. Policy and settings. Run `merge-claude-settings.mjs --run-id <id>` as
   `references/state-and-apply.md`, "Policy changes", says. It drafts the shipped policy when none is
   installed or recorded, and otherwise only adds to the installed one: never copy over that. Invalid or
   unreadable: stop and report; never fall back to the shipped copy. On `needsDecision: true` follow
   "Exception conflicts" there.
4. Write drafts to `.ai/.run/<id>/drafts/<repo-path>` from `assets/templates/`. Use
   `blocks.mjs upsert` for the managed blocks of an existing file, and always for `.gitignore`
   (`references/docs-generation.md`, "Drafting managed blocks").
5. Every destination here is below `.ai/.run/<id>/drafts/`. Copy `assets/agents/*.md` to `.ai/agents/` byte for byte, without reading them, and `assets/wrappers/` to `.claude/agents/`
   (`reviewer.md`, `docs-sync.md`) and `.codex/agents/` (`reviewer.toml`, `docs_sync.toml`).
   Existing files follow the Phase 0 decisions.
6. Environment template. Derive names from config code with the local file tools, not
   shell searches:

   ```text
   node <SKILL_DIR>/scripts/env-keys.mjs keys --template auto
   node <SKILL_DIR>/scripts/env-keys.mjs merge --template auto --keys <file> --run-id <id>
   ```

   `<file>` is `.ai/.run/<id>/keys.json`, a JSON array of the new names, `{ name, required, secret, commentedOut, description, group }`.
   Ask about unknown required or secret flags. If either stays unknown, omit the row
   and log it in `TODO.md`. An omitted `secret` means non-secret. Set `commentedOut: true` when the config code
   rejects or misreads an empty value: the line becomes `# NAME=`. A name already commented out stays so. Tell the user to
   comment out each `assignedEmpty` name. Copy a printed manual step into the
   report. Never convert the template to names only.

### Phase 2 — Review gate, then STOP

1. Put every known finding and unproven control in the `TODO.md` draft now: a run writes only once.
   `possible-real-secret` names go under Security Concerns; each unproven control under Unverified
   Controls with exact verification steps (`references/security.md`, "Capability report"). The names in
   `secrets.history`, corrected as for the Git rule, or that the check was incomplete, go under Security Concerns with the advice to rotate
   the secrets. If `TODO.md` cannot be written, propose that entry below the managed blocks of `AGENTS.md`; if
   that is declined too, report an incomplete update.
2. **Restart rule.** If a drafted target or a bound input changed after you drafted, the draft would undo
   that edit. For every kind of file, also after exit 4: release the lock, take a fresh run id, acquire,
   `init`, repeat the `confirm-paths.mjs` calls and draft again with the decisions the change affects. Restart too when a template merge
   adds nothing but an older staged copy exists. Delete no file by hand.
3. Show `apply.mjs diff --project . --run-id <id>` with the merge and env-keys
   reports. This preview approves nothing. Name every `env` key that a settings diff adds, removes or
   changes; values are masked. Never show vault files.

   If the host cuts or saves a `diff` output, read the saved file completely or stop. Show every file
   entry with its note, the vault classifications, the metadata requests (before prepare) or
   operations (after it) and the `security` lists.
4. Run `apply.mjs prepare --run-id <id> --mode <mode> --agents claude,codex`. Exit 3 lists each
   `APPLY_APPROVAL_REQUIRED` target. Show those diffs with the metadata change of each path; only after
   the user approves, re-run with `--approve-user-content <path>[,<path>]` for exactly those.
   On `APPLY_TEMPLATE_STALE` run the template merge again.
5. Repeat that `apply.mjs diff`: the bound review names `planSha256`. Resolve every
   conflict and **stop until the user approves that hash**. Any later draft change needs a new prepare
   and approval.

### Phase 3 — Apply and validate

1. Run `apply.mjs commit --run-id <id> --approved-plan <planSha256>`. In Codex on Windows the user runs it, and any
   rollback: see `references/codex.md`, "Applying from the Codex Windows sandbox".

   | Exit | Meaning | Do |
   |---|---|---|
   | 1 | Usage error or invalid plan | Correct the command or prepare again |
   | 2 | Unsafe path, lock not held or unreadable input; nothing written | Fix the cause, then prepare again |
   | 3 | Plan rejected; nothing written | Resolve the listed targets |
   | 4 | Something changed since prepare; nothing written | Restart rule (Phase 2, step 2). If only a draft or run file changed, prepare and ask again; if that prepare or its diff is refused, restart |
   | 5 | Partial apply | `apply.mjs rollback --run-id <id>` |
   | 6 | Rollback incomplete, or backups still needed | Tell the user; keep the backups |
   | 7 | This run already wrote, or another run is unresolved | Another run: release this lock, acquire that run's, roll it back and release. Then use a new run id |

2. Run `validate.mjs`. A failure or gap found after commit goes in the report and, if the user
   agrees, in a new run.
3. Run `render-permissions.mjs codex-snippet --project .` and present it for review. A
   recorded hash does not prove installation.

### Phase 4 — Verify at runtime

Follow `references/security.md`, "Load verification", for your tool. For the other,
list the steps and mark it *not verified*.

### Phase 5 — Report and release

Report with `references/report.md`, then run `lock.mjs release --run-id <id>`. Keep `.ai/.run/<id>`
until the user confirms the result; then run `apply.mjs cleanup --run-id <id>`, also for run ids
left by the restart rule. For rollback see `references/state-and-apply.md`, "Run states and recovery".
