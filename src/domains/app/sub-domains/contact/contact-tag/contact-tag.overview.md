`src/domains/app/sub-domains/contact/contact-tag/`

# Contact tag

Parent: [Contact](../contact.overview.md)

## Purpose

The tag screen (feat-notifications-links-tags-and-inbox routes-final § 2, CG1–CG10): one row per account and tag name,
`app.contact_tags`, with its colour and public id, so a tag can be renamed, recoloured, merged and deleted. Contacts
still hold names (`app.contacts.tags`); a rename, merge or delete changes them through the contact sub-domain's bulk
job. ROUTE row R4 built the table and its backfill; R5 built routes 3–5 and the list's new fields.

## Layout

- `contact-tag.schema.ts` — the table: the organization (`CASCADE`), the account (composite key, `CASCADE`); one row
  per account and name; the public-id, name (trimmed, no comma, 1–50, case kept — L-D42) and colour checks; RLS
- `contact-tag.constants.ts` — the ten colours (CG9), the default `gray`, the running-job window (10 minutes, L-D41),
  the merge cap (20), the audit resource
- `contact-tag.routes.ts` / `.controller.ts` — routes 3–5 (`/api/v1/app/contact-tags`): `PATCH /{contact_tag_id}`,
  `POST /merge` (`X-Idempotency-Key`), `DELETE /{contact_tag_id}` (`204`), all `contact:update`; the audit entries
  (`app.contact_tag.*`, public ids only — never a name)
- `contact-tag.service.ts` — the list's on-demand rows (`describeTagCounts`), rename / recolour, merge, delete; the
  job port `ContactTagJobPort` the contact service implements
- `contact-tag.repository.ts` — the rows, locks, the running-job check, the counts and the in-use reads over
  automations and segments
- `contact-tag.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts` — the bodies and the `contact_tag` object
- `__tests__/unit/` — the validator; `__tests__/integration/` — routes 2–5 with their jobs run

## Key invariants

- **A row per name, case kept** (L-D42): "VIP" and "vip" are two tags; a merge joins them.
- **No `tag_added` from a rename or merge** (CG1): the `rename_tag` piece writes no tag events; a delete's `remove_tag`
  writes `removed` events as the bulk remove does.
- **One change per tag at a time** (CG7): a `running` job row on the name whose last piece is under 10 minutes old
  answers `409 contact_tag_change_running`. Tag jobs always write their row (L-D41).
- **A merge source's row** goes in the commit of its job's last piece; until then it lists with its falling count.
- **RLS:** the organization policy only.
