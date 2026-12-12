import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { validatePublicIdParam } from '@/shared/utils/identity/public-id-param.util.js';
import { mergeContactTagsBodyDto, updateContactTagBodyDto } from './contact-tag.dto.js';
import type { ContactTagColor } from './contact-tag.constants.js';

/** Route 3's parsed body: the new name (A1's rule applied), colour and stale-check instant. */
export interface ContactTagChangeInput {
  name: string | undefined;
  color: ContactTagColor | undefined;
  expectedUpdatedAt: Date | undefined;
}

/** Route 4's parsed body: the source tags' and the target tag's public ids. */
export interface ContactTagMergeInput {
  sourcePublicIds: string[];
  targetPublicId: string;
}

/**
 * Parses route 3's body with the strict {@link updateContactTagBodyDto} (§ 2.8).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a name blank or over 50 characters after A1's rule
 * (L-D42), a colour outside the ten, neither field sent, a malformed `expected_updated_at`, or an
 * unknown field.
 */
export function validateUpdateContactTagBody(data: unknown): ContactTagChangeInput {
  const parsed = parseWithSchema({ schema: updateContactTagBodyDto, data });
  return {
    name: parsed.name,
    color: parsed.color,
    expectedUpdatedAt:
      parsed.expected_updated_at === undefined ? undefined : new Date(parsed.expected_updated_at),
  };
}

/**
 * Parses route 4's body with the strict {@link mergeContactTagsBodyDto} (§ 2.8), then checks each
 * id's public-id shape.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on 0 or more than 20 sources, a repeated source, the
 * target among the sources, a malformed id (`source_tag_ids` / `target_tag_id`), or an unknown
 * field.
 */
export function validateMergeContactTagsBody(data: unknown): ContactTagMergeInput {
  const parsed = parseWithSchema({ schema: mergeContactTagsBodyDto, data });
  return {
    sourcePublicIds: parsed.source_tag_ids.map((value) =>
      validatePublicIdParam({ value, fieldName: 'source_tag_ids' }),
    ),
    targetPublicId: validatePublicIdParam({
      value: parsed.target_tag_id,
      fieldName: 'target_tag_id',
    }),
  };
}
