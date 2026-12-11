# Lane C notes — R10 only (Developer B tie-ins)

Worktree `/home/user/meepzo-be-lane-c`, branch `feat/a4-lane-notify` (base `714e30f`), uncommitted. Lane A merges
these rows into `AS-BUILT.md` and `plans/decisions.md`. Built from routes-final § 5 (5.1–5.12, 5.A, 5.B) as
written; the open details are the AMBER rows below.

## Draft AS-BUILT row

| # | Planned | Actually built | Difference | Why | Decision |
| --- | --- | --- | --- | --- | --- |
| R10 | Developer B tie-ins — `clicked_link` condition (+ broadcast ids), `counts.link_clicks` batched — BTC1–BTC3 | **BTC1** `broadcast-segment/`: `clicked_link` in `SEGMENT_CONDITION_FIELDS` (nine fields) + `SEGMENT_CLICKED_LINK_STATES` (`clicked` · `not_clicked`); DTO `clickedLinkConditionSchema` (`state`, optional `automation_id` `aut_…`, optional `broadcast_id` `brc_…`, optional `within_days` 1–90 reusing `SEGMENT_AUTOMATION_RUN_LOOKBACK_DAYS`; both ids → 400 `segmentClickedLinkOneSource`); SQL builder `clickedLinkCondition` (`EXISTS` over `app.tracked_links` keyed by the contact, `first_clicked_at` in the window; `not_clicked` = a link made in the window and none opened in it), `broadcastIdOf`; `segmentAutomationPublicIds` also names a `clicked_link` automation; new `segmentClickedLinkPublicIds`; repository `findAccountBroadcastIds` (deleted included). Service: `findConditionIds` resolves automations and broadcasts into one map; `automation` / `came_in` id → 400 (unchanged), `clicked_link` automation → 404 `automation_not_found`, broadcast → 404 `broadcast_not_found` (the exported builders of `automation.service.ts` / `broadcast.service.ts`); the background count skips a tree that no longer resolves. Broadcast send path: `resolveBroadcastAutomationsOrCancel` resolves the `clicked_link` broadcasts too (purged → the existing cancel); `broadcast.service` draft check refuses a foreign `clicked_link` broadcast (400 `segmentConditionsForeignBroadcastId`). **BTC2** `contact/`: `ContactOutput.counts: { link_clicks }` (`ContactCountsOutput`), serializer `link_clicks` parameter, `ContactServicePorts.linkClickCounter` (`ContactLinkClickCounter`) read once per page in `listContacts` and once in `readDetail` (route 19, and route 20's answer); `TrackedLinkService.countContactLinkClicks` → `TrackedLinkRepository.countClickedLinksByContact` (one `GROUP BY contact_id` over `first_clicked_at IS NOT NULL`, `idx_tracked_links_contact_clicked`); container wires it (`createAppContainer` → `createAutomationServices` → `createContactServices`). **BTC3** i18n `en` + `es` (`segmentClickedLinkOneSource`, `segmentConditionsForeignBroadcastId`); route descriptions (segments' `CONDITIONS_DESCRIPTION`, contacts list + detail); OpenAPI response map (`contactProperties.counts`, example). No migration (the § 1.A.3 indexes exist since R1) | The broadcast ids ride in the existing automation id map; ids resolve against the account (not only the organization); `within_days` default applied in SQL; the broadcast draft / send paths handle `clicked_link` (the DTO is shared); `counts` also on route 20 | L-D80–L-D88 (AMBER); § 5.9 wording vs BC12's account rule; L-D21 additive | L-D80–L-D88 |

