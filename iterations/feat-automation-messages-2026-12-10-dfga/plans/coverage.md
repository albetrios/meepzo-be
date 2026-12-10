# Coverage — feat-automation-messages-2026-12-10-dfga

MODE initial · Intake mode brief · Intake hash `e9c2c7f87599` · 2026-12-10

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:11` | What changes 1 — message versions in automations | `operations.message-versions`, `data.message-versions`, `data.run-version-draw` | message-versions | A-1 | covered |
| `BRIEF.md:11` | What changes 1 — versions in broadcasts | `operations.broadcast-versions` | broadcast-versions | A-2 | covered |
| `BRIEF.md:18` | What changes 2 — `no_reply`, skip `replied` | `operations.no-reply-condition`, `background.replied-skip`, `data.replied-reason` | no-reply-condition | A-4 | covered |
| `BRIEF.md:21` | What changes 3 — `steps.hello.wait` | `operations.hello-wait`, `background.hello-wait-timing` | hello-wait | A-5 | covered |
| `BRIEF.md:23` | What changes 4 — card pictures | `integrations.card-picture-link`, `files.card-picture` | card-pictures | A-6 | covered |
| `BRIEF.md:24` | What changes 5 — Live scopes, drop after the Live, untested list | `operations.live-scopes`, `data.live-scopes`, `background.live-end-reuse`, `integrations.untested-lists` | live-scopes | A-7 | covered |
| `BRIEF.md:48` | Rule — versions pick (once, plan switch, text + picture from one version) | `background.version-draw-once`, `background.text-picture-row`, `quality.no-double-draw` | message-versions, text-pictures | A-1, A-9 | covered |
| `BRIEF.md:52` | Rule — versions content checks | `operations.go-live-checks`, `files.version-uploads` | message-versions | A-3 | covered |
| `BRIEF.md:56` | Rule — versions results (pick only) | `data.run-version-draw` | message-versions | A-1 | covered |
| `BRIEF.md:57` | Rule — versions on a live edit | `data.message-versions` | message-versions | A-1 | covered |
| `BRIEF.md:59` | Rule — no reply | `background.replied-skip` | no-reply-condition | A-4 | covered |
| `BRIEF.md:63` | Rule — hello wait values | `background.hello-wait-timing` | hello-wait | A-5 | covered |
| `BRIEF.md:65` | Rule — card pictures (link; 1 h → 15 min by M-D22) | `integrations.card-picture-link`, `integrations.untested-lists` | card-pictures | A-6 | covered |
| `BRIEF.md:68` | Rule — Live after-Live rule | `integrations.live-private-reply-rule` | live-scopes | A-7 | covered |
| `BRIEF.md:71` | Rule — `next_live` lock | `operations.live-scopes` | live-scopes | A-7 | covered |
| `BRIEF.md:73` | Rule — Live end check (reuse, M-D17) | `background.live-end-reuse` | live-scopes | A-7 | covered |
| `BRIEF.md:76` | Rule — existing Live automations → `any_live` | `data.live-scopes` | live-scopes | A-7 | covered |
| `BRIEF.md:77` | Rule — backward compatibility | `quality.backward-compatibility` | message-versions | A-8 | covered |
| `BRIEF.md:81`–`:94` | Acceptance criteria (8) | — | — | A-1 … A-10 | covered |
| finding F2 | a text's picture never sent | `background.text-picture-row` | text-pictures | A-9 | covered ([M-D20](decisions.md)) |
| `BRIEF.md:98` | Out of scope — `new_follower` | `integrations.no-follow-event` | — | — | out-of-scope ([M-D5](decisions.md)) |
| `BRIEF.md:98` | Out of scope — split path, per-version counters, A4 items | `quality.scale` | — | — | out-of-scope ([M-D15](decisions.md)) |

## Reconciliation

Brief mode: there is no `PRD.md` / `schema-routes.md`; the brief is reconciled against the plan (v5 § 7) and the
current code on `feat/automation-triggers`.

| # | Item | Brief / plan says | Code today says | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| R1 | Live end | plan § 7 job 6: "the sender drops queued Live replies when the Live ends"; M-D14 "check `live_media` at send" | already built: the sending watch's Live check reads `GET /{id}/live_media`, ends waiting Live replies `expired` · `live_ended`, saves the media's `live_ended_at`; the fast lane also ends a Live private reply older than the max age (`instagram-sending-watch.service.ts` `checkLiveReplies`; `instagram-fast-lane.service.ts:136`) | **finding F1** — reuse, don't rebuild | settled by [M-D17](decisions.md): reuse |
| R2 | Live webhook | plan: "Subscribe the separate `live_comments` webhook field" | already subscribed (`meta-graph.client.ts:50` `INSTAGRAM_WEBHOOK_SUBSCRIBED_FIELDS`); `live_comment` trigger, matcher case and intake exist | nothing to build | covered by existing code |
| R3 | Skip reason `live_ended` | brief: new skip reason | already in the outgoing message reasons | reuse | none |
| R4 | No-reply signal | brief: DM or tap after the previous message | `contact_activity.last_direct_message_received_at` = "her newest DM, story reply or tap"; the nudge already cancels `answered` with it (`instagram-fast-lane.service.ts:144`) | matches M-D9 (a story reply counts — it is a DM) | reuse the read |
| R5 | Version column on the sent row | brief: sent row keeps `version_number` | `version_number` exists, `BETWEEN 1 AND 3` | nothing to add | none |
| R6 | Card image link | brief: presigned link | no `attachment_id` for generic template elements (Meta doc); upload domain issues presigned GETs (15 min default) | 1 h link needs a per-call expiry | route review |
| R7 | `target_scope` width | `any_live` (8), `next_live` (9) | `varchar(10)` | fits | none |
| R8 | `next_live` lock | lock to the first Live after go-live | `next` scope already locks a post via `next_post_status` waiting → linked | reuse the same lock fields | route review |

## Delta

n/a — initial (Baseline `none`).
