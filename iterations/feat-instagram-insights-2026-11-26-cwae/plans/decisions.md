# Decisions — feat-instagram-insights-2026-11-26-cwae

Staged draft (Steps 1–3). The Step 4 RED questions below are **open** — the user answers them; the recommendation is
Claude's.

| # | Question | Options | Recommendation | Date | By | Level | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| N-D1 | How the plan limits analytics (coverage N7) | (a) a new switch `analytics` on every plan + a limit `analytics_history_days` (Free 7, paid 13 months) · (b) switch off on Free, with Free's 7 days hard-coded · (c) no switch, the limit only | **open to all plans, no history limit** (user's choice over the recommended switch + limit; overrides B:35 "Free sees the last 7 days") — no billing change | 2026-11-27 | user | RED | answered |
| N-D2 | `instagram_manage_insights` at the login (N1) | (a) optional, as `ads_read`: the connect works without it, the capability says `permission_not_granted` + `reconnect` · (b) required for every connection | **(a) optional, as `ads_read`** | 2026-11-27 | user | RED | answered |
| N-D3 | Where our day numbers come from (N3) | (a) a new day-count table raised in each source commit · (b) a nightly job that adds up the day from the source tables · (c) read the source tables live | **(a) a day-count table raised in each source commit** | 2026-11-27 | user | RED | answered |
| N-D4 | History at release | (a) start empty at release · (b) fill once from what is stored (runs and comment logs 90 days, messages a year, contacts all) | **(b) fill once from what is stored** | 2026-11-27 | user | RED | answered |
| N-D5 | Which posts get a daily snapshot | (a) the account + posts / reels from the last 30 days + any with a live automation · (b) every post · (c) only posts with an automation | **(a) the account + the last 30 days' posts and reels + any with a live automation** | 2026-11-27 | user | RED | answered |
| N-D6 | Who may read our analytics (routes 182–184) | (a) `instagram-account:read` (Viewer included) · (b) `automation:read` · (c) a new `analytics:read` | **(a) `instagram-account:read` (Viewer included)** | 2026-11-27 | user | RED | answered |
| N-D7 | Story insights | (a) the final numbers by webhook only · (b) also read while the story is live | **(a)** — the brief (B:12); no extra Meta reads | 2026-11-27 | Claude | AMBER | open |
| N-D8 | Response times before the inbox writes them (N4) | (a) shown once the inbox's rows land, empty before · (b) drop them from this iteration | **(a)** | 2026-11-27 | Claude | AMBER | open |
| N-D9 | Step 5 — route review sub-domain 1, Instagram analytics (AN1–AN6, routes 182–184) | confirm · drop the post dimension · change | **confirmed as drafted** (rev 1), with the day counts' post dimension (AN2) | 2026-11-27 | user | RED | answered |
| N-D10 | Step 5 — route review sub-domain 2, Instagram insight (IN1–IN7, routes 185–188, route 153 changed) | confirm · 403 without permission · change | **confirmed as drafted** (rev 1): empty `200` with `insights_status: permission_not_granted` | 2026-11-27 | user | RED | answered |
| N-D11 | Approval of the plan (KICKOFF, 10-row ROUTE, stories, acceptance) | approve · changes | **approved**; kickoff after the inbox and engage (shared source commits, webhook fields, upkeep) | 2026-11-27 | user | RED | answered |
| N-D12 | Kickoff R2 / R5 — route 187's path id and each post snapshot's key (routes-final § 2.3, § 2.8 say "our media row's public id") | Meta's media id (digits), as E-D13 · a new public id on `app.instagram_media` (migration, backfill, route change) | **Meta's media id** — `app.instagram_media` has no public id; route 175 (E-D13) and the analytics day counts key posts by it; a snapshot outlives a stored post | 2026-11-29 | user | RED | answered |
| N-D13 | Kickoff R9 — how `story_insights` is subscribed (owner test NO1 open: does Meta take the field from an account without `instagram_manage_insights`?) | only for accounts that granted `instagram_manage_insights` · the fixed list for every account | **only with the permission** — an account without it keeps the eight fields; the eight core fields are subscribed first and `story_insights` in a call of its own, best effort; a later grant is added best effort by the subscription check (never a lost subscription); never breaks a set-up whatever NO1 finds (pre-merge review round one) | 2026-11-29 | user | RED | answered |

## Owner items

| # | Item | Needed for |
| --- | --- | --- |
| NO1 | With the Meta developer app: the `v27.0` metric names and periods for account and media insights, the follower-count history window, the demographics' follower threshold, the `story_insights` payload, and whether `instagram_manage_insights` needs Advanced Access (App Review) | N6, N5, N1 — all ⚠️ unverified |
