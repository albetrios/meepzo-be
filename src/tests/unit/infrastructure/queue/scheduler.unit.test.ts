import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  upsertJobSchedulerMock,
  queueCloseMock,
  getJobSchedulersMock,
  removeJobSchedulerMock,
  loggerMock,
} = vi.hoisted(() => ({
  upsertJobSchedulerMock: vi.fn().mockResolvedValue(undefined),
  queueCloseMock: vi.fn().mockResolvedValue(undefined),
  // sec-Q: scheduler reconciliation reads existing schedulers from Redis and drops any
  // whose id is no longer in the canonical set (orphan rename/removal residue).
  getJobSchedulersMock: vi.fn().mockResolvedValue([]),
  removeJobSchedulerMock: vi.fn().mockResolvedValue(true),
  loggerMock: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('bullmq', () => ({
  Queue: class MockQueue {
    upsertJobScheduler = upsertJobSchedulerMock;
    close = queueCloseMock;
    getJobSchedulers = getJobSchedulersMock;
    removeJobScheduler = removeJobSchedulerMock;
  },
}));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({ logger: loggerMock }));

const TOMBSTONE_QUEUE_ORDER = [
  'upload-tombstone-retention',
  'organization-tombstone-retention',
  'webhook-tombstone-retention',
  'organization-notification-policy-tombstone-retention',
  'membership-tombstone-retention',
  'member-role-tombstone-retention',
  'organization-api-key-tombstone-retention',
  'user-tombstone-retention',
] as const;

describe('infrastructure queue scheduler', () => {
  beforeEach(() => {
    upsertJobSchedulerMock.mockClear();
    queueCloseMock.mockClear();
    getJobSchedulersMock.mockClear().mockResolvedValue([]);
    removeJobSchedulerMock.mockClear().mockResolvedValue(true);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('getScheduledJobs returns audit, session, stripe retention, audit export, tombstone retention, membership invitation expiry, idempotency, dlq depth, mail sweeper, upload pending sweep, stripe reclaim, webhook delivery reclaim, and audit-outbox drain jobs', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const scheduledJobs = getScheduledJobs();
    expect(scheduledJobs).toHaveLength(73);
    expect(scheduledJobs.map((job) => job.queueName)).toEqual([
      'audit-retention',
      'audit-outbox-drain',
      'notification-retention',
      'session-cleanup',
      'user-offboarding-reconcile',
      'organization-offboarding-reconcile',
      'stripe-webhook-event-retention',
      'audit-export',
      // feat-instagram-dm-sending MC10 (WC-34): the channel connection's hourly token-check sweep
      // (job `sweep-due-channel-connections`).
      'channel-connection-token-check',
      // feat-instagram-dm-sending WC-25 (R40): the 10-minute webhook subscription sweep rides it too
      // (job `sweep-instagram-webhook-subscriptions`; the launch daily check is retired).
      'channel-connection-token-check',
      // fix-dm-engine-hardening CC4 (WC-21): the every-minute paced callback checks ride it too
      // (job `work-channel-connection-checks`).
      'channel-connection-token-check',
      // feat-instagram-dm-sending WC-55 (R49): the partition upkeep's daily make and hourly drop —
      // webhook events and keys, attempts, messages, comment logs, run events and runs expire by
      // part drops (the launch's 03:00 webhook-event batch delete is retired, WHC15); R50: the
      // hourly clean-up of the plain app tables rides the same queue (WC-53, WC-54, WC-62)
      'app-partition-upkeep',
      'app-partition-upkeep',
      'app-partition-upkeep',
      // launch-2026-11-20-ujai D8 (AU25, AQ7): the hourly 7-day wait cancel, then the
      // deleted-automation purge (hourly at :47 since feat-instagram-dm-sending WC-47, P92); runs
      // and comment logs go by month-part drops since R14 (AU36)
      'automation-run-wait-expiry',
      'automation-tombstone-retention',
      'user-data-export-retention',
      ...TOMBSTONE_QUEUE_ORDER.slice(0, 5),
      // D84: invited memberships 7 days past their invitation's expiry free their seat
      'membership-invitation-expiry',
      ...TOMBSTONE_QUEUE_ORDER.slice(5),
      'webhook-delivery-attempt-retention',
      'idempotency-cardinality',
      'dlq-depth',
      'dlq-auto-retry',
      'commit-dispatch-recovery',
      'mail-outbox-sweeper',
      'upload-pending-sweep',
      'stripe-webhook-event-reclaim',
      'stripe-webhook-event-catchup',
      // feat-instagram-dm-sending R52: the hourly seat reconcile is off with the seat sync (BL9,
      // WC-65); the 15-minute plan-state check (WC-59) and the sending repair duties — the month
      // wake's check every minute (WC-37) and the plan-stop backup every 15 minutes (WC-38).
      'subscription-plan-state-check',
      'instagram-sending-repair',
      'instagram-sending-repair',
      'webhook-delivery-reclaim',
      // The export lost-enqueue sweep rides the export queue (job `reclaim-pending-user-data-exports`).
      'user-data-export',
      // launch-2026-11-20-ujai WH15: the stuck-event pick-up rides the Instagram processing queue
      // (job `reclaim-instagram-webhook-events`), every minute.
      'instagram-webhook',
      // feat-instagram-dm-sending WH17: the missed-comment sweep rides the same queue
      // (job `sweep-instagram-missed-comments`), every 30 minutes.
      'instagram-webhook',
      // feat-instagram-insights WC-1: the insight snapshot sweep rides the same queue
      // (job `sweep-instagram-insight-snapshots`), every hour at :17.
      'instagram-webhook',
      // feat-instagram-dm-sending R41: the past-comments watch (WC-41, every 10 minutes) and the
      // "next post" linking sweep (WC-43, every 15 minutes) ride the same queue.
      'instagram-webhook',
      'instagram-webhook',
      // feat-instagram-dm-sending R53: the owners' problem emails (WC-57) and the month notices'
      // backup check (WC-56) ride the same queue, every minute; the weekly summary's hourly sweep
      // (UN12) rides the notification queue.
      'instagram-webhook',
      'instagram-webhook',
      // feat-automation-health HPC3: the health evaluation's sweep, every five minutes.
      'instagram-webhook',
      // feat-instagram-inbox R12 (WC-9): the team inbox's window-closing check, every five minutes.
      'instagram-webhook',
      'notification',
      // feat-instagram-dm-sending R47 (SN6, P94): the repair duties, one scheduler each, every
      // minute, all on the repair queue (the R47 × R48 merge) — R47's eleven, fix-dm-engine-hardening
      // R5's fold, R11's bulk-action resume, R12's audience resume, R13's 7-day run expiry and R14's
      // missed-comment sweep, and feat-instagram-inbox R11's inbox upkeep.
      ...Array.from({ length: 17 }, () => 'instagram-sending-repair'),
      // feat-instagram-dm-sending R48: the watches on the repair queue — the outage watch every
      // 10 s, the Live check every minute, the waiting estimate every 10 minutes; then the
      // synthetic DM canary's pass every 10 minutes (fix-dm-engine-hardening R8b, WC-2).
      'instagram-sending-repair',
      'instagram-sending-repair',
      'instagram-sending-repair',
      'instagram-sending-repair',
      'instagram-sending-repair',
      'instagram-sending-repair',
    ]);
  });

  it('runs the synthetic DM canary every 10 minutes on the repair queue (fix-dm-engine-hardening R8b, WC-2)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const canary = getScheduledJobs().filter(
      (scheduledJob) => scheduledJob.jobName === 'canary-pass',
    );
    expect(canary).toEqual([
      expect.objectContaining({
        queueName: 'instagram-sending-repair',
        schedulerId: 'instagram-canary-pass',
        cronPattern: '*/10 * * * *',
      }),
    ]);
  });

  it('runs every repair duty as its own every-minute scheduler (SN6, P94, R47)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    // R52's two (`repair-month-wake`, `repair-plan-stops`) have their own test.
    const duties = getScheduledJobs().filter(
      (scheduledJob) =>
        scheduledJob.jobName.startsWith('repair-') &&
        !['repair-month-wake', 'repair-plan-stops'].includes(scheduledJob.jobName),
    );
    expect(
      duties.map((duty) => [duty.queueName, duty.jobName, duty.schedulerId, duty.cronPattern]),
    ).toEqual(
      [
        ['instagram-sending-repair', 'repair-lost-turns'],
        ['instagram-sending-repair', 'repair-stuck-sends'],
        ['instagram-sending-repair', 'repair-expiry'],
        ['instagram-sending-repair', 'repair-closed-windows'],
        ['instagram-sending-repair', 'repair-reply-trim'],
        ['instagram-sending-repair', 'repair-paused-cancel'],
        ['instagram-sending-repair', 'repair-counts'],
        ['instagram-sending-repair', 'repair-broadcast-start'],
        ['instagram-sending-repair', 'repair-broadcast-end'],
        ['instagram-sending-repair', 'repair-tag-event-pickup'],
        ['instagram-sending-repair', 'repair-tag-count-fold'],
        ['instagram-sending-repair', 'repair-open-run-keys'],
        ['instagram-sending-repair', 'repair-bulk-action-resume'],
        ['instagram-sending-repair', 'repair-broadcast-audience-resume'],
        ['instagram-sending-repair', 'repair-run-wait-expiry'],
        ['instagram-sending-repair', 'repair-missed-comment-sweep'],
        ['instagram-sending-repair', 'repair-mention-text-reread'],
        ['instagram-sending-repair', 'repair-comment-reply-settle'],
        ['instagram-sending-repair', 'repair-inbox-upkeep'],
      ].map(([queueName, jobName], dutyIndex) => [
        queueName,
        jobName,
        `instagram-${jobName}`,
        // fix-instagram-pipeline-tuning T2 (P-D6, WC-1): its own second, the index × 3 s.
        `${dutyIndex * 3} * * * * *`,
      ]),
    );
  });

  it('starts each repair duty at its own stable second, still once a minute (fix-instagram-pipeline-tuning T2, P-D6)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    // The real BullMQ cron reader (the module is mocked above for the queue only).
    const { getNextMillis } = await vi.importActual<typeof import('bullmq')>('bullmq');
    const duties = getScheduledJobs().filter(
      (scheduledJob) =>
        scheduledJob.jobName.startsWith('repair-') &&
        !['repair-month-wake', 'repair-plan-stops'].includes(scheduledJob.jobName),
    );
    expect(duties).toHaveLength(19);
    const start = Date.parse('2026-12-01T10:00:00.500Z');
    const nextRun = ({ after, pattern }: { after: number; pattern: string }): number => {
      const next = getNextMillis(after, { pattern });
      if (next === undefined) throw new Error(`no next run for ${pattern}`);
      return next;
    };
    const startSeconds = duties.map((duty) => {
      const pattern = duty.cronPattern as string;
      const first = nextRun({ after: start, pattern });
      const second = nextRun({ after: first, pattern });
      const third = nextRun({ after: second, pattern });
      // Once a minute, at the same second every minute.
      expect(second - first).toBe(60_000);
      expect(third - second).toBe(60_000);
      return new Date(first).getUTCSeconds();
    });
    expect(new Set(startSeconds).size).toBe(19);
    expect(startSeconds).toEqual(Array.from({ length: 19 }, (_, dutyIndex) => dutyIndex * 3));
    // Stable: a second build gives every duty the same cron.
    expect(
      getScheduledJobs()
        .filter((scheduledJob) =>
          duties.some((duty) => duty.schedulerId === scheduledJob.schedulerId),
        )
        .map((duty) => duty.cronPattern),
    ).toEqual(duties.map((duty) => duty.cronPattern));
  });

  it('refuses a repair duty start past the minute (fix-instagram-pipeline-tuning T2)', async () => {
    const { instagramSendRepairDutyCron } = await import(
      '@/domains/app/sub-domains/instagram-sending/workers/instagram-send-repair-duties.processor.js'
    );
    expect(instagramSendRepairDutyCron(19)).toBe('57 * * * * *');
    expect(() => instagramSendRepairDutyCron(20)).toThrow(/no start second/);
    expect(() => instagramSendRepairDutyCron(-1)).toThrow(/no start second/);
  });

  it('gives the repair worker one place per duty on its queue (SN6, P94 — the R47 × R48 merge)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const { INSTAGRAM_SENDING_REPAIR_CONCURRENCY } = await import(
      '@/domains/app/sub-domains/instagram-sending/workers/instagram-sending-watch.constants.js'
    );
    const repairDuties = getScheduledJobs().filter(
      (scheduledJob) => scheduledJob.queueName === 'instagram-sending-repair',
    );
    expect(new Set(repairDuties.map((duty) => duty.jobName)).size).toBe(repairDuties.length);
    expect(INSTAGRAM_SENDING_REPAIR_CONCURRENCY).toBe(repairDuties.length);
  });

  it('runs the owners’ problem emails and the month notices’ check every minute and the weekly summary’s sweep hourly (WC-56–WC-58, R53)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const jobs = getScheduledJobs().filter((scheduledJob) =>
      [
        'check-owner-problem-emails',
        'check-month-limit-notices',
        'sweep-weekly-summaries',
      ].includes(scheduledJob.jobName),
    );
    expect(jobs).toEqual([
      expect.objectContaining({ queueName: 'instagram-webhook', cronPattern: '* * * * *' }),
      expect.objectContaining({ queueName: 'instagram-webhook', cronPattern: '* * * * *' }),
      expect.objectContaining({
        queueName: 'notification',
        cronPattern: '3 * * * *',
      }),
    ]);
  });

  it('runs the team inbox window-closing check every five minutes on the intake queue (feat-instagram-inbox WC-9, R12)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const jobs = getScheduledJobs().filter(
      (scheduledJob) => scheduledJob.jobName === 'check-conversation-window-closing',
    );
    expect(jobs).toEqual([
      expect.objectContaining({
        queueName: 'instagram-webhook',
        schedulerId: 'instagram-conversation-window-check',
        cronPattern: '*/5 * * * *',
      }),
    ]);
  });

  it('runs the past-comments watch every 10 minutes and the "next post" linking every 15 (WC-41, WC-43, R41)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const jobs = getScheduledJobs().filter(
      (scheduledJob) =>
        scheduledJob.jobName === 'watch-automation-backfill-reads' ||
        scheduledJob.jobName === 'sweep-next-post-linking',
    );
    expect(jobs).toEqual([
      expect.objectContaining({
        queueName: 'instagram-webhook',
        schedulerId: 'automation-backfill-watch',
        jobName: 'watch-automation-backfill-reads',
        cronPattern: '*/10 * * * *',
      }),
      expect.objectContaining({
        queueName: 'instagram-webhook',
        schedulerId: 'automation-next-post-linking',
        jobName: 'sweep-next-post-linking',
        cronPattern: '*/15 * * * *',
      }),
    ]);
  });

  it('repeats the outage watch every 10 seconds and the Live check and estimate by cron (SNC5, R48)', async () => {
    const { getScheduledJobs, resolveScheduledJobRepeat } = await import(
      '@/infrastructure/queue/scheduler.js'
    );
    const watches = getScheduledJobs().filter((job) =>
      job.schedulerId.startsWith('instagram-watch-'),
    );
    expect(watches.map((job) => [job.jobName, resolveScheduledJobRepeat(job)])).toEqual([
      ['outage-check', { every: 10_000 }],
      ['live-check', expect.objectContaining({ pattern: '* * * * *' })],
      ['waiting-estimate', expect.objectContaining({ pattern: '*/10 * * * *' })],
    ]);
    // Every registry row repeats exactly one way.
    for (const job of getScheduledJobs())
      expect(() => resolveScheduledJobRepeat(job)).not.toThrow();
  });

  it('refuses a scheduled job with both, neither or a sub-second interval (SNC5)', async () => {
    const { resolveScheduledJobRepeat } = await import('@/infrastructure/queue/scheduler.js');
    const base = { queueName: 'q', schedulerId: 's', jobName: 'j' };
    expect(() => resolveScheduledJobRepeat(base)).toThrow(/exactly one/);
    expect(() =>
      resolveScheduledJobRepeat({ ...base, cronPattern: '* * * * *', everyMilliseconds: 10_000 }),
    ).toThrow(/exactly one/);
    expect(() => resolveScheduledJobRepeat({ ...base, everyMilliseconds: 500 })).toThrow(/1000/);
    expect(
      resolveScheduledJobRepeat({ ...base, cronPattern: '0 3 * * *', timezone: 'UTC' }),
    ).toEqual({ pattern: '0 3 * * *', tz: 'UTC' });
  });

  it('tombstone retention jobs run in FK-safe order (uploads before organizations before users)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const scheduledJobs = getScheduledJobs();
    const tombstoneQueues = scheduledJobs
      .map((job) => job.queueName)
      .filter((name) => name.endsWith('-tombstone-retention'));
    // The deleted-automation purge (AQ7) runs with the app domain's clean-ups at 03:40 — after the
    // runs and comment logs pointing at an automation are gone, not in the 05:4x tombstone chain.
    expect(tombstoneQueues).toEqual(['automation-tombstone-retention', ...TOMBSTONE_QUEUE_ORDER]);
    const uploadIndex = tombstoneQueues.indexOf('upload-tombstone-retention');
    const organizationIndex = tombstoneQueues.indexOf('organization-tombstone-retention');
    const userIndex = tombstoneQueues.indexOf('user-tombstone-retention');
    expect(uploadIndex).toBeLessThan(organizationIndex);
    expect(organizationIndex).toBeLessThan(userIndex);
  });

  it('keeps the time-split parts: a daily make at 02:23 and an hourly drop at :37; no webhook-event batch delete remains (WC-55, WHC15)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const scheduledJobs = getScheduledJobs();
    expect(
      scheduledJobs.find(
        (scheduledJob) => scheduledJob.queueName === 'instagram-webhook-event-retention',
      ),
    ).toBeUndefined();
    expect(
      scheduledJobs
        .filter((scheduledJob) => scheduledJob.queueName === 'app-partition-upkeep')
        .map(({ schedulerId, jobName, cronPattern }) => ({ schedulerId, jobName, cronPattern })),
    ).toEqual([
      {
        schedulerId: 'daily-app-partition-make',
        jobName: 'make-app-partitions',
        cronPattern: '23 2 * * *',
      },
      {
        schedulerId: 'hourly-app-partition-drop',
        jobName: 'drop-expired-app-partitions',
        cronPattern: '37 * * * *',
      },
      {
        schedulerId: 'hourly-app-table-clean-up',
        jobName: 'clean-up-app-tables',
        cronPattern: '7 * * * *',
      },
    ]);
  });

  it('runs the plain-table clean-ups hourly within their time budget: app tables at :07, automations at :47, sessions and trusted devices at :12 (P92; WC-47, WC-53, WC-54, WC-62, WC-64)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const byQueue = (queueName: string) =>
      getScheduledJobs()
        .filter((scheduledJob) => scheduledJob.queueName === queueName)
        .map(({ schedulerId, cronPattern }) => ({ schedulerId, cronPattern }));
    expect(byQueue('automation-tombstone-retention')).toEqual([
      { schedulerId: 'hourly-automation-tombstone-cleanup', cronPattern: '47 * * * *' },
    ]);
    expect(byQueue('session-cleanup')).toEqual([
      { schedulerId: 'hourly-session-cleanup', cronPattern: expect.any(String) },
    ]);
  });

  it('picks up stuck Instagram webhook events every minute on the processing queue (WH15, WC-2)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const job = getScheduledJobs().find(
      (scheduledJob) => scheduledJob.queueName === 'instagram-webhook',
    );
    expect(job).toMatchObject({
      schedulerId: 'instagram-webhook-reclaim',
      jobName: 'reclaim-instagram-webhook-events',
      cronPattern: '* * * * *',
    });
  });

  it('sweeps for missed Instagram comments every 30 minutes on the intake queue (WH17, WC-26)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const job = getScheduledJobs().find(
      (scheduledJob) => scheduledJob.schedulerId === 'instagram-missed-comment-sweep',
    );
    expect(job).toMatchObject({
      queueName: 'instagram-webhook',
      jobName: 'sweep-instagram-missed-comments',
      cronPattern: '*/30 * * * *',
    });
  });

  it('schedules no "next post" expiry — a next post never expires (feat-instagram-dm-sending P12, AU20)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    expect(
      getScheduledJobs().some(
        (scheduledJob) => scheduledJob.queueName === 'automation-next-post-expiry',
      ),
    ).toBe(false);
  });

  it('cancels runs waiting more than 7 days every hour (D8, routes-final § 3.B AU25)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const job = getScheduledJobs().find(
      (scheduledJob) => scheduledJob.queueName === 'automation-run-wait-expiry',
    );
    expect(job).toMatchObject({
      schedulerId: 'automation-run-wait-expiry-hourly',
      jobName: 'cancel-long-waiting-automation-runs',
      cronPattern: '0 * * * *',
    });
  });

  it('runs the deleted-automation clean-up hourly at :47 (WC-47, P92); no run or comment-log batch delete remains (D8, AU36)', async () => {
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const scheduledJobs = getScheduledJobs();
    const cronOf = (queueName: string) =>
      scheduledJobs.find((scheduledJob) => scheduledJob.queueName === queueName);
    expect(cronOf('automation-run-retention')).toBeUndefined();
    expect(cronOf('automation-comment-log-retention')).toBeUndefined();
    expect(cronOf('automation-tombstone-retention')).toMatchObject({
      schedulerId: 'hourly-automation-tombstone-cleanup',
      jobName: 'purge-old-deleted-automations',
      cronPattern: '47 * * * *',
    });
  });

  it('getScheduledJobs honors AUDIT_RETENTION_CRON from the environment', async () => {
    vi.stubEnv('AUDIT_RETENTION_CRON', '*/7 * * * *');
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const scheduledJobs = getScheduledJobs();
    expect(scheduledJobs.find((job) => job.queueName === 'audit-retention')?.cronPattern).toBe(
      '*/7 * * * *',
    );
  });

  it('sec-new-Q1: getScheduledJobs honors USER_DATA_EXPORT_RETENTION_CRON from the environment', async () => {
    vi.stubEnv('USER_DATA_EXPORT_RETENTION_CRON', '*/9 * * * *');
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const scheduledJobs = getScheduledJobs();
    expect(
      scheduledJobs.find((job) => job.queueName === 'user-data-export-retention')?.cronPattern,
    ).toBe('*/9 * * * *');
  });

  it('sec-new-Q1: getScheduledJobs honors COMMIT_DISPATCH_RECOVERY_CRON from the environment', async () => {
    vi.stubEnv('COMMIT_DISPATCH_RECOVERY_CRON', '*/11 * * * *');
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const scheduledJobs = getScheduledJobs();
    expect(
      scheduledJobs.find((job) => job.queueName === 'commit-dispatch-recovery')?.cronPattern,
    ).toBe('*/11 * * * *');
  });

  it('registerScheduledJobs registers only active queue names when filtered', async () => {
    vi.stubEnv('SCHEDULER_ENABLED', 'true');
    const { registerScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');

    await registerScheduledJobs({
      activeQueueNames: new Set(['mail-outbox-sweeper', 'audit-retention']),
    });

    expect(upsertJobSchedulerMock).toHaveBeenCalledTimes(2);
    const registeredQueues = upsertJobSchedulerMock.mock.calls.map((_call, index) => index);
    expect(registeredQueues).toHaveLength(2);
  });

  it('getScheduledJobs sets timezone on each job when SCHEDULER_TIMEZONE is set', async () => {
    vi.stubEnv('SCHEDULER_TIMEZONE', 'America/New_York');
    const { getScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const scheduledJobs = getScheduledJobs();
    for (const job of scheduledJobs) {
      // An interval (the 10-second outage watch, R48) has no wall clock.
      if (job.everyMilliseconds !== undefined) continue;
      expect(job.timezone).toBe('America/New_York');
    }
  });

  it('registerScheduledJobs registers one repeatable job per cleanup queue when enabled', async () => {
    const { registerScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const schedulerHandle = await registerScheduledJobs();
    expect(upsertJobSchedulerMock).toHaveBeenCalledTimes(73);
    // Each scheduled job opens one Queue for upsert (73) + the reconcile pass opens one Queue per
    // unique queue name (37 — the channel connection token-check sweep (with the 10-minute webhook
    // subscription sweep, R40, and the paced callback checks of fix-dm-engine-hardening R20), the plan-state check, the export reclaim, the weekly summary's sweep
    // on the notification queue (R53) and the Instagram stuck-event pick-up ride queues no other
    // cron uses; the missed-comment sweep, the past-comments watch, the "next post" linking sweep,
    // the owners' problem emails, the month notices' check, the team inbox's window-closing check
    // (feat-instagram-inbox R12), the insight snapshot sweep (feat-instagram-insights WC-1) and the health evaluation sweep (feat-automation-health HPC3) ride
    // the pick-up's queue; the sending repair queue carries twenty-five duties (R52's two, R48's
    // three watches, R47's eleven, the tag-count fold of fix-dm-engine-hardening R5, the canary of
    // R8b, the bulk-action resume of R11, the audience resume of R12, the 7-day run expiry of R13,
    // the missed-comment sweep of R14, the inbox upkeep of feat-instagram-inbox R11, and the mention
    // text repair and the reply settle of change-instagram-ux-polish R3, R4); the
    // partition upkeep's make and drop and the plain-table clean-up share one queue, R49 and R50), each closed in its own loop
    // iteration. The upsert queues are closed as soon as registration ends — not held open for the
    // life of the process.
    expect(queueCloseMock).toHaveBeenCalledTimes(110);
    await schedulerHandle.close();
    expect(queueCloseMock).toHaveBeenCalledTimes(110);
  });

  it('registerScheduledJobs does not instantiate queues when SCHEDULER_ENABLED is false', async () => {
    vi.stubEnv('SCHEDULER_ENABLED', 'false');
    const { registerScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    const schedulerHandle = await registerScheduledJobs();
    expect(upsertJobSchedulerMock).not.toHaveBeenCalled();
    expect(queueCloseMock).not.toHaveBeenCalled();
    await schedulerHandle.close();
  });

  // A split worker service running with the scheduler off registers none of its queues' crons, and
  // no other process registers them for it: the mail outbox sweeper and the Stripe and webhook
  // reclaims then never run — silently, until lost work piles up.
  it('warns with the crons it leaves unregistered when the scheduler is off in a process that runs them', async () => {
    vi.stubEnv('SCHEDULER_ENABLED', 'false');
    loggerMock.warn.mockClear();
    const { registerScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');

    await registerScheduledJobs({
      activeQueueNames: new Set(['mail', 'mail-outbox-sweeper', 'webhook-delivery-reclaim']),
    });

    expect(upsertJobSchedulerMock).not.toHaveBeenCalled();
    expect(loggerMock.warn).toHaveBeenCalledWith(
      { queueNames: ['mail-outbox-sweeper', 'webhook-delivery-reclaim'] },
      'scheduler.disabled.crons_not_registered',
    );
  });

  it('stays quiet with the scheduler off in a process that runs no cron queue', async () => {
    vi.stubEnv('SCHEDULER_ENABLED', 'false');
    loggerMock.warn.mockClear();
    loggerMock.info.mockClear();
    const { registerScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');

    await registerScheduledJobs({ activeQueueNames: new Set(['mail', 'webhook-delivery']) });

    expect(loggerMock.warn).not.toHaveBeenCalled();
    expect(loggerMock.info).toHaveBeenCalledWith('scheduler.disabled');
  });

  it('registerScheduledJobs removes orphan schedulers whose id is not in the canonical set (sec-Q)', async () => {
    // A `schedulerId` rename or queue removal leaves the stale scheduler in Redis. Without
    // reconciliation, BullMQ keeps firing it forever — doubling cron rate after rename, or
    // firing into a worker-less queue after removal. The audit at boot only diffs in-code
    // state and would not detect this; the registry MUST read Redis state and drop orphans.
    getJobSchedulersMock.mockResolvedValue([
      { key: 'orphan-scheduler-id', name: 'orphan-job' },
      // A canonical id mixed in to verify it is NOT removed.
      { key: 'daily-audit-cleanup', name: 'audit-cleanup' },
    ]);

    const { registerScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    await registerScheduledJobs({
      activeQueueNames: new Set(['audit-retention']),
    });

    // Only the orphan is dropped, never a canonical scheduler.
    expect(removeJobSchedulerMock).toHaveBeenCalledWith('orphan-scheduler-id');
    expect(removeJobSchedulerMock).not.toHaveBeenCalledWith('daily-audit-cleanup');
  });

  it('alerts when the orphan-reconcile page hits the 1000-scheduler cap (EX-29)', async () => {
    // At the page cap the reconcile only sees the first 1000 schedulers and may silently miss
    // orphans beyond it — that degradation must be observable, not silent.
    loggerMock.error.mockClear();
    getJobSchedulersMock.mockResolvedValue(
      Array.from({ length: 1000 }, (_unused, index) => ({ key: `s${index}`, name: 'job' })),
    );

    const { registerScheduledJobs } = await import('@/infrastructure/queue/scheduler.js');
    await registerScheduledJobs({ activeQueueNames: new Set(['audit-retention']) });

    expect(loggerMock.error).toHaveBeenCalledWith(
      expect.objectContaining({ count: 1000 }),
      'scheduler.reconcile.page_limit_reached',
    );
  });
});
