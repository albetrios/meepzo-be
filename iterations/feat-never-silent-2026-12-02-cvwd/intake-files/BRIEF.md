# Brief — never silent: every miss explained, every silent stop caught

## What changes

No screen work in this repository (meepzo-fe builds the screens later from the frontend route map). The backend gains:

1. **"Why didn't it fire?" — the comment trace.** For one comment (and for one contact), one ordered answer of plain-language steps from what we recorded: the comment received (or found later by the missed-comment look) → which live automation could match → the keyword match or not → the per-post / per-day / per-story limits (first comment per post) → the one private reply per comment already used → Meta pacing (750 private replies an hour) → the messaging window → sent, skipped, failed (Meta's reason) or expired → she replied. Each step says passed, stopped here, or not reached, with the reason code and a short fix.
2. **"Test this automation".** Given a live automation and a recent comment (or a typed comment text), run the matching and limit checks without sending anything and answer the same step list: would it fire, and if not, where it stops.
3. **The Conversation Routing guard.** When Meta's Business Agent (or another app) owns a conversation, our sends fail with error 100 / subcode 2534037 and our app may get messages only on standby. The backend must: name subcode 2534037 as its own failure reason in the delivery funnel and the trace; record Meta's hand-off fields (`admin_text`, `handoff_reason`) when they arrive; open a health problem "another app owns these conversations" for the account; and, where the platform lets our login type subscribe to `standby` / `messaging_handover`, use them. Step one is to verify on Meta's docs and the developer app which of these a Unified Login app receives.
4. **Catalog v6 fixes F1–F3.** F1: the daily account-insight read asks for metric names Meta retired (`profile_views`, `website_clicks`) — use the current names. F2: subscribe the `message_edit` webhook field so edited DMs reach the inbox. F3: store the current story metric names (`navigation` and the others) instead of the retired ones.
5. **Diagnostics for "Get help".** One read that bundles, for a support request: the account health, the open health problems, the recent delivery funnel by reason, and (when given) one comment's trace — ids, counts and reason codes only, never message text or personal data.
6. **The carried-over comment fix** in the route 155 service (its TSDoc still says "bounds").

## Why

Users' loudest complaint across DM tools is automations that silently do nothing with no reason given ("0 runs 0 sends", "only some users", "configured correctly, never fires"), and not knowing whether Meta or their setup is at fault (competitor research v3 §7). Meta now lets its Business Agent own Instagram conversations, which silences other apps without an error the user sees (§8b). Three Meta-side changes (F1–F3) already make parts of our product fail silently (catalog v6 §11).

## Affected screens, entities and routes

- Screens: none in this repository.
- Entities: automations, automation runs and their events, comment logs, Instagram comments, outgoing messages and their send attempts, automation outcome day counts, health problems, Instagram accounts, webhook events, insight snapshots, story insights.
- Routes: new — the comment trace, the contact trace, the automation test, the support diagnostics read. Changed — route 7 (account health: the routing state), routes 1–2 (outcome lookups: the new reason), the health problems list (the new kind).

## Rules

- **Read-only explanations.** The trace, the test and the diagnostics never send, never change a run, never call Meta for a send; the test may read Meta only where a step needs a live fact and pacing allows.
- **From our records only.** A comment Meta never delivered leaves no trace — the trace says "not received" and points to the webhook-silence state; it never guesses.
- **One reason vocabulary.** Every "stopped here" reason is one of the funnel's existing outcome reasons, plus the new routing reason — no second list.
- **Team-only, organization-scoped, permission-gated** like the existing outcome lookups; another organization's comment or contact is 404.
- **No personal data in diagnostics** (ids, counts, codes only); message text never leaves the inbox routes.
- **Routing guard:** a send refused with subcode 2534037 is a permanent failure for that conversation until Meta passes control back; it is counted once per message and never retried blindly.
- **F1–F3** keep the same tables and routes; only the names Meta accepts change; old stored rows stay as they are.

## Acceptance criteria

- [ ] For a comment that did not get a DM, the trace names the step where it stopped and the reason, for at least: no matching automation, keyword mismatch, already replied to this comment, per-post limit, paused automation, window closed, Meta refused (with Meta's code), paced/queued, and not received.
- [ ] For a comment that did get a DM, the trace shows every step passed and whether she replied.
- [ ] The contact trace lists her recent comments' and messages' traces, newest first, capped.
- [ ] "Test this automation" answers the same steps for a typed text or a recent comment without sending anything or writing any row.
- [ ] A send refused with subcode 2534037 is recorded under its own reason, appears in the funnel and the trace, and opens one "another app owns these conversations" problem on the account; a later successful send resolves it.
- [ ] Meta's hand-off fields are recorded when present; standby / handover webhooks are used if the platform delivers them to our login type, and the decision is recorded either way.
- [ ] The daily account-insight read uses only current metric names and no longer fails on a retired name (F1).
- [ ] `message_edit` is part of the webhook subscription and an edited DM updates the stored text (F2).
- [ ] Story insights store the current metric names (F3).
- [ ] The diagnostics read returns account health, open problems, the funnel and an optional trace with no message text or personal data.
- [ ] Only the tests the change can reach are run; the Close gates pass.

## Out of scope

- meepzo-fe screens (they come from the frontend route map).
- Becoming the default app in Meta's Conversation Routing on the customer's behalf (a setting only the business can change); we only detect and explain.
- "Is it Meta or me?" across customers, the ban-safety shield, AI Assist, pricing (later iterations).
- Backfilling traces for comments received before this iteration beyond what the stored rows already allow.
