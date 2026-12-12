# trusted-devices

Status: ready
Kind: screen
Depends on: none

## Stories

- As a signed-in person I want to see my trusted devices — browser, device, when trusted, last used, when it expires, and which one is this browser — so that I know which devices skip two-factor sign-in.
- As a signed-in person I want to revoke one trusted device so that a lost or shared device asks for two-factor sign-in again.
- As a security reviewer I want revoking a trusted device to need a strong re-sign-in so that a borrowed session cannot quietly re-arm or clear devices.

## Rules

- The list holds only my live devices — not revoked, not expired — newest first, at most 10, with this browser's device marked as current; no IP address or place (operations.trusted-device-list).
- Revoking one needs a strong re-sign-in; another person's device or one already ended answers not found (access.trusted-device-revoke-strong).
- A revoked device asks for two-factor sign-in at its next sign-in; revoking this browser's device also clears its trusted-device cookie; each revoke is audited with its own reason; there is no "revoke all" (operations.trusted-device-revoke).
- Every new message exists in English and Spanish (quality.i18n-en-es); every revoke writes an audit entry (quality.audit-new-actions).

## Acceptance criteria

- My trusted-device list shows only my live devices, newest first, with this browser's device marked as current — intake-files/BRIEF.md:165
- Revoking one of my trusted devices without a strong re-sign-in is refused; with one it ends the device, and that device asks for two-factor sign-in at its next sign-in — intake-files/BRIEF.md:166
- Revoking my current trusted device clears this browser's trusted-device cookie; another person's device answers not found — intake-files/BRIEF.md:167

## Work items

- operations.trusted-device-list
- operations.trusted-device-revoke
- access.trusted-device-revoke-strong
- quality.audit-new-actions
- quality.i18n-en-es
