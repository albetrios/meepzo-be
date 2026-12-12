import { describe, expect, it } from 'vitest';
import {
  decideAutomationHealth,
  decidePresentHealthProblems,
  isDeliveryKind,
  permissionsNeededBy,
} from '@/domains/app/sub-domains/health-problem/health-problem-evaluation.util.js';
import type { HealthAutomationFacts } from '@/domains/app/sub-domains/health-problem/health-problem.repository.js';

const NOW = new Date('2026-12-01T10:00:00.000Z');

/** One live automation's facts; every number zero unless overridden. */
function automation(overrides: Partial<HealthAutomationFacts> = {}): HealthAutomationFacts {
  return {
    id: 1,
    name: 'Price list',
    channelAccountId: 10,
    triggerType: 'comment',
    healthStatus: null,
    healthReason: null,
    healthSince: null,
    lastDeliveredAt: null,
    lastFailedAt: null,
    settledCount: 0,
    failedCount: 0,
    sentCount: 0,
    runCount: 0,
    newestSentAt: null,
    newestFailedAt: null,
    targetInstagramMediaId: null,
    targetUnavailableAt: null,
    ...overrides,
  };
}

/** The kinds the facts show. */
function kindsOf(input: Parameters<typeof decidePresentHealthProblems>[0]): string[] {
  return decidePresentHealthProblems(input).map((problem) => problem.key.kind);
}

/**
 * The health evaluation's pure rules (feat-automation-health routes-final § 2, HP3, HP4): the
 * thresholds, the outage skip, the connection and account problems, and the deciding reason.
 */
