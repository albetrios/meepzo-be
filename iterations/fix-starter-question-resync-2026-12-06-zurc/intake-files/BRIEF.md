# Brief — re-sync Instagram's starter questions when a live automation moves to or from `starter_question`

## What changes

No screen changes, no route change, no schema change. When a **live** automation is saved (route 30,
`PATCH`) and either its stored or its new way to start is `starter_question`, the account's
starter-question sync (WC-31) is queued after commit whenever the way to start **or** the questions
changed. Instagram's ice-breakers then always match the account's live starter-question automations.

## Why

### Problem (bug fix process step 1) — B-04

- The user does: PATCHes a live `starter_question` automation to `ref_link` (or any other `message`-group
  way to start — the group check allows it).
- Should happen: Instagram's ice-breakers drop that automation's questions.
- Happens: no sync is queued. Instagram keeps the old ice-breakers; tapping one matches no automation
  (the matcher reads only live `starter_question` rows). The stale questions stay until an unrelated
  starter-question change queues a sync.
- Proof (read at `6959628b`, branch `feat/instagram-automation`):
  - `automation.service.ts:554-562` queues the sync only when `isStarterQuestionChange` is true.
  - `automation.service.ts:1541-1552` `isStarterQuestionChange` returns
    `merged.trigger_type === 'starter_question' && questions differ` — the stored type is never read.
  - `automation.repository.ts:652-671` `listLiveStarterQuestionAutomations` (what the sync writes) reads
    only `trigger_type = 'starter_question'` live rows, so a sync after the move would drop the
    questions; none runs.

### Second failing case found while reading (same cause)

`mergeAutomationForUpdate` (`automation.validator.ts:246-254`) is `{ ...stored, ...changes }`: a row
moved away from `starter_question` keeps its `starter_questions`. Moving it **back** to
`starter_question` without sending `starter_questions` merges equal questions → `isStarterQuestionChange`
is false → no sync → Instagram does not show the questions again.

### Every way-to-start change a live save allows (group `message`, `automation.constants.ts:18-37`)

| stored → new | today | after the fix |
| --- | --- | --- |
| `starter_question` → `dm_keyword` / `first_message` / `shared_post` / `ref_link` / `default_reply` | no sync (**bug**) | sync — questions leave Instagram |
| any of those 5 → `starter_question`, new questions sent | sync | sync |
| any of those 5 → `starter_question`, no questions sent (stale ones reused) | no sync (**bug**) | sync — questions shown again |
| `starter_question` → `starter_question`, questions changed | sync | sync |
| `starter_question` → `starter_question`, questions unchanged (name, steps…) | no sync | no sync |
| non-`starter_question` → non-`starter_question` (questions edited or not) | no sync | no sync (they are not on Instagram) |
| other groups (`comment`, `story`, `ad`, `tag`) | 400 `trigger_type` — unreachable | unchanged |
| a `draft` or `paused` row, any change | no sync (not on Instagram) | unchanged |

### Solution options (step 2)

- **A — widen `isStarterQuestionChange`** (the user's proposal): sync when the stored **or** new way to
  start is `starter_question` and the way to start **or** the questions changed. One predicate, every
  row of the table above. Small; touches no write path.
- **B — always sync on any live save of a `message`-group automation**: simplest predicate, but queues a
  Meta call on every edit of every DM automation (needless Graph traffic, rate limit).
- **C — clear `starter_questions` when moving away from `starter_question`**: fixes the "back" case by
  forcing the owner to re-enter questions, but loses their questions (worse UX), changes the merge
  contract, and still needs A for the "away" case.

### Pick (step 3)

**A** — it covers every case in the table, keeps the owner's questions, and adds no Graph traffic.
The predicate moves to `automation.validator.ts` as an exported pure function
(`isStarterQuestionSyncNeeded`) so every trigger pair can be unit-tested without the save's
transaction mocks.

### Before / after (step 4)

```text
Before:  PATCH live SQ → ref_link ──► isStarterQuestionChange(new type = SQ?) = false ──► no sync
                                                                     Instagram keeps stale ice-breakers
After:   PATCH live SQ → ref_link ──► stored or new is SQ, type changed = true ──► sync after commit
                                     └► worker lists live SQ rows (this one gone) ──► Instagram updated
Back:    PATCH live ref_link → SQ (no questions) ──► type changed = true ──► sync ──► questions shown
```

## Affected screens, entities and routes

- Screens: none · Entities: none (rows only, no migration) · Routes: route 30 behaviour only (no
  contract change).

## Rules

- Only a `live` stored row queues the sync (a `draft` or `paused` one is not on Instagram) — unchanged.
- The sync is queued after commit through the existing `enqueueStarterQuestionSync` port — no new queue,
  job or worker.
- A save that leaves both types non-`starter_question` never queues it, even if the stored questions
  change (they are not on Instagram).
- The owner's stored questions are kept when the way to start moves away (the merge is unchanged).

## Acceptance criteria

- [ ] AC-1 — `isStarterQuestionSyncNeeded` is true for `starter_question` → each of the 5 other
      `message` types, and each of the 5 → `starter_question` (questions changed or not); red on the
      old predicate for the "away" and "back with the same questions" cases.
- [ ] AC-2 — true for `starter_question` → `starter_question` with changed questions; false with the
      same questions; false for every non-`starter_question` → non-`starter_question` pair, questions
      changed or not.
- [ ] AC-3 — the service queues the sync after commit for a live row moved `starter_question` →
      `ref_link`, and for `ref_link` → `starter_question` reusing the stored questions; none for a
      `draft`.
- [ ] AC-4 — automated re-test (bug fix process step 8): on the running stack, a live
      `starter_question` automation PATCHed to `ref_link` queues the sync job (Redis) and the account's
      live starter-question list no longer holds it (database); PATCHed back, it does again.
- [ ] AC-5 — `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check` and the tests the user picks pass.

## Out of scope

- The account-wide 4-question and no-repeat checks on a live save (they run only at go-live today) —
  a separate gap, decision P-D4 in `plans/decisions.md`.
- Pause, resume, delete and duplicate — they already queue the sync for a live starter-question row.
- The frontend; any route, schema or migration change.
