# Pending and deferred — feat-never-silent

What this iteration leaves for a person or a later change, each with what closes it.

## Owner tests (need the live Meta app)

| # | What | Why it waits | How to run it | What closes it |
| --- | --- | --- | --- | --- |
| OT-2 | An edited DM arrives as a `message_edit` webhook (feat-never-silent MF2) | Whether Meta takes `message_edit` for our Unified Login is unknown until the live app answers | On a test account, check the subscription check's log (`…optional_fields_added` lists `message_edit`, or `meta_graph.webhook.optional_field_not_subscribed` names it); then edit a DM and look for an `edit:<mid>` event | Passes → nothing to change. Refused → the field stays best effort (logged each check); intake's edit handling waits for Meta |
| NO1 | The `story_insights` webhook payload and the account metrics on the live app (feat-instagram-insights owner test, carried) | The names now match Meta's reference (meta-metrics-audit.md), the live payload is still unseen | As in feat-instagram-insights | A payload seen |
| OT-1 | Subscribe the developer app to `standby` and `messaging_handover` for an Instagram account | Meta lists both webhook fields for Instagram Login, not for our Unified Login (capability catalog v6 F4; routes-final RG5) — only the live app tells | In the Meta developer app, add the two fields to the Instagram webhook subscription of a test account; hand a test conversation to Meta's Business Agent; check that a `standby` / `messaging_handover` event reaches route 60 | Passes → a small change: a standby or handover event moves `routing_owned_elsewhere_at` the way a hand-off notice does (no new design). Fails → stays as today: the refusal 100 / 2534037 and the hand-off notice are the two sources |

## Deferred

| # | What | Why | Revisit when |
| --- | --- | --- | --- |
| D-2 | A best-effort webhook field Meta refuses (`message_edit`, `story_insights`) is re-tried on every 10-minute subscription check — up to 144 calls per account a day | The pre-merge hardening review (minor); a per-account "refused, retry tomorrow" marker needs storage (a Redis key or a column) this iteration does not add. The refusal no longer logs an info line, and carries the request id | OT-2 shows Meta refuses `message_edit` for our login type |
| D-1 | The team inbox's direct reply (route 165) does not record the routing fact on a 2534037 refusal | That reply calls Meta outside the send core; RG3 named the send core and the hand-off notice | A team reply refused with 2534037 is reported, or the inbox moves onto the send core |
