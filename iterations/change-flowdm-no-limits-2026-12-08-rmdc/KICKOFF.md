# KICKOFF — change-flowdm-no-limits-2026-12-08-rmdc

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `change-flowdm-no-limits-2026-12-08-rmdc` |
| Mode | initial (Baseline `none`) |
| Intake mode | `brief` |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Drop placed | 2026-12-08 |
| Intake hash | `2b4577f1a75b` |
| Schema-routes | — (brief from scratch) |
| Branch | `change/flowdm-no-limits` (from `main` 5a3cd47) |
| Release | **1 of 2** ([D12](plans/decisions.md)) |
| Date | 2026-12-08 |

## 2. Goal and scope

**Goal.** FlowDM stops limiting how much a workspace can do. After this release nothing refuses or stops
because of a monthly DM count, a connected-account count or a seat count; no new free trial starts;
every plan gets the four reply features, and Creator unlocks only three. Plans then differ by feature
switches and support only.

**In scope (release 1).**

- No DM limit: every reader of the monthly limit goes; DMs are still counted; the usage read returns
  DMs used and the reset date only; the 80 % / 100 % notices and their notification kind go (D7, D9).
- Go-live and resume have no month check.
- No account cap: the connect check, the plan-room and in-plan answers, the swap-in route and the
  "keep these accounts" picker go; old clients' picker field is accepted and ignored (D13).
- Plan switches: Free (and the retired plans) get `multiple_public_reply_lines`, `message_versions`,
  `past_comments`, `extra_delay`; Creator unlocks only `email_ask`, `phone_ask`, `reply_like_person`
  (D18). Free's reply lines really rotate (D11).
- The `audit_log` switch is registered, off for every plan, and can be granted by an override (D26).
- No new trials: the trial flag is accepted and ignored; running trials end exactly as today (D6, D13).
- No seats: no seat refusal, no seat sync to Stripe, no seat re-check; new and scheduled Stripe
  subscriptions bill one seat (D15).
- Right after the deploy: the existing sweeps release the accounts and lanes the old limits hold (D14, D27);
  a one-off step sets every existing Stripe subscription billed for more than one seat to one seat, no
  proration (D15).
- Prices verified ($29 / $23, $79 / $63) and no limit wording left in backend copy (D8).

**Out of scope.**

- **Release 2** (a later, small iteration — D12): delete the stored limit keys, the seats columns,
  the trial table and its function and indexes (D17), the `TRIALING` default and the wider override values (D31), the month wake and the month-notice no-op (D34), the ignored request fields (D13, D32); turn
  `audit_log` on for Studio and enforce the audit-log gate (D16, D26).
- The plan feature-list text — the frontend builds it (D8).
- Prices per currency, the monthly ↔ yearly switch, team fixes (B4); sign-in (B2); Audience (B3);
  Developer A's "untested" list (BRIEF.md:92-95).
- `automation.validator.ts` and the "at least 3 reply lines" rule (BRIEF.md:94).
- The weekly summary period bug (D25) — a separate task.
- Credit for customers billed for extra seats — Finance decides (D15).

## 3. Locked decisions

Every RED answer, one line each ([plans/decisions.md](plans/decisions.md)):

- **D1** `change` / `flowdm-no-limits`, Intake `brief`, Baseline `none`.
- **D2** Backend only; the frontend gets `plans/frontend-route-map.md` at Close.
- **D3** Branch `change/flowdm-no-limits`.
- **D4** Commit locally after every green row; push once, after the freeze. No PR from here.
- **D5** The owner's go is given; build starts after this plan is approved.
- **D6** No new trials; running trials end as today, with their reminder.
- **D7** Delete the month notices, their backup check and the kind `direct_message_limit`; keep the
  generic type and stored rows.
- **D8** The frontend owns the feature text; backend verifies prices and limit-free copy.
- **D9** Keep the usage period; the usage read keeps `used` and `resets_on`.
- **D10** Minimal edits allowed in Developer A's folders; nothing is sent to Developer A; every edit
  is listed in the route review and `AS-BUILT.md`.
- **D11** Reply-line rotation follows `multiple_public_reply_lines`.
- **D12** Two releases; this is release 1.
- **D13** Remove response fields and the swap-in route now; accept and ignore `is_trial` and
  `keep_channel_account_ids` for one release.
