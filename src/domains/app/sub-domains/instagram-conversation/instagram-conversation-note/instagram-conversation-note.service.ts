import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { ForbiddenError, NotFoundError } from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  assertTeamOrganization,
  assertTeamOrganizationForRead,
} from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import { InstagramConversationRepository } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.js';
import type { InstagramConversationCaller } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.types.js';
import {
  InstagramConversationNoteRepository,
  type InstagramConversationNoteViewRow,
} from './instagram-conversation-note.repository.js';
import { serializeInstagramConversationNote } from './instagram-conversation-note.serializer.js';
import type {
  InstagramConversationNoteDeleteCaller,
  InstagramConversationNoteInput,
  InstagramConversationNoteListInput,
  InstagramConversationNoteOutput,
  InstagramConversationNotePageOutput,
} from './instagram-conversation-note.types.js';

/** `404 instagram_conversation_not_found` (2.9). */
function conversationNotFoundError(): NotFoundError {
  return new NotFoundError('Instagram conversation').withReason('instagram_conversation_not_found');
}

/** `404 instagram_conversation_note_not_found` (2.C.9). */
function noteNotFoundError(): NotFoundError {
  return new NotFoundError('Instagram conversation note').withReason(
    'instagram_conversation_note_not_found',
  );
}

/** `403 membership_required` — an API key holds no membership, so it cannot write a note. */
function membershipRequiredError(): ForbiddenError {
  return new ForbiddenError('errors:forbidden').withReason('membership_required');
}

/** `403 instagram_conversation_note_not_author` — another member's note without `contact:delete`. */
function notAuthorError(): ForbiddenError {
  return new ForbiddenError('errors:instagramConversationNoteNotAuthor').withReason(
    'instagram_conversation_note_not_author',
  );
}

/**
 * The team's internal notes on a conversation (feat-instagram-inbox routes-final § 2.C — routes
 * 167–169, ROUTE row R9): never sent, never shown to the contact (CV3).
 *
 * @remarks
 * - **Algorithm:** every route runs one unit — the team check (a read's `404
 *   team_organization_required`, a write's `422`), the conversation read back (`404
 *   instagram_conversation_not_found` when it is another organization's or its contact was
 *   erased), then the list, the insert or the soft delete.
 * - **Failure modes:** `404 instagram_conversation_not_found`, `404
 *   instagram_conversation_note_not_found` (169: not this conversation's, or deleted), `403
 *   membership_required` (168 for an API key), `403 instagram_conversation_note_not_author` (169:
 *   another member's note without `contact:delete`).
 * - **Side effects:** one note row on 168 / 169; the controller writes the audit entry after.
 * - **Notes:** the note's text never reaches a log (K2). A note does not change its conversation's
 *   `updated_at` (route 157 polls conversations, not notes).
 */
export class InstagramConversationNoteService {
  constructor(
    private readonly organizationService: Pick<
      OrganizationService,
      'requireOrganizationByPublicId' | 'resolveUserNamesByInternalIds'
    >,
  ) {}

