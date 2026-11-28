`src/domains/app/sub-domains/saved-reply/`

# Saved reply

Parent: [App](../../app.overview.md)

## Purpose

The organization's reusable reply texts (feat-instagram-inbox routes-final § 3, SR1–SR6), shared across channels
(I-D2): `app.saved_replies`. The reply box inserts one, and a send that names one counts its use. ROUTE row R5 built
the table; R10 built routes 170–174 and route 165's `saved_reply_id`.

## Layout

- `saved-reply.schema.ts` — the table: the organization (`CASCADE`) and the creating / updating users (`SET NULL`);
  one title per organization in any case; the most-used list; the title, text-bytes and use-count checks; RLS
- `saved-reply.constants.ts` — the title (100 characters) and text (1,000 bytes) caps, the per-organization cap
  (500), the list's sorts, the audit resource, the add lock's namespace
- `saved-reply.routes.ts` / `.controller.ts` — routes 170–174 (`/api/v1/app/saved-replies`): `contact:read` lists and
  opens, `contact:update` adds (`X-Idempotency-Key`), changes (`expected_updated_at`) and deletes (`204`); the writes'
  audit entries (`app.saved_reply.*`, public ids and field names only)
- `saved-reply.service.ts` — the team check, the title in any case (`409 saved_reply_title_taken`), the cap under the
  organization's add lock (`409 resource_limit_reached`), the hard delete; `savedReplyNotFoundError` for route 165
- `saved-reply.repository.ts` — the list (title or use count, keyset), one, add, change, delete, the add lock and the
  use count route 165 raises in its commit
- `saved-reply-placeholder.util.ts` — fills `{first_name}` and `{username}` through the composer's `{name}` filler
  (SR6)
- `saved-reply.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts` — the bodies, query and the Saved reply object
- `__tests__/unit/` — the table's database suite, the validator, serializer, service and placeholder suites;
  `__tests__/integration/` — routes 170–174 and route 165 with a saved reply

## Key invariants

- **Title unique in any case** within the organization (SR3); **hard delete** (SR5) — nothing points at one.
- **Text in bytes** (1–1,000): Meta's limit is in bytes, so a reply that fits is never cut at send.
- **The cap** (500) is checked under a transaction advisory lock per organization, so two adds never both pass it.
- **A use** (route 165 with `saved_reply_id`) raises `use_count` and sets `last_used_at` in the reply's commit; it
  leaves `updated_at` alone. A sent message keeps the text it sent — changing or deleting the reply never changes it.
- **RLS:** the organization policy only.
