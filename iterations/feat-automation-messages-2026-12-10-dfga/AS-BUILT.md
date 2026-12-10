# feat-automation-messages-2026-12-10-dfga — as built

Baseline: none · KICKOFF.md approved 2026-12-10

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | AMC1 + ASC1: `app.automations` target-scope checks for `any_live` / `next_live`, the `live_comment` → `any_live` back-fill; `replied` on the outgoing reason check | `migrations/20261210053855_app_automations_messages.sql` (back-fill in the NO FORCE bracket; `chk_automations_target_scope`, `chk_automations_live_target`, `chk_automations_live_next_post` re-added `NOT VALID`), `20261210053856_…_checks.sql` (validates them), `20261210053857_app_instagram_outgoing_messages_reason_replied.sql` (one-`ALTER` widening); `20261210053858_app_automation_outcome_day_counts_reason_replied.sql` (the outcome counts' skipped / expired arm takes `replied` — not in the plan; `automation-outcome-reasons.policy.unit.test.ts` pins it to `INSTAGRAM_MESSAGE_REASONS`); `AUTOMATION_TARGET_SCOPES` + `any_live`, `next_live`; `INSTAGRAM_MESSAGE_REASONS` + `replied`; the schema's checks mirror the SQL. Tests: `automation.repository.db.unit.test.ts` (the Live scopes and next rules), `instagram-outgoing-message.repository.db.unit.test.ts` (`replied`) | The live-target check still accepts `any` on `live_comment`; a fourth migration on `app.automation_outcome_day_counts` | expand / contract — the previous release writes `any` while the migration has already run; the outcome counts mirror the message reasons (found by the selected run's policy test) | [M-D24](plans/decisions.md) | — | — |

Verification R1: `pnpm db:migrate` ✓ · `pnpm db:migrate:lint` 0 violations · `pnpm validate:rls-policies` ✓ · `pnpm typecheck` ✓ ·
the two suites 15/15 ✓ · `pnpm test:select --base 963f53c --run` (612 files; base = A2's frozen tip): first run 1 failure (the outcome reason policy test — fixed by the fourth migration), rerun green (exit 0): unit + global 288 files (2,855 tests), unit-db 97 (897), e2e 24 (155), integration 76 (965), security 101 (1,584), performance 7 (17). The chaos (10), contract (1) and smoke (9) files the selection names are not part of `--run`'s lanes; they run at Close.

## Revisions to upcoming rows

- none

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: tighten `chk_automations_live_target` so `live_comment` takes only `any_live` /
  `next_live`, once the release before A3 is gone (M-D24).

## Standing deviations

The complete list of where the code differs from the drop — none carried in (Baseline `none`).

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| `live_comment` target scope in the database | only `any_live` / `next_live` | the check also accepts `any` for one release; the app writes only the two | feat-automation-messages | M-D24 |
