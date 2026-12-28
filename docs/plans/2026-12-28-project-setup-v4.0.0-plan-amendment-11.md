# project-setup 4.0.0: amendment 11

Date: 2026-12-28. Status: frozen. Extends the 4.0.0 plan and its amendments 1 to 10. Paths are relative to `project-setup/`.
Source: three independent reviews of the final state and a discussion between the reviewers, who criticised this list item by item. The owner
approved the scope on 2026-12-28. No new feature, mode, option or safety layer. Each behaviour fix has a test that fails without it.

## Part A: fixes

1. **Instruction inventories.** Detect's `instructionFiles` and validate's checks of instruction files, references and managed blocks leave out
   files below `.ai/.run/`, and files below `assets/templates/` of a directory named `project-setup`, `.project-setup.bak-*` or
   `.project-setup.rolledback-*`. Nothing else is left out: a project's own instruction file elsewhere below `.claude/skills/` or `.agents/skills/`
   still counts. The discovery of protected paths does not change.
2. **Active imports.** One text helper in `scripts/blocks.mjs` replaces the expressions in detect and validate. It removes fenced code by the rule that
   `parseBlocks` uses (the same code, not a copy), block-level HTML comments (a line that starts with `<!--`, up to `-->`, over several lines too; an unclosed one
   runs to the end), and inline code. A fence inside a comment and a comment inside a fence do not open anything. Validate uses the helper for `claude-import`,
   `claude-import-target` and `agents-imports`. An active import after any of these is found.
3. **Assigned secrets in validate.** These complete values are not secrets: a bracketed placeholder of letters, spaces, `_` and `-` (`[REDACTED]`), three
   or more asterisks, a property expression that starts with `this.` and has a second member (`this.config.jwtSecret`), and `configService.get` or
   `configService.getOrThrow`. A placeholder counts only when the value ends there. Still a finding: `password=[Zx81kkQp0!`, `password=*Zx81kkQp0!`,
   `password=this.Zx81kkQp0!`, `password=[REDACTED]Zx81kkQp0`, `password: hunter2hunter2`, and a real value after an accepted one on the same line.
4. **Clean failures.** Any error with a string `code` from the computed policy result in `apply.mjs` ends as the normal JSON failure with that code: on the settings
   for `DENY_SETTINGS`, otherwise on the policy. `lock.mjs acquire` and `heartbeat` end with exit 2 and a JSON message when a write fails. A failed acquire tries to
   remove the lock directory that this call created, and its message names `break --confirm-unknown-owner` for the case that it remains.

## Part B: deletions

1. The exports without a production caller: `secretGlobs`, `assertWritable`, `isPolicyOmitted`, `defaultReviewArtifactPath`. Tests that only
   test them go; a test that proves surviving behaviour through one of them is rewritten.
2. One `isEntryPoint(import.meta.url)` in `scripts/lib.mjs` replaces the five copies.
3. Comments in `scripts/`, `assets/tools/` and `install/` lose the codes of plans, decisions and findings that an installed copy does not contain, and keep the reason.
   This is a separate, comment-only change; the parsed code before and after must be equal.
4. Size limits: the plain run keeps one total, 68,000 bytes, without a limit per file. The other files keep their own limit with about 5 percent room.

The `omissions.json` request and the constant output fields stay: removing them changes the plan format shortly before the release.

## Part C: instructions

1. `SKILL.md` Phase 1 and `references/docs-generation.md`: every destination of a copy in that step is inside the drafts folder; say so once.
2. `references/state-and-apply.md`: a deletion by the owner is remembered only for a policy recorded as `keys`.
3. `SKILL.md` rule 2 and the root `TODO.md`: setup reads the `VERSION` of its own running copy, and prints it, also when a project pattern covers it. Accepted limit.

## Part D: evidence on the final bytes

1. All suites on Linux and Windows with Node 22 and 24, all mutations, `npm run check`.
2. Driven by a model on a throwaway repository: an update from 3.2.0 with an uncommitted user edit, an unchanged second run, a rollback.
3. Driven by Codex: a setup on a clone of a public NestJS backend. No install or npm script of that repository runs. An agent that did not write the documents compares
   their statements with the code. A run that finishes but writes false statements is not a pass.
4. The three reviewers review the final state once more.

The owner's own session on a real project and the CI jobs come afterwards.

## Out of scope (4.1.0)

One analysis path in `apply.mjs`, the removal of `omissions.json`, case folding of the write deny list, everything else in the root `TODO.md`.
