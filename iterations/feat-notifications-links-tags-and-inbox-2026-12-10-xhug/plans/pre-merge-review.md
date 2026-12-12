# Pre-merge review — A4 (R12 Close)

`/be-pre-merge-review` over `git diff origin/feat/automation-messages...HEAD` (this branch builds on
that unmerged branch). Reviewers run two at a time (the owner's cap); the verifier runs after the
Close test gate so it never shares the test databases with it. Every finding uses `REVIEW.md` ›
Findings format. **Blocking rule:** a critical or major finding is fixed or accepted by the owner
before `done`; minor and nit findings are reported only.

## Reviewers

| Reviewer | Result | Critical / major | Minor / nit |
| --- | --- | --- | --- |
| be-sql-design-reviewer | done | 0 / 0 | 3 / 1 |
| be-rls-reviewer | done — "tenant isolation holds" | 0 / 0 | 0 / 1 |
| be-idempotency-reviewer | done | 0 / 1 (fixed) | 1 / 0 |
| be-production-hardening-reviewer | done | 0 / 1 (fixed) | 0 / 1 (fixed) |
| be-verifier | done — no critical or major; A-1–A-3, A-5–A-8 confirmed | 0 / 0 | 3 / 2 (2 fixed) |

## Findings

| # | Severity | Where | Check | What | Disposition |
| --- | --- | --- | --- | --- | --- |
| PM-6 | **major — fixed** | `instagram-conversation-message.service.ts` (retry) | resend safety | a team reply left `sending` and settled `worker_lost` may have reached Meta, yet the retry re-sent it without asking — a possible double send | `RETRY_CONFIRM_REASONS` = the maybe-delivered groups + `worker_lost`: the retry answers 409 `instagram_message_maybe_delivered` unless `confirm_resend: true`; route text updated; integration test now runs for `no_answer` and `worker_lost` |
| PM-7 | **major — fixed** | `instagram-outgoing-message-compose.util.ts` (`listTrackableInstagramLinks`) | redirect safety | a button URL with non-ASCII characters or CR/LF was stored as typed; the redirect's `Location` header then throws `ERR_INVALID_CHAR` (500) on every tap (confirmed in node) | `trackableTargetUrl`: parse with `URL`, keep http(s) only, store `href` (percent-encoded, CR/LF stripped), skip what does not parse; unit case added |
| PM-8 | minor | `instagram-conversation-message.integration.test.ts` | test coverage | no replay test for a retry that ends `no_answer` with the same key | Follow-up — the send path's replay is covered by the route 165 `no_answer` test; the retry shares the idempotency middleware |
| PM-9 | nit — fixed | `method-status-policy.middleware.ts:31` | doc accuracy | TSDoc said "one exception"; the tracked-link 302 is the second | Fixed — TSDoc names both |
| PM-10 | minor | `contact-tag.integration.test.ts:244,270` | test coverage | no test makes a tag that is in use, so the `contact_tag_in_use` warning (`contact-tag.service.ts:430-441`) never runs in a test (A-4) | Follow-up |
| PM-11 | minor — fixed | `contact-tag.integration.test.ts` (merge) | test coverage | the merge test did not check that no tag events are written (CG1) | Fixed — asserts `tagEventsOf(...) === []` for both contacts |
| PM-12 | minor — recorded | route 5 (DELETE, 204) | contract vs plan | L-D13 / RC-5 say delete warns when in use; a 204 has no body | Recorded — L-D91, a Standing deviation |
| PM-13 | nit — fixed | `plans/acceptance.md` A-2; `instagram-conversation-message.types.ts:35`, `.dto.ts:91` | accuracy | A-2 cited the integration test for fail-open (it is the service unit test); two comments named only `no_answer` | Fixed |
| PM-1 | minor | `migrations/20261210171041_app_tracked_links.sql:105-116` | FK strategy | `tracked_link_clicks.tracked_link_id` has no composite key to `tracked_links (organization_id, id)`; the database would accept a click on a missing or foreign link (the only writer, `recordClick`, reads the link in the same organization first) | Follow-up — a key on the partitioned clicks table also locks `tracked_links` when the upkeep moves DEFAULT rows; decide with the next tracked-link change |
| PM-2 | minor | `migrations/20261210175925_app_contact_tags.sql:116` | constraint parity | `chk_contact_bulk_actions_target_tag` checks length only, not trimmed / no comma like `chk_contact_tags_name` | Follow-up — verified the only writer passes `normalizeContactTag` (DTO `contact-tag.dto.ts:21`: commas removed, trimmed), so the gap is defence in depth |
| PM-3 | minor | `migrations/20261210171041_app_tracked_links.sql:22-49` | audit columns (B.6) | `tracked_links` has no `updated_at`; its one in-place write is the first counted click (`first_clicked_at`) | Follow-up — the row is write-once apart from that click, which `first_clicked_at` records |
| PM-4 | nit | `migrations/20261210171041_app_tracked_links.sql:58` | index hygiene | partial `idx_tracked_links_contact_clicked` repeats the key of `idx_tracked_links_contact` | Follow-up — measure before dropping |
| PM-5 | nit | `migrations/20261210171041_app_tracked_links.sql:92`, `:142` | RLS least privilege | the `app.global_retention_cleanup` arm in `USING` on the two link tables is unused (links kept, clicks dropped by month part) | Follow-up — harmless today (bound to `meepzo_be_maintenance`, no `WITH CHECK` bypass) |

PM-6, PM-7, PM-9, PM-11 and PM-13 were fixed in R12, PM-12 recorded as L-D91; PM-1..PM-5, PM-8 and PM-10 are recorded in [pending-and-deferred.md](pending-and-deferred.md) › Deferred work.
