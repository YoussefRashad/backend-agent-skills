# ADR-007: project-setup supports only the current manifest schema

## Status

Accepted. Decision (maintainer, 2026-12-26). Shipped as `project-setup` 4.0.0.

## Context

`.ai/manifest.json` records what project-setup installed in a repository. Two schemas have existed:
2 (project-setup 2.x) and 3 (since 3.0.0). Version 1 wrote no manifest.

The 3.x releases up to 3.2.0 carried the code, the old agent copies, the old default policy and the
instructions to migrate from both. All of that had to be tested and reviewed in each release, also
for the repositories that never needed it.

## Decision

project-setup supports only the current manifest schema. Older installs upgrade through the last
release that knew them.

- Schema 2: `detect.mjs` reports mode `unsupported`, `apply.mjs prepare` and `validate.mjs` refuse,
  and each says to upgrade with 3.2.0 first. Nothing is written.
- Any other value that is not 3 is an invalid manifest. The user repairs or restores it.
- Files written by version 1, without a manifest, are adopted: every existing line belongs to the
  user.

A later schema change follows the same rule: the release that introduces it names the last release
that can upgrade the previous schema.

## Alternatives Considered

| Option                                  | Pros                              | Cons                                                                      |
| --------------------------------------- | --------------------------------- | ------------------------------------------------------------------------- |
| Current schema only (chosen)            | One path to load, test and review | A repository on schema 2 needs two upgrades                               |
| Keep every migration                    | One upgrade from any version      | Old snapshots and instructions grow with each release                     |
| Read an old schema without migrating it | No stop for the user              | Ownership would be guessed, and a wrong guess overwrites a user's content |

## Consequences

- The last release that knows schema 2 must stay obtainable. 3.2.0 is commit `7fe4017` of this
  repository.
- A repository whose policy record is still the untouched 2.0.0 default gets the baseline `unknown`:
  every entry needs an explicit decision. That asks more questions and loses no coverage.
- The stop is the same sentence in all three commands, so a user finds the way out from any of them.

## Evidence

- `project-setup/scripts/ownership.mjs`, `readManifest`: accepts schema 3 and holds the sentence.
- `project-setup/tests/upgrade.test.mjs`: the schema 2 stop through detect, prepare and validate,
  with no write.
- `docs/plans/2026-12-26-project-setup-v4.0.0-plan.md`, Phase 4a and "Upgrade matrix to 4.0.0".
