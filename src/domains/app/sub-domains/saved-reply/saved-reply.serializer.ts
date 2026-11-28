import type { SavedReplyOutput } from './saved-reply.types.js';

/** The columns the Saved reply object reads. */
export interface SavedReplySerializableRow {
  public_id: string;
  title: string;
  text: string;
  use_count: number;
  last_used_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/**
 * The Saved reply object (routes-final § 3.6): public id only — never the internal ids or who wrote
 * it.
 */
export function serializeSavedReply(row: SavedReplySerializableRow): SavedReplyOutput {
  return {
    id: row.public_id,
    title: row.title,
    text: row.text,
    use_count: row.use_count,
    last_used_at: row.last_used_at?.toISOString() ?? null,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}
