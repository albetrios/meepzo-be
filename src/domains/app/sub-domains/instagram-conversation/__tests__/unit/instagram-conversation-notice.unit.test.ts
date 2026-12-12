import { beforeEach, describe, expect, it, vi } from 'vitest';

const { notifyMock, findSubjectMock, listClosingWindowsMock, retentionReadMock, savepointMock } =
  vi.hoisted(() => ({
    notifyMock: vi.fn(),
    findSubjectMock: vi.fn(),
    listClosingWindowsMock: vi.fn(),
    retentionReadMock: vi.fn(),
    savepointMock: vi.fn(),
  }));

// The notice runs in a savepoint of the intake's transaction (the inbox pre-merge review).
vi.mock('@/infrastructure/database/transaction.js', () => ({
  withSavepoint: (callback: () => Promise<unknown>) => {
    savepointMock();
    return callback();
  },
}));

// The window check's unit of work runs its callback directly (no database in this suite).
vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/infrastructure/database/contexts/database-context.js')
  >()),
  withAppDatabaseContext: ({ callback }: { callback: (handle: unknown) => unknown }) =>
    callback({}),
}));

vi.mock('@/domains/notify/sub-domains/notification/notification-notice.service.js', () => ({
  notifyOrganizationKind: (...arguments_: unknown[]) => notifyMock(...arguments_),
}));

vi.mock(
  '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-notice.repository.js',
  () => ({
    InstagramConversationNoticeRepository: class {
      findSubject(...arguments_: unknown[]) {
        return findSubjectMock(...arguments_);
      }
      listClosingWindows(...arguments_: unknown[]) {
        return listClosingWindowsMock(...arguments_);
      }
    },
    createRetentionInstagramConversationNoticeRepository: () => ({
      listOrganizationsWithClosingWindows: (...arguments_: unknown[]) =>
        retentionReadMock(...arguments_),
    }),
  }),
);

vi.mock('@/infrastructure/queue/worker-runtime/worker-processor.util.js', () => ({
  runGlobalRetentionWorkerJob: (processor: (handle: unknown) => unknown) => processor({}),
}));

import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  CONTACT_AD_CHAT_WINDOW_MS,
  CONTACT_CHAT_WINDOW_MS,
} from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  InstagramConversationNoticeService,
  instagramConversationClosingWindowLookback,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-notice.service.js';
import { runInstagramConversationWindowCheckJob } from '@/domains/app/sub-domains/instagram-conversation/workers/instagram-conversation-window-check.processor.js';

const NOW = new Date('2026-11-27T12:00:00.000Z');
const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa' });

/**
 * The team inbox's notices (feat-instagram-inbox CV10, ROUTE row R12): the check's lookback, the
 * new-message notice's copy, key and recipients' subject, and the window check's budget and
 * failure handling.
 */
