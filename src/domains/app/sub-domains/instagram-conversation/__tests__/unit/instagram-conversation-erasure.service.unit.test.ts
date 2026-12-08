import { describe, expect, it, vi } from 'vitest';
import type { InstagramConversationErasureRepository } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-erasure.repository.js';
import { InstagramConversationErasureService } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-erasure.service.js';

/**
 * The team inbox's erase (feat-instagram-inbox CV11, I-D6, ROUTE row R13) without a database: the
 * copied files are read before the delete (the messages go with it), then tombstoned.
 */
describe('InstagramConversationErasureService (no database)', () => {
  function build() {
    const calls: string[] = [];
    const repository = {
      listCopiedUploadPublicIds: vi.fn(async () => {
        calls.push('list');
        return ['upl_aaaaaaaaaaaaaaaaaaaaa'];
      }),
      deleteForContact: vi.fn(async () => {
        calls.push('deleteContact');
        return 1;
      }),
      deleteForChannelAccount: vi.fn(async () => {
        calls.push('deleteAccount');
        return 4;
      }),
    };
    const fileEraser = vi.fn(async () => {
      calls.push('files');
      return 1;
    });
    const service = new InstagramConversationErasureService(
      fileEraser,
      repository as unknown as InstagramConversationErasureRepository,
    );
    return { calls, repository, fileEraser, service };
  }

  it("erases a contact's conversation, then tombstones its copied files", async () => {
    const { calls, repository, fileEraser, service } = build();
    await service.eraseContactConversation({
      organizationId: 7,
      contactId: 9,
      instagramUserId: '17841400000000001',
    });
    expect(calls).toEqual(['list', 'deleteContact', 'files']);
    expect(repository.listCopiedUploadPublicIds).toHaveBeenCalledWith({
      organizationId: 7,
      by: { contactId: 9 },
    });
    expect(fileEraser).toHaveBeenCalledWith({
      organizationInternalId: 7,
      uploadPublicIds: ['upl_aaaaaaaaaaaaaaaaaaaaa'],
    });
  });

  it("erases an account's conversations and answers how many", async () => {
    const { calls, repository, service } = build();
    await expect(
      service.eraseChannelAccountConversations({ organizationId: 7, channelAccountId: 20 }),
    ).resolves.toBe(4);
    expect(calls).toEqual(['list', 'deleteAccount', 'files']);
    expect(repository.deleteForChannelAccount).toHaveBeenCalledWith({
      organizationId: 7,
      channelAccountId: 20,
    });
  });
});
