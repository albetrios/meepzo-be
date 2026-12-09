# Acceptance — change-flowdm-no-limits-2026-12-08-rmdc

Brief mode, **release 1 of 2** (D12). Every item traces to a line of `intake-files/BRIEF.md` or, for a
decision-only item, to a row of `plans/decisions.md`. Items are grouped by feature (the story that lists them is
named in each heading); the last group is checked across every feature at the close sweep (ROUTE R8). Result and
Evidence stay empty until built; at Close each is `pass`, `partial`, `open` or `deferred` with its test or command.

An item marked **(release 2)** is traced here so the brief is fully covered, but is checked by the release-2
iteration, not this one.

## plan-switches — [`features/plan-switches/story.md`](features/plan-switches/story.md)

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 Every plan, Free included, has `multiple_public_reply_lines`, `message_versions`, `past_comments` and `extra_delay` on, in a fresh database and in an existing one alike | `intake-files/BRIEF.md:81-82`, `:22-23` | | |
| AC-2 Only `email_ask`, `phone_ask` and `reply_like_person` stay behind Creator: off for Free, on for Creator and Studio; a Free organization using one of them is refused with `plan_lacks_feature` naming it, as today | `intake-files/BRIEF.md:82-83`, `:21-22`, `:61-62` | | |
| AC-3 The retired plans (Starter, Growth, Pro) carry exactly Free's switches | `plans/decisions.md` D18 | | |
| AC-4 Turning the four switches on for Free sends no notice to anyone | `plans/decisions.md` D19 | | |
| AC-5 A Free organization's public comment replies rotate through its reply lines (not the first line only); with `multiple_public_reply_lines` off for an organization only the first line is sent; the "at least 3 reply lines" rule and the automation validator are unchanged | `intake-files/BRIEF.md:24`, `:62`; `plans/decisions.md` D11 | | |
| AC-6 Override check done before the deploy: every live per-organization override on the four switches was listed, a keep-or-remove decision taken for each, and the list and outcome recorded in `AS-BUILT.md` before the release-1 deploy | `plans/decisions.md` D23 | | |

## audit-log-studio — [`features/audit-log-studio/story.md`](features/audit-log-studio/story.md)

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-7 Release 1: an `audit_log` switch exists, off for every plan and every organization, can be granted to one organization by an override, and shows as off in the entitlements read; no stored plan row gains it | `intake-files/BRIEF.md:25-26`; `plans/decisions.md` D16, D26 | | |
| AC-8 Release 1: the organization's audit-log list behaves as today on every plan — nothing is refused for the plan yet — and plan and override reads succeed in both the old and the new code during the rollout | `plans/decisions.md` D26 | | |
| AC-9 **(release 2)** The team audit-log list is refused with `plan_lacks_feature` naming `audit_log` for Free and Creator and allowed for Studio; a personal workspace keeps its own log; an override grants it; grace keeps access, read-only loses it; every plan keeps recording | `intake-files/BRIEF.md:84`, `:25-26`; `plans/decisions.md` D16, D26 | | |

## no-dm-limit — [`features/no-dm-limit/story.md`](features/no-dm-limit/story.md)

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-10 Sending in every lane (fast, slow, reply, broadcast), broadcasts, retries of failed messages (contacts and automations), background jobs, go-live and resume never refuse, delay or hold anything because of a monthly DM count, even for an organization already past its old limit | `intake-files/BRIEF.md:74-75`, `:12-14` | | |
| AC-11 DMs are still counted on every send, in today's period (calendar month in the organization's time zone, or the billing period with billing-period counting on), and counts are kept 13 months | `intake-files/BRIEF.md:75`, `:55`; `plans/decisions.md` D9 | | |
| AC-12 Going live and resuming an automation never report a `month_limit_reached` problem or `resets_on`; every other go-live check and the way go-live failures are reported are unchanged, as is the refusal of a DM outside the 24-hour window | `intake-files/BRIEF.md:17-18`, `:63-64` | | |
| AC-13 Sending a broadcast is never refused with `message_month_limit_reached`; its read-only and `broadcasts` checks are unchanged | `intake-files/BRIEF.md:12-14` | | |
| AC-14 The usage read returns the DMs used and `resets_on` over today's period, with no `limit`, no `state` and no "nearly" or "reached" notice; its other notices are unchanged | `intake-files/BRIEF.md:76`, `:15-16`; `plans/decisions.md` D9 | | |
| AC-15 The dead notification kinds are removed per the owner's decisions: `direct_message_limit` is gone now (no month notice, no preference to see or set) while the type `billing.usage_threshold` and every stored notification, preference and policy row stay (D7); `billing.trial_ending` stays until release 2 because running trials still use it (D6); `billing.plan_choice_required` stays (D22). The weekly summary says "N DMs" this month, never "N of LIMIT" | `intake-files/BRIEF.md:85`, `:14-15`; `plans/decisions.md` D6, D7, D22 | | |
| AC-16 No account or lane is newly stopped for the month (`plan_limit` is never written), no account shows a "DM limit reached" blocker, and stored `plan_limit` values stay readable as history | `intake-files/BRIEF.md:12`; `plans/decisions.md` D21 | | |
| AC-17 Tolerant reads during the rollout: with the release-1 data changes applied, both the old and the new code read every plan and every override without error; the new code reads a plan the same with or without `message_month_limit` and `channel_accounts_max` and ignores both; stored plan rows still hold them (release 2 strips them) | `intake-files/BRIEF.md:56`; `plans/decisions.md` D12 | | |
| AC-18 Overrides on `message_month_limit` and `channel_accounts_max` are soft-deleted (kept as history), no new one can be set, and every override read succeeds | `intake-files/BRIEF.md:16`; `plans/decisions.md` D12 | | |