  /**
   * One page of a conversation's live notes, newest first (route 167).
   *
   * @remarks
   * Algorithm: the team check, the conversation, the keyset page with each note's author. Failure
   * modes: as the class lists. Side effects: none.
   */
  async listNotes({
    scope,
    conversationPublicId,
    query,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversationPublicId: string;
    query: InstagramConversationNoteListInput;
  }): Promise<InstagramConversationNotePageOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({ scope, isWrite: false });
        const conversationId = await this.requireConversationId({
          organizationId,
          conversationPublicId,
        });
        const page = await new InstagramConversationNoteRepository().list({
          organizationId,
          conversationId,
          limit: query.limit,
          after: query.after,
        });
        return {
          items: (await this.nameAuthors(page.items)).map((row) =>
            serializeInstagramConversationNote(row),
          ),
          limit: page.limit,
          has_more: page.has_more,
          next_cursor: page.next_cursor,
        };
      },
    });
  }

  /**
   * Adds a note written by the caller (route 168).
   *
   * @remarks
   * Algorithm: the team check, the caller's active membership (`403 membership_required` for an
   * API key), the conversation, the insert, the note read back with its author. Failure modes: as
   * the class lists. Side effects: one note row.
   */
  async addNote({
    caller,
    conversationPublicId,
    input,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
    input: InstagramConversationNoteInput;
  }): Promise<InstagramConversationNoteOutput> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const membershipId = await this.findCallerMembershipId({ organizationId, caller });
        if (membershipId === null) throw membershipRequiredError();
        const conversationId = await this.requireConversationId({
          organizationId,
          conversationPublicId,
        });
        const repository = new InstagramConversationNoteRepository();
        const notePublicId = generatePublicId('instagramConversationNote');
        await repository.insert({
          public_id: notePublicId,
          organization_id: organizationId,
          instagram_conversation_id: conversationId,
          author_membership_id: membershipId,
          text: input.text,
        });
        const row = await repository.findLiveViewByPublicId({
          organizationId,
          conversationId,
          notePublicId,
        });
        if (row === null) throw noteNotFoundError();
        const [named] = await this.nameAuthors([row]);
        return serializeInstagramConversationNote(
          named ?? { ...row, author_first_name: null, author_last_name: null },
        );
      },
    });
  }

  /**
   * Deletes a note (route 169): soft, the author's own with `contact:update`, another member's only
   * with `contact:delete` (2.C.9).
   *
   * @remarks
   * Algorithm: the team check, the conversation, the live note (`404` when absent or deleted), the
   * author check against the caller's membership, the soft delete. Failure modes: as the class
   * lists. Side effects: one note row.
   */
  async deleteNote({
    caller,
    conversationPublicId,
    notePublicId,
  }: {
    caller: InstagramConversationNoteDeleteCaller;
    conversationPublicId: string;
    notePublicId: string;
  }): Promise<void> {
    await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const conversationId = await this.requireConversationId({
          organizationId,
          conversationPublicId,
        });
        const repository = new InstagramConversationNoteRepository();
        const note = await repository.findLiveViewByPublicId({
          organizationId,
          conversationId,
          notePublicId,
        });
        if (note === null) throw noteNotFoundError();
        if (!caller.canDeleteAnyNote) {
          const membershipId = await this.findCallerMembershipId({ organizationId, caller });
          if (membershipId !== note.author_membership_id) throw notAuthorError();
        }
        const isDeleted = await repository.softDelete({ organizationId, noteId: note.id });
        if (!isDeleted) throw noteNotFoundError();
      },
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

  /** The conversation's internal id, or `404 instagram_conversation_not_found`. */
  private async requireConversationId({
    organizationId,
    conversationPublicId,
  }: {
    organizationId: number;
    conversationPublicId: string;
  }): Promise<number> {
    const row = await new InstagramConversationRepository().findViewByPublicId({
      organizationId,
      conversationPublicId,
    });
    if (row === null) throw conversationNotFoundError();
    return row.id;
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
    return new InstagramConversationRepository().findActiveMembershipIdOfUser({
      organizationId,
      userPublicId: caller.userPublicId,
    });
  }

  /**
   * The rows with their authors' names — one resolver call for the page (`auth.users` is FORCE RLS:
   * a join under the organization context would show only the caller's own name).
   */
  private async nameAuthors<TRow extends InstagramConversationNoteViewRow>(
    rows: readonly TRow[],
  ): Promise<Array<TRow & { author_first_name: string | null; author_last_name: string | null }>> {
    const userIds = rows
      .map((row) => row.author_user_id)
      .filter((userId): userId is number => userId !== null);
    const names = await this.organizationService.resolveUserNamesByInternalIds(userIds);
    return rows.map((row) => {
      const name = row.author_user_id === null ? undefined : names.get(row.author_user_id);
      return {
        ...row,
        author_first_name: name?.first_name ?? null,
        author_last_name: name?.last_name ?? null,
      };
    });
  }
}
