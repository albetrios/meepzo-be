import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The intake worker's wiring (feat-instagram-dm-sending § 5 WH5, WH25, WHC4, WHC16): the
 * `instagram-webhook` queue on a **plain** BullMQ worker (never provider-pausable), the family's
 * concurrency, each payload validated (poison dead-lettered) before its processor sees it, the trace
 * propagated, the process's database limiter passed on, and the job names routed: the three kind
 * groups, the tag intake, the stuck-event pick-up, the missed-comment sweep (WH17) and the
 * automations' past-comments watch and "next post" linking sweep (WC-41, WC-43 — R41).
 */

const { runConversationWindowCheckMock } = vi.hoisted(() => ({
  runConversationWindowCheckMock: vi.fn(async (..._arguments: unknown[]) => ({ checkedCount: 0 })),
}));

const { runOwnerProblemJobMock, runMonthNoticeCheckMock } = vi.hoisted(() => ({
  runOwnerProblemJobMock: vi.fn(async (..._arguments: unknown[]) => ({ toldCount: 0 })),
  runMonthNoticeCheckMock: vi.fn(async (..._arguments: unknown[]) => ({ checkedCount: 0 })),
}));

const workerState = vi.hoisted(() => ({
  queueName: undefined as string | undefined,
  processor: undefined as ((job: unknown) => Promise<unknown>) | undefined,
  options: undefined as Record<string, unknown> | undefined,
  listeners: new Map<string, (...arguments_: unknown[]) => void>(),
  providerPausableCalls: 0,
}));

const {
  parseJobDataMock,
  intakeJobMock,
  tagIntakeJobMock,
  runReclaimJobMock,
  runSweepJobMock,
  runInsightSweepJobMock,
  runWatchJobMock,
  runLinkingSweepMock,
  traceMock,
} = vi.hoisted(() => ({
  runWatchJobMock: vi.fn(),
  runLinkingSweepMock: vi.fn(),
  parseJobDataMock: vi.fn(),
  intakeJobMock: vi.fn(),
  tagIntakeJobMock: vi.fn(),
  runReclaimJobMock: vi.fn(),
  runSweepJobMock: vi.fn(),
  runInsightSweepJobMock: vi.fn(),
  traceMock: vi.fn(),
}));

vi.mock('bullmq', () => ({
  Worker: class {
    constructor(
      queueName: string,
      processor: (job: unknown) => Promise<unknown>,
      options: Record<string, unknown>,
    ) {
      workerState.queueName = queueName;
      workerState.processor = processor;
      workerState.options = options;
    }
    on(event: string, listener: (...arguments_: unknown[]) => void) {
      workerState.listeners.set(event, listener);
    }
    close = vi.fn();
  },
}));

vi.mock('@/infrastructure/queue/worker-runtime/provider-outage-pause.util.js', () => ({
  createProviderPausableWorker: () => {
    workerState.providerPausableCalls += 1;
    throw new Error('intake must never be provider-pausable (WH25)');
  },
}));

vi.mock('@/infrastructure/queue/connection.js', () => ({
  getBullMQKeyPrefix: () => 'test:bull',
  getBullMQConnectionOptions: () => ({ host: 'redis.test' }),
  getBullMQProducerConnectionOptions: () => ({ host: 'redis.test' }),
}));

vi.mock('@/infrastructure/queue/worker-runtime/worker-close.util.js', () => ({
  buildWorkerHandle: ({ worker, queueName }: { worker: unknown; queueName: string }) => ({
    worker,
    queueName,
    close: async () => undefined,
  }),
}));

vi.mock('@/infrastructure/queue/dlq/poison-job.util.js', () => ({
  parseJobDataOrDeadLetter: (...arguments_: unknown[]) => parseJobDataMock(...arguments_),
}));

vi.mock('@/infrastructure/observability/tracing/trace-context.util.js', () => ({
  captureTraceContextForPropagation: () => ({}),
  runWithPropagatedTraceContext: (...arguments_: unknown[]) => traceMock(...arguments_),
}));

