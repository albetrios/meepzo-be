`src/domains/app/sub-domains/health-problem/`

# Health problems

Parent: [App](../../app.overview.md)

## Purpose

One record per problem episode and each live automation's health (feat-automation-health routes-final § 2,
HP1–HP11): `app.health_problems` — an automation's failing or stopped delivery or its gone post (`post_unavailable`,
feat-instagram-collabs-and-media HL1), an Instagram account's broken
connection, refused insights, silent webhooks or conversations owned by another app (`conversation_routing`,
feat-never-silent RG4), a connection's ending or ended token or missing permission — opened,
refreshed and resolved by the health evaluation from what the checks already record; the automations' five health
fields; one alert per episode; routes 3 (the problem list) and 4 (one automation's status, funnel and open problems),
and the `health` of routes 5–6. ROUTE row R2 built it.

## Layout

- `health-problem.constants.ts` — subjects, kinds with their subject, the statuses and the deciding order, the
  thresholds (20 settled, 25 % failed, 24 h, 30 min grace), the 90-day keep of resolved episodes
- `health-problem.schema.ts` — the table; one open episode per subject and kind (`idx_health_problems_open_once`,
  NULLS NOT DISTINCT); the account, automation and connection keys CASCADE
- `health-problem.repository.ts` — the evaluation's fact reads, open / refresh / resolve, the alert stamp, the
  automation's health write (never `updated_at`), routes 3–4's reads, the sweep's organization list, the clean-up
- `health-problem-evaluation.util.ts` — the pure rules: the problems the facts show, the deciding status
- `health-problem.service.ts` — the evaluation, the alerts, routes 3–4
- `health-problem.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts` —
  routes 3–4
- `queues/health-evaluation.job.schema.ts`, `workers/health-evaluation.processor.ts` — the five-minute sweep on the
  intake queue and one task per organization on `instagram-database-tasks`
- `__tests__/unit/` — the rules and the evaluation's database suite; `__tests__/integration/` — routes 3–6

## Key invariants

- **One evaluation decides everything, from recorded facts (HP3):** the connections' status, token end and scopes,
  the accounts' status, own scopes and messages-webhook mark, the live automations' last 24 hours of messages and runs.
  Nothing here calls Meta; the checks are unchanged.
- **Thresholds (HP4):** ≥ 20 settled with ≥ 25 % failed → `delivery_failing`; runs started (older than 30 minutes)
  but nothing sent → `delivery_stopped`. Stopped by the first open stopping kind, degraded by a failing delivery,
  else healthy; draft and paused automations have no health.
- **Conversation routing (feat-never-silent RG4):** `conversation_routing` is open while the account's
  `routing_owned_elsewhere_at` (a 2534037 refusal or a hand-off notice) is within the kept send attempts (8 days) and
  either no attempt was `sent` after it or it is under 24 hours old (`HEALTH_CONVERSATION_ROUTING_HOLD_HOURS` — one
  chat owned elsewhere never flaps the account's problem); its notice is `instagram.conversation_routing`.
- **Gone post (feat-instagram-collabs-and-media HL1–HL4):** `post_unavailable` is open while a live automation's
  `specific` post or linked `next` post is stored with `app.instagram_media.unavailable_at` set (the missed-comment
  look got Meta's "does not exist", code 100 / subcode 33 — unverified until the owner's Meta test); detail
  `{ instagram_media_id, unavailable_since }`. It degrades, never stops (after `delivery_failing` in order); it
  resolves when a good read clears the time or the automation is paused, deleted or moved to another post. Not a
  delivery kind: Meta's outage neither hides nor keeps it. Its notice is `automation.post_unavailable`
  (`healthPostUnavailable`, `en` + `es`).
- **Meta's outage (§ 2.10):** while `sending_states.all_stop_reason = instagram_down`, no delivery problem opens or
  resolves.
- **One alert per episode (HP6):** the dedupe key `health_problem:<hlpr_…>`, then `notified_at`; a kind an existing
  notice covers (the reconnect notice, the messages-webhook-missing notice) records `notified_by_existing_notice` and
  sends none; a return is a new episode and alerts again; a failed notice is retried by the next run.
- **The automation's health never touches `updated_at` (HP5)**, and the state change empties it when it leaves live.
- **Retention (HP11):** resolved episodes go 90 days after `resolved_at` (the daily clean-up).
- **RLS:** the organization policy, plus the retention sweep arm in `USING` only.
