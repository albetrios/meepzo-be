# Proved on the real account

Status: ready
Kind: flow
Depends on: all

## Stories
- As the owner I want the test run's cases re-run on the real account and passing.

## Rules
- `quality.real-account-retest`

## Acceptance criteria
- AC-19 `pnpm ci:local` green; `pnpm test:rls-role` green for the touched domains; the re-test checklist passes — intake-files/BRIEF.md:111

## Work items
- `quality.real-account-retest`
