# Worker changes — feat-instagram-engage-2026-11-26-suzw

Mode initial · Intake mode brief · 2026-11-26.

| Change | Count |
| --- | --- |
| NEW | 3 |
| CHANGED | 2 |
| REMOVED | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the webhook comment processing also stores the comment | a comment event is processed | instagram_comment | the event's own retry; one row per comment id (a repeat changes nothing) | nobody | `background.comment-store` | B:42 — built R5 |
| WC-2 | CHANGED | the account set-up and subscription check subscribe `mentions` too | at set-up and every subscription check | the account's webhook fields | as today (retry ladder) | as today | `integrations.mentions-webhook` | B:36 — built R6 (stamped accounts set up again once) |
| WC-3 | NEW | process a mention event: store it, start a mention automation when one is live — as built (R6): only for an existing contact matched by username ([E-D12](decisions.md)); a caption mention without an open window starts no run, logged `no_message_path` ([E-D11](decisions.md)); the trigger cannot go live until EO1; Close review: the text read breaks the account only on Meta's 190, retries Meta down / busy / the circuit while tries are left (fails open on the last), is skipped when Meta's usage says wait and records usage; the event's time is the split key; ids that are not Meta's digits are `unknown` | a `mentions` webhook item | instagram_mention, runs | the event's own retry; never doubled | nobody | `background.mention-store` | B:9-10 |
| WC-4 | NEW → **none** (IC3) | ~~send a team reply / hide / unhide / delete to Meta, paced~~ — the route review sends them **directly in the request, gated** (K4), not in the background; kept as a record | — | — | — | — | `quality.comment-writes-paced` | B:32 |
| WC-5 | NEW | comment and mention retention — as built: the shared partition upkeep drops their month parts (ten tables) | daily | instagram_comment, instagram_mention | safe to retry | nobody | `quality.comment-retention` | B:38 |
