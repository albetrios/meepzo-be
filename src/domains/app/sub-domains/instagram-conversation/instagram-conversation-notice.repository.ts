import {
  contactChatWindowClosingSql,
  contactChatWindowEndsAtSql,
} from '@/domains/app/sub-domains/contact/contact-chat-window.repository.js';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { memberships } from '@/domains/tenancy/sub-domains/membership/membership.schema.js';
import { MEMBERSHIP_STATUS } from '@/domains/tenancy/sub-domains/membership/membership.constants.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { contact_activities } from '@/domains/app/sub-domains/contact/contact-activity.schema.js';
import { instagram_conversations } from './instagram-conversation.schema.js';
import { INSTAGRAM_CONVERSATION_WINDOW_CLOSING_LEAD_MILLISECONDS } from './instagram-conversation-notice.constants.js';

/**
 * Who a conversation notice is about (feat-instagram-inbox CV10): the conversation's public id, its
 * holder's user while she is an active member, and the contact's username — never message text.
 */
export interface InstagramConversationNoticeSubject {
  public_id: string;
  /** The holder's `auth.users.id` while her membership is active, else `null`. */
  holder_user_id: number | null;
  contact_username: string | null;
}

/**
 * One conversation whose window is closing (CV10, fix-automation-leftovers L-D5), with her two window
 * times — the 24-hour window's start and the ad window's start.
 */
export interface InstagramConversationClosingWindowRow extends InstagramConversationNoticeSubject {
  /** Her last DM, story reply or tap — the 24-hour window's start (I-D12). */
  last_direct_message_received_at: Date | null;
  /** Her ad-started first message — the 7-day window's start (feat-automation-health AW3). */
  ad_conversation_started_at: Date | null;
}

/** The conversation's live contact. */
const CONTACT_JOIN = and(
  eq(contacts.organization_id, instagram_conversations.organization_id),
  eq(contacts.id, instagram_conversations.contact_id),
  isNull(contacts.deleted_at),
);

/** Her activity row (1:1) — the window's start. */
const CONTACT_ACTIVITY_JOIN = and(
  eq(contact_activities.organization_id, instagram_conversations.organization_id),
  eq(contact_activities.contact_id, instagram_conversations.contact_id),
);

/** The holder's membership while it is active (a member who left is told nothing). */
const ACTIVE_HOLDER_JOIN = and(
  eq(memberships.organization_id, instagram_conversations.organization_id),
  eq(memberships.id, instagram_conversations.taken_by_membership_id),
  eq(memberships.status, MEMBERSHIP_STATUS.ACTIVE),
  isNull(memberships.deleted_at),
);

/** The subject columns every notice read selects. */
const SUBJECT_COLUMNS = {
  public_id: instagram_conversations.public_id,
  holder_user_id: memberships.user_id,
  contact_username: contacts.username,
};

/** Her two window times as the closing condition reads them. */
const WINDOW_TIMES = {
  lastDirectMessageReceivedAt: sql`${contact_activities.last_direct_message_received_at}`,
  adConversationStartedAt: sql`${contact_activities.ad_conversation_started_at}`,
};

/**
 * A conversation the window-closing notice is for (CV10, AC-5.2): waiting on the team, held by a
 * member, her window — the 24-hour or the ad one, whichever ends later — ends within the lead after
 * `at` and has not ended (fix-automation-leftovers L-D5).
 */
function closingWindowCondition(at: Date) {
  return and(
    eq(instagram_conversations.state, 'waiting_on_us'),
    eq(instagram_conversations.taken_by, 'team_member'),
    contactChatWindowClosingSql({
      ...WINDOW_TIMES,
      at: sql`${at.toISOString()}::timestamptz`,
      leadMilliseconds: INSTAGRAM_CONVERSATION_WINDOW_CLOSING_LEAD_MILLISECONDS,
    }),
  );
}

