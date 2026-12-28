# project-setup 3.3.0: implementation plan (FROZEN 2026-12-25)

Base: project-setup 3.2.0 at commit `7fe4017` (the tests lane pins the full id). Class: large, not sensitive. All new text is ASCII. Claims cite `file:line` in the 3.2.0 source; anything not read is marked UNVERIFIED. Paths are relative to `project-setup/` unless they start with `docs/`, `.ai/` or "root".

Draft 2 removes most machinery from draft 1: no existing script or installed tool changes, there is no compat overlay, and items 6, 9 and 10 are instruction-level only. Draft 3 applies critique round 2 and draft 4 applies critique round 3 (section 11). Every file name, option, exit code, stderr string, JSON field and message text appears once, in final form; both lanes copy them from here.

## 0. Evidence that shapes the design

| # | Fact | Source |
|---|---|---|
| E1 | A written target with no prior and no requested ownership is inferred: living docs without blocks `merged`; otherwise `blocks` if it has blocks, `full` if created, `merged` if it existed. A prior record keeps its ownership. | `scripts/apply.mjs:633-639,649` |
| E2 | Content approval is evaluated only for a `modify`. A `full` file whose hash differs from its record needs approval. A `merged` file without blocks needs none. | `scripts/apply.mjs:370-373,1085-1086` |
| E3 | Settings: on `modify`, any changed key other than `permissions` needs approval, except an added `$schema` and the exact canonical raw-Git hook append, and that append is exempt only when the guard it points at is reviewed (staged or declared). Metadata reasons (an ownership change, an omission) demand approval on their own, also without a content reason. On `create` no content approval is demanded, and naming a path that needs no approval is `APPLY_APPROVAL_UNRELATED`. | `scripts/apply.mjs:332-336,691-695,1085-1089,1139-1145,1151-1154` |
| E4 | An ownership change without a content write is refused (`APPLY_METADATA_TARGET`), except a move into `keys`. | `scripts/apply.mjs:655-659` |
| E5 | Validate warns `drift` for every manifest record that is missing on disk, and for a `full` record whose hash differs unless the path is protected or its body cannot be read. | `scripts/validate.mjs:391-397` |
| E6 | The write allowlist admits `.ai/**`; the denylist refuses `.git/**` for the skill's own writes. | `scripts/lib.mjs:15-34` |
| E7 | The current Claude wrappers are byte-identical to the v2.0.0 snapshots; the old lines to replace are lines 3 and 6 of the docs-sync snapshot and line 6 of the reviewer snapshot. | `assets/wrappers/claude-docs-sync.md:3,6`; `data/v2.0.0/assets/wrappers/claude-docs-sync.md:3,6`; `assets/wrappers/claude-reviewer.md:6` |
| E8 | Live helper, frozen: `take-new` requires the exact shipped wrapper and must not be reported incomplete; `keep` and `merge` require the retained or approved bytes, an incomplete report and the invoked definition. `agentLayerOf` treats `take-new` as canonical, `keep` as retained, and `merge` as canonical only when the text references `.ai/agents/<name>.md`. The disposition decides, never the text alone. | `tests/live/bs-doc-map.mjs:744-758,854-866`; `tests/bs-doc-map.test.mjs:1118` |
| E9 | The report's validation-through-doctor block is pinned as immediately before `### Capability report`. No test under `tests/` pins the string `project-setup v2` of the report heading (grep of `bs-doc-map.test.mjs`, `c10`, `v320`, `release-3.2.0`, `live/*.mjs`). | `tests/bs-doc-map.test.mjs:344,358-360,535` |
| E10 | The installer ships `SKILL.md`, `VERSION`, `CHANGELOG.md`, `references`, `assets`, `data`, `scripts`. Release notes and `tests/` do not ship. | `tests/release-3.2.0.test.mjs:349` (cites `install/install.mjs:29`) |
| E11 | `run-310-view.mjs` accepts only its four gate names and allows `--label` only with `accept-rc1`. `resolveOutDir` and `totalsOf` are exported and importing the module runs nothing. | `tests/run-310-view.mjs:45,59-63,89-92,108-129` |
| E12 | Retirement staging and hooks-only staging take the staged settings draft as their base. | `scripts/merge-claude-settings.mjs:400-404,536-538` |
| E13 | Normalized content comparisons and manifest hashes are taken over normalized text (apply also binds raw source and installed bytes, which are not normalized): a leading BOM removed, CRLF and CR made LF, a final newline added. A file that apply rewrites is written with one EOL (`withEol`). The apply-side lines `scripts/apply.mjs:248-251,1098` are cited from the critique and were not re-read (UNVERIFIED). | `scripts/lib.mjs:208-214`; `scripts/apply.mjs:648` |
| E14 | Declared transaction inputs are a JSON string array of repository-relative targets in `<run>/transaction-inputs.json`; new entries are appended, deduplicated. Prepare binds every declared input by hash. | `scripts/merge-claude-settings.mjs:331-338`; `scripts/apply.mjs:1165-1174` |
| E15 | The staging reader refuses a path that the shipped policy or, when the effective policy is the project's, the installed policy protects, checking the logical target and the actual path before the read, through the validated directory chain. The helper is not exported. | `scripts/merge-claude-settings.mjs:278-293` |
| E16 | Update mode: a `removed-by-user` entry is not re-added; ask. A missing installed agent is recreated only as an explicit reviewed decision. | `references/modes.md:137`; `references/migration-v2.md:92` |

## 1. Scope, out of scope, version

**In scope:** backlog items 1 to 12, the release gate, and README, CHANGELOG, release notes, project-tree and TODO updates.

**Version: 3.3.0 (minor).** Additive: one optional installed tool, two new skill scripts, new rule text. No project must change code to re-sync.

**Not changed (binding):** every existing file under `scripts/` and `assets/tools/` stays byte-identical. That includes `apply.mjs`, `validate.mjs`, `merge-claude-settings.mjs`, `detect.mjs`, `guard-raw-git-core.mjs`, `hooks-selftest.mjs`, plus `data/runtime-units.json`. The seven-member unit and the raw-Git hook keep their frozen meaning. Also untouched: `install/*`, `data/v2.0.0/**`, `assets/wrappers/codex-reviewer.toml`, `references/modes.md`, `docs/plans/**`, `docs/design/**`, older release notes, every historical test, helper, fixture and runner, backend-standards and toolchain-config. No GitHub Action, no Codex hook. If a living gate breaks on an intended change, the lane stops and reports; it does not edit the historical file.

## 2. Changes per item

### Items 1 and 2. Wrong file names

- `assets/agents/docs-sync.md:1`: `.codex/agents/docs-sync.toml` becomes `.codex/agents/docs_sync.toml`.
- `assets/wrappers/codex-docs_sync.toml:2`: `see codex-reviewer.toml.` becomes `see .codex/agents/reviewer.toml.`

### Item 3. "already-merged" wording

| File:line | New text (byte-exact) |
|---|---|
| `assets/wrappers/claude-docs-sync.md:3` | ``description: Synchronizes this repository's documentation with an explicit range of code changes already on the checked-out branch. Invoke manually with a commit range, a PR or `<base>...HEAD`.`` |
| `assets/wrappers/codex-docs_sync.toml:4` | the same sentence as `description = "..."` |
| `assets/templates/AGENTS.md:75` | ``- `docs-sync`: update docs for an explicit range of changes already on the checked-out branch. Definition: `.ai/agents/docs-sync.md`.`` |
| `assets/agents/docs-sync.md:14` | ``1. Work on an explicit diff only: a commit range, a PR whose commits are on the checked-out branch, or `<base>...HEAD`. If none is given, ask.`` |

### Item 4. Hard-coded "project-setup v2"

- `assets/templates/TODO.md:3`: `<!-- Generated by project-setup at {{SOURCE_COMMIT}}. Human-owned after creation. -->`
- `references/report.md:6`: the token `v2` becomes `<version>`. The rest of the line, including its two existing dash characters, is unchanged (E9).
- Both Claude wrappers, line 6: see item 5.
- `references/migration-v1.md:9,17,27-29,41,46`: operational "v2" wording ("the v2 wrappers", "v2 canonical definitions", "v2 only fills gaps", "New v2 files", "v2 behaviour", branch `chore/ai-setup-v2`) becomes "current" or "this version" (branch `chore/ai-setup`). The description of v1 itself stays.
- `references/migration-v2.md:3` ("installed by project-setup v2") is a true historical statement and stays.

### Item 5. Claude wrappers: line-level update, ownership kept

New line 6 in both wrappers: `<!-- Claude Code wrapper installed by project-setup; its ownership is recorded in .ai/manifest.json. The canonical definition is shared with Codex. -->`

**Rule (replaces `references/migration-v2.md:353-354`).** For every existing `.claude/agents/reviewer.md` and `.claude/agents/docs-sync.md`, whatever its recorded ownership:

