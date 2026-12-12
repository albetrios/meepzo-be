`src/domains/app/sub-domains/instagram-conversation/`

# Instagram conversation

Parent: [App](../../app.overview.md)

## Purpose

The team inbox (feat-instagram-inbox, `iterations/feat-instagram-inbox-2026-11-26-bcar/`, routes-final § 2): one
conversation per contact (`app.instagram_conversations`, 2.A.3) with its state, who holds it — a team member, or
the Instagram app when an echo our app did not send arrives (CV4) — the unread count, the newest message and the
response times. Created lazily by the contact's first message (CV2). ROUTE row R2 built the table; the
conversation messages (2.B, R3) and the notes (2.C, R4) followed; ROUTE row R7 built routes 155–162 (the list,
counts, the changes poll, one conversation, its change, take, release, mark read); ROUTE row R8 the messages' routes
163–166, mark seen on open's Meta call and the lazy create on every writer's first message
(`lockOrCreateForContact`); the note routes 167–169 at R9; ROUTE row R12 the two notices (CV10) and R13 the
erase of a contact's or an account's conversations with their copied files (CV11, I-D6).

## Layout

- `instagram-conversation.schema.ts` — `app.instagram_conversations`: the composite keys to the contact
  (`CASCADE`), its account (`RESTRICT`) and the holder's membership; the state / holder / sender checks; the
  list keyset, "mine", unread and idle-release indexes; RLS
- `instagram-conversation.constants.ts` — states, holders, sender types, the preview cap, the 24-hour idle release
- `instagram-conversation-message/` — every message both ways, split by month, kept a year (2.B, ROUTE row R3) —
  [overview](instagram-conversation-message/instagram-conversation-message.overview.md)
- `instagram-conversation-note/` — the team's notes, soft-deleted (2.C, ROUTE row R4; routes 167–169, R9) —
  [overview](instagram-conversation-note/instagram-conversation-note.overview.md)
- `instagram-conversation.routes.ts` / `.controller.ts` / `.service.ts` / `.repository.ts` / `.dto.ts` /
  `.validator.ts` / `.serializer.ts` / `.types.ts` — routes 155–162 (R7)
- `instagram-conversation-notice.service.ts` / `.repository.ts` / `.constants.ts` — the team inbox's two notices
  (CV10, R12): a new DM (`instagram.conversation_new_message`, from the intake's write; at most one per conversation per 15-minute slot, NT5) and a window closing within
  two hours (`instagram.conversation_window_closing`) — each to the holder while she is an active member, else to
  the `contact:update` holders (`conversation_holder_or_contact_editors`), by each person's choices. "Closing" is
  the window's real end — the 24-hour or the 7-day ad window, whichever ends later — through the contact's
  `contactChatWindowClosingSql`, which route 155's `is_window_closing` shares, with the one 2-hour lead in
  `instagram-conversation-notice.constants.ts` (fix-automation-leftovers L-D5, L-D8)
- `workers/instagram-conversation-window-check.*` — the window-closing check: every five minutes on the intake
  queue (`check-conversation-window-closing`), the organizations read under the retention arm (a conversation with a
  message in the last 7 days — the ad window's length, L-D7), then each in its job scope, once per window (the key
  holds the start of the window that ends last — her last DM, or her ad-started message, L-D6), within the 40 s
  budget
- `instagram-conversation-erasure.service.ts` / `.repository.ts` — the erase (CV11, R13): the contact erase's step
  and an account's erase (Meta's data deletion, the organization delete — I-D6): the conversations (messages and
  notes cascade) and the copied DM files, tombstoned through the upload domain
- `instagram-conversation-upkeep.repository.ts` — the upkeep's reads across organizations (idle holds, due
  snoozes, stuck team replies, late file copies) and its guarded release and wake-up (R11)
