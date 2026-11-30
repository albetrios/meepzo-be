`src/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/`

# Instagram webhook events (nested resource)

Parent: [Instagram webhook](../instagram-webhook.overview.md)

## Purpose

Every event saved for a connected Instagram channel account — from a Meta delivery, and later the
missed-comment check and a past-comments read — with what intake did with it
(`app.instagram_webhook_events`), and every event key seen, so a repeat saves nothing
(`app.instagram_webhook_event_keys`) — launch § 4.B, changed by feat-instagram-dm-sending § 5.B
(WH18–WH24, ROUTE R16). Route 62 (`GET /api/v1/app/social/instagram/webhook-events`) lists the
events for an Owner or Admin — the debugging view (D13) — newest first, filterable by channel account,
with the payload masked while the event waits and `null` once it is done. The receiver stores the
rows and intake claims and marks them, both through this sub-domain's service: the parent folder never
holds the tables' SQL (WH1).

Both tables are **split by day** while they are empty (P96): the events by the UTC day of
`created_at` (the received time), the keys by the UTC day of Meta's own time for the item. They are
kept 8 days (`INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS`); the day parts are made and dropped by the shared
partition upkeep (`src/domains/app/workers/app-partition-upkeep.*`, WC-55, ROUTE R49) through
`app.fn_manage_time_partitions` over `app.fn_create_daily_partitions` — the migration makes the
first parts (8 days back to 14 ahead) and one DEFAULT part each; the upkeep keeps 14 days ahead and
drops a day part 8 days after its day, every hour (WC-48). No batch delete remains: the launch's
daily 30-day clean-up is retired (WHC15).

## Layout

- `instagram-webhook-event.schema.ts` — the events parent (primary key `(id, created_at)`), its
  composite key to the channel account, its checks, seven indexes and RLS policy; `intake_group` is a
  generated column
- `instagram-webhook-event-key.schema.ts` — the key table parent (primary key
  `(organization_id, channel_account_id, event_key, event_day)`), RLS policy; no routes
- `instagram-webhook-event.constants.ts` — the 13 kinds, the statuses, the 6 skip reasons, the 3
  intake groups, the launch's 30 days
