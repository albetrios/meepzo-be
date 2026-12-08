# Brief — An automation's tag step locks the contact before reading its tags (B-03)

## What changes

The automation run's tag step (`addContactTags`, called from `completeRun`) takes the contact row
`FOR NO KEY UPDATE` and only then reads the tags it merges into. An owner change (routes 20 and 21)
or a bulk tag piece made at the same moment is never overwritten. No screen changes.

## Why

Today the tag step reads the tags with no lock, merges them in memory and writes the whole array
back. The run holds only `FOR KEY SHARE`, which does not conflict with the `FOR NO KEY UPDATE` of
route 20 and the bulk pieces. Reproduced on Postgres 17.10 on 2026-12-06 (07:07 UTC): the run read
`{A}`, route 20 committed `{A,B}`, then the run's waiting `UPDATE` wrote `{A,C}`, so `B` was lost.
`B`'s `+1` tag count and its `added` event had already committed, so `contact_tag_counts` drifts and
a `tag_added` automation may start for a tag the contact no longer has.

## Affected screens, entities and routes

- Screens: none
- Entities: Contact (`tags`), contact tag counts, contact tag events
- Routes: none changed (routes 20 and 21 and the bulk job are the concurrent writers, unchanged)

## Rules

- The tag step reads the tags only from the row it has locked `FOR NO KEY UPDATE`, the same lock
  routes 20 and 21 and the bulk pieces take.
- An erased contact still returns `null` and nothing is written (route 23's `FOR UPDATE` wins).
- The merge rule (`mergeContactTags`: order kept, cap 50, dropped tags logged) is unchanged.
- Counts and `added` events are computed from the tags held after the lock.

## Acceptance criteria

- [ ] A db test with two real connections: another unit holds the contact `FOR NO KEY UPDATE` and adds
  `B`, while the tag step adds `C`. The contact ends with `A`, `B` and `C`, and the step records
  `added` for `C` only. It fails on today's code and passes with the fix.
- [ ] The tag step on an erased contact returns `null` and writes nothing. The existing 50-cap, order
  and counts tests still pass.
- [ ] A webhook replay through the running stack (API and worker): an event that completes a run with
  a tag step, while a concurrent unit adds a tag to the same contact. Both tags are kept in the
  database.
- [ ] The TSDoc no longer claims that "no other write races this one". lint, typecheck and
  `tsdoc:check` are green.

## Out of scope

The atomic SQL merge and compare-and-set designs, migrations, route behaviour, the frontend, and the
possible pre-existing deadlock between route 20's pause steps and a run unit holding its runs
`FOR UPDATE` (unchanged by this fix).
