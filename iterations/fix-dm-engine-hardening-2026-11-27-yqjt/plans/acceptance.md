# Acceptance — fix-dm-engine-hardening-2026-11-27-yqjt

Brief mode: every criterion is a `BRIEF.md` acceptance line. Result and Evidence stay empty until built.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 A send whose lease expired never starts a Meta call; a delivered DM's id is always recorded (ROUTE R7, R8) | `intake-files/BRIEF.md:100` | | |
| AC-2 Each step ships behind its own env flag and can be turned off without a code redeploy (ROUTE R2) | `intake-files/BRIEF.md:101` | | |
| AC-3 On release, every organization's current-month used appears in its current billing period (ROUTE R4) | `intake-files/BRIEF.md:102` | | |
| AC-4 A processed webhook event keeps its masked payload 72 h and can be replayed in that window (ROUTE R15) | `intake-files/BRIEF.md:103` | | |
| AC-5 The three chaos tests (deploy mid-send, Postgres failover, Redis loss) pass (ROUTE R21) | `intake-files/BRIEF.md:104` | | |
| AC-6 A duplicate delivery is counted and flagged by each of the three nets (tested per net) (ROUTE R8) | `intake-files/BRIEF.md:105` | | |
| AC-7 A deploy during sends leaves no unknown for calls that never started (ROUTE R9) | `intake-files/BRIEF.md:106` | | |
| AC-8 A lost broadcast audience job or bulk-action piece resumes within 2 minutes from its cursor (ROUTE R11, R12) | `intake-files/BRIEF.md:107` | | |
| AC-9 The 7-day expiry and the missed-comment sweep keep up with 10k accounts (k6), gauges under the D14 thresholds (ROUTE R13, R14, R21) | `intake-files/BRIEF.md:108` | | |
| AC-10 A give-back after the period boundary returns to the claim's period (ROUTE R4) | `intake-files/BRIEF.md:109` | | |
| AC-11 Quota periods roll over on time with a delayed Stripe webhook (ROUTE R3) | `intake-files/BRIEF.md:110` | | |
| AC-12 Two accounts of one organization hitting Meta's app limit stop only that organization (ROUTE R17) | `intake-files/BRIEF.md:111` | | |
| AC-13 A refused fast ticket no longer polls; retries back off with jitter within the 24 h window (ROUTE R17) | `intake-files/BRIEF.md:112` | | |
| AC-14 A Meta callback revokes only connections whose token Meta reports invalid; an ex-employee's removal revokes nothing that works (ROUTE R20) | `intake-files/BRIEF.md:113` | | |
| AC-15 Each of the 37 review findings is mapped to a ledger row or recorded as out of scope with a reason (ROUTE R22) | `intake-files/BRIEF.md:114` | | |
| AC-16 Every fix sits in its layer: L1 helpers carry no app import (a global test); L2 reaches Instagram only through the channel ports (ROUTE R2, R22) | `intake-files/BRIEF.md:115` | | |
| AC-17 The 7-day expiry, the missed-comment sweep, gate 1 and the rebuild lock use the existing shared utils; no duplicate helper left side by side (ROUTE R13, R14, R17, R18) | `intake-files/BRIEF.md:117` | | |
