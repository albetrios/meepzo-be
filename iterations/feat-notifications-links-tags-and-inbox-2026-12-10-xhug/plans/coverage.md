# Coverage — feat-notifications-links-tags-and-inbox-2026-12-10-xhug

MODE initial · Intake mode brief · Intake hash `1778c285466b` · 2026-12-10

Requirement identifiers are drafted here and fixed at Step 6; the Requirement and Feature columns name them now so
nothing is left `open` without an owner.

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:12` | What changes 1 — public redirect, click recorded on contact + run/broadcast | `operations.link-redirect`, `data.tracked-link`, `data.link-click`, `data.link-code-lookup` | link-tracking | A-1, A-2 | covered |
| `BRIEF.md:18` | What changes 2 — rewrite URLs at send, incl. versions, untracked when env unset | `integrations.link-rewrite`, `quality.link-env-flag` | link-tracking | A-1 | covered |
| `BRIEF.md:21` | What changes 3a — `clicked_link` segment condition | `operations.clicked-link-condition` | link-tracking | A-3 | covered |
| `BRIEF.md:21` | What changes 3b — `counts.link_clicks` on the contact | `data.contact-link-clicks` | link-tracking | A-3 | covered |
| `BRIEF.md:26` | What changes 4 — tag rows, rename / colour / merge / delete, GET adds `id`, `color` | `data.contact-tag`, `operations.tag-manage`, `background.tag-change-job` | tag-manager | A-4 | covered |
| `BRIEF.md:31` | What changes 5 — snapshot of what we sent, returned in the inbox | `data.sent-content`, `operations.inbox-sent-content` | inbox-sent-content | A-5 | covered |
| `BRIEF.md:34` | What changes 6 — Retry a failed team reply | `operations.team-reply-retry` | inbox-retry | A-6 | covered |
| `BRIEF.md:35` | What changes 7 — tap payloads returned (F1: not stored today) | `data.tap-payload`, `operations.inbox-tap-payload` | inbox-sent-content | A-5 | covered ([L-D23](decisions.md)) |
| `BRIEF.md:37` | What changes 8 — no in-app rows for app kinds | `notifications.no-in-app-rows`, `quality.no-double-email` | email-only-notifications | A-7 | covered ([L-D24](decisions.md)) |
| `BRIEF.md:39` | What changes 9 — email-only preferences, all on by default | `notifications.email-only-preferences`, `notifications.email-defaults` | email-only-notifications | A-7 | covered |
| `BRIEF.md:41` | What changes 10 — en + es copy for every kind | `notifications.email-copy` | email-only-notifications | A-8 | covered |
| `BRIEF.md:69` | Rule — `LINK_REDIRECT_BASE_URL`, unset → untracked | `quality.link-env-flag` | link-tracking | A-1 | covered |
| `BRIEF.md:71` | Rule — automations and broadcasts | `integrations.link-rewrite` | link-tracking | A-1 | covered |
| `BRIEF.md:72` | Rule — links forever, click retention | `data.tracked-link`, `quality.click-retention`, `background.click-retention` | link-tracking | A-2 | covered |
| `BRIEF.md:73` | Rule — no open redirect | `access.link-redirect-public`, `quality.no-open-redirect` | link-tracking | A-2 | covered |
| `BRIEF.md:75` | Rule — global lookup, RLS for tenant rows, fail-open, rate limit | `data.link-code-lookup`, `quality.redirect-fail-open`, `quality.redirect-rate-limit` | link-tracking | A-2 | covered |
| `BRIEF.md:78` | Rule — unique per button, crawlers ignored | `quality.unique-clicks` | link-tracking | A-3 | covered |
| `BRIEF.md:81` | Rule — FORCE RLS on organization tables | `access.tenant-isolation` | all | A-9 | covered |
| `BRIEF.md:83` | Rule — tag public id | `data.contact-tag` | tag-manager | A-4 | covered ([L-D26](decisions.md)) |
| `BRIEF.md:85` | Rule — tag in use only warns | `operations.tag-in-use-warning` | tag-manager | A-4 | covered |
| `BRIEF.md:87` | Rule — tag job via existing tag paths, merge on name clash | `background.tag-change-job`, `quality.tag-counts-right` | tag-manager | A-4 | covered ([L-D25](decisions.md), [L-D27](decisions.md)) |
| `BRIEF.md:90` | Rule — in-app rows stop, no double email | `notifications.no-in-app-rows`, `quality.no-double-email` | email-only-notifications | A-7 | covered |
| `BRIEF.md:92` | Rule — all email on; inbox 1 / conversation / 15 min; saved choices kept | `notifications.email-defaults`, `notifications.inbox-email-throttle` | email-only-notifications | A-7 | covered |
| `BRIEF.md:94` | Rule — preferences shape unchanged, EMAIL only honoured | `notifications.email-only-preferences` | email-only-notifications | A-7 | covered |
| `BRIEF.md:96` | Rule — no copy for `direct_message_limit`, `billing.trial_ending` | `notifications.email-copy` | email-only-notifications | A-8 | covered |
| `BRIEF.md:97` | Rule — Retry rules | `operations.team-reply-retry`, `quality.retry-idempotent` | inbox-retry | A-6 | covered |
| `BRIEF.md:99` | Rule — snapshot json, size cap, original URLs | `data.sent-content` | inbox-sent-content | A-5 | covered |
| `BRIEF.md:101` | Rule — push once after freeze; merge only with approval | — | — | — | covered ([L-D6](decisions.md), [L-D4](decisions.md)) |
| `BRIEF.md:106`–`:118` | Acceptance criteria (8) | — | — | A-1 … A-9 | covered |
| `BRIEF.md:123` | Out of scope — merging `main` | — | — | — | out-of-scope ([L-D2](decisions.md)) |
| `BRIEF.md:124` | Out of scope — editing automations/segments on tag change | — | — | — | out-of-scope ([L-D13](decisions.md)) |
| `BRIEF.md:125` | Out of scope — contact-list click filter | — | — | — | out-of-scope ([L-D21](decisions.md)) |
| `BRIEF.md:126` | Out of scope — web push / in-app for app kinds, SMS | — | — | — | out-of-scope ([L-D15](decisions.md)) |
| `BRIEF.md:127` | Out of scope — frontend | — | — | — | out-of-scope ([L-D5](decisions.md)) |
| `BRIEF.md:128` | Out of scope — split path, follow trigger | — | — | — | out-of-scope (v18; A3 M-D5) |

## Reconciliation

Brief mode from scratch: no `PRD.md` / `schema-routes.md`. The brief is reconciled against the current code
(A3 `ee1a756`). Every row cites both sides.

| # | Item | BRIEF says (file:line) | Code says (file:line) | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| F1 | Tap payloads | returned by the inbox read model (`BRIEF.md:35`) | a postback / ice-breaker tap is stored as `button_tap` with the button **title** as text; the payload is dropped (`instagram-webhook/instagram-webhook-conversation-message.util.ts:123–133`); the inbox message has no payload field (`instagram-conversation-message.serializer.ts:64–88`) | **gap — not stored** | answered — [L-D23](decisions.md) |
| F2 | Where a tag's id and colour live | a `contact_tags` row with public id + colour (`BRIEF.md:26`) | `app.contact_tag_counts` already holds one row per (channel account, tag) with its count (`contact/contact-tag-count.schema.ts:32–42`), Developer B's | **design choice** | answered — [L-D26](decisions.md) |
| F3 | Rename / merge through existing tag paths | "only through the existing tag paths" (`BRIEF.md:87`) | the bulk action knows only `add_tag`, `remove_tag`, `pause_automations`, `resume_automations` (`contact/contact.constants.ts:44–47`); a contact at the tag maximum can't take the new tag before losing the old one | **gap** | answered — [L-D25](decisions.md) |
| F4 | Tag job size | background, any size (`BRIEF.md:87`) | a bulk action reaches at most 100,000 contacts (`contact/contact.constants.ts:38`) | **conflict** | answered — [L-D27](decisions.md) |
| F5 | Retry a failed team reply | new retry (`BRIEF.md:34`) | a retry already exists for an automation's or a contact's failed messages (routes 25/36, `owner_retry_at`, `instagram-outgoing-message.repository.ts:1166–1179`, `workers/instagram-retry-failed.processor.ts`) | **reuse** | The team-reply retry reuses that machinery for one message — no second retry path |
| F6 | No double email without in-app rows | dedupe moves off the in-app rows (`BRIEF.md:90`) | the once-check reads in-app rows (`notification.service.ts:290–297`); the email outbox key `notification:<type>:<dedupe_key>:<user>` is already unique (`notification-dispatch.service.ts:38–57`) | **already safe at the outbox** | Keep the outbox key as the guard; replace the in-app once-check with an outbox/key check; test it |
| F7 | en + es copy for every kind | every kind has copy (`BRIEF.md:41`) | `es` lacks `contactDetailsLeft` (`src/shared/locales/es/common.json` vs `en`); the full type → copy map is checked at Step 5 | **gap** | Add the missing copy at kickoff |
| F8 | Which kinds are "app events" | "app notification kinds" (`BRIEF.md:37`) | the 9 kinds of the settings grid (`notification.constants.ts:116`); types in no kind (`system.*`, `security.alert`, `webhook.delivery_failed`) are always sent and serve operators | **needs your answer** | answered — [L-D24](decisions.md) |
| F9 | Card tap URL | card URL tracked (`BRIEF.md:12`) | a card's `url` is sent as its `default_action` and a button (`instagram-outgoing-message-compose.util.ts:396–405`); Meta opens `default_action` on a card tap ([Messenger changelog](https://developers.facebook.com/documentation/business-messaging/messenger-platform/changelog)) | **agree** | Rewrite both |
| F10 | `counts` on the contact | `counts: { link_clicks }` (`BRIEF.md:21`) | this branch has no `counts`; `main` (B3) has `counts: { messages_sent, comments, automations_triggered }` (`contact.serializer.ts:184` @ `origin/main`) | **known merge overlap** ([L-D2](decisions.md)) | Add `counts: { link_clicks }` here; at the merge, keep B3's three + `link_clicks` |
| F11 | Developer B's segment conditions | add `clicked_link` (`BRIEF.md:21`) | B3 reworked `broadcast-segment-condition.*` on `main` (21 conditions) | **known merge overlap** | Minimal additive change here; resolved at the merge (close notes) |
| F12 | Preferences route owner | email-only preferences (`BRIEF.md:39`, `:94`) | the preferences routes live in `user/user-notification-preferences/` (Developer B's `user/`, `docs/routes.txt:314–315`); the kinds, defaults and `lockedChannels` live in `notification.constants.ts:105–113` (yours) | **ownership overlap** | answered — [L-D28](decisions.md) |

## Delta

`n/a — initial` (Baseline `none`).