## Decisions (open points)

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| L-D80 | How `broadcast_id` (BT2) reaches the SQL builder — routes-final says "the same resolution" as automations | a second map threaded through every caller · the one id map | **The one id map** (`SegmentAutomationIds`, doc widened): `brc_…` and `aut_…` never collide, so the five callers that pass the map through (recipient repository / service, waiting count) stay untouched (L-D21 additive); `broadcastIdOf` throws on a miss like `automationIdOf` (B-08) | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D81 | Whose automation / broadcast a `clicked_link` may name — § 5.9 says "this organization's" | the organization's · the account's | **The account's** (deleted ones included, purged ones absent), as the `automation` condition (BC12) — a segment is one account's and its contacts only hold that account's links; another account's id answers the same 404 | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D82 | What `not_clicked` means (BT1: "sent a link, didn't click") | NOT clicked · sent in the window and none opened | **One of the in-scope links was made for her within the window and none was first opened within it** — a contact who got no link never matches. "Sent" is the link row's `created_at` (made just before the Meta call; a send that then failed still counts) | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D83 | Where `within_days`' default 90 lands | DTO default · SQL | **SQL** (`?? SEGMENT_AUTOMATION_RUN_LOOKBACK_DAYS`): the saved condition stays as sent, so the count cache's hash and the segment read are unchanged | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D84 | Error order and field when a tree has several problems | — | An `automation` / `came_in` id not the account's → **400 on `conditions`** first (unchanged); then `clicked_link` automation → **404 `automation_not_found`**; then broadcast → **404 `broadcast_not_found`**. Both ids → 400, field `conditions` (the validator groups by top-level field; the route schema names `body.conditions…`) | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D85 | Broadcast drafts' one-off conditions share the DTO, so they accept `clicked_link` (not in § 5.7) | leave unchecked · check | **Checked in the broadcast routes' own family**: a foreign `clicked_link` broadcast → 400 `segmentConditionsForeignBroadcastId`, a foreign automation → the existing 400; Send's live check covers a `clicked_link` automation (`automation_deleted`); a deleted broadcast is allowed (no new problem reason) | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D86 | A named broadcast purged between Send and the audience build | match as id 0 · cancel | **Cancel through the existing B-08 path** (`cancelled` · `automation_gone`, one `broadcast.stopped` notice; log adds `missingBroadcastPublicIds`). A dedicated cancel reason would need a CHECK change (a migration) § 5 does not call for | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D87 | Which responses carry `counts` | list + detail · every Contact answer | **List (18), detail (19) and route 20's answer** (it returns the detail); `link_clicks` = links with a first counted click, one per sent button (L-D10) | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D88 | How contacts reach the tracked-link count ("through the tracked-link service") | import the service · a port | **A port** `ContactServicePorts.linkClickCounter`, wired in the container to `TrackedLinkService.countContactLinkClicks` (the CTC12 reader pattern — contacts never import the tracked-link folder); unwired (unit tests) → every contact reads 0 | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |

## Routes changed (as built)