## no-account-cap — [`features/no-account-cap/story.md`](features/no-account-cap/story.md)

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-19 Connecting accounts is never refused for a count on any plan (a Free organization can connect a second, fourth or eleventh account); no answer carries `plan_room` or `is_in_plan` | `intake-files/BRIEF.md:77`, `:19-20` | | |
| AC-20 Changing plan takes no account picker: a request that sends `keep_channel_account_ids` (any well-formed value — a malformed one is still `400`, routes-final § 3.8) gets the same result as one without it, for one release; the scheduled-change answer no longer carries the kept accounts | `intake-files/BRIEF.md:77`, `:20`; `plans/decisions.md` D13 | | |
| AC-21 A move down holds no account for a count (`plan_downgrade` is never written) and still turns off the features the new plan lacks, as today | `intake-files/BRIEF.md:20`; `plans/decisions.md` D21 | | |
| AC-22 The "activate this held account" action is gone, from the API and from the route catalog | `plans/decisions.md` D13 | | |
| AC-23 A plan change the old code queued with a list of accounts to keep still runs after the deploy and ignores the list | `plans/decisions.md` D12, D13 | | |
| AC-24 Account statuses (`connected`, `error`, `revoked`) and the token check are unchanged | `intake-files/BRIEF.md:64-65` | | |
| AC-25 The retired-plan notice `billing.plan_choice_required` and the "plan choice required" flag are unchanged | `intake-files/BRIEF.md:47`; `plans/decisions.md` D22 | | |

## no-seats — [`features/no-seats/story.md`](features/no-seats/story.md)

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-26 Inviting, reactivating and restoring a member is never refused for seats and never re-checks seats; `seat_limit_reached` no longer exists | `intake-files/BRIEF.md:80`, `:29-30` | | |
| AC-27 No seat quantity sync: a member joining, leaving, being reactivated or restored changes no Stripe quantity, and there is no hourly seat reconcile | `intake-files/BRIEF.md:80`, `:29-30` | | |
| AC-28 A new Stripe subscription is created with quantity 1 whatever the member count, and a scheduled plan change carries quantity 1 | `plans/decisions.md` D15 | | |
| AC-29 Subscription and entitlement answers carry no seat counters or seat limits (`seats_total`, `seats_used`) | `intake-files/BRIEF.md:29`; `plans/decisions.md` D13 | | |
| AC-30 No route or background job declares a limit gate; the routes left with no gate (picking accounts to connect, the two retries of failed messages, invite, reactivate and restore) declare themselves open with a reason, and the plan-gate coverage check passes | `intake-files/BRIEF.md:72-73`; `plans/decisions.md` D13 | | |

## no-trial — [`features/no-trial/story.md`](features/no-trial/story.md)

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-31 Starting a subscription on any plan takes no trial: no Stripe trial and no trial record; a request that still sends `is_trial` (true or false) is accepted and the field ignored, for one release | `intake-files/BRIEF.md:78`, `:27-28`; `plans/decisions.md` D13 | | |
| AC-32 A subscription made without Stripe starts active, not trialing, and the audit log records a plain subscription start, not a trial start | `plans/decisions.md` D20 | | |
| AC-33 Trials running at the deploy end exactly as today: the reminder 3 days and 1 day before the end, the move to Free when unpaid, the move-down steps, the trial end in answers, and an account connected during such a trial recorded against it | `plans/decisions.md` D6 | | |
| AC-34 Once the last trial started before release 1 has ended (at most 7 days after the deploy), no trial record and no trial-ending notification is created any more; release 2 removes the trial code and drops the records | `intake-files/BRIEF.md:78-79`; `plans/decisions.md` D6, D17 | | |

