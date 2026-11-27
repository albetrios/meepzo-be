# KICKOFF — fix-dm-engine-hardening-2026-11-27-yqjt

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-dm-engine-hardening-2026-11-27-yqjt` (fix, Process full) |
| Mode | initial (Baseline none); the frozen `feat-instagram-dm-sending-2026-11-23-oxak` is read through its `AS-BUILT.md` and the code at `2909391` |
| Intake | mode `brief` · note "1 received (BRIEF.md) · from scratch" · placed 2026-11-27 · Intake hash `26350e2b4876` · Schema-routes — |
| Owner | Claude (D6) |
| Branch | `feat/instagram-automation`, one PR with the frozen iteration (D5); no commit or push until the owner confirms (D4) |
| Date | 2026-11-27 (IST) |
| Repositories | backend only; meepzo-fe reads RC-1, RC-2 and RC-5 from `plans/frontend-route-map.md` later |

## 2. Goal and scope

**Goal.** The frozen Instagram DM engine is correct at rest, but it breaks under deploys, outages, viral posts, growth and
month-end. This iteration makes every DM go out once (or a duplicate gets caught), leaves nothing stuck, makes sweeps
keep up at any scale, keeps every tenant fair, counts the quota by billing period, and handles Meta's callbacks correctly. It
fixes the 37 review findings of the owner's design review (F1–F37, listed in `plans/coverage.md`).

**In scope:** the seven steps of `intake-files/BRIEF.md` (0 see it · 1 counters · 2 fence · 3 resume · 4 sweeps · 5 fairness ·
6 callbacks), in the nine sub-domains of [`plans/routes-final.md`](plans/routes-final.md), plus the shared infrastructure rules K1–K13.
5 routes change (none added or removed). 5 new tables, 9 changed. 23 background pieces.

**Out of scope:** meepzo-fe screens (D4); preventing every duplicate (D1, A4); cross-process fair queueing in Redis (P32);
the frozen iteration's deferred items other than #8, #15, #20 (D11); the referral program, the malware scan, later features.

## 3. Locked decisions

| # | Decision |
| --- | --- |
| D1 | A rare duplicate DM is detected and alerted by three nets, not prevented |
| D2 | The quota follows the billing period, rolled forward without waiting for Stripe |
| D3 | A data-deletion request erases that person's data; business data when the business disconnects |
| D4–D6 | A new backend-only fix iteration; Owner "Claude"; no commit or push until confirmed |
| D5 | Stays on `feat/instagram-automation` (a deviation from the iteration rule's branch name) |
| D7 | Masked webhook payloads kept 72 h for replay |
| D8 | Cutover carries the current calendar-month count into the current period |
| D9, D22 | One env flag per step: `BACKLOG_ALERTS_ENABLED`, `BILLING_PERIOD_COUNTERS_ENABLED`, `SEND_FENCE_ENABLED`, `RESUME_SWEEPS_ENABLED`, `SCALED_SWEEPS_ENABLED`, `FAIR_SENDING_ENABLED`, `META_CALLBACK_VERIFY_ENABLED`; the fence is an incompatible release |
| D10 | Duplicates are a metric and alert only (no route) |
| D11, D18–D20 | Frozen #8, #15, #20 absorbed: one owned account test; a test never extends a stop; 2 store connections per organization, capped at a quarter of the pool |
| D12 | Verify what we can; the rest AMBER (A1–A6) |
| D13 | Proof: k6 at 10k accounts + 3 chaos tests |
| D14 | Alerts tiered per duty |
| D15 | Lowest correct layer; reuse or improve before creating |
| D16, D17 | A bulk-action table; tag and automation counts as deltas |
| D21, D23, D24 | The new tables in `app`; short retention; Free period monthly from creation day |
| D25–D34 | Every route-review sub-domain confirmed final; RC-5 adds `is_stale` |

Full rows: [`plans/decisions.md`](plans/decisions.md).

## 4. Features and order

All are flow features (no screens), built in this order: [see-it](plans/features/see-it/story.md) →
[counters](plans/features/counters/story.md) → [fence](plans/features/fence/story.md) →
[resume](plans/features/resume/story.md) → [sweeps](plans/features/sweeps/story.md) →
[fairness](plans/features/fairness/story.md) → [callbacks](plans/features/callbacks/story.md).

## 5. ROUTE

Driver: a NEW table → `docs/getting-started/staged-build-prompt.md`; a CHANGE, flow or background piece → `/be-build-requirement`.
Specs cite `plans/routes-final.md` sections. Every row ships behind its step's flag (K2).

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | See it: backlog-age gauges per duty, the D14 alerts, the duplicate metric, the canary account (K3, WC-1, WC-2) | background | — | `/be-build-requirement` · be-workers-events | AC-2 (gauges exist) | Claude | done — revised → AS-BUILT #1 |
| R2 | The seven env flags + the layer global test + the enqueue-backed global test (K1, K2) | feature | — | `/be-build-requirement` · be-env-schema-add | AC-2, AC-16 | Claude | done — revised → AS-BUILT #2 |
| R3 | Billing period read: `readQuotaPeriod`, roll-forward, Free period, trial → paid carry; RC-2 (§ 1 BPC1–BPC3) | sub-domain | R2 | `/be-build-requirement` · be-api-contract-guard | AC-11 | Claude | done |
| R4 | Month counts by period + cutover + give-back to the stored bucket + notice dedupe + meter cache; RC-1 (§ 6 SN1–SN5, SNC1–SNC2, WC-3, WC-4) | table | R3 | `/be-build-requirement` · be-schema-generator chain | AC-3, AC-10 | Claude | done |
| R5 | (revised → AS-BUILT #4) Delta counters: the L1 helper, `app.contact_tag_count_deltas`, `app.automation_count_deltas`, the fold duty with drift recount (§ 4 CT3–CT5, § 5 AU5, WC-5) | table | R2 | staged-build prompt | AC-16 | Claude | done |
| R6 | Meta usage meter (edge flush, never awaited), top-caller brake, versioned write-through cache (K10), segment count lease + `is_stale`; RC-5 (§ 2 CC5–CC6, § 7 BC4, WC-6) | feature | R2 | `/be-build-requirement` · be-read-cache-guard | AC-16 | Claude | in progress |
| R7 | Sending tables: attempt facts, `connection_failures`, `app.instagram_unmatched_echoes` (§ 6.A.3) | table | R4 | staged-build prompt · be-rls-tenant-isolation-guard | AC-1 | Claude | open |
| R8 | The fence: the leased-claim L1 helper, compose before, writes and checks inside, the Meta id first and unfenced, three duplicate nets, settle by facts, 5xx private reply → unknown, reopen job id, echoes held (§ 6.A SNM1–SNM7, SNM9, § 8 WH8, WC-7–WC-9) | sub-domain | R7 | `/be-build-requirement` | AC-1, AC-6 | Claude | open |
| R9 | Worker drain (K6, SNM8, WC-10) | background | R8 | `/be-build-requirement` · be-workers-events | AC-7 | Claude | open |
| R10 | The incompatible settings release + rollback runbook (§ 6 SN12) | feature | R8, R9 | `/be-build-requirement` · be-path-to-production (runbook) | AC-2 | Claude | open |
| R11 | `app.contact_bulk_actions` + pieces committing their cursor + the resume duty (§ 4 CT1–CT2, WC-12) | table | R2 | staged-build prompt | AC-8 | Claude | open |
| R12 | (revised → AS-BUILT #2) Broadcast resume cursor + resume duty + the add / done lock + organization-first (§ 7 BC1, BC2, BC5, WC-11) | sub-domain | R11 | `/be-build-requirement` | AC-8 | Claude | open |
| R13 | `endRun()` + the 7-day expiry on the repair duty, DB clock, late answers honoured, lazy expiry (§ 5 AU1–AU4, WC-13) | sub-domain | R5 | `/be-build-requirement` | AC-9, AC-17 | Claude | open |
| R14 | Missed-comment due-date sweep: the L1 due-date helper, the column, the gap trigger, the usage share (§ 3 IA1–IA3, WC-14) | sub-domain | R2 | `/be-build-requirement` | AC-9, AC-17 | Claude | open |
| R15 | Webhook hygiene: the flood window, masked payload 72 h + replay script, unsend, erased skip, advisory-locked dedupe, DB clock, the visible backlog + indexed pick-up (§ 8 WH1, WH4–WH7, WH9, WH10, WC-17) | sub-domain | R13 | `/be-build-requirement` | AC-4 | Claude | open |
| R16 | App workers: parts 60 days ahead, one detach per transaction, the default-part alert, recipients split, clean-up of the new tables (§ 9 AW1–AW4, § 7 BC3, WC-16, WC-18, WC-23) | sub-domain | R5, R7, R11, R15, R20 | `/be-build-requirement` · be-db-migration-maintainer | AC-9 | Claude | open |
| R17 | Sending fairness: admission before enqueue, the atomic gate 1, jittered deadline backoff, the organization-scoped app-limit stop, the owned account test + held-lane wake, organization-first (§ 6 SN6–SN10, SN13, K4, K7, WC-15, WC-19, WC-20) | sub-domain | R8 | `/be-build-requirement` | AC-12, AC-13, AC-17 | Claude | open |
| R18 | L1: priority classes in the slot limiter, a circuit per class, the atomic Redis lock reuse (K5, K8, K9, § 2 CC7) | feature | R17 | `/be-build-requirement` · be-production-hardening-guard | AC-17 | Claude | open |
| R19 | Per-conversation intake + the fair webhook store (§ 8 WH2, WH3, WC-22); last of step 5, after R5 | sub-domain | R5, R17, R18 | `/be-build-requirement` | AC-12 | Claude | open |
| R20 | Meta callbacks: `app.channel_connection_checks`, the `/me` id, verify before revoke, person-scoped erasure, the paced check, the owner notice; RC-3, RC-4 (§ 2 CC1–CC4, WC-21) | sub-domain | R2 | staged-build prompt + `/be-build-requirement` | AC-14 | Claude | open |
| R21 | Proof: k6 at 10k accounts (+ EXPLAIN, A6) and the three chaos tests (D13) | flow | R1–R20 | `/be-build-requirement` · be-chaos-test-maintainer | AC-5, AC-9 | Claude | open |
| R22 | Close: map all 37 findings, `plans/acceptance.md`, `AS-BUILT.md` summary, `frontend-route-map.md`, the gates | flow | R21 | be-kickoff-iteration › Close | AC-15, AC-16 | Claude | open |

Findings per row: R1 F22 · R3–R4 F10, F19, F21 · R5 F14 · R6 F3, F20, F21, F24 · R8 F1, F3, F15, F16, F18, F33 · R9 F8 ·
R11–R12 F5, F25 · R13 F4, F31 · R14 F13 · R15 F11, F28, F30, F35, F37 · R16 F26, F32, F36 · R17 F2, F6, F9, F17, F29, F33 ·
R18 F27, F34 · R19 F12, F23 · R20 F7 (all 37).

## 6. Requirements index

[data](plans/requirements/data.md) · [access](plans/requirements/access.md) · [operations](plans/requirements/operations.md) ·
[background](plans/requirements/background.md) · [notifications](plans/requirements/notifications.md) ·
[realtime](plans/requirements/realtime.md) (n/a) · [integrations](plans/requirements/integrations.md) ·
[files](plans/requirements/files.md) · [quality](plans/requirements/quality.md): 67 dotted identifiers, every one used by
a feature.

## 7. Open AMBER items

| # | Item | Safe default |
| --- | --- | --- |
| A1 | Meta's deauthorize payload id | verify before revoke works for any id |
| A2 | `X-App-Usage` on system-user calls | per-connection usage stays the guard; the brake reads it when present |
| A3 | Echo fields for buttons and templates | fingerprint = recipient + text + attachment id |
| A4 | A Meta DM idempotency key | none assumed (D1) |
| A5 | The host's kill grace period | drain within the existing 15 s budget |
| A6 | Query plans and autovacuum | indexes per agent-os; EXPLAIN in R21 |
| D27 | The account test stays on the lanes; the due time on `app.instagram_accounts` | taken from the code |

## 8. Standing deviations

n/a: Baseline none. The frozen iteration's open owner questions #8, #15 and #20 are resolved here (D18–D20).
Its other items stay with it.

## 9. Definition of done

Every ROUTE row `done` (or `deferred` with the owner's OK). `plans/acceptance.md` filled. The `AS-BUILT.md` summary and
Standing deviations written. `pnpm ci:local`, `pnpm test:rls-role` and `pnpm sonar:scan` green. All 37 findings mapped.

## 10. Verification

Brief mode: the 17 `BRIEF.md` acceptance criteria (`plans/acceptance.md` AC-1–AC-17), plus the existing Instagram
end-to-end suites for everything touched (sending, webhook, automation, broadcast, contact), plus R21's k6 and chaos runs.
