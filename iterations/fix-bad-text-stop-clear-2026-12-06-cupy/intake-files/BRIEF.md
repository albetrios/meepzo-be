# Brief — The bad_text stop clears only when an edit really changes the steps (B-05)

## What changes

Saving an automation (route 30, `PATCH` the automation) clears its automatic `bad_text` stop only
when the saved `steps` differ **by content** from the stored ones. Today the check compares
`JSON.stringify(stored.steps)` with `JSON.stringify(merged.steps)`
(`src/domains/app/sub-domains/automation/automation.service.ts:527-529`). `jsonb` stores object keys
in its own order while the parsed body keeps the client's order, so the same steps re-sent with a
rename read as "changed" and the stop is lifted with the refused text unchanged. The compare becomes
`isDeepStrictEqual` (Node `node:util`), which ignores key order.

## Why

The front end re-sends the unchanged steps on any save (for example a rename). The stop is lifted,
Instagram refuses the same text 5 more times, and the automation stops again. The stop notice uses a
fixed dedupe key (`automation-stopped:<id>:bad_text`, `automation.service.ts:1196`), so the owner may
not be told the second time.

## Affected screens, entities and routes

- Screens: none (backend only; the automation editor keeps sending the same body)
- Entities: automation (`app.automations.stopped_reason`, `stopped_at`)
- Routes: route 30 — the automation update

## Rules

- The stop clears when the steps change by content: a text, a value, a part added or removed, or
  the order of an array (messages, versions, buttons).
- Key order alone is not a change.
- Both sides are plain JSON (the `jsonb` read and the parsed body, which never holds `undefined`),
  so a strict deep compare matches what Postgres stores.
- Every other part of the save is unchanged (reply box reset, waiting-message skips, uploads).

## Acceptance criteria

- [ ] The same steps with their keys in another order count as unchanged — the stop stays.
- [ ] A changed text, value, array order or part counts as changed — the stop clears.
- [ ] A unit regression test proves both, and shows the old `JSON.stringify` strings differ for
      the unchanged case.
- [ ] Lint and typecheck pass; the tests the user picks pass (Test selection rule).

## Out of scope

- The fixed dedupe key of the stop notice (`:1196`) — unchanged; with the false clears gone the
  automation no longer re-stops on an unchanged save.
- The frontend (no change needed).
- A re-test on the real Instagram account (process v4: the automated re-test closes the bug).
