import { beforeEach, describe, expect, it, vi } from 'vitest';

const { addToTodayMock, warnMock, errorMock } = vi.hoisted(() => ({
  addToTodayMock: vi.fn(),
  warnMock: vi.fn(),
  errorMock: vi.fn(),
}));

vi.mock('@/domains/app/sub-domains/automation-outcome/automation-outcome.repository.js', () => ({
  AutomationOutcomeRepository: class {},
  createWorkerAutomationOutcomeRepository: () => ({ addToToday: addToTodayMock }),
}));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { warn: warnMock, error: errorMock, info: vi.fn(), debug: vi.fn() },
}));

import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import { AUTOMATION_RUN_KEEP_DAYS } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import { AUTOMATION_OUTCOME_LOOKUP_LIMIT } from '@/domains/app/sub-domains/automation-outcome/automation-outcome.constants.js';
import type {
  AutomationOutcomeLookupRow,
  AutomationOutcomeRepository,
} from '@/domains/app/sub-domains/automation-outcome/automation-outcome.repository.js';
import {
  AutomationOutcomeService,
  addAutomationOutcomeCounts,
} from '@/domains/app/sub-domains/automation-outcome/automation-outcome.service.js';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const KEY = {
  databaseHandle: {} as RequestScopedPostgresDatabase,
  organizationId: 1,
  channelAccountId: 2,
  automationId: 3,
  contactId: 4,
};

/** One lookup row; every field may be overridden. */
function lookupRow(
  overrides: Partial<AutomationOutcomeLookupRow> = {},
): AutomationOutcomeLookupRow {
  return {
    at: NOW,
    source: 'message',
    automationPublicId: 'auto_aaaaaaaaaaaaaaaaaaaaa',
    automationName: 'Price reply',
    outcome: 'sent',
    reason: '',
    runPublicId: 'arun_aaaaaaaaaaaaaaaaaaaaa',
    messageType: 'text',
    errorCode: null,
    errorSubcode: null,
    verdict: null,
    ...overrides,
  };
}

/**
 * The automation outcome service (feat-automation-health ROUTE row R1, AO1–AO6) without a database:
 * the seam's add keeps only outcomes whose reason its list takes, and says so when a commit wrote
 * nothing; the lookup shapes each row (reasons, Meta's error and the retry only for a failure), caps
 * the list and names the keep windows.
 */
describe('AutomationOutcomeService (unit)', () => {
  beforeEach(() => {
    addToTodayMock.mockReset();
    warnMock.mockReset();
    errorMock.mockReset();
  });

  describe('addAutomationOutcomeCounts', () => {
    it('adds nothing without an automation or without outcomes', async () => {
      await addAutomationOutcomeCounts({ ...KEY, automationId: null, outcomes: [] });
      await addAutomationOutcomeCounts({ ...KEY, outcomes: undefined });
      await addAutomationOutcomeCounts({ ...KEY, outcomes: [] });
      expect(addToTodayMock).not.toHaveBeenCalled();
    });

    it('counts the outcomes whose reason their list takes and drops the rest with a warning', async () => {
      addToTodayMock.mockResolvedValue(true);
      await addAutomationOutcomeCounts({
        ...KEY,
        outcomes: [
          { outcome: 'triggered', reason: '' },
          { outcome: 'ignored', reason: 'once_per_post' },
          { outcome: 'sent', reason: 'not_a_reason' },
        ],
      });
      expect(addToTodayMock).toHaveBeenCalledWith({
        organizationId: 1,
        channelAccountId: 2,
        automationId: 3,
        contactId: 4,
        outcomes: [
          { outcome: 'triggered', reason: '' },
          { outcome: 'ignored', reason: 'once_per_post' },
        ],
      });
      expect(warnMock).toHaveBeenCalledTimes(1);
      expect(warnMock.mock.calls[0]?.[0]).toMatchObject({
        event: 'app.automation_outcome.reason_not_allowed',
        outcome: 'sent',
      });
      expect(errorMock).not.toHaveBeenCalled();
    });

    it('writes nothing when every outcome is refused', async () => {
      await addAutomationOutcomeCounts({
        ...KEY,
        outcomes: [{ outcome: 'ignored', reason: 'not_a_reason' }],
      });
      expect(addToTodayMock).not.toHaveBeenCalled();
    });

    it('logs an error when the commit wrote no count (the organization row was not visible)', async () => {
      addToTodayMock.mockResolvedValue(false);
      await addAutomationOutcomeCounts({ ...KEY, outcomes: [{ outcome: 'replied', reason: '' }] });
      expect(errorMock).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'app.automation_outcome.count_not_written' }),
        expect.any(String),
      );
    });
  });

  describe('lookup', () => {
    function serviceWith(rows: AutomationOutcomeLookupRow[]) {
      const listLookupRows = vi.fn().mockResolvedValue(rows);
      const service = new AutomationOutcomeService({
        listLookupRows,
      } as unknown as AutomationOutcomeRepository);
      return { service, listLookupRows };
    }

    const target = {
      kind: 'contact' as const,
      contactId: 4,
      channelAccountId: 2,
      instagramUserId: '17841400000000001',
    };

    it('shapes a sent and a failed row — Meta error and retry only for the failure', async () => {
      const { service, listLookupRows } = serviceWith([
        lookupRow(),
        lookupRow({
          outcome: 'failed',
          reason: 'window_closed',
          errorCode: 10,
          errorSubcode: 2534022,
          verdict: 'retryable',
        }),
        lookupRow({
          outcome: 'failed',
          reason: 'blocked',
          automationPublicId: null,
          automationName: null,
          verdict: 'contact_unavailable',
        }),
      ]);
      const answer = await service.lookup({ organizationId: 1, target, now: NOW });

      expect(listLookupRows).toHaveBeenCalledWith({
        organizationId: 1,
        target,
        limit: AUTOMATION_OUTCOME_LOOKUP_LIMIT + 1,
      });
      expect(answer.is_truncated).toBe(false);
      expect(answer.entries[0]).toMatchObject({
        outcome: 'sent',
        reason: null,
        automation: { id: 'auto_aaaaaaaaaaaaaaaaaaaaa', name: 'Price reply' },
        meta_error: null,
        retry: null,
      });
      expect(answer.entries[1]).toMatchObject({
        outcome: 'failed',
        reason: 'window_closed',
        meta_error: { code: 10, subcode: 2534022 },
        retry: { is_possible: true, why_not: null },
      });
      expect(answer.entries[2]).toMatchObject({
        automation: null,
        retry: { is_possible: false, why_not: 'contact_unavailable' },
      });
      expect(answer.windows.runs_from).toBe(
        new Date(NOW.getTime() - AUTOMATION_RUN_KEEP_DAYS * MILLISECONDS_PER_DAY).toISOString(),
      );
    });

    it('caps the list at the lookup limit and says it was cut', async () => {
      const { service } = serviceWith(
        Array.from({ length: AUTOMATION_OUTCOME_LOOKUP_LIMIT + 1 }, () => lookupRow()),
      );
      const answer = await service.lookup({ organizationId: 1, target, now: NOW });
      expect(answer.entries).toHaveLength(AUTOMATION_OUTCOME_LOOKUP_LIMIT);
      expect(answer.is_truncated).toBe(true);
    });
  });
});
