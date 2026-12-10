Status: ready
Kind: screen
Depends on: filter-language

## Stories

- As a team member I want to see and filter whether our account follows a contact so that I can find the people we follow and the ones we don't.

## Rules

- Meta is asked for `is_business_follow_user` only after the owner has told the other developer, whose area holds the Meta client; Meta documents the field, the live call is still unverified (`integrations.meta-user-profile`; AU-D23).
- The profile read stores it for new contacts and on later reads; it is never blanked when Meta says nothing and never back-filled (`data.contact-followed-by-account`, `background.contact-profile-read`).
- A filter on the list and a condition in segments, and a field on every contact; "never read" matches neither yes nor no (`operations.contact-list-filters`, `data.condition-tree`).
- Erasing a contact clears it (`data.contact-erasure`).
- If a live read proves the field missing, the job is parked with the reason (`integrations.meta-user-profile`; BRIEF.md:19).

## Acceptance criteria

- AC-19 — `is_followed_by_account` is stored from the profile read, filtered, returned on the contact and never blanked; or the job is parked with the reason — intake-files/BRIEF.md:53

## Work items

- `integrations.meta-user-profile`
- `data.contact-followed-by-account`
- `background.contact-profile-read`
- `operations.contact-list-filters`
- `data.condition-tree`
- `data.contact-erasure`
