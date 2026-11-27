# Route changes — fix-dm-engine-hardening-2026-11-27-yqjt

Mode initial · Intake mode brief · Intake hash `26350e2b4876` · 2026-11-27 · Stage: Step 5 (route review, sub-domains 1–7 final).
Proposals; the built truth is `docs/routes.txt`.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Sending | 0 | 1 | 0 |
| Billing | 0 | 1 | 0 |
| Channel connections | 0 | 2 | 0 |
| Segments | 0 | 0 | 0 |
| **Total** | **0** | **4** | **0** |

## Sending

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED: `direct_messages.resets_on` | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/sending-status` | instagram-account · read | the account's sending status | `BRIEF.md:59`, R2 |

## Billing

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-2 | CHANGED: `direct_messages.resets_on` | GET | `/api/v1/billing/entitlements` | as built | the organization's entitlements | `BRIEF.md:59`, R2 — built in R4 (the value comes from the app's month count; AS-BUILT R3) |

## Channel connections

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-3 | CHANGED: behaviour | POST | `/api/v1/app/social/channel-connections/{provider}/deauthorize` | public (Meta-signed) | Meta's deauthorize callback | `BRIEF.md:40`, R3 |
| RC-4 | CHANGED: behaviour | POST | `/api/v1/app/social/channel-connections/{provider}/data-deletion` | public (Meta-signed) | Meta's data-deletion callback | `BRIEF.md:40`, R3 |

## Segments

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-5 | ~~CHANGED: output adds `is_stale`~~ — **dropped** (D47): no route change; the existing `is_counting` is reused | POST | `/api/v1/app/segments/audience-count` | automation · read | the segment audience count | routes-final § 7 BC4, D47 |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET …/sending-status` | output | `resets_on` = the first day of the next calendar month in the organization's time zone | `resets_on` = the end of the current billing period (rolled forward) | O3, F19 |
| RC-2 | `GET /api/v1/billing/entitlements` | output | the same calendar-month date | the same billing-period end | O3, F19 |
| RC-3 | `POST …/deauthorize` | behaviour | matches the signed id against account or business ids and revokes; else emails the team | records a paced token check; revokes only the connections whose token Meta reports invalid; still answers 200 | F7, v3 7.1–7.2 |
| RC-4 | `POST …/data-deletion` | behaviour | erases the matched business account's profile and posts | erases **that person's** data; business data only when the business disconnects; still answers Meta's `{ url, confirmation_code }` | F7, `BRIEF.md` decision 3 |
| RC-5 | `POST /api/v1/app/segments/audience-count` | output | a cache miss runs the 2 s count for every caller | the last value with `is_stale: true` while one recount runs; then the fresh value | F24, D32 |

No route is added: duplicates are a metric only (O5).
