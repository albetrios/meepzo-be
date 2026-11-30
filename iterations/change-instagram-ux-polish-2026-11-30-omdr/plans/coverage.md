# Coverage — change-instagram-ux-polish-2026-11-30-omdr

Mode initial (Baseline `none`), Intake mode `brief`, Intake hash `eb8578b8e9f9`, 2026-11-30. The snapshot is
`intake-files/BRIEF.md` alone; it was read in full. Reconciled against the current code (`feat/instagram-automation`
at `8465c3ed`) — there is no `PRD.md` / `schema-routes.md` in a brief from scratch.

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| BRIEF.md:5 | U1 — the month-limit refusal tells the real reset date | `operations.month-limit-reset-date` | month-limit-copy | BRIEF.md:62 | open |
| BRIEF.md:8 | U2 — a refused insights permission is recorded and asks for a reconnect | `data.insights-refusal`, `access.insights-reconnect` | insights-refusal | BRIEF.md:64 | open |
| BRIEF.md:12 | U3 — a missed insights day is read on a later sweep | `background.insights-catch-up` | insights-catch-up | BRIEF.md:66 | open |
| BRIEF.md:15 | U4 — a mention from a new person creates the contact and starts the automation | `data.mention-contact`, `operations.mention-run-new-person` | mention-new-person | BRIEF.md:68 | open |
| BRIEF.md:18 | U5 — a mention stored without text gets it from a later read | `background.mention-text-reread` | mention-text-reread | BRIEF.md:70 | open |
| BRIEF.md:21 | U6 — a public reply with no answer from Meta is shown unconfirmed, then settled | `data.comment-reply-unconfirmed`, `background.comment-reply-settle` | comment-reply-unconfirmed | BRIEF.md:71 | open |
| BRIEF.md:24 | U9 — live Meta reads record usage and respect the pace | `integrations.live-read-pace` | live-read-pace | BRIEF.md:73 | open |
| BRIEF.md:44 | Rules — additive API changes, i18n keys, bounded pull-based repairs, one contact per mention, no re-send, fail-soft pace, forward migrations | `quality.*` | all | BRIEF.md:60 | open |
| BRIEF.md:75 | Out of scope — U7, U8, hardening, product choices, publishing, AI, meepzo-fe | — | — | — | out-of-scope ([U-D2](decisions.md)) |

Rows stay `open` until Step 6 writes their requirement, story and acceptance.

## Reconciliation — the brief against the code today

| # | Item | Brief says (file:line) | Code today (file:line) | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| RC1 | U1 copy | the message shows the refusal's reset date (BRIEF.md:5) | the refusal already carries `resets_on` (billing period end with `BILLING_PERIOD_COUNTERS_ENABLED`, `message-month-count.service.ts:227-251`), but both copy keys say "wait until the 1st" in `en` and `es` (`errors.json:379`, `:398`) and the builder passes no message params (`entitlement-refusal.util.ts:82-85`); the go-live problem carries no date (`automation.service.ts:1311-1323`) | brief holds — a copy and params change | AMBER default (Step 4): interpolate the date; give the go-live problem the date too |
| RC2 | U2 record | Meepzo records the refusal; route 153 says reconnect; the sweep stops (BRIEF.md:8) | a refusal is only logged (`instagram-insight-snapshot.processor.ts:341`, `:485`); route 153 decides from `channel_accounts.scopes ?? channel_connections.scopes` (`channel-account.service.ts:1857`, `:171-198`); the sweep lists every connected account (`instagram-account.repository.ts:664-693`) | brief holds | RED (Step 4): where the refusal is kept |
| RC3 | U3 posts | "the account and post charts have no holes" (BRIEF.md:12) | account insights take any day window (`meta-graph.client.ts:816-847`), but post insights and demographics are lifetime only (`:905-927`, `:861-893`) — a post's past day cannot be read again | **finding** — only the account's day can be filled | RED (Step 4): catch up the account only; a post's missed day shows "no data" |
| RC4 | U3 window | "the next sweep reads the missed day once" (BRIEF.md:12) | the sweep and task try yesterday only (`instagram-insight.repository.ts:81-100`, processor `:543-544`) | brief holds; how far back is open | AMBER default (Step 4): the last 7 ended days |
| RC5 | U4 identity | "creates the contact (as an incoming comment does)" (BRIEF.md:15) | a comment's contact is keyed by the commenter's Instagram user id (`contact.service.ts:1309-1340`); a mention carries no user id (`intake.processor.ts:1681`), only a username from the text read; caption mentions read `mentioned_media`, comment mentions `mentioned_comment` | **finding** — a contact needs the author's Instagram user id, which today's read does not ask for | RED (Step 4): read the author's id where Meta gives it; without an id, no contact |
| RC6 | U4 gate | "within the same rules as today … gated by EO1" (BRIEF.md:15) | `mention` is in `APP_UNTESTED_META_TRIGGER_TYPES` (`instagram-sending.constants.ts:74-86`), go-live refuses it; a caption mention needs her open window (`automation-run.service.ts:549-574`) | brief holds | none — kept as built |
| RC7 | U5 bound | "a bounded number of times" (BRIEF.md:18) | rows keep `text` null and `is_text_read` false (`instagram-mention.schema.ts:34-67`); nothing counts tries; a repair-duty list runs every minute (`instagram-send-repair-duties.processor.ts:87-143`) | brief holds; the try count needs storing | AMBER default (Step 4): up to 3 more reads, spaced, within the 90-day keep |
| RC8 | U6 state | the comment shows "unconfirmed"; a later read settles it (BRIEF.md:21) | a no-answer reply answers 200 unchanged and stays `reply_state = none` (`instagram-comment.service.ts:409-410`); the stored states are `none`, `team` (CHECK, `instagram-comment.schema.ts:144-163`); no "read a comment's replies" call exists (`meta-graph.client.ts`) | brief holds; the settle read is new and unverified with Meta | RED (Step 4): how it settles and what the team may do meanwhile |
| RC9 | U9 pickers | "the post / story / live pickers" (BRIEF.md:24) | there is no live picker route; the live reads are routes 13 (posts), 14 (stories) and 181 (tagged media), all through `readLivePage` (`instagram-media.service.ts:378-406`) with no usage recorder and no pace | **finding** — "live picker" does not exist; scope is routes 13, 14, 181 | AMBER: the three routes |
| RC10 | U9 wait answer | "a retry-after, never a 500" (BRIEF.md:24, :55) | comment writes answer `503 instagram_unavailable` + Retry-After on a pace wait (`instagram-comment.service.ts:590-596`); route 165 answers 429 `meta_usage_wait` | brief holds; two shapes exist | AMBER default (Step 4): the reads answer as the comment writes do (503 + Retry-After) — the live reads already answer 503 `instagram_unavailable` on a Meta failure (`instagram-media.service.ts:415-440`) |

## Delta

n/a — initial (Baseline `none`).
