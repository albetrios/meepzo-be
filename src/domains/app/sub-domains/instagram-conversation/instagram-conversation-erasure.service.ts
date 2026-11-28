import type { ContactErasureStepInput } from '@/domains/app/sub-domains/contact/contact.types.js';
import { InstagramConversationErasureRepository } from './instagram-conversation-erasure.repository.js';

/**
 * The upload domain's tombstone of the copied DM files (feat-instagram-inbox CV11) — the container
 * fills it from `UploadService.tombstoneInstagramInboundFiles`; runs inside the erase's unit.
 *
 * @remarks
 * Algorithm: the implementer tombstones the organization's `instagram-inbound-media` uploads among
 * the ids. Failure modes: its database error rolls the erase back. Side effects: `deleted_at` on the
 * uploads. Notes: answers how many were tombstoned.
 */
export type InstagramConversationFileEraser = (input: {
  organizationInternalId: number;
  uploadPublicIds: readonly string[];
}) => Promise<number>;

/**
 * The part of the upload service the team inbox's erase reads (feat-instagram-inbox CV11) — the app
 * container is given the upload service as its message-file port, which carries it.
 *
 * @remarks
 * Algorithm: a value shape. Failure modes: none. Side effects: none. Notes: absent in a unit test of
 * the container — the erase then tombstones nothing.
 */
export interface InstagramConversationFilePort {
  tombstoneInstagramInboundFiles: InstagramConversationFileEraser;
}

/**
 * The team inbox's erase (feat-instagram-inbox CV11, I-D6, ROUTE row R13): a contact's conversation
 * (the contact erase's step) and an account's conversations (Meta's data deletion, the organization
 * delete) — the conversations, their messages and notes, and the copied files.
 *
 * @remarks
 * - **Algorithm:** inside the caller's unit of work — the copied files' upload ids read first (the
 *   messages go with the delete), the conversations deleted (messages and notes cascade), then the
 *   files tombstoned through the upload domain's port.
 * - **Failure modes:** a database error rolls the whole erase back (her text never stays behind
 *   alone).
 * - **Side effects:** conversation, message and note rows deleted; the copied uploads tombstoned
 *   (their storage objects go with the tombstone retention).
 * - **Notes:** no message text is read or logged (K2).
 */
export class InstagramConversationErasureService {
  constructor(
    private readonly fileEraser: InstagramConversationFileEraser,
    private readonly repository: InstagramConversationErasureRepository = new InstagramConversationErasureRepository(),
  ) {}

  /**
   * The contact erase's step (CV11, `ContactErasureStep`): her conversation, its messages, notes
   * and copied files.
   *
   * @remarks
   * Algorithm: as the class says, keyed by her contact. Failure modes: propagates. Side effects:
   * her rows and files.
   */
  async eraseContactConversation({
    organizationId,
    contactId,
  }: ContactErasureStepInput): Promise<void> {
    const uploadPublicIds = await this.repository.listCopiedUploadPublicIds({
      organizationId,
      by: { contactId },
    });
    await this.repository.deleteForContact({ organizationId, contactId });
    await this.fileEraser({ organizationInternalId: organizationId, uploadPublicIds });
  }

  /**
   * Every conversation of one account (Meta's data deletion — I-D6 — and the organization delete),
   * with their messages, notes and copied files. Answers how many conversations were deleted.
   *
   * @remarks
   * Algorithm: as the class says, keyed by the account. Failure modes: propagates. Side effects:
   * the account's rows and files.
   */
  async eraseChannelAccountConversations({
    organizationId,
    channelAccountId,
  }: {
    organizationId: number;
    channelAccountId: number;
  }): Promise<number> {
    const uploadPublicIds = await this.repository.listCopiedUploadPublicIds({
      organizationId,
      by: { channelAccountId },
    });
    const deletedCount = await this.repository.deleteForChannelAccount({
      organizationId,
      channelAccountId,
    });
    await this.fileEraser({ organizationInternalId: organizationId, uploadPublicIds });
    return deletedCount;
  }
}
