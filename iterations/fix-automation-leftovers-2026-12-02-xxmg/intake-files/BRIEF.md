# Brief — three leftovers from automation health and the DM engine, fixed

## What changes

No new screen and no new route. Three behaviours change in the backend:

1. **The window-closing notice follows the window's real end.** Today the team inbox's notice (and
   route 155's `is_window_closing` filter) looks only at the 24-hour window from her last DM, and
   leaves out any conversation whose 7-day ad window outlasts it (feat-automation-health AW5, the R4
   deferral). After the fix, both look at the one window rule (`contactChatWindowEndsAt` /
   `contactChatWindowEndsAtSql`): a held conversation waiting on the team is told when its window
   — the 24-hour one or the ad one, whichever ends later — ends within the 2-hour lead and has not
   ended yet. The check's first read across organizations widens from 24 hours to the 7-day ad
   window, so an organization whose only closing window is an ad window is found.
2. **A disconnected account stops slowing the missed-comment sweep.** A disconnected account's
   `next_comment_check_at` never moves, so every sweep's due listing reads past every such account
   before the connected ones (fix-dm-engine-hardening D71, deferred by the SQL review). After the fix
   the sweep moves a due, not-connected account's date forward, so each one is read at most once per
   cadence, and a reconnect brings it back to now (the existing `bringCommentChecksForward`).
3. **The health problems' automation index covers automation rows only.** `idx_health_problems_automation`
   becomes partial (`WHERE automation_id IS NOT NULL`), like the account and connection indexes
   beside it (an automation-health review minor accepted at its Close).

## Why

1. A team using click-to-Instagram ads gets no warning before an ad conversation's 7-day window
   closes — the window they most need to answer in.
2. Every minute the sweep reads rows it can never use; with many disconnected accounts it reads
   fewer connected ones per run, and missed comments are found later.
3. Account and connection problem rows (most rows) sit in an index they never use.

## Affected screens, entities and routes

- Screens: none (meepzo-fe shows the same notice and filter; no field changes).
- Entities: `instagram_conversations` (read), `contact_activities` (read), `instagram_accounts`
  (`next_comment_check_at`), `health_problems` (index only).
- Routes: route 155 `GET /app/social/instagram/conversations` — `is_window_closing` meaning only.

## Rules

- One window rule: no second copy of the 24-hour or 7-day arithmetic; the SQL forms live in
  `contact-chat-window.repository.ts`.
- Once per window: the notice's dedupe key stays `instagram-conversation-window-closing:<igcv_…>:<start>`,
  where `<start>` is the start of the window that ends last — her last DM for a 24-hour window
  (unchanged, so no notice already sent repeats at deploy), her ad-started message for an ad window.
- The notice and the route filter use the same closing condition.
- The sweep never moves a connected account's date; a not-connected account's date moves by one
  cadence (no `infinity`, no new column); a reconnect brings it to now.
- The index change is a new, append-only migration; `app.health_problems` holds no rows anywhere yet
  (the branch is unmerged), as the earlier migration's safety note says.

## Acceptance criteria

- [ ] A held conversation waiting on the team whose ad window ends within 2 hours (and later than
      its 24-hour window) is told once; a second run does not tell it again.
- [ ] A conversation whose 24-hour window closes while its ad window stays open is not told.
- [ ] A plain 24-hour closing window is told exactly as before, with the same dedupe key.
- [ ] Route 155 `is_window_closing=true` lists exactly the conversations the notice would tell.
- [ ] The check's first read finds an organization whose only closing window is an ad window.
- [ ] A due, disconnected account's `next_comment_check_at` moves forward one cadence in the sweep;
      a connected one is claimed as before; a reconnect brings it back to now.
- [ ] `idx_health_problems_automation` is partial `WHERE automation_id IS NOT NULL` in the schema and
      a new migration; index hygiene and the composite-key tests stay green.
- [ ] Only the affected tests run; the Close gates pass.

## Out of scope

- Any new route, field, notification type or locale copy.
- The month-limit copy (already reads `{{resets_on}}`).
- Renaming `notified_by_existing_notice`; an organization-wide funnel index (no reader).
- Owner tests on a real account; meepzo-fe changes; publishing; the roadmap's AI and webhooks.
