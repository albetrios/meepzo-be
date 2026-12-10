# Data — change-sign-in

Answers: what is stored, owned by whom, related how, kept how long, removed how.

The diagrams and the per-table detail live in [`../db-changes.md`](../db-changes.md) and are not repeated
here: [webauthn_credential · CHANGED](../db-changes.md#webauthn_credential--changed) ·
[verification_token · CHANGED (one more kind)](../db-changes.md#verification_token--changed-one-more-kind) ·
[user · EXISTING](../db-changes.md#user--existing) (password columns kept). The trusted devices, the recovery codes, the
authenticator app and the organization API keys are used as they are: no stored field changes.

### data.passkey-name — NEW

Every passkey carries a name its owner sees and can change: 1–100 characters after trimming, not unique
(two passkeys of one person may share a name). No passkey is ever without one: passkeys that exist before
this change receive a readable default. The name lives and ends with its passkey and is seen only by its
owner.

- Source: intake-files/BRIEF.md:32-33, :57, :143-146 (rule 19)
- Decisions: D-C9

### data.passkey-settle-marks — NEW

Every passkey records whether it is settled yet: until when it is not settled (72 hours after it was added)
and on which session it was added. The marks are set only when the passkey is added during a re-sign-in by
email code or by a factor that is not settled itself; a passkey added under a settled authenticator-app or
settled passkey re-sign-in, and every passkey that exists before this change, carries none (settled).

- Source: intake-files/BRIEF.md:57, :87-91 (rule 2)
- Decisions: D-B2, D-F1

### data.email-change-code — NEW

A pending email change is kept as a single-use code of its own kind, beside the sign-in code and the
confirm-email link, owned by the person and holding the requested new address. A person has at most one
pending change: a new request ends the earlier one. It ends when confirmed, cancelled, used up (5 tries)
or expired (15 minutes). No stored field is added to any record.

- Source: intake-files/BRIEF.md:26-29, :58, :121-122 (rule 12), :132 (rule 16)
- Decisions: D-B4, D-C7

### data.password-columns-kept — NEW

The four password fields on the person's record — the stored password, the failed sign-in count, the
locked-until time and the last password change — stay in this iteration, with the rules attached to them,
but nothing reads or writes them any more; a follow-up drops them once this is live. The "password" kind of
sign-in way stays recognised for the old revoked records.

- Source: intake-files/BRIEF.md:37-38, :60, :150-154 (rule 20), :187
- Decisions: D-B8, D-C11

## Before → after

none — every requirement here is NEW.
