# Coverage — change-instagram-ux-polish-2026-11-30-omdr

Mode initial (Baseline `none`), Intake mode `brief`, Intake hash `eb8578b8e9f9`, 2026-11-30. The snapshot is
`intake-files/BRIEF.md` alone; it was read in full. Reconciled against the current code (`feat/instagram-automation`
at `8465c3ed`) — there is no `PRD.md` / `schema-routes.md` in a brief from scratch.

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| BRIEF.md:5 | U1 — the month-limit refusal tells the real reset date | `operations.month-limit-reset-date` | month-limit-copy | BRIEF.md:62 (BRIEF-1; AC-1.1–AC-1.3) | covered |
| BRIEF.md:8 | U2 — a refused insights permission is recorded and asks for a reconnect | `data.insights-refusal`, `access.insights-reconnect` | insights-refusal | BRIEF.md:64 (BRIEF-2; AC-2.1–AC-2.4) | covered |
| BRIEF.md:12 | U3 — a missed insights day is read on a later sweep | `background.insights-catch-up` | insights-catch-up | BRIEF.md:66 (BRIEF-3; AC-3.1–AC-3.3) | covered |
| BRIEF.md:15 | U4 — a mention from a new person creates the contact and starts the automation | `data.mention-contact`, `operations.mention-run-new-person` | mention-new-person | BRIEF.md:68 (BRIEF-4; AC-4.1–AC-4.3) | covered |
| BRIEF.md:18 | U5 — a mention stored without text gets it from a later read | `background.mention-text-reread` | mention-text-reread | BRIEF.md:70 (BRIEF-5; AC-5.1–AC-5.3) | covered |
| BRIEF.md:21 | U6 — a public reply with no answer from Meta is shown unconfirmed, then settled | `data.comment-reply-unconfirmed`, `operations.comment-reply-unconfirmed`, `background.comment-reply-settle` | comment-reply-unconfirmed | BRIEF.md:71 (BRIEF-6; AC-6.1–AC-6.4) | covered |
| BRIEF.md:24 | U9 — live Meta reads record usage and respect the pace | `integrations.live-read-pace` | live-read-pace | BRIEF.md:73 (BRIEF-7; AC-7.1–AC-7.3) | covered |
| BRIEF.md:36 | Screens — none new; meepzo-fe picks up the API changes from this iteration's route map | — (the route map is written at Close, ROUTE R6) | — | — | out-of-scope ([U-D4](decisions.md)) |
| BRIEF.md:38 | Entities — the account's permissions, insight snapshots, contacts, mentions, comments, the Meta usage records | `data.insights-refusal`, `background.insights-catch-up`, `data.mention-contact`, `background.mention-text-reread`, `data.comment-reply-unconfirmed`, `integrations.live-read-pace` ([db-changes.md](db-changes.md)) | all | BRIEF.md:64–73 | covered |
| BRIEF.md:41 | Routes — 153, 175–176, 180, 181 and the pickers, the month-limit refusal on the sending routes | RC-1–RC-8 ([route-changes.md](route-changes.md)); route 180's contract unchanged | all | BRIEF.md:62–73 | covered |
| BRIEF.md:46 | Rule — no new route; changed answers additive, same major | `quality.additive-api` | month-limit-copy, insights-refusal, comment-reply-unconfirmed, live-read-pace | AC-Q.1 | covered |
| BRIEF.md:48 | Rule — every user-facing message through i18n keys, English first | `quality.i18n-messages` | month-limit-copy, comment-reply-unconfirmed | AC-Q.2, AC-1.3 | covered |
| BRIEF.md:49 | Rule — the refusal cleared by a reconnect granting it; only 190 breaks the account | `data.insights-refusal`, `access.insights-reconnect` | insights-refusal | AC-2.3, AC-2.4 | covered |
| BRIEF.md:51 | Rule — catch-up and re-read pull-based, lowest priority, bounded, recorded against Meta usage, never block DMs | `quality.bounded-repairs` | insights-catch-up, mention-text-reread, comment-reply-unconfirmed | AC-3.3, AC-5.2 | covered |
| BRIEF.md:53 | Rule — one contact per new person, `came_in_via` `mention` | `quality.one-contact-per-mention`, `data.mention-contact` | mention-new-person | AC-4.1, AC-4.3 — `came_in_via` written by her first run ([U-D19](decisions.md)) | covered |
| BRIEF.md:55 | Rule — an unconfirmed reply never re-sent; route 176's idempotency as built | `quality.reply-never-resent` | comment-reply-unconfirmed | AC-6.1, AC-6.3 | covered |
| BRIEF.md:56 | Rule — paced live reads fail soft, never a server error | `quality.pace-fails-soft` | live-read-pace | AC-7.2, AC-7.3 | covered |
| BRIEF.md:58 | Rule — forward migrations on split tables; FORCE RLS and the organization policies as built | `quality.forward-migrations`, `quality.rls-unchanged` | mention-text-reread, comment-reply-unconfirmed, insights-refusal, mention-new-person | AC-Q.3, AC-5.3 | covered |
| BRIEF.md:75 | Out of scope — U7, U8, hardening, product choices, publishing, AI | — | — | — | out-of-scope ([U-D2](decisions.md)) |
| BRIEF.md:79 | Out of scope — the meepzo-fe screens | — | — | — | out-of-scope ([U-D4](decisions.md)) |

