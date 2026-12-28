# backend-agent-skills

## Overview

Distribution repo for five backend-engineering Claude Code skills. Two are opinionated and
NestJS-specific (`backend-standards`, `toolchain-config`); three are framework-agnostic
(`project-setup`, `pr-review`, `audit`). `pr-review` and `audit` are single `SKILL.md` files with
no version stamp; `project-setup` is a versioned release (`project-setup/VERSION`, own
installer and test suite) and is excluded from Prettier because it ships its files as they are and
installed projects are compared with them.
**It has no application of its own.** Everything under `*/templates/` and `*/references/` is
payload copied into _other_ repositories. Only `project-setup` ships executable code: its Node
scripts, its installer and the tools it installs.

See @.ai/context/project-tree.md for the map, @.ai/context/glossary.md for terminology.

## Stack

Markdown + TypeScript/JS **templates that are never compiled here**. Tooling: Prettier
3.x and Node (see `package.json`). No framework, database, cache, queue, auth or server —
if you are looking for `src/`, there isn't one.

## Architecture Decisions

Do NOT suggest replacing decided technologies or re-litigating settled questions. Seven
decisions are recorded with evidence in @.ai/decisions/ — including why this is two
skills rather than one, why propagation is pull-based, and why the templates are real
source files rather than prose.

The dependency pins in `toolchain-config/templates/package-fragments.md` are
**deliberately held** behind current majors. Do not "helpfully" bump them.

## Authoring Rules

See @.ai/context/code-patterns.md for how a `SKILL.md`, a reference document and a
source template are each written. In short:

- RFC 2119 keywords are load-bearing. **MUST** and **SHOULD** are not interchangeable,
  and prose without a keyword is explanation, not a rule.
- Every rule states the failure it prevents. A rule nobody can motivate gets ignored.
- Source templates are real, compiling files — never pseudocode.

See @.ai/context/development-rules.md for what a change to this repo must carry.

## Critical Areas — read before touching

See @.ai/context/critical-modules.md. Highest-stakes: `references/02` (the security
floor and the redaction rule), `templates/src/common/money.util.ts`, and
`templates/src/common/sortable.ts`.

## Security — CRITICAL

- The repo contains **no secrets**, and nothing here should ever introduce one.
- `references/02-security-and-compliance.md` redacts Class B (credentials) and Class C
  (personal data) in every log by default. Capturing them unredacted is an optional,
  organization-specific risk acceptance that rests on four conditions (`02` §1, `ADR-006`).
- A change that would loosen that default, or one of those four conditions, relaxes the
  security floor — stop and raise it, do not ship it.
- Never weaken a **MUST** in `02`. A project document may tighten it, never relax it.

## Versioning — the one rule that is easy to forget

Any change under `templates/` or `references/` of `backend-standards` or `toolchain-config`
**MUST** bump that skill's `templates/version.json`. `project-setup` uses `project-setup/VERSION`
and its changelog instead, and the guard does not check it. Propagation is pull-based: the stamp is the only way anyone
can tell a stale project from a current one. CI fails the PR if you forget.

Major = a re-syncing project must change code. Minor = additive. Patch = wording.

## Commands

```bash
npm run check          # format:check + version stamps — run before pushing
npm run format         # prettier --write .
npm run format:check   # prettier --check .
npm run check:versions # version stamp guard (CI also runs it with BASE_REF)
npm run test:ps        # project-setup test suite (CI runs it on Linux and Windows)
```

See @.ai/context/working-notes.md — template changes cannot be verified in this repo.

## Known gaps

@TODO.md — includes the Nest 12 incompatibility, which blocks scaffolding on the
current Nest CLI.