- **D14** Release held accounts and lanes right after the deploy.
- **D15** One Stripe seat for new and scheduled subscriptions, plus a one-off reset of existing ones.
- **D16** Audit log: Studio for team workspaces; personal workspaces keep theirs; overridable.
- **D17** Drop the trial table in release 2.
- **D24** The step reviews and the route review are confirmed together at the approval.

## 4. Features and order

No screens in this repository. Features, in build order (each story: `plans/features/<feature>/story.md`):

| # | Feature | Jobs | Release-1 outcome |
| --- | --- | --- | --- |
| 1 | `plan-switches` | 4, 5 | the four switches on for every plan; Creator unlocks three; Free rotates reply lines |
| 2 | `audit-log-studio` | 6 | the switch registered (off); the gate waits for release 2 |
| 3 | `no-dm-limit` | 1, 2 | nothing blocks on the month; DMs still counted; usage shows used only |
| 4 | `no-account-cap` | 3 | no count on connect; no picker; no swap-in |
| 5 | `no-seats` | 8 | no seat refusal or sync; one Stripe seat |
| 6 | `no-trial` | 7 | no new trial; running trials finish |
| 7 | `release-held-accounts` | — (D14, D15) | held accounts and lanes run again; existing Stripe seats reset |
| 8 | `plan-text-and-prices` | 9 | prices verified; no limit wording |

## 5. ROUTE

Rows are cut **by limit**, not by sub-domain: each limit's readers sit in several sub-domains and
must go together (BRIEF.md:56). Each row's spec is the route-review sections it names
([plans/routes-final.md](plans/routes-final.md)); its checklist is their code-change ids. Driver for every
row: `/be-build-requirement` from the approved row (CHANGE work; no new table).

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Plan and entitlement data: plans tolerate the two limit keys (read as optional, ignored); the four switches on for Free and the retired plans (data change + seed); `audit_log` registered — off, overridable; overrides on the two limit keys retired — routes-final § 1, § 2 | sub-domain | — | `/be-build-requirement` (+ be-db-migration-maintainer, be-seed-maintainer) | [acceptance › plan-switches, audit-log-studio](plans/acceptance.md) | Claude | done |
| R2 | No DM month limit: every reader goes (send claim, lane stop, broadcast send, go-live and resume, retry gates, the notices and their backup check and kind, the usage read, the weekly summary line); DMs still counted; the month wake kept only to drain held lanes — routes-final § 2, § 7, § 9, § 10, § 11, § 12, § 13 | sub-domain | R1 | `/be-build-requirement` (+ be-workers-events) | [acceptance › no-dm-limit](plans/acceptance.md) | Claude | done |
| R3 | No account cap: connect check, plan room, in-plan flag, the swap-in route, the move-down pick, the picker (old field accepted and ignored), the plan-change background step tolerant of old work — routes-final § 2, § 3, § 4, § 7, § 8, § 9 | sub-domain | R2 | `/be-build-requirement` (+ be-api-contract-guard, be-workers-events) | [acceptance › no-account-cap](plans/acceptance.md) | Claude | in progress |
| R4 | No seats: seat checks on invite, reactivate, restore; the seat sync and hourly reconcile; one Stripe seat on create and on a scheduled change; seats out of answers; the last limit gate kind removed — routes-final § 2, § 3, § 4, § 5 | sub-domain | R3 | `/be-build-requirement` (+ be-idempotency-guard) | [acceptance › no-seats](plans/acceptance.md) | Claude | in progress |
| R5 | Free reply lines rotate: the reply sender follows `multiple_public_reply_lines` — routes-final § 9 | feature | R1 | `/be-build-requirement` | [acceptance › plan-switches](plans/acceptance.md) | Claude | in progress |
| R6 | No new trials: the trial flag accepted and ignored; no Stripe trial; no new trial record; a subscription made without Stripe starts active; running trials end as today — routes-final § 3, § 4 | sub-domain | R4 | `/be-build-requirement` | [acceptance › no-trial](plans/acceptance.md) | Claude | in progress |
| R7 | After-deploy release: the 15-minute plan-stop repair also lifts accounts the old cap holds, and the month wake lifts every remaining month hold without waiting for the month (D27); a one-off step sets existing Stripe subscriptions above one seat to one seat, no proration, dry run first — routes-final § 3, § 7, § 9 | flow | R3, R4 | `/be-build-requirement` (+ be-workers-events) | [acceptance › release-held-accounts](plans/acceptance.md) | Claude | in progress |
| R8 | Close sweep: prices verified, no limit wording in backend copy, docs and OpenAPI regenerated, route catalog, the acceptance searches — routes-final § 1 and every § 11 | flow | R1–R7 | `/be-build-requirement` (+ be-change-completeness-guard, be-route-catalog) | [acceptance › plan-text-and-prices, quality](plans/acceptance.md) | Claude | open |

