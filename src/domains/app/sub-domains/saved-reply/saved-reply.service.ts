import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  assertTeamOrganization,
  assertTeamOrganizationForRead,
} from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import { ConflictError, NotFoundError } from '@/shared/errors/index.js';
import { getPostgresConstraintName } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { assertRecordNotChangedSince } from '@/shared/utils/validation/record-fields.util.js';
import { SAVED_REPLIES_MAX_PER_ORGANIZATION } from './saved-reply.constants.js';
import type { SavedReplyRepository, SavedReplyRow } from './saved-reply.repository.js';
import { serializeSavedReply } from './saved-reply.serializer.js';
import type {
  SavedReplyCaller,
  SavedReplyCreateInput,
  SavedReplyListQuery,
  SavedReplyOutput,
  SavedReplyPageOutput,
  SavedReplyUpdateInput,
  SavedReplyUpdateResult,
} from './saved-reply.types.js';

/** The unique index behind SR3 — a lost race on the same title surfaces as its violation. */
const TITLE_UNIQUE_INDEX = 'idx_saved_replies_organization_title';

/**
 * `404 saved_reply_not_found` — absent or another organization's (3.9); also route 165's answer
 * for a `saved_reply_id` that is not this organization's.
 *
 * @remarks
 * Failure modes: none — it builds the error. Side effects: none. Notes: shared with the
 * conversation message service, so route 165 answers the same reason as routes 172–174.
 */
export function savedReplyNotFoundError(): NotFoundError {
  return new NotFoundError('Saved reply').withReason('saved_reply_not_found');
}

/** `409 saved_reply_title_taken` — another of the organization's replies has the title (SR3). */
function titleTakenError(): ConflictError {
  return new ConflictError('errors:savedReplyTitleTaken').withReason('saved_reply_title_taken');
}

/** `409 resource_limit_reached` — the organization holds the cap already (3.3). */
function limitReachedError(): ConflictError {
  return new ConflictError('errors:savedReplyLimitReached', {
    max: SAVED_REPLIES_MAX_PER_ORGANIZATION,
  }).withReason('resource_limit_reached');
}

/** Runs a write, turning a lost race on the title's unique index into `409 saved_reply_title_taken`. */
async function withTitleRace<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (getPostgresConstraintName(error) === TITLE_UNIQUE_INDEX) throw titleTakenError();
    throw error;
  }
}

/**
 * The saved-reply service (feat-instagram-inbox routes-final § 3 — routes 170–174): the
 * organization's reusable reply texts, shared across channels (I-D2).
 *
 * @remarks
 * Algorithm:
 * - Every route runs in the caller's organization scope (`withAppDatabaseContext`), team-only:
 *   reads answer `404 team_organization_required` on a personal organization, writes `422`.
 * - A title is unique among the organization's replies in any case (SR3): checked before the write
 *   and backed by the unique index (a lost race → the same `409`).
 * - The row cap (3.3, {@link SAVED_REPLIES_MAX_PER_ORGANIZATION}): an add takes the organization's
 *   advisory lock, counts, and refuses at the cap — two adds never both pass it.
 * - Delete is hard (SR5); a message already sent keeps the text it sent.
 *
 * Failure modes: `404 saved_reply_not_found`, `409 saved_reply_title_taken`, `409
 * resource_limit_reached`, `409 record_changed`, `404 team_organization_required` / `422` on a
 * personal organization.
 *
 * Side effects: writes `app.saved_replies`. The audit entries are the controller's, after commit.
 */
export class SavedReplyService {
  constructor(
    private readonly savedReplyRepository: SavedReplyRepository,
    private readonly organizationService: OrganizationService,
  ) {}

