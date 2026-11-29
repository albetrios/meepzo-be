# Coverage — fix-dm-engine-hardening-2026-11-27-yqjt

Mode initial (Baseline none) · Intake mode brief · Intake hash `26350e2b4876` · 2026-11-27.
Planning is not done while any row is `open`. Filled at Step 6: every row `covered`; the ROUTE row per finding is in `KICKOFF.md` § 5.

## Coverage

### The brief's changes (BRIEF.md › What changes)

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:10` | Step 0: backlog-age gauges, alerts, a canary account | plans/features/see-it/story.md | see-it | AC per feature | covered |
| `BRIEF.md:12` | Step 1: billing-period quota, give-back to the claim's bucket, delta tag counts, versioned write-through, in-memory Meta usage | plans/features/counters/story.md | counters | AC per feature | covered |
| `BRIEF.md:19` | Step 2: the claim is the fence, facts unfenced, duplicate nets, connection-failure counter, deploy drain, incompatible release | plans/features/fence/story.md | fence | AC per feature | covered |
| `BRIEF.md:27` | Step 3: resume cursors on owning rows + a repair duty per kind | plans/features/resume/story.md | resume | AC per feature | covered |
| `BRIEF.md:30` | Step 4: due-date queues, SKIP LOCKED, one round per duty, event-time expiry, a sweep usage share | plans/features/sweeps/story.md | sweeps | AC per feature | covered |
| `BRIEF.md:34` | Step 5: admission before enqueue, priority classes, jittered deadline backoff, organization-scoped app stop, per-conversation intake last | plans/features/fairness/story.md | fairness | AC per feature | covered |
| `BRIEF.md:40` | Step 6: verify-before-revoke, a person-scoped erasure | plans/features/callbacks/story.md | callbacks | AC per feature | covered |

### Rules (BRIEF.md › Rules, from line 69)

| Source | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:69` | Layers first; reuse or improve the existing utils; only 3 new L1 helpers | quality.layers · background.* · data.tenant-isolation | see-it | AC-16 | covered |
| `BRIEF.md:69` | Postgres the only source of truth; Redis holds nothing Postgres lacks (P32) | quality.layers · background.* · data.tenant-isolation | see-it | AC-16 | covered |
| `BRIEF.md:69` | The owning row is the outbox; no new outbox table | quality.layers · background.* · data.tenant-isolation | see-it | AC-16 | covered |
| `BRIEF.md:69` | A duplicate is detected and alerted, not prevented | quality.layers · background.* · data.tenant-isolation | see-it | AC-16 | covered |
| `BRIEF.md:69` | Quota = the billing period; carry-over on an anchor change; never waits for a webhook | quality.layers · background.* · data.tenant-isolation | see-it | AC-16 | covered |
| `BRIEF.md:69` | Revoke only after Meta confirms the token is invalid | quality.layers · background.* · data.tenant-isolation | see-it | AC-16 | covered |
| `BRIEF.md:69` | Every duty resolves the organization first | quality.layers · background.* · data.tenant-isolation | see-it | AC-16 | covered |
| `BRIEF.md:69` | The fence is an incompatible settings release + a runbook | quality.layers · background.* · data.tenant-isolation | see-it | AC-16 | covered |
| `BRIEF.md:69` | Build order 0 → 6; per-conversation intake after the delta counters | quality.layers · background.* · data.tenant-isolation | see-it | AC-16 | covered |

### Acceptance criteria (BRIEF.md:100–117)

