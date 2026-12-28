# project-setup 4.0.0: amendment 12

Date: 2026-12-28. Status: frozen. Extends the 4.0.0 plan and its amendments 1 to 11. Paths are relative to `project-setup/`.
Source: the two trials of amendment 11. The owner approved it on 2026-12-28. Text only, apart from item 1.

1. **Host name.** `hostId()` uses `USERNAME`, then `USER`, then `unknown` when `os.userInfo()` throws, as it does in the Codex sandbox
   on Windows. One test and one mutation.
2. **Codex on Windows.** The user runs `apply.mjs commit` and `apply.mjs rollback` in their own terminal. Measured: a `.codex/` created by a
   sandboxed command belongs to the sandbox user, and Codex then refuses every later command. `SKILL.md` Phase 3 and `references/codex.md`.
3. **Existing documents.** Setup looks in the project's own docs before it writes that something is unknown, and `AGENTS.md` links them.
   `references/docs-generation.md`.
4. **Evidence.** The Codex trial once more on a fresh clone with the same sandbox, its documents compared with the code by an agent that did not
   write them, all suites and mutations, then the final review by three models.
