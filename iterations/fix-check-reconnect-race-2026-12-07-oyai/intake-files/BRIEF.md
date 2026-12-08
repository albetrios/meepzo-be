# Brief — a check that read the old token never breaks or revokes the connection after a reconnect

## What changes

No screen changes. Two background checks act on Meta's answer about the token they read; after
this fix each acts only while the connection still holds that same token:

1. **The token check job** (`channel-connection-token-check`, MC10): its connection break (code 190
   → connection and every connected account `error`, lanes stopped, reconnect notices), its
   one-account breaks (`account_not_shared`, `wrong_permission`) and its check stamp
   (`last_check_error`, `scopes`) are skipped, as outcome `superseded`, when a reconnect replaced the
   token between the check's read and its write.
2. **The callback check duty** (`work-channel-connection-checks`, CC1/CC4): its revoke on an invalid
   `debug_token` (accounts revoked, data erased on `data_deletion`, connection revoked, token
   deleted) is skipped when the token changed; the check stays `pending` and is asked again on a
   later minute with the current token.

The guard (option A, approved 2026-12-07): every verdict write first locks the connection row
(`FOR UPDATE` — the same first lock a login's upsert takes) and compares the stored token ciphertext
with the one the check read; different or missing → no write. Same pattern as the S26 re-encrypt
(`replaceEncryptedAccessToken({ previousEncryptedAccessToken })`).

## Why

A reconnect keeps the same `app.channel_connections` row and leaves it `connected`, so the only
guard today (`status = 'connected'`) passes. A check that started before the reconnect then breaks
the fresh connection (accounts `error`, lanes stopped, false reconnect notices) or — the callback
check — revokes it, deletes the new token and, on a data-deletion callback, erases the data. The
owner who just reconnected is the one hurt.

## Affected screens, entities and routes

- Screens: none
- Entities: channel connection (`app.channel_connections`), channel connection token
  (`app.channel_connection_tokens`), channel account (`app.channel_accounts`), channel connection
  check (`app.channel_connection_checks`) — no column or migration change
- Routes: none (workers only: the token check queue's job and its callback-check duty)

## Rules

- A verdict write applies only while the stored token ciphertext equals the one the check read; the
  check holds the connection row lock while it compares and writes, in the same unit.
- Lock order stays connection row → token → accounts (the login's order), so a check and a login
  never deadlock.
- A skipped write is logged (`…superseded`) and counted as its own outcome; it sends no notice.
- A key rotation (re-encrypt) between read and write also reads as "changed": the write is skipped
  and the next run re-checks — safe.
- With no reconnect in between, behaviour is exactly as today.

## Acceptance criteria

- [ ] Token check: Meta code 190 after a reconnect replaced the token → connection and accounts stay `connected`, no notice, outcome `superseded`.
- [ ] Token check: an account missing from the list / refused for a permission after a reconnect → the account stays `connected`.
- [ ] Token check: a permission refusal after a reconnect → the new login's `scopes` and `last_check_error` unchanged.
- [ ] Callback check: `debug_token` invalid after a reconnect → nothing revoked or erased, token kept, check still `pending`.
- [ ] Without a reconnect, every existing token-check and callback-check test passes unchanged.
- [ ] Step 8 webhook replay through the running stack still processes an event for the account.

## Out of scope

Senders, webhook intake and other workers that break an account on a live Meta error (not from an
earlier snapshot); a login-generation column (option B); the frontend; Meta app settings.
