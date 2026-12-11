# Lane C notes — ROUTE row R9 (Notifications, NTC1–NTC6)

Branch `feat/a4-lane-notify`, uncommitted. Lane A merges these records into `AS-BUILT.md`, `plans/decisions.md`,
`plans/route-changes.md` and `plans/worker-changes.md`, and makes the one `src/domains/app/` change below.

## Draft AS-BUILT row

| # | Planned | Actually built | Difference | Why | Decision |
| --- | --- | --- | --- | --- | --- |
| R9 | Notifications — `offeredChannels`, defaults, once-check on the outbox, 15-minute slot key, preferences refusal + `is_offered`, copy (NTC1–NTC6) | NTC1: `offeredChannels: ['EMAIL']` on the nine kinds, `isOffered` in `resolveNotificationKindChannel` (a not-offered channel is off whatever is stored), `EMAIL: true` for all nine defaults. NTC2: `createOrganizationNotifications` also stops when the mail outbox holds a recipient's `notification:<type>:<key>:<user>` (new `existsMailOutboxWithDedupeKeys` + `hasRecordedOutboxEmail`). NTC3: the slot helper `buildNotificationThrottleSlotKey` + `NOTIFICATION_THROTTLE_SLOT_MINUTES` in `notification.constants.ts`. NTC4: `422 notification_channel_not_offered` on a not-offered channel set on (off is accepted, writes nothing); `is_offered` in the serializer and type. NTC5: `errors:notificationChannelNotOffered` en + es (no `common` copy was missing — `es` already had `contactDetailsLeft*`). NTC6: tests below. Also the invitation-declined notice now offers email (L-D60) | NTC3's one-line key change in `instagram-conversation-notice.service.ts` is **not** made (lane C may not edit `src/domains/app/`); the invitation-declined offer changed (not in § 4.11) | Lane rule; an in-app-only offer of an email-only kind would reach no one | L-D60, L-D62 |

## Open-point decisions (AMBER)

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| L-D60 | `membership.invite_declined` was offered in-app only (launch D84 (3)); its kind `team_change` is now email only, so it would reach no one | offer email too · leave it silent · take the type out of the kind | **Offer `['in_app', 'email']`** in `membership-invitation.event-handlers.ts` — the dispatch then sends the email only | 2026-12-11 | user's go (L-D38) | AMBER |
| L-D61 | NT6 — how the once-check finds the key in the outbox (the outbox key has no organization) | the recipients' exact keys · a `LIKE 'notification:<type>:<key>:%'` prefix | **The recipients' exact keys** (`resolveUserPublicIdsByInternalIds` → `buildNotificationEmailDedupeKey`, one indexed `IN` read): a prefix could match another organization's email of the same emitter key | 2026-12-11 | user's go (L-D38) | AMBER |
| L-D62 | NT5 — where the 15-minute slot lives (the emitter is in `app/`) | a shared helper in `notification.constants.ts` · inline in the app service | **Shared helper** `buildNotificationThrottleSlotKey(at)` (ISO start of the slot); the app call is lane A's one-line change below | 2026-12-11 | user's go (L-D38) | AMBER |
| L-D63 | Existing tests outside notify/user that read in-app rows of kind types | retarget to `auth.mail_outbox` · delete | **Retargeted** (billing, tenancy, `src/tests/e2e`); the app tests are listed for lane A | 2026-12-11 | user's go (L-D38) | AMBER |
| L-D64 | The nine kinds' `defaults.IN_APP` / `WEB_PUSH` values | leave · set false | **Left** — never read while the channel is not offered (the resolver answers first); no behaviour depends on them | 2026-12-11 | user's go (L-D38) | AMBER |

## Changed routes and background work

- RC-12 `GET /api/v1/users/me/notification-preferences` — every kind × channel gains `is_offered`; IN_APP and
  WEB_PUSH of the nine kinds read `is_enabled: false`, `is_offered: false`; EMAIL defaults on for all nine. Route
  description updated in `src/domains/user/user.routes.ts` (no schema change).
- RC-13 `PUT …/notification-preferences` — IN_APP / WEB_PUSH set on → `422 notification_channel_not_offered`;
  set off → accepted, nothing written. Documented in `docs/reference/api/response-codes.md`.
