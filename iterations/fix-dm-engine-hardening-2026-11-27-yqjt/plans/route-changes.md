# Route changes — fix-dm-engine-hardening-2026-11-27-yqjt

Mode initial · Intake mode brief · Intake hash `26350e2b4876` · 2026-11-27 · Stage: Step 5 (route review, sub-domains 1–7 final).
Proposals; the built truth is `docs/routes.txt`. `Built` filled at Close (R22, 2026-11-28): the final method + path and the
local commit; the explanation is the [AS-BUILT](../AS-BUILT.md#rows) row.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Sending | 0 | 1 | 0 |
| Billing | 0 | 1 | 0 |
| Channel connections | 0 | 2 | 0 |
| Segments | 0 | 0 | 0 |
| **Total** | **0** | **4** | **0** |

## Sending

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED: `direct_messages.resets_on` | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/sending-status` | instagram-account · read | the account's sending status | `BRIEF.md:59`, R2 | `GET /api/v1/app/social/instagram/accounts/:channel_account_id/sending-status` — `resets_on` = the period end's UTC date with `BILLING_PERIOD_COUNTERS_ENABLED` ([D45](decisions.md)) · R4, `54c49013` |

## Billing

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-2 | CHANGED: `direct_messages.resets_on` | GET | `/api/v1/billing/entitlements` | as built | the organization's entitlements | `BRIEF.md:59`, R2 — built in R4 (the value comes from the app's month count; AS-BUILT R3) | `GET /api/v1/billing/entitlements` — the same value (read from the app's month count) · R4, `54c49013` |

## Channel connections

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-3 | CHANGED: behaviour | POST | `/api/v1/app/social/channel-connections/{provider}/deauthorize` | public (Meta-signed) | Meta's deauthorize callback | `BRIEF.md:40`, R3 | `POST /api/v1/app/social/channel-connections/:provider/deauthorize` — queues paced checks, answer unchanged ([D55](decisions.md)) · R20, `ecc15914` |
| RC-4 | CHANGED: behaviour | POST | `/api/v1/app/social/channel-connections/{provider}/data-deletion` | public (Meta-signed) | Meta's data-deletion callback | `BRIEF.md:40`, R3 | `POST /api/v1/app/social/channel-connections/:provider/data-deletion` — clears that person's `provider_user_id`, queues checks, answer unchanged · R20, `ecc15914` |

## Segments

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-5 | ~~CHANGED: output adds `is_stale`~~ — **dropped** (D47): no route change; the existing `is_counting` is reused | POST | `/api/v1/app/segments/audience-count` | automation · read | the segment audience count | routes-final § 7 BC4, D47 | not changed: `POST /api/v1/app/segments/audience-count` keeps its shape; a viewer meeting the recount lease gets `is_counting: true` · R6, `f9dc2b68` |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET …/sending-status` | output | `resets_on` = the first day of the next calendar month in the organization's time zone | `resets_on` = the end of the current billing period (rolled forward) | O3, F19 |
| RC-2 | `GET /api/v1/billing/entitlements` | output | the same calendar-month date | the same billing-period end | O3, F19 |
| RC-3 | `POST …/deauthorize` | behaviour | matches the signed id against account or business ids and revokes; else emails the team | records a paced token check; revokes only the connections whose token Meta reports invalid; still answers 200 | F7, v3 7.1–7.2 |
| RC-4 | `POST …/data-deletion` | behaviour | erases the matched business account's profile and posts | erases **that person's** data; business data only when the business disconnects; still answers Meta's `{ url, confirmation_code }` | F7, `BRIEF.md` decision 3 |
| RC-5 | `POST /api/v1/app/segments/audience-count` | output | a cache miss runs the 2 s count for every caller | ~~the last value with `is_stale: true` while one recount runs~~ — dropped: one viewer recounts under a lease, the others get `is_counting: true` | F24, D32, D47 |

No route is added: duplicates are a metric only (O5).

## Also changed during the build (not proposals)

| Route | What changed | Built |
| --- | --- | --- |
| `POST /api/v1/app/social/channel-connections/meta/webhooks/instagram` (route 61, Meta-facing) | a full store (no slot within the limiter's wait) answers `503` + `Retry-After` instead of falling through to a `500`; not flag-gated ([D60](decisions.md) (4)) | R19, `945e927d` |
| `GET /api/v1/app/social/instagram/webhook-events` (route 62) | with `SCALED_SWEEPS_ENABLED` a done event shows its masked `payload` for 72 h (was `null`); new values `event_kind` `unsend`, `skip_reason` `erased`, `unsent` ([D54](decisions.md)) | R15, `ecc15914` |
| `POST /internal/ops/circuit-breakers/:circuit_name/reset`, `GET /internal/ops/circuit-breakers`, `/readyz` (operations) | the circuit list gains `meta_send` and `meta_token` ([D59](decisions.md) (3)) | R18, `e65edd31` |

No route was added or removed (`docs/routes.txt`: 207 routes).
