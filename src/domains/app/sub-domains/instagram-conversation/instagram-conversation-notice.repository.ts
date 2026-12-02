import { contactChatWindowEndsAtSql } from '@/domains/app/sub-domains/contact/contact-chat-window.repository.js';
import { CONTACT_CHAT_WINDOW_MS } from '@/domains/app/sub-domains/contact/contact.constants.js';
import { and, eq, gt, isNull, lte, type SQL, sql } from 'drizzle-orm';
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

/**
 * Whether her ad-started window (7 days) ends no later than her 24-hour one — so the 24-hour end is
 * her window's end (feat-automation-health AW3, AW5).
 */
function isAdWindowNotLonger(): SQL {
  return sql`(${contact_activities.ad_conversation_started_at} IS NULL
    OR ${contactChatWindowEndsAtSql({
      lastDirectMessageReceivedAt: sql`${contact_activities.last_direct_message_received_at}`,
      adConversationStartedAt: sql`${contact_activities.ad_conversation_started_at}`,
    })} <= ${contact_activities.last_direct_message_received_at} + make_interval(secs => ${CONTACT_CHAT_WINDOW_MS / 1000}))`;
}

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

/** One conversation whose 24-hour window is closing (CV10), with when her window started. */
export interface InstagramConversationClosingWindowRow extends InstagramConversationNoticeSubject {
  /** Her last DM, story reply or tap — the window's start (I-D12). */
  last_direct_message_received_at: Date;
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

/**
 * A conversation the window-closing notice is for (CV10, AC-5.2): waiting on the team, held by a
 * member, her window started in `(startedAfter, startedBefore]`.
 */
function closingWindowCondition({
  startedAfter,
  startedBefore,
}: {
  startedAfter: Date;
  startedBefore: Date;
}) {
  return and(
    eq(instagram_conversations.state, 'waiting_on_us'),
    eq(instagram_conversations.taken_by, 'team_member'),
    gt(contact_activities.last_direct_message_received_at, startedAfter),
    lte(contact_activities.last_direct_message_received_at, startedBefore),
    // An ad-started window that outlasts the 24 hours is not closing (feat-automation-health AW5).
    isAdWindowNotLonger(),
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
   * `startedAfter` (her last DM is never newer than the conversation's newest message). The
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

  /** One organization's conversations whose window is closing, oldest window first, at most `limit`. */
  async listClosingWindows({
    organizationPublicId,
    startedAfter,
    startedBefore,
    limit,
  }: {
    /** `org_…` of the job's organization. */
    organizationPublicId: string;
    startedAfter: Date;
    startedBefore: Date;
    limit: number;
  }): Promise<InstagramConversationClosingWindowRow[]> {
    const rows = await this.db()
      .select({
        ...SUBJECT_COLUMNS,
        last_direct_message_received_at: contact_activities.last_direct_message_received_at,
      })
      .from(instagram_conversations)
      .innerJoin(contacts, CONTACT_JOIN)
      .innerJoin(contact_activities, CONTACT_ACTIVITY_JOIN)
      .innerJoin(organizations, eq(organizations.id, instagram_conversations.organization_id))
      .leftJoin(memberships, ACTIVE_HOLDER_JOIN)
      .where(
        and(
          eq(organizations.public_id, organizationPublicId),
          closingWindowCondition({ startedAfter, startedBefore }),
        ),
      )
      .orderBy(sql`${contact_activities.last_direct_message_received_at} ASC`)
      .limit(limit);
    return rows.filter(
      (row): row is InstagramConversationClosingWindowRow =>
        row.last_direct_message_received_at !== null,
    );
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
