# Pending and deferred — change-instagram-ux-polish-2026-11-30-omdr

Written at Close prep, 2026-11-30 (R6). This lists everything the iteration leaves open: the owner tests only the
owner can run (Meta), review and build findings reported but not fixed, trade-offs built on purpose, deploy steps, and
the sibling work in meepzo-fe. The rows and their decisions are in [`../AS-BUILT.md`](../AS-BUILT.md) and
[`decisions.md`](decisions.md); what each criterion rests on is in [`acceptance.md`](acceptance.md).

Gates on the closing tree's code (the lead's Close): `pnpm ci:local`, `pnpm test:rls-role` and `pnpm sonar:scan`.

## 1. Open owner tests (Meta developer app)

| # | Test | Built as | Until it passes | Unblocks |
| --- | --- | --- | --- | --- |
| NO1 ([insights](../../feat-instagram-insights-2026-11-26-cwae/plans/pending-and-deferred.md)) — ISQ1 | Meta answers a **past** day's account insights read (`period=day`, `metric_type=total_value`, `since`/`until`) with that day's numbers | yes — the account's missed days within 7 ended days are read oldest first; an empty answer stores nothing and the day shows "no data" | the catch-up is unverified; if Meta says no, `INSTAGRAM_INSIGHT_CATCH_UP_DAYS = 1` turns it off, no route change | BRIEF-3, AC-3.1, AC-3.2 → `pass` |
| EO1 ([engage](../../feat-instagram-engage-2026-11-26-suzw/plans/pending-and-deferred.md)) — MNQ1, MNQ3 | Meta's mention payload and the `mentioned_media` / `mentioned_comment` reads — now also the writer's id (`owner{id}`, `from{id,username}`), and that id is the same Instagram-scoped id the comment path and DMs key her by | yes — with the id one contact, the `mention` run, the erase check (U-D21, U-D24); without it the mention is stored as before (username link only) | the `mention` trigger stays in `APP_UNTESTED_META_TRIGGER_TYPES` (cannot go live, E-D11); a new person's contact and run unverified; if the id differs, a mention links by username only and creates no contact | BRIEF-4, BRIEF-5, AC-4.1, AC-4.2, AC-5.1 → `pass`; the `mention` trigger live |
| CMQ1 ([routes-final § 4](routes-final.md)) | `GET /{comment_id}/replies` lists the account's own reply with `from` and `text` | yes — up to 3 reads at +2, +6, +15 minutes (1-hour cap); a refused read counts as "not found" | a comment can never stay `unconfirmed` past the hour either way; if the read never finds the reply, every unconfirmed reply settles back to its earlier state although Meta posted it | BRIEF-6, AC-6.3 → `pass` |

## 2. Review and build findings reported, not fixed

