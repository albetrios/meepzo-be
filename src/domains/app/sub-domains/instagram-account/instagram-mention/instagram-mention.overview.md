`src/domains/app/sub-domains/instagram-account/instagram-mention/`

# Instagram mention

Parent: [Instagram account](../instagram-account.overview.md)

## Purpose

Where people @mention or tag the account (feat-instagram-engage routes-final § 2, IM1–IM7): `app.instagram_mentions`
— one row per mention in someone's caption or comment, from Meta's `mentions` webhook field — and the posts the
account is tagged in, read live from Meta. ROUTE row R2 built the table; R4 built routes 180 (the stored mention list)
and 181 (tagged media, live) and the `mention` trigger on routes 28 / 30; R6 the `mentions` subscription and the
webhook processing that stores a mention and starts a live `mention` automation.

## Layout

- `instagram-mention.schema.ts` — the table, split by month of `mentioned_at` (primary key `(id, mentioned_at)`):
  the account and contact keys, once per mention per account, the live-list keyset index, the `source` check
  (`caption` · `comment`, the comment id exactly for `comment`), RLS with the retention arm
- `instagram-mention.constants.ts` — sources, the text cap (2,200), the list cap (50), the 90-day keep time
- `instagram-mention.repository.ts` — the keyset page, the intake's insert-once, the contact erase step
- `instagram-mention.service.ts` — route 180's read; route 181's live read of Meta's `/{ig-user-id}/tags`, gated as
  every Meta read (usage, the circuit)
- `instagram-mention.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts` —
  routes 180–181
- `__tests__/unit/` — the table's database suite, the validator, the serializer and the service
- `__tests__/integration/` — routes 180–181 over HTTP

## Key invariants

- **Stored once:** the webhook processing writes one row per mention — a look-up on account, media and comment
  before the insert, whatever the time; a repeat delivery stores nothing new and starts no second run. A mention by
  the account itself is not stored.
- **The text is read once** at intake (`mentioned_media` / `mentioned_comment`, unverified — owner test EO1), with
  the account's usage recorded (skipped when Meta's usage says wait); Meta down or busy is tried again while the
  event has tries left; a refusal (or the last try) stores the row with `is_text_read = false`; only Meta's 190
  breaks the account. An answer without `mentioned_media` / `mentioned_comment` is "Meta gave nothing": the reader
  answers `null` and the row is stored `is_text_read = false` with no text (fix-instagram-automation-test-run IA5,
  WH4).
- **The `mention` trigger** takes `mention_sources` (`caption` · `comment`, default both — E-D9) and cannot go live
  until owner test EO1 passes (E-D11, `APP_UNTESTED_META_TRIGGER_TYPES`). A run starts only for a person who is
  already a contact, matched by username (E-D12); a caption mention without an open 24-hour window starts nothing and
  logs `no_message_path` (E-D11).
- **Route 180 never calls Meta; route 181 always does** — a broken connection answers `404
  instagram_reconnect_required`, as the media pickers (E-D10); Meta down is `503 instagram_unavailable`.
- **Retention:** monthly parts of the **event's time** (never Meta's post time — an old post's caption would land in
  the DEFAULT part) dropped by the shared partition upkeep after 90 days (E-D3); an account's revoke keeps them
  hidden until then or the organization purge (E-D15). The contact erase empties the text, permalink and the
  writer's name — also her mentions from before she was a contact (no link, her username); the contact key is
  RESTRICT (contacts are erased in place).
- **Text never reaches a log** (K2).
- **RLS:** the organization policy, plus the retention sweep arm in `USING` only (K3).
