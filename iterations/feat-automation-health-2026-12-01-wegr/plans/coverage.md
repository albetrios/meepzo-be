# Coverage — feat-automation-health-2026-12-01-wegr

Brief mode, from scratch (no PRD / schema-routes): every row is a `BRIEF.md` item; the reference for "what exists" is
the current code (`feat/instagram-automation` at `d328d38f`).

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:5` | delivery funnel per automation — triggered, sent, skipped by reason, failed by reason, replied; 24 h / 7 d / 30 d; kept 13 months | data.delivery-counts, operations.automation-health | automation-health | AC-1 | covered |
| `BRIEF.md:10` | health status per automation — healthy / degraded / stopped, one deciding reason, since when | data.health-state, operations.automation-health | automation-health | AC-2 | covered |
| `BRIEF.md:13` | "why didn't she get it?" — per contact and per comment | operations.contact-lookup | contact-lookup | AC-3 | covered |
| `BRIEF.md:15` | account health in one view | operations.account-health | account-health | AC-4 | covered |
| `BRIEF.md:19` | webhook-silence detection | background.webhook-silence | account-health | AC-2, AC-5 | covered |
| `BRIEF.md:21–26` | alerts — when, who, how often | notifications.health-alerts, data.health-problems | health-alerts | AC-5 | covered |
| `BRIEF.md:27` | Meta's 7-day window for ad-started DMs | operations.ad-window | ad-window | AC-6 | covered |
| `BRIEF.md:41–44` | backend only; new read routes; existing routes extended additively | — | all | — | covered |
| `BRIEF.md:49–57` | rules: additive API, derived status, deduped alerts with preferences, no personal data, Meta's outage is Meta's, ad window only for ad referrals, RLS | quality.* | all | AC-1–AC-6 | covered |
| `BRIEF.md:61–71` | acceptance criteria AC-1 – AC-6 | — | — | AC-1–AC-6 | covered |
| `BRIEF.md` › Out of scope | frontend screens, outbound customer webhooks / Zapier, agency view, public status page, AI, send or retry changes | — | — | — | out-of-scope ([H-D3](decisions.md)) |

## Reconciliation — the brief against the current code

No PRD or schema-routes, so each row compares a brief item with what the code does today (evidence: `file:line`).

| # | Item | Brief says | Code today | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| R1 | Durable outcome counts | counts survive 13 months (`BRIEF.md:5`) | outgoing messages kept ~30 d (`instagram-outgoing-message.schema.ts:186`), send attempts 8 d (`instagram-sending.constants.ts:200`), webhook events 8 d; analytics day counts have no failed / skipped (`instagram-analytics.schema.ts:64`); send day counts are per account only (`instagram-send-day-count.schema.ts:16`) | new durable counts needed | db-changes stage 1 |
| R2 | Health status | stored, derived, with reason and since (`BRIEF.md:10`) | none: `automations.status` is draft / live / paused (`automation.constants.ts:8`); `stopped_reason` covers only bad_text / post_deleted (`automation.constants.ts:135`) | new stored state | db-changes stage 2 |
| R3 | Contact lookup | every automation that considered her (`BRIEF.md:13`) | route `GET /app/contacts/:contact_id/activity` lists her outgoing messages (30 d) and run events (`contact.routes.ts:122`); skip / ignore reasons live on webhook events (8 d) and comment logs (90 d) | build on the existing activity; the lookup is limited by each source's keep time | Step 4 question (keep window) |
| R4 | Account health | one read (`BRIEF.md:15`) | spread across routes 63 sending-status, 64 usage, channel-account GET + capabilities, channel-connection GET | one new read composing them | route-changes |
| R5 | Webhook silence | detect "no events while posts get comments" (`BRIEF.md:19`) | the 10-minute subscription check sets `messages_webhook_missing_at` for messages only (`instagram-account-tasks.processor.ts:907`); the missed-comment check finds missed comments and sends `automation.stopped` (`instagram-missed-comment-check.processor.ts:1167`) | extend, don't duplicate: comments silence comes from the missed-comment check's own finding | worker-changes WC-4 |
| R6 | Token expiry alert | 7 days ahead (`BRIEF.md:22`) | the token check stamps `last_check_error = token_expires_soon` and logs only (`channel-connection-token-check.processor.ts:395`) | add the notice | worker-changes WC-5 |
| R7 | Permission missing / insights refused alerts | alert (`BRIEF.md:22`) | `scopes` re-read, no notice (`channel-connection-token-check.processor.ts:385`); insights refusal edits `channel_accounts.scopes` only (`instagram-insight-snapshot.processor.ts:461`) | add the notices | worker-changes WC-5 |
| R8 | Month limit alerts | reuse 80 % / 100 % (`BRIEF.md:22`) | exist: `billing.usage_threshold` (`message-month-notice.service.ts:53`) | reuse as is | none |
| R9 | Who is told | every owner and admin, by preference (`BRIEF.md:25`) | kind `automation_problem` goes to AUTOMATION_EDITORS, email + in-app (`notification.constants.ts:109`); owner problem emails 1 per kind per account per 6 h (`instagram-owner-problem-email.constants.ts:15`) | reuse the kind and the sender; confirm the audience | Step 4 question |
| R10 | Re-alert only when a fixed problem returns | `BRIEF.md:26` | dedupe keys per notice (`notification-notice.service.ts:135`) — no notion of a problem being fixed then returning | a problem record that opens and closes | db-changes stage 2 |
| R11 | Meta degraded vs account broken | `BRIEF.md:54` | app-wide `sending_states.all_stop_reason` (`instagram_down`, `app_limit`) (`sending-state.schema.ts:38`) | reuse it as "Meta's state" | route-changes (account health) |
| R12 | 7-day ad window | ad-started only (`BRIEF.md:27,55`) | fixed 24 h − 15 min (`automation-run.constants.ts:325`) on `contact_activities.last_direct_message_received_at`; ad referrals stored only as `contacts.came_in_via` / `came_in_ref` on the first run, and the run's `trigger_type = ad_message` (`contact.schema.ts:99`) — no referral time | store when an ad-started conversation began; widen the window for those | db-changes stage 1; Step 4 question (verify Meta's page) |

## Delta

n/a — initial (Baseline `none`, [H-D4](decisions.md)).
