import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { NotFoundError, fieldValidationError } from '@/shared/errors/index.js';
import type {
  ChannelAutomationHideInput,
  ChannelCommentHidePort,
} from '@/domains/app/app.channel-ports.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { assertTeamOrganization } from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import {
  deleteInstagramComment,
  hideInstagramComment,
  replyToInstagramComment,
  unhideInstagramComment,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { describeMetaGraphError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import {
  instagramNotConnectedConflictError,
  instagramUnavailableError,
} from '@/domains/app/sub-domains/instagram-account/instagram-account-error.util.js';
import type { InstagramSendAccessService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-access.service.js';
import type { InstagramSendBreakPort } from '@/domains/app/sub-domains/instagram-sending/instagram-send-core.service.js';
import {
  classifyInstagramSendError,
  type InstagramSendErrorReading,
} from '@/domains/app/sub-domains/instagram-sending/instagram-send-error.util.js';
import type { InstagramOutgoingMessageChannel } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.constants.js';
import type { InstagramSendAccess } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS } from './instagram-comment.constants.js';
import {
  createWorkerInstagramCommentRepository,
  InstagramCommentRepository,
  type InstagramCommentViewRow,
} from './instagram-comment.repository.js';
import {
  serializeInstagramComment,
  withoutMediaThumbnail,
} from './instagram-comment.serializer.js';
import type {
  InstagramCommentCaller,
  InstagramCommentListInput,
  InstagramCommentOutput,
  InstagramCommentPageOutput,
  InstagramCommentRecorder,
  InstagramCommentReplyInput,
  InstagramCommentTarget,
  InstagramWebhookCommentInput,
} from './instagram-comment.types.js';

/**
 * Meta's answers that mean "Meta is down, busy or refused for a reason of its own": `503
 * instagram_unavailable`, nothing changed (routes-final § 1.9, K4).
 */
const UNAVAILABLE_GROUPS: ReadonlySet<string> = new Set([
  'never_connected',
  'no_answer',
  'try_later',
  'too_fast',
  'app_limit',
]);

/** Route 176's save once Meta took the reply — tried twice, as route 165's team reply. */
const REPLY_SETTLE_ATTEMPTS = 2;

/**
 * The answer after which Meta may have acted (a time-out, a cut connection, an answer we cannot
 * read): a reply is never sent twice — route 176 answers `200` (the idempotency key replays it).
 */
const MAYBE_DELIVERED_GROUPS: ReadonlySet<string> = new Set(['no_answer']);

/**
 * `404 instagram_comment_not_found` (routes-final § 1.9).
 *
 * @remarks
 * Notes: not this account's comment, deleted, or gone on Instagram (then marked deleted first).
 */
export function instagramCommentNotFoundError(): NotFoundError {
  return new NotFoundError('Instagram comment').withReason('instagram_comment_not_found');
}

/**
 * The Meta calls of the comment inbox — replaceable in tests.
 *
 * @remarks
 * Notes: the client's own calls by default; each goes through `metaGraphCircuit` there.
 */
export interface InstagramCommentMetaClient {
  reply: typeof replyToInstagramComment;
  hide: typeof hideInstagramComment;
  unhide: typeof unhideInstagramComment;
  delete: typeof deleteInstagramComment;
}

/**
 * The services the comment service reads (wired in the app container).
 *
 * @remarks
 * Notes: the send core's access and break services — a team write uses their guards (K4) but no
 * lane and no month count.
 */
export interface InstagramCommentServiceDependencies {
  organizationService: Pick<
    OrganizationService,
    | 'requireOrganizationByPublicId'
    | 'resolveUserInternalIdByPublicId'
    | 'resolveUserPublicIdsByInternalIds'
  >;
  sendAccessService: Pick<
    InstagramSendAccessService,
    'readSendAccess' | 'readSendPace' | 'buildUsageRecorder'
  >;
  breakPort: InstagramSendBreakPort;
  metaClient?: InstagramCommentMetaClient | undefined;
}

/**
 * What a write did — the controller audits only a change.
 *
 * @remarks
 * Notes: `changed` is `false` for a repeat (no Meta call) and for a reply Meta may have taken.
 */
export interface InstagramCommentWriteResult {
  comment: InstagramCommentOutput;
  /** `false` when the comment already was in that state (no Meta call). */
  changed: boolean;
}

/** How one write calls Meta and what it then saves on the row. */
interface CommentWrite {
  channel: InstagramOutgoingMessageChannel;
  /** Route 176: a maybe-sent answer is `200` and Meta refusing the text is `400`. */
  isReply?: boolean;
  call: (options: MetaCallOptions) => Promise<unknown>;
}

/** What every comment call to Meta takes. */
interface MetaCallOptions {
  encryptedAccessToken: string;
  instagramCommentId: string;
  requestId: string;
  recordUsage: ReturnType<InstagramSendAccessService['buildUsageRecorder']>;
}

/** The row change a write saves once Meta answered. */
type CommentChange = Parameters<InstagramCommentRepository['update']>[0]['change'];

/** A Meta call's outcome: done, the comment gone on Instagram, maybe done, or a route error. */
type MetaCallOutcome =
  | { kind: 'done' }
  | { kind: 'gone' }
  | { kind: 'maybe' }
  | { kind: 'error'; error: Error };

/**
 * The comment inbox (feat-instagram-engage routes-final § 1 — ROUTE row R3): the list (175) and the
 * team's reply, hide, unhide and delete (176–179), each calling Meta directly, gated (K4).
 *
 * @remarks
 * - **Algorithm:** a read checks the team organization and the account
 *   (`findAccountReadAccess`), then reads one keyset page in one unit. A write checks the team
 *   organization (a personal one `422`), the account (`404`), the comment (`404`) and its state (a
 *   repeat answers `200` with no Meta call), then the send access (`409
 *   instagram_not_connected`) and the usage pace (`503 instagram_unavailable` with `Retry-After`),
 *   calls Meta, and saves the row only once Meta answered.
 * - **Failure modes:** Meta's `190` breaks the connection, `account_not_shared` the account (both
 *   `409 instagram_not_connected`); a gone comment is marked deleted (`404` on 176–178, `204` on
 *   179); Meta down or busy `503`; Meta refusing the reply's text `400` (field `text`); any other
 *   refusal `503` — nothing changed.
 * - **Side effects:** Meta's reply, hide, unhide or delete; the row's reply, hide or delete state.
 * - **Notes:** a reply Meta may have taken (`no_answer`) answers `200` with the row unchanged — the
 *   idempotency key replays it, so it is never sent twice. Comment text never reaches a log (K2).
 *   The automation's hide reaches the row through {@link InstagramCommentService.recordAutomationHide}
 *   (no Meta call: the sender already hid it), so route 178 then unhides it on Meta.
 */
export class InstagramCommentService implements InstagramCommentRecorder, ChannelCommentHidePort {
  private readonly metaClient: InstagramCommentMetaClient;

  constructor(private readonly dependencies: InstagramCommentServiceDependencies) {
    this.metaClient = dependencies.metaClient ?? {
      reply: replyToInstagramComment,
      hide: hideInstagramComment,
      unhide: unhideInstagramComment,
      delete: deleteInstagramComment,
    };
  }

  /**
   * One page of the account's live comments, newest first (route 175).
   *
   * @remarks
   * Algorithm: the account's access (`readSendAccess` — team check `404 team_organization_required`, account `404
   * channel_account_not_found`), then one unit: the page and the repliers' `usr_…` ids. Never calls
   * Meta (§ 1.10). Failure modes: as above; a bad cursor `400`. Side effects: none.
   */
  async listComments({
    scope,
    channelAccountPublicId,
    query,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
    query: InstagramCommentListInput;
  }): Promise<InstagramCommentPageOutput> {
    const access = await this.dependencies.sendAccessService.readSendAccess({
      scope,
      channelAccountPublicId,
    });
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const page = await new InstagramCommentRepository().list({
          organizationId: access.channelAccount.organizationId,
          channelAccountId: access.channelAccount.channelAccountId,
          instagramMediaId: query.mediaId,
          answered: query.answered,
          limit: query.limit,
          after: query.after,
        });
        return { ...page, items: await this.serializeRows(page.items) };
      },
    });
  }

  /**
   * Replies publicly under the comment (route 176) and marks it answered by the team.
   *
   * @remarks
   * Algorithm: the write guards (class remarks), Meta's `POST /{comment_id}/replies`, then
   * `reply_state` `team`, `replied_at` and the replying user. Failure modes: class remarks; a
   * maybe-sent reply answers `200` with the row unchanged. Side effects: Meta's reply, the row.
   */
  async replyToComment({
    caller,
    target,
    input,
  }: {
    caller: InstagramCommentCaller;
    target: InstagramCommentTarget;
    input: InstagramCommentReplyInput;
  }): Promise<InstagramCommentWriteResult> {
    const repliedByUserId =
      await this.dependencies.organizationService.resolveUserInternalIdByPublicId(
        caller.userPublicId ?? undefined,
      );
    return this.write({
      caller,
      target,
      isAlreadyDone: () => false,
      write: {
        channel: 'comment_reply',
        isReply: true,
        call: (options) => this.metaClient.reply({ ...options, text: input.text }),
      },
      change: () => ({
        reply_state: 'team',
        replied_at: new Date(),
        replied_by_user_id: repliedByUserId,
      }),
    });
  }

  /**
   * Hides the comment on Instagram (route 177); a hidden one answers `200` unchanged.
   *
   * @remarks
   * Algorithm: the write guards, Meta's `hide=true`, then `is_hidden` and `hidden_at`. Failure
   * modes: class remarks. Side effects: Meta's hide, the row.
   */
  async hideComment({
    caller,
    target,
  }: {
    caller: InstagramCommentCaller;
    target: InstagramCommentTarget;
  }): Promise<InstagramCommentWriteResult> {
    return this.write({
      caller,
      target,
      isAlreadyDone: (comment) => comment.is_hidden,
      write: { channel: 'comment_hide', call: (options) => this.metaClient.hide(options) },
      change: () => ({ is_hidden: true, hidden_at: new Date() }),
    });
  }

  /**
   * Shows the hidden comment again (route 178); a shown one answers `200` unchanged.
   *
   * @remarks
   * Algorithm: the write guards, Meta's `hide=false`, then `is_hidden` false. Failure modes: class
   * remarks. Side effects: Meta's unhide, the row.
   */
  async unhideComment({
    caller,
    target,
  }: {
    caller: InstagramCommentCaller;
    target: InstagramCommentTarget;
  }): Promise<InstagramCommentWriteResult> {
    return this.write({
      caller,
      target,
      isAlreadyDone: (comment) => !comment.is_hidden,
      write: { channel: 'comment_hide', call: (options) => this.metaClient.unhide(options) },
      change: () => ({ is_hidden: false, hidden_at: null }),
    });
  }

  /**
   * Deletes the comment on Instagram, then soft-deletes it here (route 179, IC4).
   *
   * @remarks
   * Algorithm: the write guards, Meta's `DELETE /{comment_id}`, then `deleted_at`. A comment Meta
   * already deleted is marked deleted too (the route answers `204`). Failure modes: class remarks.
   * Side effects: Meta's delete, the row.
   */
  async deleteComment({
    caller,
    target,
  }: {
    caller: InstagramCommentCaller;
    target: InstagramCommentTarget;
  }): Promise<void> {
    await this.write({
      caller,
      target,
      isAlreadyDone: () => false,
      write: { channel: 'comment_reply', call: (options) => this.metaClient.delete(options) },
      change: () => ({ deleted_at: new Date() }),
      goneIsDone: true,
    });
  }

  /**
   * Stores one webhook comment once per Meta comment id per account (IC1, WC-1) — matched by an
   * automation or not, a reply under a comment too (`parent_instagram_comment_id`).
   *
   * @remarks
   * Algorithm: one insert-once in the event's own transaction (after her contact); the text is cut
   * to 2,200 characters. Failure modes: a database error fails the event's transaction (the event is
   * tried again). Side effects: one `app.instagram_comments` row. `true` when this call stored it.
   */
  async recordWebhookComment(input: InstagramWebhookCommentInput): Promise<boolean> {
    return createWorkerInstagramCommentRepository(input.databaseHandle).insertOnce({
      public_id: generatePublicId('instagramComment'),
      organization_id: input.organizationId,
      channel_account_id: input.channelAccountId,
      instagram_media_id: input.instagramMediaId,
      instagram_comment_id: input.instagramCommentId,
      parent_instagram_comment_id: input.parentInstagramCommentId,
      contact_id: input.contactId,
      commenter_username: input.username,
      commenter_instagram_user_id: input.commenterInstagramUserId,
      text:
        input.text === null
          ? null
          : [...input.text].slice(0, INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS).join(''),
      commented_at: input.commentedAt,
    });
  }

  /**
   * The automation hid this comment (fix-instagram-automation-test-run IA1 — Instagram's
   * `ChannelCommentHidePort`, the run engine's AR6): the account's live comment with Meta's comment
   * id (`commentId`) is marked hidden at `hiddenAt`, in the caller's unit — so the list shows it
   * hidden and route 178 unhides it on Meta like any hidden comment.
   *
   * @remarks
   * Algorithm: one guarded update by organization, channel account and Meta's comment id (a still
   * shown, live comment). Failure modes: a database error fails the caller's unit. Side effects: the
   * row's `is_hidden`, `hidden_at` and `updated_at`. Notes: a comment not in the inbox (its month
   * part dropped after 90 days, or never stored) or already hidden (the team's `hidden_at` kept)
   * changes nothing — answers `false`; no Meta call (the sender made it).
   */
  async recordAutomationHide(input: ChannelAutomationHideInput): Promise<boolean> {
    return createWorkerInstagramCommentRepository(
      input.databaseHandle,
    ).markHiddenByInstagramCommentId({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      instagramCommentId: input.commentId,
      hiddenAt: input.hiddenAt,
    });
  }

  /** The shared write (class remarks): guards, one Meta call, the row saved once Meta answered. */
  private async write({
    caller,
    target,
    isAlreadyDone,
    write,
    change,
    goneIsDone = false,
  }: {
    caller: InstagramCommentCaller;
    target: InstagramCommentTarget;
    isAlreadyDone: (comment: InstagramCommentViewRow) => boolean;
    write: CommentWrite;
    change: () => CommentChange;
    /** Delete only: a comment gone on Instagram is the wanted state. */
    goneIsDone?: boolean;
  }): Promise<InstagramCommentWriteResult> {
    const { scope } = caller;
    const organization = await withAppDatabaseContext({
      scope,
      callback: () =>
        this.dependencies.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        ),
    });
    assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
    const access = await this.dependencies.sendAccessService.readSendAccess({
      scope,
      channelAccountPublicId: target.channelAccountPublicId,
    });
    const comment = await this.readLiveComment({ scope, access, target });
    if (isAlreadyDone(comment)) {
      return {
        comment: withoutMediaThumbnail(await this.serializeOne({ scope, row: comment })),
        changed: false,
      };
    }
    const encryptedAccessToken = await this.readGuardedToken({ scope, access });
    const outcome = await this.callMeta({
      scope,
      access,
      write,
      options: {
        encryptedAccessToken,
        instagramCommentId: comment.instagram_comment_id,
        requestId: caller.requestId,
        recordUsage: this.dependencies.sendAccessService.buildUsageRecorder({ scope, access }),
      },
    });
    if (outcome.kind === 'error') throw outcome.error;
    if (outcome.kind === 'maybe') {
      return { comment: await this.answerUnchanged({ scope, comment }), changed: false };
    }
    if (write.isReply === true) {
      // Meta holds the reply: never an error from here on — a `5xx` frees the idempotency key and a
      // retry would post the reply twice (as route 165's team reply).
      return this.settleReply({ caller, access, target, comment, change: change() });
    }
    const saved = await this.saveAndReadBack({
      scope,
      access,
      target,
      comment,
      change: outcome.kind === 'gone' ? { deleted_at: new Date() } : change(),
    });
    if (outcome.kind === 'gone' && !goneIsDone) throw instagramCommentNotFoundError();
    if (saved === null) {
      // Deleted (route 179): the controller answers `204` and reads nothing.
      return {
        comment: withoutMediaThumbnail(
          serializeInstagramComment({ ...comment, replied_by_user_public_id: null }),
        ),
        changed: true,
      };
    }
    return {
      comment: withoutMediaThumbnail(await this.serializeOne({ scope, row: saved })),
      changed: true,
    };
  }

  /** The row's change saved once Meta answered, then the row read back (`null` once deleted). */
  private async saveAndReadBack({
    scope,
    access,
    target,
    comment,
    change,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    target: InstagramCommentTarget;
    comment: InstagramCommentViewRow;
    change: CommentChange;
  }): Promise<InstagramCommentViewRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const repository = new InstagramCommentRepository();
        await repository.update({
          organizationId: access.channelAccount.organizationId,
          comment,
          change,
        });
        return repository.findLiveViewByPublicId({
          organizationId: access.channelAccount.organizationId,
          channelAccountId: access.channelAccount.channelAccountId,
          commentPublicId: target.commentPublicId,
        });
      },
    });
  }

  /**
   * Route 176 once Meta took the reply: the reply saved (tried {@link REPLY_SETTLE_ATTEMPTS} times)
   * and read back; a database failure is logged (ids only, K2) and answered `200` with the comment
   * as it was plus the reply's state — never an error, so the key replays it and the reply is never
   * posted twice.
   */
  private async settleReply({
    caller,
    access,
    target,
    comment,
    change,
  }: {
    caller: InstagramCommentCaller;
    access: InstagramSendAccess;
    target: InstagramCommentTarget;
    comment: InstagramCommentViewRow;
    change: CommentChange;
  }): Promise<InstagramCommentWriteResult> {
    const { scope } = caller;
    for (let attempt = 1; attempt <= REPLY_SETTLE_ATTEMPTS; attempt += 1) {
      try {
        const saved = await this.saveAndReadBack({ scope, access, target, comment, change });
        if (saved !== null) {
          return {
            comment: withoutMediaThumbnail(await this.serializeOne({ scope, row: saved })),
            changed: true,
          };
        }
        break;
      } catch (error) {
        logger.error(
          {
            organizationPublicId: scope.organizationPublicId,
            channelAccountPublicId: target.channelAccountPublicId,
            instagramCommentPublicId: target.commentPublicId,
            requestId: caller.requestId,
            attempt,
            errorName: (error as Error | null)?.name,
          },
          'app.instagram_comment.reply_settle_failed',
        );
      }
    }
    return {
      comment: withoutMediaThumbnail(
        serializeInstagramComment({
          ...comment,
          reply_state: 'team',
          replied_at: change.replied_at ?? comment.replied_at,
          replied_by_user_public_id: caller.userPublicId,
        }),
      ),
      changed: true,
    };
  }

  /**
   * The comment as it is, for an answer that changed nothing (a repeat, a maybe-sent reply): read
   * with its replier's id, else — the read failing — without it (never an error after a Meta call).
   */
  private async answerUnchanged({
    scope,
    comment,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    comment: InstagramCommentViewRow;
  }): Promise<InstagramCommentOutput> {
    try {
      return withoutMediaThumbnail(await this.serializeOne({ scope, row: comment }));
    } catch (error) {
      logger.error(
        {
          organizationPublicId: scope.organizationPublicId,
          errorName: (error as Error | null)?.name,
        },
        'app.instagram_comment.answer_read_failed',
      );
      return withoutMediaThumbnail(
        serializeInstagramComment({ ...comment, replied_by_user_public_id: null }),
      );
    }
  }

  /** This account's live comment by its `igco_…` id, else `404 instagram_comment_not_found`. */
  private async readLiveComment({
    scope,
    access,
    target,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    target: InstagramCommentTarget;
  }): Promise<InstagramCommentViewRow> {
    const comment = await withAppDatabaseContext({
      scope,
      callback: () =>
        new InstagramCommentRepository().findLiveViewByPublicId({
          organizationId: access.channelAccount.organizationId,
          channelAccountId: access.channelAccount.channelAccountId,
          commentPublicId: target.commentPublicId,
        }),
    });
    if (comment === null) throw instagramCommentNotFoundError();
    return comment;
  }

  /** The token after K4's guards: not sendable `409`, Meta's usage wait `503` with `Retry-After`. */
  private async readGuardedToken({
    scope,
    access,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
  }): Promise<string> {
    if (!access.isSendable || access.encryptedAccessToken === null) {
      throw instagramNotConnectedConflictError();
    }
    const pace = await this.dependencies.sendAccessService.readSendPace({ scope, access });
    if (pace.pace === 'wait') {
      throw instagramUnavailableError(
        pace.waitUntil === null
          ? undefined
          : Math.max(1, Math.ceil((pace.waitUntil.getTime() - Date.now()) / 1000)),
      );
    }
    return access.encryptedAccessToken;
  }

  /**
   * One Meta call and its reading (SN5's groups): a `190` breaks the connection and
   * `account_not_shared` the account (both `409`), `access_off` `409`; a gone comment `gone`; a
   * maybe-sent reply `maybe`; Meta refusing the reply's text `400`; anything else `503`.
   */
  private async callMeta({
    scope,
    access,
    write,
    options,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    write: CommentWrite;
    options: MetaCallOptions;
  }): Promise<MetaCallOutcome> {
    try {
      await write.call(options);
      return { kind: 'done' };
    } catch (error) {
      const reading = classifyInstagramSendError({ error, channel: write.channel });
      const broken = await this.readBrokenOutcome({ scope, access, error, reading, options });
      if (broken !== null) return broken;
      if (reading.group === 'comment_gone') return { kind: 'gone' };
      if (write.isReply === true) {
        const replyOutcome = readReplyOutcome(reading);
        if (replyOutcome !== null) return replyOutcome;
      }
      return unavailable(
        UNAVAILABLE_GROUPS.has(reading.group) ? reading.retryAfterMilliseconds : null,
      );
    }
  }

  /**
   * The `409` readings of a Meta refusal: a `190` breaks the connection, `account_not_shared` the
   * account, `access_off` breaks nothing; `null` for any other reading.
   */
  private async readBrokenOutcome({
    scope,
    access,
    error,
    reading,
    options,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    error: unknown;
    reading: InstagramSendErrorReading;
    options: MetaCallOptions;
  }): Promise<MetaCallOutcome | null> {
    if (reading.group === 'login_expired') {
      await this.dependencies.breakPort.markConnectionBroken({
        scope,
        channelConnection: access.channelConnection,
        lastCheckError: describeMetaGraphError(error),
        requestId: options.requestId,
      });
      return { kind: 'error', error: instagramNotConnectedConflictError() };
    }
    if (reading.group === 'account_not_shared') {
      await this.dependencies.breakPort.markAccountBroken({
        scope,
        ...access.channelAccount,
        requestId: options.requestId,
        stopReason: 'account_not_shared',
      });
      return { kind: 'error', error: instagramNotConnectedConflictError() };
    }
    if (reading.group === 'access_off') {
      return { kind: 'error', error: instagramNotConnectedConflictError() };
    }
    return null;
  }

  /** One row serialized with its replier's `usr_…` id, in its own unit. */
  private async serializeOne({
    scope,
    row,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    row: InstagramCommentViewRow;
  }): Promise<InstagramCommentOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const [output] = await this.serializeRows([row]);
        return output as InstagramCommentOutput;
      },
    });
  }

  /** Rows serialized with their repliers' `usr_…` ids — one resolver call (never a join on `auth.users`). */
  private async serializeRows(
    rows: readonly InstagramCommentViewRow[],
  ): Promise<InstagramCommentOutput[]> {
    const userIds = [
      ...new Set(
        rows
          .map((row) => row.replied_by_user_id)
          .filter((userId): userId is number => userId !== null),
      ),
    ];
    const userPublicIds =
      userIds.length === 0
        ? new Map<number, string>()
        : await this.dependencies.organizationService.resolveUserPublicIdsByInternalIds(userIds);
    return rows.map((row) =>
      serializeInstagramComment({
        ...row,
        replied_by_user_public_id:
          row.replied_by_user_id === null
            ? null
            : (userPublicIds.get(row.replied_by_user_id) ?? null),
      }),
    );
  }
}

/**
 * A reply's own readings of a Meta refusal: no answer is `maybe` (Meta may have taken it), refused
 * text `400 text`; `null` for any other reading.
 */
function readReplyOutcome(reading: InstagramSendErrorReading): MetaCallOutcome | null {
  if (MAYBE_DELIVERED_GROUPS.has(reading.group)) return { kind: 'maybe' };
  if (reading.group !== 'bad_text') return null;
  return {
    kind: 'error',
    error: fieldValidationError({
      field: 'text',
      messageKey: 'errors:validation.instagramCommentText',
      messageParams: { characters: INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS },
    }),
  };
}

/** `503 instagram_unavailable` as a call outcome, with Meta's wait when it named one. */
function unavailable(retryAfterMilliseconds: number | null): MetaCallOutcome {
  return {
    kind: 'error',
    error: instagramUnavailableError(
      retryAfterMilliseconds === null
        ? undefined
        : Math.max(1, Math.ceil(retryAfterMilliseconds / 1000)),
    ),
  };
}