vi.mock(
  '@/domains/app/sub-domains/instagram-webhook/workers/instagram-webhook-intake.processor.js',
  () => ({
    processInstagramWebhookIntakeJob: (...arguments_: unknown[]) => intakeJobMock(...arguments_),
  }),
);

vi.mock(
  '@/domains/app/sub-domains/instagram-webhook/workers/instagram-tag-event-intake.processor.js',
  () => ({
    processInstagramTagEventIntakeJob: (...arguments_: unknown[]) =>
      tagIntakeJobMock(...arguments_),
  }),
);

vi.mock(
  '@/domains/app/sub-domains/instagram-webhook/workers/instagram-webhook-reclaim.processor.js',
  () => ({
    runInstagramWebhookReclaimJob: (...arguments_: unknown[]) => runReclaimJobMock(...arguments_),
  }),
);

vi.mock(
  '@/domains/app/sub-domains/instagram-webhook/workers/instagram-missed-comment-check.processor.js',
  () => ({
    runInstagramMissedCommentSweepJob: (...arguments_: unknown[]) => runSweepJobMock(...arguments_),
  }),
);

vi.mock(
  '@/domains/app/sub-domains/instagram-account/instagram-insight/workers/instagram-insight-snapshot.processor.js',
  () => ({
    runInstagramInsightSnapshotSweepJob: (...arguments_: unknown[]) =>
      runInsightSweepJobMock(...arguments_),
  }),
);

vi.mock(
  '@/domains/app/sub-domains/automation/automation-backfill/workers/automation-backfill-watch.processor.js',
  () => ({
    runAutomationBackfillWatchJob: (...arguments_: unknown[]) => runWatchJobMock(...arguments_),
  }),
);

vi.mock(
  '@/domains/app/sub-domains/instagram-webhook/workers/instagram-past-comment-read.processor.js',
  () => ({
    INSTAGRAM_PAST_COMMENT_READ_QUEUE: { enqueueAutomationBackfillRead: vi.fn() },
  }),
);

vi.mock(
  '@/domains/app/sub-domains/instagram-webhook/workers/instagram-next-post-linking.processor.js',
  () => ({ createInstagramNextPostLinkingEnqueue: () => vi.fn() }),
);

vi.mock(
  '@/domains/app/sub-domains/automation/workers/automation-next-post-linking.processor.js',
  () => ({
    runAutomationNextPostLinkingSweepJob: (...arguments_: unknown[]) =>
      runLinkingSweepMock(...arguments_),
  }),
);

// The owners' problem emails and the month notices' backup check (R53): routed on their names.
vi.mock(
  '@/domains/app/sub-domains/instagram-sending/workers/instagram-owner-problem-email.processor.js',
  () => ({
    runInstagramOwnerProblemEmailJob: (...arguments_: unknown[]) =>
      runOwnerProblemJobMock(...arguments_),
  }),
);

// The team inbox's window-closing check (feat-instagram-inbox WC-9, R12): routed on its name.
vi.mock(
  '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-notice.service.js',
  () => ({ InstagramConversationNoticeService: class {} }),
);
vi.mock(
  '@/domains/app/sub-domains/instagram-conversation/workers/instagram-conversation-window-check.processor.js',
  () => ({
    runInstagramConversationWindowCheckJob: (...arguments_: unknown[]) =>
      runConversationWindowCheckMock(...arguments_),
  }),
);

vi.mock(
  '@/domains/app/sub-domains/instagram-sending/workers/message-month-notice-check.processor.js',
  () => ({
    runMessageMonthNoticeCheckJob: (...arguments_: unknown[]) =>
      runMonthNoticeCheckMock(...arguments_),
  }),
);

