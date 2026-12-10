import type { ContactPropertyType } from './contact-property.constants.js';
import type { ContactPropertyOption, ContactPropertyOutput } from './contact-property.types.js';

/** The columns the Contact property object reads, with its account's public id. */
export interface ContactPropertySerializableRow {
  public_id: string;
  /** `cha_…` of the property's account. */
  channel_account_public_id: string;
  property_key: string;
  label: string;
  property_type: ContactPropertyType;
  options: readonly ContactPropertyOption[] | null;
  created_at: Date;
  updated_at: Date;
}

/**
 * The Contact property object (routes-final § 1.B.6): `id`, `channel_account_id`, `key` (the
 * stored `property_key`), `label`, `type` (the stored `property_type`), `options` (`null` unless
 * `one_of`) and the two times — never the internal ids or who wrote it.
 *
 * @remarks
 * Failure modes: none — a pure mapping. Side effects: none. Notes: each option is copied to
 * `{ value, label }`, so a stored extra key never leaves.
 */
export function serializeContactProperty(
  row: ContactPropertySerializableRow,
): ContactPropertyOutput {
  return {
    id: row.public_id,
    channel_account_id: row.channel_account_public_id,
    key: row.property_key,
    label: row.label,
    type: row.property_type,
    options:
      row.options === null
        ? null
        : row.options.map((option) => ({ value: option.value, label: option.label })),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}
