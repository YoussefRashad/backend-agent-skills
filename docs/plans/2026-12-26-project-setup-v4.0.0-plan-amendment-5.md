# project-setup 4.0.0: amendment 5

Date: 2026-12-26. Status: frozen. Extends the 4.0.0 plan and its amendments 1 to 4.
Source: two full reviews and the measured live runs. The owner approved the scope. Paths are relative to
`project-setup/`.

## Why

In the live fresh setup `apply.mjs diff` printed 181 KB. The host showed the first 2 KB and saved the rest to a file. Most
of it was the skill's own code, so the text that the user must judge was lost in it.

## What this supersedes

- The 4.0.0 plan, amendment 1 and amendment 4 left two known gaps for later: replacing an edited managed block without
  a content approval, and `env` values in the preview. Changes 2 and 3 close them.
- Amendment 2, change 10, and amendment 3, change 3: a diff rebuilds the new text from the installed text. For a new shipped
  file change 1 compares with the shipped source instead, and change 3 masks values.

## Changes

1. **New shipped files in the review** (`scripts/apply.mjs`, `renderReview`). A shipped file that the project does not have yet
   is compared with its trusted source in the skill instead of with nothing.
   - Trusted sources, each for its exact canonical target only: the seven files of `data/runtime-units.json`, the four
     wrappers, `data/secret-paths.json`, and `assets/agents/reviewer.md` and `docs-sync.md`.
   - It applies only to a `create` whose target is absent when the review is rendered. A prepared operation whose action and
     recorded precondition disagree (`create` with an installed hash, another action without one) is refused as an
     invalid plan (`APPLY_PLAN_INVALID`). A target that exists by then is refused as drift. Every modify keeps the diff against the installed text, runtime files included.
   - `diff` is the unified diff from the source, after line-ending normalization, to the bytes that commit writes. It is
     `null` when they are equal. In a rendered agent it shows the line with the project name.
   - The note says that the file is new and compared with the shipped file, and names the source path below the skill, the
     version in `VERSION` and the sha256 of the bytes that commit writes. A label in the diff names the source, not an
     installed file.
   - Refusals come first, as today: untrusted runtime bytes, aliases of protected targets, a policy that loses a pattern.
     The flow with one preview before and one bound review after prepare does not change.
2. **Edited and removed managed blocks** (`scripts/apply.mjs`, `contentReasons`). For a draft (not a vault file) of a
   file that today is judged by `onlyAddsBlocks`, a modify needs `--approve-user-content` also when
   - a managed block of the installed file has another hash than its record, or has no record; or
   - the manifest records a block that the installed file no longer has.

   The reason names the block ids only. It applies even when the draft leaves that block as it is or absent, because
   commit records the hashes of the whole file again and would forget the edit or the removal. This is the machine check
   behind the Phase 0 decisions, which stay: an edited block kept as it is, or a removed block kept absent, defers the
   file; a restoration that the user explicitly approves may proceed with the content approval. Unchanged: a file with
   neither installed nor recorded blocks, a new block beside recorded unedited ones, a second run, `full` files, and
   `merged` files without installed or recorded blocks.
3. **`env` values in the review** (`scripts/apply.mjs`, `renderReview`, only `.claude/settings.json`).
   - The boundary is the value of every top-level `env` key, at its place in the text. Key names stay visible. A value that
     the user also wrote elsewhere in the file is outside it.
   - Each text that is present must be valid JSON, with the optional byte order mark that is accepted today; otherwise
     `diff` refuses with `APPLY_DIFF_TEXT` (exit 3) and a fixed message without content. Refusals that come earlier today, such as
     `DENY_SETTINGS` and `MIGRATION_OUTPUT_MISMATCH`, keep their place.
   - Before any comparison, each string or scalar value inside `env`, at any depth, or a scalar `env` itself, is replaced
     in the raw text by `"<masked N>"`. N is assigned by the exact raw JSON token, quotes and escapes included, with one
     map for both texts: an equal token has the same number, any other token another one. Nothing else in the text
     changes: formatting, duplicate keys and other settings stay visible. A note says that `env` values are masked.
   - `scripts/merge-claude-settings.mjs` and `scripts/validate.mjs` report invalid settings JSON with a fixed message; the
     parser's message can quote the file.
4. **Reading a cut review** (`SKILL.md`, Phase 2). When the host cuts or saves the output of `diff`, the agent reads the
   saved file completely. It shows every file entry with its note, the vault classifications, the metadata requests
   (before prepare) or metadata operations (after it), and the security evidence. When it asks for the approval of a
   path, it includes the metadata change of that path. If it cannot read the output, it stops.
5. **Node version** (`SKILL.md`). The minimum becomes: Node 22 or 24, on Windows 22.23 or later. No script checks it.

The implement lane updates the sentences that this makes wrong in `SKILL.md`, `references/state-and-apply.md`,
`references/docs-generation.md`, `references/modes.md`, `CHANGELOG.md`, `RELEASE-NOTES-4.0.0.md` and root `TODO.md`.

## Out of scope

One review instead of two, a staging script, shorter plain-run references, more secret patterns, removal of the
allow retirement, splitting `apply.mjs`, and settings values outside `env`.

## Acceptance

- Changes 1 to 3 have tests that fail before and pass after:
  - 1: a create of each kind, equal to the source, and an agent with a name and with one more edited line; a modify of a
    recorded, an edited, an unrecorded and a `merged` runtime file and agent keeps the diff against the installed text;
    a rewritten plan that calls a modify a `create`; a target that appears after the drift check; CRLF; before and
    after prepare. The old forged `unchanged` runtime test expects `APPLY_PLAN_INVALID`; an installed, untrusted
    member with a matching precondition keeps the runtime check covered.
  - 2: an edited, an unrecorded and a removed block, each with the block kept, replaced or restored in the draft, refused
    without and accepted with approval; the only recorded block removed; two successive template additions through the
    vault; an unedited 3.2.0 project and a second run ask nothing new.
  - 3: an added, removed, changed and unchanged key, a nested value, a scalar `env`, a duplicate `env` key, an escaped key
    name (`"\u0065nv"`), a value with quotes and braces, two large numbers and two escapes that parse to equal values, a byte
    order mark, a new settings file, invalid JSON on either side; the value appears nowhere in stdout, stderr or
    `plan.json`, before and after prepare, nor in the merge and validate messages.
- Old fixtures that change blocks record their hashes in the manifest, so that the mutations of the outside-text rules stay
  caught by their own rule. One new mutation per condition of changes 1 to 3. All mutations are caught.
- `npm run test:ps` passes on Windows and on Linux with Node 22 and 24. No size ceiling rises and no rule is lost.
- A live update from 3.2.0 and a live fresh setup on throwaway repositories, with the sizes of the review recorded.