## release-held-accounts — [`features/release-held-accounts/story.md`](features/release-held-accounts/story.md)

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-35 Held accounts released: right after the release-1 deploy every account held by the account cap (`plan_downgrade`) follows only its organization's plan state again, sending when the plan is live and staying stopped when it has ended | `plans/decisions.md` D14 | | |
| AC-36 Every lane held by the month limit (`plan_limit`) is drained and its held messages go out; the month wake kept in release 1 lifts any such stop still open | `plans/decisions.md` D14 | | |
| AC-37 Afterwards no account or lane is held by `plan_downgrade` or `plan_limit`, and both values stay readable as history. Checked after the release-1 rollout, once a `repair-plan-stops` run has passed: `SELECT count(*) FROM app.channel_accounts WHERE plan_stop_reason IN ('plan_limit','plan_downgrade') AND connection_status <> 'revoked'` = 0 and `SELECT count(*) FROM app.instagram_send_stops WHERE ended_at IS NULL AND reason IN ('plan_limit','plan_downgrade')` = 0 (if either stays above 0, scope it as the sweep is: organizations with `deleted_at IS NULL`, and for the stop rows accounts not `revoked`) | `plans/decisions.md` D14, D21 | | |
| AC-38 Stripe quantities reset: every existing Stripe subscription billed for more than one seat is set to 1 with no proration, and the report lists each subscription with its old and new quantity for finance | `plans/decisions.md` D15 | | |
| AC-39 The Stripe seat reset was tried first as a dry run; it and the two changed sweeps change nothing when run a second time; their results are recorded in `AS-BUILT.md` | `plans/decisions.md` D14, D15, D27 | | |

## plan-text-and-prices — [`features/plan-text-and-prices/story.md`](features/plan-text-and-prices/story.md)

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-40 Prices match the prototype in the seed and in the stored plans: Free 0; Creator $29 a month, $23 a month billed yearly; Studio $79 a month, $63 a month billed yearly | `intake-files/BRIEF.md:31-32`, `:86`; `plans/decisions.md` D8 | | |
| AC-41 No answer (the plan list, a single plan, the entitlements read, the organization context) carries `message_month_limit`, `channel_accounts_max` or a seat limit, even though stored plan rows hold the two keys until release 2 | `intake-files/BRIEF.md:16`, `:19`, `:86`; `plans/decisions.md` D12 | | |
| AC-42 No limit wording is left in backend copy (English and Spanish messages, route descriptions, API docs, plan seed comments); the plan feature-list text is the frontend's, built from `features`, and no text is added to the API | `intake-files/BRIEF.md:32`, `:86`; `plans/decisions.md` D8 | | |

## Quality — every feature, checked at the close sweep (listed in [`features/plan-text-and-prices/story.md`](features/plan-text-and-prices/story.md))

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-43 Search for `message_month_limit`, `channel_accounts_max` and `seat_limit`. **Release 1:** outside history (migrations, frozen iterations) no code reads either key and `seat_limit` appears nowhere; the two keys are still named only where stored data must stay valid while the old code runs (the plan catalog seed and test plan fixtures, which still write them as long as the stored-plan rule requires them, and the release-1 data change that soft-deletes the override rows), because stored data keeps the keys until release 2. **(release 2)** The same search finds only history | `intake-files/BRIEF.md:72-73`, `:56`; `plans/decisions.md` D12 | | |
| AC-44 Tests, `docs/routes.txt`, the English and Spanish locale keys and the API docs are updated: removed refusals and notices are gone from both locales, and the removed route is gone from the catalog | `intake-files/BRIEF.md:88` | | |
| AC-45 In Developer A's folders only the edits listed as code changes in the route review were made (deletions, plus the minimal edits D10 allows), each recorded in `AS-BUILT.md`; nothing was sent to Developer A; the automation validator is unchanged | `intake-files/BRIEF.md:87`, `:57-60`; `plans/decisions.md` D10 | | |
| AC-46 The permission names `automation:create`, `automation:update`, `automation:delete` and the notification kinds the frontend uses (other than the removed `direct_message_limit`, D7) are unchanged | `intake-files/BRIEF.md:63-65`; `plans/decisions.md` D7 | | |
| AC-47 Two releases: release 1 removes no stored key, column, table or allowed value that the old code reads strictly; its data changes run before the rollout; the release-2 follow-up (at least 7 days after release 1 is live) is named with its list | `intake-files/BRIEF.md:56`; `plans/decisions.md` D12, D17 | | |
| AC-48 The old request fields accepted and ignored: `is_trial` and `keep_channel_account_ids` are accepted for one release with no effect, and any other unknown field in those two requests is still refused | `plans/decisions.md` D13 | | |