Step 6 (2026-11-30) wrote every row's requirement, story and acceptance: no row is `open`.

## Reconciliation — the brief against the code today

| # | Item | Brief says (file:line) | Code today (file:line) | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| RC1 | U1 copy | the message shows the refusal's reset date (BRIEF.md:5) | the refusal already carries `resets_on` (billing period end with `BILLING_PERIOD_COUNTERS_ENABLED`, `message-month-count.service.ts:227-251`), but both copy keys say "wait until the 1st" in `en` and `es` (`errors.json:379`, `:398`) and the builder passes no message params (`entitlement-refusal.util.ts:82-85`); the go-live problem carries no date (`automation.service.ts:1311-1323`) | brief holds — a copy and params change | [U-D11](decisions.md) (AMBER): interpolate the date; the go-live problem too |
| RC2 | U2 record | Meepzo records the refusal; route 153 says reconnect; the sweep stops (BRIEF.md:8) | a refusal is only logged (`instagram-insight-snapshot.processor.ts:341`, `:485`); route 153 decides from `channel_accounts.scopes ?? channel_connections.scopes` (`channel-account.service.ts:1857`, `:171-198`); the sweep lists every connected account (`instagram-account.repository.ts:664-693`) | brief holds | [U-D7](decisions.md): removed from the account's `scopes` |
| RC3 | U3 posts | "the account and post charts have no holes" (BRIEF.md:12) | account insights take any day window (`meta-graph.client.ts:816-847`), but post insights and demographics are lifetime only (`:905-927`, `:861-893`) — a post's past day cannot be read again | **finding** — only the account's day can be filled | [U-D8](decisions.md): the account only; a post's missed day shows "no data" |
| RC4 | U3 window | "the next sweep reads the missed day once" (BRIEF.md:12) | the sweep and task try yesterday only (`instagram-insight.repository.ts:81-100`, processor `:543-544`) | brief holds; how far back is open | [U-D8](decisions.md): up to 7 ended days back |
| RC5 | U4 identity | "creates the contact (as an incoming comment does)" (BRIEF.md:15) | a comment's contact is keyed by the commenter's Instagram user id (`contact.service.ts:1309-1340`); a mention carries no user id (`intake.processor.ts:1681`), only a username from the text read; caption mentions read `mentioned_media`, comment mentions `mentioned_comment` | **finding** — a contact needs the author's Instagram user id, which today's read does not ask for | [U-D9](decisions.md): read the author's id; without one, no contact |
| RC6 | U4 gate | "within the same rules as today … gated by EO1" (BRIEF.md:15) | `mention` is in `APP_UNTESTED_META_TRIGGER_TYPES` (`instagram-sending.constants.ts:74-86`), go-live refuses it; a caption mention needs her open window (`automation-run.service.ts:549-574`) | brief holds | none — kept as built |
| RC7 | U5 bound | "a bounded number of times" (BRIEF.md:18) | rows keep `text` null and `is_text_read` false (`instagram-mention.schema.ts:34-67`); nothing counts tries; a repair-duty list runs every minute (`instagram-send-repair-duties.processor.ts:87-143`) | brief holds; the try count needs storing | [U-D12](decisions.md) (AMBER): up to 3 more reads |
| RC8 | U6 state | the comment shows "unconfirmed"; a later read settles it (BRIEF.md:21) | a no-answer reply answers 200 unchanged and stays `reply_state = none` (`instagram-comment.service.ts:409-410`); the stored states are `none`, `team` (CHECK, `instagram-comment.schema.ts:144-163`); no "read a comment's replies" call exists (`meta-graph.client.ts`) | brief holds; the settle read is new and unverified with Meta | [U-D10](decisions.md): 3 reads over ~15 min; a second reply refused meanwhile |
| RC9 | U9 pickers | "the post / story / live pickers" (BRIEF.md:24) | there is no live picker route; the live reads are routes 13 (posts), 14 (stories) and 181 (tagged media), all through `readLivePage` (`instagram-media.service.ts:378-406`) with no usage recorder and no pace | **finding** — "live picker" does not exist; scope is routes 13, 14, 181 | [U-D13](decisions.md) (AMBER): routes 13, 14, 181 |
| RC10 | U9 wait answer | "a retry-after, never a 500" (BRIEF.md:24, :55) | comment writes answer `503 instagram_unavailable` + Retry-After on a pace wait (`instagram-comment.service.ts:590-596`); route 165 answers 429 `meta_usage_wait` | brief holds; two shapes exist | [U-D13](decisions.md) (AMBER): 503 + Retry-After — the live reads already answer 503 `instagram_unavailable` on a Meta failure (`instagram-media.service.ts:415-440`) |
| RC11 | U6 settle names | the reply settles to `sent` or `failed` (BRIEF.md:71) | the design settles to the team-answered state when found, or back to the comment's earlier state when not ([U-D10](decisions.md), routes-final CM3) | the brief's words map onto the design | AC-6.3 states the mapping; the brief stays as placed |

## Delta

n/a — initial (Baseline `none`).
