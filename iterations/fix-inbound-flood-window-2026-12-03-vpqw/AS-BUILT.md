# fix-inbound-flood-window-2026-12-03-vpqw — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-03 — the user's overnight brief gave every approval in advance
([P-D2](plans/decisions.md), [P-D6](plans/decisions.md)) · built in the detached worktree `meepzo-be-wt-reconnect`
on `32ccc28d`, on top of the staged (uncommitted) fix-private-reply-person-gap change

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first: 26 of her DMs, flag off and flag on (one instant); the repository's id bound | `instagram-webhook-intake.processor.db.unit.test.ts` › "her first 20 message events of a minute are never flood (fix-inbound-flood-window, TS-35)": "flag off (the local default): 26 DMs saved one after another — 1–20 processed, 21–26 flood" (saved 50 ms apart, `env.SCALED_SWEEPS_ENABLED` set off for the case) and "flag on: 26 DMs of one delivery saved in the same instant …" (one `created_at`); helpers `storeBurst`, `expectFirstTwentyTaken` (up to 5 intake jobs, then every event's status). `instagram-webhook-event.repository.db.unit.test.ts`: the count up to the first saved event's id is 1 | none | — | P-D1 | the iteration's one commit | Claude (overnight go) |
| R2 | The flood read always ends at the event; `upToEventId` on the count; TSDoc; FLOWS | `processInstagramWebhookIntakeJob`'s read (`instagram-webhook-intake.processor.ts:572-583`): `before: created_at + 1 ms` and `upToEventId: event.id`, no flag. `InstagramWebhookEventRepository.countContactMessageEventsSince` and the service's: `upToEventId` (inclusive `id <=`), TSDoc. `src/FLOWS.md` › the intake sequence's flood line | none — no migration, no index (the flood index still narrows by account, person, time) | — | P-D1 | the iteration's one commit | Claude (overnight go) |
| R3 | Acceptance and close | `plans/acceptance.md` filled; the gates below; `plans/test-report.md` and its log row; Status `done`, then `frozen` | the full Close (`pnpm ci:local --selected`, `pnpm sonar:scan`, `/be-pre-merge-review`) not run — the brief's gate list | P-D6 | P-D6 | the iteration's one commit | — |

## Verification

All runs in the worktree's own test lane (`pnpm test:lane`: its own test databases and Redis database 1 — never the
live `meepzo` / `meepzo_ti` databases).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — the two new cases on the old code (before R2) | `vitest run --project unit-db instagram-webhook-intake.processor.db.unit.test.ts -t "fix-inbound-flood-window"` | **red as expected, 2 failed**: both — events 1–20 `skipped` · `flood` where `processed` expected |
| 2 | The new cases and AC-16.17 with the fix | same file, `-t "fix-inbound-flood-window\|AC-16.17"` | **3 / 3 passed** |
| 3 | Nearby unit: every instagram-webhook unit file (the intake processor's unit and database files, the event repository, hygiene with WH1, the classifier, the reclaim) | `vitest run --project unit-db --project unit src/domains/app/sub-domains/instagram-webhook` | **30 files, 468 passed, 2 skipped** (skips already in the suite) |
| 4 | Nearby integration: instagram-webhook | `vitest run --project integration src/domains/app/sub-domains/instagram-webhook` | **3 files, 83 / 83 passed** |
| 5 | Static | `pnpm lint`, `pnpm typecheck` | clean |

## Standing deviations

None. Built behaviour touched: fix-dm-engine-hardening WH1 — the flood window's end, behind `SCALED_SWEEPS_ENABLED`
until now, is always on and also bounded by the event's id (P-D1).

## Revisions to upcoming rows

None.

## Summary

The intake's flood count now always stops at the event being judged — saved no later than its millisecond and with an
id no greater — with `SCALED_SWEEPS_ENABLED` on or off. Her first 20 message events of a minute are taken in however far
intake lags behind the receiver, also when one delivery saves them in one instant; the 21st and later are `flood`.