- WC-5 — the dispatch writes no in-app row for the nine kinds' types (no dispatch code change: `inApp = offered &&
  isOn('IN_APP')` is now false); `security.alert`, `system.*`, `webhook.delivery_failed` keep in-app rows. The
  once-check of `createOrganizationNotifications` also reads the outbox (NT6).
- WC-6 — needs lane A's app change below.

## What lane A must do in `src/domains/app/`

1. `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-notice.service.ts` `tellNewMessage`
   (NTC3): replace
   `dedupeKey: \`instagram-conversation-new-message:${messagePublicId}\``
   with
   `dedupeKey: \`instagram-conversation-new-message:${subject.public_id}:${buildNotificationThrottleSlotKey(now)}\``
   (import `buildNotificationThrottleSlotKey` from `@/shared/constants/notification.constants.js`; `now` = a new
   `now = new Date()` option or the message's received time). Update the TSDoc `@remarks` (the key) and
   `src/domains/app/sub-domains/instagram-conversation/__tests__/unit/instagram-conversation-notice.unit.test.ts`
   (the key; add: two DMs in one slot → one key, the next slot → a new key), and the overview
   `instagram-conversation.overview.md`.
2. App tests that read `notify.notifications` for a kind's type and will now find no row — retarget them to
   `auth.mail_outbox` (`dedupe_key = notification:<type>:<emitter key>:<user public id>`, `subject` = the title;
   the body is scrubbed once sent):
   - `src/domains/app/__tests__/e2e/instagram-broadcast-flow.e2e.test.ts` (L191, L235, L606)
   - `src/domains/app/__tests__/e2e/instagram-comment-to-dm.e2e.test.ts` (L699)
   - `src/domains/app/sub-domains/instagram-account/__tests__/e2e/instagram-messages-webhook-watch.e2e.test.ts` (L156)
   - `src/domains/app/sub-domains/instagram-account/__tests__/integration/instagram-reconnect-notice.integration.test.ts` (L165, L268)
   - `src/domains/app/sub-domains/instagram-sending/__tests__/e2e/instagram-month-limit.e2e.test.ts` (L279)
   - `src/domains/app/sub-domains/instagram-sending/__tests__/e2e/instagram-reconnect-flow.e2e.test.ts` (L547)
   - `src/domains/app/sub-domains/instagram-sending/__tests__/integration/instagram-sending-notices.integration.test.ts` (L73)
   - Possibly the `*.db.unit.test.ts` files that run the real dispatch and assert `createdCount` / in-app rows
     (`health-problem.service.db`, `broadcast-duties.db`, `broadcast-audience-resume.db`,
     `broadcast-missing-automation.db`, `broadcast-recipient.service.db`, `automation-backfill-read.db`) — check
     on the run.
3. A4 events (link clicks, tag jobs, inbox) emit nothing new in R9; no other app call is needed.

## Tests written or changed

New:

- `src/domains/notify/sub-domains/notification/__tests__/unit/notification-kind-channels.unit.test.ts` — nine kinds
  email only + email on; not-offered reads off even with a stored row; stored off wins; billing locked; slot key.
- `src/domains/notify/sub-domains/notification/__tests__/unit/notification-kind-copy.unit.test.ts` — every type of
  the nine kinds mapped to its emitters' copy keys (or listed: `billing.payment_succeeded`, `billing.usage_threshold`,
  `billing.trial_ending`), Title + Message in en and es; the refusal's message in en and es.

Changed:

- `notification-dispatch.service.unit.test.ts` — every kind type writes no inbox row (it.each); a stored in-app row
  on still writes none; `security.alert` keeps the inbox row; contact details by email by default; stored inbox
  email off stays off; email mute sends nothing.
- `notification.service.organization-notifications.unit.test.ts` — the outbox once-check (exact keys, only after
  the inbox check found nothing).
- `membership-invitation.event-handlers.unit.test.ts` — declined offers `['in_app', 'email']`.
- `notification-check-before-send.integration.test.ts` — app kind email only, replay once; `security.alert` row;
  email off; email mute.
- `notification-notices.integration.test.ts` — weekly summary replay answers `deduplicated` (NT6); contact details
  and past comments go by email, no inbox row.
- `user-notification-preferences.service.unit.test.ts`, `…serializer.edge.unit.test.ts`,
  `…/integration/user-notification-preferences.integration.test.ts` — `is_offered`, new defaults, 422 refusal,
  off accepted.
- Retargeted to the outbox: `stripe-webhook-plan-state.integration.test.ts`,
  `subscription-plan-state-check.integration.test.ts`, `membership.integration.test.ts`,
  `membership-invitation-invitee.integration.test.ts`, `src/tests/e2e/plan-move-down.e2e.test.ts`,
  `src/tests/e2e/trial.e2e.test.ts`.

None of these were run (no Vitest env in lane C).