- `instagram-webhook-event.repository.ts` — the insert of new events, the claim of a kind group (a
  `MATERIALIZED` CTE; `SKIP LOCKED` for comments, S11; a conversation's head for messages with
  `FAIR_SENDING_ENABLED`, fix-dm-engine-hardening WH2), the claim-guarded marks (which clear the
  body; a failure's `next_attempt_at`) and release, intake's reads (the flood count, the owner's
  echoes, the capped waiting count), route 62's keyset page, the stuck-event read, the launch
  clean-up; a worker factory and a retention factory. Nothing writes `queued` since R38 (S25): the
  status stays in the check and the filter for rows saved before
- `instagram-webhook-event-key.repository.ts` — the one key write (`ON CONFLICT DO NOTHING RETURNING`)
- `instagram-webhook-event.service.ts` — route 62's list (team-only read); **the store function**
  (`recordReceivedEvents`: the 8-day replay guard, each key filed under its Meta day, keys first, then
  only the new keys' events — the one write path for all three sources) and the intake marks
- `instagram-webhook-event.dto.ts` / `.validator.ts` — route 62's query (`channel_account_id`, `status`,
  `event_kind`, received window, page)
- `instagram-webhook-event.serializer.ts` + `instagram-webhook-event-payload-masking.util.ts` — the
  event object (`channel_account_id`, `next_attempt_at`), its payload masked or `null`
- `instagram-webhook-event.controller.ts` / `.routes.ts` — route 62's handler and its registration
  (the parent's `instagram-webhook.routes.ts` mounts it)
- `seed/` — bulk: every kind, status and skip reason for each seeded Instagram channel account, keys
  first
- `__tests__/` — unit (masking, validator, serializer, controller, service with the store function),
  database (repository, the store function against the key table and the day parts, clean-up, seed),
  and the test factory; route 62's HTTP suite sits in the parent's `__tests__/integration/`

## Key invariants

- **Every row has an organization and a channel account** (WH3): events of an account no team holds,
  or a revoked one, are never stored. The account is named through the composite key
  `(organization_id, channel_account_id)` → `app.channel_accounts (organization_id, id)`
  `ON DELETE CASCADE` — on both tables.
- **The key table is the repeat guard** (WH20): one row per organization, account, key and Meta event
  day, inserted `ON CONFLICT DO NOTHING` before the events; only the keys it returned get an event row.
  A redelivery carries the same Meta time, so it lands on the same day. An event whose Meta time is
  over 8 days old is never saved (its key's part may be gone — the replay guard). An item without a
  Meta time is filed under its received day.
- **The raw body lives only while the event waits or failed** (WH22): `chk_instagram_webhook_events_body`
  — a waiting or failed event holds its body; a done one (`processed` · `skipped`) holds none, or —
  with `SCALED_SWEEPS_ENABLED` (fix-dm-engine-hardening R15, WH4, D7) — its **masked** copy with
  `payload_expires_at` (processed + 72 h; `(payload IS NULL) = (payload_expires_at IS NULL)`); a row
  born `skipped` is stored without it, and the guarded mark that makes an event done clears it or
  writes the masked copy. The hourly app clean-up clears an expired one (WC-17,
  `idx_instagram_webhook_events_payload_expires_at`); the operator replay sends a done event still
  holding it back to `received`, its payload and expiry kept.
- **Markers in the key table** (fix-dm-engine-hardening R15): `unsend:<mid>` — her unsend's own key,
  read 24 h as the marker that keeps the message from starting anything (WH5); `erased:<her id>` —
  written by the contact erase, its `received_at` the erasure time intake compares an event's Meta
  time with (WH6). The store function locks each key (`pg_advisory_xact_lock`, namespace `IWEK`)
  before its nearby-day look (WH7).
- **Status pairings are CHECKs**: `skip_reason` exactly when `skipped`; `error_message` exactly when
  `failed` (a code, never payload text); `processed_at` exactly when final; `next_attempt_at` only while
  `failed`; `attempt_count ≥ 0`; `updated_at ≥ created_at`; `ignored_reason` only on a `processed`
  event, one of the run engine's `AUTOMATION_RUN_IGNORED_REASONS` (fix-instagram-automation-test-run
  WH1 — why a processed event started no run; `skip_reason` keeps meaning "never processed"). The
  intake writes it in the event's own unit after the run engine (`recordIgnoredReason`, guarded by
  the claim's attempt count and `status = 'processed'` — the `processed` mark is the unit's first
  statement, R10); route 62 returns it (WH2).
- **Intake groups** (WH11): `intake_group` is generated — `comments` for a `comment`, `live` for a
  `live_comment`, `messages` for every other kind; the claim index leads with
  `(channel_account_id, intake_group)`.
- **Strict order per account** (launch WQ3, until R41's per-group claim): the claim takes the account's
  oldest waiting event and never skips a head another run holds (a 5-minute lease); its attempt count
  is the claim's token. With `FAIR_SENDING_ENABLED` (fix-dm-engine-hardening WH2, R19) the message
  group's claim is **per conversation** (`claimOrder` `conversation_head`): the oldest waiting
  message no older waiting message of the same contact precedes (the head probe runs on
  `idx_instagram_webhook_events_waiting_conversation`, `(channel_account_id,
  contact_instagram_user_id, created_at)`) whose lease is free — a leased head holds back only its
  own conversation; Live stays per account, comments `SKIP LOCKED`.
- **Route 62 changes nothing** (5.B.10): the masking runs in the serializer only.
- **RLS on both parents**: the organization policy in `USING` and `WITH CHECK`, plus the retention
  sweep arm (maintenance role) in `USING` only. The parts carry **no grant** for the application
  roles: app code reaches them only through the parent, whose policy applies.

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> received: saved with its body (a new key)
    [*] --> skipped: saved without a body (own comment, edit, unsupported, switch off)
    received --> processed: its group's intake job took it in — one transaction (body cleared)
    received --> skipped: switch off, account revoked or a flood at intake (body cleared)
    received --> failed: a refusal, or the 5th try (next_attempt_at +1 h; body kept)
    failed --> received: next_attempt_at due, under 7 days — the pick-up (R39)
    processed --> [*]: its day part dropped after 8 days (R49)
    skipped --> [*]: its day part dropped after 8 days (R49)
    failed --> [*]: its day part dropped after 8 days (R49)
```

The hourly retry of a `failed` event through `next_attempt_at` (WH21) is intake's (ROUTE R41).

## Failure modes

- **A cursor minted elsewhere, or under other filters** → `400` on `after` (5.B.9).
- **A `channel_account_id` that is not a `cha_…` id** → `400`; another organization's → an empty page.
- **A personal organization** → `404 team_organization_required`; an Editor or Viewer →
  `403 missing_permission`.
- **The store fails** → the unit rolls back whole (keys and events), the receiver answers `500` / `503`
  and Meta delivers again.
- **A day with no part** (the upkeep fell behind) → the row lands in the DEFAULT part instead of failing;
  the upkeep alerts while it holds rows and, when the day's part is made, moves them into it (R49).

## Policy constants

- `INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS = 8` (`src/shared/constants/instagram.constants.ts`) — the keep
  time of events, keys and parts, and the replay guard.