| Source | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:100` | A lost lease never starts a call; a delivered id is always recorded | see plans/acceptance.md | (per AC) | AC-1 | covered |
| `BRIEF.md:101` | One env flag per step | see plans/acceptance.md | (per AC) | AC-2 | covered |
| `BRIEF.md:102` | Cutover: current-month used appears in the current period | see plans/acceptance.md | (per AC) | AC-3 | covered |
| `BRIEF.md:103` | Masked payload kept 72 h, replayable | see plans/acceptance.md | (per AC) | AC-4 | covered |
| `BRIEF.md:104` | 3 chaos tests pass | see plans/acceptance.md | (per AC) | AC-5 | covered |
| `BRIEF.md:105` | Each duplicate net tested | see plans/acceptance.md | (per AC) | AC-6 | covered |
| `BRIEF.md:106` | A deploy leaves no `unknown` for unstarted calls | see plans/acceptance.md | (per AC) | AC-7 | covered |
| `BRIEF.md:107` | A lost audience job or bulk-action piece resumes within 2 min | see plans/acceptance.md | (per AC) | AC-8 | covered |
| `BRIEF.md:108` | Expiry + missed-comment sweep keep up at 10k accounts (k6) | see plans/acceptance.md | (per AC) | AC-9 | covered |
| `BRIEF.md:109` | A give-back across the period boundary goes to the claim's period | see plans/acceptance.md | (per AC) | AC-10 | covered |
| `BRIEF.md:110` | Periods roll over with a delayed Stripe webhook | see plans/acceptance.md | (per AC) | AC-11 | covered |
| `BRIEF.md:111` | An app limit stops only its organization | see plans/acceptance.md | (per AC) | AC-12 | covered |
| `BRIEF.md:112` | No 500 ms loop; jittered backoff within the 24 h window | see plans/acceptance.md | (per AC) | AC-13 | covered |
| `BRIEF.md:113` | Callbacks revoke only invalid tokens | see plans/acceptance.md | (per AC) | AC-14 | covered |
| `BRIEF.md:114` | Each of the 37 findings mapped | see plans/acceptance.md | (per AC) | AC-15 | covered |
| `BRIEF.md:115` | Layers respected (a global import test) | see plans/acceptance.md | (per AC) | AC-16 | covered |
| `BRIEF.md:117` | The shared utils adopted; no side-by-side duplicate | see plans/acceptance.md | (per AC) | AC-17 | covered |

### Planning must settle (BRIEF.md:134–161)

| Source | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:136` | Quota cutover mechanics (trial → paid anchor reset) | decided: D8, D22, D21/D23, D13, D14, D11/D18–D20, A1–A6, RC-1/RC-2 | — | — | covered |
| `BRIEF.md:139` | Flag names, one per step | decided: D8, D22, D21/D23, D13, D14, D11/D18–D20, A1–A6, RC-1/RC-2 | — | — | covered |
| `BRIEF.md:140` | Every new column/table with RLS, partitioning, retention | decided: D8, D22, D21/D23, D13, D14, D11/D18–D20, A1–A6, RC-1/RC-2 | — | — | covered |
| `BRIEF.md:142` | Tests: 3 chaos, k6 10k, global tests, per-net tests | decided: D8, D22, D21/D23, D13, D14, D11/D18–D20, A1–A6, RC-1/RC-2 | — | — | covered |
| `BRIEF.md:147` | Step 0 metric names | decided: D8, D22, D21/D23, D13, D14, D11/D18–D20, A1–A6, RC-1/RC-2 | — | — | covered |
| `BRIEF.md:148` | Absorb frozen questions #8, #15, #20 | decided: D8, D22, D21/D23, D13, D14, D11/D18–D20, A1–A6, RC-1/RC-2 | — | — | covered |
| `BRIEF.md:154` | Unverified facts: verify or AMBER | decided: D8, D22, D21/D23, D13, D14, D11/D18–D20, A1–A6, RC-1/RC-2 | — | — | covered |
| `BRIEF.md:161` | `resets_on` contract change → frontend route map | decided: D8, D22, D21/D23, D13, D14, D11/D18–D20, A1–A6, RC-1/RC-2 | — | — | covered |

### The 37 review findings (BRIEF.md:114 › review v2 §1)

Each finding gets its requirement at Step 6. The build step is the one decided in the review.

