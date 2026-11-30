import { runEnqueueAfterCommit } from '@/core/events/event-bus.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  assertTeamOrganization,
  assertTeamOrganizationForRead,
} from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  fieldValidationError,
} from '@/shared/errors/index.js';
import { encodeListCursor, parseListCursor } from '@/shared/utils/http/pagination.util.js';
import { assertRecordNotChangedSince } from '@/shared/utils/validation/record-fields.util.js';
import { CONTACT_CHAT_WINDOW_MS } from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  INSTAGRAM_CONVERSATION_CHANGES_MAX_AGE_HOURS,
  INSTAGRAM_CONVERSATION_CHANGES_PAGE_SIZE,
  INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS,
  INSTAGRAM_CONVERSATION_WINDOW_CLOSING_HOURS,
} from './instagram-conversation.constants.js';
import type {
  InstagramConversationChange,
  InstagramConversationRepository,
  InstagramConversationViewRow,
} from './instagram-conversation.repository.js';
import {
  serializeInstagramConversation,
  serializeInstagramConversationCounts,
} from './instagram-conversation.serializer.js';
import type {
  InstagramConversationCaller,
  InstagramConversationChangesOutput,
  InstagramConversationCountsOutput,
  InstagramConversationListQuery,
  InstagramConversationOutput,
  InstagramConversationPageOutput,
  InstagramConversationUpdateInput,
  InstagramConversationUpdateResult,
} from './instagram-conversation.types.js';

/** One hour in milliseconds. */
const HOUR_MILLISECONDS = 60 * 60 * 1000;

/** `404 instagram_conversation_not_found` — another organization's, or its contact erased (2.9). */
function conversationNotFoundError(): NotFoundError {
  return new NotFoundError('Instagram conversation').withReason('instagram_conversation_not_found');
}

/** `404 instagram_conversation_message_not_found` — not a message of this conversation (2.A.9). */
function conversationMessageNotFoundError(): NotFoundError {
  return new NotFoundError('Instagram conversation message').withReason(
    'instagram_conversation_message_not_found',
  );
}

/** `403 membership_required` — an API key holds no membership, so it cannot take a conversation. */
function membershipRequiredError(): ForbiddenError {
  return new ForbiddenError('errors:forbidden').withReason('membership_required');
}

/** The parsed route 157 cursor: the change time (microsecond text) and the id after it. */
interface ChangesCursor {
  changedAfter: string;
  afterId: number;
}

/**
 * Route 157's `since`: an opaque cursor this route minted, or — for the first poll — an ISO 8601
 * time (the moment the list was loaded). Anything else → `400 invalid_field` on `since`.
 */
function parseChangesCursor(since: string): ChangesCursor {
  const cursor = parseListCursor(since);
  // A horizon cursor names no row yet: its id is left out (the cursor schema takes positive ids).
  if (cursor !== null) return { changedAfter: cursor.created_at, afterId: cursor.id ?? 0 };
  const time = new Date(since);
  if (/^\d{4}-\d{2}-\d{2}T/.test(since) && !Number.isNaN(time.getTime())) {
    return { changedAfter: time.toISOString(), afterId: 0 };
  }
  throw fieldValidationError({
    field: 'since',
    messageKey: 'errors:validation.instagramConversationCursor',
  });
}

/**
 * Route 162's mark seen on open, sent by the message service's guarded direct call (R8).
 *
 * @remarks
 * Notes: called after the read's commit; it never throws — a refusal or Meta's failure is logged.
 */
export interface InstagramConversationMarkSeenSender {
  sendMarkSeenOnOpen(input: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: InstagramConversationViewRow;
  }): Promise<unknown>;
}

/**
 * Wakes a contact's held messages once her conversation is released (fix-instagram-automation-test-run
 * IA2): her fast messages a `conversation_taken` hold delayed, and the account's lanes — the send
 * lane service's `wakeContactHeldMessages` (SN7).
 *
 * @remarks
 * Notes: structural, so a test can stub it; `InstagramSendLaneService` satisfies it. Called after
 * the release's commit; it never throws — a failed wake is logged and the hold's delay or the send
 * repair still sends them.
 */
export interface InstagramConversationHeldMessageWaker {
  wakeContactHeldMessages(input: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    channelAccountId: number;
    channelAccountPublicId: string;
    contactId: number;
    /** Wraps each of the wake's database units (a worker's database slot); absent, run as is. */
    runInDatabaseSlot?: (<T>(callback: () => Promise<T>) => Promise<T>) | undefined;
  }): Promise<void>;
}