vi.mock('@/shared/config/env.config.js', () => ({
  env: { WORKER_CONCURRENCY_INSTAGRAM: 6, WORKER_CONCURRENCY: 4, LOG_LEVEL: 'silent' },
}));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const JOB_DATA = {
  organizationPublicId: 'org_acmeshop0000000000001',
  channelAccountPublicId: 'cha_acmeshop0000000000001',
  intakeKind: 'comments',
  requestId: 'delivery-1',
  traceparent: '00-trace-span-01',
};

const TAG_JOB_DATA = {
  organizationPublicId: 'org_acmeshop0000000000001',
  contactPublicIds: ['con_acmeshop0000000000001'],
};

const enqueueProfileRead = vi.fn();
const services = {
  intake: { automationRunService: {} },
  tagIntake: { automationRunService: {} },
  enqueueProfileRead,
} as never;
const limiter = { runInSlot: vi.fn() } as never;

beforeEach(async () => {
  workerState.listeners.clear();
  parseJobDataMock.mockReset();
  parseJobDataMock.mockResolvedValue(JOB_DATA);
  intakeJobMock.mockReset();
  intakeJobMock.mockResolvedValue({ outcome: 'drained' });
  tagIntakeJobMock.mockReset();
  tagIntakeJobMock.mockResolvedValue({ doneCount: 1 });
  runReclaimJobMock.mockReset();
  runReclaimJobMock.mockResolvedValue({ listedCount: 0, addedCount: 0, failedAddCount: 0 });
  traceMock.mockReset();
  traceMock.mockImplementation(({ callback }: { callback: () => Promise<unknown> }) => callback());
  const { createInstagramWebhookWorker } = await import(
    '@/domains/app/sub-domains/instagram-webhook/workers/instagram-webhook.worker.js'
  );
  createInstagramWebhookWorker({ services, limiter });
});

