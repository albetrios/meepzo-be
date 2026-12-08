# Decisions — change-automation-lifecycle-2026-12-08-qvyl

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the user), `AMBER` (safe
default, still open), `SCOPE` (a scope decision during implementation).

Source of the work: plan v5, Developer A, § 5 (A1), carried into `intake-files/BRIEF.md`. The user answered every
opening question on 2026-12-08, before the iteration was opened.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| L-D1 | Iteration, mode, Baseline | this iteration · none other in `planning` | **`change-automation-lifecycle-2026-12-08-qvyl`**, MODE initial, Baseline `none` (brief from scratch; the current code is the reference) | 2026-12-08 | user | RED |
| L-D2 | Repositories | backend only · both (`--both`) | **backend only**; meepzo-fe builds against `plans/frontend-route-map.md` | 2026-12-08 | user | RED |
| L-D3 | Branch | `feat/instagram-automation` (plan) · `change/automation-lifecycle` · the session branch | **`change/automation-lifecycle`** from `main` `5a3cd47` (the plan's shared branch does not exist on the remote) | 2026-12-08 | user | RED |
| L-D4 | Push policy | push during the build · push once after the freeze | **push during the build, after each green ROUTE row** | 2026-12-08 | user | RED |
| L-D5 | Build mode | rows run on under `/goal` · stop after each row | **run on under `/goal`**; open points take the recommendation (logged AMBER); a scope change, a RED question or a conflict with `routes-final.md` still stops | 2026-12-08 | user | RED |
| L-D6 | Restored automation's state (v18 #13, D7) | draft stays draft, else paused · always paused · always draft | **draft stays `draft`; `live` or `paused` comes back `paused`**; never `live` — going live reruns every go-live check | 2026-12-08 | user | RED |
| L-D7 | How long restore works | until the purge (180 days) · 30 days · 7 days | **until the tombstone-retention purge, 180 days** (`AUTOMATION_TOMBSTONE_RETENTION_DAYS`); no new constant, worker unchanged | 2026-12-08 | user | RED |
| L-D8 | Delete reason and note (5b-K4) | keep optional · remove | **keep optional** (no breaking change); restore clears both | 2026-12-08 | user | RED |
| L-D9 | Duplicate with fresh reply lines (v18 #25) | optional `public_reply_texts` in the body · boolean flag clearing the lines · front-end PATCH | **optional `public_reply_texts` in the duplicate body**, validated like a save — one atomic call | 2026-12-08 | user | RED |
| L-D10 | How the 10-second lock is built (v18 #14) | Postgres timestamp under the row lock · Redis cooldown key | **a `state_changed_at` timestamp on the automation, checked under the existing `FOR UPDATE` with the database clock**; no Redis (`withRedisLock` is a mutex released after the action, not a cooldown) | 2026-12-08 | user | RED |
| L-D11 | When `published_at` is set (v18 #16, D6) | every go-live, resume too · first go-live only | **every go-live, resume included**; order newest first, then `id` newest first; existing `live` / `paused` rows backfilled from `created_at` | 2026-12-08 | user | RED |
| L-D12 | What `public_reply_hour_limit: 0` means (v18 #18) | no per-automation cap only · bypass the account gap too | **no per-automation cap only**; the account-wide 20 s gap and the slow-down at Meta's 80 % usage stay (Meta: 750 private replies per hour per account on posts and Reels) | 2026-12-08 | user | RED |
| L-D13 | How tags are cleaned on save (v18 #21) | trim + case-insensitive dedupe, keep first spelling · lowercase | **trim, collapse inner spaces, drop duplicates that differ only in case, keep the first spelling — no lowercasing**; contact tags are case-sensitive today (contact validator trims only) | 2026-12-08 | user | RED |
| L-D14 | The "≥ 3 reply lines" rule (v18 #19) | keep · drop | **keep** (decided in plan v5); document the 20 % random skip of reply-like-a-person | 2026-12-08 | plan v5 owner | RED |
| L-D15 | Restore's permission, audit, idempotency | — | **`automation:delete`** (the undo of a delete), team organizations only; audit entry `automation.restored`; `X-Idempotency-Key` required so a retried restore replays its 200 instead of answering 404 | 2026-12-08 | Claude (recommendation, inside the user's answers) | AMBER |
| L-D16 | Does restore start the 10-second lock | sets it · does not | **does not**: "undo, then go live" is never blocked; only real status changes by go-live and pause set and check it | 2026-12-08 | Claude (recommendation) | AMBER |
| L-D17 | A no-op repeat inside the 10 s | 409 · 200 unchanged | **200 unchanged** (go-live on `live`, the same pause again, `keep` → `cancel` on a paused one are not status changes) | 2026-12-08 | Claude (recommendation) | AMBER |
| L-D18 | `published_at` on the read model | expose · keep internal | **expose read-only `published_at`** on the Automation object, so the builder can say which automation wins a clash | 2026-12-08 | Claude (recommendation) | AMBER |
| L-D19 | `steps.tags.when` on rows saved before this iteration | backfill the JSON · default on read | **default on read**: a save writes `when: 'sent'` when the tag step is present; the serializer answers `sent` when absent; no JSON backfill | 2026-12-08 | Claude (recommendation) | AMBER |
| L-D20 | Tags already stored uncleaned | clean on next save · backfill | **clean on the next save**; go-live's 1–20 / ≤ 50 checks still apply; no data migration | 2026-12-08 | Claude (recommendation) | AMBER |
| L-D21 | The keyword test's match order | newest first · oldest first | **newest first**, the same order as the real matcher, so the test answers what a live event would do | 2026-12-08 | Claude (code fact) | AMBER |
| L-D22 | Route review, sub-domain 1 (Automations, rev 1) | confirm · change | **final (rev 1)** — and continue straight to the build under `/goal` (approval given with it) | 2026-12-08 | user | RED |
| L-D23 | Approve the plan | approve · send back | **approved** — given with the route review's OK (L-D22: "confirm, continue to build") | 2026-12-08 | user | RED |
| L-D24 | Branch after the push refusal (the pre-push policy has no `change/` type) | feat/ · refactor/ · claude/ | **`feat/automation-lifecycle`** (supersedes L-D3) | 2026-12-08 | user | RED |
| L-D25 | The 10-second lock and system status changes (AL4) | user actions only · every status change | **every status change stamps `state_changed_at`** (one write path); only the owner's go-live and pause are refused inside it; tests and the e2e helper move past it | 2026-12-08 | Claude (recommendation, under L-D26) | AMBER |
| L-D26 | Run the remaining rows R4–R10 and Close | ask per row · run to the end | **run to the end without asking — every further action approved** ("Continue till end all rows and don't ask me for the permission mark my this message as approved for all the further actions"); no PR, no merge to `main` | 2026-12-08 | user | RED |