/**
 * Route 157's cursor as the opaque list cursor — a horizon cursor (id 0, no row yet) leaves the id
 * out, as the shared cursor schema takes positive ids only.
 */
function encodeChangesCursor(cursor: { cursor_created_at: string; id: number }): string {
  return encodeListCursor({
    created_at: cursor.cursor_created_at,
    ...(cursor.id > 0 ? { id: cursor.id } : {}),
  });
}

/**
 * Route 157's next cursor: past the last row while the page was full (more wait), else the last row
 * or the settle horizon (now − `INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS`), whichever is
 * earlier, so a change still committing is read again — never before the cursor it was given.
 */
function nextChangesCursor({
  cursor,
  last,
  isPageFull,
  now,
}: {
  cursor: { changedAfter: string; afterId: number };
  last: { cursor_updated_at: string; id: number } | undefined;
  isPageFull: boolean;
  now: Date;
}): { cursor_created_at: string; id: number } {
  if (last !== undefined && isPageFull)
    return { cursor_created_at: last.cursor_updated_at, id: last.id };
  const horizon = now.getTime() - INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS * 1_000;
  const given = { cursor_created_at: cursor.changedAfter, id: cursor.afterId };
  if (new Date(cursor.changedAfter).getTime() >= horizon) return given;
  if (last !== undefined && new Date(last.cursor_updated_at).getTime() < horizon) {
    return { cursor_created_at: last.cursor_updated_at, id: last.id };
  }
  return { cursor_created_at: new Date(horizon).toISOString(), id: 0 };
}

/**
 * The team inbox's conversations (feat-instagram-inbox routes-final § 2.A, routes 155–162): the
 * list, the badge counts, the changes poll, one conversation, its change, take, release and read.
 *
 * @remarks
 * - **Algorithm:** each route is one `withAppDatabaseContext` unit: the team check (a read's
 *   `404 team_organization_required`, a write's `422`), then the repository; a write locks the
 *   conversation row (`FOR UPDATE`) before deciding, so take and release race safely.
 * - **Failure modes:** `404 instagram_conversation_not_found` (another organization's, or the
 *   contact erased); take `409 instagram_conversation_taken` (another member holds it — assign
 *   through route 159); release `409 instagram_conversation_not_taken`; route 159 `409
 *   record_changed` and `400` for a member who is not an active member here; route 162 `404
 *   instagram_conversation_message_not_found`; an API key taking a conversation `403
 *   membership_required`.
 * - **Side effects:** the writes change one conversation row and bump its `updated_at` (route
 *   157's poll reads it). Route 162's mark seen on open reaches Meta through the message service
 *   ({@link InstagramConversationMarkSeenSender}); typing is the message routes' (ROUTE row R8).
 *   A release — route 161, or route 159 unassigning or closing a held one — wakes her held
 *   messages after the commit ({@link InstagramConversationHeldMessageWaker}, IA2).
 * - **Notes:** a conversation held by the Instagram app (CV4) may be taken by a member — it is not
 *   another member's.
 */
export class InstagramConversationService {
  constructor(
    private readonly conversationRepository: InstagramConversationRepository,
    private readonly organizationService: OrganizationService,
    /** Route 162's mark seen on open — the message service's direct call (ROUTE row R8). */
    private readonly markSeenSender?: InstagramConversationMarkSeenSender | undefined,
    /** A release's wake of her held messages — the send lane service (IA2). */
    private readonly heldMessageWaker?: InstagramConversationHeldMessageWaker | undefined,
  ) {}

  /**
   * Her conversation's summary for the contact detail (route 19) — the contact service's channel
   * reader (`ContactServicePorts.conversationSummaryReader`, CTC12).
   *
   * @remarks
   * Algorithm: one read of the 1:1 conversation row. Failure modes: none of its own — it runs inside
   * the contact's unit and its errors are that unit's. Side effects: none.
   */
  async findContactSummary(input: { organizationId: number; contactId: number }) {
    return this.conversationRepository.findSummaryByContactId(input);
  }

