# Acceptance — change-sign-in-2026-12-08-bvux

One row per acceptance criterion of `intake-files/BRIEF.md` (brief mode), plus AC-20 for the finding
D-F1. Result and Evidence stay empty until built (be-kickoff-iteration fills them at Close).

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — the trusted-device list shows only my live devices, newest first, with `is_current` true for this browser | `intake-files/BRIEF.md:165` | | |
| AC-2 — revoking a trusted device without a strong re-sign-in is refused; with one it ends the device and that device asks for 2FA at the next sign-in | `intake-files/BRIEF.md:166` | | |
| AC-3 — revoking my current trusted device clears this browser's trusted-device cookie; another person's device answers not found | `intake-files/BRIEF.md:167` | | |
| AC-4 — a person with a passkey, with or without 2FA, can re-sign-in by passkey and gets `{ stepped_up: true, factor: "passkey" }` | `intake-files/BRIEF.md:168` | | |
| AC-5 — after a settled passkey re-sign-in a strong-only action (revoking a session) succeeds | `intake-files/BRIEF.md:169` | | |
| AC-6 — a passkey added during an email-code re-sign-in opens only a weak window for 72 hours, and always on the session that added it | `intake-files/BRIEF.md:170` | | |
| AC-7 — a sign-in challenge cannot be used for a passkey re-sign-in; a re-sign-in challenge from another session is refused | `intake-files/BRIEF.md:171` | | |
| AC-8 — a passkey re-sign-in does not make the session count as 2FA-verified | `intake-files/BRIEF.md:172` | | |
| AC-9 — creating or rotating an API key without a strong re-sign-in is refused; with one it works as before | `intake-files/BRIEF.md:173` | | |
| AC-10 — an API key created without `scopes` stores exactly what the creator may grant and returns it; an empty list is refused; never a scope the creator lacks | `intake-files/BRIEF.md:174` | | |
| AC-11 — an email change without a strong re-sign-in is refused; with one, a 6-digit code reaches the new address | `intake-files/BRIEF.md:175` | | |
| AC-12 — moving to an address that already has an account answers exactly like a free one; that address gets an "already has an account" email; no code works | `intake-files/BRIEF.md:176` | | |
| AC-13 — the right code changes the email, marks it verified, notifies the old address, ends every other session and trusted device, keeps this session | `intake-files/BRIEF.md:177` | | |
| AC-14 — a wrong code counts a try; the 6th try or an expired code is refused; cancelling ends the pending change | `intake-files/BRIEF.md:178` | | |
| AC-15 — moving to or from a global-admin address is refused (from: told so; to: answered like a taken address, D-F3) | `intake-files/BRIEF.md:179` | | |
| AC-16 — replacing recovery codes: refused without a strong re-sign-in; a conflict without an authenticator app; else 10 new codes, every old code stops working, a security email is sent | `intake-files/BRIEF.md:180` | | |
| AC-17 — a passkey added without a name gets a readable default; a given name is stored; renaming changes it; the list returns `name`, newest first | `intake-files/BRIEF.md:181` | | |
| AC-18 — no password code, password locale key, `PASSWORD_ROUTES_ENABLED` or `argon2` left in runtime code, the environment template or the package files; the four routes answer not found; the CI worker-image check passes | `intake-files/BRIEF.md:182` | | |
| AC-19 — every new message in English and Spanish; every new action audited; `docs/routes.txt` and the OpenAPI document match the routes | `intake-files/BRIEF.md:183` | | |
| AC-20 — an authenticator app added during a weak (`provisional_mfa` or `provisional_passkey`) re-sign-in is not settled for 72 hours, and always on that session (finding D-F1) | `plans/decisions.md` D-F1 (extends `intake-files/BRIEF.md:87`) | | |
