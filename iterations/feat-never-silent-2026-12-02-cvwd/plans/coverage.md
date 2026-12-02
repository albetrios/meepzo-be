# Coverage — feat-never-silent-2026-12-02-cvwd

MODE initial · Intake mode brief (from scratch: `intake-files/BRIEF.md` is the whole snapshot) · Intake hash `05090ad57aca` · 2026-12-02

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| BRIEF.md:7 | The comment trace — ordered steps, passed / stopped / not reached, reason and fix | `operations.comment-trace` | comment-trace | AC-1, AC-2 | covered |
| BRIEF.md:38 | The contact trace — her recent comments' and messages' traces | `operations.contact-trace` | comment-trace | AC-3 | covered |
| BRIEF.md:8 | "Test this automation" — dry run, no send, no write | `operations.automation-test` | automation-test | AC-4 | covered |
| BRIEF.md:9 | Routing guard — subcode 2534037 as its own reason | `data.routing-reason` | routing-guard | AC-5 | covered |
| BRIEF.md:9 | Routing guard — Meta's hand-off fields recorded | `data.handoff-facts` | routing-guard | AC-6 | covered |
| BRIEF.md:9 | Routing guard — the account problem "another app owns these conversations" | `background.routing-problem` | routing-guard | AC-5 | covered |
| BRIEF.md:9 | Routing guard — standby / handover webhooks if our login type gets them | `integrations.routing-webhooks` | routing-guard | AC-6 | covered |
| BRIEF.md:10 | F1 account-insight metric names | `integrations.insight-metric-names` | meta-fixes | AC-7 | covered |
| BRIEF.md:10 | F2 `message_edit` subscription | `integrations.message-edit` | meta-fixes | AC-8 | covered |
| BRIEF.md:10 | F3 story metric names | `integrations.story-metric-names` | meta-fixes | AC-9 | covered |
| BRIEF.md:11 | Support diagnostics read — no message text, no personal data | `operations.support-diagnostics`, `quality.no-personal-data` | support-diagnostics | AC-10 | covered |
| BRIEF.md:12 | The carried-over TSDoc fix (route 155 service) | `quality.carried-fixes` | meta-fixes | — | covered |
| BRIEF.md:26 | Rule: read-only explanations | `quality.read-only-explanations` | comment-trace, automation-test | AC-4 | covered |
| BRIEF.md:27 | Rule: from our records only; "not received" never guessed | `data.trace-from-records` | comment-trace | AC-1 | covered |
| BRIEF.md:28 | Rule: one reason vocabulary | `data.one-reason-vocabulary` | comment-trace, routing-guard | AC-1, AC-5 | covered |
| BRIEF.md:29 | Rule: team-only, organization-scoped, permission-gated; 404 across organizations | `access.trace-scope` | all routes | AC-1–AC-4, AC-10 | covered |
| BRIEF.md:31 | Rule: 2534037 is permanent for the conversation, counted once, never retried blindly | `data.routing-reason` | routing-guard | AC-5 | covered |
| BRIEF.md:32 | Rule: F1–F3 keep tables and routes; old rows stay | `data.meta-names-only` | meta-fixes | AC-7–AC-9 | covered |
| BRIEF.md:46 | Only the reachable tests; Close gates pass | `quality.reachable-tests` | — | AC-11 | covered |
| BRIEF.md:48–54 | Out of scope (screens, default-app change, Meta-or-me, AI, backfill) | — | — | — | out-of-scope (N-D1, N-D2) |

## Reconciliation — the brief against the code today (no PRD / schema-routes in a brief from scratch)

| # | Item | Brief says (file:line) | Code says (file:line) | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| RC-a | Subcode 2534037 | its own failure reason (BRIEF.md:9) | already mapped to group `other_app` (`instagram-sending.constants.ts:383`), which settles **skipped · `person_error`** with real person errors (`instagram-send-error.util.ts:437–439`) | the reason is lost today | a new reason value on the message, attempt and outcome lists (a migration on their CHECKs) — Step 4 Q |
| RC-b | A comment no automation matched | the trace names "no matching automation" (BRIEF.md:36) | `handleComment` returns `nothing_matched` and writes **no** comment log (`automation-run.service.ts:1399`) | not explainable after the fact | record it, or re-check against today's automations — **RED** Step 4 |
| RC-c | Meta's hand-off fields | recorded (BRIEF.md:9) | recognised and **skipped** by the classifier (`instagram-webhook-event-classifier.util.ts:254–256`) | dropped today | store when present — where (account / conversation) is Step 4 |
| RC-d | Standby / handover | used if delivered to our login type (BRIEF.md:9) | not subscribed; Meta's Unified Login field table omits them (catalog v6 F4) | unknown | verify first (an owner test on the developer app), plan the fallback (RC-a, RC-c) |
| RC-e | Diagnostics without personal data | ids, counts, codes only (BRIEF.md:30) | comment logs hold `comment_text`, `commenter_username` (`automation-comment-log.schema.ts`) | must be filtered | diagnostics reads never select them |
| RC-f | How far back a trace sees | — | runs and comment logs kept 90 days (`AUTOMATION_RUN_KEEP_DAYS`), a comment's own lookup reads the last two month parts (`lastTwoMonthsStart`) | a limit to state | the trace answers "older than what we keep" past it |
| RC-g | Comment received | the first step (BRIEF.md:7) | the comment inbox stores every comment (`app.instagram_comments`, 90 days) and the missed-comment look records late finds | supported | the trace's first step reads it |

## Delta

n/a — initial (Baseline none); the brief carries the change.
