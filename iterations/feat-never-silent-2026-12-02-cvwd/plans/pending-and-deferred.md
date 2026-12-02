# Pending and deferred — feat-never-silent

What this iteration leaves for a person or a later change, each with what closes it.

## Owner tests (need the live Meta app)

| # | What | Why it waits | How to run it | What closes it |
| --- | --- | --- | --- | --- |
| OT-1 | Subscribe the developer app to `standby` and `messaging_handover` for an Instagram account | Meta lists both webhook fields for Instagram Login, not for our Unified Login (capability catalog v6 F4; routes-final RG5) — only the live app tells | In the Meta developer app, add the two fields to the Instagram webhook subscription of a test account; hand a test conversation to Meta's Business Agent; check that a `standby` / `messaging_handover` event reaches route 60 | Passes → a small change: a standby or handover event moves `routing_owned_elsewhere_at` the way a hand-off notice does (no new design). Fails → stays as today: the refusal 100 / 2534037 and the hand-off notice are the two sources |

## Deferred

| # | What | Why | Revisit when |
| --- | --- | --- | --- |
| D-1 | The team inbox's direct reply (route 165) does not record the routing fact on a 2534037 refusal | That reply calls Meta outside the send core; RG3 named the send core and the hand-off notice | A team reply refused with 2534037 is reported, or the inbox moves onto the send core |