| RC | Method | Path | Change |
| --- | --- | --- | --- |
| RC-8 | POST | `/api/v1/app/segments` | accepts `clicked_link`; 400 both ids / `within_days` outside 1–90; 404 `automation_not_found` · `broadcast_not_found` |
| RC-9 | PATCH | `/api/v1/app/segments/{segment_id}` | as RC-8 (checked only when `conditions` changed, as today) |
| RC-10 | POST | `/api/v1/app/segments/audience-count` | counts `clicked_link` (inline, background and the 60 s copy alike); same 400 / 404 |
| RC-11 | GET | `/api/v1/app/contacts`, `/api/v1/app/contacts/{contact_id}` | + `counts: { link_clicks }` (also on `PATCH /contacts/{contact_id}`'s answer) |

Unchanged but affected: the broadcast routes' one-off conditions accept `clicked_link` (L-D85); the broadcast audience
build and waiting count read it through the same SQL (L-D86). `docs/routes.txt` is unchanged (no path, method or
flag moved).

## Tests written or changed (not run here — lane A runs them)

- `src/domains/app/sub-domains/broadcast/broadcast-segment/__tests__/unit/broadcast-segment-clicked-link.validator.unit.test.ts` (new) — DTO accepts / refuses (both ids with the key's copy, `within_days` 0 / 91 / 1.5, unknown state, malformed or wrong-prefix `broadcast_id`, unknown key); `segmentAutomationPublicIds` / `segmentClickedLinkPublicIds`.
- `…/broadcast-segment/__tests__/unit/broadcast-segment-clicked-link.service.unit.test.ts` (new) — 404 `automation_not_found` / `broadcast_not_found`, the `automation` field's 400 first, no broadcast read when none named, the merged id map handed to the count.
- `…/broadcast-segment/__tests__/unit/broadcast-segment-clicked-link.repository.db.unit.test.ts` (new, db) — clicked / not_clicked × any / automation / broadcast × windows; crawler and repeat clicks never a click (A-3); unresolved broadcast throws; `findAccountBroadcastIds` (deleted in, other account out).
- `…/broadcast-segment/__tests__/integration/broadcast-segment-clicked-link.integration.test.ts` (new) — routes 78 / 80 / 82 over HTTP: saves and changes, 400s, 404s, the audience count (A-3).
- `src/domains/app/sub-domains/broadcast/__tests__/unit/broadcast-clicked-link-check.db.unit.test.ts` (new, db) — `resolveBroadcastAutomationsOrCancel` merges the ids; a purged named broadcast cancels (`automation_gone`, one notice).
- `src/domains/app/sub-domains/tracked-link/__tests__/unit/tracked-link.repository.db.unit.test.ts` (new, db) — `countClickedLinksByContact`: one per sent button, repeat / crawler / unopened not counted, other organization and unnamed contacts out, empty input.
- `src/domains/app/sub-domains/contact/__tests__/integration/contact-link-clicks.integration.test.ts` (new) — list and detail `counts.link_clicks` (2 / 0 / 0), one batched call per page (spy), another organization's links never counted.
- `src/domains/app/sub-domains/contact/__tests__/unit/contact.serializer.unit.test.ts` (changed) — `link_clicks` parameter and `counts` in the expected objects.
- `src/domains/app/sub-domains/tracked-link/__tests__/factories/tracked-link.factory.ts` (changed, additive) — `insertTrackedLink` takes `source` (automation or broadcast), `firstClickedAt`, `createdAt`, an optional code; new `insertTrackedLinkClick`.

## For Developer B (close notes, BT4)

- **Condition** (segments and broadcasts' one-off conditions):
  `{ "field": "clicked_link", "state": "clicked" | "not_clicked", "automation_id"?: "aut_…", "broadcast_id"?: "brc_…", "within_days"?: 1–90 }`
  — at most one id (none = any of our links); `within_days` absent = 90. `clicked` = she first opened one of those
  links within the window; `not_clicked` = one was made for her within the window and she opened none (a contact
  who got no link never matches). Repeat taps and link-preview crawlers never count (L-D10). Errors: 400 for both
  ids or a bad window; 404 `automation_not_found` / `broadcast_not_found` when the id is not the account's.
- **Contact**: `counts: { link_clicks: number }` on the list, the detail and the PATCH answer — the number of our
  tracked links she opened, one per sent button; 0 when none.
- **At the final merge with B3** (`main` has 21 condition fields and `counts: { messages_sent, comments,
  automations_triggered }`): keep B3's code; add `clicked_link` to its fields list, its discriminated union, its SQL
  switch (`clickedLinkCondition`), its id resolution (`segmentClickedLinkPublicIds`, `findAccountBroadcastIds`,
  the one map) and `resolveBroadcastAutomationsOrCancel`; add `link_clicks` beside B3's counts, still read through
  the `linkClickCounter` port (one batched read per page — not a subquery in B3's list SQL).

## For lane A (outside this lane's scope)

- Run the tests above plus the touched neighbours: `broadcast/**`, `contact/**`, `tracked-link/**`,
  `src/tests/global` (locale parity, object params, layer boundary, serializer leak, OpenAPI completeness),
  `src/tests/unit/api` (snake-case body keys).
- R11: regenerate OpenAPI (`pnpm docs:all`, `en` + `es` — `docs:check` cannot run here without env), and update the
  overviews `broadcast-segment.overview.md`, `contact.overview.md`, `tracked-link.overview.md` (the new condition,
  `counts`, `countContactLinkClicks`), seeds if a demo segment should show `clicked_link`, and the close notes.
- Merge the R10 row and L-D80–L-D88 into `AS-BUILT.md` / `plans/decisions.md`; set R10 done in `KICKOFF.md`;
  acceptance A-3 evidence = the db unit and integration suites above.
- Biome reports one warning (exit 0): `createAppContainer` 102 lines (> 100). It was already 101 at `714e30f`; this
  lane added the one `linkClickCounter` line.

## Report

Built R10 as routes-final § 5 says: the `clicked_link` condition (DTO, fields, SQL builder, broadcast id
resolution with § 5.9's 404s) on routes 78 / 80 / 82 and the broadcast send path, and `counts.link_clicks` on
the contact list and detail from one batched tracked-link read per page. i18n `en` + `es`, route descriptions,
OpenAPI response map. No migration. Checks passed: `pnpm format`, `pnpm typecheck`, `pnpm lint` (one warning
that was already there), `pnpm tsdoc:check` (0/0), `pnpm validate:domain`, `pnpm validate:route-schema-docs`,
`pnpm routes:catalog:check`, `pnpm validate:test-naming`, `pnpm docs:lint`. Not run: Vitest, `pnpm docs:check`
(both need env). No conflict with routes-final; the open points are AMBER L-D80–L-D88 (chiefly: ids resolve
against the account, not only the organization — L-D81; `not_clicked` semantics — L-D82; a purged named broadcast
cancels as `automation_gone` — L-D86).