  /**
   * One page of the organization's conversations (route 155), newest message first.
   *
   * @remarks
   * Algorithm: one unit — the team check; `assignee` resolved (`me` → the caller's membership, a
   * `mem_…` → that membership; an unknown one, or `me` for an API key, gives an empty page); an
   * unknown `channel_account_id` gives an empty page; the window-closing bounds from now. Failure
   * modes: `404 team_organization_required`. Side effects: none.
   */
  async listConversations({
    caller,
    query,
  }: {
    caller: InstagramConversationCaller;
    query: InstagramConversationListQuery;
  }): Promise<InstagramConversationPageOutput> {
    const empty = { items: [], limit: query.limit, has_more: false, next_cursor: null };
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: false,
        });
        let takenByMembershipId: number | 'none' | undefined;
        if (query.assignee === 'none') takenByMembershipId = 'none';
        else if (query.assignee !== undefined) {
          const membershipId =
            query.assignee === 'me'
              ? await this.findCallerMembershipId({ organizationId, caller })
              : await this.conversationRepository.findActiveMembershipId({
                  organizationId,
                  membershipPublicId: query.assignee,
                });
          if (membershipId === null) return empty;
          takenByMembershipId = membershipId;
        }
        let channelAccountId: number | undefined;
        if (query.channelAccountPublicId !== undefined) {
          const found = await this.conversationRepository.findChannelAccountId({
            organizationId,
            channelAccountPublicId: query.channelAccountPublicId,
          });
          if (found === null) return empty;
          channelAccountId = found;
        }
        const now = new Date();
        const page = await this.conversationRepository.list({
          organizationId,
          query: {
            state: query.state,
            takenByMembershipId,
            isUnread: query.isUnread,
            windowClosing:
              query.isWindowClosing === true
                ? {
                    openAfter: new Date(now.getTime() - CONTACT_CHAT_WINDOW_MS),
                    closingBefore: new Date(
                      now.getTime() -
                        CONTACT_CHAT_WINDOW_MS +
                        INSTAGRAM_CONVERSATION_WINDOW_CLOSING_HOURS * HOUR_MILLISECONDS,
                    ),
                  }
                : undefined,
            channelAccountId,
            tag: query.tag,
            q: query.q,
            limit: query.limit,
            after: query.after,
          },
        });
        return {
          items: page.items.map((row) => serializeInstagramConversation({ row, now })),
          limit: page.limit,
          has_more: page.has_more,
          next_cursor: page.next_cursor,
        };
      },
    });
  }

  /**
   * The inbox badge counts (route 156): unread, mine, unassigned, waiting on us.
   *
   * @remarks
   * Algorithm: one unit — the team check, the caller's membership (none for an API key: `mine` is
   * 0), one counting statement. Failure modes: `404 team_organization_required`. Side effects: none.
   */
  async getCounts({
    caller,
  }: {
    caller: InstagramConversationCaller;
  }): Promise<InstagramConversationCountsOutput> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: false,
        });
        const callerMembershipId = await this.findCallerMembershipId({ organizationId, caller });
        return serializeInstagramConversationCounts(
          await this.conversationRepository.counts({ organizationId, callerMembershipId }),
        );
      },
    });
  }

  /**
   * What changed since a cursor (route 157, CV7): the changed conversations, oldest change first,
   * at most 100, and the next cursor.
   *
   * @remarks
   * Algorithm: one unit — the team check, the cursor (or a first poll's ISO time); a cursor older
   * than 24 hours answers `is_full_reload_needed` with no list and a fresh cursor at now; otherwise
   * the page and `next_since` — past its last row while more pages wait, else trailing the newest
   * change by the settle horizon (`INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS`), never back.
   * Failure modes: `400 invalid_field` on `since`; `404 team_organization_required`. Side effects:
   * none.
   */
  async listChanges({
    caller,
    since,
  }: {
    caller: InstagramConversationCaller;
    since: string;
  }): Promise<InstagramConversationChangesOutput> {
    const cursor = parseChangesCursor(since);
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: false,
        });
        const now = new Date();
        const oldest =
          now.getTime() - INSTAGRAM_CONVERSATION_CHANGES_MAX_AGE_HOURS * HOUR_MILLISECONDS;
        if (new Date(cursor.changedAfter).getTime() < oldest) {
          return {
            items: [],
            next_since: encodeChangesCursor({ cursor_created_at: now.toISOString(), id: 0 }),
            is_full_reload_needed: true,
          };
        }
        const rows = await this.conversationRepository.listChangedAfter({
          organizationId,
          changedAfter: cursor.changedAfter,
          afterId: cursor.afterId,
          limit: INSTAGRAM_CONVERSATION_CHANGES_PAGE_SIZE,
        });
        return {
          items: rows.map((row) => serializeInstagramConversation({ row, now })),
          next_since: encodeChangesCursor(
            nextChangesCursor({
              cursor,
              last: rows.at(-1),
              isPageFull: rows.length >= INSTAGRAM_CONVERSATION_CHANGES_PAGE_SIZE,
              now,
            }),
          ),
          is_full_reload_needed: false,
        };
      },
    });
  }

  /**
   * One conversation (route 158).
   *
   * @remarks
   * Algorithm: one unit — the team check and the read. Failure modes: `404
   * instagram_conversation_not_found`, `404 team_organization_required`. Side effects: none.
   */
  async getConversation({
    caller,
    conversationPublicId,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
  }): Promise<InstagramConversationOutput> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: false,
        });
        const row = await this.conversationRepository.findViewByPublicId({
          organizationId,
          conversationPublicId,
        });
        if (row === null) throw conversationNotFoundError();
        return serializeInstagramConversation({ row, now: new Date() });
      },
    });
  }

  /**
   * Changes a conversation's state, holder or snooze (route 159).
   *
   * @remarks
   * Algorithm: one unit — the team check, the locked row, `expected_updated_at` (→ `409
   * record_changed`), a `mem_…` holder resolved to an active member (else `400`), then the write of
   * the fields that differ. Assigning sets `taken_by: team_member` and `taken_at`; `null` clears the
   * holder. Failure modes: as the class lists. Side effects: one row when something changed; when
   * the holder was cleared (unassigned, or closed while held), her held messages woken after the
   * commit, after the response (fix-instagram-automation-test-run IA2 — never fails the route).
   */
  async updateConversation({
    caller,
    conversationPublicId,
    input,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
    input: InstagramConversationUpdateInput;
  }): Promise<InstagramConversationUpdateResult> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const locked = await this.lockConversation({ organizationId, conversationPublicId });
        await assertRecordNotChangedSince({
          row: { updated_at: locked.updated_at, updated_by_user_id: null },
          expected: input.expectedUpdatedAt,
          resolveUserPublicId: (userInternalId) =>
            this.organizationService.resolveUserPublicIdByInternalId(userInternalId),
        });
        const now = new Date();
        const change: InstagramConversationChange = {};
        const changedFields: string[] = [];
        if (input.state !== undefined && input.state !== locked.state) {
          change.state = input.state;
          changedFields.push('state');
        }
        // Closing ends the hand-off hold (I-D3, CV4): the automations resume for her — unless the same
        // change names a holder, which then wins.
        const isClosing =
          input.state === 'closed' &&
          locked.state !== 'closed' &&
          input.takenByMemberPublicId === undefined;
        const isReleased =
          (input.takenByMemberPublicId === null || isClosing) && locked.taken_by !== null;
        if (isReleased) {
          Object.assign(change, { taken_by: null, taken_by_membership_id: null, taken_at: null });
          changedFields.push('taken_by_member_id');
        } else if (
          !isClosing &&
          typeof input.takenByMemberPublicId === 'string' &&
          input.takenByMemberPublicId !== locked.taken_by_membership_public_id
        ) {
          const membershipId = await this.conversationRepository.findActiveMembershipId({
            organizationId,
            membershipPublicId: input.takenByMemberPublicId,
          });
          if (membershipId === null) {
            throw fieldValidationError({
              field: 'taken_by_member_id',
              messageKey: 'errors:validation.instagramConversationMember',
            });
          }
          Object.assign(change, {
            taken_by: 'team_member',
            taken_by_membership_id: membershipId,
            taken_at: now,
          });
          changedFields.push('taken_by_member_id');
        }
        if (
          input.snoozedUntil !== undefined &&
          input.snoozedUntil?.getTime() !== locked.snoozed_until?.getTime()
        ) {
          change.snoozed_until = input.snoozedUntil;
          changedFields.push('snoozed_until');
        }
        if (changedFields.length > 0) {
          await this.conversationRepository.update({
            organizationId,
            conversationId: locked.id,
            change,
          });
        }
        if (isReleased) {
          await this.wakeHeldMessagesAfterCommit({ scope: caller.scope, conversation: locked });
        }
        return {
          conversation: await this.readConversation({
            organizationId,
            conversationPublicId,
            now,
          }),
          changedFields,
        };
      },
    });
  }

  /**
   * Takes a conversation (route 160): the caller holds it and every automation DM to the contact
   * waits (CV4).
   *
   * @remarks
   * Algorithm: one unit — the team check, the caller's membership (`403 membership_required` for an
   * API key), the locked row: already the caller's → unchanged (`200`, safe to repeat); another
   * member's → `409 instagram_conversation_taken`; nobody's or the Instagram app's → taken now.
   * Failure modes: as the class lists. Side effects: one row. Answers the conversation and whether
   * it changed (the audit entry's).
   */
  async takeConversation({
    caller,
    conversationPublicId,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
  }): Promise<{ conversation: InstagramConversationOutput; isChanged: boolean }> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const membershipId = await this.findCallerMembershipId({ organizationId, caller });
        if (membershipId === null) throw membershipRequiredError();
        const locked = await this.lockConversation({ organizationId, conversationPublicId });
        const now = new Date();
        if (locked.taken_by === 'team_member' && locked.taken_by_membership_id === membershipId) {
          return {
            conversation: serializeInstagramConversation({ row: locked, now }),
            isChanged: false,
          };
        }
        if (locked.taken_by === 'team_member') {
          throw new ConflictError('errors:instagramConversationTaken').withReason(
            'instagram_conversation_taken',
          );
        }
        await this.conversationRepository.update({
          organizationId,
          conversationId: locked.id,
          change: { taken_by: 'team_member', taken_by_membership_id: membershipId, taken_at: now },
        });
        return {
          conversation: await this.readConversation({ organizationId, conversationPublicId, now }),
          isChanged: true,
        };
      },
    });
  }

  /**
   * Releases a conversation (route 161): nobody holds it and the automations resume (CV4).
   *
   * @remarks
   * Algorithm: one unit — the team check, the locked row: nobody holds it → `409
   * instagram_conversation_not_taken`; else the holder cleared (any member with `contact:update`
   * may release — cover); after the commit her held messages are woken (fix-instagram-automation-test-run
   * IA2 — an after-commit task, run after the response). Failure modes: as the class lists — a failed wake is logged, never the route's error.
   * Side effects: one row; her held fast tickets promoted and the account's lanes woken.
   */
  async releaseConversation({
    caller,
    conversationPublicId,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
  }): Promise<InstagramConversationOutput> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const locked = await this.lockConversation({ organizationId, conversationPublicId });
        if (locked.taken_by === null) {
          throw new ConflictError('errors:instagramConversationNotTaken').withReason(
            'instagram_conversation_not_taken',
          );
        }
        await this.conversationRepository.update({
          organizationId,
          conversationId: locked.id,
          change: { taken_by: null, taken_by_membership_id: null, taken_at: null },
        });
        await this.wakeHeldMessagesAfterCommit({ scope: caller.scope, conversation: locked });
        return this.readConversation({ organizationId, conversationPublicId, now: new Date() });
      },
    });
  }

  /**
   * Marks a conversation read (route 162): unread 0, or the contact's messages after
   * `up_to_message_id` stay unread.
   *
   * @remarks
   * Algorithm: one unit — the write check (`contact:read` at the route, a team organization — a
   * personal one answers `422` like every conversation write), the locked row,
   * the message's `sent_at` (`404 instagram_conversation_message_not_found` when not this
   * conversation's), the unread count and `last_read_at` written. Failure modes: as the class
   * lists. Side effects: one row; after the commit, Meta's `mark_seen` through the message service
   * when `is_mark_seen_on_open_enabled` is on (best-effort, never fails the read — ROUTE row R8).
   */
  async markConversationRead({
    caller,
    conversationPublicId,
    upToMessagePublicId,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
    upToMessagePublicId: string | undefined;
  }): Promise<InstagramConversationOutput> {
    const read = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const locked = await this.lockConversation({ organizationId, conversationPublicId });
        let unreadCount = 0;
        if (upToMessagePublicId !== undefined) {
          const upTo = await this.conversationRepository.findMessageSentAt({
            organizationId,
            conversationId: locked.id,
            messagePublicId: upToMessagePublicId,
          });
          if (upTo === null) throw conversationMessageNotFoundError();
          unreadCount = await this.conversationRepository.countContactMessagesAfter({
            organizationId,
            conversationId: locked.id,
            upTo,
          });
        }
        const now = new Date();
        await this.conversationRepository.update({
          organizationId,
          conversationId: locked.id,
          change: { unread_count: unreadCount, last_read_at: now },
        });
        return {
          locked,
          output: await this.readConversation({ organizationId, conversationPublicId, now }),
        };
      },
    });
    // Meta's mark seen after the commit, best-effort: the read never fails on it (CV8); the sender
    // logs its own outcome. Awaited — it is never sent while `mark_seen` waits for its Meta test.
    await this.markSeenSender
      ?.sendMarkSeenOnOpen({ scope: caller.scope, conversation: read.locked })
      .catch((error: unknown) => {
        logger.warn(
          {
            organizationPublicId: caller.scope.organizationPublicId,
            errorName: (error as Error | null)?.name,
          },
          'app.instagram_conversation.mark_seen_failed',
        );
      });
    return read.output;
  }

  /**
   * Her held messages woken once the release's unit commits (IA2): registered as an after-commit
   * task (`runEnqueueAfterCommit`), so over HTTP it runs in the request's `onResponse` flush, after
   * the answer is sent, and never when the unit rolls back. The send lane service then promotes her
   * fast tickets a `conversation_taken` hold delayed and wakes the account's lanes. Best-effort —
   * the waker logs its own failures; anything it still throws is logged here, never the route's.
   */
  private async wakeHeldMessagesAfterCommit({
    scope,
    conversation,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: InstagramConversationViewRow;
  }): Promise<void> {
    if (this.heldMessageWaker === undefined) return;
    await runEnqueueAfterCommit(() => this.wakeHeldMessages({ scope, conversation }));
  }

  /** The wake itself, after the commit: see {@link wakeHeldMessagesAfterCommit}. */
  private async wakeHeldMessages({
    scope,
    conversation,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: InstagramConversationViewRow;
  }): Promise<void> {
    await this.heldMessageWaker
      ?.wakeContactHeldMessages({
        scope,
        organizationId: conversation.organization_id,
        channelAccountId: conversation.channel_account_id,
        channelAccountPublicId: conversation.channel_account_public_id,
        contactId: conversation.contact_id,
      })
      .catch((error: unknown) => {
        logger.warn(
          {
            organizationPublicId: scope.organizationPublicId,
            channelAccountPublicId: conversation.channel_account_public_id,
            errorName: (error as Error | null)?.name,
          },
          'app.instagram_conversation.held_wake_failed',
        );
      });
  }

  /** The organization's internal id after the team check (a read's `404`, a write's `422`). */
  private async requireTeamOrganizationId({
    scope,
    isWrite,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    isWrite: boolean;
  }): Promise<number> {
    const organization = await this.organizationService.requireOrganizationByPublicId(
      scope.organizationPublicId,
    );
    if (isWrite) assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
    else assertTeamOrganizationForRead({ organization });
    return organization.id;
  }

  /** The caller's active membership here, or `null` (an API key, or no membership). */
  private findCallerMembershipId({
    organizationId,
    caller,
  }: {
    organizationId: number;
    caller: InstagramConversationCaller;
  }): Promise<number | null> {
    if (caller.userPublicId === null) return Promise.resolve(null);
    return this.conversationRepository.findActiveMembershipIdOfUser({
      organizationId,
      userPublicId: caller.userPublicId,
    });
  }

  /** The conversation locked for a change, or `404 instagram_conversation_not_found`. */
  private async lockConversation({
    organizationId,
    conversationPublicId,
  }: {
    organizationId: number;
    conversationPublicId: string;
  }): Promise<InstagramConversationViewRow> {
    const row = await this.conversationRepository.findViewByPublicId({
      organizationId,
      conversationPublicId,
      lock: true,
    });
    if (row === null) throw conversationNotFoundError();
    return row;
  }

  /** The conversation read back after a write, serialized. */
  private async readConversation({
    organizationId,
    conversationPublicId,
    now,
  }: {
    organizationId: number;
    conversationPublicId: string;
    now: Date;
  }): Promise<InstagramConversationOutput> {
    const row = await this.conversationRepository.findViewByPublicId({
      organizationId,
      conversationPublicId,
    });
    if (row === null) throw conversationNotFoundError();
    return serializeInstagramConversation({ row, now });
  }
}
