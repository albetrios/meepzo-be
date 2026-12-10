`src/domains/tenancy/sub-domains/organization/organization-api-key/`

# Organization API keys (nested resource)

Parent: [organization](../organization.overview.md)

## Purpose

Lifecycle service for organization-scoped API keys — create, list, rotate, revoke, and authenticate-by-prefix (the `X-Api-Key` middleware resolves keys through this sub-domain).

## Layout

- `organization-api-key.controller.ts` / `organization-api-key.service.ts` — thin HTTP + application layer (create/rotate/revoke/authenticate)
- `organization-api-key.repository.ts` / `organization-api-key.schema.ts` — persistence (hash + display prefix, soft-delete)
- `organization-api-key.dto.ts` / `organization-api-key.validator.ts` / `organization-api-key.serializer.ts` / `organization-api-key.types.ts` — request/response shaping
- `workers/` — tombstone-retention worker (hard-deletes soft-deleted keys after the retention window)
- `seed/` — seed contribution
- `__tests__/unit/` — service/validator/serializer/worker unit suites

## Key invariants

- The raw secret (`ak_…`, 32 random bytes) is returned **once** at create/rotate; only its `sha256` hash is stored, with an 8-char display prefix for identification — there is no way to re-read a secret.
- Key scopes are constrained by the caller's own grants: `assertCallerCanGrantPermissionCodes` rejects granting permission codes the caller cannot grant.
- **Minting a key needs a strong re-sign-in.** Create and rotate run `requireStrongRecentStepUpPreHandler` after the `api-key:manage` permission check: the caller must have re-signed-in within the last 10 minutes with a code (`mfa`, `email_code`) or a settled passkey (`passkey`); a provisional factor does not count. A refusal is 403 `errors:strongStepUpRequired` with no `reason` (a missing permission is 403 `reason: missing_permission` and comes first), an API-key caller is 401, and both happen before the `X-Idempotency-Key` check — nothing is claimed or cached, so the same key works after the re-sign-in.
- **`scopes` is optional on create.** Left out, the key gets everything the creator can grant right now (`resolveGrantablePermissionCodes`: the catalog ∩ the codes the creator holds, read from Postgres, sorted); the grant check then runs on that list as on a sent one. A creator who can grant nothing gets 403 `errors:cannotGrantPermissionNotHeld`. An empty list or `null` is still 400. The `organization.api_key.create` audit row records `metadata.scopes_defaulted`.
- **Every answer carries the key's stored `scopes`** (create, rotate, list, get, update) — the scopes as stored, not narrowed by the creator's current role.
- **A key never holds more than its creator holds now.** `tenancy.resolve_api_key_for_authentication` returns the stored scopes intersected with the creator's current role permissions, so demoting the creator narrows every key they created on its next request, and promoting them restores it.
- Revocation is soft-delete; hard deletion happens only via the tombstone-retention worker in `workers/`.
- **A key works only while its creator is an active member.** `tenancy.resolve_api_key_for_authentication` also requires the creator's membership in the key's organization to be `active` and the creator's account to be `ACTIVE` and not deleted; a key with no recorded creator (the creator's account was purged) never authenticates. Suspending a member therefore stops every key they created on the next request — including one holding `membership:manage`, which could otherwise PATCH the member back to `ACTIVE` — and reactivating the member revives them. Deleting or leaving the organization still revokes the creator's keys outright.
- **A key works only while its organization is `ACTIVE`.** A suspended or archived organization's keys are refused (401) on their next request, like its members' permissions; reactivating the organization revives them.
- **Authentication itself is never cached.** Every request re-resolves the key against Postgres, so a revoked, expired or deleted-organization key stops working on the very next request rather than at the end of some window. What *is* throttled is the `last_used_at` write: a Redis `SET … NX` claim (`organization-api-key-last-used.throttle.ts`) lets one request per key per minute open the transaction that records it, because that transaction was the only one an authenticated API-key request opened and the `UPDATE` inside it was already a no-op for almost all of them. The claim is never read back — it gates a write, it does not answer a question — which is what keeps it out of the authentication decision.

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> active: create (raw secret shown once)
    active --> active: rotate (new secret, old hash replaced)
    active --> revoked: revoke (soft-delete)
    revoked --> [*]: tombstone-retention worker hard-delete
```
