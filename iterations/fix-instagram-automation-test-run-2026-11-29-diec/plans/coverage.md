# Coverage — fix-instagram-automation-test-run-2026-11-29-diec

Mode initial (Baseline none) · Intake mode brief · Intake hash `07f3f58e86eb` · 2026-11-29 · Stage: Step 6 (every row covered).
Planning is not done while any row is `open`. Filled at Step 6: every row `covered` or `out-of-scope`; the ROUTE row per item is in `KICKOFF.md` § 5.

## Coverage

### Test-run findings (BRIEF.md › A)

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:17` | T1 comment start: first DM and public reply wake only at the `:00` repair | `background.wake-on-save` | prompt-sending | AC-1 · R4 | covered |
| `BRIEF.md:18` | T2 re-ask job id right only with `SEND_FENCE_ENABLED` | `background.reopen-job-id` | prompt-sending | AC-2 · R3 | covered |
| `BRIEF.md:19` | T3 leftover: `invalidEmail` copy names a button that is gone | `quality.copy-invalid-email` | complete-records | AC-3 · R7 | covered |
| `BRIEF.md:20` | T4 `subscribed_apps` matched on `id`, Meta sends `app_id` | `background.subscription-check` · `integrations.subscribed-apps-shape` | meta-answers | AC-4 · R15 | covered |
| `BRIEF.md:21` | T5 follow answer never saved on the contact | `data.contact-follow` · `background.follow-live-check` | complete-records | AC-5 · R11 | covered |
| `BRIEF.md:22` | T6 reply / hide result dropped for an ended run; `public_reply_text` never written | `data.comment-log-reply` · `background.late-result` | complete-records | AC-6 · R1, R9 | covered |
| `BRIEF.md:23` | T7 ignored DM / story reply keeps no reason; `once_per_post` for every start type | `data.ignored-reason` · `background.held-reason` | complete-records | AC-7 · R2, R10 | covered |

### Sweep findings (BRIEF.md › B, C)

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:29` | N1 a DM proved `sent` after `unknown` reaches no broadcast, inbox or day count | `background.proved-sent` | broadcast-counting | AC-8 · R6 | covered |
| `BRIEF.md:30` | N2 an automation-hidden comment shows visible; unhide does nothing | `data.comment-hidden` · `operations.unhide-automation-hidden` | complete-records | AC-9 · R8, R12 | covered |
| `BRIEF.md:31` | N3 a skipped event drops the broadcast reply / tap / chat-open | `background.broadcast-on-skip` | broadcast-counting | AC-10 · R13 | covered |
| `BRIEF.md:32` | N4 a public-reply skip stored `failed`; a hide skip keeps no reason | `data.comment-log-reply` | complete-records | AC-11 · R1, R9 | covered |
| `BRIEF.md:33` | N5 a mention without Meta's field stored as text read | `data.mention-text-read` · `integrations.mention-readers` | complete-records | AC-12 · R15 | covered |
| `BRIEF.md:34` | N6 Meta readers with no fixture of a real answer | `integrations.meta-fixtures` | meta-answers | AC-18 · R16 | covered |
| `BRIEF.md:42` | N7 a conversation release wakes no sender | `background.held-wake` · `operations.release-wakes` | prompt-sending | AC-13 · R5, R14 | covered |
| `BRIEF.md:43` | N8 route 154 ends the stops but starts no lane turn | `operations.message-access-wakes` | prompt-sending | AC-14 · R14 | covered |
| `BRIEF.md:44` | N9 tag counts lag the delta fold | `data.tag-counts-current` · `operations.tag-list-current` | tag-counts | AC-15 · R17 | covered |
| `BRIEF.md:45` | N10 the owner's retry waits for the repair; its fast id repeats | `background.proved-sent` | broadcast-counting | AC-8 · R6 | covered |
| `BRIEF.md:51–57` | Flags: fixes live only behind default-off flags (7 flags) | `quality.flag-off` | flag-off | AC-17 · R18 | covered |
| `BRIEF.md:52` | `RESUME_SWEEPS_ENABLED` off: a failed first audience add strands a broadcast | `background.audience-recovery` | broadcast-counting | AC-17 · R7 | covered |
| `BRIEF.md:61` | D: re-run the test-run cases at production defaults and at `.env.example` | `quality.real-account-retest` | real-account-retest | AC-1–AC-7, AC-19 · R19 | covered |

### Rules (BRIEF.md › Rules)

