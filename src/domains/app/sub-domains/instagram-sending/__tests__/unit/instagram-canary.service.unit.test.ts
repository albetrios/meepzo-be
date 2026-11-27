import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';

const mocks = vi.hoisted(() => ({
  findTarget: vi.fn(),
  findNewestMessageBetween: vi.fn(),
  recordInstagramCanaryPass: vi.fn(),
}));

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withAppDatabaseContext: ({ callback }: { callback: (handle: unknown) => Promise<unknown> }) =>
    callback({}),
}));

vi.mock(
  '@/domains/app/sub-domains/instagram-sending/instagram-canary.repository.js',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    InstagramCanaryRepository: class {
      findTarget = mocks.findTarget;
      findNewestMessageBetween = mocks.findNewestMessageBetween;
    },
  }),
);

vi.mock('@/infrastructure/observability/metrics/prometheus-metrics.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  recordInstagramCanaryPass: mocks.recordInstagramCanaryPass,
}));

const { InstagramCanaryService, checkInstagramCanaryExpiry, checkInstagramCanarySend } =
  await import('@/domains/app/sub-domains/instagram-sending/instagram-canary.service.js');
const {
  callInstagramCanaryDryRun,
  isInstagramCanaryMessageId,
  isInstagramCanaryOrganization,
  INSTAGRAM_CANARY_MESSAGE_ID_PREFIX,
} = await import('@/domains/app/sub-domains/instagram-sending/instagram-canary.util.js');

const CANARY_ORGANIZATION = 'org_canarycanarycanaryca';
const OTHER_ORGANIZATION = 'org_otherotherotherother';
const NOW = new Date('2026-11-27T12:00:00.000Z');

const TARGET = {
  channelAccountId: 11,
  channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa',
  contactId: 21,
  instagramUserId: '178400000000021',
};

function sentPrevious(overrides: Record<string, unknown> = {}) {
  return {
    publicId: 'igm_bbbbbbbbbbbbbbbbbbbbb',
    status: 'sent',
    instagramMessageId: `${INSTAGRAM_CANARY_MESSAGE_ID_PREFIX}one`,
    attemptProviderMessageId: `${INSTAGRAM_CANARY_MESSAGE_ID_PREFIX}one`,
    ...overrides,
  };
}

/**
 * The synthetic DM canary (fix-dm-engine-hardening R8b, D36): the one dry-run decision, the gauge
 * set on a full pass only, and the pass a no-op while switched off or unnamed.
 */
