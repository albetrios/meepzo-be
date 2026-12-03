# Pending and deferred — fix-loose-ends

Everything the 2026-12-03 backlog found that this iteration does not build ([L-D1](decisions.md)), each with what closes it.
Sources: the deferred-items sweep of the 24 iterations, the capability check against catalog v6 (Meta docs read 2026-12-02),
competitor research v3 (2026-12-02) and roadmap v2 (2026-12-01). "Unverified" means not confirmed in code or on the live app.

## 1. Owner tests (need the live Meta app — only the owner can run them)

| # | From | What to do | What it unlocks / closes |
| --- | --- | --- | --- |
| P36 (triggers) | feat-instagram-dm-sending | Trigger a story repost, an ad comment, a Live comment and an ad message once each on a real account | 4 built ways to start leave `APP_UNTESTED_META_TRIGGER_TYPES` (go-live refuses them today) |
| EO1 | feat-instagram-engage | @mention the account in a comment and in a caption | the `mention` trigger; engage AC-3.1, AC-3.4, BRIEF-3; ux-polish rows |
| P36 (messages) | feat-instagram-dm-sending | Send quick replies and a card from an automation | 2 message kinds leave `APP_UNTESTED_META_MESSAGE_KINDS` |
| I1 | feat-instagram-inbox | Typing, mark seen, reactions and `reply_to` from the inbox | `mark_seen` leaves `APP_UNTESTED_META_FEATURES`; inbox AC-1.6 |
| NO1 | feat-instagram-insights | Read account, post and story insights; wait for a `story_insights` webhook | the 13 metric names confirmed; 6 partial rows |
| OT-1 | feat-never-silent | Turn Meta's Business Agent on for a test account; look for `standby` / `messaging_handover` | whether Unified Login gets those webhooks |
| OT-2 | feat-never-silent | Edit a DM sent to the account | whether `message_edit` arrives (never-silent AC-8) |
| CMQ1 | change-instagram-ux-polish | Reply to a comment, then read its replies | whether our own reply shows |
| I2 | feat-instagram-inbox | Look at the file links Meta sends in DMs | the CDN hosts and how long a link lives |
| O1, O6 | fix-meta-unified-login, feat-meta-connect-flow | `/me/permissions` vs `/debug_token`; where the linked Facebook Page id comes from | meta-connect AC-3.4; also settles the possible bug D77 #3 (section 2) |
| H-D18, silence test | feat-automation-health | The 7-day ad-window field on a recorded webhook; webhook silence on a real account | the ad-window and silence detectors on live data |
| AC-13 | fix-comment-log-run-cancel | Re-run Test 7a / 7c on the real account | the comment-log cancel acceptance |

## 2. Bugs not in this iteration

| # | From | Bug | Why deferred | Revisit when |
| --- | --- | --- | --- | --- |
| D77 #3 | fix-dm-engine-hardening | Meta's deauthorize / data-deletion callbacks match the system-user `provider_user_id`, not the app-scoped user (possible) | waits on owner test O1 | O1 is run |
| Q-D9 | fix-broadcast-quick-reply-taps | A broadcast quick-reply payload inside a referral counts as a reply | Meta has never been seen sending one | a referral with a payload is logged |
| `account_private` warning | fix-loose-ends R4 | The editor's go-live warning for a private account reads `is_private`, which Meta does not serve for our login — it never fires | a lite fix changes no behaviour; a professional account is public anyway | Meta serves `is_private`, or the warning is removed in a later cleanup |
| `media_url` null | capability check | Whether a copyrighted or download-disabled video without `media_url` (Meta changelog 2026-07-30) is handled | not checked (unverified) | the next media change |

## 3. Meta capabilities we don't build yet (Unified Login)

