# Brief — Meepzo fixes the Instagram gaps users hit after inbox, engage and insights

## What changes

- **U1 — the monthly limit tells the real reset date.** When an organization reaches its monthly message limit, the
  message (and the refusal's copy) says when sending resumes using the refusal's own reset date, not "wait until the
  1st" — correct both for calendar-month counting and for billing-period counting (`BILLING_PERIOD_COUNTERS_ENABLED`).
- **U2 — a refused insights permission asks for a reconnect.** When Meta refuses `instagram_manage_insights` for an
  account (an `auth` refusal that is not token code 190), Meepzo records it on the account. The capabilities read (route
  153) then names the `insights` feature as needing a reconnect, the insights screens show a reconnect prompt instead
  of an empty chart, and the hourly snapshot sweep stops tasking that account until it reconnects.
- **U3 — a missed insights day is filled in.** When the daily snapshot of an account could not be read (Meta down or
  busy), the next sweep reads the missed day once, so the account and post charts have no holes. A day Meta no longer
  returns stays a gap, shown as "no data".
- **U4 — a mention from someone new starts its automation.** An @mention from a person who is not yet a contact creates
  the contact (as an incoming comment does) and then starts the `mention` automation for them, within the same rules
  as today (her open 24-hour window, the trigger still gated by owner test EO1).
- **U5 — a mention stored without its text gets it later.** When Meta was down or busy at intake and the mention was
  stored without text, a small background repair reads the text again later (a bounded number of times), so the
  mention list has no blank rows.
- **U6 — a public comment reply Meta may have taken is shown as unconfirmed.** When Meepzo sent a public reply but got
  no answer from Meta, the comment shows the reply as "unconfirmed" (not lost, not sent). A later read of the comment's
  replies settles it to sent or failed; the team cannot post the same reply twice while it is unconfirmed.
- **U9 — live reads from Meta are paced.** The tagged-media list (route 181) and the post / story / live pickers record
  their Meta usage and respect the pace, so heavy browsing cannot use up the Meta budget that DMs need.

## Why

The three Instagram iterations shipped the features, but users meet rough edges: a wrong reset date, an empty insights
tab with no hint, holes in charts, mention automations that seem broken for new people, blank mention rows, replies
that look lost and get posted twice, and DMs slowed by browsing. Each makes the product feel unreliable. All are listed
in `2026-11-29_next-iteration-ux-pending_v1.md` (U1–U6, U9) and in the frozen iterations' `plans/pending-and-deferred.md`.

## Affected screens, entities and routes

- Screens: none new — backend only; meepzo-fe picks up the API changes from this iteration's route map (the reconnect
  prompt, the unconfirmed reply state, the reset date in the limit message)
- Entities: `app.instagram_accounts` or the channel capability (the insights refusal, U2); `app.instagram_insight_snapshots`
  (the catch-up read, U3); `app.contacts` (a contact from a mention, U4); `app.instagram_mentions` (the text re-read, U5);
  `app.instagram_comments` (the unconfirmed reply state, U6); the Meta usage records (U9)
- Routes: route 153 (capabilities — `insights` reconnect), routes 175–176 (the comment's reply state), route 180 (mention
  text), route 181 and the media pickers (paced reads); the month-limit refusal's error body on the sending routes (U1)

## Rules

- No new public route unless the plan shows one is needed; changed response fields are additive (same major API
  version).
- Every user-facing message goes through i18n keys (English first, then the other locales).
- The insights refusal is cleared when the account reconnects with the permission granted; only Meta's 190 breaks the
  whole account, as today.
- The catch-up read (U3) and the mention re-read (U5) run in the existing pull-based workers at the lowest priority,
  each bounded (a fixed number of tries / days back), recorded against Meta usage, and never block DMs.
- A mention from a new person creates exactly one contact (no duplicate under concurrent events) with `came_in_via`
  `mention`.
- An unconfirmed reply is never re-sent by Meepzo; idempotency on route 176 stays as built.
- Paced live reads (U9) fail soft: when the pace says wait, the read answers with what it has or a retry-after, never a
  500.
- Changes to split tables use forward migrations; FORCE RLS and the organization policies stay as built.

## Acceptance criteria

- [ ] With billing-period counting on, the month-limit refusal and its message show the billing period's end date; with
      it off, the calendar month's next 1st.
- [ ] After Meta refuses `instagram_manage_insights`, route 153 reports `insights` as needing a reconnect, the hourly
      sweep no longer tasks that account, and a reconnect with the permission clears it.
- [ ] A day the snapshot failed is read on the next sweep; the chart's day is filled, or marked "no data" when Meta
      returns nothing.
- [ ] A mention from a person who is not a contact creates one contact and starts the `mention` automation (when the
      trigger's gate is open).
- [ ] A mention stored without text gets its text from a later repair read, at most the configured number of tries.
- [ ] A public reply with no answer from Meta shows `unconfirmed` on the comment, settles to `sent` or `failed` after the
      next read, and cannot be posted twice meanwhile.
- [ ] Route 181 and the pickers record Meta usage and respect the pace; a paced read never answers 500.

## Out of scope

U7 real-time inbox push, U8 conversation backfill at connect, the hardening items (subscription-check queue, the
disconnected-account sweep, the rate-limit test blind spot, the canary guard, the database error cause), the three product
choices (analytics plan limit, team replies vs the monthly limit, comments kept after revoke), publishing and AI. The
frontend screens (meepzo-fe) are not part of this iteration.
