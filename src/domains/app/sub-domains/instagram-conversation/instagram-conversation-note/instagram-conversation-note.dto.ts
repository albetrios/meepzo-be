import { z } from 'zod';
import { cursorPaginationSchema } from '@/shared/utils/http/pagination.util.js';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';

/** Path of the routes on one note (169). */
export const instagramConversationNoteParamsDto = z
  .object({
    instagram_conversation_id: trimmedStringMinMax({ min: 1, max: 28 }),
    instagram_conversation_note_id: trimmedStringMinMax({ min: 1, max: 28 }),
  })
  .strict();

/**
 * Query of `GET …/conversations/{instagram_conversation_id}/notes` (route 167, 2.C.8): cursor paging
 * (`limit` 1–100, `after`). Strict.
 */
export const listInstagramConversationNotesQueryDto = cursorPaginationSchema.strict();

/**
 * Body of `POST …/conversations/{instagram_conversation_id}/notes` (route 168, 2.C.8): `text`
 * (1–2,000 characters once trimmed — checked in the validator). Needs `X-Idempotency-Key`. Strict.
 */
export const addInstagramConversationNoteBodyDto = z.object({ text: z.string() }).strict();