| Capability | Ours today | Value | Size | Note |
| --- | --- | --- | --- | --- |
| **Import old DMs + recover DMs whose webhook never came** (Conversations API, 20 newest per thread, 2 calls/s) | `/conversations` used only for probes | high | M–L | the next feature iteration (recommended) |
| **Human agent tag** (reply up to 7 days) | not built | high | S code + Meta App Review | App Review is the owner's to file |
| Story link-sticker URL as a trigger | not built | med | S–M | changelog 2025-12-12; login coverage unverified |
| Persistent menu | not built | med | S–M | Unified Login unverified |
| Welcome-message flow for click-to-Direct ads | not built | med | M | Unified undocumented; the `ad_message` trigger exists |
| More insight metrics (`profile_links_taps`, `follows_and_unfollows`, `reposts`, `reels_skip_rate`, `crossposted_views`) | not asked for | med | S | after NO1 |
| The 72,000-message account cap | not modelled | med | S | Meta gives no time unit |
| Turn comments on / off on a post | read only | low–med | S | |
| Hashtag search (30 per 7 days), business discovery | not built | low–med | M | possible on Unified Login (the competitor file's "impossible" list was for Instagram Login) |
| Publishing + scheduling (feed, carousel, reels, stories; AI label, collaborators, alt text) | not built | med | L | a separate product |
| oEmbed, webhook mTLS, ads webhooks | not built | low | S–M | |

Not possible for us: like a post or comment, paid-partnership label, caption add-ons, delete media (Facebook Login only —
unverified whether Unified Login counts); one-time notifications, marketing messages; product template and spam / block
(Messenger only); `standby` / `messaging_handover` / `messaging_optins` / `message_echoes` fields (Instagram Login only, OT-1
checks the first two).

## 4. Competitor-driven features (still open)

Done in feat-never-silent: the comment trace and test button, the routing guard, the diagnostics.

| # (research) | Feature | Pain it answers | Size | Trust (1–5) |
| --- | --- | --- | --- | --- |
| roadmap 3 | **Outbound webhooks / Zapier** for Instagram events (contact created, email or phone captured, automation finished, tap) — ours cover only organization, membership and subscription events | table stakes, cheap | M | 4 |
| 3 | "Is it Meta or me?" status across accounts | Meta outages | M | 3 |
| 4 | Ban-safety shield (pacing meter, viral queue ETA, slow-down) | ban fear | M | 3 |
| 5 | Predictable pricing + one-click cancel | ManyChat's churn trigger | S (product) | 3 |
| 6 | Ad-conversation follow-ups inside the 7-day window | unique | S–M | 4 |
| 7 | Guarded AI Assist (draft → approve, auto-pause on a human reply) — waits on the owner's pricing decision | the biggest table-stakes gap | L | 3 |
| 8 | Agency health board across client accounts | multi-account | M | 3 |
| 10 | Optional follow check with soft fallback | requested; Meta policy unwritten | S–M | 2 |
| 11 | Rule clarity in the builder (first comment per post, one private reply per comment) | "it's broken" tickets | S (mostly meepzo-fe) | 4 |
| 12 | Threaded `reply_to` + multi-image DMs | quality | S–M | 3 |
| C2 | DM-Pay & Deliver (payment link → file delivered in the thread) | creators; revenue per automation | M | 4 |
| C4 | UGC Rights Desk (story mention → rights request → stored consent) | unique among DM tools | M | 4 |
| C1 | Live Claim & Cart | D2C / boutiques | M–L | 4 |
| C12 | Scam-comment shield (auto-hide impersonator comments) | cheap; hide exists | S–M | 2 |

## 5. Tech debt and test gaps

| # | From | What | Size |
| --- | --- | --- | --- |
| AC-4 seed | fix-selection-and-debt | Seed an Instagram account for the demo team so `instagram-reads.js` runs its four reads | S |
| D62 | fix-dm-engine-hardening | Give the subscription check its own queue and database slots | M |
| D61 | fix-dm-engine-hardening | Attach the driver cause to `ServiceUnavailableError` in `database-context.ts` | S |
| D72 | fix-dm-engine-hardening | Guard so the canary organization cannot name a real customer | S |
| D63 | fix-dm-engine-hardening | 5 older `IN (… SKIP LOCKED)` locks (unverified one by one) | S–M |
| AC-16 / D76 | fix-dm-engine-hardening | A test that L2 reaches Instagram only through the channel ports | S |
| §1.1 | fix-dm-engine-hardening | 10 unmeasured risks (ghost gate-1 place, flag-flip states, failover drain, …) | M–L |
| T6 | fix-instagram-pipeline-tuning | Split the worker service (after a week of metrics) | L |
| File-copy give-back | fix-instagram-pipeline-tuning | The inbound file copy's give-back is not counted in `worker_database_slot_given_back_total` | S |
| Rate-limit regex | feat-instagram-engage, feat-instagram-insights | The coverage gate skips `zodApplication.get<…>(` — about 45 routes unscanned | M |
| mention_sources | feat-instagram-engage | The CHECK accepts a repeated source (the DTO refuses it) | S |
| Routes 180 / 186 | feat-instagram-engage, feat-instagram-insights | The run look-up never EXPLAINed on large data; the ranking capped at 1,000 posts | S–M |
| Analytics tests | feat-instagram-insights | No run-twice test for day counts; no e2e webhook → route 182 | M |
| Inbox minors | feat-instagram-inbox | No `updated_at` on messages; no purge of deleted notes; `reply_to` reads without partition pruning; the Meta-id look-up before the conversation lock | S–M |
| P414-style doc drift | this sweep | Other repository TSDoc that promises a clean-up — check while building R1 | S |
| spvw tuning | fix-gate-test-reuse | Narrow the migration rule for keys to core tables; the fast lane reruns after a docs-only commit | S |
| Tooling | fix-selection-and-debt S-D4, fix-broadcast-quick-reply-taps | The silent hooks `be-push-ci-watch` and `be-injection-scan`; the turn-end hook's empty failure report | S |
| Small follow-ups | fix-broadcast-quick-reply-replay, fix-comment-log-test-report | A live replay against the dev stack; a back-fill mode for `iteration:test-report` | S |

## 6. Owner decisions still open

| # | From | Question |
| --- | --- | --- |
| P412 / AC-17.17 | feat-instagram-dm-sending | Does a picture with text count as 1 DM or 2? |
| Ad window | fix-automation-leftovers | Should the 7-day ad window read the business's Conversation Routing setting (1–30 days)? |
| AC-12.10 | feat-instagram-dm-sending | A team-paused organization: tie it to its lanes and the `paused` notice? |
| AC-27.6, AC-27.10 | feat-instagram-dm-sending | The "Your DMs are safe" banner; restore step 4 |
| P315, P252, P451 | feat-instagram-dm-sending | Intake's third Meta read; "account no longer shared" from a send answer; the 500-waiting cap |
| AI pricing | competitor research | AI replies as an included allowance or metered — needed before AI Assist |
| Merge to `main` | 2026-12-03 | `main` (4 commits) shares no history with this branch; chosen: keep working on the branch (option C). Revisit before the first release |

## 7. Not built at all (out of scope so far)

Live updates (real-time inbox), contact export, restore of a deleted automation or contact, malware scan of message files (no
scanner available), and every meepzo-fe screen for the iterations on this branch (a different repository).
