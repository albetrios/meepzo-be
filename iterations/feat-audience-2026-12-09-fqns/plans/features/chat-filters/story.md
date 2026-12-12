Status: ready
Kind: screen
Depends on: filter-language, in-a-flow

## Stories

- As a team member I want to filter contacts by unread, assigned to me or to nobody, and chat window open so that I can work the Audience the way I work the inbox.
- As an Owner, Admin or Editor I want unread and window open as segment conditions so that a saved audience can target people whose chat is open.

## Rules

- The filters mean what they mean on the conversation list; the chat-window-open rule is reused; the inbox is read by join only and never changed (`operations.contact-list-filters`; AU-A9).
- Assignee is list-only, because it depends on who is looking: `me` is the conversations the caller took; an API key or a caller without a membership gets an empty page; `none` is no conversation or nobody took it (`operations.contact-list-filters`; AU-D8).
- Not unread, window closed and unassigned include contacts with no conversation (`operations.contact-list-filters`, `data.condition-tree`).
- Segments accept `has_unread` and `window_open`; their audience count and its cache stay right (`data.condition-tree`).

## Acceptance criteria

- AC-6 — `is_unread`, `assignee` and `is_window_open` filter the contact list with the conversation list's meaning; the inbox is joined only — intake-files/BRIEF.md:11
- AC-7 — segments with `has_unread` and `window_open` count right, cache included — intake-files/BRIEF.md:46

## Work items

- `operations.contact-list-filters`
- `data.condition-tree`
