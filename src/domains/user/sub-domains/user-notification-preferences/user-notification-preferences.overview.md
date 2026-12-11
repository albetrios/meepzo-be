`src/domains/user/sub-domains/user-notification-preferences/`

# User notification preferences

Parent: [user](../../user.overview.md)

## Purpose

A person's notification choices per **kind × channel** (feat-instagram-dm-sending UN9, UN10, P87):
`GET /users/me/notification-preferences` (route 135) answers the nine kinds of `NOTIFICATION_KINDS`
(`src/shared/constants/notification.constants.ts`) — automation problem, direct message limit,
contact details left, team change, billing, weekly summary, broadcast or past comments done — each
with its types and its `EMAIL`, `IN_APP`, `WEB_PUSH` channels (`is_enabled`, `is_default`,
`is_locked`, `is_offered`). The nine kinds are email only (feat-notifications-links-tags-and-inbox
NT1–NT3): `IN_APP` and `WEB_PUSH` read `is_enabled: false`, `is_offered: false`. `PUT` (route 136) saves 1–27 `{ kind, channel, is_enabled }` items. The notify dispatch
reads the same rows before each send (`notification-dispatch.service.ts`, UN11).

## Key invariants

- **Stored per type, spoken per kind**: one `auth.user_notification_preferences` row per
  `(user, notification_type, channel)` (unique natural key, the upsert target); a save writes the row
  of every type of the kind in one transaction. Only the items sent change.
- **A missing row is the kind's default** (D54; NT4): email on for all nine kinds. A person who had
  switched a kind's email off keeps it off — the stored row wins (no migration, L-D17).
- **Offered channels** (`offeredChannels`, NT1): a channel the kind does not offer (`IN_APP`,
  `WEB_PUSH` for the nine kinds) is always off, whatever a stored row says, and the dispatch writes no
  in-app row for it.
- **One rule for read and send**: `resolveNotificationKindChannel` — a not-offered channel is off; a
  locked channel is on; else the kind's stored rows (all must be on); else the default.
- **Always sent, never in the grid**: billing email (`is_locked`), `security.alert` and the other types
  in no kind; the organization's mute (`tenancy.organization_notification_policies`) still wins.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> default: no row → the kind's default
  default --> chosen: PUT /users/me/notification-preferences (rows for every type of the kind)
  chosen --> chosen: a later PUT of the same kind × channel (upsert)
```

## Failure modes

- **Billing email set off** → `422` with reason `notification_preference_locked`; nothing is written.
- **A not-offered channel set on** (`IN_APP`, `WEB_PUSH` of the nine kinds) → `422` with reason
  `notification_channel_not_offered`; nothing is written. Set off, it is accepted and writes nothing.
- **Empty list, over 27 items, a repeated kind × channel, an unknown kind or channel (`SMS`)** → `400`.
