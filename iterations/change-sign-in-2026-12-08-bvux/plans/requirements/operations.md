# Operations — change-sign-in

Answers: what users can do: create, change, cancel, approve, list, search, filter, sort.

### operations.password-routes-removed — REMOVED

Signing in with a password, changing a password, asking for a password reset and resetting a password no
longer exist in any form — not even behind a switch. The four former password routes keep answering not
found. Sign-in stays the email code, Google, Apple or a passkey.

- Source: intake-files/BRIEF.md:34-38, :76-77, :150 (rule 20)
- Decisions: D-C11

### operations.passkey-list — CHANGED

A person's passkey list shows each live passkey's name beside what it shows today, newest first.

- Source: intake-files/BRIEF.md:32-33, :69, :146 (rule 19)
- Decisions: D-C9

### operations.passkey-default-name — NEW

Adding a passkey accepts an optional name. Given, it is stored after trimming (1–100 characters); left out,
the passkey gets a readable default from the browser text of the request ("Chrome on Mac"), or a plain
"Passkey" when the browser is unknown. Adding a passkey otherwise works as today (same re-sign-in, same
per-person limit).

- Source: intake-files/BRIEF.md:32-33, :68, :143-145 (rule 19)
- Decisions: D-C9

### operations.passkey-rename — NEW

A person renames one of their own live passkeys, without a re-sign-in, under the same 1–100 character rule;
two passkeys may share a name. Another person's passkey, or a removed one, answers not found. Each rename
is audited.

- Source: intake-files/BRIEF.md:33, :67, :143-145 (rule 19)
- Decisions: D-C9

### operations.passkey-step-up — NEW

A passkey re-sign-in takes two steps: ask for a challenge, which offers only the person's own live
passkeys, then answer it with one of them. A success opens a strong or weak window on this session (as the
settle rule says) and answers that the re-sign-in succeeded with the factor "passkey". Every attempt —
success and failure — is audited, like the other re-sign-ins.

- Source: intake-files/BRIEF.md:19-23, :65-66, :97 (rule 5)
- Decisions: D-B1, D-B2, D-C4

### operations.trusted-device-list — NEW

A person lists their own live trusted devices — not revoked, not expired — newest first, at most 10 (the
existing cap). Each shows the browser and device read from the stored browser text, when it was trusted,
when last used, when it expires, and whether it is this browser's device. No IP address or place is shown.

- Source: intake-files/BRIEF.md:15-18, :63, :101-102 (rule 6)
- Decisions: D-C1

### operations.trusted-device-revoke — NEW

A person revokes one of their own live trusted devices; that device asks for two-factor sign-in again at
its next sign-in. Revoking this browser's own device is allowed and also clears its trusted-device cookie.
Each revoke is audited with its own reason (revoked by the person). There is no "revoke all" — signing out
everywhere else already ends every trusted device.

- Source: intake-files/BRIEF.md:17-18, :64, :103-106 (rules 7, 8)
- Decisions: D-C2, D-C3

### operations.recovery-codes-regenerate — NEW

A person with an authenticator app replaces their recovery codes: 10 new codes are shown once, every
earlier unused code stops working at once, and the action is audited. A person without an authenticator app
gets a conflict answer. There is no "codes left" count.

- Source: intake-files/BRIEF.md:30-31, :70, :137-139 (rule 18), :189
- Decisions: D-B7, D-C10

### operations.email-change-request — NEW

A person asks to move to a new address. It is normalized (trimmed, lower-case) and must differ from the
current one. A 6-digit code goes to the new address; a new request ends the earlier one; the resend wait is
60 seconds, like the sign-in code. The answer is the same whether or not the address is free.

- Source: intake-files/BRIEF.md:26-27, :71, :119-122 (rules 11, 12), :123 (rule 13)
- Decisions: D-B4, D-B5, D-C7, D-C8

### operations.email-change-confirm — NEW

The right code within 15 minutes and 5 tries, in one unit of work: sets the new address, marks it verified,
ends every open email code, link and change of the person, and records an audit entry. Then the old address
gets a security notice and every other session and trusted device of the person ends; this session stays.
A wrong code counts a try; a 6th try or an expired code is refused; when the address belongs to another
account, the confirm fails like a wrong code. Linked Google / Apple sign-in keeps working.

- Source: intake-files/BRIEF.md:27-29, :72, :124-125 (rule 13), :128-131 (rule 15), :133 (rule 17)
- Decisions: D-B4, D-B5, D-B6, D-C7

### operations.email-change-cancel — NEW

A person cancels their pending email change; its code stops working. Cancelling when nothing is pending is
not an error.

- Source: intake-files/BRIEF.md:28-29, :73, :132 (rule 16)
- Decisions: D-B4

### operations.api-key-create — CHANGED

Creating an organization API key now also needs a strong re-sign-in; the scope list may be left out (the
default is in `access.api-key-default-scopes`); the answer now includes the key's scopes. Otherwise as
today: the replay-protection key is still required and the secret is shown once.

- Source: intake-files/BRIEF.md:24-25, :39-40, :74, :110-115 (rules 9, 10)
- Decisions: D-B3, D-B10, D-C12

### operations.api-key-rotate — CHANGED

Rotating an organization API key now also needs a strong re-sign-in; otherwise as today (the new key keeps
the old key's scopes).

- Source: intake-files/BRIEF.md:24-25, :75, :110 (rule 9)
- Decisions: D-B3

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.password-routes-removed` | the four password routes exist in the code behind a switch that is off, so they answer not found | the code is gone; the four routes still answer not found | BRIEF rule 20 |
| `operations.passkey-list` | each passkey shows its device kind, backup state, connection types, when added and when last used; no fixed order | adds the name; newest first | D-C9 |
| `operations.api-key-create` | needs `api-key:manage` and the replay-protection key; the scope list is required; the answer has no scopes | also needs a strong re-sign-in; the scope list is optional; the answer includes the key's scopes | D-B3, D-B10 |
| `operations.api-key-rotate` | needs `api-key:manage` | also needs a strong re-sign-in | D-B3 |