| Finding | Step | Status | Finding | Step | Status |
| --- | --- | --- | --- | --- | --- |
| F1 send after the lease | 2 | covered | F20 app usage hot row | 1 | covered |
| F2 fast-lane busy loop | 5 | covered | F21 caches cleared on write | 1 | covered |
| F3 Meta id lost / slots bypassed | 2 | covered | F22 backlog invisible | 0 | covered |
| F4 7-day expiry can't keep up | 4 | covered | F23 webhook intake not fair | 5 | covered |
| F5 lost follow-up jobs | 3 | covered | F24 segment count stampede | 1 | covered |
| F6 one tenant stops all | 5 | covered | F25 broadcast ends while adding | 3 | covered |
| F7 Meta callbacks never match | 6 | covered | F26 default-partition trap | 4 | covered |
| F8 deploy cuts sends | 2 | covered | F27 one blind circuit | 5 | covered |
| F9 retry herd | 5 | covered | F28 unsend ignored | 4 | covered |
| F10 refund to the wrong month | 1 | covered | F29 held lane never woken | 4 | covered |
| F11 flood guard has no end | 4 | covered | F30 erased contact comes back | 3 | covered |
| F12 one stuck event blocks an account | 5 | covered | F31 wait-cancel lock order | 4 | covered |
| F13 missed-comment sweep caps at 5,000 | 4 | covered | F32 partition drop blocks intake | 4 | covered |
| F14 tag counts deadlock / drift | 1 | covered | F33 job id reuse / two tests | 2 | covered |
| F15 own echo dropped | 2 | covered | F34 non-atomic Redis lock, log flood | 5 | covered |
| F16 error before the call → unknown | 2 | covered | F35 dedupe race, full rescans | 4 | covered |
| F17 Redis gate never gives back | 5 | covered | F36 broadcast recipients unpartitioned | 4 | covered |
| F18 private-reply retry unmapped | 2 | covered | F37 no replay, host clock | 4 | covered |
| F19 month follows an editable time zone | 1 | covered | | | |

## Reconciliation

Brief mode has no `PRD.md` or `schema-routes.md`. The brief is reconciled against the **current code** (tip `2909391`)
and the frozen iteration's `AS-BUILT.md`.

| # | Item | Brief says (file:line) | Code / frozen build says (file:line) | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| R1 | Contact bulk actions keep a resume cursor "on their own row" | `BRIEF.md:27` | No bulk-action table; a piece's state lives only in its Redis job (`contact/workers/contact-bulk-action.processor.ts:62-70`; the contact schemas are `contact`, `contact-activity`, `contact-tag-count`) | The brief needs a row that doesn't exist | **Step 4 question:** add a bulk-action table (recommended) |
| R2 | `resets_on` "on the month meter" | `BRIEF.md:59` | Two responses carry it: `GET …/instagram/accounts/:channel_account_id/sending-status` (`instagram-sending.serializer.ts:236`) and `GET /api/v1/billing/entitlements` (`entitlement.serializer.ts:64`) | Both change meaning | Two CHANGED routes in `route-changes.md` |
| R3 | Meta callbacks: "same contract, new behaviour" | `BRIEF.md:59` | `POST …/channel-connections/:provider/deauthorize` and `…/data-deletion` (`docs/routes.txt:69-70`): always 200 once verified | Consistent: verify-before-revoke keeps the 200 contract | CHANGED (behaviour only) |
| R4 | The existing payload-masking util | `BRIEF.md:124` (O2) | `instagram-webhook/instagram-webhook-event/instagram-webhook-event-payload-masking.util.ts` exists | Consistent | Reuse |
| R5 | `repair-duty.util.ts` has a time budget and backlog | `BRIEF.md:69` | `src/infrastructure/queue/worker-runtime/repair-duty.util.ts` (40 s budget, 500 piece, a `backlog` answer) | Consistent | Adopt for expiry and the sweep |
| R6 | An upgrade keeps the Stripe anchor | `BRIEF.md:136` | `stripe.client.ts:591` `proration_behavior: 'create_prorations'`, no `billing_cycle_anchor` anywhere in billing | Consistent | Only trial → paid needs the carry-over rule |
| R7 | "Delta counters" for tag counts **and** automation counts | `BRIEF.md:12` (tag counts only) · the layer map adds automation counts | `automation-count.schema.ts` exists; F14 names only tag counts | Scope unclear | **Step 4 question:** tag counts only (recommended) or automation counts too |
| R8 | The fence "ships as an incompatible settings release" | `BRIEF.md:19` | `SENDING_MINIMUM_COMPATIBLE_SETTINGS_VERSION` exists (`sending-state.service.ts`, P95) | Consistent | Raise it in step 2 |

## Delta

n/a — initial (Baseline none). The frozen iteration is read through its `AS-BUILT.md` and the current code.
