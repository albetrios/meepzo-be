# Brief — Message versions A/B/C (automations and broadcasts), "only if they didn't reply", a wait before the hello, card pictures, and Live scopes

<!-- Source: 2026-12-08_flowdm-plan-v5_developer-a.md § 7 (A3), v18 #1 (Live part) #3 #7 #8 #15 #23, 2A-A16 2A-B24
     2A-D5 2A-G4 2A-G5 2A-G9 2A-G10 2A-G13, M7, N11. Builds on A2 (feat-automation-triggers, frozen) and A1
     (change-automation-lifecycle, frozen): branch feat/automation-messages starts from feat/automation-triggers.
     Owner decisions taken 2026-12-10 (one round of opening questions) are written into Rules. The split path is
     dropped (v18). The "they follow you" trigger (job 5) is dropped: Meta has no follow webhook (see Out of scope). -->

## What changes

1. **Message versions A/B/C.** Each message of `steps.messages[]` may carry `versions`: 1–3 entries, each a full
   message body of the same kind (text: `text`, `image_upload_id?`, `buttons?`; quick replies: `text`, `replies`;
   cards: `cards`; image/audio/file: `upload_id`; post: `media_id`). When `versions` is present it replaces the
   message's top-level content; `kind`, `wait_minutes` and `condition` stay on the message. A run draws one version
   per message at its start and keeps it in `automation_runs.version_numbers.messages` (message number → version
   number); the sent row keeps `version_number`. Broadcasts reuse the same message schema, so a broadcast message may
   carry versions too: the broadcast lane draws one version per recipient per message.
2. **"Only if they didn't reply".** `steps.messages[].condition: 'always' | 'no_reply'` (default `always`). A
   `no_reply` message is skipped with reason `replied` when the contact sent a DM or tapped a button or quick reply
   after the previous message of the same run (or broadcast) was sent.
3. **Wait before the hello.** `steps.hello.wait: 'now' | 'human' | 'slow'` (default `now`): the hello goes now, after a
   random 30–90 s, or after 5 min.
