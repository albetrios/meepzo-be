# Brief — the daily token check rethrows its own failures (a token it cannot decrypt) instead of silently deferring them

## What changes

No screen changes. One backend fix in the channel connection's daily token check
(`channel-connection-token-check.processor.ts`):

1. **A fifth failure action, `own_failure`.** `classifyChannelConnectionTokenCheckFailure` returns
   `own_failure` for any error that is not a `MetaGraphApiError` (today: `defer`). Every network,
   timeout, 5xx and open-circuit failure is already a `MetaGraphApiError` (`callMetaGraph` wraps it
   with `toMetaGraphApiError`), so only our own failures land there: a token that does not decrypt,
   a missing Meta app secret, a code bug.
2. **The daily check rethrows it.** At its two Meta reads — the assigned-account list and each
   account's profile read — an `own_failure` is rethrown: the job fails, takes the queue's 3
   attempts (exponential backoff from 1 minute) and, after the last, goes to the queue's
   dead-letter queue with one Sentry issue (`attachDeadLetterAndAlerting`, every worker).
3. **Every other caller keeps its behaviour.** The callback check (`debug_token`) maps
   `own_failure` to `deferred`, as today (the user's decision). The Instagram account tasks
   (`readAccountBreakReason`) still break only on `break` / `permission`.

## Why

Problem (bug fix process step 1). A connected connection whose stored token cannot be decrypted
(corrupt ciphertext, a failed GCM auth tag, or a key version with no key in
`SECRETS_ENCRYPTION_KEYS`) is checked every hour and silently deferred, forever:

- `decryptFieldSecret` throws a plain `Error` inside `buildMetaGraphTokenRequest`
  (`meta-graph.client.ts:370`), before `callMetaGraph`'s wrapping `try`.
- `classifyChannelConnectionTokenCheckFailure` (`channel-connection-token-check.processor.ts:101`)
  answers `defer` for any non-`MetaGraphApiError`.
- The check logs `app.channel_connection.token_check.deferred` (warn, `failure: "failed: Error"`),
  returns `{ outcome: 'deferred' }`, the job completes: no attempt spent, no dead letter, no Sentry,
  `last_checked_at` and `last_check_error` unchanged — so the hourly sweep re-adds it every hour and
  nobody is told.

This breaks the documented contract: the processor's TSDoc (`processor.ts:590-591`) — "Our own
failures (the database, a token that does not decrypt) are rethrown and take the queue's
attempts" — the worker's TSDoc (`channel-connection-token-check.worker.ts:50-51`) and the queue's
`attempts: 3` comment. The unit test pins the wrong behaviour
(`channel-connection-token-check.processor.unit.test.ts:203`: `new Error('not Meta')` → `defer`).

Options weighed (steps 2–3): (1) the `own_failure` action, rethrown by the daily check — picked:
smallest, matches the contract, covers every own failure; (2) a pre-flight decrypt check in
`readTarget` — a new util, decrypts twice, leaves other own failures silent; (3) break the
connection and notify owners — a key misconfiguration would break every connection at once.

## Affected screens, entities and routes

- Screens: none.
- Entities: none — no schema change, no migration.
- Routes: none.
- Workers: the channel connection token check (queue `channel-connection-token-check`) — a
  connection check whose token does not decrypt now fails the job instead of returning `deferred`.
  The callback check and the Instagram account tasks: unchanged.

## Rules

- Meta down, busy, throttled, its circuit open, a timeout or a 5xx (`MetaGraphApiError` of class
  `outage` / `throttled`) still defers without spending an attempt (F3: the worker is never paused).
- Meta's code 190 still breaks the connection; other `auth` answers are still `permission`;
  `refused` is still `refused`.
- The rethrow keeps the original error (no wrapping that loses its name or stack); the plain token
  never appears in a log or an error message.
- Nothing is written to the connection, its token or its accounts on an own failure (the S26
  re-encryption, done earlier in the first unit, is unaffected).
- Callback check: `own_failure` → `deferred` (pending, as today). Account tasks: no break.
- The documented contract (processor + worker TSDoc, the classifier's TSDoc and type) moves with
  the code.

## Acceptance criteria

- [ ] AC-1: `classifyChannelConnectionTokenCheckFailure(new Error('not Meta'))` is `own_failure`;
      every `MetaGraphApiError` class keeps its action (190 → `break`, `auth` → `permission`,
      `refused` → `refused`, `outage` / `throttled` → `defer`).
- [ ] AC-2 (bug test): a connected connection whose stored token is on the current key version
      but does not decrypt → `processChannelConnectionTokenCheckJob` rejects (red on today's code,
      which resolves `deferred`); the connection's `status`, `last_checked_at`, `last_check_error`
      and its accounts are unchanged; no Meta call is made.
- [ ] AC-3: a non-Meta failure at a profile read is rethrown too (unit).
- [ ] AC-4: Meta down / busy still defers, and the other token-check outcomes are unchanged — the
      token-check unit and integration suites stay green.
- [ ] AC-5: the callback check still counts an own failure as `deferred`; the Instagram account
      tasks do not break an account on one.
- [ ] AC-6 (step 8, automated replay): on the running stack (API + worker), a token-check job for a
      connection with an undecryptable token fails on the worker and lands in the
      `channel-connection-token-check` dead-letter queue after its attempts (or is seen failing
      with its attempts counted); the connection row is unchanged in the database.
- [ ] AC-7: `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check` pass.

## Out of scope

- The callback check (`runChannelConnectionCallbackChecks` / `workCallbackCheck`) — kept as is.
- The Instagram account tasks, the sending path, the field-secret util, the Meta client.
- Telling owners to reconnect on an undecryptable token (option 3), any schema change, the frontend.
- No re-test on a real Instagram account (bug fix process v4, step 8).
