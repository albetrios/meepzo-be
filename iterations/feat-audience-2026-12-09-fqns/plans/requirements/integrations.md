# Integrations — feat-audience-2026-12-09-fqns

Answers: which outside systems are used and how that changes. Sources: `BRIEF.md:<line>` in
`../../intake-files/BRIEF.md`; `AU-D…` / `AU-A…` rows of [decisions.md](../decisions.md).

- `integrations.meta-user-profile` — CHANGED: the profile read asks Meta's User Profile API also for
  `is_business_follow_user` (does the business account follow her), after the owner has told the other
  developer, whose area holds the Meta client — the only edit outside the contact and broadcast areas
  (BRIEF.md:33). Meta's official pages list the field; a live call is still unverified, so the change is
  proved with a recorded sample answer and the live check is flagged in `AS-BUILT.md`. A missing or
  non-yes-no answer reads as "never read". If a live read proves the field missing, the job is parked with
  the reason. Sources: BRIEF.md:19, BRIEF.md:33, BRIEF.md:53; AU-D23.
- `integrations.object-storage-contact-export` — NEW: the export file is written once to the existing
  object storage, outside any database work; it is downloaded through a signed link valid 15 minutes; it
  is deleted after 24 hours. Its stored name carries public identifiers only — never a username or other
  personal data. Sources: BRIEF.md:17; AU-D17.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.meta-user-profile` | asks for name, username, profile picture, follower count and `is_user_follow_business` | the same, plus `is_business_follow_user` | BRIEF.md:19, AU-D23 |
