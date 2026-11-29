# Pending and deferred — fix-dm-engine-hardening-2026-11-27-yqjt

Written at Close (R22), 2026-11-28 (IST). Everything this iteration leaves open: follow-up work for the next iteration,
questions only the owner can answer, deploy steps, and the sibling work in meepzo-fe. The detail of each item is in
its [`AS-BUILT.md`](../AS-BUILT.md) row or [`decisions.md`](decisions.md) row; this file only lists them. Rows R1–R21 are
committed locally on `feat/instagram-automation`, with the Close's fixes in `e98aadcb` and `5cdb46d8` and the last
review fixes (D73) after them — the exact commits are in `git log origin/feat/instagram-automation..HEAD`; nothing is pushed until the iteration is frozen ([D43](decisions.md), [D44](decisions.md)). Updated after the pre-merge
reviews (D63–D72).

## 1. Follow-ups for the next iteration

| Item | Why it is open | Source |
| --- | --- | --- |
| Give the 10-minute subscription check its own queue and database slots | it shares `instagram-tasks` and its 3 slots with the missed-comment look (~49k Meta calls / 40 min at 10k accounts), which left AC-9 a thin margin (post look max 592 s vs the 600 s warn tier; 1 of 10,000 posts 7 s past it) | [D62](decisions.md), [AS-BUILT R21](../AS-BUILT.md#verification--r21) |
| Attach the driver cause to the database context's `ServiceUnavailableError` in `src/infrastructure/database/contexts/database-context.ts` — the root fix | R21 worked around it in the send core only (`retryLostDatabase`); other callers of `isTransientConnectionError` behind a unit of work share the blind spot | [D61](decisions.md) (2) |
| **Launch-iteration bug found by the R21 load run:** an Instagram `story_mention` webhook whose attachment payload has no `id` makes processing write a story-mention run without a story id; `chk_automation_runs_trigger_targets` rejects it (SQLSTATE 23514); the job retries 5 times and fails | `readAttachmentId` in `src/domains/app/sub-domains/instagram-webhook/instagram-webhook-event-dispatch.util.ts` returns `null` for a url-only payload. The demo seed (`instagram-webhook-event/seed/instagram-webhook-event.bulk.seed.ts`) mirrors Meta's documented url-only shape (`{ type: 'story_mention', payload: { url } }`). Whether Meta's webhook carries an id is unverified; Meta documents fetching it through the message's `story` field. Not fixed here (launch-iteration code, outside this iteration's scope) | R21 load run (records: the owner's brief for R22) |
| A disconnected account's `next_comment_check_at` never moves, so the missed-comment sweep's due listing walks past every such account | the SQL review deferred it | [D71](decisions.md) |
| A guard against a canary organization id that names a real customer — or a deploy checklist item for `INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID` | the hardening review deferred it; the canary's sends skip Meta for that organization | [D72](decisions.md) |
| Five older `IN (… SKIP LOCKED)` locks, outside this iteration's rows: the automation-run open-key stale-key delete, automation-run `stillWaiting`, instagram-sending-repair `deleteOldMinuteCounts` and the owner cancel of waiting messages (the decision counts five; four places are named here) | the tenant-isolation review fixed the iteration's own (`claimCommentChecks`, a materialized CTE) and left these | [D63](decisions.md) |
| A test for "L2 reaches Instagram only through the channel ports" (AC-16) | not test-enforced; one new direct import of an Instagram constant in `channel-connection-token-check.processor.ts` (R20) | [acceptance.md](acceptance.md) AC-16 |
| The 1 ms timing flake in `src/domains/app/__tests__/e2e/instagram-comment-to-dm.e2e.test.ts` AC-19.3 | 2101 > 2100 once in R19's run; re-runs green (16 / 16, folder 102 / 102) | [AS-BUILT R19](../AS-BUILT.md#verification--r19) |

### 1.1 Risks R21 did not retire (untested or unmeasured)

| Risk | Source |
| --- | --- |
| A ghost gate-1 place from a lost Lua reply (held ≤ 1 h); a gate-1 place held ≤ 1 h after a repair-settled send | [D61](decisions.md), [D58](decisions.md) |
| Mixed flag states during a flag flip (counted per key, not chaos-tested) | [D60](decisions.md), [D61](decisions.md) |
| A failover right after Meta answers can hold one send ≤ ~30 s, past the 15 s deploy drain budget when both coincide | [D61](decisions.md) |
| After a flag flip or a Redis namespace change, the hourly quick-count compare reports mismatches for ≤ 1 h (gate 1 starts empty) | [D61](decisions.md) |
| The per-class circuit under a Meta-side failure during a failover (R21's failover had Meta healthy and opened no circuit) | [D59](decisions.md), [D61](decisions.md) |
| With `SCALED_SWEEPS_ENABLED`, intake makes 2–4 more small reads per event (the DB `now()`, the erased and unsend keys) — not measured | [D54](decisions.md) |
| An unmatched Meta callback runs one transaction per organization with a live connection inside the request — at 10k organizations Meta's callback may wait | [D55](decisions.md) |
| With `WORKER_INSTAGRAM_DATABASE_SLOTS=3`, claims and intake share 2 slots; extra reads per settled fast send and per test end; the organization app-limit stop loops every account in one transaction | [D58](decisions.md) |
| The runbook's hand-move SQL for `automation_runs_default` rows (`observability.md`) was never run against a database | [D57](decisions.md) |
| Under a loaded parallel run, two 500-row claim pieces of the 6,000-account sweep test failed with an unconfirmed error (likely the 5 s test statement timeout); not investigated (the k6 run's sweep stayed 0 s behind) | [D53](decisions.md) |

Retired by R21 (for the record): the per-conversation claim walk (D60 — rewritten, EXPLAINed), the expiry's query plan
(A6 — rewritten), the recipient and expiry plans (D57, D53 — EXPLAINed, no change), the semaphore rebuild after a
Redis loss (D58 — the Redis-loss chaos test), the per-class circuit under a Postgres failover (D59 — no circuit opened).

### 1.2 Found at the merge (D77)

| # | Item | Why it waits |
| --- | --- | --- |
| 1 | The month-limit copy says "wait until the 1st" (`errors.json` `month_limit_reached`, `messageMonthLimitReached`), but with `BILLING_PERIOD_COUNTERS_ENABLED` on the refusal's `resets_on` is the billing period's end | the copy predates both sides; it needs a wording decision (an i18n key with the date) before the flag is switched on |
| 2 | `createAppContainer` is 102 lines (Biome's 100-line warning) after the merge added `quotaPeriodReader` beside `entitlementService` | a warning only; splitting the container is its own change |
| 3 | The CC3 callbacks match `provider_user_id`, which their F3 names the business integration **system user**, not the person who logged in; Meta's deauthorize / data-deletion callbacks name an app-scoped user | the callbacks still fall back to verify-before-revoke (CC1); owner test O1 of fix-meta-unified-login decides which id Meta sends |

## 2. Owner questions (answered at Close)

None open — all answered at Close (2026-11-28):

| # | Question | Answer |
| --- | --- | --- |
| 1 | The `Reviewed` cell of every row built under the `/goal` (R4–R21; R1–R3 were reviewed before `96e16028`) | approved as recorded — [D74](decisions.md) |
| 2 | Every AMBER decision (A1–A6, D27, D45, D48–D61, D63, D64, D66, D67, D71–D73) | approved as recorded — [D74](decisions.md) |
| 3 | AC-8's reading: a resume lands 2–3 minutes after the last committed piece | accepted — [D75](decisions.md) |
| 4 | AC-16: the Meta callback check's import of `INSTAGRAM_ACCOUNT_FRONTEND_PATH` | Meta-specific code, accepted; a Standing deviation — [D76](decisions.md) |
| 5 | The unbuilt generic L1 delta-counter helper | approved as recorded (part of question 2) — [D66](decisions.md) |

Also answered at Close: BP3 — build it ([D65](decisions.md)), never carry paid usage into the Free window
([D68](decisions.md)), keep D8's switch-on carry ([D70](decisions.md)); F34's log flood — fixed ([D64](decisions.md));
the operator replay — skipped or failed events only ([D69](decisions.md)).

## 3. Deploy and operations (owner steps)

Before the push (KICKOFF § 9, the Close gates — not yet run in R22): `pnpm ci:local`, `pnpm test:rls-role`,
`pnpm sonar:scan`, `/be-pre-merge-review` (review only); then `pnpm iteration:status fix-dm-engine-hardening-2026-11-27-yqjt done`
and `frozen` in the last commit (PR CI's Iteration freeze lane fails until then), and the one push after the freeze (D44).

1. **Migrations** (`pnpm db:migrate`; every deploy runs `prepareDatabase`), in order: `20261127100000_app_message_month_counts_period`
   (R4), `20261127110000_app_contact_tag_count_deltas` (R5), `20261127120000_app_instagram_send_facts` (R7),
   `20261127130000_app_contact_bulk_actions` (R11), `20261127140000_app_broadcasts_audience_cursor` (R12),
   `20261127150000_app_instagram_accounts_next_comment_check` (R14), `20261127160000_app_instagram_webhook_hygiene` (R15),
   `20261127170000_app_channel_connection_checks` (R20), `20261127180000_app_broadcast_recipients_split` and
   `20261127180100_app_partition_upkeep_part_per_commit` (R16), `20261127190000_app_sending_states_app_limit_organization`
   (R17), `20261128115200_app_dm_engine_review_fixes` (Close, [D71](decisions.md)). **Stop the workers before migrating**:
   the four-argument `app.fn_manage_time_partitions` is dropped ([D57](decisions.md) (3), [D71](decisions.md)), so a
   running old worker's upkeep call would fail. Several assume their tables are not deployed yet (the checks without `NOT VALID` on partitioned tables, R7;
   the one-statement recipient copy and the dropped four-argument upkeep function, [D57](decisions.md)) — true while
   `feat/instagram-automation` is unmerged; re-check if any of these tables reaches production first.
2. **Env** — `pnpm github:sync`: the seven step flags, all `false` by default (`BACKLOG_ALERTS_ENABLED`,
   `BILLING_PERIOD_COUNTERS_ENABLED`, `SEND_FENCE_ENABLED`, `RESUME_SWEEPS_ENABLED`, `SCALED_SWEEPS_ENABLED`,
   `FAIR_SENDING_ENABLED`, `META_CALLBACK_VERIFY_ENABLED`) and the optional `INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID`.
3. **Turning the flags on** — one at a time in the step order 0 → 6 above (the brief's build order and O4: each
   turned on in production once its gauges look right; [D9](decisions.md), [D22](decisions.md)). No runbook names a
   stricter order; two constraints from the records: per-conversation intake (`FAIR_SENDING_ENABLED`) comes after the
   delta counters (`BILLING_PERIOD_COUNTERS_ENABLED`), and `SEND_FENCE_ENABLED` is the incompatible settings release —
   once on, turning it off or rolling back pauses sending until an operator runs `pnpm ops:sending-state --minimum 1`
   (runbook `docs/deployment/runbooks/rollback-deploy.md` › Rolling back across the send fence, [D51](decisions.md)).
   Expect ≤ 1 h of quick-count mismatches after a `FAIR_SENDING_ENABLED` flip ([D61](decisions.md)).
4. **Canary** — the one-time setup in `docs/deployment/runbooks/observability.md` › Synthetic DM canary (an ops
   organization, one connected account, one contact, a keyword `canary` automation with a waiting hello), then the
   variable and `BACKLOG_ALERTS_ENABLED`. Check that the id names the ops organization, not a customer's — no guard
   exists yet ([D72](decisions.md)).
5. **Alerts** — load the rules in `observability.md`: the tiered backlog alerts (D14), `duplicate_delivery_total`, the
   canary page alert, `instagram_webhook_intake_oldest_waiting_seconds` (2 / 5 min), the default-part rules (1 h / 6 h).
6. **Capacity** — `docs/deployment/runbooks/resource-limits.md`: with `FAIR_SENDING_ENABLED`, claims and intake share 2 of
   the default 3 Instagram database slots; raise `WORKER_INSTAGRAM_DATABASE_SLOTS` (and `DATABASE_POOL_MAX`) if tickets go
   back for want of a slot.

## 4. Sibling repository — meepzo-fe

- The contract changes in [`frontend-route-map.md`](frontend-route-map.md) § 1 (the billing-period `resets_on`, the
  new values `organization_off`, `unsend`, `erased`, `unsent`, the masked webhook payload, the two notice `problem`
  values). No screen changes and nothing to remove (§ 4); meepzo-fe takes them in its own iteration.
- The push-policy docs patch — this repository's `47b79b0c` (ask the push policy once, commit locally per row, push
  after the freeze, in `iterations/CLAUDE.md` and the agent-os skills) — was offered for meepzo-fe and not started (the
  "same task, same pattern" rule).
