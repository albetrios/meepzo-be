# Requirements — Data — change-flowdm-no-limits-2026-12-08-rmdc

Mode **initial** (Baseline none) · Intake `brief` (hash `2b4577f1a75b`) · 2026-12-08 · **release 1 of 2**
(D12). Decisions: [`../decisions.md`](../decisions.md). Agreed design: [`../routes-final.md`](../routes-final.md).
Data diagrams, stage by stage: [`../db-changes.md`](../db-changes.md) (Stage 1 plan data, Stage 2 what the code
stops writing, Stage 3 releasing what the old limits hold, and the release-2 list).

Kind is against what the platform does today: `NEW`, `CHANGED`, `REMOVED`, or `KEPT` (named so nobody removes it).
"Source" is a line of `intake-files/BRIEF.md` (`BRIEF:<line>`).

| Id | Kind | What must be true | Rests on | ROUTE |
| --- | --- | --- | --- | --- |
| `data.plan-switch-values` | CHANGED | Every plan, Free included, has `multiple_public_reply_lines`, `message_versions`, `past_comments` and `extra_delay` on. Only `email_ask`, `phone_ask` and `reply_like_person` stay off for Free (on for Creator and Studio). The retired plans (Starter, Growth, Pro) carry Free's switches. A fresh database and an existing one hold the same values, and the change ships with the release itself, never by hand. Turning a switch on emits nothing. | D18, D19; BRIEF:21-24, BRIEF:61 | R1 |
| `data.plan-limit-keys-tolerated` | CHANGED | A plan's stored features are read the same whether or not they hold `message_month_limit` and `channel_accounts_max`; both are ignored and nothing reads them. Stored plan rows keep both keys, with today's values, until release 2 strips them, because the code still running during the rollout requires them. The same holds for the other stored limit data nobody reads any more: a plan's included seats, a subscription's billed seats and its "accounts to keep" list stay stored, unread, until release 2. | D12, D13; BRIEF:16, BRIEF:19, BRIEF:56 | R1 (reads tolerate); R2, R3, R4 (last readers go) |
| `data.audit-log-switch` | NEW | An `audit_log` switch exists, off by default for every plan and every organization, and a platform admin can grant it to one organization with an override. It is kept apart from the plan rows' own switches, so release 1 writes nothing into a stored plan; release 2 turns it on for Studio. Plan and override reads succeed in both the old and the new code during the rollout. | D16, D26 (confirm at approval); BRIEF:25-26 | R1 |
| `data.override-rows-removed-keys` | CHANGED | No organization has a live override on `message_month_limit` or `channel_accounts_max`: every such row is soft-deleted (kept as history), and no new one can be set. Every override read succeeds after the change. The allowed-keys rule keeps the two keys until release 2 narrows it. | D12, D23; BRIEF:16, BRIEF:19 | R1 |
| `data.month-count-kept` | KEPT | DMs are still counted for every organization on every send, in today's period: the calendar month in the organization's time zone, or the billing period when billing-period counting (`BILLING_PERIOD_COUNTERS_ENABLED`) is on. Counts are kept 13 months, as today. The count is read only to report usage, never to refuse or hold anything. | D9; BRIEF:12, BRIEF:55, BRIEF:74-75 | R2 |
| `data.history-values-kept` | CHANGED | The stored reasons `plan_limit` (the DM month limit) and `plan_downgrade` (the account cap) stay allowed and readable wherever history records them (account and lane stops, message outcomes and skip reasons, outcome counts). Nothing writes either value any more. Release 2 narrows only the account stop reason. | D21, D14 | R2, R3, R7 |
| `data.trial-records-frozen` | CHANGED | No new trial starts, so starting a subscription writes no trial record. Records already written stay as they are. A trial that started before release 1 keeps behaving as today until it ends (at most 7 days), which includes recording an Instagram account connected during that trial. Release 2 drops the records. | D6, D17; BRIEF:27-28, BRIEF:78-79 | R6 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.plan-switch-values` | Free and the retired plans have 7 switches off: `email_ask`, `phone_ask`, `reply_like_person`, `multiple_public_reply_lines`, `message_versions`, `past_comments`, `extra_delay` | Free and the retired plans have only `email_ask`, `phone_ask`, `reply_like_person` off | D18; BRIEF:21-24 |
| `data.plan-limit-keys-tolerated` | every plan read requires `message_month_limit` (1,000 / 10,000 / 50,000) and `channel_accounts_max` (1 / 3 / 10) and enforces them; seats and the "accounts to keep" list are read and written | the two keys are optional and ignored; the seat and keep data are neither read nor written; all stay stored until release 2 | D12, D13 |
| `data.override-rows-removed-keys` | a platform admin can raise or lower one organization's DM or account limit with an override | those overrides are soft-deleted and cannot be set again | D12 |
| `data.history-values-kept` | `plan_limit` and `plan_downgrade` are written when the month limit or the account cap holds an account or a lane | still allowed and readable as history; never written | D21 |
| `data.trial-records-frozen` | each paid trial records its organization and its Instagram accounts (one trial per organization and per account) | no new trial, so no record from a new subscription; existing records unchanged until release 2 drops them | D6, D17 |
