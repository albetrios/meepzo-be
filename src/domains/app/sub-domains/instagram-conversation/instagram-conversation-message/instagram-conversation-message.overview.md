`src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/`

# Instagram conversation message

Parent: [Instagram conversation](../instagram-conversation.overview.md)

## Purpose

Every message of a conversation, both ways (feat-instagram-inbox routes-final § 2.B.3, I-D14):
`app.instagram_conversation_messages` — the contact's, an automation's, a broadcast's, a team member's and the
Instagram app's, with its kind, text, files, reply and reaction links and a team reply's send status. ROUTE row R3
built the table; ROUTE row R8 built its writers and routes: the webhook intake's write of her messages and of the
account's Instagram-app echoes, the sender's result save writing what an automation or a broadcast sent, route 164
(the thread), 165 (the team reply sent directly), 166 (a reaction), 163 (typing) and route 162's mark seen on open.
feat-notifications-links-tags-and-inbox ROUTE row R7 added what we sent (`sent_content`) and her typed tap (`tap`) to
the message object, and ROUTE row R8 the failed team reply's retry
(`POST …/messages/{instagram_conversation_message_id}/retry`).

## Layout

- `instagram-conversation-message.schema.ts` — the table, split by month of `sent_at`: the conversation key
  (`CASCADE`) and the sending member; copies of the account, contact, automation, run, broadcast and ledger ids; the
  thread keyset, once-per-Meta-id, stuck-`sending` and key indexes; the checks; RLS; what we sent (`sent_content`,
  a JSON object of at most 16 KB) and a tap's raw payload (`tap_payload`) — feat-notifications-links-tags-and-inbox
  ROUTE row R6 (IXC1)
- `instagram-conversation-message.constants.ts` — kinds, send statuses, the text, file, `sent_content` and
  `tap_payload` caps, the 365-day keep
- `instagram-conversation-message.repository.ts` — the thread's keyset page, one message, the once-per-Meta-id
  look-up and insert, an in-flight team reply, a team reply's result, a failed reply taken for its retry, the names
  a page's taps show
- `instagram-conversation-message.service.ts` — routes 163–166 and mark seen on open through the guards (the window,
  the account's hard stops, Meta's usage), and the one writer the intake and the result save call
  (`InstagramConversationMessageRecorder` — her message, an Instagram-app echo with its takeover, the result
  save's DM, and her edit / unsend / read receipt — R11), the file copy and route 164's links to our copies
- `instagram-conversation-message.util.ts` — the list preview cut to whole characters; `sent_content` bounded
  to the 16 KB check (one past it is dropped, never failing the result save)
- `instagram-inbound-file.util.ts` — the copy job's download of a DM file from Meta's link (`meta-cdn`, Meta's
  file hosts only, 25 MB) (R11)
- `queues/instagram-inbound-file-copy.job.schema.ts` / `workers/instagram-inbound-file-copy.processor.ts` — the
  `inbound-file-copy` task on `instagram-tasks`: her files copied into the `instagram-inbound-media` upload
  purpose, added after the intake's commit and re-added by the inbox upkeep (WC-6, I-D7 — R11)
- `instagram-conversation-message.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` / `.serializer.ts` /
  `.types.ts` — routes 163–166 and the retry; the serializer types `tap` from the stored payload with the
  dispatcher's own parser (`readInstagramTapPayload`)
- `__tests__/unit/` — the table's database suite, the validator and the serializer
- `__tests__/integration/` — routes 163–166 over HTTP with Meta mocked

## Key invariants

- **Uncounted kinds** (fix-mark-read-reactions M-D8, M-D12): `INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS`
  (`instagram-conversation-message.constants.ts`, today a reaction) is the one list of kinds that are not a new
  message from her: the intake adds no unread, moves no state, sends no notice and counts no reply for them; route
  162's recount and the analytics and automation-outcome reply fills (`uncountedMessageKindsSql()` in the
  repository) leave them out too.
- **A saved reply** (route 165's `saved_reply_id`, R10): its text when none is typed, `{first_name}` /
  `{username}` filled from her, its use counted in the reply's commit; another organization's is `404
  saved_reply_not_found` and nothing is sent.
- **Split by month, kept a year** (I-D5): the shared partition upkeep (`app.fn_manage_time_partitions`, the eighth
  time-split table) makes the parts ahead and drops one 365 days after its month.
- **One writer per source** (K1); Meta's ids are opaque and bounded, with no format check (C-D16); text never reaches
  a log (K2).
- **Only her newest message moves the conversation** (fix-late-inbound-reopen): an inbound message sent at or
  after the conversation's newest message sets `waiting_on_us` and wakes a snooze; a late, older one is stored and
  counted unread but leaves the state and the snooze — the same "newest" rule as the newest-message columns.
- **Team replies only** carry a send status and a sending member (CV5): saved `sending`, sent to Meta after the
  commit, then `sent` with Meta's id or `failed` with its group; never counted against the plan's month (I-D10).
- **What we sent and her taps** (A4 IX1–IX5): `sent_content` is written only by the sender's result save (an
  automation's or a broadcast's buttons, quick replies, cards — the composer's own content, original URLs); a team
  reply's is `null`. A tap keeps its raw payload (`tap_payload`, internal) and is returned typed — `source`
  (`button` · `quick_reply` · `starter`), `title`, the automation or broadcast it names; a quick-reply tap stays
  `kind: text`; an older tap shows its title only.
- **A failed team reply is retried on the same row** (A4 IX3, IX4): only `team_member` + `failed`, her window open,
  a `no_answer` failure only with `confirm_resend`; one guarded update takes it (`sending`, `sent_at` = the retry
  time, so its echo and the stuck-`sending` upkeep read the retry), then it settles as a reply does — `sent` keeps
  the retry time and becomes the conversation's newest message, `failed` puts `sent_at` back. Never a second message.
- **Direct calls are guarded** (I-D10): her 24-hour window, the account's `login_expired` / `access_off` /
  `account_not_shared` stops, Meta's usage (`429 meta_usage_wait`); a `190` breaks the connection.
- **An echo of ours is never stored twice**: matched by Meta's id, or by a team reply still `sending` in the last two
  minutes; any other echo is the Instagram app's message (its takeover is ROUTE row R11's).
