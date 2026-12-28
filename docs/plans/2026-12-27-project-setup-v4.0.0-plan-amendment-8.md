# project-setup 4.0.0: amendment 8

Date: 2026-12-27. Status: frozen. Extends the 4.0.0 plan and its amendments 1 to 7. Approved by the owner. Paths are relative to
`project-setup/`.

## What the test line limit counts

The plan limits `tests/`, fixtures included, to 15,000 lines. About a quarter of that is no test: frozen text of older releases in
`tests/fixtures/`, the manual mutation table `tests/mutate.mjs` and the manual script in `tests/live/`. The limit then blocks the
next needed test, or makes tests dense.

- The limit of 15,000 lines counts only `tests/*.test.mjs` and `tests/helpers/`.
- The limit of 1,000,000 bytes stays and counts the complete `tests/` tree.
- No test of behaviour is removed for size in this release.

## Acceptance

`budgets.test.mjs` counts the specs and helpers, and nothing else, against 15,000 lines. The byte test is unchanged.