4. **Card pictures.** `cards[].image_upload_id` is sent as the card element's `image_url`.
5. **Live scopes.** `live_comment` automations get `target_scope: 'any_live' | 'next_live'`. `any_live` = every Live
   (today's behaviour); `next_live` = the first Live seen after go-live, then no other Live. Queued Live first replies
   are dropped once the Live is over. `live_comment` then leaves `APP_UNTESTED_META_TRIGGER_TYPES`.

## Why

Creators want to A/B test wording (and pictures, buttons) in automations and broadcasts, avoid sending a follow-up
to someone who already answered, look less robotic with a small wait before the hello, show pictures on cards, and
run automations on a Live — where Meta only allows the private reply while the broadcast is on.

## Affected screens, entities and routes

- Screens: automation builder (message step: versions A/B/C, "only if they didn't reply"; hello step: wait; cards:
  picture; trigger step for Live: any Live / next Live), broadcast composer (message versions).
- Entities: `app.automations` (`steps` jsonb: `messages[].versions`, `messages[].condition`, `hello.wait`;
  `target_scope` adds `any_live` and `next_live`), `app.automation_runs` (`version_numbers.messages`),
  `app.broadcasts` (`messages` jsonb, same message shape), the outgoing message row (`version_number`, skip reasons
  `replied` and `live_ended`).
- Routes: `POST /app/automations`, `PATCH /app/automations/{automation_id}`, `GET` reads (new fields);
  `POST /app/automations/{automation_id}/go-live` (new checks); `POST /app/automations/{automation_id}/duplicate`
  (copies versions); broadcast create/update routes (accept versions through the shared schema). No new route.

## Rules

- **Versions — pick:** random per message (`crypto.randomInt`, the same draw as the hello and follow versions),
  drawn once at the run's start and stored, so a retry or a resend uses the same version. More than one version is
  drawn only with the plan's `message_versions` switch (the existing `pickVersionNumber` gate); without it version 1
  goes. A text with a picture sends its picture and its text from the **same** version.
- **Versions — content:** each version has its own fields (picture and buttons may differ; button URLs may repeat).
  Every version is checked as its kind by the same go-live content checks as a message today; at most 3 versions;
  every version must be the message's `kind`. Uploads of every version count as the automation's (and broadcast's)
  uploads (attachment pre-upload, upload checks).
- **Versions — results:** only the pick is stored (run + sent row); no per-version counters this iteration.
- **Versions — live edit:** a stored version number that no longer exists at send time skips as
  `cancelled_by_owner`, as hello versions do today.
- **No reply:** "a reply" = any DM from her (text, picture, voice, file…) or a tap on a button or quick reply.
  Reactions and "seen" do not count. Checked at send time against the previous message's sent time; the first
  message of a run has no previous message, so `no_reply` on it is refused at go-live. The skip does not end the run:
  the next message is considered as usual. Applies to broadcasts too.
- **Hello wait:** `now` = no extra wait, `human` = random 30–90 s, `slow` = 5 min; it adds to the account-wide extra
  delay. Values are constants.
- **Card pictures:** the upload goes as a presigned S3 GET link made at send time (1 h), which Meta fetches when the
  message is sent; no public bucket. Only a confirmed message-media image of the organization. Card pictures stay on
  the untested list (go-live refuses an automation with a card picture) until the owner's real send passes.
- **Live — the after-Live rule:** Meta allows a private reply only while the Live is on; later steps go as normal DMs
  inside her 24 h window. So go-live **refuses** a Live automation whose hello wait is not `now` or whose first message
  waits more than 0 minutes.
- **Live — `next_live`:** locked to the first Live (by its media id) whose comment arrives after go-live, then comments
  on any other Live do not match; the automation stays live and the read model shows the locked Live.
- **Live — end:** before a Live first reply is sent, the sender checks `GET /{ig-user-id}/live_media` (cached ≤ 60 s per
  account, through the connection's usage pace); when that Live is no longer broadcasting, the reply is skipped with
  reason `live_ended`.
- **Existing Live automations:** stored `live_comment` rows get `target_scope: any_live`, so they behave as today.
- **Backward compatibility:** messages without `versions`, `condition` or `hello.wait` behave exactly as today.

## Acceptance criteria

- [ ] An automation message with 2–3 versions sends one version per run, stored on the run and the sent row; a retry
      sends the same version; without the `message_versions` switch version 1 always goes.
- [ ] A broadcast message with versions sends one version per recipient, with no change to Developer B's broadcast
      files (or Developer B told).
- [ ] Each version is checked at go-live as its kind; a 4th version or a version of another kind is refused.
- [ ] A `no_reply` message is skipped with `replied` after her DM or tap, and sent when she stayed silent; a reaction
      does not skip it; `no_reply` on the first message is refused at go-live.
- [ ] `hello.wait` `human` and `slow` delay the hello by 30–90 s and 5 min; `now` and absent change nothing.
- [ ] A card with a picture is sent with an `image_url` Meta can fetch; card pictures stay untested until the owner's
      send.
- [ ] `any_live` and `next_live` match as described; existing Live automations keep matching; a Live automation with a
      hello wait or a first-message wait is refused at go-live; a queued first reply after the Live ended is skipped
      `live_ended`; `live_comment` is off the untested list.
- [ ] Tests, `docs/routes.txt`, OpenAPI text and locale keys (en + es) are updated; `pnpm ci:local --selected` is green.

## Out of scope

- **"They follow you" trigger (`new_follower`) and `is_skip_people_in_run_enabled`:** Meta's Instagram webhook fields
  (comments, live_comments, mentions, message_echoes, message_reactions, messages, messaging_handover,
  messaging_optins, messaging_policy_enforcement, messaging_postbacks, messaging_referral, messaging_seen,
  response_feedback, standby, story_insights; Graph v27.0, read 2026-12-10) include no follow event, and no API names
  who followed. Revisit if Meta adds one.
- The split path (dropped in v18); per-version result counters; link tracking (A4); the inbox's sent buttons (A4);
  any change to billing, auth, user, tenancy, audit, contact or broadcast-recipient files.
