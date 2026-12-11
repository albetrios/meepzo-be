# Access — change-sign-in

Answers: which role may see or do what, scoped to what.

Everything here is the signed-in person acting on their own account, except the two API-key requirements,
which are an organization admin holding `api-key:manage` acting on the active organization. A re-sign-in
window is per session and lasts 10 minutes (unchanged).

### access.passkey-step-up — NEW

Every signed-in person with at least one live passkey may re-sign-in with it, whether or not they use
two-factor sign-in. Only their own live passkeys are offered and accepted, and the person must verify on the
device. A success opens the re-sign-in window on the current session only.

- Source: intake-files/BRIEF.md:19-23, :86 (rule 1), :94 (rule 3)
- Decisions: D-B1, D-C4

### access.step-up-factors — CHANGED

The ways to re-sign-in and their strength: the authenticator-app code — strong; the email code — strong,
and only for a person without settled two-factor sign-in (unchanged); a code from an authenticator app not
settled yet — weak; a passkey — strong (new); a passkey not settled yet — weak (new). A weak window is
enough to add a sign-in way, never to revoke, remove or mint a credential.

- Source: intake-files/BRIEF.md:82-84, :87-91 (rule 2)
- Decisions: D-B1, D-B2

### access.second-factor-settle-rule — CHANGED

An authenticator app or a passkey added during a re-sign-in by email code, or by an authenticator app or
passkey that is not settled itself, is not settled for 72 hours after it was added, and is never settled
on the session that added it; while not settled, re-signing-in with it opens only a weak window. One added during
a settled authenticator-app or settled passkey re-sign-in is settled at once. What exists before this
change keeps its state (every existing passkey is settled).

- Source: intake-files/BRIEF.md:83-84, :87-91 (rule 2)
- Decisions: D-B2, D-F1

### access.passkey-not-second-factor — NEW

A passkey re-sign-in does not count as two-factor sign-in: the session is not marked two-factor verified,
and it does not satisfy an organization that requires two-factor sign-in. Anywhere else a passkey is still
not a second factor — a person with a passkey and no authenticator app still re-signs-in by email code too.

- Source: intake-files/BRIEF.md:95-96 (rule 4), :188
- Decisions: D-C5

### access.step-up-challenge-binding — NEW

A passkey re-sign-in challenge belongs to the person and to the session that asked for it, works once and
lasts minutes, like today's passkey challenges. A sign-in challenge is never accepted for a re-sign-in, a
re-sign-in challenge never signs anyone in, and a challenge asked for on another session is refused.

- Source: intake-files/BRIEF.md:92-94 (rule 3)
- Decisions: D-C4

### access.trusted-device-revoke-strong — NEW

Listing trusted devices needs only being signed in; revoking one needs a strong re-sign-in on the current
session. A person sees and revokes only their own devices: another person's device, or one already ended,
answers not found — the same answer, so it reveals nothing.

- Source: intake-files/BRIEF.md:101, :103-105 (rule 7)
- Decisions: D-C1, D-C2

### access.api-key-strong-step-up — CHANGED

Creating or rotating an organization API key needs, besides the `api-key:manage` permission, a strong
re-sign-in on the caller's own session; without one it is refused as not allowed. A caller signed in with
an API key still cannot create or rotate keys (refused as not signed in, as today).

- Source: intake-files/BRIEF.md:24-25, :110-111 (rule 9)
- Decisions: D-B3, D-C6

### access.api-key-default-scopes — CHANGED

A key created without a scope list gets every permission its creator may grant at that moment: the
permission catalog limited to what the creator holds, as stored now. An empty list is still refused as
invalid, and so are more than 50. The existing grant check runs on the final list, so no key ever holds a
permission its creator does not.

- Source: intake-files/BRIEF.md:39-40, :112-115 (rule 10)
- Decisions: D-B10, D-C12

### access.email-change-strong-step-up — NEW

Asking to change one's email needs a strong re-sign-in on the current session. Confirming the code and
cancelling the pending change need only being signed in — the code itself proves the new mailbox. A person
changes only their own address.

- Source: intake-files/BRIEF.md:26-29, :119 (rule 11)
- Decisions: D-B4

### access.global-admin-email-locked — NEW

Moving to, or away from, an address on the global-admin list is refused, so an email change can neither
grant nor drop global-admin rights.

- Source: intake-files/BRIEF.md:127 (rule 14)
- Decisions: D-C7

### access.recovery-codes-strong-step-up — NEW

Replacing one's two-factor recovery codes needs a strong re-sign-in on the current session. A person
replaces only their own codes.

- Source: intake-files/BRIEF.md:30-31, :137 (rule 18)
- Decisions: D-B7

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `access.step-up-factors` | re-sign-in by authenticator-app code (strong), email code (strong, only without settled two-factor) or a code from a not-settled authenticator app (weak) | the same, plus passkey (strong) and not-settled passkey (weak) | D-B1, D-B2 |
| `access.second-factor-settle-rule` | only an authenticator app added during an email-code re-sign-in is not settled (72 hours, and on its session); one added under a not-settled authenticator window is settled at once | an authenticator app or passkey added during a re-sign-in by email code or by any not-settled factor is not settled for 72 hours, and is never settled on the session that added it | D-F1, D-B2 |
| `access.api-key-strong-step-up` | creating or rotating a key needs only `api-key:manage` | also a strong re-sign-in on the caller's session; API-key callers still refused | D-B3, D-C6 |
| `access.api-key-default-scopes` | the scope list must be given (1–50 entries); a key never holds more than its creator may grant | the list may be left out → everything the creator may grant now; empty and over 50 still refused; the same grant check on the final list | D-B10, D-C12 |
