# Brief — `is_private` is a fact for our login, and the real risk is a switch to a personal account

## What changes

No screen changes. fix-loose-ends R4 documented `is_private` as "not served by Meta"; that is true of the API, but the value
itself is not unknown:

1. **A — docs (now):** our login connects only professional (Business or Creator) accounts, and Instagram does not let a
   professional account be private — an owner must first switch it to a personal account. So `is_private` is `false` by
   construction for a connected account. The OpenAPI description, the TSDoc and the editor warning's comment say so.
2. **B — detection (deferred):** the real way an account "goes private" is a switch to a personal account, which should break
   our access (profile reads fail, webhooks stop). A health problem "no longer a professional account" replacing the dead
   `account_private` warning waits on an owner test that shows which error Meta returns after the switch.

## Why

The user asked for an alternative to `is_private` from any API pull (2026-12-03). Checked that day: the IG User node (Graph
v27.0) has no `is_private`; the old Graph "Instagram User" node's reference page is gone (404); business discovery reads other
accounts' public fields; Instagram Login `/me` has `account_type` only. Scraping instagram.com breaks Meta's Platform Terms.

## Affected screens, entities and routes

- Screens: none
- Entities: InstagramAccount (`is_private` — docs only)
- Routes: the Instagram account answer — the `is_private` description only, no shape or value change

## Rules

- No code behaviour, route, table or answer change; no migration.
- The professional-account rule rests on third-party guides (Instagram's own help page was not reachable) — say so where it is
  written as unverified by Meta.
- Tests: only the tests the change reaches (the user's rule for this branch).

## Acceptance criteria

- [ ] The OpenAPI `is_private` description and every TSDoc that described it say "always false for a connected account — a
      professional account cannot be private", not "not served".
- [ ] B and its owner test are recorded in `plans/pending-and-deferred.md`.

## Out of scope

B's build (after the owner test); `account_type` (stays "not served"); meepzo-fe (backend only).
