# Pending and deferred — feat-instagram-inbox-2026-11-26-bcar

Written at Close, 2026-11-28 (IST). This lists everything the iteration left open: questions only the owner can
answer (Meta tests), review findings reported but not fixed, deploy steps, and the sibling work in meepzo-fe. The rows
and their decisions are in [`../AS-BUILT.md`](../AS-BUILT.md) and [`decisions.md`](decisions.md).

Gates on the closing tree's code (AS-BUILT › Close): `pnpm ci:local` all steps passed (`d5f0552`); `pnpm sonar:scan` 0 issues / 0 hotspots; `pnpm test:rls-role` 223 files / 1,956 tests passed.

## 1. Open owner tests (Meta developer app)

| # | Test | Until it passes |
| --- | --- | --- |
| I1 | Typing (`typing_on`), `mark_seen`, reactions (`love` and the others), `reply_to` on a team reply | `mark_seen` stays in `APP_UNTESTED_META_FEATURES` — route 162 never sends it; typing and reactions are built as Meta documents them, unverified |
| I2 | Downloading Meta's DM files: the CDN hosts (`.fbcdn.net`, `.fbsbx.com`, `.cdninstagram.com`) and how long a link lives | the copy job keeps Meta's link while it lives, refuses other hosts and every redirect |

## 2. Review findings reported, not fixed (minor — no stop for done)

| Finding | Where | Why left |
| --- | --- | --- |
| The message table has no `updated_at` (rows change: send status, edit, unsend, seen, files) | `instagram-conversation-message.schema.ts` | a new column on a split table; the conversation's `updated_at` already drives the poll |
| Deleted notes are kept until her conversation is erased (no tombstone purge) | `instagram-conversation-note.repository.ts` | a purge job of its own; erase and retention already remove them with the conversation |
| Route 162 awaits its best-effort `mark_seen` (SonarQube refuses `void`; Biome refuses a floating promise) | `instagram-conversation.service.ts` | never sent while `mark_seen` waits for its Meta test |
| Two functions over Biome's 100-line warning: `createAppContainer` (115) and `sendClaimed` (110) | `app.container.ts`, `instagram-send-core.service.ts` | warnings only (`pnpm validate` exits 0); a split of the container needs its own change |
| `reply_to_public_id` and public-id reads without the month key (no partition pruning) | `instagram-conversation-message.repository.ts` | 12–16 parts; correct, slower than it could be |
| The Meta-id look-up runs before the conversation lock on the result save and route 165 | `instagram-conversation-message.service.ts` | the intake's contact lock covers inbound; our own sends carry a fresh id |
| The webhook kind CHECK is dropped and re-added validated on the hot day parts | `migrations/20261127090000_…message_changes.sql` | to confirm `NOT VALID` on a partitioned CHECK before the next such change |

## 3. Trade-offs to know (built on purpose)

- **The changes poll trails 30 s** (`INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS`, the worker lock timeout): a write that commits more than 30 s after it started is only caught by the 24-hour full reload.
- **A file + text team reply is two Meta sends kept as one row**; its second echo, and an Instagram-app message typed in the same 2-minute grace window, are taken as ours.
- **At most 3 file copies run at once per process**; a copy that finds no free slot goes back after 15 s without spending a try.
- **Team replies do not count against the plan's monthly message limit** (I-D10).
- **With an account's automation switch off the inbox still receives** (I-D22); automations do not run.

## 4. Deploy steps

- Migrations `20261127010000`–`20261128020000` (the ledger rename, four tables, the mark-seen column, the changes index, two webhook kinds, two review-fix migrations) — run by the deploy's one `prepareDatabase`.
- `messaging_seen` is subscribed by each account's next set-up run (the subscription check re-subscribes existing accounts).
- The S3 bucket lifecycle rule gains the `instagram-inbound-media/` prefix (`docs/deployment/runbooks/upload-storage.md`).

## 5. Sibling work (meepzo-fe)

The team inbox screens — the list, the thread, the composer with saved replies, notes, the hand-off, the settings
switch — on routes 155–174 and the changes to routes 12 and 19: [`frontend-route-map.md`](frontend-route-map.md).
