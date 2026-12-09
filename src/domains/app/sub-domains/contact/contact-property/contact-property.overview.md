`src/domains/app/sub-domains/contact/contact-property/`

# Contact property

Parent: [Contact](../contact.overview.md)

## Purpose

The custom properties of one channel account's contacts and each contact's values of them (feat-audience
routes-final § 1.B, CP1–CP12, CPC1–CPC8, ROUTE row R7): `app.contact_properties` (the definition — a fixed `key`, a
`label`, a fixed `type` of `text` · `number` · `yes_no` · `date` · `one_of`, and a one-of property's options) and
`app.contact_property_values` (one typed value per contact and property). The team lists, adds, opens, changes and
deletes an account's properties (RC-1 … RC-5, `/api/v1/app/contact-properties`); a contact's values are set and
cleared by the contact `PATCH` (`properties`, CT16), shown on the contact list and detail (`properties`, CT15),
filtered by the `property` condition of the one condition language (field 21, BSC6) and deleted by her erase (CT12).

## Layout

- `contact-property.schema.ts` — both tables: the organization (`CASCADE`) and the channel account `(organization_id,
  channel_account_id)` (`CASCADE`); the value's contact `(organization_id, contact_id)` (`CASCADE`) and its
  type-pinning key `(organization_id, contact_property_id, property_type)` → the definition (`CASCADE`); the key,
  type, options and label checks; one value per row in the column its type names; the unique key and label (any
  case) per account; RLS on both
- `contact-property.constants.ts` — the five types, the key pattern (a lowercase letter, then up to 39 lowercase
  letters, digits or underscores), the label and option limits, the per-account cap (20), the value limits
  (`text` 1–500, `number` at most 4 decimals below 10^14), the 20 values one `PATCH` sets, and the reserved keys —
  the contacts export's fixed CSV headers (CP2); a key that reads as a secret is refused too
  (`errors:validation.contactPropertyKeySecret`, AU-D36) — an exact name the idempotency cache refuses
  (`download_url`, `upload_url`, `file_url`, `thumbnail_url`, `recovery_codes`, …) or one holding a secret
  fragment (`token`, `secret`, `api_key`, `session_id`, …): a key is a JSON key of the contact `PATCH` answer,
  and the idempotency cache will not keep an answer with a key that reads as a secret, so the dto refuses with
  the cache's own predicate (`isSecretResponseFieldName`)
- `contact-property.routes.ts` / `.controller.ts` — RC-1 … RC-5: `contact:read` lists and opens, `contact:update`
  adds (`X-Idempotency-Key`), changes (`expected_updated_at`) and deletes (`204`); plan-open as `CONTACT`
  (AU-A26); no audit entries
- `contact-property.service.ts` — the team check, the account read back (`404 channel_account_not_found`), the cap
  under the account's add lock (`409 resource_limit_reached`), the key and label checks (`409
  contact_property_key_taken` · `contact_property_label_taken`, a race mapped from the unique index), the change
  (relabel; options as the full new list — a removed option deletes its values in the same unit, CP9), the delete
  (values by `CASCADE`, CP8) — both `409 contact_property_in_use` while a saved segment or a live broadcast names
  the property or the option, read through the `usageReader` port; `listValuesForContacts` and
  `setContactValues` for the contact service (`ContactPropertyValuesPort`)
- `contact-property.repository.ts` — CRUD, the add lock, the share / update locks, the unique-violation mapping,
  `upsertValues`, `deleteValues`, `deleteValuesOfOptions`, `listValuesForContacts`
- `contact-property.dto.ts` / `.validator.ts` — the strict bodies, query and params; `readContactPropertyValue`
  (CP6), the one value check of the contact `PATCH` and the `property` condition
- `contact-property.serializer.ts` / `.types.ts` — the Contact property object and the ports
- `seed/` — bulk: a few properties of each seeded live account, each type once, and values on some contacts
- `__tests__/unit/` — the validator and the tables' database suite; `__tests__/integration/` — RC-1 … RC-5

## Key invariants

- **Per channel account, at most 20** (CP1), checked under the shared quota lock
  (`RESOURCE_QUOTA_LOCK_NAMESPACE.CONTACT_PROPERTY`, keyed per account), so two adds never both pass it; ordered
  by `created_at, id`, no paging (CP10).
- **`key` and `type` are fixed** (CP2, CP4) — the strict change body refuses both (`400`); a value row's type is
  pinned to its definition's by the composite foreign key, and its one value column to the type by
  `chk_contact_property_values_value_matches_type`.
- **Values are written only through `setContactValues`** (the contact `PATCH`, in its unit): the account's
  properties named are locked `FOR SHARE`; an unknown key → `422 contact_property_not_found`, a value its
  definition refuses → `422 contact_property_value_invalid` (each at `body.properties.<key>`); `null` deletes.
- **No property in use is removed** (CP8, CP9, AU-A16, AU-A17): the delete and an option removal lock the
  property `FOR UPDATE`, then read where it is named; a tree saved meanwhile took `FOR SHARE` on it through the
  condition service, so the two serialize and a saved segment or live broadcast never names a gone property or
  option.
- **The `property` condition** (feat-audience § 1.B.10) is built in the condition repository as a primary-key probe of
  the values; every negative includes contacts with no value.
- **Lifecycle** (CP12): erasing a contact deletes her values; deleting the channel account or the organization
  cascades both tables.
- **RLS:** the organization policy (`USING` + `WITH CHECK`) and the retention sweep arm in `USING`, on both tables.
