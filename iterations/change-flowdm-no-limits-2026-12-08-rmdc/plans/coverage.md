# Coverage — change-flowdm-no-limits-2026-12-08-rmdc

Intake mode `brief` (from scratch, Baseline `none`). The change list is `intake-files/BRIEF.md`. There is
no `PRD.md` or `schema-routes.md`, so the reconciliation below compares the brief with **the current
code** on `main` 5a3cd47 (each row cites both sides).

Ids: requirements `plans/requirements/<group>.md` (dotted ids), features `plans/features/<feature>/story.md`,
acceptance items `AC-n` in `plans/acceptance.md` (grouped by feature), decisions `plans/decisions.md` (D1–D26).

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| BRIEF.md:12 | No DM limit: send, the 3 lanes, broadcasts, retries, worker jobs and go-live stop checking | `operations.send-never-blocked-by-month`, `operations.broadcast-send-no-month-check`, `data.month-count-kept` | no-dm-limit | AC-10, AC-11 | covered |
| BRIEF.md:14 | Month-limit notices and the `direct_message_limit` kind go | `background.month-notices-removed`, `notifications.direct-message-limit-kind-removed` | no-dm-limit | AC-15 | covered (D7) |
| BRIEF.md:15 | Usage read returns DMs used, no limit, no "nearly" / "reached" | `operations.usage-read-used-only` | no-dm-limit | AC-14 | covered (D9) |
| BRIEF.md:16 | `message_month_limit` leaves plans and entitlements | `data.plan-limit-keys-tolerated` | no-dm-limit | AC-17, AC-41 | covered — readers go in release 1, the stored key goes in release 2 (D12) |
| BRIEF.md:17 | Go-live and resume have no month check | `operations.go-live-no-month-check` | no-dm-limit | AC-12 | covered |
| BRIEF.md:19 | No connected-account limit; the cap check on connect goes | `operations.connect-no-account-cap` | no-account-cap | AC-19 | covered |
| BRIEF.md:20 | The downgrade "keep these accounts" picker goes | `operations.change-plan-no-picker`, `operations.activate-route-removed`, `quality.removed-request-fields-ignored` | no-account-cap | AC-20, AC-22, AC-23 | covered (D13) |
| BRIEF.md:21 | Creator unlocks only `email_ask`, `phone_ask`, `reply_like_person`; every plan gets the other 4 | `data.plan-switch-values` | plan-switches | AC-1, AC-2, AC-3 | covered (D18 retired plans follow Free) |
| BRIEF.md:24 | Free gets reply lines and versions | `data.plan-switch-values`, `operations.free-reply-lines-rotate` | plan-switches | AC-1, AC-5 | covered (D11 runtime fix) |
| BRIEF.md:25 | Audit log only for Studio — new `audit_log` switch gates the list | `data.audit-log-switch`, `access.audit-log-studio-only` | audit-log-studio | AC-7, AC-8, AC-9 | covered — switch registered in release 1, Studio value + gate in release 2 (D16, D26) |
| BRIEF.md:27 | No trial: no `is_trial`, no trial record, no trial-ending notification | `operations.subscribe-no-trial`, `integrations.stripe-no-new-trial`, `data.trial-records-frozen`, `background.trial-end-kept`, `notifications.trial-ending-kept` | no-trial | AC-31, AC-33, AC-34 | covered — no new trial in release 1; running trials end as today; the record table goes in release 2 (D6, D17) |
| BRIEF.md:29 | No seat code: `seat_limit_reached`, the seat quantity sync and the re-check on reactivate / restore go | `operations.membership-no-seat-check`, `background.seat-sync-removed`, `integrations.stripe-quantity-one`, `background.stripe-quantity-reset` | no-seats | AC-26, AC-27, AC-28, AC-29 | covered (D15 adds the quantity fix) |
| BRIEF.md:31 | Plan text and seed: Free / Creator $29 ($23 yearly) / Studio $79 ($63 yearly), no limit text | `operations.plan-list-no-limits`, `quality.copy-and-docs-in-step` | plan-text-and-prices | AC-40, AC-42 | covered (D8 the frontend owns the list text) |
| BRIEF.md:55 | Keep counting DMs every month; never block on the count | `data.month-count-kept` | no-dm-limit | AC-11 | covered |
| BRIEF.md:56 | Remove every reader of the DM limit before deleting `message_month_limit` | `quality.two-release-deploy`, `data.plan-limit-keys-tolerated` | no-dm-limit | AC-17, AC-47 | covered (D12) |
| BRIEF.md:57 | Developer A's folders: delete only, tell Developer A first | `quality.developer-a-minimal-edits` | all | AC-45 | covered — superseded by D10 (minimal edits allowed, nothing sent) |
| BRIEF.md:60 | Never change `automation.validator.ts` | `quality.developer-a-minimal-edits` | all | AC-45 | covered |
| BRIEF.md:61 | Feature switches change in plan settings only; `plan_lacks_feature` unchanged | `access.plan-gates-open`, `data.plan-switch-values` | plan-switches | AC-2, AC-30 | covered |
| BRIEF.md:62 | "At least 3 reply lines" rule stays | — | plan-switches | — | out-of-scope (BRIEF.md:94) |
| BRIEF.md:63 | Keep permission names, 409s, account statuses, the token check job, notification kinds the frontend uses | `quality.developer-a-minimal-edits`, `notifications.plan-choice-required-kept` | all | AC-24, AC-25, AC-46 | covered (D22) |
| BRIEF.md:66 | Owner decisions: running trials, old notices, plan text, usage period | — | — | — | covered (D6, D7, D8, D9) |
| BRIEF.md:72 | Acceptance: searches find only history | `quality.acceptance-searches` | all | AC-43 | covered — release 1 leaves the stored keys, the seats column and their readers' tolerance; the search is scoped to code readers in release 1 and to everything in release 2 (D12) |
| BRIEF.md:74 | Acceptance: never refuse on a DM count; still counted | `operations.send-never-blocked-by-month`, `data.month-count-kept` | no-dm-limit | AC-10, AC-11 | covered |
| BRIEF.md:76 | Acceptance: usage read used only | `operations.usage-read-used-only` | no-dm-limit | AC-14 | covered |
| BRIEF.md:77 | Acceptance: connect never refused for a count; no picker | `operations.connect-no-account-cap`, `operations.change-plan-no-picker` | no-account-cap | AC-19, AC-20 | covered |
| BRIEF.md:78 | Acceptance: no trial, no record, no trial-ending notification | `operations.subscribe-no-trial` | no-trial | AC-31, AC-34 | covered — for new subscriptions; running trials finish (D6) |
| BRIEF.md:80 | Acceptance: no seat refusal, sync or re-check | `operations.membership-no-seat-check`, `background.seat-sync-removed` | no-seats | AC-26, AC-27 | covered |
| BRIEF.md:81 | Acceptance: switches match D3 | `data.plan-switch-values` | plan-switches | AC-1, AC-2 | covered |
| BRIEF.md:84 | Acceptance: audit-log list refused for Free / Creator, allowed for Studio | `access.audit-log-studio-only` | audit-log-studio | AC-9 (release 2); AC-7, AC-8 | out-of-scope for release 1 — release 2 (D26); release 1 checks the switch is registered and off |
| BRIEF.md:85 | Acceptance: dead notification kinds removed | `notifications.direct-message-limit-kind-removed` | no-dm-limit | AC-15 | covered (D7) |
| BRIEF.md:86 | Acceptance: plan text and seed match the prototype | `operations.plan-list-no-limits` | plan-text-and-prices | AC-40, AC-42 | covered (D8) |
| BRIEF.md:87 | Acceptance: only deleted lines in Developer A's files | `quality.developer-a-minimal-edits` | all | AC-45 | covered — superseded by D10 |
| BRIEF.md:88 | Acceptance: tests, `docs/routes.txt`, locale keys updated | `quality.copy-and-docs-in-step` | all | AC-44 | covered |
| BRIEF.md:92 | Out of scope: prices per currency, monthly ↔ yearly switch, team fixes (B4) | — | — | — | out-of-scope (BRIEF.md:92) |
| BRIEF.md:93 | Out of scope: Developer A's "untested" list | — | — | — | out-of-scope (BRIEF.md:93) |
| BRIEF.md:95 | Out of scope: sign-in (B2), Audience (B3) | — | — | — | out-of-scope (BRIEF.md:95) |
| decisions.md D14 | Restart accounts and lanes held by the old limits after deploy | `background.held-accounts-released` | release-held-accounts | AC-35, AC-36, AC-37, AC-39 | covered |
| decisions.md D15 | Stripe quantity 1 for new and existing subscriptions | `integrations.stripe-quantity-one`, `background.stripe-quantity-reset` | no-seats, release-held-accounts | AC-28, AC-38, AC-39 | covered |
| decisions.md D20 | A subscription made without Stripe starts `ACTIVE` | `operations.subscribe-no-trial` | no-trial | AC-32 | covered (AMBER) |
| decisions.md D21 | History values `plan_limit`, `plan_downgrade` stay allowed | `data.history-values-kept` | no-dm-limit, no-account-cap, release-held-accounts | AC-16, AC-21, AC-37 | covered (AMBER) |
| decisions.md D23 | Override check before the deploy | `data.override-rows-removed-keys`, `quality.override-check-before-deploy` | plan-switches | AC-6 | covered (AMBER) |
| decisions.md D25 | Weekly summary always counts the calendar month | — | — | — | out-of-scope (D25) |

