# Decisions — feat-instagram-engage-2026-11-26-suzw

Add-only; a changed mind is a new row that supersedes an old one.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| E-D1 | Step 0 — plan this iteration (engage, then insights) | engage · insights | **engage first**, Baseline none (brief from scratch) | 2026-11-26 | user | RED |
| E-D2 | Step 4 — which comments the inbox stores (E1) | every comment · watched posts only | **every comment** on the account's posts and reels, from the webhook, answered or not | 2026-11-26 | user | RED |
| E-D3 | Step 4 — retention of comments and mentions (E5) | 90 days · 12 months | **90 days**, as the comment log (`AUTOMATION_RUN_KEEP_DAYS`), dropped by the shared upkeep | 2026-11-26 | user | RED |
| E-D4 | Step 4 — what starts a `mention` automation (E4) | both · comment mentions only · list only | **both** comment and caption mentions — a 16th trigger type; the DM follows Meta's rules (owner test EO1) | 2026-11-26 | user | RED |
| E-D5 | Step 4 — access and table names | as the brief · Owner and Admin only | **as the brief**: `instagram-comment:manage` for Owner, Admin, Editor (Viewer reads); tables `app.instagram_comments`, `app.instagram_mentions` | 2026-11-26 | user | RED |
| E-D6 | Step 5 — route review sub-domain 1, Instagram comment (IC1–IC6, routes 175–179) | confirm · change | **confirmed as drafted** (rev 1) | 2026-11-27 | user | RED |
| E-D7 | Step 5 — route review sub-domain 2, Instagram mention (IM1–IM7, routes 180–181, routes 28 / 30 changed) | confirm · caption list only · no `sources` | **confirmed as drafted** (rev 1): `app.instagram_mentions` (`igmn_`), `mentions` subscribed, trigger `mention` with optional `sources`, a caption mention without an open window ends `no_message_path` | 2026-11-27 | user | RED |
| E-D8 | Approval of the plan (KICKOFF, 8-row ROUTE, stories, acceptance) | approve · approve and kick off now · changes | **approved**; kickoff waits until the inbox closes (shared webhook intake and partition upkeep) | 2026-11-27 | user | RED |
| E-D9 | Kickoff R4 — where the mention trigger's sources live (the automation API has no `trigger` object) | flat `mention_sources` · a `trigger` object | **a flat `mention_sources` field** (caption · comment, default both), as every trigger option | 2026-11-28 | user | RED |
| E-D10 | Kickoff R4 — route 181's answer for a broken connection | `404 instagram_reconnect_required` (as the media pickers) · `409 instagram_not_connected` | **`404 instagram_reconnect_required`** — one rule for every live Meta read | 2026-11-28 | user | RED |
| E-D11 | Kickoff R6 — a caption mention without an open window; going live before EO1 | no run + gate · no run, no gate · run row + gate | **no run, logged `no_message_path`; the `mention` trigger cannot go live until owner test EO1 passes** (as the other untested ways to start) | 2026-11-28 | user | RED |
| E-D12 | Kickoff R6 — who a mention can start a run for (Meta's payload has a username, no user id) | existing contacts only · a contact by username | **existing contacts only**, matched by username; every mention is still stored and listed | 2026-11-28 | user | RED |
| E-D13 | Kickoff R3 — route 175's paging and post filter | `after` + Meta's media id · `cursor` + a new media public id | **`after`** (every list route) **and Meta's media id** (stored media has no public id); DELETE answers `204` (the method-status policy) | 2026-11-28 | user | RED |
| E-D14 | Close — routes-final § 2.9 says routes 28 / 30 answer `403 plan_feature_required` for `mention` when the plan's `story` family is off ("as `story_mention`"), but no trigger type has a plan gate (`story_mention` neither) | accept as built · build a trigger plan gate | **accept as built**: no trigger-type plan gate; `mention` is gated only by owner test EO1 (go-live `feature_not_offered`); routes-final § 2.9 amended | 2026-11-28 | user | RED |
| E-D15 | Close — an Instagram account's revoke and its comments and mentions (the inbox erases its private messages at once) | keep as built · erase at revoke | **keep as built**: they stay, hidden (the account's routes answer `404`), until the organization purge or their 90-day month parts — as the comment logs; comments and mentions are public on Instagram | 2026-11-28 | user | RED |

## Owner items (need the Meta dev app — not code)

| # | Test | Settles |
| --- | --- | --- |
| EO1 | Which payload the `mentions` field sends under Unified Login (caption vs comment mention), and the read that returns its text (`mentioned_media` / `mentioned_comment`) | E7, data.instagram-mention |
