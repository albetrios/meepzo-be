# Developer B close notes — A4 (feat-notifications-links-tags-and-inbox)

What A4 changed in Developer B's area, as [L-D21](decisions.md) asks: minimal, additive, listed here
so the next change there starts from what is built. Every item links to the AS-BUILT row that holds
its detail; nothing here changes an existing route's path, gate or status.

## At a glance

| Area | What changed | Row | Breaking? |
| --- | --- | --- | --- |
| `contact/contact-tag/` (new nested sub-domain) | `app.contact_tags` rows (one per account and tag, case kept — L-D42), backfill from contacts' tags; route 22 `GET /contact-tags` gains `id`, `name`, `color`, `updated_at`, `used_by` (`tag` and the count kept); new `PATCH /contact-tags/{contact_tag_id}` (rename), `POST /contact-tags/merge` (idempotency key required), `DELETE /contact-tags/{contact_tag_id}` | [R4](../AS-BUILT.md), [R5](../AS-BUILT.md) | No — three new routes; route 22 only adds fields |
| `contact/contact-bulk-action/` | Internal action `rename_tag` (the tag rename and merge run through the bulk engine); column `target_tag` + check `chk_contact_bulk_actions_target_tag` (in the R4 migration) | [R4](../AS-BUILT.md) | No — the public bulk DTO still accepts its 4 actions only |
| `contact/` | `ContactOutput.counts.link_clicks` on routes 18, 19 and 20's answer, read through the port `ContactServicePorts.linkClickCounter` (wired to the tracked-link service) | [R10](../AS-BUILT.md) | No — an added field |
| `contact/` tag writes | Unchanged — the hot tag path writes no `app.contact_tags` row; rows come from the deploy backfill and from `GET /contact-tags`, which inserts a row for any listed tag without one (CG2) | [R4](../AS-BUILT.md), [R5](../AS-BUILT.md) | No |
| `broadcast/broadcast-segment/` | Ninth condition field `clicked_link` (`state`, optional `automation_id` or `broadcast_id`, `within_days` 1–90); 400 `segmentClickedLinkOneSource`; 404 `automation_not_found` / `broadcast_not_found` for a foreign id | [R10](../AS-BUILT.md) | No — an added field |
| `broadcast/` | Draft check refuses a foreign `clicked_link` broadcast (400 `segmentConditionsForeignBroadcastId`); the send path resolves `clicked_link` broadcasts and cancels on a purged one through the existing `automation_gone` path | [R10](../AS-BUILT.md) | No |
| `user/user-notification-preferences/` | A kind × channel not offered (the nine email-only kinds' in-app channel) reads `is_enabled: false`, `is_offered: false`; turning it on is `422 notification_channel_not_offered` (beside the existing `notification_preference_locked`) | [R9](../AS-BUILT.md) | Additive field; the write refusal is new behaviour for a channel that was never delivered |

## Migrations that touch Developer B's tables

- `migrations/20261210175925_app_contact_tags.sql` — creates `app.contact_tags` (FORCE RLS,
  organization policy) and adds `target_tag` + its check to `app.contact_bulk_actions`.
- `migrations/20261210171041_app_tracked_links.sql` — `app.tracked_links` references
  `app.contacts (organization_id, id)` `ON DELETE RESTRICT` — safe because a contact is erased in place (CT7)
  and never deleted by age; a new path that hard-deletes contacts must remove her links first. The
  organization purge is proven to remove them (`instagram-retention-erasure.e2e.test.ts`).

## Tests Developer B should know about

- `contact/contact-tag/__tests__/integration/contact-tag.integration.test.ts` — the four tag routes.
- `broadcast-segment` clicked-link unit, repository and integration tests (R10, listed in
  [AS-BUILT › Verification — R10](../AS-BUILT.md)).
- The permission matrix and `app.domain-wiring.unit.test.ts` list the new routes and services.

## Open for Developer B

- Nothing blocking. The `createAppContainer` length warning (102 lines, Biome) grew with the new
  wiring — a split is a follow-up, not part of A4 (see `pending-and-deferred.md`).