| Finding | Where | Why left |
| --- | --- | --- |
| Two replies with two new idempotency keys sent at the same moment both pass the `409 instagram_comment_reply_unconfirmed` check before either is kept unconfirmed: the guarded save keeps the first, the second may reach Meta (the window is one request's Meta call) | route 176, `instagram-comment.service.ts` `write()` | routes-final names no lock (CM4); a per-comment lock around the Meta call is a new lock shape — next iteration |
| An unread mention with no link and no username (the intake read failed, so no writer is known) is not found by the contact erase, so a later re-read could fill an erased person's text on it — U-D22 now stops that whenever Meta's re-read names her id; only a re-read without the id (EO1) is left | `instagram-mention.repository.ts` `eraseContactMentions`; `instagram-mention-text-reread.processor.ts` | the erase has nothing to match the row by; closes with EO1 (the id on every read) |
| `app-query-plans.db.unit.test.ts` A6 (the 7-day run expiry's plan) failed once under the 153-file R3 run; passes alone (again at Close prep, 4 of 4) | `src/domains/app/__tests__/unit/app-query-plans.db.unit.test.ts` | a load-timing flake outside this iteration's code |
| Biome's `noExcessiveLinesPerFunction` warning on `createAppContainer` (there before; R3 and R4 added task wiring to it) | `src/domains/app/app.container.ts` | a warning, not an error; splitting the container is its own refactor |

## 3. Trade-offs to know (built on purpose)

- **`unconfirmed` is derived, never a stored `failed`** (CM2): a reply not found three times goes back to the
  comment's earlier state (`none`, or `team` for a second reply); "sent" is `team` with Meta's time and the sender.
  The reply is never re-sent. The 1-hour cap holds where the reply is read ([U-D25](decisions.md)): an unconfirmed
  reply an hour old counts as settled in the list, the `answered` filter and route 176's `409` check, whatever the
  settle duty did; an account that cannot send during the hour is read again every 5 minutes, uncounted, and the cap
  clears it if that lasts (only Meta's code 190 gives the read up). The settle reads at the senders' 95 % `wait` line,
  not the background 80 % ([U-D28](decisions.md)).
- **The insights refusal lives on the account's own permission list** ([U-D7](decisions.md)): after it, routes
  185–187 answer empty data with `insights_status: permission_not_granted` — the stored numbers are hidden until a
  reconnect grants the permission. The token check narrows that list too whenever it narrows the connection's
  ([U-D27](decisions.md)).
- **A post's missed insights day stays "no data"** ([U-D8](decisions.md)) — Meta gives a post's numbers as lifetime
  totals only; the account's days are filled up to 7 ended days back, a day tried at most once a day, the catch-up
  stopping at 80 % Meta usage; a catch-up that fails part-way is logged and the day's task still counts as taken,
  with the days filled so far.
- **A mention without the writer's id is stored as before** ([U-D9](decisions.md)): no contact, a run only for an
  existing contact by username. A new person's caption mention makes her contact but sends no message (no open
  window, E-D11 kept). Her `came_in_via` is written by her first run only ([U-D19](decisions.md)).
- **An erased writer's mention is not stored at all** ([U-D21](decisions.md), [U-D24](decisions.md)) — with
  `SCALED_SWEEPS_ENABLED` and her erase marker later than the mention, the event is `skipped · erased`; with the flag
  off (or no id from Meta) the check is skipped, as on the comment path.
- **A mention's text is re-read at most 3 times** (+15 min, +2 h, +24 h after it, [U-D12](decisions.md)), only within
  the 90-day keep and only while `SENDING_ENABLED` is on; 80 % Meta usage postpones a read uncounted; an erased
  writer's re-read (U-D22), a mention linked to an erased contact ([U-D26](decisions.md)) or a gone account /
  organization (U-D23) gives up. Of two tasks for one mention (or one comment's settle), only the latest claim's
  reads and writes — each task carries its claim's hold end.
- **A paced live read answers `503 instagram_unavailable` + `Retry-After`** ([U-D13](decisions.md)), as Meta being down
  did; a failing usage read fails open; only `wait` stops a live read (`slow` still reads).

## 4. Deploy steps

- Migrations, run by the deploy's one `prepareDatabase` (all forward; no table, policy or FORCE RLS change):
  - `20261130035930_app_instagram_mentions_text_reread.sql` — `text_reread_count`, `next_text_read_at` on the split
    parent, the due index `(next_text_read_at, id)`, and the back-fill `next_text_read_at = now()` for every unread
    mention not linked to an erased contact (U-D26; `app.instagram_mentions` and `app.contacts` inside NO FORCE /
    FORCE RLS);
  - `20261130035931_app_instagram_mentions_text_reread_checks.sql` — `chk_instagram_mentions_text_reread_count`,
    `chk_instagram_mentions_text_reread_due`;
  - `20261130050000_app_instagram_comments_unconfirmed_reply.sql` — the five unconfirmed-reply columns, two indexes
    (the due index `(reply_check_at, id)`), then the `ON DELETE SET NULL` user key;
  - `20261130050001_app_instagram_comments_unconfirmed_reply_checks.sql` — `chk_instagram_comments_unconfirmed`,
    `…_unconfirmed_text`, `…_reply_check_count`.
- **Flags** (no new flag; each read alone):
  - `SENDING_ENABLED` — the two new repair duties (`repair-mention-text-reread`, `repair-comment-reply-settle`, every
    minute on `instagram-sending-repair`) do nothing while it is off: unread mentions stay due, and an unconfirmed reply
    stays `unconfirmed` (refusing a second reply) for at most its hour — past it, route 175 lists the comment as its
    earlier state and route 176 settles it in the request and sends the new reply (U-D25). Repair concurrency is now
    25.
  - `SCALED_SWEEPS_ENABLED` — the erase check on mentions (U-D21, U-D24) and the re-read's (U-D22) run only with it,
    as the comment path's `erased` skip; off, an erased writer's later mention makes her a contact afresh.
  - `BILLING_PERIOD_COUNTERS_ENABLED` — sets which date `resets_on` names on routes 75, 32 (and 64,
    `GET /billing/entitlements`): the billing period's end when on, the next 1st of the organization's month when off.
- The back-fill makes every stored unread mention due at once: the first minutes after the deploy (with
  `SENDING_ENABLED`) read them at the lowest priority, paced by the 80 % usage line.
- **The deploy window's back-fill, once, after the rollout completes** (SQL review minor): between the migration
  applying and the new code running everywhere, the previous release stores an unread mention without
  `next_text_read_at`, so the migration's back-fill never saw it. Run the back-fill once more, limited to the mentions
  created in that window, with the erased-contact exclusion — as the migrator (owner) role, in one transaction, with
  `rollout_completed_at` the time the last old instance stopped (a later mention was stored by the new code, so an
  unread one with no due read was given up on purpose and stays so):

  ```sql
  -- psql -v ON_ERROR_STOP=1 -v rollout_completed_at='<ISO 8601 time the rollout completed>'
  BEGIN;
  ALTER TABLE app.instagram_mentions NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE app.contacts NO FORCE ROW LEVEL SECURITY;
  UPDATE app.instagram_mentions m
  SET next_text_read_at = now()
  WHERE NOT m.is_text_read
    AND m.next_text_read_at IS NULL
    AND m.text_reread_count = 0
    AND m.created_at >= (
      SELECT applied_at FROM public.schema_migrations
      WHERE filename = '20261130035930_app_instagram_mentions_text_reread.sql'
    )
    AND m.created_at < :'rollout_completed_at'::timestamptz
    AND NOT EXISTS (
      SELECT 1 FROM app.contacts c
      WHERE c.organization_id = m.organization_id AND c.id = m.contact_id AND c.deleted_at IS NOT NULL
    );
  ALTER TABLE app.contacts FORCE ROW LEVEL SECURITY;
  ALTER TABLE app.instagram_mentions FORCE ROW LEVEL SECURITY;
  COMMIT;
  ```

## 5. Sibling work (meepzo-fe)

Backend only ([U-D4](decisions.md)); the frontend takes the contract from [`frontend-route-map.md`](frontend-route-map.md)
§ 1:

- **The reconnect prompt** — route 153's `insights` `permission_not_granted` / `fix: reconnect` after Meta's refusal
  (the existing "reconnect to see Instagram's numbers" prompt, now reached).
- **The unconfirmed reply UI** — route 175's `reply_state: unconfirmed` with `unconfirmed_reply` (`{ text, at }`) and
  the `answered=unconfirmed` filter; route 176's `200 unconfirmed` and its new `409
  instagram_comment_reply_unconfirmed` (block the reply box until the list shows it settled).
- **The reset date copy** — show `resets_on` from routes 75 and 32 (and the usage meter's) rather than "the 1st".
- **The pickers' wait** — routes 13, 14 and 181 may answer `503 instagram_unavailable` with `Retry-After`.
