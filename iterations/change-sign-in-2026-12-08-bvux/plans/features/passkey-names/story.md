# passkey-names

Status: ready
Kind: screen
Depends on: none

## Stories

- As a signed-in person I want each of my passkeys to have a name — the one I give when I add it, or a readable default — so that I can tell my passkeys apart.
- As a signed-in person I want to rename a passkey without re-signing in so that its name stays true.
- As a signed-in person I want my passkey list newest first, each with its name, so that the one I just added is on top.

## Rules

- A name is 1–100 characters after trimming; two passkeys may share a name; every passkey that exists before this change gets a default name (data.passkey-name).
- A name left out when adding a passkey becomes a default from the browser text ("Chrome on Mac"), or a plain "Passkey" when the browser is unknown; adding otherwise works as today (operations.passkey-default-name).
- Renaming needs no re-sign-in and reaches only my own live passkeys — another person's passkey or a removed one answers not found; each rename is audited (operations.passkey-rename).
- The list shows each passkey's name, newest first (operations.passkey-list).
- Every new message exists in English and Spanish (quality.i18n-en-es); the rename writes an audit entry (quality.audit-new-actions).

## Acceptance criteria

- Adding a passkey without a name gives a readable default; with a name stores it; renaming changes it; the list returns the name, newest first — intake-files/BRIEF.md:181

## Work items

- data.passkey-name
- operations.passkey-default-name
- operations.passkey-rename
- operations.passkey-list
- quality.audit-new-actions
- quality.i18n-en-es