1. The draft is the installed file with at most two substitutions, each at one fixed position and each applied at most once. A line matches when it equals, ignoring EOL, the old shipped line of the closed table below.

   | File | Old line (source) | Position where it may be replaced | New line |
   |---|---|---|---|
   | docs-sync | `data/v2.0.0/assets/wrappers/claude-docs-sync.md:3` | the first line that starts with `description:` inside the leading frontmatter (first line `---` up to the next `---` line), and only when it equals the old line; any later `description:` line is never eligible, so a second pass finds nothing to replace | item 3 description |
   | docs-sync | `data/v2.0.0/assets/wrappers/claude-docs-sync.md:6` | the first non-empty line after that frontmatter | new line 6 |
   | reviewer | `data/v2.0.0/assets/wrappers/claude-reviewer.md:6` | the first non-empty line after that frontmatter | new line 6 |

   A matching line anywhere else (a quoted example, a duplicate in the body, a file without leading frontmatter) is left alone.
2. Every other line and the line order stay. A `model:` addition, a corrected description and any other user line therefore survive. No YAML is parsed. Apply's existing normalization of a rewritten file is unchanged and applies (E13: BOM, mixed EOL, final newline), so a file with mixed EOL does not keep every byte. Test fixtures use one EOL per file; the CRLF fixture compares normalized text and its result is reported as "normalized comparison".
3. No line matches: no draft.
4. Recorded ownership is kept and never converted (E4). For a `full` file the user edited, apply's existing approval applies (E2). A `merged` file needs no content approval, which is now safe because the draft changes only unedited shipped lines.
5. An absent wrapper: on a fresh setup or add-claude it is created from the shipped wrapper as today. When the manifest records it, it is `removed-by-user` (E16): do not recreate it; ask, and recreate only on that explicit decision.
6. A whole-file replacement is drafted only by an explicit per-file decision under the existing workflows: backend-standards standalone agents (`references/modes.md:56-65,94-98`), migrate-v1 step 4, or a user request. Without such a decision only the two fixed positions of point 1 apply to those files.

**Reported disposition (existing vocabulary, meanings unchanged, E8).** Evaluated in this order against the final installed bytes of the wrapper:

| Order | Condition | Disposition | Report |
|---|---|---|---|
| 1 | bytes equal the shipped wrapper (with or without a draft) | `take-new` | complete |
| 2 | otherwise, the user's per-file decision in Phase 0 is `merge` | `merge`; approved bytes are the final serialized result, that is the bytes apply writes for the draft after its normalization (E13), or the existing bytes when there is no draft | incomplete, invoked definition `.claude/agents/<name>.md` |
| 2 | otherwise, the user's per-file decision in Phase 0 is `keep` | `keep`; retained bytes, no draft | incomplete, invoked definition `.claude/agents/<name>.md` |

`merge` may be offered only when both hold: the resulting wrapper still carries the shipped load instruction (the line starting `Before doing anything else, read`, `assets/wrappers/claude-docs-sync.md:9` and its reviewer equivalent) before any other instruction, so `.ai/agents/<name>.md` is loaded first as its definition; and the rendered canonical definition is installed or staged. A wrapper that merely mentions the path is `keep`. The frozen helper (E8) is unchanged.

**Schema-2 comparison (`references/migration-v2.md` section 3).** The decision list (`:116-130`) gains one decision, valid only for rows of the two Claude wrappers: ``- `keep-line`: Claude wrappers only. The user approved leaving the exact installed line in place in the updated file.`` It clears that row. `pending` still blocks the file's draft and `keep-file` still means no draft for the file. A `model: opus` line added by the user therefore needs an explicit `keep-line`; nothing clears it implicitly. The disposition above classifies wrapper bytes only and is separate from migration completeness: a `keep-file` decision on bytes that already equal the shipped wrapper is reported `take-new`, complete, and the migration report lists that file as needing no change, not as incomplete.

**Every place that repeats the old rule, and its edit:**

| Place | Edit |
|---|---|
| `references/migration-v2.md:353-354` | replaced by the rule, the closed table and the disposition order |
| `references/migration-v2.md:116-130` | the `keep-line` decision above |
| `references/migration-v2.md:421-422` | add: no Claude wrapper draft on a rerun, because no eligible old line remains (an old line outside the fixed positions, or in a file decided `keep` or `keep-file`, may remain) |
| `SKILL.md:335-336` | replaced by a one-sentence summary and the reference |
| `evals/evals.json:18,39` (ids 15 and 36) | no edit; both stay byte-identical. New evaluations are appended with ids 40 (3.2.0-to-3.3.0 update: line-level wrapper update that keeps a `model` addition), 41 (review base question with no recorded base) and 42 (both consented extras, settings approval) |
| `references/state-and-apply.md:7` | the `full` row names canonical agents, Codex wrappers and a Claude wrapper setup created; one added sentence: a Claude wrapper that existed before setup wrote it is `merged` and stays `merged` |
| `references/docs-generation.md:75-86` | no edit; its definition of canonical already matches. No other repeat was found by grep |
| `references/modes.md` | no edit (points 5 and 6 restate its existing rules) |

### Item 6. Review base (instruction-level only; no script recognises the rule)

1. `assets/agents/reviewer.md:20-21` becomes:

   ```text
   1. Determine what is under review: a PR, a commit range, a branch against its base, or paths named by the user.
      When no base is named, the base of a PR is its target branch. For a branch with no PR, if
      ".ai/agents/reviewer.project.md" exists, read it now and use the base it records; if it is
      present but unreadable, stop and report the failure. If the file is absent, records no base,
      or the base is ambiguous, ask once. You MUST NOT assume the default branch or `main`: a review
      against the wrong base reports another branch's changes or hides this one's.
   ```

   This matches the existing "Project rules" contract (absence allowed, unreadable stops; `assets/agents/reviewer.md:327-330`).
2. Record form, one list item appended to `.ai/agents/reviewer.project.md`:
   ``- The base of a PR is its target branch. For a feature branch with no PR and no named base, use `origin/<branch>`.``