**The Stripe one-off runs in production only on the owner's word.** It is built and tested here; running it
against production Stripe after the deploy is the owner's action, dry run first. The two sweeps run by themselves.

## 6. Requirements index

Every identifier, the feature that uses it and the ROUTE row that reaches it. Files: `plans/requirements/<group>.md`; `files` and `realtime` are `n/a` (no file or live-update change).

| Identifier | File | Feature | ROUTE |
| --- | --- | --- | --- |
| `data.plan-switch-values` | [data.md](plans/requirements/data.md) | plan-switches | R1 |
| `data.plan-limit-keys-tolerated` | [data.md](plans/requirements/data.md) | no-dm-limit, no-account-cap | R1 |
| `data.audit-log-switch` | [data.md](plans/requirements/data.md) | audit-log-studio | R1 |
| `data.override-rows-removed-keys` | [data.md](plans/requirements/data.md) | no-dm-limit | R1 |
| `data.month-count-kept` | [data.md](plans/requirements/data.md) | no-dm-limit | R2 |
| `data.history-values-kept` | [data.md](plans/requirements/data.md) | no-dm-limit, no-account-cap, release-held-accounts | R2, R3 |
| `data.trial-records-frozen` | [data.md](plans/requirements/data.md) | no-trial | R6 |
| `access.plan-gates-open` | [access.md](plans/requirements/access.md) | plan-switches, no-dm-limit, no-account-cap, no-seats | R2, R3, R4 |
| `access.audit-log-studio-only` | [access.md](plans/requirements/access.md) | audit-log-studio | R1 (switch); the gate in release 2 |
| `operations.send-never-blocked-by-month` | [operations.md](plans/requirements/operations.md) | no-dm-limit | R2 |
| `operations.go-live-no-month-check` | [operations.md](plans/requirements/operations.md) | no-dm-limit | R2 |
| `operations.broadcast-send-no-month-check` | [operations.md](plans/requirements/operations.md) | no-dm-limit | R2 |
| `operations.usage-read-used-only` | [operations.md](plans/requirements/operations.md) | no-dm-limit | R2 |
| `operations.connect-no-account-cap` | [operations.md](plans/requirements/operations.md) | no-account-cap | R3 |
| `operations.change-plan-no-picker` | [operations.md](plans/requirements/operations.md) | no-account-cap | R3 |
| `operations.activate-route-removed` | [operations.md](plans/requirements/operations.md) | no-account-cap | R3 |
| `operations.membership-no-seat-check` | [operations.md](plans/requirements/operations.md) | no-seats | R4 |
| `operations.subscribe-no-trial` | [operations.md](plans/requirements/operations.md) | no-trial | R6 |
| `operations.free-reply-lines-rotate` | [operations.md](plans/requirements/operations.md) | plan-switches | R5 |
| `operations.plan-list-no-limits` | [operations.md](plans/requirements/operations.md) | plan-text-and-prices | R1, R8 |
| `background.month-notices-removed` | [background.md](plans/requirements/background.md) | no-dm-limit | R2 |
| `background.month-wake-drains` | [background.md](plans/requirements/background.md) | no-dm-limit, release-held-accounts | R2, R7 |
| `background.seat-sync-removed` | [background.md](plans/requirements/background.md) | no-seats | R4 |
| `background.held-accounts-released` | [background.md](plans/requirements/background.md) | release-held-accounts | R7 |
| `background.stripe-quantity-reset` | [background.md](plans/requirements/background.md) | no-seats, release-held-accounts | R7 |
| `background.trial-end-kept` | [background.md](plans/requirements/background.md) | no-trial | R6 |
| `notifications.direct-message-limit-kind-removed` | [notifications.md](plans/requirements/notifications.md) | no-dm-limit | R2 |
| `notifications.trial-ending-kept` | [notifications.md](plans/requirements/notifications.md) | no-trial | R6 |
| `notifications.plan-choice-required-kept` | [notifications.md](plans/requirements/notifications.md) | no-account-cap | R3 |
| `integrations.stripe-quantity-one` | [integrations.md](plans/requirements/integrations.md) | no-seats | R4 |
| `integrations.stripe-no-new-trial` | [integrations.md](plans/requirements/integrations.md) | no-trial | R6 |
| `quality.two-release-deploy` | [quality.md](plans/requirements/quality.md) | no-dm-limit, plan-text-and-prices | R1 first; every row |
| `quality.developer-a-minimal-edits` | [quality.md](plans/requirements/quality.md) | plan-switches, no-dm-limit, release-held-accounts, plan-text-and-prices | R2, R3, R5, R7 |
| `quality.removed-request-fields-ignored` | [quality.md](plans/requirements/quality.md) | no-account-cap, no-trial, plan-text-and-prices | R3, R6 |
| `quality.override-check-before-deploy` | [quality.md](plans/requirements/quality.md) | plan-switches | R1 |
| `quality.copy-and-docs-in-step` | [quality.md](plans/requirements/quality.md) | plan-text-and-prices (checked across every feature) | every row; R8 sweep |
| `quality.acceptance-searches` | [quality.md](plans/requirements/quality.md) | plan-text-and-prices | R8 |