/**
 * The team inbox's notice reads (feat-instagram-inbox CV10, ROUTE row R12): who a new-message notice
 * is about, and the conversations whose window is closing.
 *
 * @remarks
 * - **Algorithm:** reads only — the conversation with its live contact, her activity row (the
 *   window) and the holder's active membership. {@link InstagramConversationNoticeRepository.listOrganizationsWithClosingWindows}
 *   reads across organizations and needs the retention sweep context
 *   ({@link createRetentionInstagramConversationNoticeRepository}); the rest run in an organization's
 *   unit of work.
 * - **Failure modes:** database errors propagate.
 * - **Side effects:** none.
 * - **Notes:** no message text is read (K2).
 */
export class InstagramConversationNoticeRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** The new-message notice's subject, or `null` when the conversation or her contact is gone. */
  async findSubject({
    organizationId,
    conversationId,
  }: {
    organizationId: number;
    conversationId: number;
  }): Promise<InstagramConversationNoticeSubject | null> {
    const rows = await this.db()
      .select(SUBJECT_COLUMNS)
      .from(instagram_conversations)
      .innerJoin(contacts, CONTACT_JOIN)
      .leftJoin(memberships, ACTIVE_HOLDER_JOIN)
      .where(
        and(
          eq(instagram_conversations.organization_id, organizationId),
          eq(instagram_conversations.id, conversationId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * The live organizations that may hold a conversation whose window is closing — across
   * organizations, under the retention sweep arm (the window-closing check's first read).
   *
   * @remarks
   * A superset: `app.contact_activities` (the window's start) has no retention arm, so this read
   * keeps to the conversation — waiting on the team, held by a member, its newest message after
   * `startedAfter` (neither window's start — her last DM, her ad-started message — is newer than the
   * conversation's newest message). The
   * organization's own read ({@link InstagramConversationNoticeRepository.listClosingWindows}) applies the exact window.
   */
  async listOrganizationsWithClosingWindows({
    startedAfter,
  }: {
    startedAfter: Date;
  }): Promise<string[]> {
    const rows = await this.db()
      .selectDistinct({ public_id: organizations.public_id })
      .from(instagram_conversations)
      .innerJoin(organizations, eq(organizations.id, instagram_conversations.organization_id))
      .where(
        and(
          eq(instagram_conversations.state, 'waiting_on_us'),
          eq(instagram_conversations.taken_by, 'team_member'),
          gt(instagram_conversations.last_message_at, startedAfter),
          isNull(organizations.deleted_at),
        ),
      );
    return rows.map((row) => row.public_id);
  }

  /** One organization's conversations whose window is closing at `at`, soonest end first, at most `limit`. */
  async listClosingWindows({
    organizationPublicId,
    at,
    limit,
  }: {
    /** `org_…` of the job's organization. */
    organizationPublicId: string;
    at: Date;
    limit: number;
  }): Promise<InstagramConversationClosingWindowRow[]> {
    return this.db()
      .select({
        ...SUBJECT_COLUMNS,
        last_direct_message_received_at: contact_activities.last_direct_message_received_at,
        ad_conversation_started_at: contact_activities.ad_conversation_started_at,
      })
      .from(instagram_conversations)
      .innerJoin(contacts, CONTACT_JOIN)
      .innerJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .innerJoin(organizations, eq(organizations.id, instagram_conversations.organization_id))
      .leftJoin(memberships, ACTIVE_HOLDER_JOIN)
      .where(and(eq(organizations.public_id, organizationPublicId), closingWindowCondition(at)))
      .orderBy(sql`${contactChatWindowEndsAtSql(WINDOW_TIMES)} ASC`, instagram_conversations.id)
      .limit(limit);
  }
}

/**
 * The notice repository in the retention sweep context — the window-closing check's read across
 * organizations ({@link InstagramConversationNoticeRepository.listOrganizationsWithClosingWindows}).
 */
export function createRetentionInstagramConversationNoticeRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramConversationNoticeRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new InstagramConversationNoticeRepository(databaseHandle);
}
