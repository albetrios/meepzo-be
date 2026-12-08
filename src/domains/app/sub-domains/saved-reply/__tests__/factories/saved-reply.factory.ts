import { eq } from 'drizzle-orm';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { saved_replies } from '@/domains/app/sub-domains/saved-reply/saved-reply.schema.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';

/** One `app.saved_replies` row as a test reads it back. */
export type SavedReplyFixtureRow = typeof saved_replies.$inferSelect;

/**
 * Inserts one saved reply for `organizationId` through the operator connection (RLS-bypassing),
 * any column overridden — for the route suites that need a reply already there.
 */
export async function insertSavedReply({
  organizationId,
  title = `Reply ${generatePublicId('savedReply').slice(4, 12)}`,
  text = 'Hi {first_name}! We ship in 2 days.',
  ...values
}: {
  organizationId: number;
  title?: string;
  text?: string;
} & Partial<typeof saved_replies.$inferInsert>): Promise<SavedReplyFixtureRow> {
  const [row] = await getOperatorDatabase()
    .insert(saved_replies)
    .values({
      public_id: generatePublicId('savedReply'),
      organization_id: organizationId,
      title,
      text,
      ...values,
    })
    .returning();
  if (row === undefined) throw new Error('saved reply fixture insert returned no row');
  return row;
}

/** The stored row of a saved reply by public id, or `undefined` once it is gone. */
export async function readSavedReplyRow(
  savedReplyPublicId: string,
): Promise<SavedReplyFixtureRow | undefined> {
  const rows = await getOperatorDatabase()
    .select()
    .from(saved_replies)
    .where(eq(saved_replies.public_id, savedReplyPublicId));
  return rows[0];
}
