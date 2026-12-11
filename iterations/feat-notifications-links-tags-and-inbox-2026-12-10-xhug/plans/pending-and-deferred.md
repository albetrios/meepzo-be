# Pending and deferred — feat-notifications-links-tags-and-inbox-2026-12-10-xhug

Written before the freeze (be-kickoff-iteration › Parallel lanes rule 14): what this iteration leaves for
later, what the owner still decides, what a deploy needs, and the work in the sibling repository.

## Deferred work

- None of the KICKOFF rows is deferred.
- Follow-up, not A4 scope: `createAppContainer` (`src/domains/app/app.container.ts`) is past Biome's
  100-line function limit (warning, 102 lines) after the A4 wiring — split its sub-domain wiring in a
  later change.
- Test harness: two whole-set Vitest runs during R7/R8 hung with no failing test (killed by the
  timeout); the same files pass when run in groups. Worth a look before the next large iteration.
- Pre-merge follow-ups (minor / nit, reported only — [pre-merge-review.md](pre-merge-review.md)):
  PM-1 composite key from `tracked_link_clicks` to `tracked_links`; PM-2 trim / no-comma check on
  `chk_contact_bulk_actions_target_tag`; PM-3 `updated_at` on `tracked_links`; PM-4 measure, then
  maybe drop `idx_tracked_links_contact_clicked`; PM-5 drop the unused retention arm from the two link
  tables' `USING`; PM-8 a replay test for a retry that ends `no_answer`; PM-10 a test for the `contact_tag_in_use` warning on rename / merge.

## Open owner questions

- Merge into `main`: waits for the owner's explicit approval (no pull request — rules 12 and 13 of the iteration brief).

## Before the merge into main

- `origin/main` now holds five features that landed after A4 started (`372d7b3` remove FlowDM limits, `edea70c` sign-in, `aadf147` audience — contact properties, exports, segments, `ce15bd0` billing and team, `357ead0` dependency updates), through this branch's base `feat/automation-messages`. Merging `origin/feat/automation-messages` (same tree as `origin/main`) into this branch conflicts in 48 files (39 under `src/domains`). Resolve them, rerun the tests they reach, then `pnpm iteration:status <iteration> frozen` in the last commit before the merge. The owner chose to push this branch first and merge later (2026-12-11).

## Deploy steps

| Step | Why | Row |
| --- | --- | --- |
| Set `LINK_REDIRECT_BASE_URL` on each hosted environment (the public base the `/l/<code>` links use) | unset, owner links go out unchanged (A-1) | R1–R3 |
| Run the migrations (`node dist/src/scripts/ops/db-prepare.js`, as every deploy) — `app.tracked_links`, the monthly `app.tracked_link_clicks`, `app.contact_tags` with its backfill, the inbox message columns | new tables and columns | R1, R4, R6 |
| Nothing to switch for the notification change: the nine kinds go email only at deploy; existing in-app rows stay readable | R9 | R9 |

## Sibling repository (meepzo-fe)

| Change | Backend contract | Row |
| --- | --- | --- |
| Tag screen: rename, recolour, merge, delete; show `warnings` and 409 `contact_tag_change_running` / `contact_tag_changed` | `PATCH` / `DELETE /contact-tags/:contact_tag_id`, `POST /contact-tags/merge`, the list's `id`, `name`, `color`, `used_by` | R5 |
| Notification settings: only email for the nine kinds; read `is_offered`; a not-offered channel answers 422 `notification_channel_not_offered` | `GET` / `PUT /users/me/notification-preferences` | R9 |
| Inbox: render `sent_content` and the typed `tap`; the team-reply retry | R7, R8 routes | R7, R8 |
| Segments and contacts: the `clicked_link` condition, `counts.link_clicks` | R10 | R10 |

## Developer B

- The close notes: [developer-b-close-notes.md](developer-b-close-notes.md) (R11).

- `rename_tag` is a new contact bulk action (beside `remove_tag`); rename and merge record no tag events.
- `clicked_link` (segment condition) and `counts.link_clicks` (contacts) — final shapes in AS-BUILT R10.
- The preferences refusal `notification_channel_not_offered` and the `is_offered` flag.

## Housekeeping after the merge (owner's OK)

- The two lane worktrees `/home/user/meepzo-be-lane-b` and `/home/user/meepzo-be-lane-c` and their branches
  `feat/a4-lane-inbox`, `feat/a4-lane-notify` (local only, never pushed).
- `/home/user/_to_delete/lane-c-r9-leftovers/` — the lane C copies of R9 files already committed in `57bf5d5`.
