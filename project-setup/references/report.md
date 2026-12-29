# Final report

Use this structure. Every claim maps to something observed in this run.

```
## project-setup <version> — <mode> — <repo> @ <short sha | no commit yet>

### Files
| File | Status (created / merged / unchanged / skipped) | Ownership | Lines |

### Decisions taken with the user
- conflicts resolved, policy entries added, items deliberately skipped

### Incomplete updates
- kept or merged agents and wrappers: <path>, invoked definition <path>
- kept managed blocks (drift stays) and deferred files, with the blocks not redrafted
- held-back or carved deny rules, with the user's choice

### Backend-standards mapping (only when its signals were assessed)
- layout <mapped / ordinary / pending>, signals and approved disposition
- kept pointers, second descriptions of 03 facts, missing headings, retained agents
- the stamp is not bound between the last check and commit

### Validation (validate.mjs)
pass N / warn N / fail N; list every warn and fail.

### Capability report
<table from references/security.md, "Capability report">
Setup does not verify at run time that secret reads are isolated.

### Security findings (names and file:line only)
- tracked secret files; each path the user confirmed as no secret, now or in `secrets.confirmed`: a gap, not read, documented or
  reviewed, and whether the installed reader and policy protect it
- protected files in the Git history, or an incomplete check
- possible real values in env templates, risky shared allows, ineffective rules, legacy hooks

### Manual steps for the user
- the exact template step env-keys.mjs printed, if any
- Codex profile snippet (only for Codex deny-read): remove legacy sandbox settings first; put its
  top-level key before the first table; not on the non-admin Windows sandbox, where Codex 0.160.1
  refused to start
- verification steps for the tool not run in this session
- if Prettier formats this project: add to `.prettierignore` `AGENTS.md`, `CLAUDE.md`, `.ai/agents/`, `.ai/tools/`,
  `.ai/manifest.json`, `.ai/security-paths.json` and `.claude/agents/`; a reformat reads as drift
- extra project-setup copies, deleting .claudeignore, rotating any secret found in history
- `ai.retiredTools`: once no rollback is wanted, remove the hook in .claude/settings.json, then the files

### TODO.md
- the top 3 items; gaps found after commit, not in the file yet

### Rollback
<a run without changes: "Nothing was written, so there is nothing to undo.", without the commands>
Available until cleanup. The lock will be released after this report. Take it again with the same run id:
node <SKILL_DIR>/scripts/apply.mjs status --run-id <id>
node <SKILL_DIR>/scripts/lock.mjs acquire --run-id <id> --agent <claude|codex>
node <SKILL_DIR>/scripts/apply.mjs rollback --run-id <id>
node <SKILL_DIR>/scripts/lock.mjs release --run-id <id>
```

- Copy the env-keys manual step exactly as printed, and only when it was printed. Creating any other
  environment file is a manual step for the user: emit no copy command and do not read its contents.
- A partial, held or pending outcome is never reported as complete.
- Never write "secure", "protected" or "no secrets" without the scope: which tool, which layer,
  which version, which paths.
- On a fresh install, mention that `assets/agents/optional/reviewer-extended-passes.md` exists.