  /**
   * One page of the organization's saved replies (route 170), with the capped total on the first.
   *
   * @remarks
   * Algorithm: one unit — the team check, the list (default by title A→Z; `use_count` most used
   * first). Failure modes: `404 team_organization_required`. Side effects: none.
   */
  async listSavedReplies({
    scope,
    query,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    query: SavedReplyListQuery;
  }): Promise<SavedReplyPageOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireOrganizationId({ scope, isWrite: false });
        const sort = query.sort ?? 'title';
        const page = await this.savedReplyRepository.list({
          organizationId,
          query: {
            q: query.q,
            sort,
            order: query.order ?? (sort === 'title' ? 'asc' : 'desc'),
            limit: query.limit,
            after: query.after,
          },
        });
        return { ...page, items: page.items.map(serializeSavedReply) };
      },
    });
  }

  /**
   * One saved reply (route 172).
   *
   * @remarks
   * Algorithm: one unit — the team check and the read. Failure modes: `404 saved_reply_not_found`,
   * `404 team_organization_required`. Side effects: none.
   */
  async getSavedReply({
    scope,
    savedReplyPublicId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    savedReplyPublicId: string;
  }): Promise<SavedReplyOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireOrganizationId({ scope, isWrite: false });
        const row = await this.savedReplyRepository.findByPublicId({
          organizationId,
          savedReplyPublicId,
        });
        if (row === null) throw savedReplyNotFoundError();
        return serializeSavedReply(row);
      },
    });
  }

  /**
   * Adds a saved reply (route 171).
   *
   * @remarks
   * Algorithm: one unit — the team check (`422`), the organization's add lock, the cap
   * (`409 resource_limit_reached`), the title in any case (`409 saved_reply_title_taken`), the insert
   * with the creator. Failure modes: as the class lists. Side effects: one row.
   */
  async createSavedReply({
    caller,
    input,
  }: {
    caller: SavedReplyCaller;
    input: SavedReplyCreateInput;
  }): Promise<SavedReplyOutput> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        await this.savedReplyRepository.lockOrganizationAdds(organizationId);
        const held = await this.savedReplyRepository.countForOrganization(organizationId);
        if (held >= SAVED_REPLIES_MAX_PER_ORGANIZATION) throw limitReachedError();
        if (await this.savedReplyRepository.isTitleTaken({ organizationId, title: input.title })) {
          throw titleTakenError();
        }
        const createdByUserId = await this.resolveUserInternalId(caller.userPublicId);
        const row = await withTitleRace(() =>
          this.savedReplyRepository.insert({
            organizationId,
            title: input.title,
            text: input.text,
            createdByUserId,
          }),
        );
        return serializeSavedReply(row);
      },
    });
  }

  /**
   * Changes a saved reply's title or text (route 173); messages already sent keep their text.
   *
   * @remarks
   * Algorithm: one unit — the team check (`422`), the reply locked `FOR UPDATE`, `expected_updated_at`
   * older than the row → `409 record_changed`, a new title taken in any case → `409
   * saved_reply_title_taken`, the write when something changed. Failure modes: as the class lists.
   * Side effects: one row.
   */
  async updateSavedReply({
    caller,
    savedReplyPublicId,
    input,
  }: {
    caller: SavedReplyCaller;
    savedReplyPublicId: string;
    input: SavedReplyUpdateInput;
  }): Promise<SavedReplyUpdateResult> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const locked = await this.savedReplyRepository.findByPublicId({
          organizationId,
          savedReplyPublicId,
          lock: true,
        });
        if (locked === null) throw savedReplyNotFoundError();
        await assertRecordNotChangedSince({
          row: locked,
          expected: input.expectedUpdatedAt,
          resolveUserPublicId: (userInternalId) =>
            this.organizationService.resolveUserPublicIdByInternalId(userInternalId),
        });
        const values: { title?: string; text?: string } = {};
        const changedFields: string[] = [];
        if (input.title !== undefined && input.title !== locked.title) {
          const isTaken = await this.savedReplyRepository.isTitleTaken({
            organizationId,
            title: input.title,
            exceptSavedReplyId: locked.id,
          });
          if (isTaken) throw titleTakenError();
          values.title = input.title;
          changedFields.push('title');
        }
        if (input.text !== undefined && input.text !== locked.text) {
          values.text = input.text;
          changedFields.push('text');
        }
        let row: SavedReplyRow = locked;
        if (changedFields.length > 0) {
          const updated = await withTitleRace(async () =>
            this.savedReplyRepository.update({
              organizationId,
              savedReplyId: locked.id,
              values,
              updatedByUserId: await this.resolveUserInternalId(caller.userPublicId),
            }),
          );
          if (updated === null) throw savedReplyNotFoundError();
          row = updated;
        }
        return { savedReply: serializeSavedReply(row), changedFields };
      },
    });
  }

  /**
   * Deletes a saved reply for good (route 174, SR5).
   *
   * @remarks
   * Algorithm: one unit — the team check (`422`), the reply locked, the delete. Failure modes: `404
   * saved_reply_not_found` (a repeat too). Side effects: the row is removed; messages sent with it
   * keep their text.
   */
  async deleteSavedReply({
    caller,
    savedReplyPublicId,
  }: {
    caller: SavedReplyCaller;
    savedReplyPublicId: string;
  }): Promise<{ savedReplyPublicId: string }> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const locked = await this.savedReplyRepository.findByPublicId({
          organizationId,
          savedReplyPublicId,
          lock: true,
        });
        if (locked === null) throw savedReplyNotFoundError();
        const deleted = await this.savedReplyRepository.delete({
          organizationId,
          savedReplyId: locked.id,
        });
        if (!deleted) throw savedReplyNotFoundError();
        return { savedReplyPublicId: locked.public_id };
      },
    });
  }

  /** The organization's internal id after the team check — `404` for a read, `422` for a write. */
  private async requireOrganizationId({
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

  /** The acting user's internal id, or `null` for an API key. */
  private resolveUserInternalId(userPublicId: string): Promise<number | null> {
    return this.organizationService.resolveUserInternalIdByPublicId(userPublicId);
  }
}
