# Brief — Restore deleted automations, a 10-second change lock, newest-wins keyword clashes, and small lifecycle fixes

<!-- Source: 2026-12-08_flowdm-plan-v5_developer-a.md § 5 (A1), v18 #13 #14 #16 #18 #19 #21 #22 #25, 5b-K4.
     Owner decisions taken 2026-12-08 (opening questions) are written into Rules. -->

## What changes

1. **Restore (undo delete).** New `POST /app/automations/{automation_id}/restore` → 200 with the automation. It clears
   `deleted_at`, `delete_reason` and `delete_note`. A deleted `draft` comes back `draft`; a deleted `live` or `paused`
   one comes back `paused`. It never comes back `live`: going live again runs every go-live check. The DELETE route
   text no longer says "cannot be restored".
2. **10-second change lock.** After go-live (including resume from `paused`) or pause, another of those actions on the
   same automation within 10 s answers `409 automation_recently_changed` with `retry_after_seconds`.
3. **Newest wins.** New `published_at` on the automation, set by every go-live (resume too). When several live
   automations compete for one event, the one with the newest `published_at` wins (today the oldest `created_at`
   wins). The `keyword_shared` warning counts only other live automations with the **same `trigger_type`**, and
   counts one with no keywords ("any") as a clash.
4. **"No cap" on public replies.** `public_reply_hour_limit` also accepts `0` = no per-automation hourly cap;
   `null` still means 60.
5. **The "≥ 3 reply lines" rule stays.** The route text and docs say that reply-like-a-person skips 20% of public
   replies at random.
6. **Clean tags on save.** `steps.tags.list` is trimmed, inner spaces collapsed, and duplicates that differ only in
   case are dropped (the first spelling is kept) on every save, not only at go-live.
7. **"When to tag".** `steps.tags.when: 'sent'` (the only value for now; default `sent`). Behaviour unchanged.
8. **Duplicate with fresh reply lines.** `POST /app/automations/{automation_id}/duplicate` accepts an optional body
   `public_reply_texts` (validated like a save); when given, the copy uses those lines instead of the source's.
9. **Delete reason and note stay optional** (unchanged); restore clears them.

## Why

Users delete automations by mistake and cannot get them back; rapid double-clicks flip an automation live/paused
twice; with keyword clashes the oldest automation silently wins, the opposite of what a user who just published a
new one expects; heavy accounts want no per-automation reply cap; and copied automations post the exact same public
replies, which looks like spam to Instagram.

## Affected screens, entities and routes

- Screens: automation list (restore / undo toast), automation builder (go-live, pause, duplicate, tags, public reply
  limit), delete dialog.
- Entities: `app.automations` (new `published_at`, new `state_changed_at`; `chk_automations_public_reply_hour_limit`
  widened to include 0; `steps.tags.when`).
- Routes: `POST /app/automations/{automation_id}/restore` (new); `POST …/go-live`, `POST …/pause` (409 lock);
  `POST …/duplicate` (optional body); `PATCH /app/automations/{automation_id}`, `POST /app/automations` (tags
  cleaning, `public_reply_hour_limit: 0`, `steps.tags.when`); `DELETE /app/automations/{automation_id}` (route text).

## Rules

- **Restore:** same permission as delete (`automation:delete`), team organizations only. `404 automation_not_found`
  when it is missing, not deleted, already purged, or another organization's. Works until the tombstone-retention
  worker purges it (180 days, `AUTOMATION_TOMBSTONE_RETENTION_DAYS`; worker unchanged). If its `ref_code` was taken
  meanwhile, a free one is assigned (as duplicate does) and a `ref_code_changed` warning is returned. Runs cancelled
  by the delete stay cancelled. Audit entry `automation.restored`. Takes the row lock in the same order as go-live.
- **Lock:** a `state_changed_at` column, checked under the existing `FOR UPDATE` row lock using the database clock
  (no Redis). Set by go-live and pause only (restore does not set it, so "undo, then go live" is never blocked). A repeat that changes nothing (go-live on `live`, the same pause
  again) still answers 200 unchanged, never 409. `retry_after_seconds` = whole seconds left, at least 1.
- **Newest wins:** order by `published_at` DESC, then `id` DESC. Existing rows are backfilled from `created_at`
  (only rows that were ever live: `live` or `paused`). `null` (a draft never published) sorts last.
- **No cap:** `0` drops only the per-automation box; the account-wide 20 s gap between public replies and the
  slow-down at Meta's 80% usage still apply (Meta: 750 private replies per hour per account on posts and Reels).
- **Tags:** cleaning happens in `normalizeWritableFields`; go-live's 1–20 tags, each ≤ 50 characters, still apply after
  cleaning. Contact tags (Developer B) are not changed.
- No new environment variables. Every new user-facing message is an i18n key (en + es).

## Acceptance criteria

- [ ] Deleting then restoring an automation answers 200; a live one comes back `paused`, a draft comes back `draft`.
- [ ] Restoring one that is not deleted, purged, or another organization's answers 404 `automation_not_found`.
- [ ] A restored automation whose `ref_code` was taken gets a free one and a `ref_code_changed` warning.
- [ ] A restored automation cannot go live without passing every go-live check.
- [ ] Go-live then pause within 10 s answers 409 `automation_recently_changed` with `retry_after_seconds` ≥ 1;
      after 10 s it succeeds; a no-op repeat answers 200.
- [ ] Two live automations with the same keyword and trigger type: the one published last wins the match.
- [ ] The `keyword_shared` warning ignores live automations of another trigger type and flags a no-keyword one.
- [ ] `public_reply_hour_limit: 0` saves, and the reply lane applies no per-automation cap but keeps the 20 s gap.
- [ ] Saving tags `[" VIP ", "vip", "new  lead"]` stores `["VIP", "new lead"]`.
- [ ] `steps.tags.when` accepts `sent` and defaults to `sent`.
- [ ] Duplicate with `public_reply_texts` stores those lines in the copy; without it, the source's lines are copied.
- [ ] DELETE route text no longer says "cannot be restored"; route text documents the 20% random skip.
- [ ] Tests, `docs/routes.txt`, OpenAPI copy and locale keys (en + es) are updated.

## Out of scope

Keyword match modes and their clash warning (A2); date windows; message versions (A3); lowercasing contact tags;
changing the tombstone-retention worker or its 180 days; a separate restore window; any front-end work; any
billing / limit removal (B1).