describe('instagram canary', () => {
  const saved = {
    isOn: env.BACKLOG_ALERTS_ENABLED,
    organization: env.INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID,
    isScaled: env.SCALED_SWEEPS_ENABLED,
  };
  const recordInboundContactEvent = vi.fn();
  const handleDirectMessage = vi.fn();
  const expireContactWaitingRuns = vi.fn();
  const findOrganizationByPublicId = vi.fn();

  function service() {
    return new InstagramCanaryService({
      organizationService: { findOrganizationByPublicId },
      contactService: { recordInboundContactEvent },
      automationRunService: { handleDirectMessage, expireContactWaitingRuns },
      jobScopeFor: (organizationPublicId) => PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    env.BACKLOG_ALERTS_ENABLED = true;
    env.INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID = CANARY_ORGANIZATION;
    findOrganizationByPublicId.mockResolvedValue({ id: 7, public_id: CANARY_ORGANIZATION });
    mocks.findTarget.mockResolvedValue(TARGET);
    mocks.findNewestMessageBetween.mockResolvedValue(sentPrevious());
    recordInboundContactEvent.mockResolvedValue({
      contact: { id: TARGET.contactId },
      isNewContact: false,
      isFirstMessage: false,
    });
    handleDirectMessage.mockResolvedValue({
      outcome: 'run_started',
      runPublicIds: ['run_ccccccccccccccccccccc'],
    });
    expireContactWaitingRuns.mockResolvedValue(1);
    env.SCALED_SWEEPS_ENABLED = true;
  });

  afterEach(() => {
    env.BACKLOG_ALERTS_ENABLED = saved.isOn;
    env.INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID = saved.organization;
    env.SCALED_SWEEPS_ENABLED = saved.isScaled;
  });

  describe('the dry-run decision', () => {
    it('names the canary organization only, and nothing while unset', () => {
      expect(isInstagramCanaryOrganization(CANARY_ORGANIZATION)).toBe(true);
      expect(isInstagramCanaryOrganization(OTHER_ORGANIZATION)).toBe(false);
      env.INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID = undefined;
      expect(isInstagramCanaryOrganization(CANARY_ORGANIZATION)).toBe(false);
    });

    it('holds whether the duty is switched on or not (a property of the organization)', () => {
      env.BACKLOG_ALERTS_ENABLED = false;
      expect(isInstagramCanaryOrganization(CANARY_ORGANIZATION)).toBe(true);
    });

    it('answers a fresh synthetic Meta id each call', () => {
      const first = callInstagramCanaryDryRun().instagramMessageId;
      const second = callInstagramCanaryDryRun().instagramMessageId;
      expect(first).toMatch(/^mid\.canary\.[0-9a-f-]{36}$/);
      expect(second).not.toBe(first);
      expect(isInstagramCanaryMessageId(first)).toBe(true);
      expect(isInstagramCanaryMessageId('mid.real')).toBe(false);
      expect(isInstagramCanaryMessageId(null)).toBe(false);
    });
  });

  describe('checkInstagramCanarySend', () => {
    it('passes only a sent message whose message and attempt hold a synthetic id', () => {
      expect(checkInstagramCanarySend(sentPrevious())).toBe('passed');
      expect(checkInstagramCanarySend(null)).toBe('none');
      expect(checkInstagramCanarySend(sentPrevious({ status: 'waiting' }))).toBe('failed');
      expect(checkInstagramCanarySend(sentPrevious({ instagramMessageId: 'mid.real' }))).toBe(
        'failed',
      );
      expect(checkInstagramCanarySend(sentPrevious({ attemptProviderMessageId: null }))).toBe(
        'failed',
      );
    });
  });

  describe('checkInstagramCanaryExpiry', () => {
    it('passes an ended run, fails a pass that left none, and defers with the flag off', () => {
      expect(checkInstagramCanaryExpiry({ sendCheck: 'passed', expiredRunCount: 1 })).toBe(
        'passed',
      );
      expect(checkInstagramCanaryExpiry({ sendCheck: 'passed', expiredRunCount: 0 })).toBe(
        'failed',
      );
      expect(checkInstagramCanaryExpiry({ sendCheck: 'none', expiredRunCount: 0 })).toBe('none');
      expect(checkInstagramCanaryExpiry({ sendCheck: 'passed', expiredRunCount: null })).toBe(
        'deferred',
      );
    });
  });

  describe('runCanaryPass', () => {
    it('does nothing while BACKLOG_ALERTS_ENABLED is off', async () => {
      env.BACKLOG_ALERTS_ENABLED = false;
      await expect(service().runCanaryPass({ now: NOW })).resolves.toEqual({
        outcome: 'skipped',
        reason: 'switched_off',
      });
      expect(findOrganizationByPublicId).not.toHaveBeenCalled();
      expect(handleDirectMessage).not.toHaveBeenCalled();
      expect(mocks.recordInstagramCanaryPass).not.toHaveBeenCalled();
    });

    it('does nothing while no canary organization is named', async () => {
      env.INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID = undefined;
      await expect(service().runCanaryPass({ now: NOW })).resolves.toEqual({
        outcome: 'skipped',
        reason: 'not_configured',
      });
      expect(findOrganizationByPublicId).not.toHaveBeenCalled();
      expect(mocks.recordInstagramCanaryPass).not.toHaveBeenCalled();
    });

    it('warns and starts nothing when the organization or its account and contact are missing', async () => {
      findOrganizationByPublicId.mockResolvedValueOnce(null);
      await expect(service().runCanaryPass({ now: NOW })).resolves.toMatchObject({
        reason: 'not_set_up',
      });
      mocks.findTarget.mockResolvedValueOnce(null);
      await expect(service().runCanaryPass({ now: NOW })).resolves.toMatchObject({
        reason: 'not_set_up',
      });
      expect(recordInboundContactEvent).not.toHaveBeenCalled();
      expect(handleDirectMessage).not.toHaveBeenCalled();
      expect(mocks.recordInstagramCanaryPass).not.toHaveBeenCalled();
    });

    it('sets the gauge on a full pass, then records her synthetic DM and starts the next run', async () => {
      const result = await service().runCanaryPass({ now: NOW });
      expect(result).toEqual({
        outcome: 'passed',
        sendCheck: 'passed',
        expiryCheck: 'passed',
        nextRun: 'run_started',
      });
      expect(mocks.recordInstagramCanaryPass).toHaveBeenCalledWith({
        nowMilliseconds: NOW.getTime(),
      });
      expect(expireContactWaitingRuns).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 7,
          contactId: TARGET.contactId,
          waitLimitMilliseconds: 0,
        }),
      );
      expect(expireContactWaitingRuns.mock.invocationCallOrder[0]).toBeLessThan(
        handleDirectMessage.mock.invocationCallOrder[0] ?? 0,
      );
      expect(mocks.findNewestMessageBetween).toHaveBeenCalledWith({
        organizationId: 7,
        channelAccountId: TARGET.channelAccountId,
        createdAfter: new Date(NOW.getTime() - 25 * 60_000),
        createdBefore: new Date(NOW.getTime() - 2 * 60_000),
      });
      expect(recordInboundContactEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 7,
          channelAccountId: TARGET.channelAccountId,
          providerUserId: TARGET.instagramUserId,
          kind: 'message',
          occurredAt: NOW,
        }),
      );
      expect(handleDirectMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          channelAccountPublicId: TARGET.channelAccountPublicId,
          kind: 'message',
          text: 'canary',
          event: expect.objectContaining({
            eventId: expect.stringMatching(/^canary\./),
            eventKey: expect.stringMatching(/^message:canary\./),
          }),
        }),
      );
    });

    it('sets no gauge when the previous message did not land, or there is none — but still sends the next', async () => {
      mocks.findNewestMessageBetween.mockResolvedValueOnce(sentPrevious({ status: 'sending' }));
      await expect(service().runCanaryPass({ now: NOW })).resolves.toMatchObject({
        outcome: 'not_passed',
        sendCheck: 'failed',
      });
      mocks.findNewestMessageBetween.mockResolvedValueOnce(null);
      await expect(service().runCanaryPass({ now: NOW })).resolves.toMatchObject({
        outcome: 'not_passed',
        sendCheck: 'none',
      });
      expect(mocks.recordInstagramCanaryPass).not.toHaveBeenCalled();
      expect(handleDirectMessage).toHaveBeenCalledTimes(2);
    });

    it('sets no gauge when the previous pass left no run to expire', async () => {
      expireContactWaitingRuns.mockResolvedValueOnce(0);
      await expect(service().runCanaryPass({ now: NOW })).resolves.toMatchObject({
        outcome: 'not_passed',
        sendCheck: 'passed',
        expiryCheck: 'failed',
      });
      expect(mocks.recordInstagramCanaryPass).not.toHaveBeenCalled();
    });

    it('keeps the send-only pass while SCALED_SWEEPS_ENABLED is off', async () => {
      env.SCALED_SWEEPS_ENABLED = false;
      await expect(service().runCanaryPass({ now: NOW })).resolves.toMatchObject({
        outcome: 'passed',
        expiryCheck: 'deferred',
      });
      expect(expireContactWaitingRuns).not.toHaveBeenCalled();
      expect(mocks.recordInstagramCanaryPass).toHaveBeenCalled();
    });

    it('reports an engine that starts nothing', async () => {
      handleDirectMessage.mockResolvedValueOnce({ outcome: 'nothing_matched', runPublicIds: [] });
      await expect(service().runCanaryPass({ now: NOW })).resolves.toMatchObject({
        nextRun: 'nothing_matched',
      });
    });
  });
});
