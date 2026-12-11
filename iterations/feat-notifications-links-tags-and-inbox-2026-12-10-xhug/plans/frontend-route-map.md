# Frontend route map — feat-notifications-links-tags-and-inbox-2026-12-10-xhug

For the frontend: what changed in the API for this iteration's design drop, each design operation's
route, every route the API has, and the design features the backend dropped.

Section 3 is generated — `pnpm iteration:frontend-map feat-notifications-links-tags-and-inbox-2026-12-10-xhug` rewrites it from `docs/routes.txt`, the
OpenAPI document and `plans/routes-final.md`. Write sections 1, 2 and 4 by hand.

## 1. What changes on every call

- Nothing on every call. The nine app notification kinds become **email only**: their in-app rows stop
  (the notification inbox keeps security, system and webhook notices), and the preferences answer
  `is_offered` per kind and channel — turning a not-offered channel on answers **422**
  `notification_channel_not_offered` (R9).
- Owner links in automation and broadcast messages go out as `<LINK_REDIRECT_BASE_URL>/l/<code>` when the
  base is set (R3); the frontend shows the stored URL, never the tracked one.

## 2. Each design operation → its route

### Tags (contacts screen)

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| List tags with colour and use | `GET /api/v1/app/contact-tags?channel_account_id=` | adds `id`, `name`, `color`, `updated_at`, `used_by`; `tag` kept as an alias |
| Rename and/or recolour a tag | `PATCH /api/v1/app/contact-tags/{contact_tag_id}` | `expected_updated_at` optional; a name another tag holds merges into it; 409 `contact_tag_change_running` / `contact_tag_changed`; `warnings` when in use |
| Merge tags | `POST /api/v1/app/contact-tags/merge` | `X-Idempotency-Key` required; 1–20 `source_tag_ids`, not the target; tags of two accounts → 422 |
| Delete a tag | `DELETE /api/v1/app/contact-tags/{contact_tag_id}` | 204; removes it from every contact |

### Inbox

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Show what was sent (buttons, quick replies, cards) and a contact's tap | `GET /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages` | `sent_content`, typed `tap` — final shape in AS-BUILT R7 |
| Retry a failed team reply | `POST …/messages/{instagram_conversation_message_id}/retry` | final shape in AS-BUILT R8 |

### Segments and contacts

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| A segment condition "clicked a link" | `POST /api/v1/app/segments`, `PATCH …/segments/{segment_id}`, `POST …/segments/audience-count` | `clicked_link` — final shape in AS-BUILT R10 |
| A contact's link clicks | `GET /api/v1/app/contacts`, `GET …/contacts/{contact_id}` | `counts.link_clicks` — AS-BUILT R10 |

### Notification settings

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Read the choices | `GET /api/v1/users/me/notification-preferences` | `is_offered` per kind × channel; the nine kinds email only, on by default |
| Change a choice | `PUT /api/v1/users/me/notification-preferences` | a not-offered channel set on → 422 `notification_channel_not_offered`; set off → accepted |

### Links (public)

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| A contact taps an owner link | `GET /l/{tracked_link_code}` | 302 to the stored URL; no sign-in; outside `/api/v1` |

## 3. Every available route

<!-- GENERATED:START -->
<!-- GENERATED:END -->

## 4. In the design, dropped — remove from the frontend

none