| Source | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:83` | Reuse `wakeLaneTurns`, `recordContactProfile`, `recordBroadcastMessageResult`, `recordConversationMessage`, `InstagramCommentRepository.update` | `quality.reuse` | all | AC-19 · every row | covered |
| `BRIEF.md:84` | T2's id the same in the after-commit add and the repair | `background.reopen-job-id` | prompt-sending | AC-2 · R3 | covered |
| `BRIEF.md:85` | T1 keeps the lanes' pacing (1.5 s slow gap, 20 s reply gap) | `background.wake-on-save` | prompt-sending | AC-1 · R4 | covered |
| `BRIEF.md:86` | Reply / hide results written by comment id whatever the run status | `background.late-result` | complete-records | AC-6 · R9 | covered |
| `BRIEF.md:87` | A reason names the real case; a widened list changes its CHECK | `background.held-reason` · `data.comment-log-reply` | complete-records | AC-7, AC-11 · R1, R2, R10 | covered |
| `BRIEF.md:88` | T5 freshness: a stale "following" must not skip a later follow ask | `data.contact-follow` · `background.follow-live-check` | complete-records | AC-5 · R11 | covered |
| `BRIEF.md:89` | No fix depends on a default-off flag; tests cover the flag-off path | `quality.flag-off` | flag-off | AC-17 · R18 | covered |

### Out of scope (BRIEF.md › Out of scope)

| Source | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:115` | The test run's 7 product questions | — | — | — | out-of-scope ([BRIEF](../intake-files/BRIEF.md)) |
| `BRIEF.md:116` | Turning any hardening flag on in production | — | — | — | out-of-scope |
| `BRIEF.md:117` | `main`'s four clinic-removal commits | — | — | — | out-of-scope |
| `BRIEF.md:118` | The test run's small notes | — | — | — | out-of-scope |

## Delta

n/a — initial (Baseline none). The brief is the change list; it is reconciled against the current code
(`feat/instagram-automation` at `8465c3ed`) and the earlier iterations' decisions below.

## Reconciliation

Brief mode carries no `PRD.md` / `schema-routes.md`, so each row weighs the brief against the code and the decision
that shaped it.

| # | Item | The brief says | The code / earlier decision says | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| X1 | T1 target | ≤ 3 s like the fast lane (test report) · planned time (`BRIEF.md:85`) | `REPLY_LANE_SETTINGS.gapMilliseconds = 20_000`, `SLOW_LANE_SETTINGS.minimumGapMilliseconds = 1500` (`instagram-sending.constants.ts`) | **Planned time**: the gaps are the design (dm-sending plan §28–29) | acceptance reads "at its planned time" |
| X2 | T2 flag | fix without the flag (`BRIEF.md:84`, D2) | hardening D9: one env flag per step, off by default; `instagram-send-fast.queue.ts:69` | **D2 narrows D9** for the job id only | the fence stays behind its flag |
| X3 | T5 saving the follow answer | save it on every read (`BRIEF.md:21`) | `automation-run.service.ts:2231` skips the follow ask whenever `is_following_account === true`, so a saved `true` skips it for good | **Decided** ([D5](decisions.md)) | per D5 |
| X4 | T7 where the reason lives | a visible reason by start type (`BRIEF.md:23`, `:87`) | webhook-event `skip_reason` CHECK holds intake reasons only (`instagram-webhook-event.schema.ts:164`, `status = skipped` ⇔ reason); the comment log has its own `ignored_reason` (`automation-comment-log.schema.ts:99`) | **Decided** ([D4](decisions.md)) | per D4 |
| X5 | N3 the automation switch and broadcasts | broadcast bookkeeping should run (`BRIEF.md:31`) | no earlier decision says whether the automation switch gates broadcasts; nothing under `broadcast/` reads it | **Decided** ([D6](decisions.md)) | per D6 |
| X6 | N7 the release | the held DM goes at once (`BRIEF.md:42`) | inbox I-D3 / WC-11: "the conversation releases and the bot resumes" — no wait named | **Consistent**: resuming at once is what I-D3 says | fix |
| X7 | N9 the tag-count lag | counts current at once (`BRIEF.md:44`) | hardening D17 / D46 built the delta fold; no decision accepts a stale read | **Decided** ([D7](decisions.md)) | per D7 |
| X8 | N4 the public-reply skip reasons | keep `skipped` with the reason (`BRIEF.md:32`) | `AUTOMATION_PUBLIC_REPLY_SKIP_REASONS` = 4 values (`automation-run.constants.ts:190`) and its CHECK | **Widen** (schema): the 4-value list predates the plan and engage skips | migration in the comment-log row |
| X9 | N6 Meta shapes | fixtures of Meta's real answers (`BRIEF.md:34`) | the shapes rest on the code's own doc comments | **AMBER**: each shape is checked against Meta's docs at kickoff; one Meta does not document stays marked unverified | — |
| X10 | Flags other than T2 | a fix must not depend on a default-off flag (`BRIEF.md:89`) | hardening D9: the subsystems are an incompatible settings release with a rollback runbook | **Decided** ([D8](decisions.md)): 3 narrow fixes leave their flag; flag-off tests | per D8 |
