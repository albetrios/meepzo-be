Status: ready
Kind: screen
Depends on: none

## Stories

- As an Owner I want segments governed by the contact permissions rather than the automation permissions so that Viewers can read segments and Editors manage them as part of the Audience.

## Rules

- Listing, reading and counting a segment need `contact:read`; creating, changing and deleting one need `contact:update` — the same people as today, so no new permission code and no seed change (`access.segment-permissions`; AU-D14).
- The segments plan feature stays as it is (`access.segment-permissions`; AU-A26).

## Acceptance criteria

- AC-17 — segments are gated by `contact:read` and `contact:update`: Viewers read, Editors manage — intake-files/BRIEF.md:51

## Work items

- `access.segment-permissions`
