# Route changes — feat-notifications-links-tags-and-inbox-2026-12-10-xhug

MODE initial · Intake mode brief · Intake hash `1778c285466b` · 2026-12-10

Proposals — kickoff confirms each route when it builds it; the built truth is `docs/routes.txt`.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Link tracking | 1 | 0 | 0 |
| Tags | 3 | 1 | 0 |
| Inbox | 1 | 1 | 0 |
| Audience (Developer B's, additive) | 0 | 5 | 0 |
| Notification preferences | 0 | 2 | 0 |
| **Total** | **5** | **9** | **0** |

## Link tracking

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | NEW | GET | `/l/{tracked_link_code}` (outside `/api/v1`, a registered contract exception — [L-D29](decisions.md)) | public, no sign-in; over 300 / min per IP redirects without recording, 429 past 3,000 / min | redirect (302) to the stored URL, record the click | `BRIEF.md:12`, `:73`, `:75` | `GET /l/:tracked_link_code` (302; HEAD served by Fastify) — [AS-BUILT R2](../AS-BUILT.md) |

## Tags

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-2 | CHANGED | GET | `/api/v1/app/contact-tags` | contact · read | list tags — adds `id`, `name`, `color`, `updated_at`, `used_by` (`tag` kept as alias) | `BRIEF.md:26` | `GET /contact-tags` — [AS-BUILT R5](../AS-BUILT.md) |
| RC-3 | NEW | PATCH | `/api/v1/app/contact-tags/{contact_tag_id}` | contact · update | rename and/or recolour; rename into an existing name merges (target keeps id + colour); warns when in use | `BRIEF.md:26`, `:85` | `PATCH /contact-tags/:contact_tag_id` — [AS-BUILT R5](../AS-BUILT.md) |
| RC-4 | NEW | POST | `/api/v1/app/contact-tags/merge` | contact · update | merge 2+ tags into one; warns when in use | `BRIEF.md:26` | `POST /contact-tags/merge` (idempotency required) — [AS-BUILT R5](../AS-BUILT.md) |
| RC-5 | NEW | DELETE | `/api/v1/app/contact-tags/{contact_tag_id}` | contact · update (CG10) | remove the tag from every contact; warns when in use | `BRIEF.md:26` | `DELETE /contact-tags/:contact_tag_id` (204) — [AS-BUILT R5](../AS-BUILT.md) |

## Inbox

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-6 | CHANGED | GET | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages` | contact · read | adds what we sent (`sent_content`) and a typed `tap` | `BRIEF.md:31`, `:35` | `GET …/messages` (200) — each message adds `sent_content` + `tap {source, title, automation, broadcast}`; the reaction answer too — [AS-BUILT R7](../AS-BUILT.md) |
| RC-7 | NEW | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages/{instagram_conversation_message_id}/retry` | contact · update | re-send the same failed team reply (idempotency key; `confirm_resend` for a maybe-delivered one) | `BRIEF.md:34`, `:97` | `POST …/messages/:instagram_conversation_message_id/retry` (200, idempotency required, team only); 409 `instagram_message_not_retryable` · `instagram_message_maybe_delivered` · window — [AS-BUILT R8](../AS-BUILT.md) |

## Audience (Developer B's area — additive only, [L-D21](decisions.md))

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-8 | CHANGED | POST | `/api/v1/app/segments` | automation · create | accepts the `clicked_link` condition | `BRIEF.md:21` | `clicked_link` accepted; 400 both ids / `within_days` out of 1–90; 404 `automation_not_found` · `broadcast_not_found` — [AS-BUILT R10](../AS-BUILT.md) |
| RC-9 | CHANGED | PATCH | `/api/v1/app/segments/{segment_id}` | automation · update | accepts `clicked_link` | `BRIEF.md:21` | as RC-8 (checked when `conditions` change) — [AS-BUILT R10](../AS-BUILT.md) |
| RC-10 | CHANGED | POST | `/api/v1/app/segments/audience-count` | automation · read | counts `clicked_link` | `BRIEF.md:21` | counts `clicked_link` (inline, background, 60 s copy) — [AS-BUILT R10](../AS-BUILT.md) |
| RC-11 | CHANGED | GET | `/api/v1/app/contacts`, `/api/v1/app/contacts/{contact_id}` | contact · read | adds `counts.link_clicks` | `BRIEF.md:21` | `counts: { link_clicks }` on list, detail and the PATCH answer; one grouped read per page — [AS-BUILT R10](../AS-BUILT.md) |

## Notification preferences (route in Developer B's `user/`; driven from the constants — [L-D28](decisions.md))

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-12 | CHANGED | GET | `/api/v1/users/me/notification-preferences` | signed in | app kinds: new email defaults; IN_APP / WEB_PUSH read `false`, `is_offered` added | `BRIEF.md:39`, `:94` | `GET /users/me/notification-preferences` — `is_offered` per kind × channel; [AS-BUILT R9](../AS-BUILT.md) |
| RC-13 | CHANGED | PUT | `/api/v1/users/me/notification-preferences` | signed in | app kinds: turning IN_APP / WEB_PUSH on is refused (422 `notification_channel_not_offered`) | `BRIEF.md:94` | `PUT /users/me/notification-preferences` — 422 `notification_channel_not_offered`; [AS-BUILT R9](../AS-BUILT.md) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-2 | `GET /api/v1/app/contact-tags` | output | `{ tag, contact_count }` per tag | adds `id`, `name`, `color`, `updated_at`, `used_by`; `tag` kept | L-D12, CG8 |
| RC-6 | `GET …/conversations/{instagram_conversation_id}/messages` | output | kind, text, attachments, status; a tap shows only its title | adds `sent_content` for our sent messages and `tap` for taps | `BRIEF.md:31`, `:35` |
| RC-8–10 | segments | input | 21 → this branch's conditions | adds `clicked_link` (`clicked` · `not_clicked`, automation or broadcast or any, within 1–90 days) | `BRIEF.md:21` |
| RC-11 | contacts | output | no `counts` on this branch | `counts: { link_clicks }` | `BRIEF.md:21`, F10 |
| RC-12 | `GET …/notification-preferences` | output | 3 kinds email-off by default; IN_APP stored per kind | every kind email-on by default; app kinds' IN_APP / WEB_PUSH `false` | L-D16, L-D18 |
| RC-13 | `PUT …/notification-preferences` | behaviour | any channel may be set | app kinds: only EMAIL may be set on | L-D18 |
