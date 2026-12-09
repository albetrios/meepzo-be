import { eq, gt, isNotNull, not, type SQL, sql } from 'drizzle-orm';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import type {
  ContactInboxAssignee,
  ContactInboxConditionPort,
} from '@/domains/app/sub-domains/contact/contact.types.js';
import { instagram_conversations } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.schema.js';

// The app-level inbox reader (feat-audience routes-final § 1.A, AU-A9): join-only reads of the
// conversation tables, correlated to the outer `app.contacts` row, for the condition language and
// the contact list — `has_unread` / `is_unread` and `assignee` today; `messages_sent` (R6) joins
// this file. `contact/` and `broadcast/` stay channel-neutral: they reach these reads only through
// the ports the app container wires (`ContactInboxConditionPort` into the condition service), so
// neither imports an `instagram-*` folder. Read only.

/**
 * Whether she has a conversation (that also passes `extra`), in SQL: `EXISTS` over
 * `app.instagram_conversations` on its unique `(organization_id, contact_id)` index — one
 * conversation per contact — correlated to the outer contact row. Never `NULL`, so `NOT` reads as
 * "none, or no conversation" (feat-audience CT9).
 */
function contactConversationExistsSql(extra?: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM ${instagram_conversations}
    WHERE ${instagram_conversations.organization_id} = ${contacts.organization_id}
      AND ${instagram_conversations.contact_id} = ${contacts.id}
      ${extra === undefined ? sql`` : sql`AND ${extra}`}
  )`;
}

/**
 * Her conversation has unread messages (`true`) or not (`false` — none unread, or no conversation)
 * in SQL — the `has_unread` condition and the list's `is_unread` (feat-audience CT4, CT9).
 */
export function contactHasUnreadSql(value: boolean): SQL {
  const hasUnread = contactConversationExistsSql(gt(instagram_conversations.unread_count, 0));
  return value ? hasUnread : not(hasUnread);
}

/**
 * Who took her conversation, in SQL — the list's `assignee` (feat-audience CT4, CT9): a membership
 * (`me`, resolved to the caller's active membership) — `taken_by_membership_id` is it; `none` —
 * nobody took it (`taken_by` empty), or she has no conversation. The conversation list reads the
 * two the same way.
 */
export function contactAssigneeSql(assignee: ContactInboxAssignee): SQL {
  if (assignee === 'none') {
    return not(contactConversationExistsSql(isNotNull(instagram_conversations.taken_by)));
  }
  return contactConversationExistsSql(
    eq(instagram_conversations.taken_by_membership_id, assignee.membershipId),
  );
}

/**
 * The inbox's condition fragments as the condition service's `inbox` port (feat-audience AU-A9,
 * BSC6) — wired by the app container.
 */
export const appContactInboxConditions: ContactInboxConditionPort = {
  hasUnreadSql: contactHasUnreadSql,
  assigneeSql: contactAssigneeSql,
};
