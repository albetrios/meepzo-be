import type { ContactTagListEntry } from './contact-tag.service.js';
import type {
  ContactTagChangeResult,
  ContactTagJobOutput,
  ContactTagRow,
  ContactTagUsage,
  ContactTagWarning,
} from './contact-tag.types.js';

/** The `contact_tag` object (§ 2.6): `tag` stays beside `name` for the list's older readers. */
export interface SerializedContactTag {
  id: string;
  name: string;
  tag: string;
  color: string;
  contact_count: number;
  updated_at: string;
}

/** A list entry (route 2): the tag plus `used_by` (§ 2.10, the delete dialog's warning). */
export interface SerializedContactTagListEntry extends SerializedContactTag {
  used_by: ContactTagUsage;
}

/** One tag as the API answers it (§ 2.6). */
export function serializeContactTag({
  row,
  count,
}: {
  row: ContactTagRow;
  count: number;
}): SerializedContactTag {
  return {
    id: row.public_id,
    name: row.name,
    tag: row.name,
    color: row.color,
    contact_count: count,
    updated_at: row.updated_at.toISOString(),
  };
}

/** One entry of the tag list (route 2): the tag with how many automations and segments name it. */
export function serializeContactTagListEntry(
  entry: ContactTagListEntry,
): SerializedContactTagListEntry {
  return {
    ...serializeContactTag({ row: entry.row, count: entry.contactCount }),
    used_by: entry.usage,
  };
}

/** A rename / recolour / merge answer (routes 3–4): the tag with its `job`, and the warnings. */
export function serializeContactTagChange(result: ContactTagChangeResult): {
  data: SerializedContactTag & { job: ContactTagJobOutput | null };
  warnings: ContactTagWarning[];
} {
  return {
    data: {
      ...serializeContactTag({ row: result.tag, count: result.contactCount }),
      job: result.job,
    },
    warnings: result.warnings,
  };
}
