`src/domains/app/sub-domains/instagram-account/instagram-insight/instagram-story-insight/`

# Instagram story insight

Parent: [Instagram insight](../instagram-insight.overview.md)

## Purpose

An ended story's final Meta numbers (feat-instagram-insights routes-final § 2.B, IN4): `app.instagram_story_insights`,
one row per story, from Meta's `story_insights` webhook — kept 13 months after the story is gone. ROUTE row R3 built
the table; R5 route 188; R9 the `story_insights` subscription and the webhook processing that stores it.

## Layout

- `instagram-story-insight.schema.ts` — the table, split by month of `received_at` (primary key `(id, received_at)`):
  the account key, Meta's story id, the stored story's link, type and time when we kept it, the webhook's `metrics`,
  once per story, route 188's keyset index, RLS with the retention arm
- `instagram-story-insight.constants.ts` — the webhook's metric names (⚠️ owner test NO1), the keep time
- `instagram-story-insight.repository.ts` — route 188's keyset page and the store (a repeat refreshes the numbers)
- `instagram-story-insight.service.ts` — route 188 and the webhook's one write
- `instagram-story-insight.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts`
  — route 188
- `__tests__/unit/` — the table's database suite, the validator, the serializer and the service
- `__tests__/integration/` — route 188 over HTTP

## Key invariants

- **Webhook only** (N-D7): no Meta read — a story's link, type and time come from the stored story when we have it.
- **Once per story:** a repeat delivery refreshes its numbers (a look-up by account and story, whatever the time).
- **The split key is the event's time**, never the story's own.
- **Without `instagram_manage_insights`** route 188 answers an empty page with `meta.insights_status:
  permission_not_granted`.
- **Retention:** monthly parts dropped by the shared partition upkeep after 13 months (K3).
- **RLS:** the organization policy, plus the retention sweep arm in `USING` only.