3. New section "Review base" in `references/docs-generation.md`, before "Ownership hints" (`:555`):
   - Evidence shown in the Phase 0 summary: an existing base rule in `reviewer.project.md`, contributor docs and CI branch filters already read in Phase 0, and the user's statement. Setup MUST ask the user to confirm the branch and MUST NOT record one on inference alone.
   - An existing base rule in any wording, including a multi-line item with an explanation, means keep the bytes and append nothing. If it contradicts the evidence, report it and ask.
   - Declined or unknown: no record, one `TODO.md` item under Missing Information; the reviewer asks at each review.
   - The append keeps every existing line; apply's normalization of a rewritten file applies as in item 5 (E13), so a file with a BOM or mixed EOL does not keep every byte. If the file lacks a final newline, add one EOL first; the appended line uses the file's EOL (apply's withEol preserves CRLF); no other separator is added. `merged` ownership is requested as today.
4. A branch the user confirmed in Phase 0 is approved project-rule content. The literal sentence `A review base that the user confirmed in Phase 0 is approved content for .ai/agents/reviewer.project.md.` is added once at each place that forbids creating the file without approved content: `SKILL.md:342`, `references/migration-v2.md:289-290`, `references/state-and-apply.md:14-15`, `references/docs-generation.md:575-576`.
5. `SKILL.md` Phase 0 summary (`:252-254`), new line under "## Project": `- Review base: <origin/branch confirmed | recorded in reviewer.project.md | unknown> (evidence)`.

### Item 7. Major versions only in AGENTS.md

- `references/docs-generation.md:13` becomes: ``- `{{STACK_WITH_VERSIONS}}` and `{{RUNTIME_VERSION}}`: majors only, from the manifest's version range (`NestJS 11`, `TypeScript 5`, `Node 22`). One exception: a 0.x package is written `0.x`. A bounded range that spans several majors is written with those majors (`18 or 20`). An open-ended range is written `18 or later`. An absent or non-numeric range (`latest`, `*`, a tag, a URL) is written as the name without a version. No lockfile is needed. AGENTS.md MUST NOT restate exact versions: the manifest and lockfile hold them, and a patch or minor bump would make the root file wrong.``
- `SKILL.md:217-218`: append `AGENTS.md states majors only (references/docs-generation.md); exact versions stay in the report.`
- On update the `overview` block is redrafted through the normal block update, subject to the kept-block rule of section 3.

### Item 8. Stale "not installed" and "read at version" claims

New standalone read-only script `scripts/doc-claims.mjs --project .`. Validate does not import it. It never opens `node_modules`.

- **Protected inputs.** Before every content read (manifest, lockfile, each scanned document) it applies the shipped-plus-installed refusal pattern of E15, composed from `lib.mjs` exports: the logical target and the actual path are checked against the shipped policy and, when the effective policy is the project's, the installed policy, through the validated directory chain (a link or junction is refused, never followed). A protected document is skipped unread. A protected manifest or lockfile gives `evaluable: false`, reason `protected`. The installed policy file itself is parsed only after its path and directory chain pass the same no-link inspection (the fixed-input inspection validate performs first; `scripts/validate.mjs:198-203`, cited from the critique, UNVERIFIED), because `loadEffectivePolicy` reads it with an ordinary read. An unsafe policy path, or an invalid or unreadable installed policy, gives `evaluable: false`, reason `policy`, and nothing else is read.
- **Facts:** root `package.json` (the keys of the four dependency maps are the declared names) and root `package-lock.json` with `lockfileVersion` 2 or 3 (`packages["node_modules/<name>"].version`). Anything else is "not evaluable".
- **Scanned:** `AGENTS.md`, `CLAUDE.md`, `.ai/context/*.md`, `.ai/decisions/*.md`, `docs/**/*.md`. Excluded: `docs/plans/**`, `TODO.md`, protected paths, links, and fenced code. The walk under `docs/` prunes `docs/plans` and every directory named `node_modules` before entering it, so nothing below them is listed or opened.
- **Claim forms.** The line holds exactly one declared name as a whole token (not part of `@scope/name` or a longer identifier) and one state. An inline code span that holds only a declared name counts as that name.
  - `not installed` or `uninstalled`, and the lockfile records the package;
  - `installed locally at X.Y.Z`, `read at X.Y.Z` or `read at version X.Y.Z` (prerelease suffix allowed), and the lockfile version differs.
- **Skipped lines:** a conditional marker as a whole word, case-insensitive (`if`, `when`, `unless`, `until`, `once`, `whether`); a past marker as a whole word, case-insensitive (`previously`, `was`, `were`, `had`, `before`, `used to`); a command example (a line, or an inline code span with more than the bare name, starting with `npm`, `pnpm`, `yarn`, `npx` or `$`); a line naming two declared packages.
- **Messages:**
  - `<file>:<line>: says <name> is not installed; package-lock.json records <name> <locked>. Re-check the claim.`
  - `<file>:<line>: says <name> is at <stated>; package-lock.json records <name> <locked>. Re-check the claim.`
  
  Neither says the package is installed on disk.
- **Output:** one JSON object on stdout, `{ ok, evaluable, reason, scanned, warnings }`. `ok` is `true`; `scanned` is the number of documents read; `reason` is `null` or the first that applies, in this order: `policy`, `protected`, `no-manifest`, `manifest-invalid`, `no-lockfile`, `lockfile-invalid`, `lockfile-version` (`manifest-invalid` and `lockfile-invalid`: malformed JSON, unreadable, or a wrong structure such as a dependency map or `packages` that is not an object); each warning is `{ file, line, name, claim, stated, locked, message }` with `claim` equal to `not-installed` or `version` and `stated` equal to `null` for `not-installed`. Exit 0 with or without warnings; `evaluable: false` is distinct from zero warnings. Exit 1 only for a usage error.
- **Use:** `SKILL.md` runs it in Phase 0 (step 4) and after commit (Phase 3); the report shows the result (section 2, "Report").
- **docs-sync agent** gets the instruction, not the script. New bullet in `assets/agents/docs-sync.md` Rules (after `:72`): `- When you write that a package is not installed, or was read at a version, put the package name and that state on one line, and re-check every such claim in a doc you edit against the manifest and the lockfile. A claim that was true when written goes stale silently when someone installs or upgrades the package.`

### Items 9 and 10. Citations and counts (instruction-level only)

- `assets/agents/docs-sync.md` Rules, two bullets:
  - ``- In living docs (`.ai/context/`, `.ai/decisions/`, `docs/`) cite a file and a symbol (function, class, constant, route or config key), never a line number: a line number is wrong after the next edit above it. `TODO.md` items and review findings keep file:line.``
  - `- Do not write a count of specs, tests, usages, call sites, modules, endpoints or files unless a named command or check in the project verifies it; say "several" or list the items. A count nobody re-verifies is wrong after the next change.`
- `assets/templates/adr.md:4`: the comment becomes `<!-- required; no evidence, no ADR. Cite file and symbol, never a line number -->`.
- `references/docs-generation.md`: a short section "Citations, counts and package claims" with the three rules. `assets/agents/docs-sync.md:69` (file:line in `TODO.md`) stays.

### Item 11. docs-sync gate before PR creation (Claude hook)

A guardrail, not a security control. **Claim:** "a docs-sync run or a skip is recorded in this repository at an ancestor of the branch tip whose tree differs from the tip only in documentation files". It does not prove that docs-sync succeeded, that it covered the right range, or that HEAD did not move during a background run.

**File.** One self-contained file, `assets/tools/docs-sync-gate.mjs`, installed as `.ai/tools/docs-sync-gate.mjs`, recorded `full`, not in `data/runtime-units.json`. It imports nothing from other installed tools.

**Hooks.** Three entries, one command: `node "$CLAUDE_PROJECT_DIR/.ai/tools/docs-sync-gate.mjs"`.

| Event | Matcher | Action |
|---|---|---|
| `SubagentStop` | `docs-sync` | record HEAD |
| `PreToolUse` | `Bash\|PowerShell` | judge `gh pr create` and `gh pr new` |
| `PreToolUse` | `mcp__.*__create_pull_request` | judge the MCP call |

The file dispatches on the hook input: `hook_event_name` `SubagentStop` records; `PreToolUse` with `tool_name` `Bash` or `PowerShell` judges `tool_input.command` with that shell's rules; `PreToolUse` with a `tool_name` matching the third matcher judges the MCP input; anything else exits 0. Hook input that is not a JSON object exits 1, and so does a recognized event with a missing or non-string `tool_input.command` (shell), a missing `tool_input` object (MCP) or a missing or non-string `cwd`.

**Record.** A file named by the full commit id under `<git common dir>/project-setup-docs-sync/`. The directory comes from `git rev-parse --path-format=absolute --git-common-dir`, run at the hook input's `cwd`. The file is empty for a docs-sync record and holds the reason for a skip. Consequences:
- Linked worktrees share it, so a docs-sync run in an isolated worktree counts when its commit is an ancestor of the judged tip.
- There is one file per commit, created exclusively. An existing record is left as it is and counts as success, also for two concurrent runs at the same commit. Record content never affects the decision.
- It holds no branch names and never touches `.ai/.run`.
- It is private local state of the installed tool: not a ref, not the index, not configuration. Non-negotiable rule 9 (`SKILL.md:74`) and the `.git/**` write denylist (E6) govern setup's own writes; setup itself never writes there. `SKILL.md` and `references/claude.md` state this explicitly.

**Decision (PreToolUse).**
1. Resolve the tip once to a full commit id T (`refs/heads/<head>` when a head is given, else `HEAD`); every later step uses T, never the name.
2. `git rev-list --max-count=1000 T`; the candidates are the listed commits that have a record. Which parent a candidate was reached through does not matter.
3. Allow when, for any candidate R, every path of `git diff --name-only --no-renames --no-ext-diff --no-textconv --ignore-submodules=none -z R T --` (R and T as full commit ids) ends in `.md` or `.mdx` (case-insensitive). An empty diff allows, which covers R being the tip. A changed submodule pointer is listed like any other path, whatever the repository's submodule-ignore configuration; it blocks unless its path itself ends in `.md` or `.mdx` (names only, accepted gap).
4. Otherwise, or with no candidate: exit 2.

Consequences, stated in `references/claude.md`: code that was added and later reverted is allowed; a merge blocks only when it brings non-documentation changes relative to R; a record on a commit that is not an ancestor of the tip is ignored. Names are never printed. This names-only read is an explicit, documented exception inside the reviewed tool; the agent's own raw-Git ban is unchanged. Only names are read and none is printed, so no content protection is involved: a protected Markdown path counts as documentation like any other. An R shared with the base branch is safe, because later code changes still appear in the diff. Git runs without a shell and with inherited `GIT_*` variables removed.

**Detection (own function; the guard core is not touched).** One lexer with a context stack over `tool_input.command`, per shell:
- **Line continuations.** A Bash backslash followed by LF or CRLF, and a PowerShell backtick followed by LF or CRLF, are consumed as nothing in command context and inside double quotes, before segments are split (the existing guard's behaviour is the reference: `assets/tools/guard-raw-git-core.mjs:282-299`, cited from the critique, UNVERIFIED). A multiline `gh pr create` is therefore one segment.
- **Command context** (top level, or inside an unquoted or double-quoted `$(`): `'...'` and the shell's double quote start a quoted part of the current word; `$(`, `(`, `{`, newline, `;`, `&`, `|` and, in Bash only, a backtick start a new segment; in PowerShell a backtick is an escape character that makes the next character literal, never a separator; `)` ends the current `$(` or `(` context and, for `$(`, resumes the word and the segment that were open before it, or is a plain separator when none is open; `#` at a word start skips to end of line.
- **Heredocs.** Bash heredoc operators (`<<W`, `<<-W`, quoted W; not `<<<`) queue a terminator, which is W with its quotes and backslashes removed. The bodies are skipped after the next newline, in any command context. A body ends at the first line that equals the terminator as a whole line, after a trailing CR is removed and, for `<<-`, leading tabs are removed. Nothing inside a body (quotes, parentheses, `#`, `$(`) changes the lexer state. This holds including inside `"$(cat <<'EOF' ... EOF\n)"`, the usual form of a PR body. PowerShell here-strings (`@'...'@`, `@"..."@`) are skipped whole: the opener is `@'` or `@"` at the end of a line and the closer is `'@` or `"@` at the start of a line (LF or CRLF).
- **Double-quoted context:** the shell's escape (Bash backslash, PowerShell backtick) skips one character; `$(` pushes a command context, and its matching `)` returns to this quoted part and continues the same enclosing word (so `--body "$(...)"` stays one word of the outer segment, while the commands inside the substitution are segments of their own); the closing quote pops. Bash `$'...'` honours backslash. PowerShell `'...'` honours doubled quotes.
- **Words.** A word records its text, whether any part was quoted, and whether it is dynamic (it contains an unescaped `$` expansion or a substitution outside single quotes).
- **PR creation.** A segment is a PR creation when, after zero or more `NAME=value` words and then optionally one unquoted `env` followed by zero or more `NAME=value` words, the next word is unquoted `gh` or `gh.exe` (case-insensitive, any directory prefix), then optional repository options, then `pr`, then `create` or `new`, and no unquoted `--help` or `-h` word follows in an option position (below).
- **End of input** with an open quote, context or heredoc: not evaluable only when the raw text matches `/\bgh(\.exe)?\b[\s\S]*\bpr\s+(create|new)\b/i`; otherwise it counts as allow. This lexical failure affects only the unfinished segment, and the pattern is tested on the raw text of that segment; completed segments keep their results, so a completed PR-creation segment that blocks, followed by an unterminated quote, exits 2.

**Options of a PR-creation segment.**
- Repository: `-R <v>`, `--repo <v>`, `--repo=<v>`, before `pr` or after `create`/`new`. Owner/name of the origin URL (`git remote get-url origin`): strip one trailing `/`, then one trailing `.git`, split on `/` and `:` and take the last two parts, so `https://host/o/n.git`, `git@host:o/n.git` and `ssh://git@host/o/n/` all give `o/n`. Owner/name of an option value, which may carry a host prefix (`host/o/n`): its last two parts, split the same way. The segment is judged normally when the two are equal, case-insensitively. A different value, a dynamic value, a value with fewer than two parts, or a missing origin while a repository option is present: not evaluable. Origin is read only for this comparison and for MCP; a segment without a repository option never needs it. The URL is never printed.
- Head: `--head <v>`, `--head=<v>`, `-H <v>`. A dynamic value, a value containing `:` or one that does not resolve as `refs/heads/<v>` is not evaluable. No head and a detached HEAD is not evaluable.
- Option positions. After `create` or `new` the words are read left to right. A whole unquoted word that is one of the value options `-t --title -b --body -B --base -F --body-file -a --assignee -l --label -m --milestone -p --project -r --reviewer -R --repo -T --template -H --head --recover` consumes the next word as its value, whatever that word looks like; the `--x=v` form of a long option carries its value in the same word. A consumed value is never read as a flag, so a title or body value that is or contains `--head`, `--repo` or `--help` has no effect. Any other word after `create` or `new` is ignored.
- Between `gh` and `pr` only a repository option with its value may appear; any other word there, in a segment that also holds `pr` then `create` or `new`, is not evaluable.
- MCP: `tool_input.owner` plus `tool_input.repo` are compared with origin the same way; a missing or non-string `owner`, `repo` or `head` is not evaluable. The MCP `head` follows the same head rules: it resolves as `refs/heads/<head>`, and a value that contains `:` or does not resolve is not evaluable.
- Several segments: each completed segment keeps its own result; any block wins (2), then not evaluable (1), then allow (0).

Stated lexer gaps: substitutions inside an unquoted heredoc body or inside backticks within double quotes, `case` patterns inside `$(`, `env` with options, PowerShell block comments.

**Results, fixed stderr:**

| Exit | Meaning | stderr |
|---|---|---|
| 0 | allow, not a PR creation, or record written or already present | empty |
| 2 | block (PreToolUse only) | `docs-sync-gate: no docs-sync run covers the code changes on this branch; run the docs-sync agent on <base>...HEAD and commit its edits, or record why no doc is affected: node .ai/tools/docs-sync-gate.mjs skip "<reason>"` |
| 1 | not evaluable or any internal failure; allowed | `docs-sync-gate: could not evaluate; allowed without checking` |

Every nonempty stream of the gate ends with exactly one LF, and an unused stream is empty. The same holds for the output of the two new scripts.

**Skip.** `node .ai/tools/docs-sync-gate.mjs skip "<reason>"` records HEAD with a one-line, non-empty reason. Claude may run it (orchestrator default, open to the owner); the reason is in the transcript.

| Case | Exit | stdout | stderr |
|---|---|---|---|
| record created | 0 | `docs-sync-gate: skip recorded: <reason>` | empty |
| a record exists for HEAD (left as it is) | 0 | `docs-sync-gate: a record already exists for this commit; nothing written` | empty |
| reason missing, empty or multi-line | 1 | empty | `docs-sync-gate: skip needs a one-line reason` |
| Git or write failure | 1 | empty | `docs-sync-gate: could not record the skip` |

**Stated behaviour and gaps:**
- Code committed after the record blocks when no other recorded candidate qualifies; the remedy is a rerun or a skip.
- Merging the base branch into the feature branch after docs-sync blocks when the merge brings non-documentation changes and no other recorded candidate qualifies, with the same remedy.
- Amended or rebased commits leave R outside the tip's history: block when no other recorded candidate qualifies.
- `cd other && gh pr create` is judged at the hook cwd (gap).
- A quoted executable (`& "gh" pr create`), `gh api`, `hub`, aliases, scripts, `sh -c` strings, the web UI and Codex are not covered.
- A failed or cancelled run records if SubagentStop fires (not measured).
- An MCP call whose owner and repo equal origin is judged against the local branch named by its head.
- Node missing fails open silently (measured for the raw-Git hook, `references/claude.md` host table).
- A session started below the root loads no hooks.
- There is no selftest subcommand and no validate row. The manifest's `full` drift check covers the file when it is recorded (E5). `SubagentStart` is not used.

**Instruction text for both tools.** `assets/templates/AGENTS.md`, a new list item directly after line 75: ``- Before opening a pull request, run `docs-sync` on `<base>...HEAD` and commit its edits, or state why the change affects no doc. In Claude Code an optional hook checks this for `gh pr create`; it is a reminder, not a control.`` It sits in the list, so the position rule for the partial-layer sentence (`references/docs-generation.md:62-64`) is unaffected.

### Item 12. CLAUDE_CODE_SUBAGENT_MODEL

Setup offers `env.CLAUDE_CODE_SUBAGENT_MODEL = "opus"` (an alias, never a model version) and adds it only when the key is absent. An existing value is never changed, and the new script prints no environment value.

The apply review shows the whole settings file, as it does today for any settings change. One instruction is added to `SKILL.md` Phase 2 step 1 (`:382`): ``When relaying a settings diff to the user, show the changed lines and mask the values of `env` keys other than `CLAUDE_CODE_SUBAGENT_MODEL`.`` A static text check covers it; apply is not changed.

`references/claude.md:291-293` becomes: ``assets/wrappers/claude-*.md`. No `model:` line. With the user's consent setup adds `env.CLAUDE_CODE_SUBAGENT_MODEL` = `opus` to `.claude/settings.json` when that key is absent; it never changes an existing value and the entry is user-owned afterwards. Measured on 2026-12-25 (Claude Code 2.1.354, Windows 11, headless, one sample each, host field `resolvedModel`): a custom agent without a model line ran on Opus while the session ran on Sonnet, and an agent with `model: haiku` ran on Haiku. Not measured: the Agent-call model parameter, the built-in Explore and Plan agents, the TUI, macOS, Linux. The reviewer has no Edit/Write tools. If the canonical file is missing, the wrapper stops instead of improvising.``

### Settings staging for items 11 and 12

New script `scripts/stage-optional-settings.mjs --run-id <id> [--docs-sync-gate] [--subagent-model]`. At least one of the two optional flags is required; none is a usage error. It reuses the `lib.mjs` helpers that `merge-claude-settings.mjs` already imports (run-id validation, secure directory chain, in-repo read and write, normalized hash, effective policy). Before every content read it applies the refusal pattern of E15, composed from those exports. The installed policy path and its directory chain are inspected the same way before the policy is parsed, as in item 8; an unsafe policy path is `OPTIONAL_POLICY`.

- **What it writes.** It writes a settings draft only when it really adds something. With something to add and no staged `.claude/settings.json` draft, it creates the draft from the installed file, or from `{}` when none exists, keeping the file's indentation and EOL. With nothing to add it touches nothing and creates no draft; an existing draft stays byte-identical.
- **`--docs-sync-gate`.** An entry counts as present only as a nested `{ "type": "command", "command": <the command> }` inside a group of that event whose `matcher` equals the entry's matcher. A missing entry is appended as a new group `{ "matcher", "hooks": [ { "type": "command", "command" } ] }` at the end of that event's array. Readiness is checked only when at least one entry is missing: the gate file, staged or else installed, equals the skill source by normalized hash, and `.claude/agents/docs-sync.md` is staged or installed.
- **Installed dependencies.** When readiness relied on an installed (not staged) gate file or docs-sync wrapper, that path is appended, deduplicated, to the run's `transaction-inputs.json` in the shape of E14, so a change after prepare stops the commit with `APPLY_DRIFT`, exit 4.
- **`--subagent-model`.** Adds the key only when absent.
- It writes no ownership metadata. The entries are user-owned after approval, so older readers, validate and a downgrade are unaffected.
- A rerun is idempotent.

**Output and exits.** Exit 0 prints `{ "ok": true, "gate": <"added" | "already-present" | "not-requested">, "subagentModel": <"added" | "already-set" | "not-requested">, "wroteDraft": <boolean>, "inputsAdded": [<paths>] }`. Exit 1 is a usage error (an unknown flag, a missing or invalid `--run-id`, or neither optional flag), with one line on stderr and empty stdout. Exit 3 (a validation failure) prints `{ "ok": false, "code", "error" }` and writes nothing. Exit 2 (`OPTIONAL_IO`, a filesystem failure) prints the same shape. Both outputs, the settings draft and `transaction-inputs.json`, are computed and validated before the first write, so "writes nothing" is promised for validation failures only; after an `OPTIONAL_IO` failure during the second write the first may exist, and a rerun completes it. The `error` text is free form except that it never holds an environment value; tests compare `code` and the exit, not `error`. The codes are:

| Code | When |
|---|---|
| `OPTIONAL_GATE_NOT_READY` | the gate file is absent or differs from the skill source, or the docs-sync wrapper is neither staged nor installed |
| `OPTIONAL_SETTINGS_SHAPE` | settings are not a JSON object, or `hooks`, an event or `env` has the wrong type |
| `OPTIONAL_PROTECTED` | an input is refused by the E15 pattern |
| `OPTIONAL_POLICY` | the installed policy is invalid or unreadable, or its path is unsafe (a link in the chain) |
| `OPTIONAL_INPUT` | the run's `transaction-inputs.json` or the settings file (installed or staged draft) is malformed JSON, or the inputs file is not a string array |
| `OPTIONAL_IO` | a read or write failed (exit 2) |

**Sequence** (`SKILL.md:157-174` and `references/migration-v2.md:152-169` gain one line): `... -> seven-member runtime staging -> normal or migration settings staging and its retries -> hooks-only staging -> agent and wrapper drafts and the optional gate file draft -> optional settings staging (when consented) -> approved allow-retirement staging -> apply diff (preview) -> prepare ...`. Optional staging is the last settings step before allow retirement. The seven runtime members are staged first, so both raw-Git guard files are available when normal merge or hooks-only checks readiness. A normal merge retry happens before allow retirement only (after retirement a normal merge is refused, as today); when it is rerun after optional staging, optional staging is rerun, because the normal merge rebuilds the draft from installed content. Migration staging does not rebuild an existing compatible draft: it checks that draft's deny projection and keeps it. Retirement takes the staged draft as its base (E12); that it preserves the added keys is tested (section 5). In `SKILL.md` Phase 1 this is its own step, inserted after step 5 (Agents, `:328`) as the new step 6; the old steps 6 to 8 become 7 to 9 and every in-payload reference to them is updated in the same commit (which references exist is UNVERIFIED; the implementer greps). The literal text of the new step 6:

```text
6. Optional settings, only for an extra the user consented to in Phase 0 (the docs-sync gate, the
   subagent model variable). Run this after the agent and wrapper drafts and before allow retirement:
   `node <SKILL_DIR>/scripts/stage-optional-settings.mjs --run-id <id> [--docs-sync-gate] [--subagent-model]`
   Pass only the flags the user consented to; with no consent, skip this step. When the gate is
   consented, draft `.ai/tools/docs-sync-gate.mjs` first. If the normal settings merge is rerun
   afterwards, rerun this step. Staging is not approval: pass `.claude/settings.json` to prepare only
   when prepare demands it (`references/claude.md`, "Docs-sync gate").
```

**Consent and approval are separate.** Each extra is offered at every update in the Phase 0 plan and staged only with the user's consent for that extra. Prepare's path list is whatever prepare demands (E3):

| Installed settings | Draft adds | Prepare |
|---|---|---|
| absent (create) | anything | demands no settings approval; do not name the path |
| present | a gate entry or the env key | `APPLY_APPROVAL_REQUIRED` for `.claude/settings.json`; show the diff, then pass that path |
| present | nothing (already present or declined) | no settings draft from these extras, nothing demanded |

**Gate file states** (only when the gate is consented):
- Absent: created (`full` by inference, E1).
- Installed with a `full` record and current: no draft.
- Installed with a `full` record and older: the new file is staged through the normal `full` rule.
- Edited: apply's approval (E2).
- Present without a manifest record, identical to the skill source (`apply.mjs diff` shows no change for a draft of it): remove the draft, leave the file unowned, request no ownership, and say so in the report. It still satisfies readiness, as an installed dependency.
- Present without a manifest record, different: show the diff; on approval keep the draft and request `full` in `ownership.json`.

A gate draft edited between staging and prepare is not re-proven equal to the skill source (after prepare its raw bytes are bound); the bound review shows the whole file and the plan hash binds it. This is a stated residual.

**Removal:** in each of the three groups delete only the matching nested command; delete a group only when its `hooks` array is then empty; other commands, including the raw-Git guard, stay. Leave the file, which is inert. Deleting the file while its record exists makes validate warn `drift` (E5).

### "Exactly one hook" wording

`references/claude.md:122-125` becomes: the skill manages exactly one hook, the raw-Git guard, and with consent stages one optional user-owned gate (three entries, "Docs-sync gate" subsection); any other hook stays the user's. `references/claude.md:127` ("appended last") is qualified by this literal sentence, added directly after the JSON block that follows that line: `Appended last means last when the raw-Git merge runs; an optional docs-sync gate entry that is staged later may follow it.` The new subsection holds the tables above and the probe summary of section 8, because release notes do not ship (E10). Also updated: `SKILL.md:18` (layout line), `SKILL.md:135` and `:143` (script table rows for the two new scripts and the gate file), `SKILL.md` Phase 1 new step 6 (the command, the consent rule, the rerun rule), `references/docs-generation.md` after `:116` (the gate file is installed only with consent and is not part of the seven-member unit).

### Report

`references/report.md`: nothing inside the pinned validation-through-doctor block changes (E9). Three lines are added after the Capability report block (after `:37`): `Docs-sync gate: <installed / declined / already present / not offered>.`, `Subagent model variable: <added / already set / declined / not offered>.`, `Package claims (doc-claims.mjs): <N warnings / not evaluable: reason>.`

## 3. Upgrade behaviour

| Target | From 3.0.0, 3.1.0, 3.2.0 (schema 3) | From v2 (schema 2) |
|---|---|---|
| `.ai/agents/*.md` (`full`) | replaced when unedited; approval when edited, as today | section 3 comparison as today |
| `.claude/agents/*.md` (any ownership) | line-level update (item 5); ownership kept | same; a `model: opus` line survives through `keep-line` and the edited `full` file needs approval |
| `.codex/agents/docs_sync.toml` (`full`) | replaced; user keys and tables preserved (`references/migration-v2.md:338-351`) | same |
| `.codex/agents/reviewer.toml` | zero diff | as today |
| `*.project.md` (`merged`) | kept; an append only for a confirmed review base when no base rule exists | created only on approved content |
| `AGENTS.md` (`blocks`) | `agents` and `overview` blocks redrafted; an edited block gets keep, take-new or merge as today, under the kept-block rule below | same |
| `TODO.md` | kept; the template comment applies to new files | same |
| `.ai/tools/` seven members | zero content change from a clean 3.2.0 project; the existing reviewed staging or declared-input paths are allowed | as today |
| `.ai/tools/docs-sync-gate.mjs` | only with consent | same |
| `.claude/settings.json` | raw-Git hook and denies as today; extras only with consent | same, after the migration stage and hooks-only |
| manifest | schema 3; no new field | schema 3 written last |

**Kept-block rule** (new text in `references/docs-generation.md`, a living document already in CHANGED; `references/modes.md` is unchanged and this adds to its keep contract). Apply recomputes every block hash of a file it rewrites, so a write to another block would silently clear the drift warning of an edited block that was decided `keep`. Therefore: if any managed block of `AGENTS.md` or `CLAUDE.md` was edited by the user and is decided `keep`, setup stages no draft for that file in this run, unless the user explicitly approves a merge that adopts the edited block (decision `merge`: the edited text becomes the block's content and the other blocks are redrafted). The report lists a deferred file as an incomplete update and names the blocks that were not redrafted.

Older projects keep today's policy-migration requirements (`references/migration-v2.md:229-233`; content UNVERIFIED in this revision). A rerun MUST produce zero diff.

## 4. Files, lanes, commits

The closed sets below are the release gate's `CHANGED` and `NEW` lists, fixed before implementation. The gate holds repository-relative paths: every entry is prefixed `project-setup/` except the three marked "root".

**CHANGED (22):** `VERSION`, `SKILL.md`, `README.md`, `CHANGELOG.md`, `assets/agents/docs-sync.md`, `assets/agents/reviewer.md`, `assets/wrappers/claude-docs-sync.md`, `assets/wrappers/claude-reviewer.md`, `assets/wrappers/codex-docs_sync.toml`, `assets/templates/AGENTS.md`, `assets/templates/TODO.md`, `assets/templates/adr.md`, `references/claude.md`, `references/docs-generation.md`, `references/migration-v1.md`, `references/migration-v2.md`, `references/state-and-apply.md`, `references/report.md`, `evals/evals.json`, root `README.md`, root `TODO.md`, root `.ai/context/project-tree.md`.

**NEW (10):** `assets/tools/docs-sync-gate.mjs`, `scripts/stage-optional-settings.mjs`, `scripts/doc-claims.mjs`, `RELEASE-NOTES-3.3.0.md`, `tests/v330.test.mjs`, `tests/release-3.3.0.test.mjs`, `tests/run-320-view.mjs`, `tests/fixtures/v330/gate-cases.json`, `tests/fixtures/v330/doc-claims-cases.json`, `tests/fixtures/v330/upgrade-projects.json`.

**Lanes.**
- Tests, session 1 (red, before implementation): the three test files and fixtures with pins pending.
- Implement: the CHANGED and NEW payload files.
- Tests, session 2: only the pin tables, after review, the end-to-end probe and documentation synchronization have produced the final bytes.

Workers run only the specs they touch; the orchestrator runs the gates serially.

**Order:** implementation; review and fixes; end-to-end probe (section 8) with its result written into the release notes and `references/claude.md`; documentation synchronization and its review; the final pins; then G1 to G3 on the final tree.

**Commits (feature branch, orchestrator only):**

| # | Message |
|---|---|
| 1 | `docs(plans): project-setup 3.3.0 plan` |
| 2 | `test(project-setup): 3.3.0 specs, view runner, fixtures (red)` |
| 3 | `fix(project-setup): agent, wrapper and template wording (items 1-5)` |
| 4 | `feat(project-setup): review base and doc rules (items 6-10)` |
| 5 | `feat(project-setup): docs-sync gate and subagent model (items 11-12)` |
| 6 | `docs(project-setup): 3.3.0 version, changelog, release notes, repo docs` |
| 7 | probe result and docs-sync edits, if any |
| 8 | `test(project-setup): final pins (green)` |

## 5. Acceptance criteria

All commands run from `project-setup/`, serially. `node tests/v330.test.mjs` prints `N PASS / N FAIL / N SKIP`.

| Id | Criterion |
|---|---|
| T1 | Items 1 to 4: each new line occurs exactly once and each old line is absent in the edited assets and `references/report.md`; the report line 6 dash bytes are unchanged |
| T2 | No payload file except `data/v2.0.0/**`, `CHANGELOG.md` and `references/migration-v2.md:3` contains `project-setup v2`; no asset contains `already-merged`, `after merged changes` or `a merged PR`; `references/migration-v1.md` has no "v2 wrappers", "v2 behaviour" or "v2 canonical" |
| T3 | The three old lines of the closed table are read from the v2.0.0 snapshots and occur in them at the cited positions; the new wrappers differ from the snapshots in exactly those lines. The test-side helper that builds a wrapper draft implements item 5 point 1 and is checked on: a matching line in the body (left alone), a duplicate (only the fixed position replaced), two equal description lines inside the frontmatter (only the first replaced, and a second pass gives no draft), an inserted `model:` frontmatter line (description still replaced), no frontmatter (no draft), a CRLF file (normalized comparison) |
| T4 | Reviewer step 1 holds the six new lines; "otherwise use the merge-base with the default branch" is absent. `SKILL.md`, `migration-v2.md`, `state-and-apply.md` and `docs-generation.md` each hold the approved-content sentence; `docs-generation.md` holds the EOL rule for the reviewer file |
| T5 | `doc-claims.mjs` positive cases: both claim forms warn with the exact message and the exact warning fields; a code span holding only the name (`` `jest` is not installed ``) warns; a matching version and a package absent from the lockfile do not |
| T6 | `doc-claims.mjs` negative corpus, zero warnings: `If jest is not installed, install it`; `Previously, jest was not installed`; a line with `npm install foo@1.2.3`; a line naming two packages; `foo` inside `@scope/foo`; `localhost.dev:3000`; `requires 2 files`; `run 3 tests`; a claim inside fenced code; a prerelease version that matches; a claim in `docs/plans/x.md` and in `TODO.md`. A doc protected only by the shipped policy and one protected only by the installed policy are not read. No lockfile, lockfile v1, a non-npm project, a protected lockfile, an invalid installed policy, a policy path through a link, a malformed manifest, a malformed lockfile and a lockfile whose `packages` is not an object give `evaluable: false` with their `reason` and exit 0; a malformed manifest next to a missing lockfile reports `manifest-invalid`. `IF jest is not installed, install it` gives no warning. A `node_modules` directory below `docs/` is not entered. A `node_modules` directory containing a trap file is never opened |
| T7 | Gate detection on `gate-cases.json`. Each case holds the shell or MCP input, the origin URL and the expected exit and stderr; the fixture repository has no record, so a detected creation is exit 2, a non-creation exit 0 with empty stderr, and not evaluable exit 1. For Bash and PowerShell, detected: `gh pr create`, `gh pr new`, `gh.exe`, a directory-prefixed `gh`, after `&&`, inside `$()`, inside a double-quoted `"$( ... )"`, `env X=1 gh pr create`, `X=1 gh pr create`, `X=1 env Y=2 gh pr create`, `--head "feature/x"`, `--head=x`, `-H x`, a PR body in `"$(cat <<'EOF' ... EOF\n)"` whose text mentions `gh pr list`, `--repo` in all three spellings equal to origin (before `pr` and after `create`), a quoted `--help` as a title value, `--title` followed by the one quoted word `--head nope`, `--body` followed by the word `--repo` (a consumed value is never a flag), an SSH origin `git@host:o/n.git` and an origin with a trailing slash, each against `-R o/n` and `-R host/o/n`. Not detected: a quoted or commented mention, a heredoc body, a here-string, a commit message, a quoted `"gh"`, `gh pr list`, `gh pr create --help`, `git push` alone, an unterminated quote in text without `gh ... pr create`. Not evaluable: a repository option that differs from origin, a repository option or an MCP call with origin missing (a plain `gh pr create` with origin missing is judged normally: 2), a dynamic repository or head value, `--head owner:x`, an unresolvable head, an unknown word between `gh` and `pr`, an unterminated quote in text that matches the end-of-input pattern, MCP without a string head or with owner/repo different from origin, malformed hook JSON, a shell event without a string `command`, an event without `cwd`. `git push && gh pr create` judges only the gh segment; a block segment next to a not-evaluable segment exits 2; a completed `gh pr create` segment followed by an unterminated quote exits 2. Continuations: a `gh pr create` continued with backslash + LF and with backslash + CRLF in Bash, and with backtick + LF and backtick + CRLF in PowerShell, each with `--head` on a continuation line, once naming an existing branch (2) and once naming a branch that does not resolve (1). Four literal fixtures: Bash `gh pr create --title t --body "$(cat <<'EOF'`, LF, `it's (done) # see "gh pr list"`, LF, `EOF`, LF, `)"` (2); Bash `URL="$(gh pr create --fill)"` (2); Bash `git commit -m "gh pr create"` (0); PowerShell `$b = @'`, LF, `gh pr create`, LF, `'@` (0) |
| T8 | Gate decisions, the real file run as a child in real temporary Git repositories, exit code and exact stderr per case: no record (2); record at tip (0); doc-only commits after the record (0); code after the record (2); code renamed into `docs/x.md`, in a repository with `diff.renames` set to `true` (2); a doc deleted or renamed between docs (0); uppercase `.MD` (0); a submodule pointer changed after the record, in a repository with `diff.ignoreSubmodules` set to `all` (2); a protected Markdown path changed (0); amended tip (2); a record on a commit that is not an ancestor (2); two records of which only the older qualifies (0); a merge with an identical resulting tree (0); code added then reverted (0); a documentation-only merge (0); a merge that brings code (2); a skip record (0); a record written in a linked worktree and judged in the main worktree, and the reverse (0); a linked-worktree record on an unrelated commit (2); two concurrent SubagentStop runs on two commits leave two records; two concurrent runs on the same commit leave one record and both exit 0; a skip at a commit that already has a record prints the already-exists line and leaves the record bytes; detached HEAD records at SubagentStop and is not evaluable at PR creation without a head; not a repository, Git failing (1). SubagentStop never exits 2. No output contains a path found by Git (the user's skip reason is exempt). The four skip rows of item 11 hold exactly; every nonempty stream ends with one LF and unused streams are empty |
| T9 | `stage-optional-settings.mjs`, exit and JSON per case (success objects exact; failures compared by `code` and exit, never by `error`): no installed settings; installed without hooks; installed with the raw-Git hook; an identical nested entry already present (no duplicate); the same event, matcher and command in a legacy flat shape (not counted, entry added); a pre-existing model value other than `opus` with unrelated `env` keys (unchanged, no env value printed); each exit 3 code; zero optional flags (usage error, exit 1); a malformed `transaction-inputs.json` and malformed settings JSON (`OPTIONAL_INPUT`); a policy path through a link (`OPTIONAL_POLICY`); `OPTIONAL_IO` is specified and not exercised; an input protected only by the shipped policy and one protected only by the installed policy (`OPTIONAL_PROTECTED`); nothing to add with no draft (no draft created) and with an existing draft (bytes identical); rerun writes nothing. Readiness from installed files adds exactly those paths to `transaction-inputs.json`, deduplicated; changing either file after prepare makes commit refuse with `APPLY_DRIFT`, exit 4. Two separate fixtures: (a) retirement: hooks-only before the script and allow retirement after it preserve the added entries and key byte for byte; (b) retry, in a run with no retirement: a rerun of the normal merge followed by a rerun of the script restores them |
| T10 | Approval matrix of section 2: create demands nothing and naming the path is `APPLY_APPROVAL_UNRELATED`; modify with a gate entry or the env key is `APPLY_APPROVAL_REQUIRED`; each extra declined alone leaves the other; the base update without extras commits. Gate file unowned and identical: no draft, no ownership request, no manifest record after commit, gate entries staged. Unowned and different: approval demanded, recorded `full` |
| T11 | Static instruction checks, each exact text present once: the item 7 line and its `SKILL.md` sentence; the three docs-sync bullets of items 8 to 10 and the `adr.md` comment; the settings-diff masking sentence; the `keep-line` decision line; the closed table, the fixed positions and the disposition order in `references/migration-v2.md`; the new `SKILL.md` step 6 between Agents and Allow retirement; the "appended last" qualification; evals ids 15 and 36 byte-identical to the base blob and ids 40 to 42 present |

**Upgrade transactions** (each: init, drafts, prepare, commit; then a rerun under a fresh run id that produces zero diff and no journal; then the original run's lock is reacquired and `rollback` restores the exact prior bytes; all with the real `apply.mjs`):

| Id | Project | Must hold |
|---|---|---|
| U310 | corrected 3.1.0: `merged` wrappers; docs-sync description already equal to the item 3 line; `reviewer.project.md` holding exactly "- The base of a PR is its target branch. For a feature branch with no PR and no named base, use `origin/dev`: feature branches\n  are cut from and merged into `dev`, while the remote's default branch is `main`."; a locally edited docs-sync line in the AGENTS.md `agents` block, decided `merge` (variant U310k: decided `keep`); settings holding `CLAUDE_CODE_SUBAGENT_MODEL` = `sonnet`; the older-policy decisions the migration requires recorded in the fixture | wrapper line 6 updated and the result equals the shipped wrapper (`take-new`); ownership stays `merged`; `reviewer.project.md` bytes identical and no draft for it; the edited `agents` block text adopted unchanged, the `overview` block redrafted; the user consent to the merge is taken in Phase 0, because apply demands no approval for a change confined to managed blocks (`scripts/apply.mjs:375-376`): prepare succeeds without naming `AGENTS.md`, and commit records the hash of the adopted block text; in variant U310k no `AGENTS.md` draft is staged, the `AGENTS.md` bytes, the recorded hash of the `agents` block and validate's drift warning for it are all unchanged, and the report lists the file as an incomplete update; the model value still `sonnet` |
| U300 | clean 3.0.0 (`merged` wrappers with shipped bytes), with the older-policy decisions recorded in the fixture | both wrappers updated without content approval; ownership stays `merged`; validate has no fail |
| U320 | clean 3.2.0 (`full` wrappers) | both wrappers updated without approval and re-recorded `full`; zero content change for the seven members (staged-identical or declared as inputs are both accepted); with both extras consented the gate file is created `full` and prepare demands the settings path |
| UV2 | schema-2 project with `model: opus` in a Claude wrapper | the row of that line carries `keep-line`; with the row left `pending` no draft may be staged; the draft differs from the installed file only in the closed-table lines; prepare demands that wrapper's approval; after commit the `model: opus` line is present; disposition `merge` with the invoked definition |

Also: a fresh project with the gate consented, staged in the literal order of the section 2 sequence; both raw-Git guard files are installed and the committed `.claude/settings.json` holds the raw-Git hook entry and the three gate entries; then run through to the installed hook file being executed once as a child (block, then record, then allow).

**Mutation controls** (each turns a named check red): a record that is not an ancestor is accepted; only the newest record is tried; the doc filter removed; `--no-renames` removed; a silent exit 0 on Git failure; env-prefix skipping removed; quoted strings made opaque before `$(` is seen; the stage script overwriting an existing model value; the stage script counting a legacy flat entry; the test-side wrapper helper replacing the whole file or every matching line; `doc-claims` warning on a conditional line; a draft staged for `AGENTS.md` while an edited block is decided `keep`; line continuations not consumed; `--ignore-submodules=none` removed; the stage script accepting zero optional flags.

## 6. Release gate

**G1. `tests/run-320-view.mjs --out <empty dir outside the repository and the temp directory> [--run release-3.2.0,v320,bs-doc-map]`.** It has its own argument parser and imports only `resolveOutDir` and `totalsOf` from `tests/run-310-view.mjs` (E11).
- It clones the repository it runs in (`git clone --no-hardlinks`) into `<out>/clone` with a runner-owned Git configuration (pattern of `tests/run-310-view.mjs:23-29`), fetches local tags and checks out the pinned base commit detached.
- It verifies that `rev-parse HEAD` equals the pin and `status --porcelain` is empty.
- It runs each named gate unedited with the clone's `project-setup/` as working directory and prints totals and exit code.
- Each gate must exit 0 with these totals on the base commit, measured by the orchestrator on 2026-12-25: release-3.2.0 `510/0/1`, v320 `171/0/1`, bs-doc-map `2490/0/4`. The allowed skips are identified by their printed labels, captured by the tests lane from one clone run on the measured host and pinned in the runner per gate; a skip with another label, another total or a nonzero exit fails the runner.
- It writes nothing in the source repository and leaves `<out>/clone` in place.

**G2. `tests/release-3.3.0.test.mjs` (working tree).** For every file under `project-setup/` and the three root files, tracked or untracked, exactly one holds:
- its bytes equal the base-commit blob (read from the commit);
- it is in CHANGED with the pinned SHA-256 of its 3.3.0 bytes and a pinned multiset of removed base lines, and its bytes differ from the base blob;
- it is in NEW with a pinned hash.

Further checks:
- Only `tests/release-3.3.0.test.mjs` is exempt from its own hash; its presence is pinned.
- The file set is the base set plus exactly NEW. A deleted file, a changed file type, an unlisted edit, a CHANGED file equal to its base blob or a stray file each fail with their own label.
- `VERSION`, the `SKILL.md` heading and the public claims say 3.3.0.
- The release notes have "Upgrading", "Measured" and "Not measured".
- No existing file under `scripts/`, `assets/tools/` or `data/` is in CHANGED.
- Install test: an isolated install into both targets reports 3.3.0 and contains the three new payload files.
- Builder test: `install/release.mjs` builds from a temporary repository with a synthetic `project-setup-v3.3.0` tag (pattern of section F, `tests/release-3.2.0.test.mjs:22`).
- Mutation controls run on synthetic data.

**G3. Orchestrator gate order** (serially, alone, on the final tree):
1. `node tests/v330.test.mjs`
2. `node tests/release-3.3.0.test.mjs`
3. `node tests/bs-doc-map.test.mjs`
4. `node tests/run-320-view.mjs --out <dir-1>`
5. `npm run check` at the repository root.

Before a release tag only, once, with `<dir-1>/clone/project-setup` as working directory: `node tests/run-310-view.mjs --out <dir-2> --run accept-rc1` (about 21 minutes; root `TODO.md` records the timeout headroom).

## 7. Rollback

- **Before cleanup:** `apply.mjs rollback --run-id <id>`, with that run's lock held (`references/migration-v2.md:414-419`). It restores settings, wrappers, agents, blocks and the manifest and removes a created gate file whose bytes still match.
- **After cleanup:** revert the project commit that holds the update. This returns only files that were in that commit. The records under the Git common directory are untracked local state: delete the directory `project-setup-docs-sync` by hand, or leave it, since it is inert without the hook.
- **Skill:** `install.mjs rollback` to 3.2.0 after the project rollback (`references/migration-v2.md:401`).
- **Project left on 3.3.0 state with the 3.2.0 skill:** the manifest has no new field. 3.2.0 validate drift-checks the gate file like any `full` record (E5): intact gives no row; missing or edited gives a `drift` warning. The hook keeps working because it depends only on the installed file.

## 8. Measured and unmeasured

**Measured (orchestrator, 2026-12-25, Claude Code 2.1.354, Windows 11, headless, one sample each):**
- `SubagentStop` with matcher `docs-sync` fired for foreground, background, auto permission mode and an isolated-worktree agent. `agent_type` was `docs-sync`; `cwd` was the session root, or the isolated worktree's own path in that case.
- Two `PreToolUse` entries with the same matcher both ran. Exit 2 from the second blocked the call although the first exited 0, for Bash and PowerShell, and stderr reached the model.
- The matcher `mcp__.*__create_pull_request` fired for a stub MCP server and exit 2 blocked it.
- The model variable results are in item 12.

**Before the final pins** the orchestrator runs one end-to-end probe of the real gate file: block, docs-sync, commit docs, allow; a cancelled docs-sync run (does a record appear); and a deliberate exit 1 (who sees the warning: the user's transcript, the model, or neither). Its result goes into the release notes and the `references/claude.md` subsection.

**Not measured (stated in the notes):**
- The TUI, macOS, Linux and other Claude Code versions.
- HEAD moving during a background run; a real MCP server; settings changed inside a running session; whatever the probe above leaves open.
- The Agent-call model parameter; Explore and Plan.
- Agent compliance with items 6 to 10 (static specs pin text, not behaviour).
- `doc-claims.mjs` false-negative rate on real docs.
- The update on the two real installed projects (the specs use synthetic fixtures shaped like them).
- The Codex side of every item.

## 9. README, CHANGELOG, release notes, repo docs

- `VERSION`: `3.3.0`. `SKILL.md:6`: heading.
- `README.md`:
  - lines 1 and 3;
  - a 3.3.0 paragraph after `:210`;
  - the whole verification block `:221-238`: the standalone gates are `release-3.3.0`, `v330`, `bs-doc-map`; the 3.2.0 gates run only in the clone built by `tests/run-320-view.mjs`; both command lines `:236-237` are rewritten as the nested form of G3;
  - tag lines `:271,280`;
  - the gate's known gaps.
- `CHANGELOG.md`: a new `## 3.3.0` section.
- `RELEASE-NOTES-3.3.0.md`: compatibility, "Upgrading" (install the skill, run update, consent per extra, approve the settings path when prepare lists it, commit before starting worktrees), items, "Measured", "Not measured", rollback.
- Root `README.md` and `.ai/context/project-tree.md`: version lines and a "From 3.3.0 the standalone gates are ..." paragraph; the 3.2.0 paragraph stays as history.
- Root `TODO.md`, new items only:
  - the gate's unmeasured rows and stated lexer gaps;
  - the stated residual that a gate draft edited between staging and prepare is not re-proven equal to the skill source (after prepare its raw bytes are bound);
  - `doc-claims.mjs` covers npm lockfiles only;
  - the settings-diff masking is instruction-level only.
- Root files are Prettier-checked; `project-setup/` is excluded.

## 10. Open questions for the owner

Decided by the owner: the hook exists and no GitHub Action is used (item 11), and setup sets the `opus` alias (item 12).

Orchestrator defaults, reported to the owner for confirmation; none blocks the work: the gate is offered at every update and installed only with consent; it fails open with a warning; Claude itself may record a skip with a reason; the MCP matcher ships; the review base is recorded as `origin/<branch>`; the missing content-approval gate for `merged` files in `apply.mjs` is deferred.

## 11. Disposition of critique round 2

Round 1 is closed by drafts 2 and 3; its accepted orchestrator decisions (13, 17) stand.

Round 3: 16 findings, all applied in draft 4. Round 4: 3 findings, all applied in draft 5.

| # | Disposition | Change |
|---|---|---|
| 1 | fixed | Dispositions are ordered and exclusive; exact shipped bytes first; invoked definition on every `keep` and `merge` |
| 2 | fixed | `merge` needs the load instruction first and the canonical definition installed or staged; a mere mention is `keep` |
| 3 | fixed | New row decision `keep-line` for the two Claude wrappers; `pending` and `keep-file` keep their stops; UV2 asserts both |
| 4 | fixed | Fresh or add-claude creates; a recorded but absent wrapper is `removed-by-user`: ask |
| 5 | fixed | Two fixed positions, at most one substitution each; the standalone-agent claim is deleted |
| 6 | fixed | Existing normalization stated (E13); uniform-EOL fixtures; CRLF compared normalized |
| 7 | fixed | Evals 15 and 36 byte-identical; new ids 40 to 42 |
| 8 | fixed | Unowned identical gate file stays unowned with no draft; unowned different is drafted `full` on approval; both in T10 |
| 9 | fixed | Optional staging is the last settings step before retirement, rerun after a merge rerun, writes only on a real addition; own `SKILL.md` step 6 |
| 10 | fixed | Installed-only dependencies go into `transaction-inputs.json` (E14); post-prepare change tested in T9 |
| 11 | fixed | Match is a nested `type: "command"` entry; removal deletes only that command; "appended last" qualified |
| 12 | fixed | Claim narrowed to the script's output; one masking instruction in `SKILL.md`; static check T11 |
| 13 | fixed | "Nearest" dropped; any recorded ancestor with a documentation-only net diff allows; consequences, fixtures and mutations updated |
| 14 | fixed | Protected Markdown counts as documentation; the non-doc statement is removed |
| 15 | fixed | One lexer with a context stack per shell; heredocs inside `$(`; assignment and `env` sequence defined; gaps stated |
| 16 | fixed | Repository options compared with origin; head rules; MCP inputs; block, then not evaluable, then allow; malformed JSON exits 1 |
| 17 | fixed | Existing record left and counted as success; content never affects the decision; no-path assertion limited to Git paths; same-commit case |
| 18 | fixed | "Records if SubagentStop fires (not measured)"; the probe covers cancellation and a deliberate exit 1 |
| 19 | fixed | U320 asserts zero content change and accepts staging or declared inputs; older projects keep the policy-migration requirements |
| 20 | fixed | Both scripts apply the shipped-plus-installed refusal before every read (E15); invalid policy: `evaluable: false` or exit 3 |
| 21 | fixed | Past markers skip the line; a code span with only the name is the name; exact version message and warning fields |
| 22 | fixed | `18 or later`; name without a version for absent or non-numeric ranges; pinned by T11 |
| 23 | fixed | Three root files in CHANGED (22 entries, repository-relative); only the release test is self-exempt; CHANGED must differ from base |
| 24 | fixed | The two optional historical test files are removed; a broken living gate stops the lane |
| 25 | fixed | Probe and documentation synchronization precede the final pins; G1 to G3 run on the final tree |
| 26 | fixed | Exit 0, parsed totals and pinned skip labels; nested working directory stated; the clone is kept |
| 27 | fixed | Exact U310 base text, `sonnet` fixture, `keep` for the edited block, policy decisions in U300 and U310, fresh-id rerun then relocked rollback |
| 28 | fixed | T11 static instruction checks; test-side wrapper helper named and mutated; discriminating record and rename fixtures |
| 29 | fixed | E3, E4 and E5 carry their source conditions; E13 to E16 added |
