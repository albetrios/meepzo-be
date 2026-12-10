# Requirements — Notifications — change-flowdm-no-limits-2026-12-08-rmdc

Mode **initial** (Baseline none) · Intake `brief` (hash `2b4577f1a75b`) · 2026-12-08 · **release 1 of 2**
(D12). Decisions: [`../decisions.md`](../decisions.md). Agreed design: [`../routes-final.md`](../routes-final.md).
The background work that sends them: [`../worker-changes.md`](../worker-changes.md).

Kind is against what the platform does today: `NEW`, `CHANGED`, `REMOVED`, or `KEPT`. "Source" is a line of
`intake-files/BRIEF.md` (`BRIEF:<line>`).

| Id | Kind | What must be true | Rests on | ROUTE |
| --- | --- | --- | --- | --- |
| `notifications.direct-message-limit-kind-removed` | REMOVED | The notification kind `direct_message_limit` no longer exists: nobody is told about 80 % or 100 % of the monthly DMs, by email or in-app, and a person can no longer see or set a preference for that kind. The generic notification type `billing.usage_threshold` stays, and so does every stored notification, preference and policy row that names the old kind or type. The weekly summary still says how many DMs were sent this month, but never "N of LIMIT". Turning a feature switch on for Free tells nobody. | D7, D19; BRIEF:14-15, BRIEF:85 | R2 |
| `notifications.trial-ending-kept` | KEPT | The trial-ending reminder (`billing.trial_ending`, 3 days and 1 day before a trial's end, to the organization's billing managers) is still sent for a trial that started before release 1. No new trial starts, so it stops on its own within 7 days of the deploy; release 2 removes it. | D6; BRIEF:27-28, BRIEF:78-79, BRIEF:85 | R6 |
| `notifications.plan-choice-required-kept` | KEPT | The retired-plan notice (`billing.plan_choice_required`, telling billing managers that a live subscription is on a retired plan) is unchanged, together with the flag that says a choice is required. It is not part of the removed "keep these accounts" picker. | D22; BRIEF:47, BRIEF:85 | R3 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `notifications.direct-message-limit-kind-removed` | the kind `direct_message_limit` carries the 80 % and 100 % month notices to automation editors (email and in-app, both on by default) and has its own preference; the weekly summary says "N of LIMIT DMs" | the kind is gone (stored rows stay); the weekly summary says "N DMs" | D7; BRIEF:14 |
