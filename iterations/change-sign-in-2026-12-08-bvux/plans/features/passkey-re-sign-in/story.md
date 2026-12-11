# passkey-re-sign-in

Status: ready
Kind: flow
Depends on: passkey-names

## Stories

- As a signed-in person with a passkey, with or without two-factor sign-in, I want to re-sign-in with my passkey so that I confirm a sensitive action with what I already use.
- As a security reviewer I want an authenticator app or passkey added during a weak re-sign-in to open only a weak window for 72 hours, and always on the session that added it, so that a borrowed email-code window cannot be turned into a strong one.
- As a security reviewer I want a passkey re-sign-in challenge bound to the person and the session that asked for it so that it can neither be replayed elsewhere nor sign anyone in.

## Rules

- Open to every person with a live passkey, two-factor or not; only my own live passkeys are offered and accepted; I must verify on the device (access.passkey-step-up).
- A passkey re-sign-in is strong; a not-settled passkey's is weak; a weak window adds sign-in ways but never revokes, removes or mints a credential (access.step-up-factors).
- An authenticator app or passkey added during a re-sign-in by email code or by a not-settled factor is not settled for 72 hours, and is never settled on the session that added it; one added under a settled authenticator-app or settled passkey re-sign-in is settled at once; existing passkeys are settled (access.second-factor-settle-rule).
- Each passkey keeps until when it is not settled and the session that added it (data.passkey-settle-marks).
- A passkey re-sign-in does not mark the session two-factor verified and does not satisfy an organization that requires two-factor sign-in (access.passkey-not-second-factor).
- The challenge belongs to the person and the session, works once; a sign-in challenge never re-signs-in and a re-sign-in challenge never signs in (access.step-up-challenge-binding).
- Two steps — ask for a challenge, answer it — and the answer says the re-sign-in succeeded with the factor "passkey"; every attempt, success or failure, is audited (operations.passkey-step-up).
- Every new message exists in English and Spanish (quality.i18n-en-es); every attempt writes an audit entry (quality.audit-new-actions).

## Acceptance criteria

- A person with a passkey (with or without two-factor sign-in) can re-sign-in by passkey and is told the re-sign-in succeeded with the factor "passkey" — intake-files/BRIEF.md:168
- After a settled passkey re-sign-in, a strong-only action (for example revoking a session) succeeds — intake-files/BRIEF.md:169
- A passkey added during an email-code re-sign-in opens only a weak window for 72 hours (and always on the session that added it): a strong-only action is refused, adding a passkey is allowed — intake-files/BRIEF.md:170
- A sign-in challenge cannot be used for a passkey re-sign-in, and a re-sign-in challenge from another session is refused — intake-files/BRIEF.md:171
- A passkey re-sign-in does not make the session count as two-factor verified — intake-files/BRIEF.md:172

## Work items

- access.passkey-step-up
- access.step-up-factors
- access.second-factor-settle-rule
- access.passkey-not-second-factor
- access.step-up-challenge-binding
- data.passkey-settle-marks
- operations.passkey-step-up
- quality.audit-new-actions
- quality.i18n-en-es
