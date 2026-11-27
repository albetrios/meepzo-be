# Decisions — fix-dm-engine-hardening-2026-11-27-yqjt

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the owner) · `AMBER`
(a safe default, still open) · `SCOPE` (written during implementation). All dates IST.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| D1 | A rare duplicate DM (a lease lost after Meta delivered) | prevent fully · detect and alert | **Detect and alert** with three nets (at save, at Meta's echo, before a resend) | 2026-11-27 | owner | RED |
| D2 | Quota period | billing period · calendar month with a frozen zone | **Billing period**, rolled forward from the stored period end, never waiting for Stripe | 2026-11-27 | owner | RED |
| D3 | Erasure on a person's data-deletion request | that person's data · the business account's data (today) | **That person's data**; business data goes when the business disconnects (confirmed invalid token) | 2026-11-27 | owner | RED |
| D4 | Where the follow-up lives | unfreeze the frozen iteration · a new iteration | **A new `fix` iteration**, topic `dm-engine-hardening`, backend only; no commit or push until the owner confirms | 2026-11-27 | owner | RED |
| D5 | Branch | `fix/dm-engine-hardening` (the iterations rule) · stay | **Stay on `feat/instagram-automation`**, one PR with the frozen iteration (a deviation from `iterations/CLAUDE.md` step 1) | 2026-11-27 | owner | RED |
| D6 | Owner field | Rimeet Mavani · keep "Claude" | **Keep "Claude"** | 2026-11-27 | owner | RED |
| D7 | #37: replay of webhook payloads | keep masked 72 h · keep full 72 h · keep deleting | **Masked, 72 h** (the existing payload-masking util), then removed; a note in the data-lifecycle doc | 2026-11-27 | owner | RED |
| D8 | Quota cutover at release | carry used over · switch at renewal · fresh start | **Carry the current calendar-month `used` into the current billing period** | 2026-11-27 | owner | RED |
| D9 | Rollout | a flag per step · ship live · flags for risky steps only | **One env flag per step**, static safe default (off); the fence is an incompatible settings release with a rollback runbook | 2026-11-27 | owner | RED |
| D10 | "Sent twice" shown to the owner | metric + alert only · on the conversation | **Metric + alert only**: no route or frontend change | 2026-11-27 | owner | RED |
| D11 | The frozen iteration's open owner questions #8, #15, #20 | absorb here · answer there first · leave open | **Absorbed here** (D18–D20); the frozen iteration's files stay untouched | 2026-11-27 | owner | RED |
| D12 | Unverified facts | verify what we can + AMBER · block · all AMBER | **Verify what we can during planning**, the rest AMBER (A1–A6) | 2026-11-27 | owner | RED |
| D13 | Load and chaos proof | 50k + 3 chaos · 10k + 3 chaos · chaos only | **k6 at 10k accounts + 3 chaos tests** (a deploy mid-send, a Postgres failover, Redis loss) | 2026-11-27 | owner | RED |
| D14 | Alert thresholds | tiered · one threshold · dashboard only | **Tiered per duty**: sends and intake 2 / 5 min · repairs and sweeps 10 / 30 min · expiry and clean-ups 1 h / 6 h (warn / page) | 2026-11-27 | owner | RED |
| D15 | Layers | — | **The lowest correct layer** (L1 shared infrastructure · L2 channel core · L3 Instagram); reuse or improve the existing utils first; only 3 new L1 helpers | 2026-11-27 | owner | RED |
| D16 | R1: where a contact bulk action's progress lives | a new table · Redis + retries | **A new table `app.contact_bulk_actions`** with a resume cursor, resumed by a repair duty | 2026-11-27 | owner | RED |
| D17 | R7: which counters become delta rows | tag + automation counts · tag counts only | **Tag counts and automation counts**, through one shared delta-counter helper | 2026-11-27 | owner | RED |
| D18 | Absorbed #8: the account test across lanes | one owned test per account · one test per lane | **One test per account, owned by the lane that took it**; only it can end the test; passing wakes every held lane; a repair duty wakes any held lane whose account is free | 2026-11-27 | owner | RED |
| D19 | Absorbed #15: `idleTurnSeconds` pushing a stop back 60 s | never extend · keep 60 s | **A test never extends a stop**; an idle lane taking the test starts at once | 2026-11-27 | owner | RED |
| D20 | Absorbed #20: the webhook store's 8 connections per process | cap + fair share · raise the pool | **Keep 8 per process, capped at a quarter of the API pool; at most 2 per organization at once**; the rest wait briefly; a 503 only when the whole store is full | 2026-11-27 | owner | RED |
| D21 | Where the new tables live | `app`, as proposed · shorter names | **All in `app`**: `app.contact_bulk_actions`, `app.contact_tag_count_deltas`, `app.automation_count_deltas`, `app.instagram_unmatched_echoes`, `app.channel_connection_checks` | 2026-11-27 | owner | RED |
| D22 | Flag names | by behaviour · one per behaviour | **By behaviour, one per step**: `BACKLOG_ALERTS_ENABLED` (0) · `BILLING_PERIOD_COUNTERS_ENABLED` (1) · `SEND_FENCE_ENABLED` (2) · `RESUME_SWEEPS_ENABLED` (3) · `SCALED_SWEEPS_ENABLED` (4) · `FAIR_SENDING_ENABLED` (5) · `META_CALLBACK_VERIFY_ENABLED` (6) | 2026-11-27 | owner | RED |
| D23 | Retention of the new tables | short · a year for checks and bulk actions | **Short**: unmatched echoes 15 min · delta rows on fold · bulk actions 90 days after they finish · connection checks 90 days; by the existing hourly time-budgeted clean-up | 2026-11-27 | owner | RED |
| D24 | The quota period of Free and plan-ended organizations | monthly from signup · calendar month UTC | **Monthly from the organization's creation day** (the last day in a shorter month); it becomes the Stripe period on subscribing (the D8 carry-over rule) | 2026-11-27 | owner | RED |
| A1 | Meta's deauthorize payload id (ASID vs system user) | — | Safe default: **verify before revoke** works whatever id Meta sends | 2026-11-27 | Claude | AMBER |
| A2 | Whether `X-App-Usage` arrives on system-user calls | — | Safe default: the brake reads it when present; per-connection usage stays the main guard | 2026-11-27 | Claude | AMBER |
| A3 | The echo fields for buttons and templates | — | Safe default: the fingerprint uses only fields present on both sides (recipient, text, attachment id) | 2026-11-27 | Claude | AMBER |
| A4 | Whether Meta offers a DM idempotency key | — | Safe default: none assumed (D1 detect and alert) | 2026-11-27 | Claude | AMBER |
| A5 | The host's kill grace period on deploy | — | Safe default: drain within the existing 15 s budget, unstarted work put back | 2026-11-27 | Claude | AMBER |
| A6 | Query plans and autovacuum on the hot tables | — | Safe default: indexes per agent-os at kickoff; EXPLAIN in the load-test row (D13) | 2026-11-27 | Claude | AMBER |
| D25 | Route review sub-domain 1, Billing period | confirm · change | **Confirmed final (rev 1)** | 2026-11-27 | owner | RED |
| D26 | Route review sub-domain 2, Channel connection | confirm · change | **Confirmed final (rev 1)**; CC2 corrected before confirmation: a person's deletion erases what is held under their Meta id, never contacts | 2026-11-27 | owner | RED |
| D27 | Where the account test and the sweep's due time live | channel account · Instagram tables | **On Instagram's tables**: the test stays on the send lanes (`testing_lane`, sub-domain 6); the due time goes on `app.instagram_accounts` (L3, D15). The channel account has no change | 2026-11-27 | Claude (from the code) | AMBER |
| D28 | Route review sub-domain 3, Instagram account | confirm · change | **Confirmed final (rev 1)** | 2026-11-27 | owner | RED |
| D29 | Route review sub-domain 4, Contact | confirm · also return the id · change | **Confirmed final (rev 1)**: the bulk response unchanged | 2026-11-27 | owner | RED |
| D30 | Route review sub-domain 5, Automation | confirm · change | **Confirmed final (rev 1)** | 2026-11-27 | owner | RED |
| D31 | Route review sub-domain 6, Instagram sending (+ 6.A) | confirm · change | **Confirmed final (rev 1)** | 2026-11-27 | owner | RED |
| D32 | Route review sub-domain 7, Broadcast; the segment count while a recount runs | is_stale · callers wait | **Confirmed final (rev 1), with `is_stale`**: RC-5 CHANGED (an additive field) | 2026-11-27 | owner | RED |
| D33 | Route review sub-domain 8, Instagram webhook | confirm · change | **Confirmed final (rev 1)** | 2026-11-27 | owner | RED |
| D34 | Route review sub-domain 9, App workers | confirm · change | **Confirmed final (rev 1)**; the route review is final | 2026-11-27 | owner | RED |
| D35 | Approve the plan | approve and kick off · later · back to planning | **Approved, kick off now**: `KICKOFF.md` and `intake-files/` frozen; build starts at R1 | 2026-11-27 | owner | RED |
| D36 | R1: how the canary works | synthetic dry run · real test accounts · defer | **Synthetic dry run**: a canary organization whose account uses a dry-run sender (no Meta call), one message every 10 min through claim → send → save, one run through expiry, a gauge for the last full pass | 2026-11-27 | owner | RED |
| D37 | R1 split: when the canary is built | after R8 · now | **Split**: R1 builds the gauges, the duplicate counter and the alert rules; the canary becomes **R8b**, right after the fence (built once against the final send core) | 2026-11-27 | owner | SCOPE |
| D38 | When anything is pushed | — | **Nothing is pushed until the iteration is fully frozen** (owner, 2026-11-27); commits only with the owner's OK | 2026-11-27 | owner | RED |
| D39 | R2: when the "every enqueued job has a recovery" global test is built | move to R12 · build now with 2 known gaps | **Moved to R12**, after the broadcast and bulk-action sweeps exist; R2 closes with the 7 flags and the layer test | 2026-11-27 | owner | SCOPE |
| D40 | R3: what the quota period is for a yearly plan (routes-final § 1 BP1) | a monthly window from the period start · the Stripe period as is | **A monthly window** anchored on the cycle-billing subscription's period start (else the creation day), clamped in short months; BP1 rev 2 | 2026-11-27 | owner | RED |
| D41 | R4: the month-count table (routes-final § 6 SN1) | rename, no period_end · rename + period_end · keep the name | **Rename `month_start` → `period_start`** (the period's start date), drop the "must be the 1st" check, rename the index; **no `period_end` column** (the end comes from billing's period read). SN1 rev 2 | 2026-11-27 | owner | RED |
| D42 | R4: where a give-back finds its bucket (routes-final § 6 SN3) | from `claimedAt` · stored on the attempt | **From `claimedAt`**: the period containing the claim's time, and the slot from the account; the slot constant is pinned by a test. SN3 rev 2; R7 no longer adds `counted_period_start` / `counted_slot` | 2026-11-27 | owner | RED |
| D43 | Commits during the build | commit locally after each row · keep uncommitted | **Commit locally** after each green checkpoint, **never push** until the whole iteration is done and frozen (refines D38) | 2026-11-27 | owner | RED |
| D44 | Push policy of this iteration (the new Step 0 question, recorded for this iteration) | push during the build · commit locally per row, push once after the freeze | **Commit locally per green row, push once after the freeze**, after asking (D38, D43) | 2026-11-27 | owner | RED |
