# api-key-safety

Status: ready
Kind: screen
Depends on: none (a strong re-sign-in exists today; passkey-re-sign-in is not required)

## Stories

- As an organization admin holding api-key:manage I want creating or rotating an API key to ask for a fresh strong re-sign-in so that a stolen session alone cannot mint a long-lived credential.
- As an organization admin holding api-key:manage I want to create a key without listing scopes and get everything I may grant, with the key's scopes in the answer, so that a full key is one step and I see exactly what it holds.
- As a security reviewer I want a key made by default never to hold a permission its creator lacks so that a default cannot escalate.

## Rules

- Creating and rotating need a strong re-sign-in on the caller's own session; a caller signed in with an API key still cannot create or rotate keys (access.api-key-strong-step-up).
- A scope list left out becomes every permission the creator may grant at that moment — the catalog limited to what the creator holds, as stored now; an empty list or more than 50 is refused as invalid; the existing grant check runs on the final list (access.api-key-default-scopes).
- The create answer includes the key's scopes; the replay-protection key is still required and the secret is still shown once (operations.api-key-create).
- Rotating keeps the old key's scopes, as today (operations.api-key-rotate).

## Acceptance criteria

- Creating or rotating an API key without a strong re-sign-in is refused; with one it works as before — intake-files/BRIEF.md:173
- Creating an API key without scopes stores exactly the permissions the creator may grant and returns them; an empty list is refused as invalid; a creator never gets a scope they do not hold — intake-files/BRIEF.md:174

## Work items

- access.api-key-strong-step-up
- access.api-key-default-scopes
- operations.api-key-create
- operations.api-key-rotate