## 7. Open AMBER items

Safe defaults the user did not object to. **All confirmed at the approval (D35)**: D26 release 2, D27 the existing sweeps, the rest as written.

| # | Default |
| --- | --- |
| D18 | The retired plans (Starter, Growth, Pro) follow Free's switches |
| D19 | No notice when Free gains features |
| D20 | A subscription made without Stripe starts active, not trialing |
| D21 | `plan_limit` and `plan_downgrade` stay allowed as history values; nothing writes them |
| D22 | Keep `billing.plan_choice_required` (the retired-plan notice) |
| D23 | Operations checks live per-workspace overrides on the four switches before the deploy |
| D25 | The weekly summary period bug is a separate task |
| D26 | `audit_log` registered in release 1; on for Studio and gated in release 2 — **confirm at the approval** |
| D27 | The existing sweeps release held accounts and lanes; only the Stripe seat reset is a one-off — **confirm at the approval** |
| D28 | Keep the two held-account blocker entries until release 2 |
| D29 | Rename the membership names that mention seats |
| D30 | Stripe seat reset: both schedule phases, test mode then dry run first, a list for Finance, no credit |
| D31 | Keep the `TRIALING` database default until release 2 |
| D32 | A preferences update still sending `direct_message_limit` is accepted and ignored for one release |
| D33 | Reword the two messages with limit wording now (en + es) |
| D34 | The month-notice check stays a no-op for one release |

## 8. Standing deviations

n/a — Baseline `none`; no earlier iteration's deviations apply.

## 9. Definition of done

- Every ROUTE row `done` (or `deferred` with the user's OK), each with its `AS-BUILT.md` row and review.
- Every edit in Developer A's folders listed in `AS-BUILT.md` (D10).
- `plans/acceptance.md` filled with evidence for every BRIEF.md criterion in scope for release 1.
- The `AS-BUILT.md` summary and Standing deviations written, including the release-2 list.
- The Close gates green; `/be-pre-merge-review` with no open critical or major finding.
- `plans/frontend-route-map.md` written (D2); `plans/test-report.md` and its log row written.
- Status `done`, then `frozen`; one push to `change/flowdm-no-limits` (D4). The user raises the PR.

## 10. Verification

- **Acceptance** (Intake `brief`): the BRIEF.md acceptance criteria (BRIEF.md:72-88), traced row by row
  in `plans/acceptance.md`. Two are scoped by the release split: the searches (BRIEF.md:72) find only
  history **and the tolerant readers release 2 removes**, and the audit-log refusal (BRIEF.md:84) is
  release 2 — release 1 checks the switch is registered and off.
- **Tests per row**: what the change can reach, chosen by the selection rules (be-kickoff-iteration ›
  How tests are chosen), never a fixed list.
- **Full suite once at Close**: the plan touches code on the escalation list — the shared
  infrastructure (worker registry, scheduler, quota locks), the shared notification constants, error
  handling and locales, and the auth organization context — so the Close runs everything once.
- **Close gates**: `pnpm ci:local --selected`, the application-role tests, `pnpm sonar:scan`,
  `/be-pre-merge-review`, then `pnpm iteration:test-report`.