- `workers/instagram-conversation-upkeep.processor.ts` — the every-minute `repair-inbox-upkeep` duty on the send
  repair queue: the 24-hour idle release (CV4), the snooze wake-up, the stuck team reply settled `failed`
  (`worker_lost`) — only once its `sent_at` is past the cut-off too, so a retry in flight is never settled
  (feat-notifications-links-tags-and-inbox R8, L-D75) — and the late file copy re-added (WC-6, WC-10–WC-12 — R11)
- `__tests__/unit/` — the table's database suite, the validator and serializer suites, the notices, the erase,
  the upkeep and the log-redaction policy (K2)
- `__tests__/integration/` — routes 155–162 over HTTP
- `__tests__/factories/` — a conversation, a message, a membership read

## Routes

| # | Method | Path (under `/api/v1/app/social/instagram/conversations`) | Gate |
| --- | --- | --- | --- |
| 155 | GET | `` (root) — the list, newest message first | `contact:read` |
| 156 | GET | `/counts` — unread, mine, unassigned, waiting on us | `contact:read` |
| 157 | GET | `/changes?since=` — the poll (CV7) | `contact:read` |
| 158 | GET | `/{instagram_conversation_id}` | `contact:read` |
| 159 | PATCH | `/{instagram_conversation_id}` — state, holder, snooze | `contact:update` |
| 160 | POST | `/{instagram_conversation_id}/take` | `contact:update` |
| 161 | POST | `/{instagram_conversation_id}/release` | `contact:update` |
| 162 | POST | `/{instagram_conversation_id}/read` | `contact:read` |

The messages under a conversation — the thread (164, with `sent_content` and a typed `tap` since
feat-notifications-links-tags-and-inbox R7), the team reply (165), the reaction (166), typing (163) and
the failed team reply's retry (`POST /{instagram_conversation_id}/messages/{instagram_conversation_message_id}/retry`,
R8) — live in the nested [messages](instagram-conversation-message/instagram-conversation-message.overview.md).

## Key invariants

- **One per contact** (CV2): unique `(organization_id, contact_id)` — the lazy upsert's target.
- **One unread rule** (fix-mark-read-reactions): a kind in `INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS`
  (a reaction) never counts as unread — the intake adds nothing for it, and route 162's recount with
  `up_to_message_id` leaves it out, so the badge means the same however it was set.
- **The holder in step** (CV4): no take time without a holder; the Instagram app never names a member.
- **Take is not a steal**: another member's conversation answers `409 instagram_conversation_taken` (reassign
  through route 159); the Instagram app's is taken over; a repeat take changes nothing.
- **Every change bumps `updated_at`** — route 157's poll reads `(updated_at, id)` over
  `idx_instagram_conversations_changes`; every later writer (the intake, the senders, R8–R13) must bump it too.
- **An erased contact's conversation reads as absent** — every read joins the live contact; the contact erase
  deletes it with its messages, notes and copied files, and Meta's data deletion does the same for the account's
  (I-D6) — a deauthorize keeps them.
- **Notices carry no text** (K2): a notice names the contact's username only; no log line carries message or note
  text (`instagram-conversation-log-redaction.policy.unit.test.ts`).
- **RLS:** the organization arm plus the maintenance arm (`app.global_retention_cleanup`) in `USING`; `WITH
  CHECK` the organization only (K3).
- **The hand-off hold (R11, CV4):** while a conversation is taken — by a member or by the Instagram app (an echo
  we did not send) — no automation or broadcast DM goes to her: the slow and broadcast picks skip her, the claim
  refuses `conversation_taken`, a fast ticket comes back in 5 minutes. A release — route 161, the PATCH that
  unassigns or closes a held one, or the 24-hour idle release — wakes her held messages right after its commit
  (fix-instagram-automation-test-run IA2; the routes register it as an after-commit task, run after the response;
  the upkeep runs it outside its database slot, in the release unit's scope): the service's
  `InstagramConversationHeldMessageWaker` port and the
  upkeep's `heldMessageWaker` are the send lane service's `wakeContactHeldMessages` (her `delayed` fast tickets
  promoted, the account's lanes' turns ticketed). A failed wake is logged, never the route's error; the hold's
  delay and the send repair still send them.
