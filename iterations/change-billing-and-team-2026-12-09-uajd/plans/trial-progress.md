# Trial progress — change-billing-and-team-2026-12-09-uajd

Updated 16:34:24 IST · Branch `feat/billing-and-team` (from `feat/flowdm-no-limits (B1, frozen)`) · Live page: the "B4 iteration progress" artifact.

**Now:** step 12 — Step 9: writing the route review for all six sub-domains at once (plans/routes-final.md).  
**Next:** Step 10: KICKOFF.md, requirements, stories, acceptance and the execution plan table.

## Flow

| Step | Phase | What | Status | Start | Done | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Planning | /be-iteration → iteration:list | done | 16:14:50 | 16:15:28 | 61 iterations, all frozen |
| 2 | Planning | Opening questions | done | 16:15:28 | 16:20:17 | B4 · backend only · intake = Dev-B § 8 + B1 records |
| 3 | Planning | Branch feat/<topic> | done | 16:20:17 | 16:20:26 | feat/billing-and-team from feat/flowdm-no-limits (7af0736) — main has no app code |
| 4 | Planning | Open the iteration + save trial plan | done | 16:20:26 | 16:22:48 | change-billing-and-team-2026-12-09-uajd · plans/trial-plan.md saved · your /goal was the yes (16:22:40) |
| 5 | Planning | Place the drop (BRIEF.md) | done | 16:24:02 | 16:24:03 | brief mode · Intake hash dee72ad99f0d |
| 6 | Planning | Intake gate (--check) | done | 16:24:03 | 16:24:04 | gate passed |
| 7 | Planning | Read the design → coverage + change files | done | 16:24:04 | 16:30:28 | coverage.md + db-changes.md + route-changes.md + worker-changes.md written; BRIEF corrected (Intake hash 073381e3a335); explorer claims verified |
| 8 | Planning | All questions in one batch → decisions.md | done | 16:30:28 | 16:31:13 | plans/decisions.md: T1–T6 trial rows + D1–D15 (D2 INR prices AMBER until you confirm) |
| 9 | Planning | Route review, all sub-domains → routes-final.md | done | 16:31:13 | 16:33:47 | plans/routes-final.md: 6 sub-domains, 1 new route + 11 changed, all final (rev 1) |
| 10 | Planning | KICKOFF.md + requirements + stories + execution table | done |  | 16:33:47 | KICKOFF.md (ROUTE R1–R6 + execution table), 9 requirement files, 5 stories, acceptance AC-1…AC-12 |
| 11 | Planning | Self-check → ready-for-approval | done | 16:33:47 | 16:34:23 | self-check: 3 fixes (status codes out of acceptance/decisions, 2 unused requirement ids, T7 trial row for code paths) → ready-for-approval |
| 12 | Planning | Approval → approved | done | 16:34:23 | 16:34:24 | approved under your /goal (D16): 2 lanes, local commits only |
| 13 | Build | Kick off → implementing | waiting |  |  |  |
| 14 | Build | Run the rows (related tests only) | waiting |  |  |  |
| 15 | End | All rows done · re-read the trial plan | waiting |  |  |  |
| 16 | End | Leftover tests | waiting |  |  |  |
| 17 | End | Static checks (ci:quality steps) | waiting |  |  |  |
| 18 | End | RLS role tests + SonarQube | waiting |  |  |  |
| 19 | End | /be-pre-merge-review + fixes | waiting |  |  |  |
| 20 | End | All rows shown for review (AS-BUILT.md) | waiting |  |  |  |
| 21 | End | Reports → acceptance → done | waiting |  |  |  |
| 22 | End | Freeze | waiting |  |  |  |
| 23 | End | Final commit (local) | waiting |  |  |  |
| 24 | End | Push | waiting |  |  | asks you first |
| 25 | End | You open the PR · CI result | waiting |  |  |  |
| 26 | End | Clean up lanes | waiting |  |  |  |
| 27 | End | Compare with past test times | waiting |  |  |  |

## Rows