describe('Instagram conversation notices (R12)', () => {
  beforeEach(() => {
    notifyMock.mockReset();
    findSubjectMock.mockReset();
    listClosingWindowsMock.mockReset();
    retentionReadMock.mockReset();
    savepointMock.mockReset();
    notifyMock.mockResolvedValue({
      createdCount: 1,
      failedCount: 0,
      deduplicated: false,
      recipientCount: 1,
    });
  });

  it('looks back the longer window — 7 days of the ad window (fix-automation-leftovers L-D7)', () => {
    expect(instagramConversationClosingWindowLookback(NOW).getTime()).toBe(
      NOW.getTime() - CONTACT_AD_CHAT_WINDOW_MS,
    );
  });

  it('keys a 24-hour window by her last DM, as before, and tells its end (AC-3)', async () => {
    const lastDirectMessageAt = new Date(NOW.getTime() - CONTACT_CHAT_WINDOW_MS + 60 * 60_000);
    listClosingWindowsMock.mockResolvedValue([
      {
        public_id: 'igcv_aaaaaaaaaaaaaaaaaaaaa',
        holder_user_id: 7,
        contact_username: 'mia',
        last_direct_message_received_at: lastDirectMessageAt,
        ad_conversation_started_at: null,
      },
    ]);
    const told = await new InstagramConversationNoticeService().tellClosingWindows({
      scope,
      now: NOW,
    });
    expect(told).toEqual({ checkedCount: 1, notifiedCount: 1 });
    expect(listClosingWindowsMock).toHaveBeenCalledWith(expect.objectContaining({ at: NOW }));
    expect(notifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'instagram.conversation_window_closing',
        dedupeKey: `instagram-conversation-window-closing:igcv_aaaaaaaaaaaaaaaaaaaaa:${lastDirectMessageAt.toISOString()}`,
        data: {
          instagram_conversation_id: 'igcv_aaaaaaaaaaaaaaaaaaaaa',
          window_ends_at: new Date(
            lastDirectMessageAt.getTime() + CONTACT_CHAT_WINDOW_MS,
          ).toISOString(),
        },
      }),
    );
  });

  it('keys an ad window by its start, the same key every run — told once (AC-1, L-D6)', async () => {
    const adStartedAt = new Date(NOW.getTime() - CONTACT_AD_CHAT_WINDOW_MS + 90 * 60_000);
    listClosingWindowsMock.mockResolvedValue([
      {
        public_id: 'igcv_bbbbbbbbbbbbbbbbbbbbb',
        holder_user_id: 7,
        contact_username: 'mia',
        last_direct_message_received_at: new Date(NOW.getTime() - 3 * 24 * 60 * 60_000),
        ad_conversation_started_at: adStartedAt,
      },
    ]);
    notifyMock
      .mockResolvedValueOnce({
        createdCount: 1,
        failedCount: 0,
        deduplicated: false,
        recipientCount: 1,
      })
      .mockResolvedValueOnce({
        createdCount: 0,
        failedCount: 0,
        deduplicated: true,
        recipientCount: 1,
      });
    const service = new InstagramConversationNoticeService();
    const first = await service.tellClosingWindows({ scope, now: NOW });
    const second = await service.tellClosingWindows({
      scope,
      now: new Date(NOW.getTime() + 5 * 60_000),
    });
    expect([first.notifiedCount, second.notifiedCount]).toEqual([1, 0]);
    const keys = notifyMock.mock.calls.map(
      ([options]) => (options as { dedupeKey: string }).dedupeKey,
    );
    expect(keys).toEqual([
      `instagram-conversation-window-closing:igcv_bbbbbbbbbbbbbbbbbbbbb:${adStartedAt.toISOString()}`,
      `instagram-conversation-window-closing:igcv_bbbbbbbbbbbbbbbbbbbbb:${adStartedAt.toISOString()}`,
    ]);
    expect(notifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          window_ends_at: new Date(adStartedAt.getTime() + CONTACT_AD_CHAT_WINDOW_MS).toISOString(),
        }),
      }),
    );
  });

  it('tells a new message to the holder, keyed by the conversation and its 15-minute slot, naming the username only', async () => {
    findSubjectMock.mockResolvedValue({
      public_id: 'igcv_aaaaaaaaaaaaaaaaaaaaa',
      holder_user_id: 7,
      contact_username: 'mia',
    });
    await new InstagramConversationNoticeService().tellNewMessage({
      scope,
      databaseHandle: {} as RequestScopedPostgresDatabase,
      organizationId: 1,
      conversationId: 2,
      messagePublicId: 'igcm_aaaaaaaaaaaaaaaaaaaaa',
      now: new Date('2026-12-11T10:07:30.000Z'),
    });
    expect(notifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scope,
        type: 'instagram.conversation_new_message',
        copy: { key: 'instagramConversationNewMessage', values: { username: 'mia' } },
        dedupeKey:
          'instagram-conversation-new-message:igcv_aaaaaaaaaaaaaaaaaaaaa:2026-12-11T10:00:00.000Z',
        actionPath: '/inbox/igcv_aaaaaaaaaaaaaaaaaaaaa',
        subjectUserId: 7,
      }),
    );
    // Inside a savepoint: a failed statement there never aborts the inbound write around it.
    expect(savepointMock).toHaveBeenCalledTimes(1);
  });

  it('gives two DMs in one 15-minute slot one key, and the next slot a new one (NT5)', async () => {
    findSubjectMock.mockResolvedValue({
      public_id: 'igcv_aaaaaaaaaaaaaaaaaaaaa',
      holder_user_id: 7,
      contact_username: null,
    });
    const service = new InstagramConversationNoticeService();
    for (const [messagePublicId, at] of [
      ['igcm_aaaaaaaaaaaaaaaaaaaaa', '2026-12-11T10:00:00.000Z'],
      ['igcm_bbbbbbbbbbbbbbbbbbbbb', '2026-12-11T10:14:59.999Z'],
      ['igcm_ccccccccccccccccccccc', '2026-12-11T10:15:00.000Z'],
    ] as const) {
      await service.tellNewMessage({
        scope,
        databaseHandle: {} as RequestScopedPostgresDatabase,
        organizationId: 1,
        conversationId: 2,
        messagePublicId,
        now: new Date(at),
      });
    }
    const keys = notifyMock.mock.calls.map(
      ([options]) => (options as { dedupeKey: string }).dedupeKey,
    );
    expect(keys).toEqual([
      'instagram-conversation-new-message:igcv_aaaaaaaaaaaaaaaaaaaaa:2026-12-11T10:00:00.000Z',
      'instagram-conversation-new-message:igcv_aaaaaaaaaaaaaaaaaaaaa:2026-12-11T10:00:00.000Z',
      'instagram-conversation-new-message:igcv_aaaaaaaaaaaaaaaaaaaaa:2026-12-11T10:15:00.000Z',
    ]);
  });

  it('uses the unnamed copy without a username, and never throws when the notice fails', async () => {
    findSubjectMock.mockResolvedValue({
      public_id: 'igcv_aaaaaaaaaaaaaaaaaaaaa',
      holder_user_id: null,
      contact_username: null,
    });
    notifyMock.mockRejectedValue(new Error('outbox down'));
    await expect(
      new InstagramConversationNoticeService().tellNewMessage({
        scope,
        databaseHandle: {} as RequestScopedPostgresDatabase,
        organizationId: 1,
        conversationId: 2,
        messagePublicId: 'igcm_aaaaaaaaaaaaaaaaaaaaa',
      }),
    ).resolves.toBeUndefined();
    expect(notifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        copy: { key: 'instagramConversationNewMessageUnnamed' },
        subjectUserId: null,
      }),
    );
  });

  it('tells nothing when the conversation is gone', async () => {
    findSubjectMock.mockResolvedValue(null);
    await new InstagramConversationNoticeService().tellNewMessage({
      scope,
      databaseHandle: {} as RequestScopedPostgresDatabase,
      organizationId: 1,
      conversationId: 2,
      messagePublicId: 'igcm_aaaaaaaaaaaaaaaaaaaaa',
    });
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it('checks each organization in its own scope; one failing is counted and the rest go on', async () => {
    retentionReadMock.mockResolvedValue(['org_aaaaaaaaaaaaaaaaaaaaa', 'org_bbbbbbbbbbbbbbbbbbbbb']);
    const tellClosingWindows = vi
      .fn()
      .mockResolvedValueOnce({ checkedCount: 2, notifiedCount: 1 })
      .mockRejectedValueOnce(new Error('database down'));
    const result = await runInstagramConversationWindowCheckJob({
      notice: { tellClosingWindows },
      now: NOW,
    });
    expect(result).toEqual({
      organizationCount: 2,
      checkedCount: 2,
      notifiedCount: 1,
      failedCount: 1,
      isBudgetSpent: false,
    });
    expect(tellClosingWindows).toHaveBeenNthCalledWith(1, {
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa' }),
      now: NOW,
    });
    expect(retentionReadMock).toHaveBeenCalledWith({
      startedAfter: new Date(NOW.getTime() - CONTACT_AD_CHAT_WINDOW_MS),
    });
  });

  it('stops when the budget is spent; the rest waits for the next run', async () => {
    retentionReadMock.mockResolvedValue(['org_aaaaaaaaaaaaaaaaaaaaa']);
    const tellClosingWindows = vi.fn();
    const result = await runInstagramConversationWindowCheckJob({
      notice: { tellClosingWindows },
      now: NOW,
      budgetMilliseconds: -1,
    });
    expect(result.isBudgetSpent).toBe(true);
    expect(tellClosingWindows).not.toHaveBeenCalled();
  });
});
