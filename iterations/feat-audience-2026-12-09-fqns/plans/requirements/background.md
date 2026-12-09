# Background — feat-audience-2026-12-09-fqns

The background work itself — when it runs, what it touches, what happens on failure, who is told — is
listed in [worker-changes.md](../worker-changes.md) (`WC-…` rows). Sources: `BRIEF.md:<line>` in
`../../intake-files/BRIEF.md`; `AU-D…` / `AU-A…` rows of [decisions.md](../decisions.md).

Rules every piece of background work here follows:

- Workers pull their work; each piece carries its organization and runs inside it.
- A repeat never does the work twice: a recipient is recorded once per person, a bulk piece resumes from
  its cursor, an export build is keyed to its attempt.
- A stored tree or filter is read again strictly before it is used; a failure stops the work — it never
  acts on a wider set (`quality.condition-unknown-field-guard`).
- Nobody is notified by any of it (AU-D18); the screens read the state when they ask.

The requirements:

- `background.broadcast-audience-build` — CHANGED (WC-1; the chat-opened match, WC-8, follows
  `quality.condition-unknown-field-guard`): when a broadcast sent now or scheduled
  builds its audience with `skip_in_automation` on, each matched contact holding an open run at that moment
  is recorded skipped with the reason `in_automation` and sent nothing; she counts in matched and skipped,
  so the numbers match the preview. Someone who starts a run after her row was built still gets the
  message — a send-time check would be the other developer's sending lane (AU-D10). The open-run read is
  the existing one; no new check (BRIEF.md:35). A stored tree that no longer reads, or names a property
  that is gone, cancels the broadcast `audience_invalid`; a gone automation keeps `automation_gone`. When a
  chat opens, a waiting "when the chat opens" broadcast keeps today's wait until her runs end, whatever the
  flag (AU-D11), and one whose stored tree no longer reads is passed over instead of failing the person's
  message processing. Piece size, the once-per-person rule, retries and the sending lane are unchanged.
  Sources: BRIEF.md:10, BRIEF.md:35, BRIEF.md:36; AU-D10, AU-D11, AU-A12.
- `background.segment-count` — CHANGED (WC-2): the background audience count also counts the people a
  broadcast would skip because they are in an automation; a cached count made before this change reads as
  not cached; the preview may stay up to 60 seconds old, as today. Sources: BRIEF.md:9, BRIEF.md:10.
- `background.contact-bulk-action` — CHANGED (WC-3, WC-4): every piece of a bulk action reads the stored
  filter again strictly; tag and pause pieces work as today. Delete pieces take 100 contacts at a time,
  erase each one exactly like the single delete, lower the tag counts once per piece by the sum of what
  the piece removed, skip contacts already erased and contacts who arrived after the selection (AU-A21). A
  stalled action — delete included — is resumed by the existing resume sweep; an inactive organization or
  an unreadable filter ends it failed. Sources: BRIEF.md:16, BRIEF.md:37; AU-D9, AU-D15.
- `background.contact-export-build` — NEW (WC-5): right after an export is requested, the chosen contacts
  are read page by page, in short units, up to 100,000 rows (then the export is marked truncated); the CSV
  is written and stored once, outside any database work, and the export is marked completed — or failed
  with why (selection no longer readable, storage failed, build failed). Sources: BRIEF.md:17; AU-D16,
  AU-D17, AU-A20.
- `background.contact-export-requeue` — NEW (WC-6): an export that seems lost — pending for more than two
  minutes or processing for more than 15 minutes — is started again by the requester's next status read,
  at most three attempts, then failed as stuck (AU-A15). Sources: BRIEF.md:17; AU-D18.
- `background.contact-export-cleanup` — NEW (WC-7): every hour, inside the existing table clean-up, each
  export past its 24 hours loses its file first and then its row, whatever its status; a failed file delete
  keeps the row for the next hour. Sources: BRIEF.md:17; AU-D17.
- `background.contact-profile-read` — CHANGED (WC-9): the new-contact profile read also stores whether the
  account follows her; a refused read stores nothing, as today; existing contacts are not back-filled.
  Sources: BRIEF.md:19; AU-D23.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.broadcast-audience-build` | every matched contact whose chat is open waits for the broadcast; the stored tree is taken as it is | with the flag on, a contact holding an open run is recorded skipped (`in_automation`); an unreadable tree cancels the broadcast (`audience_invalid`); the chat-opened path passes over such a broadcast | BRIEF.md:10, AU-D10, AU-A2, AU-A12 |
| `background.segment-count` | two numbers: matched, can receive now | three: plus skipped in automation | BRIEF.md:10 |
| `background.contact-bulk-action` | tag and pause pieces with a hand-copied filter (unknown keys dropped) | the request's filter read again strictly at every piece; delete pieces of 100 that erase like the single delete | AU-D9, AU-D15, AU-A6, AU-A21 |
| `background.contact-profile-read` | stores name, username, picture, followers and whether she follows the account | the same, plus whether the account follows her | BRIEF.md:19, AU-D23 |
