# Acceptance — change-instagram-ux-polish-2026-11-30-omdr

Filled at Close: `pass` (test file › test name, or a command), `partial`, `open` or `deferred`. Result and Evidence
stay empty until built. Every item traces to a line of `intake-files/BRIEF.md` (`B:<line>`); the feature items also
name the route review's test checklist they are proven by ([`routes-final.md`](routes-final.md), § N.11).

## Brief acceptance criteria

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| BRIEF-1 — With billing-period counting on, the month-limit refusal and its message show the billing period's end date; with it off, the calendar month's next 1st | B:62 | | |
| BRIEF-2 — After Meta refuses `instagram_manage_insights`, route 153 reports `insights` as needing a reconnect, the hourly sweep no longer tasks that account, and a reconnect with the permission clears it | B:64 | | |
| BRIEF-3 — A day the snapshot failed is read on the next sweep; the chart's day is filled, or marked "no data" when Meta returns nothing | B:66 | | |
| BRIEF-4 — A mention from a person who is not a contact creates one contact and starts the `mention` automation (when the trigger's gate is open) | B:68 | | |
| BRIEF-5 — A mention stored without text gets its text from a later repair read, at most the configured number of tries | B:70 | | |
| BRIEF-6 — A public reply with no answer from Meta shows `unconfirmed` on the comment, settles to `sent` or `failed` after the next read, and cannot be posted twice meanwhile | B:71 | | |
| BRIEF-7 — Route 181 and the pickers record Meta usage and respect the pace; a paced read never answers a server error | B:73 | | |

## Feature acceptance criteria

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1.1 — With billing-period counting on, the broadcast send's month-limit refusal and its message show the billing period's end date; off, the calendar month's next 1st | features/month-limit-copy · B:62 · § 1.11 MLC1, MLC3 | | |
| AC-1.2 — Go-live at the limit lists the month-limit problem whose message names the same date, and the refusal carries the date as a field | features/month-limit-copy · B:62 · § 1.11 MLC2, MLC3 | | |
| AC-1.3 — The Spanish copy of both messages renders the date | features/month-limit-copy · B:48 · § 1.11 MLC3 | | |
| AC-2.1 — After Meta refuses `instagram_manage_insights` (not code 190), the refusal is recorded once and route 153 reports `insights` as needing a reconnect | features/insights-refusal · B:64 · § 2.11 ISC1, ISC5 | | |
| AC-2.2 — The hourly sweep no longer tasks that account | features/insights-refusal · B:64 · § 2.11 ISC3, ISC5 | | |
| AC-2.3 — A reconnect with the permission clears it and route 153 allows `insights` again; a reconnect without it still says reconnect | features/insights-refusal · B:64, B:49 · § 2.11 ISC2, ISC5 | | |
| AC-2.4 — Meta's code 190 still breaks the whole account; another organization's account is untouched | features/insights-refusal · B:49 · § 2.11 ISC5 | | |
| AC-3.1 — A day the account's snapshot failed is read on a later day's sweep and the chart's day is filled | features/insights-catch-up · B:66 · § 2.11 ISC4, ISC5 | | |
| AC-3.2 — When Meta returns nothing for that day, nothing is stored and the day shows "no data"; a post's missed day shows "no data" | features/insights-catch-up · B:66 · § 2.11 ISC4, ISC5 | | |
| AC-3.3 — The catch-up stops at 80 % Meta usage, reads no day before the account's first snapshot or more than 7 ended days back, and tries a day at most once a day | features/insights-catch-up · B:51 · § 2.11 ISC4, ISC5 | | |
| AC-4.1 — A mention from a person who is not a contact creates one contact — one also under two concurrent events — and starts the `mention` automation when the trigger's gate is open (a comment mention) | features/mention-new-person · B:68, B:53 · § 3.11 MNC1, MNC2, MNC5 | | |
| AC-4.2 — A caption mention from a new person starts no message (no open window); a mention without the author's id is stored as today, with no contact | features/mention-new-person · B:68 · § 3.11 MNC2, MNC5 | | |
| AC-4.3 — The new contact's "came in via" is empty until her first run writes it | features/mention-new-person · B:53 · § 3.11 MNC2 ([U-D19](decisions.md)) | | |
| AC-5.1 — A mention stored without text gets its text from a later repair read; the read starts no run and creates no contact | features/mention-text-reread · B:70 · § 3.11 MNC3, MNC5 | | |
| AC-5.2 — It is read at most the configured number of tries (3), spaced, then given up; a usage wait postpones a read without counting it | features/mention-text-reread · B:70, B:51 · § 3.11 MNC3, MNC5 | | |
| AC-5.3 — Mentions stored before the change are re-read too; an erased person's mention is never refilled; another organization's mentions are untouched | features/mention-text-reread · B:70, B:58 · § 3.11 MNC3, MNC4, MNC5 | | |
| AC-6.1 — A public reply with no answer from Meta answers with the comment `unconfirmed`; the same request replayed answers the same, Meta called once | features/comment-reply-unconfirmed · B:71, B:55 · § 4.11 CMC1, CMC5 | | |
| AC-6.2 — A new reply on that comment is refused while it is unconfirmed, before any Meta call | features/comment-reply-unconfirmed · B:71 · § 4.11 CMC1, CMC5 | | |
| AC-6.3 — After the next reads it settles: found → `sent` (the team's reply, with its sender); not found three times → not posted (`failed`), back to its earlier state; Meta down → not counted, settled within one hour; the comment gone → deleted; the reply is never re-sent | features/comment-reply-unconfirmed · B:71, B:55 · § 4.11 CMC3, CMC5 | | |
| AC-6.4 — The comment inbox shows `unconfirmed` with the reply's text and time and filters on it; another organization's comment is not found | features/comment-reply-unconfirmed · B:71 · § 4.11 CMC2, CMC5 | | |
| AC-7.1 — Route 181 and the post and story pickers record Meta usage from Meta's answers | features/live-read-pace · B:73 · § 5.11 MDC1, MDC2 | | |
| AC-7.2 — When the pace says wait, the read makes no Meta call and answers with a retry-after, never a server error | features/live-read-pace · B:73, B:56 · § 5.11 MDC1, MDC2 | | |
| AC-7.3 — A usage reading that fails still answers the page | features/live-read-pace · B:56 · § 5.11 MDC2 | | |

## Rules (quality)

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-Q.1 — No new route; every changed answer only adds, on the same major version; the route catalog is unchanged and the eight routes' API descriptions are updated | B:46 · routes-final K1 | | |
| AC-Q.2 — Every new or reworded message is a translation key in English, then Spanish | B:48 · routes-final K2 | | |
| AC-Q.3 — The table changes are forward migrations (a new check on a split table in its own); row-level security and the organization policies are as built; the application-role lane passes | B:58 · routes-final K3 | | |
