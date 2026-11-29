# fix-instagram-automation-test-run-2026-11-29-diec — as built

Baseline: none · KICKOFF.md approved 2026-11-29

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | `app.automation_comment_logs`: widen `public_reply_skip_reason`, add `hide_skip_reason` (ARC3, schema part) | `AUTOMATION_PUBLIC_REPLY_SKIP_REASONS` widened 4 → 13, new `AUTOMATION_HIDE_SKIP_REASONS` (8) + `AutomationHideSkipReason` (`automation-run.constants.ts`); `hide_skip_reason varchar(20)` + `chk_automation_comment_logs_hide_skip_reason` (values) + `chk_automation_comment_logs_hide_skipped` (`hide_skip_reason IS NULL OR hide_status = 'skipped'`) in `automation-comment-log.schema.ts`; migration `20261129210000_app_automation_comment_logs_skip_reasons.sql`; test `automation-run/__tests__/unit/automation-comment-log.schema.db.unit.test.ts` (3); `automation-run.overview.md` | the hide CHECK is one-way (reason ⇒ skipped), not ⇔; the type is `varchar(20)`, not `text`; the widened reply list also changes what `replyLogChanges` keeps (it reads the list) | the release before AR3 (and today's engine until R9) skips a hide with no reason; `varchar(n)` + CHECK is the codebase convention (be-sql-design-guard); one list, not two | D16 | this commit | — |

## Revisions to upcoming rows

None yet.

## Summary

- Planned, not built (deferred — user OK): —
- Built, not planned: —
- Follow-ups for the next iteration: —

## Standing deviations

The complete list of where the code differs from the drop. Baseline none, so the list starts empty.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
