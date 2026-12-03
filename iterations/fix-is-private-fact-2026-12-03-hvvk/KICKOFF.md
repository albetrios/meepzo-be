# KICKOFF — fix-is-private-fact-2026-12-03-hvvk

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | fix-is-private-fact-2026-12-03-hvvk |
| Process | lite (one plan step, one go) |
| Mode | initial (Baseline none) |
| Intake | brief · 1 received (BRIEF.md) · from scratch · placed 2026-12-03 · Intake hash `b46ea411fd82` · Schema-routes — |
| Sources | fix-loose-ends-2026-12-03-acof R4 (P120) and its deferred `account_private` warning; the user's question of 2026-12-03 |
| Branch | feat/instagram-automation |
| Date | 2026-12-03 |

## 2. Goal and scope

**Goal:** `is_private` is described as what it is for our login — `false` by construction, since a professional account cannot
be private — and the real risk (a switch to a personal account) is recorded with the owner test that unlocks its detection.

**Today:** the OpenAPI description and four TSDoc notes say "not served by Meta"; the editor's `account_private` warning
(`automation.service.ts`) reads `is_private` and never fires.

**In scope:** A (docs, [H-D1](plans/decisions.md)). **Out of scope:** B's build, `account_type`, meepzo-fe — recorded in
[plans/pending-and-deferred.md](plans/pending-and-deferred.md).

## 3. Locked decisions

- H-D1 scope A now, B deferred; H-D2 fix, lite, backend only; H-D3 same branch, one push after the freeze, affected tests only —
  RED (the user's "yes go ahead" to A + B-deferred, 2026-12-03; the process as for the last iterations).

All in [plans/decisions.md](plans/decisions.md).

## 4. Features and order

R1 → R2 (Close).

## 5. ROUTE

| Row | What | Kind | Depends on | Build with | Proves | Status |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | A: the OpenAPI `is_private` description (`tooling/openapi/response-map/schemas/app.ts`, regenerated) and the TSDoc in `instagram-account.types.ts`, `instagram-account.repository.ts`, `instagram-account-extension.service.ts`, `channel-account.types.ts` and the comment in `automation.service.ts` say "`false` for a connected account — a professional account cannot be private"; the professional-account rule marked unverified by Meta; B and its owner test in `plans/pending-and-deferred.md` | docs | — | `be-api-contract-guard`, `be-openapi-multilingual`, `be-tsdoc-export-guard` | AC-1, AC-2 | open |
| R2 | Close: the reached tests, `pnpm validate`, `pnpm tsdoc:check`, `pnpm docs:check`, SonarQube, acceptance, AS-BUILT, the test report; done → frozen → one push | verify | R1 | the Close gates | all | open |

## 6. Done when

Every AC in [plans/acceptance.md](plans/acceptance.md) passes, the iteration is frozen and pushed once.
