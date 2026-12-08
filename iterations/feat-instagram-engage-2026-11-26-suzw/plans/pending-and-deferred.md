# Pending and deferred — feat-instagram-engage-2026-11-26-suzw

Written at Close, 2026-11-29 (IST). This lists everything the iteration leaves open: the owner test only the owner
can run (Meta), review findings reported but not fixed, trade-offs built on purpose, deploy steps, and the sibling
work in meepzo-fe. The rows and their decisions are in [`../AS-BUILT.md`](../AS-BUILT.md) and
[`decisions.md`](decisions.md).

Gates on the closing tree's code (see AS-BUILT › Close): `pnpm ci:local`, `pnpm test:rls-role` and `pnpm sonar:scan`.

## 1. Open owner test (Meta developer app)

| # | Test | Until it passes |
| --- | --- | --- |
| EO1 | Meta's `mentions` webhook payload under Instagram Login (Unified Login); the `mentioned_media` / `mentioned_comment` reads of the text; the private reply to a comment mention; the 2,200-character limit | the `mention` trigger stays in `APP_UNTESTED_META_TRIGGER_TYPES` — a mention automation saves as a draft but cannot go live ([E-D11](decisions.md)); mentions are still stored and listed (route 180); a failed or refused read stores the row with no text (`is_text_read: false`) |

## 2. Review findings reported, not fixed (minor — no stop for done)

| Finding | Where | Why left |
| --- | --- | --- |
| The rate-limit coverage gate's header regex does not match a call with a type argument (`zodApplication.get<{ Params: … }>(`): about 45 routes across the app, billing, notify and tenancy are never scanned (the comment, conversation, note and saved-reply routes among them) | `src/tests/global/route-rate-limit-coverage.global.test.ts` | predates this iteration; fixing the regex turns ~45 existing routes red at once — a change of its own (each route: a preset or a reviewed allowlist entry). The comment writes' preset is now named `COMMENT_WRITE_RATE_LIMIT_CONFIG`, so the marker sees it once the regex is fixed |
| `chk_automations_mention_sources` accepts a repeated source (`{caption,caption}`) | `migrations/20261128110000_app_instagram_mentions.sql` | a CHECK cannot hold a subquery (`DISTINCT unnest`); the DTO refuses repeats on every write (`automationMentionSourcesRepeated`) |
| Route 181's tagged-media read records no Meta usage and checks no pace | `instagram-media.service.ts` `readLivePage` | as the post and story pickers, whose live reads share `readLivePage` and record none either — one change for all three |
| Route 180's run look-up was judged by the index shape, not an `EXPLAIN` | `instagram-mention.repository.ts` `MENTION_RUN` | bounded by her contact and `started_at` (`idx_automation_runs_contact`); confirm with `EXPLAIN` on production-sized data |

## 3. Trade-offs to know (built on purpose)

- **Comments and mentions arrive with the automation switch off** (Close, the verifier — IC1, IM1, as the team
  inbox's I-D22): both are stored for the team's lists; no automation runs (the event is saved `skipped`
  `automation_disabled` after the write). The **missed-comment look stays automation-only** — it spends Meta reads
  to recover comments for a run, so with the switch off a comment Meta never delivered is not recovered.
- **A mention starts a run only for an existing contact**, matched by username ([E-D12](decisions.md)); a caption
  mention without her open 24-hour window starts nothing ([E-D11](decisions.md)).
- **A revoked account's comments and mentions are kept**, hidden behind the revoked account, until the
  organization's purge or the 90-day part drop ([E-D15](decisions.md)) — the inbox, by contrast, erases private
  messages at revoke.
- **A reply Meta may have taken** (route 176, no answer) answers `200` with the comment unchanged and is never sent
  again by the same key; once Meta took a reply the answer is always `200`, a failed save logged (ids only).
- **The mention text is read once**, at intake; Meta down or busy retries while the event has tries left, then
  stores the mention without text. Only Meta's 190 breaks the account; a permission refusal stores no text.
- **`mentioned_at` is the webhook event's time**, not Meta's post time (an old post's caption mention would
  otherwise land in the never-dropped DEFAULT part).

## 4. Deploy steps

- Migrations `20261128100000`–`20261128110300` (the comments table, the `instagram-comment:manage` permission and
  its grants, the mentions table with `mention_sources` and the upkeep function, the runs' trigger-type and the
  webhook events' kind CHECKs in files of their own, the contacts' `came_in_via` CHECK) — run by the deploy's one
  `prepareDatabase`. `20261128110100` and `20261128110200` replace a CHECK on a partitioned hot table (an ACCESS
  EXCLUSIVE lock for that table's scan, bounded by the runner's `lock_timeout`): deploy at a quiet hour.
- `20261128100000` and `20261128110000` were edited in place before release (the pre-merge review): any local
  database that ran this branch's migrations before `426a73a` needs `pnpm db:migrate --reset`. A hosted database
  never ran them.
- `mentions` is subscribed by each account's next set-up run — the subscription check's repair adds it to accounts
  already stamped; an unstamped account is set up again once.

## 5. Sibling work (meepzo-fe)

The comment inbox (list, filters, reply, hide, unhide, delete), the mention list and tagged posts, the `mention`
trigger in the automation editor (its sources, the go-live refusal until EO1), and the new permission in the role
screens, on routes 175–181 and the changes to routes 27–30: [`frontend-route-map.md`](frontend-route-map.md).