| Row | Work | Lane | Status | Depends on | Confidence | Test minutes |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | Plan prices: new price table + every price read through it | A | ready | none |  |  |
| R2 | Workspace currency INR/USD, set at creation; subscribe in it | A | waiting | R1 |  |  |
| R3 | Interval switch + preview route | A | waiting | R2 |  |  |
| R4 | Own role refused (owner exempt) | B | ready | none |  |  |
| R5 | Last seen: written on refresh, shown on members | A | waiting | R3 (lane A order), R4 (shared files) |  |  |
| R6 | Read-only flag in production: runbook + owner step | B | waiting | R4 (lane B order) |  |  |

## Decisions taken under the /goal (no stop)

- **T1–T6** — Trial rows: B4 backend-only (you) · base feat/flowdm-no-limits, not main (you) · local commits, push only after your yes · no stops under the goal · related tests only · 2 lanes.
- **D1** — Prices live in a new table: one row per plan × currency × interval, each with its own Stripe price. Old plan price fields stop being read (removed in a later release).
- **D2** — INR: Creator ₹2,499 / ₹1,999 a month yearly (v18). Studio ₹6,799 / ₹5,399 (same ₹86.17 per $ and 20% yearly discount, computed). AMBER — you confirm.
- **D3–D5** — India = the country the workspace was created from (offline IP-to-place file); unknown → USD. Fixed at creation. Existing: paying → USD (what they pay now), others by the owner’s last sign-in place.
- **D6** — Plan list keeps its public cache: every plan carries all its prices; the frontend picks by the workspace currency.
- **D7–D8** — Monthly → yearly: now, charged now (prorated). Yearly → monthly: at the end of the paid year. Current plan + interval again: takes back a scheduled change (as today).
- **D9–D10** — Preview: read-only, subscription:manage, asks Stripe for the invoice the change makes. The scheduled interval is stored and synced from Stripe.
- **D11** — Own role: refused only when your own role list really changes; the owner is exempt; 403 own_role_fixed.
- **D12** — Last seen: the user’s activity time, written on sign-in refresh at most every 5 minutes, shown on each member.
- **D13** — Read-only flag: production value set via the hosted environment — an outside write, prepared and left for your yes at the end.

## Log (newest first)

- 16:34:24 — Step 12 done: Approval → approved — approved under your /goal (D16): 2 lanes, local commits only
- 16:34:23 — Step 12 current: Approval → approved
- 16:34:23 — Step 11 done: Self-check → ready-for-approval — self-check: 3 fixes (status codes out of acceptance/decisions, 2 unused requirement ids, T7 trial row for code paths) → ready-for-approval
- 16:33:48 — Step 11 current: Self-check → ready-for-approval
- 16:33:47 — Step 10 done: KICKOFF.md + requirements + stories + execution table — KICKOFF.md (ROUTE R1–R6 + execution table), 9 requirement files, 5 stories, acceptance AC-1…AC-12
- 16:33:47 — Step 9 done: Route review, all sub-domains → routes-final.md — plans/routes-final.md: 6 sub-domains, 1 new route + 11 changed, all final (rev 1)
- 16:31:13 — Step 9 current: Route review, all sub-domains → routes-final.md
- 16:31:13 — Step 8 done: All questions in one batch → decisions.md — plans/decisions.md: T1–T6 trial rows + D1–D15 (D2 INR prices AMBER until you confirm)
- 16:30:28 — Step 8 current: All questions in one batch → decisions.md
- 16:30:28 — Step 7 done: Read the design → coverage + change files — coverage.md + db-changes.md + route-changes.md + worker-changes.md written; BRIEF corrected (Intake hash 073381e3a335); explorer claims verified
- 16:26:13 — Times for steps 4–7 corrected from the real timing log (first draft had estimates).
- 16:26:05 — Billing code map back: one USD price per plan; organizations are fixed to INR by a database check; no preview anywhere; change-plan has no interval field.
- 16:24:04 — Intake gate passed (Intake hash dee72ad99f0d).
- 16:22:48 — Opened change-billing-and-team-2026-12-09-uajd; trial plan saved as plans/trial-plan.md.
- 16:20:43 — pnpm installed B1's pinned bumps (dompurify 3.5.1, minimatch 11.0.11) on its own before a script — reported; I check deps first from now on.
