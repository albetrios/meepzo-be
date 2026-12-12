# Requirements — Access — change-flowdm-no-limits-2026-12-08-rmdc

Mode **initial** (Baseline none) · Intake `brief` (hash `2b4577f1a75b`) · 2026-12-08 · **release 1 of 2**
(D12). Decisions: [`../decisions.md`](../decisions.md). Agreed design: [`../routes-final.md`](../routes-final.md).
The routes this touches: [`../route-changes.md`](../route-changes.md).

Kind is against what the platform does today: `NEW`, `CHANGED`, `REMOVED`, or `KEPT`. "Source" is a line of
`intake-files/BRIEF.md` (`BRIEF:<line>`).

| Id | Kind | What must be true | Rests on | ROUTE |
| --- | --- | --- | --- | --- |
| `access.plan-gates-open` | CHANGED | No route and no background work is gated on a DM, account or seat count any more. Every write route and every background job still declares its plan gate: one whose only gate was a removed limit declares itself open, with a one-line reason (retrying failed messages on a contact or an automation, picking accounts to connect, inviting, reactivating and restoring a member); one that also had a read-only or feature gate keeps those (going live, sending a broadcast). The "limit" kind of gate goes with the last limit. Feature switches still gate as today: a switched-off feature is refused with `plan_lacks_feature`, unchanged. Role permissions (`automation:create` / `update` / `delete` and the rest) are unchanged. | D13; BRIEF:12-13, BRIEF:19, BRIEF:29-30, BRIEF:61-63 | R2 (DM month limit), R3 (account cap), R4 (seats; the limit kind goes) |
| `access.audit-log-studio-only` | NEW | End state (release 2): a team organization's audit-log list is allowed only when the `audit_log` switch is on for it — on for Studio, off for Free and Creator — and is otherwise refused with `plan_lacks_feature` naming `audit_log`. A personal workspace keeps its own log. A platform admin can grant it to one organization with an override. Every plan keeps recording, so an upgrade shows the history. An organization in grace keeps access; a read-only one loses it. **Release 1** only registers the switch (off for everyone, `data.audit-log-switch`); the list behaves as today, open to every role holding the audit-log read permission. | D16, D26 (confirm at approval); BRIEF:25-26, BRIEF:84 | R1 (switch); release 2 (Studio value and the gate) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `access.plan-gates-open` | the retries of failed messages are gated on the DM month limit; connecting accounts and the "activate this held account" action on the account cap; inviting, reactivating and restoring members on seats; going live and sending a broadcast also on the DM month limit | none of these is gated on a count; the routes left with no gate declare themselves open with a reason; going live and sending a broadcast keep their read-only and feature gates; no "limit" gate kind remains | D13; BRIEF:12, BRIEF:19, BRIEF:29 |
