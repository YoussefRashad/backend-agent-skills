# project-setup 4.0.0: amendment 2

Date: 2026-12-26. Status: frozen. Extends `2026-12-26-project-setup-v4.0.0-plan.md` and its amendment 1.
Source: the re-review of amendment 1 (8 findings) and the first live runs on throwaway repositories (2 findings).
The owner approved the scope. Paths are relative to `project-setup/`.

## Changes

1. **Names that start with two dots.** A path is outside a base only when its relative form is `..`, starts with `..`
   plus a separator, or is absolute. `..private.json` and `..data/input.json` are inside. Every containment check in
   the scripts and the installer uses this rule.
2. **Configuration links.** When the path of a user configuration file (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`), as given,
   lies inside the repository, detect reads it only if its real path is also inside the repository and unprotected.
   Otherwise the file counts as unreadable. Configuration outside the repository is read as before.
3. **Continued lines in expandable heredocs.** For an unquoted delimiter the guard removes each unescaped backslash
   plus newline, as Bash does, before it compares a line with the delimiter and looks for substitutions. Quoted
   delimiters, escaped backslashes and `<<-` behave as in Bash.
4. **Directory names in the installer.** The protected-name check covers every directory entry of the source, an
   installed copy and a backup before the installer descends into it. The digest stays a digest of files, so an intact
   3.2.0 copy keeps its hash.
5. **Source links first.** The installer lists the source tree by name and refuses links before it imports the policy
   matcher or reads any other file of that tree. A linked matcher never runs, also not with `--dry-run`.
6. **A declined runtime member.** When the owner declines to replace an edited member of the seven tools, the run makes
   no policy update and does not install or update the two agents and their wrappers, because they rely on the new
   reader. The report lists both as an incomplete update. Everything else may continue.
7. **Merged wrappers.** A merge starts from the complete shipped wrapper, with its restrictions and its behaviour when
   the canonical file is missing. Only approved settings of that tool are added. Eval 28 says the same.
8. **`CLAUDE.md` as a link to its sibling `AGENTS.md`.** The link stays. The `claude` block is drafted into the real
   `AGENTS.md`, without the words "(imported above)", and no file is written through the link. Drift, prepare, commit,
   validate and a second run without changes work for this layout. No script relaxes its refusal to write through a
   link.
9. **`.trash`.** The search for other skill copies (detect and installer) does not enter a directory named `.trash`:
   Claude Code keeps removed skills and plugins there and does not load them.
10. **Readable preview.** `apply.mjs diff` shows a changed text file as a unified line diff with three lines of context.
    Lines that did not change are not shown as removed and added. The preview stays complete: applying it to the old
    text gives the new text. A change of line endings only, or of the last newline, is stated and never looks like "no
    change". For a file too large for the line comparison the whole-file form stays. Masking, the vault rules and the
    plan hash do not change.

## Small fixes

- detect's warning for uncommitted changes says: keep and review the uncommitted changes in files that the plan touches.
  It no longer says that they must be clean.
- The release notes separate two cases: a template that changed before prepare (`APPLY_TEMPLATE_STALE`, merge again) and
  one that changed after prepare (`APPLY_DRIFT`, exit 4, restart rule).

## Acceptance

- Each numbered change has a test that fails before it, except 6 and 7, which are instructions: eval 28 covers 7, and a
  new or extended eval covers 6. Each new protection has a mutation in `tests/mutate.mjs`.
- `npm run test:ps` passes on Windows and on Linux with Node 22 and 24, and all mutations are caught.
- The sizes in `tests/budgets.test.mjs` do not rise, except by at most 300 bytes in total for
  `references/update-agents.md` and `references/docs-generation.md`. `SKILL.md` stays within 17,500 bytes.

## Out of scope

Everything listed as out of scope in amendment 1, and the known limits in the root `TODO.md`.
