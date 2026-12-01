`src/domains/app/sub-domains/instagram-account/instagram-mention/`

# Instagram mention

Parent: [Instagram account](../instagram-account.overview.md)

## Purpose

Where people @mention or tag the account (feat-instagram-engage routes-final § 2, IM1–IM7): `app.instagram_mentions`
— one row per mention in someone's caption or comment, from Meta's `mentions` webhook field — and the posts the
account is tagged in, read live from Meta. ROUTE row R2 built the table; R4 built routes 180 (the stored mention list)
and 181 (tagged media, live) and the `mention` trigger on routes 28 / 30; R6 the `mentions` subscription and the
webhook processing that stores a mention and starts a live `mention` automation. change-instagram-ux-polish R3
(§ 3, MN1–MN7): the writer's Instagram user id read with the text, her one contact when Meta names her, and the text
repair — a mention stored without its text read again up to 3 times.

## Layout

- `instagram-mention.schema.ts` — the table, split by month of `mentioned_at` (primary key `(id, mentioned_at)`):
  the account and contact keys, once per mention per account, the live-list keyset index, the `source` check
  (`caption` · `comment`, the comment id exactly for `comment`), the text repair's `text_reread_count` (0–3) and
  `next_text_read_at` with its due index and checks, RLS with the retention arm
- `instagram-mention.constants.ts` — sources, the text cap (2,200), the list cap (50), the 90-day keep time, the text
  repair's 3 reads at +15 min, +2 h and +24 h and its 15-minute hold
- `instagram-mention.repository.ts` — the keyset page, the intake's insert-once, the contact erase step; the text
  repair's due listing (retention handle, across organizations), claim (`FOR UPDATE SKIP LOCKED`) and guarded writes
- `instagram-mention.service.ts` — route 180's read; route 181's live read of Meta's `/{ig-user-id}/tags`, gated as
  every Meta read (usage, the circuit)
- `workers/instagram-mention-text-reread.processor.ts` (+ `.constants.ts`) — the text repair: the duty
  `repair-mention-text-reread` on the sending repair queue (every minute, a due-date queue, only while
  `SENDING_ENABLED`) and the `mention-text-reread` task on `instagram-tasks` (the lowest priority)
- `instagram-mention.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts` —
  routes 180–181
- `__tests__/unit/` — the table's database suite, the validator, the serializer, the service and the text repair's
  database suite (the duty, the task, the back-fill)
- `__tests__/integration/` — routes 180–181 over HTTP

## Key invariants

- **Stored once:** the webhook processing writes one row per mention — a look-up on account, media and comment
  before the insert, whatever the time; a repeat delivery stores nothing new and starts no second run. A mention by
  the account itself, or by a writer erased after it (U-D24), is not stored.
- **The text is read** at intake (`mentioned_media` / `mentioned_comment` with the writer's id — `owner{id}`,
  `from{id,username}` — unverified, owner test EO1), with the account's usage recorded (skipped when Meta's usage
  says wait); Meta down or busy is tried again while the event has tries left; a refusal (or the last try) stores the
  row with `is_text_read = false` and its first repair read due 15 minutes after the mention; only Meta's 190 breaks
  the account. An answer without `mentioned_media` / `mentioned_comment` is "Meta gave nothing": the reader answers
  `null` and the row is stored `is_text_read = false` with no text, no writer and no contact
  (fix-instagram-automation-test-run IA5, WH4).
- **The text repair** (MN4–MN6, WC-4): up to 3 more reads, due +15 min, +2 h and +24 h after the mention (a late
  read keeps the gap from now), counted in `text_reread_count`; Meta usage ≥ 80 % moves a read 15 minutes on without
  counting; after the third, `next_text_read_at` is `NULL` and the list keeps "open on Instagram"; a 190 breaks the
  account and gives the read up, a disconnected account gives it up, a mention whose account or organization is no
  longer live is given up (U-D23), a read naming a writer erased after the mention is given up with nothing
  stored (U-D22), and a mention linked to an erased contact is given up, never filled (U-D26). A read fills and links
  her contact when one exists by then — it never creates a contact or starts a run (MN5). Rows stored before the
  change were back-filled due, except those linked to an erased contact (MN6, U-D26). Every write is guarded by the
  try and the claim's hold end it was handed (only the latest claim's task writes); a filling write also needs the
  linked contact not erased.
- **The `mention` trigger** takes `mention_sources` (`caption` · `comment`, default both — E-D9) and cannot go live
  until owner test EO1 passes (E-D11, `APP_UNTESTED_META_TRIGGER_TYPES`). When Meta names the writer, her one
  contact is written through contacts' inbound seam (kind `mention`: her last-message time, no chat window, a new one
  counted in `new_contacts` and her profile read after the commit) and the run starts for her — a new person too
  (U-D9); her `came_in_via` is written by her first run only (U-D19). A writer erased after the mention (her erase
  marker, `SCALED_SWEEPS_ENABLED` — the comment path's `erased` rule, WH6) is skipped whole: the event is `skipped ·
  erased` and nothing of hers is stored — no mention row, no contact, no run (U-D21, U-D24). Without the id, a run starts only for a person
  who is already a contact, matched by username (E-D12). A caption mention without an open 24-hour window starts
  nothing and logs `no_message_path` (E-D11) — so a new person's caption mention gets no message.
- **Route 180 never calls Meta; route 181 always does** — a broken connection answers `404
  instagram_reconnect_required`, as the media pickers (E-D10); Meta down is `503 instagram_unavailable`. Its live
  read is the media service's (`readLivePage`): it records the connection's Meta usage and waits on the account's
  pace — `wait` answers `503 instagram_unavailable` with `Retry-After` and makes no call; a failing usage read lets
  the read through (change-instagram-ux-polish MD2, MD3).
- **Retention:** monthly parts of the **event's time** (never Meta's post time — an old post's caption would land in
  the DEFAULT part) dropped by the shared partition upkeep after 90 days (E-D3); an account's revoke keeps them
  hidden until then or the organization purge (E-D15). The contact erase empties the text, permalink and the
  writer's name and id and clears a due text read (MN7) — also her mentions from before she was a contact (no link,
  her username); the contact key is RESTRICT (contacts are erased in place).
- **Text never reaches a log** (K2).
- **RLS:** the organization policy, plus the retention sweep arm in `USING` only (K3).