## Reconciliation

The brief against the current code. "Code says" is what `main` 5a3cd47 does today; the file and line for each is in the routes-final decision it names (plans hold no source paths).

| # | Item | Brief says (file:line) | Code says (evidence with file:line in routes-final) | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| 1 | Trial flag on subscribe | no `is_trial` (BRIEF.md:27) | the subscribe body is strict and takes `is_trial` (routes-final SB5) | brief wins; old clients still send it | accept and ignore for one release (D13) |
| 2 | Default status | no trial (BRIEF.md:27) | the stored status defaults to `TRIALING` (routes-final SB7) | brief wins | a subscription made without Stripe starts `ACTIVE` (D20); the default changes in release 2 |
| 3 | Seats | "already unlimited" (BRIEF.md:29) | Stripe is billed the member count on create; the sync is switched off (routes-final SB2, SB3) | brief is wrong about billing: customers are billed per member | quantity 1 for new and existing (D15) |
| 4 | Audit-log gate | a switch gates the list (BRIEF.md:25) | the audit-log list has no plan gate (routes-final OG1) | brief wins | new gate; registered in release 1, enforced in release 2 (D26) |
| 5 | Free reply lines | delivered by switches alone (BRIEF.md:24) | rotation follows `reply_like_person`, not the switch (routes-final IS10) | switch alone does not deliver it | fix the reply sender (D11) |
| 6 | `plan_choice_required` | "(check)" (BRIEF.md:47) | the retired-plan notice — not part of the picker (routes-final SB10) | code wins | keep (D22) |
| 7 | Delete `message_month_limit` | after its readers go (BRIEF.md:56) | plan features and switches are parsed strictly by running instances, and migrations run before rollout (routes-final PL3, PL4) | one release cannot do both | two releases (D12); `audit_log` data waits too (D26) |
| 8 | Developer A's folders | delete only (BRIEF.md:57) | removing a check often needs a small edit, not only a deletion (routes-final K2 and each Developer A section's code changes) | brief too strict | minimal edits allowed, listed in routes-final and AS-BUILT (D10) |
| 9 | Plan feature text | backend seed text (BRIEF.md:31) | plans store switches only; the list text is built by the frontend (routes-final PL6) | code wins | backend verifies prices and limit-free copy only (D8) |

## Delta

n/a — initial (Baseline `none`).