describe('instagram-webhook.worker', () => {
  it('runs a plain worker on the instagram-webhook queue at the family concurrency — never paused by an outage', () => {
    expect(workerState.queueName).toBe('instagram-webhook');
    expect(workerState.providerPausableCalls).toBe(0);
    expect(workerState.options).toMatchObject({
      concurrency: 6,
      connection: { host: 'redis.test' },
      prefix: 'test:bull',
    });
    expect(workerState.listeners.has('stalled')).toBe(true);
  });

  it.each(['intake-messages', 'intake-live', 'intake-comments'])(
    'validates %s and runs the kind group’s intake under its trace, with the limiter',
    async (name) => {
      const job = { id: 'job-7', name, data: JOB_DATA };

      await expect(workerState.processor?.(job)).resolves.toEqual({ outcome: 'drained' });

      expect(parseJobDataMock).toHaveBeenCalledWith(
        expect.objectContaining({ job, queueName: 'instagram-webhook' }),
      );
      expect(traceMock).toHaveBeenCalledWith(
        expect.objectContaining({
          carrier: { traceparent: '00-trace-span-01', tracestate: undefined },
          spanName: name,
        }),
      );
      expect(intakeJobMock).toHaveBeenCalledWith({
        jobData: JOB_DATA,
        services: (services as { intake: unknown }).intake,
        jobId: 'job-7',
        enqueueProfileRead,
        limiter,
      });
      expect(tagIntakeJobMock).not.toHaveBeenCalled();
    },
  );

  it('routes intake-tag-events to the tag intake', async () => {
    parseJobDataMock.mockResolvedValueOnce(TAG_JOB_DATA);
    const job = { id: 'job-9', name: 'intake-tag-events', data: TAG_JOB_DATA };

    await workerState.processor?.(job);

    expect(tagIntakeJobMock).toHaveBeenCalledWith({
      jobData: TAG_JOB_DATA,
      services: (services as { tagIntake: unknown }).tagIntake,
      jobId: 'job-9',
      limiter,
    });
    expect(intakeJobMock).not.toHaveBeenCalled();
  });

  it('routes the stuck-event pick-up on its job name, without a payload', async () => {
    const job = { id: 'repeat:1', name: 'reclaim-instagram-webhook-events', data: {} };

    await workerState.processor?.(job);

    expect(runReclaimJobMock).toHaveBeenCalledWith({ requestId: 'repeat:1' });
    expect(parseJobDataMock).not.toHaveBeenCalled();
    expect(intakeJobMock).not.toHaveBeenCalled();
  });

  it('routes the missed-comment sweep on its job name, without a payload (WH17, WC-26)', async () => {
    const job = { id: 'repeat:2', name: 'sweep-instagram-missed-comments', data: {} };

    await workerState.processor?.(job);

    expect(runSweepJobMock).toHaveBeenCalledWith();
    expect(runReclaimJobMock).not.toHaveBeenCalled();
    expect(parseJobDataMock).not.toHaveBeenCalled();
  });

  it('routes the insight snapshot sweep on its job name, without a payload (feat-instagram-insights WC-1)', async () => {
    const job = { id: 'repeat:9', name: 'sweep-instagram-insight-snapshots', data: {} };

    await workerState.processor?.(job);

    expect(runInsightSweepJobMock).toHaveBeenCalledWith();
    expect(runSweepJobMock).not.toHaveBeenCalled();
    expect(parseJobDataMock).not.toHaveBeenCalled();
  });

  it('routes the past-comments watch with the Instagram read queue, without a payload (WC-41, R41)', async () => {
    const job = { id: 'repeat:3', name: 'watch-automation-backfill-reads', data: {} };

    await workerState.processor?.(job);

    expect(runWatchJobMock).toHaveBeenCalledWith({
      readQueue: { enqueueAutomationBackfillRead: expect.any(Function) },
    });
    expect(parseJobDataMock).not.toHaveBeenCalled();
    expect(intakeJobMock).not.toHaveBeenCalled();
  });

  it('routes the "next post" linking sweep with the Instagram enqueue only, without a payload (WC-43, R41)', async () => {
    const job = { id: 'repeat:4', name: 'sweep-next-post-linking', data: {} };

    await workerState.processor?.(job);

    expect(runLinkingSweepMock).toHaveBeenCalledWith({
      enqueueByChannel: { instagram: expect.any(Function) },
    });
    expect(parseJobDataMock).not.toHaveBeenCalled();
    expect(intakeJobMock).not.toHaveBeenCalled();
  });

  it('never processes a poison payload — the dead-letter path throws first', async () => {
    parseJobDataMock.mockRejectedValueOnce(new Error('dead-lettered'));
    const job = { id: 'job-8', name: 'intake-messages', data: { bad: true } };

    await expect(workerState.processor?.(job)).rejects.toThrow('dead-lettered');
    expect(intakeJobMock).not.toHaveBeenCalled();
  });

  it('routes the owners’ problem emails and the month notices’ backup check on their job names, without a payload (WC-57, WC-56, R53)', async () => {
    await workerState.processor?.({ id: 'repeat:5', name: 'check-owner-problem-emails', data: {} });
    expect(runOwnerProblemJobMock).toHaveBeenCalledTimes(1);

    await workerState.processor?.({ id: 'repeat:6', name: 'check-month-limit-notices', data: {} });
    // No month-notice service was given to this worker: the check has nothing to tell.
    expect(runMonthNoticeCheckMock).not.toHaveBeenCalled();
    expect(parseJobDataMock).not.toHaveBeenCalled();
    expect(intakeJobMock).not.toHaveBeenCalled();
  });

  it('routes the team inbox window-closing check on its job name, without a payload (feat-instagram-inbox WC-9, R12)', async () => {
    await workerState.processor?.({
      id: 'repeat:7',
      name: 'check-conversation-window-closing',
      data: {},
    });
    expect(runConversationWindowCheckMock).toHaveBeenCalledTimes(1);
    expect(parseJobDataMock).not.toHaveBeenCalled();
    expect(intakeJobMock).not.toHaveBeenCalled();
  });
});