describe('health evaluation rules', () => {
  const none = { connections: [], accounts: [], isMetaDown: false, now: NOW };

  it('opens delivery_failing at 20 settled with 25 % failed — not below either', () => {
    expect(
      kindsOf({
        ...none,
        automations: [automation({ settledCount: 20, failedCount: 5, sentCount: 15 })],
      }),
    ).toEqual(['delivery_failing']);
    expect(
      kindsOf({
        ...none,
        automations: [automation({ settledCount: 19, failedCount: 10, sentCount: 9 })],
      }),
    ).toEqual([]);
    expect(
      kindsOf({
        ...none,
        automations: [automation({ settledCount: 20, failedCount: 4, sentCount: 16 })],
      }),
    ).toEqual([]);
  });

  it('opens delivery_stopped when runs started but nothing was sent', () => {
    expect(kindsOf({ ...none, automations: [automation({ runCount: 3, sentCount: 0 })] })).toEqual([
      'delivery_stopped',
    ]);
    expect(kindsOf({ ...none, automations: [automation({ runCount: 3, sentCount: 1 })] })).toEqual(
      [],
    );
  });

  it('opens no delivery problem while Meta is down for every account (§ 2.10)', () => {
    expect(
      kindsOf({ ...none, isMetaDown: true, automations: [automation({ runCount: 3 })] }),
    ).toEqual([]);
  });

  it("reads a connection's token, its end and its permissions", () => {
    const base = {
      id: 5,
      status: 'connected',
      scopes: ['instagram_basic', 'instagram_manage_messages', 'instagram_manage_comments'],
      tokenExpiresAt: null,
    };
    const kinds = kindsOf({
      ...none,
      automations: [],
      connections: [
        { ...base, status: 'error' },
        { ...base, id: 6, tokenExpiresAt: new Date('2026-12-05T00:00:00.000Z') },
        { ...base, id: 7, scopes: ['instagram_basic'] },
        { ...base, id: 8, tokenExpiresAt: new Date('2027-02-01T00:00:00.000Z') },
      ],
    });
    expect(kinds).toEqual(['token_expired', 'token_expiring', 'permission_missing']);
  });

  it("reads an account's broken connection, refused insights and missing webhooks", () => {
    const problems = decidePresentHealthProblems({
      ...none,
      automations: [],
      accounts: [
        {
          id: 10,
          channelConnectionId: 5,
          connectionStatus: 'error',
          scopes: ['instagram_basic'],
          messagesWebhookMissingAt: new Date('2026-11-30T00:00:00.000Z'),
          webhooksSilentSince: null,
          routingOwnedElsewhereAt: null,
          isSentAfterRouting: false,
          lastHandoffReason: null,
        },
      ],
    });
    expect(
      problems.map((problem) => [problem.key.kind, problem.isCoveredByExistingNotice]),
    ).toEqual([
      ['account_disconnected', true],
      ['insights_refused', false],
      ['webhooks_silent', true],
    ]);
  });

  it('opens conversation_routing while no send got through since Instagram said another app owns the chat, and holds it 24 hours (RG4)', () => {
    const since = new Date(none.now.getTime() - 60 * 60 * 1000);
    const account = {
      id: 10,
      channelConnectionId: 5,
      connectionStatus: 'active',
      scopes: null,
      messagesWebhookMissingAt: null,
      webhooksSilentSince: null,
      routingOwnedElsewhereAt: since,
      isSentAfterRouting: false,
      lastHandoffReason: 'human_requested',
    };
    const open = decidePresentHealthProblems({ ...none, automations: [], accounts: [account] });
    expect(open).toEqual([
      {
        key: {
          kind: 'conversation_routing',
          automationId: null,
          channelAccountId: 10,
          channelConnectionId: null,
        },
        detail: { since: since.toISOString(), last_handoff_reason: 'human_requested' },
        isCoveredByExistingNotice: false,
      },
    ]);
    // A send after it within the 24-hour hold keeps it (one episode, never flapping)…
    expect(
      decidePresentHealthProblems({
        ...none,
        automations: [],
        accounts: [{ ...account, isSentAfterRouting: true }],
      }),
    ).toHaveLength(1);
    // …past the hold, a send after it resolves it; no fact left in the kept window resolves it too.
    expect(
      decidePresentHealthProblems({
        ...none,
        automations: [],
        accounts: [
          {
            ...account,
            isSentAfterRouting: true,
            routingOwnedElsewhereAt: new Date(none.now.getTime() - 25 * 60 * 60 * 1000),
          },
        ],
      }),
    ).toEqual([]);
    expect(
      decidePresentHealthProblems({
        ...none,
        automations: [],
        accounts: [{ ...account, routingOwnedElsewhereAt: null }],
      }),
    ).toEqual([]);
  });

  it('decides stopped before degraded, by the first open stopping kind of its own subjects', () => {
    const facts = automation();
    const open = (
      kind: string,
      keys: Partial<Record<'automationId' | 'channelAccountId' | 'channelConnectionId', number>>,
    ) => ({
      key: {
        kind: kind as never,
        automationId: keys.automationId ?? null,
        channelAccountId: keys.channelAccountId ?? null,
        channelConnectionId: keys.channelConnectionId ?? null,
      },
      detail: {},
    });
    expect(
      decideAutomationHealth({
        automation: facts,
        channelConnectionId: 5,
        openProblems: [
          open('delivery_failing', { automationId: 1, channelAccountId: 10 }),
          open('account_disconnected', { channelAccountId: 10 }),
        ],
      }),
    ).toEqual({ status: 'stopped', reason: 'account_disconnected' });
    expect(
      decideAutomationHealth({
        automation: facts,
        channelConnectionId: 5,
        openProblems: [
          open('delivery_failing', { automationId: 1, channelAccountId: 10 }),
          open('account_disconnected', { channelAccountId: 99 }),
          open('token_expiring', { channelConnectionId: 5 }),
        ],
      }),
    ).toEqual({ status: 'degraded', reason: 'delivery_failing' });
    expect(
      decideAutomationHealth({ automation: facts, channelConnectionId: 5, openProblems: [] }),
    ).toEqual({ status: 'healthy', reason: null });
  });

  it('stops an automation for a missing permission only when its trigger needs it', () => {
    const missingComments = {
      key: {
        kind: 'permission_missing' as const,
        automationId: null,
        channelAccountId: null,
        channelConnectionId: 5,
      },
      detail: { missing_permissions: ['instagram_manage_comments'] },
    };
    expect(permissionsNeededBy('dm_keyword')).not.toContain('instagram_manage_comments');
    expect(
      decideAutomationHealth({
        automation: automation({ triggerType: 'dm_keyword' }),
        channelConnectionId: 5,
        openProblems: [missingComments],
      }).status,
    ).toBe('healthy');
    expect(
      decideAutomationHealth({
        automation: automation({ triggerType: 'comment' }),
        channelConnectionId: 5,
        openProblems: [missingComments],
      }),
    ).toEqual({ status: 'stopped', reason: 'permission_missing' });
  });

  // feat-instagram-collabs-and-media HL1–HL3: the automation's targeted post is gone.
  describe('post_unavailable', () => {
    const gone = automation({
      targetInstagramMediaId: '17900000000000001',
      targetUnavailableAt: new Date('2026-12-01T09:30:00.000Z'),
    });

    it('opens post_unavailable for a gone target, with its media id and since', () => {
      const [problem] = decidePresentHealthProblems({ ...none, automations: [gone] });
      expect(problem).toEqual({
        key: {
          kind: 'post_unavailable',
          automationId: 1,
          channelAccountId: 10,
          channelConnectionId: null,
        },
        detail: {
          instagram_media_id: '17900000000000001',
          unavailable_since: '2026-12-01T09:30:00.000Z',
        },
        isCoveredByExistingNotice: false,
      });
    });

    it('opens nothing once the post reads again (the fact cleared)', () => {
      expect(kindsOf({ ...none, automations: [automation()] })).toEqual([]);
    });

    it('still opens it while Meta is down for every account, and keeps it open (HL3)', () => {
      expect(kindsOf({ ...none, isMetaDown: true, automations: [gone] })).toEqual([
        'post_unavailable',
      ]);
      expect(isDeliveryKind('post_unavailable')).toBe(false);
      expect(isDeliveryKind('delivery_failing')).toBe(true);
    });

    it('degrades, never stops; a stopping kind still wins and delivery_failing comes first', () => {
      const open = (kind: string, keys: { automationId?: number; channelAccountId: number }) => ({
        key: {
          kind: kind as never,
          automationId: keys.automationId ?? null,
          channelAccountId: keys.channelAccountId,
          channelConnectionId: null,
        },
        detail: {},
      });
      const facts = automation();
      expect(
        decideAutomationHealth({
          automation: facts,
          channelConnectionId: 5,
          openProblems: [open('post_unavailable', { automationId: 1, channelAccountId: 10 })],
        }),
      ).toEqual({ status: 'degraded', reason: 'post_unavailable' });
      expect(
        decideAutomationHealth({
          automation: facts,
          channelConnectionId: 5,
          openProblems: [
            open('post_unavailable', { automationId: 1, channelAccountId: 10 }),
            open('delivery_failing', { automationId: 1, channelAccountId: 10 }),
          ],
        }),
      ).toEqual({ status: 'degraded', reason: 'delivery_failing' });
      expect(
        decideAutomationHealth({
          automation: facts,
          channelConnectionId: 5,
          openProblems: [
            open('post_unavailable', { automationId: 1, channelAccountId: 10 }),
            open('account_disconnected', { channelAccountId: 10 }),
          ],
        }),
      ).toEqual({ status: 'stopped', reason: 'account_disconnected' });
    });
  });
});
