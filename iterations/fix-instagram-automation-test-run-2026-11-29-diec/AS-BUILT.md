# fix-instagram-automation-test-run-2026-11-29-diec — as built

Baseline: none · KICKOFF.md approved 2026-11-29

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | `app.automation_comment_logs`: widen `public_reply_skip_reason`, add `hide_skip_reason` (ARC3, schema part) | `AUTOMATION_PUBLIC_REPLY_SKIP_REASONS` widened 4 → 13, new `AUTOMATION_HIDE_SKIP_REASONS` (8) + `AutomationHideSkipReason` (`automation-run.constants.ts`); `hide_skip_reason varchar(20)` + `chk_automation_comment_logs_hide_skip_reason` (values) + `chk_automation_comment_logs_hide_skipped` (`hide_skip_reason IS NULL OR hide_status = 'skipped'`) in `automation-comment-log.schema.ts`; migration `20261129210000_app_automation_comment_logs_skip_reasons.sql`; test `automation-run/__tests__/unit/automation-comment-log.schema.db.unit.test.ts` (3); `automation-run.overview.md` | the hide CHECK is one-way (reason ⇒ skipped), not ⇔; the type is `varchar(20)`, not `text`; the widened reply list also changes what `replyLogChanges` keeps (it reads the list) | the release before AR3 (and today's engine until R9) skips a hide with no reason; `varchar(n)` + CHECK is the codebase convention (be-sql-design-guard); one list, not two | D16 | fd8639c5 | — |
| R2 | `app.instagram_webhook_events`: `ignored_reason` + its CHECKs (WHC1) | `AUTOMATION_RUN_IGNORED_REASONS` (26) + `AutomationRunIgnoredReason` in `automation-run.constants.ts`; `ignored_reason varchar(30)` + `chk_instagram_webhook_events_ignored_reason` (`IS NULL OR IN (sqlLiteralList(AUTOMATION_RUN_IGNORED_REASONS))`) + `chk_instagram_webhook_events_ignored` (`ignored_reason IS NULL OR status = 'processed'`) in `instagram-webhook-event.schema.ts`; migration `20261129210100_app_instagram_webhook_events_ignored_reason.sql` (on the parent; the day parts inherit); test `instagram-webhook-event/__tests__/unit/instagram-webhook-event.schema.db.unit.test.ts` (2); `instagram-webhook-event.overview.md` | the list names every `held` and `ignored` case of the engine, not only the run-start holds; `varchar(30)`, not `text`; RLS policy unchanged | the brief asks for every case so R10 has a name for each; the table's convention (be-sql-design-guard) | D17 | this commit | — |

## Revisions to upcoming rows

- **The reason lists (KICKOFF § 7 AMBER, AR3 / AR4)** — each the set the code can produce today:
  - `AUTOMATION_PUBLIC_REPLY_SKIP_REASONS` (R1, D16): `duplicate`, `random`, `hour_limit`, `deleted_comment`,
    `automation_deleted`, `contact_deleted`, `contact_excluded`, `opted_out`, `replaced`, `cancelled_by_owner`,
    `person_error`, `window_closed`, `plan_limit`. Not listed: `plan_feature_off` (no message ends with it),
    `live_ended` (a Live comment gets no reply), `expired` / `plan_downgrade` / `reply_too_old` (step `expired`).
  - `AUTOMATION_HIDE_SKIP_REASONS` (R1, D16): `duplicate`, `automation_deleted`, `deleted_comment`,
    `contact_deleted`, `contact_excluded`, `opted_out`, `replaced`, `plan_limit`.
  - `AUTOMATION_RUN_IGNORED_REASONS` (R2, D17): `once_per_post`, `once_per_story`, `once_per_day`,
    `once_per_mention`, `once_per_ad`, `once_per_person`, `once_per_tag_event`, `run_in_progress`,
    `already_waiting`, `waiting_for_other_email`, `contact_excluded`, `opted_out`, `contact_deleted`,
    `own_comment`, `thread_reply_off`, `automation_not_live`, `tag_chain_limit`, `window_closed`,
    `no_message_path`, `unknown_button`, `empty_tap_value`, `run_not_found`, `run_not_waiting`,
    `button_not_matching`, `tap_not_awaited`, `tap_already_kept`.
- **R9:** `replyLogChanges` reads the reply list, so since R1 a reply skipped with a listed reason already keeps
  `skipped` + reason (it was `failed`). R9 still writes `hide_skip_reason` (today a skipped hide has none — the
  CHECK allows that), the any-run-state rule and the text. `plan_limit` is an expiry of the message that
  `isExpiryReason` does not count (unlike `plan_downgrade`); R9 decides whether it stays `skipped` or becomes `expired`.
- **R10:** the once rule's name by start type: comment / ad comment / Live / shared post → `once_per_post`;
  story reply / mention / repost → `once_per_story`; keyword DM / starter question / link / default reply →
  `once_per_day`; mention → `once_per_mention`; ad message → `once_per_ad`; first message → `once_per_person`;
  tag added / removed → `once_per_tag_event`. `startRun`'s `held` type is `AutomationCommentLogIgnoredReason`
  today; the comment log keeps `once_per_post`.

## Summary

- Planned, not built (deferred — user OK): —
- Built, not planned: —
- Follow-ups for the next iteration: —

## Standing deviations

The complete list of where the code differs from the drop. Baseline none, so the list starts empty.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
