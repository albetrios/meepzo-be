# Worker changes — fix-dm-engine-hardening-2026-11-27-yqjt

Mode initial · Intake mode brief · Intake hash `26350e2b4876` · 2026-11-27 · Stage: Step 4 (D16–D24 applied).
WHAT, never HOW: kickoff names the pieces and records them in `AS-BUILT.md`. `Built` filled at Close (R22, 2026-11-28):
the final job name, the row and its local commit.

| Change | Count |
| --- | --- |
| NEW | 9 |
| CHANGED | 14 |
| REMOVED | 0 |
| **Total** | **23** |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | NEW | report each duty's backlog age; page on the tiered thresholds | every minute | every duty's due rows (read only) | skipped; the next minute reports | on-call: warn / page per O9 | | `BRIEF.md:10`, O9, F22 | `repair_duty_seconds_behind{duty}` gauge, `duplicate_delivery_total{net}` counter, the tiered alerts in `observability.md` · R1, `96e16028` · [AS-BUILT R1](../AS-BUILT.md#rows) |
| WC-2 | NEW | run the canary account's send, expiry and sweep end to end | every 10 minutes | the canary organization only | flagged | on-call | | `BRIEF.md:10` | job `canary-pass` on `instagram-sending-repair`, cron `*/10 * * * *` (scheduler id `instagram-canary-pass`); the expiry pass in R13 · R8b `9bdcdd72`, R13 `a77cfffe` · [AS-BUILT R8b](../AS-BUILT.md#rows) |
| WC-3 | NEW | one-time quota cutover: carry the current month's count into each organization's current period | once, at release | `message_month_count` | retried; idempotent (never doubled) | nobody | | O3 | no job: the lazy cutover `MessageMonthCountRepository.carryCalendarMonthInto` on a period's first read or add ([D45](decisions.md)) · R4, `54c49013` (migration in `96e16028`) · [AS-BUILT R4](../AS-BUILT.md#rows) |
| WC-4 | CHANGED | roll the quota period forward and lift the month stop | every minute (the month duty) | `message_month_count`, the account plan stops | retried; safe to run twice | the owner: the existing month notice | | `BRIEF.md:12`, F10, F19 | job `repair-month-wake` hands every `plan_limit` holder to the wake task in period mode · R4, `54c49013` · [AS-BUILT R4](../AS-BUILT.md#rows) |
| WC-5 | NEW | fold tag-count and automation-count deltas into the counts (D17) | every minute | `contact_tag_count_delta`, `contact_tag_count`, `automation_count_delta`, `automation_count` | retried; a fold is all-or-nothing | nobody | | F14 | job `repair-tag-count-fold` (`contact/workers/contact-tag-count-fold.processor.ts`), tag counts only ([D46](decisions.md)) · R5, `54c49013` · [AS-BUILT R5](../AS-BUILT.md#rows) |
| WC-6 | CHANGED | flush the in-memory Meta usage | at once on an 80 / 95 % crossing, else every 10 s | the connection usage, `sending_state` | retried at the next flush | nobody | | F20, F21 | `ChannelConnectionUsageMeter`: Postgres + cache on an 80 / 95 % crossing or after 10 s, never awaited · R6, `f9dc2b68` · [AS-BUILT R6](../AS-BUILT.md#rows) |
| WC-7 | CHANGED | send a claimed message (all four lanes) | per ticket | messages, attempts, counts | the claim is the fence; facts always recorded; a duplicate is counted | team alert above 0.1 % of an hour's sends | | `BRIEF.md:19`, F1, F3, F16, F18 | the send core's fenced send (`instagram-send-core.service.ts`) on `runLeasedClaim` · R8 `38b4755d`; the lost-database retry R21 `0e460960` · [AS-BUILT R8](../AS-BUILT.md#rows) |
| WC-8 | CHANGED | settle stuck sends | every minute (repair) | messages, attempts | decided by facts: not started → waiting · started without an id → unknown · an id → sent | nobody | | F1, F8 | job `repair-stuck-sends` settles by the claim's attempt · R8, `38b4755d` · [AS-BUILT R8](../AS-BUILT.md#rows) |
| WC-9 | NEW | match unmatched echoes and drop them after 15 min | every minute | `instagram_unmatched_echo`, attempts | retried | team alert (duplicate) | | F15 | a fourth piece of `repair-stuck-sends`, no own schedule ([D49](decisions.md)) · R8, `38b4755d` · [AS-BUILT R8](../AS-BUILT.md#rows) |
| WC-10 | CHANGED | drain a worker on deploy: stop new work, finish started calls, put back the rest | on shutdown | the tickets in hand | anything unfinished goes back to waiting | nobody | | F8 | `drainWorkerHandles` (`worker-close.util.ts`) + `worker-drain.util.ts` · R9, `db233cae` · [AS-BUILT R9](../AS-BUILT.md#rows) |
| WC-11 | NEW | resume a broadcast audience build from its cursor | every minute (repair) | `broadcast` | retried; the build is safe to repeat | nobody | | F5 | job `repair-broadcast-audience-resume` (every minute) · R12, `12965309` · [AS-BUILT R12](../AS-BUILT.md#rows) |
| WC-12 | NEW | resume a contact bulk action from its cursor | every minute (repair) | `contact_bulk_action` (D16) | retried; each piece is safe to repeat | the owner when it finishes (as today) | | F5, R1 | job `repair-bulk-action-resume` (every minute) · R11, `12965309` · [AS-BUILT R11](../AS-BUILT.md#rows) |
| WC-13 | CHANGED | expire runs that waited 7 days | every minute, looping within its budget | runs, open-run keys | retried; one end path for every run | nobody | | F4, F31 | job `repair-run-wait-expiry` (every minute, `runDueDateQueue`) · R13 `a77cfffe`; the index-bound deadline R21 `0e460960` · [AS-BUILT R13](../AS-BUILT.md#rows) |
| WC-14 | CHANGED | check accounts for missed comments | every minute, by each account's due time | `instagram_account`, posts | skipped for that account; due again | nobody | | F13 | job `repair-missed-comment-sweep` (every minute, by `next_comment_check_at`) · R14, `a77cfffe` · [AS-BUILT R14](../AS-BUILT.md#rows) |
| WC-15 | NEW | wake held lanes whose account is free again; one owned test per account, never extending a stop (D18, D19) | every minute (repair) | send lanes | retried | nobody | | F29 (absorbs frozen #8) | the held-lane wake piece of `repair-lost-turns` ([D58](decisions.md)) · R17, `e65edd31` · [AS-BUILT R17](../AS-BUILT.md#rows) |
| WC-16 | CHANGED | keep partitions ahead and drop expired parts | hourly | the split tables | one part per commit; retried | on-call when the default part holds rows | | F26, F32 | jobs `make-app-partitions` / `drop-expired-app-partitions` (`app-partition-upkeep`), one part per call (`part_change_limit`) · R16, `3ac9ed53` · [AS-BUILT R16](../AS-BUILT.md#rows) |
| WC-17 | CHANGED | remove masked webhook payloads after 72 h | hourly (clean-up) | `instagram_webhook_event` | retried | nobody | | O2, F37 | the hourly `clean-up-app-tables` entry clears payloads past `payload_expires_at`; replay `pnpm ops:instagram-webhook:replay` · R15, `ecc15914` · [AS-BUILT R15](../AS-BUILT.md#rows) |
| WC-18 | CHANGED | remove old broadcast recipients by part | hourly (clean-up) | `broadcast_recipient` | retried | nobody | | F36 | a recipient part drops 98 days after its week (`drop-expired-app-partitions`, flag on); the batch delete skipped · R16, `3ac9ed53` · [AS-BUILT R16](../AS-BUILT.md#rows) |
| WC-19 | CHANGED | stop sending when Meta's app limit is hit | on a Meta code 4 | `sending_state`, that organization's lanes | the stop is scoped to the organization | the owner (as today) | | F6 | Meta code 4 → the organization's lanes stopped `too_fast` (`app.sending_states.app_limit_organization_id`) · R17, `e65edd31` · [AS-BUILT R17](../AS-BUILT.md#rows) |
| WC-20 | CHANGED | admit fast tickets: park refused ones, wake them on the lane turn | per lane turn | send lanes, messages | jittered backoff, capped by the 24 h window | nobody | | F2, F9, F17 | a `fast_busy` refusal parks; each settled fast send wakes the organization's 2 oldest · R17, `e65edd31` · [AS-BUILT R17](../AS-BUILT.md#rows) |
| WC-21 | NEW | work off Meta callback token checks at a paced rate | every minute | `channel_connection_check`, `channel_connection` | retried; revoke only on a confirmed invalid token | the owner when a connection is revoked; the team when a person's removal changed nothing | | F7 | job `work-channel-connection-checks` (every minute, the token-check queue) · R20, `ecc15914` · [AS-BUILT R20](../AS-BUILT.md#rows) |
| WC-22 | CHANGED | take in webhook events per conversation, not per account (built last) | per event | events, runs | a stuck event blocks only its conversation | nobody | | F12, F23; store connections capped at a quarter of the API pool, at most 2 per organization (D20) | the intake jobs' `claimOrder` per kind group; the store's slots · R19 `945e927d`; the day-window claim R21 `0e460960` · [AS-BUILT R19](../AS-BUILT.md#rows) |
| WC-23 | CHANGED | remove expired rows of the new tables: echoes after 15 min, bulk actions 90 days after they finish, connection checks after 90 days (D23) | hourly (the time-budgeted clean-up) | `instagram_unmatched_echo`, `contact_bulk_action`, `channel_connection_check` | retried; capped per round | nobody | | D23 | `clean-up-app-tables` (hourly): held echoes 15 min, finished bulk actions 90 days, checks 90 days (pending never) · R16, `3ac9ed53` · [AS-BUILT R16](../AS-BUILT.md#rows) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-4 | quota period | the window | the calendar month in the organization's time zone | the billing period, rolled forward without waiting for Stripe | O3, F19 |
| WC-7 | send | the guard | `status='sending'` only; the Meta id written in the final save | the claim is the fence; facts recorded on the attempt, unfenced | F1, F3 |
| WC-8 | settle stuck sends | the decision | lease expired → `unknown` | decided by `call_started_at` and Meta's id | F1, F8 |
| WC-10 | worker shutdown | in-flight sends | cut after 15 s → `unknown` | drained; unstarted ones put back | F8 |
| WC-13 | 7-day expiry | throughput | 500 runs an hour, one batch | loops within its budget, by Meta's event time | F4 |
| WC-14 | missed-comment sweep | coverage | the first 5,000 accounts by id | every account, by its due time | F13 |
| WC-16 | partition upkeep | lead time and locks | 14 days ahead; every part detached in one transaction | 60 days ahead; one part per commit | F26, F32 |
| WC-17 | webhook payload | retention | nulled when processed | masked, kept 72 h | O2 |
| WC-19 | app-limit stop | scope | every tenant on two accounts' errors | only the organization that caused it | F6 |
| WC-20 | fast admission | refusal | re-queued every 500 ms | parked, woken by the lane turn, jittered | F2 |
| WC-22 | intake order | the unit | per account | per conversation | F12 |
