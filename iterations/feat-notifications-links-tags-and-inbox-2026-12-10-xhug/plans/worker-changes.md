# Worker changes — feat-notifications-links-tags-and-inbox-2026-12-10-xhug

MODE initial · Intake mode brief · Intake hash `1778c285466b` · 2026-12-10

Plain words only — kickoff names the pieces in `AS-BUILT.md`.

| Change | Count |
| --- | --- |
| NEW | 2 |
| CHANGED | 4 |
| REMOVED | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | compose and send a message (automation, broadcast, team reply) | at send, as today | inbox message (`sent_content`, at the result save), tracked links (new rows, codes) — URLs rewritten when `LINK_REDIRECT_BASE_URL` is set | as today; a resend reuses the same tracked links (no doubles) | nobody | `integrations.link-rewrite`, `data.sent-content` | `BRIEF.md:18`, `:31` | compose util swap + `ensureTrackedLinks` — [AS-BUILT R3](../AS-BUILT.md) (`535f6c7`); R7: the result save writes `sent_content`, the webhook intake `tap_payload` — [AS-BUILT R7](../AS-BUILT.md) |
| WC-2 | NEW | change a tag on contacts (rename, merge, delete) | right after the tag route answers | contacts' tags (a new `rename_tag` bulk action beside `remove_tag`, L-D25), tag counts (through the existing tag paths), the tag rows; no 100k cap (L-D27); rename / merge record **no** tag events so no `tag_added` automation starts (CG1), delete records `removed` events as today | retried in pieces, resumes where it stopped; a repeat changes nothing twice | nobody (the screen shows progress like other bulk actions) | `background.tag-change-job` | `BRIEF.md:87` | job `contact-bulk-action` (queue `instagram-database-tasks`), action `rename_tag`; source row deleted at the last piece — [AS-BUILT R5](../AS-BUILT.md) |
| WC-3 | NEW | backfill tag rows from the tags contacts hold today | once, at deploy | tag rows | safe to re-run | nobody | `data.contact-tag` | `BRIEF.md:26` | backfill in migration `20261210175925_app_contact_tags.sql` — [AS-BUILT R4](../AS-BUILT.md) (`1bb5ca0`) |
| WC-4 | CHANGED | drop old month partitions (existing partition upkeep — one new table row) | monthly, as today | link clicks older than 13 months (L-D29, TL9) | as today; safe to skip | nobody | `background.click-retention` | `BRIEF.md:72` | partition-upkeep row for `tracked_link_clicks` — [AS-BUILT R1](../AS-BUILT.md) (`41ceb77`) |
| WC-5 | CHANGED | send a notification | a notice is emitted, as today | no in-app rows for app kinds; email outbox only | as today; the outbox key keeps one email | the kind's recipients, by email | `notifications.no-in-app-rows`, `quality.no-double-email` | `BRIEF.md:37`, `:90` | no in-app row for the nine kinds (`offeredChannels`), outbox once-check (`hasRecordedOutboxEmail`) — [AS-BUILT R9](../AS-BUILT.md) |
| WC-6 | CHANGED | "new message in inbox" email | a DM arrives in the inbox | email outbox | as today | the kind's recipients — at most 1 email per conversation per 15-minute slot (NT5) | `notifications.inbox-email-throttle` | `BRIEF.md:92` | dedupe key `instagram-conversation-new-message:<igcv_…>:<slot>` (`buildNotificationThrottleSlotKey`) — [AS-BUILT R9](../AS-BUILT.md) |
| WC-7 | — | (no change) the team-reply retry is a request, not background work — routes-final IX3 | — | — | — | — | `operations.team-reply-retry` | `BRIEF.md:34`, F5 | — |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | compose and send | output | URLs sent as typed; nothing of the composed message kept beyond its kind | URLs → tracked links (when configured); the composed message kept as `content` | L-D7, L-D20 |
| WC-5 | send a notification | rows written | in-app row + email outbox row by preference | email outbox row only, for app kinds | L-D15 |
| WC-6 | inbox email | rate | off by default; one per notice | on by default; ≤ 1 per conversation per 15 min | L-D16 |
| WC-1 | compose and send | stored | — | `sent_content` on the inbox message (not the outgoing row, D53) | IX1 |
