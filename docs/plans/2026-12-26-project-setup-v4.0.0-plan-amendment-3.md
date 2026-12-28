# project-setup 4.0.0: amendment 3

Date: 2026-12-26. Status: frozen. Extends the 4.0.0 plan and its amendments 1 and 2.
Source: the last re-review (two remaining gaps, one unclear sentence) and one live update. The owner approved the scope.
Paths are relative to `project-setup/`.

## Changes

1. **CRLF in expandable heredocs** (amendment 2, change 3). A carriage return directly before the newline does not hide
   a continued line. For an unquoted delimiter the guard treats an unescaped backslash before CRLF like one before LF.
   Quoted delimiters, even numbers of backslashes and `<<-` keep their meaning. Where Bash builds differ, the
   guard blocks.
2. **Installer order** (replaces amendment 2, change 5, and completes change 4). The installer first checks, without a
   tree walk, that each file it needs at the start (`SKILL.md`, `VERSION`, `scripts/lib.mjs`, `data/secret-paths.json`,
   `assets/tools/security-policy.mjs`) exists and that neither the file nor a directory between it and the source root is
   a link. Then it loads the matcher and the policy. Then it lists the whole source once: every name is checked before
   a directory is entered, links are refused, and nothing else of the source is read or copied before that list is
   complete. The second, links-only walk goes away. A link elsewhere in the source is still refused, now after the
   genuine matcher was loaded.
3. **Preview of unchanged files** (amendment 2, change 10). A file that commit does not write has no diff. When its
   draft differs only in line endings, a byte order mark or the last newline, the note says so. The preview of a changed file
   shows what commit writes, with the line endings of the installed file.
4. **Late refusal.** `references/update-agents.md` says: when the owner refuses an edited runtime member after drafts
   that depend on it were staged, restart with a fresh run id and leave out all seven tools.

## Acceptance

- A test fails before changes 1 and 2 and passes after them: CRLF continuations with an unquoted, a quoted and an
  escaped form; a protected directory with a name that does not start with a dot; a linked matcher, policy and parent
  directory; a link elsewhere in the source. Change 3 has its tests already.
- `npm run test:ps` passes on Windows and on Linux with Node 22 and 24. All mutations are caught. No size ceiling rises.
