import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES,
  INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES,
  INSTAGRAM_INTAKE_LOW_PRIORITY,
  INSTAGRAM_INTAKE_PRIORITY,
  INSTAGRAM_TAG_EVENT_INTAKE_PRIORITY,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';
import {
  closeInstagramWebhookQueue,
  enqueueInstagramTagEventIntake,
  INSTAGRAM_TAG_EVENT_INTAKE_JOB_NAME,
  INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES,
  INSTAGRAM_WEBHOOK_QUEUE_NAME,
  raiseAgedInstagramCommentIntakeJobs,
} from '@/domains/app/sub-domains/instagram-webhook/queues/instagram-webhook.queue.js';
import type { InstagramWebhookEventIntakeGroup } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.constants.js';

/**
 * The aged comment intake raise (fix-instagram-pipeline-tuning T3, P-D7, WC-2) against the real
 * intake queue in this worker's Redis namespace: a comment intake job waiting longer than
 * `INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES` (2) at the comments' normal priority (5) goes to the
 * messages' priority (1) at its head; a flooded account's (priority 10) waiting longer than
 * `INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES` (10) goes to priority 1 at its tail, behind the
 * waiting DMs (fix-webhook-intake-load, narrowing P-D12); a younger one, a DM or Live job and a
 * comment job already at 1 keep theirs; a job that cannot be loaded is logged by id and skipped.
 * Tag-intake jobs age too (fix-tag-intake-ageing, TB-18): a bulk change's piece at 10 after 10 minutes
 * and a one-contact job at 5 after 2, both to the tail of priority 1.
 * Each band is read in add order, up to the first job younger than its cut-off; a job that vanished or a worker took between the read and its raise is a skip,
 * never a failed or a counted raise (P-D13).
 */

const MINUTE = 60_000;
const NOW = Date.parse('2026-12-01T10:00:00Z');
const ORGANIZATION_PUBLIC_ID = 'org_acmeshop0000000000001';

let queue: Queue;

/**
 * Adds one intake job as `enqueueInstagramWebhookIntake` would, added `ageMinutes` before NOW (or
 * before `addedFrom`).
 */
async function addIntakeJob({
  intakeKind,
  ageMinutes,
  priority = INSTAGRAM_INTAKE_PRIORITY[intakeKind],
  addedFrom = NOW,
}: {
  intakeKind: InstagramWebhookEventIntakeGroup;
  ageMinutes: number;
  priority?: number;
  addedFrom?: number;
}): Promise<string> {
  const channelAccountPublicId = `cha_${randomUUID().replaceAll('-', '').slice(0, 21)}`;
  const jobId = `intake-${intakeKind}-${channelAccountPublicId}-${randomUUID()}`;
  await queue.add(
    INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES[intakeKind],
    { organizationPublicId: ORGANIZATION_PUBLIC_ID, channelAccountPublicId, intakeKind },
    { jobId, priority, timestamp: addedFrom - ageMinutes * MINUTE },
  );
  return jobId;
}

function newContactPublicId(): string {
  return `con_${randomUUID().replaceAll('-', '').slice(0, 21)}`;
}

/**
 * Adds a tag-intake job through the real `enqueueInstagramTagEventIntake` (the tag step's hand-over
 * and the tag pick-up's re-add both use it) and answers its id and add time.
 */
async function enqueueTagIntake(
  contactPublicIds: readonly string[],
): Promise<{ jobId: string; addedAt: number }> {
  await enqueueInstagramTagEventIntake({
    organizationPublicId: ORGANIZATION_PUBLIC_ID,
    contactPublicIds,
  });
  const client = await queue.getBackend().client;
  const jobId = (await client.zrange(queue.toKey('prioritized'), 0, -1)).find((id) =>
    id.startsWith(`intake-tag-events-${contactPublicIds[0]}-`),
  );
  if (jobId === undefined) throw new Error('tag-intake job not added');
  const job = await queue.getJob(jobId);
  if (job === undefined) throw new Error('tag-intake job not loaded');
  return { jobId, addedAt: job.timestamp };
}

async function takeOrder(): Promise<string[]> {
  const client = await queue.getBackend().client;
  return client.zrange(queue.toKey('prioritized'), 0, -1);
}

/** A one-contact tag-intake job at the same priority 5, added 30 minutes before NOW. */
async function addTagIntakeJob(): Promise<string> {
  const jobId = `intake-tag-events-con_${randomUUID().replaceAll('-', '').slice(0, 21)}-${randomUUID()}`;
  await queue.add(
    'intake-tag-events',
    { organizationPublicId: ORGANIZATION_PUBLIC_ID },
    { jobId, priority: INSTAGRAM_INTAKE_PRIORITY.comments, timestamp: NOW - 30 * MINUTE },
  );
  return jobId;
}

async function priorityOf(jobId: string): Promise<number | undefined> {
  return (await queue.getJob(jobId))?.priority;
}

describe('raiseAgedInstagramCommentIntakeJobs (fix-instagram-pipeline-tuning T3)', () => {
  beforeAll(() => {
    queue = new Queue(INSTAGRAM_WEBHOOK_QUEUE_NAME, {
      connection: getBullMQConnectionOptions(),
      prefix: getBullMQKeyPrefix(),
    });
  });

  beforeEach(async () => {
    // Suites before this one in the worker can leave intake jobs on the shared test queue.
    await queue.drain(true);
  });

  afterAll(async () => {
    await queue.drain(true);
    await queue.close();
    await closeInstagramWebhookQueue();
  });

  it('pins the ageing time at 2 minutes', () => {
    expect(INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES).toBe(2);
  });

  it('raises a comment intake job waiting over 2 minutes to priority 1 and leaves a younger one', async () => {
    const aged = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 3 });
    const older = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 5 });
    const young = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 1 });
    const message = await addIntakeJob({ intakeKind: 'messages', ageMinutes: 10 });
    const live = await addIntakeJob({ intakeKind: 'live', ageMinutes: 10 });
    const info = vi.spyOn(logger, 'info');

    const result = await raiseAgedInstagramCommentIntakeJobs({ now: NOW });

    expect(result).toEqual({ raisedCount: 2, failedRaiseCount: 0 });
    expect(await priorityOf(aged)).toBe(1);
    expect(await priorityOf(older)).toBe(1);
    expect(await priorityOf(young)).toBe(INSTAGRAM_INTAKE_PRIORITY.comments);
    expect(await priorityOf(message)).toBe(1);
    expect(await priorityOf(live)).toBe(1);
    expect((await queue.getJob(aged))?.timestamp).toBe(NOW - 3 * MINUTE);
    // Ids only — never the payload.
    expect(info).toHaveBeenCalledWith(
      { jobId: aged, waitedSeconds: 180 },
      'app.instagram_webhook.comment_intake_raised',
    );
    info.mockRestore();
  });

  it('leaves a priority-10 comment job (a flooded account) under 10 minutes at its priority (P-D12, fix-webhook-intake-load P-D9)', async () => {
    const flooded = await addIntakeJob({
      intakeKind: 'comments',
      ageMinutes: 5,
      priority: INSTAGRAM_INTAKE_LOW_PRIORITY,
    });
    const normal = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 5 });

    const result = await raiseAgedInstagramCommentIntakeJobs({ now: NOW });

    expect(result).toEqual({ raisedCount: 1, failedRaiseCount: 0 });
    expect(await priorityOf(flooded)).toBe(INSTAGRAM_INTAKE_LOW_PRIORITY);
    expect(await priorityOf(normal)).toBe(1);
  });

  it('raises a priority-10 comment job waiting over 10 minutes to priority 1 behind the waiting DM jobs; a 9-minute one stays (fix-webhook-intake-load, P-D8)', async () => {
    const message = await addIntakeJob({ intakeKind: 'messages', ageMinutes: 1 });
    const flooded = await addIntakeJob({
      intakeKind: 'comments',
      ageMinutes: 11,
      priority: INSTAGRAM_INTAKE_LOW_PRIORITY,
    });
    const pastComments = await addIntakeJob({
      intakeKind: 'comments',
      ageMinutes: 30,
      priority: INSTAGRAM_INTAKE_LOW_PRIORITY,
    });
    const floodedYoung = await addIntakeJob({
      intakeKind: 'comments',
      ageMinutes: 9,
      priority: INSTAGRAM_INTAKE_LOW_PRIORITY,
    });
    const normal = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 3 });

    const result = await raiseAgedInstagramCommentIntakeJobs({ now: NOW });

    expect(result).toEqual({ raisedCount: 3, failedRaiseCount: 0 });
    expect(await priorityOf(flooded)).toBe(1);
    expect(await priorityOf(floodedYoung)).toBe(INSTAGRAM_INTAKE_LOW_PRIORITY);
    expect(await priorityOf(normal)).toBe(1);
    expect(await priorityOf(pastComments)).toBe(1);
    // The take order: the normal comment at the head of 1 (lifo), the DM already waiting, then the
    // flooded ones at the tail of 1 in their add order — never ahead of a waiting DM.
    const client = await queue.getBackend().client;
    const order = await client.zrange(queue.toKey('prioritized'), 0, -1);
    expect(order).toEqual([normal, message, flooded, pastComments, floodedYoung]);
    expect(INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES).toBe(10);
  });

  it('counts a raised job once: the next minute finds it at 1 and leaves it', async () => {
    const aged = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 4 });

    await raiseAgedInstagramCommentIntakeJobs({ now: NOW });
    const again = await raiseAgedInstagramCommentIntakeJobs({ now: NOW + MINUTE });

    expect(again).toEqual({ raisedCount: 0, failedRaiseCount: 0 });
    expect(await priorityOf(aged)).toBe(1);
  });

  it('raises the job only once it is past the ageing time', async () => {
    const job = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 0 });

    expect(await raiseAgedInstagramCommentIntakeJobs({ now: NOW + MINUTE })).toEqual({
      raisedCount: 0,
      failedRaiseCount: 0,
    });
    expect(await priorityOf(job)).toBe(INSTAGRAM_INTAKE_PRIORITY.comments);
    expect(await raiseAgedInstagramCommentIntakeJobs({ now: NOW + 3 * MINUTE })).toEqual({
      raisedCount: 1,
      failedRaiseCount: 0,
    });
    expect(await priorityOf(job)).toBe(1);
  });

  it('logs a raise BullMQ refuses by job id, skips it and raises the rest', async () => {
    const refused = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 3 });
    const raised = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 3 });
    const warn = vi.spyOn(logger, 'warn');
    const { Job } = await import('bullmq');
    const original = Job.prototype.changePriority;
    const changePriority = vi
      .spyOn(Job.prototype, 'changePriority')
      .mockImplementation(async function (this: InstanceType<typeof Job>, options) {
        if (this.id === refused) throw new Error('redis unavailable');
        return original.call(this, options);
      });

    const result = await raiseAgedInstagramCommentIntakeJobs({ now: NOW });

    expect(result).toEqual({ raisedCount: 1, failedRaiseCount: 1 });
    expect(await priorityOf(refused)).toBe(INSTAGRAM_INTAKE_PRIORITY.comments);
    expect(await priorityOf(raised)).toBe(1);
    expect(warn).toHaveBeenCalledWith(
      { jobId: refused, errorName: 'Error' },
      'app.instagram_webhook.comment_intake_raise_failed',
    );
    changePriority.mockRestore();
    warn.mockRestore();
  });
  it('skips a job that vanished before its raise (changePriority −1) — logged at debug, never failed (P-D13)', async () => {
    const vanished = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 4 });
    const raised = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 3 });
    const debug = vi.spyOn(logger, 'debug');
    const warn = vi.spyOn(logger, 'warn');
    const { Job } = await import('bullmq');
    const original = Job.prototype.changePriority;
    const changePriority = vi
      .spyOn(Job.prototype, 'changePriority')
      .mockImplementation(async function (this: InstanceType<typeof Job>, options) {
        // Finished and removed between the band check and the raise: BullMQ's script answers −1.
        if (this.id === vanished) await queue.remove(vanished);
        return original.call(this, options);
      });

    const result = await raiseAgedInstagramCommentIntakeJobs({ now: NOW });

    expect(result).toEqual({ raisedCount: 1, failedRaiseCount: 0 });
    expect(await priorityOf(raised)).toBe(1);
    expect(debug).toHaveBeenCalledWith(
      { jobId: vanished, reason: 'gone' },
      'app.instagram_webhook.comment_intake_raise_skipped',
    );
    expect(warn).not.toHaveBeenCalledWith(
      expect.anything(),
      'app.instagram_webhook.comment_intake_raise_failed',
    );
    changePriority.mockRestore();
    debug.mockRestore();
    warn.mockRestore();
  });

  it('never counts a job a worker took between the read and its raise, nor changes its priority (P-D13)', async () => {
    const taken = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 4 });
    const raised = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 3 });
    const debug = vi.spyOn(logger, 'debug');
    const { Queue: QueueClass } = await import('bullmq');
    const originalGetJob = QueueClass.prototype.getJob;
    const getJob = vi.spyOn(QueueClass.prototype, 'getJob').mockImplementation(async function (
      this: Queue,
      jobId: string,
    ) {
      const job = await originalGetJob.call(this, jobId);
      if (jobId === taken) {
        // A worker's take, as BullMQ's moveToActive does it: out of the prioritized set, into active.
        const client = await queue.getBackend().client;
        await client
          .multi()
          .runCommand('zrem', [queue.toKey('prioritized'), taken])
          .runCommand('lpush', [queue.toKey('active'), taken])
          .exec();
      }
      return job;
    });

    const result = await raiseAgedInstagramCommentIntakeJobs({ now: NOW });

    expect(result).toEqual({ raisedCount: 1, failedRaiseCount: 0 });
    expect(await priorityOf(taken)).toBe(INSTAGRAM_INTAKE_PRIORITY.comments);
    expect(await priorityOf(raised)).toBe(1);
    expect(debug).toHaveBeenCalledWith(
      { jobId: taken, reason: 'taken' },
      'app.instagram_webhook.comment_intake_raise_skipped',
    );
    getJob.mockRestore();
    debug.mockRestore();
  });

  it('reads each band in add order and stops at the first job younger than its cut-off (P-D13; the priority-10 band since fix-webhook-intake-load; tag jobs since fix-tag-intake-ageing)', async () => {
    const tag = await addTagIntakeJob();
    const aged = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 3 });
    const young = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 1 });
    // Added after the young one (a retry re-entering the band): left for a later minute.
    const behindYoung = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 6 });
    const flooded = await addIntakeJob({
      intakeKind: 'comments',
      ageMinutes: 9,
      priority: INSTAGRAM_INTAKE_LOW_PRIORITY,
    });
    const { Queue: QueueClass } = await import('bullmq');
    const getJob = vi.spyOn(QueueClass.prototype, 'getJob');

    const result = await raiseAgedInstagramCommentIntakeJobs({ now: NOW });

    expect(result).toEqual({ raisedCount: 2, failedRaiseCount: 0 });
    // Loaded: the 30-minute tag job (raised, fix-tag-intake-ageing), the aged job and the young one
    // it stopped at, then the priority-10 band's first job (9 minutes, under its 10) — never the job
    // behind the young one.
    expect(getJob.mock.calls.map(([jobId]) => jobId)).toEqual([tag, aged, young, flooded]);
    expect(await priorityOf(aged)).toBe(1);
    expect(await priorityOf(young)).toBe(INSTAGRAM_INTAKE_PRIORITY.comments);
    expect(await priorityOf(behindYoung)).toBe(INSTAGRAM_INTAKE_PRIORITY.comments);
    expect(await priorityOf(tag)).toBe(1);
    expect(await priorityOf(flooded)).toBe(INSTAGRAM_INTAKE_LOW_PRIORITY);
    getJob.mockRestore();
  });

  it('raises a bulk tag-intake job (priority 10) waiting over 10 minutes to the tail of priority 1, behind the waiting DM job; at 9 minutes it stays (fix-tag-intake-ageing, TB-18)', async () => {
    const message = await addIntakeJob({ intakeKind: 'messages', ageMinutes: 1 });
    const bulk = await enqueueTagIntake([newContactPublicId(), newContactPublicId()]);
    expect(await priorityOf(bulk.jobId)).toBe(INSTAGRAM_INTAKE_LOW_PRIORITY);

    expect(await raiseAgedInstagramCommentIntakeJobs({ now: bulk.addedAt + 9 * MINUTE })).toEqual({
      raisedCount: 0,
      failedRaiseCount: 0,
    });
    expect(await priorityOf(bulk.jobId)).toBe(INSTAGRAM_INTAKE_LOW_PRIORITY);

    const result = await raiseAgedInstagramCommentIntakeJobs({ now: bulk.addedAt + 11 * MINUTE });

    expect(result).toEqual({ raisedCount: 1, failedRaiseCount: 0 });
    const raised = await queue.getJob(bulk.jobId);
    expect(raised?.priority).toBe(1);
    expect(raised?.name).toBe(INSTAGRAM_TAG_EVENT_INTAKE_JOB_NAME);
    // Behind the DM already waiting, ahead of one added after the raise — a bounded wait.
    const laterMessage = await addIntakeJob({ intakeKind: 'messages', ageMinutes: 0 });
    expect(await takeOrder()).toEqual([message, bulk.jobId, laterMessage]);
  });

  it('raises a one-contact tag-intake job (priority 5) waiting over 2 minutes to the tail of priority 1, while a comment job goes to its head (fix-tag-intake-ageing, P-D5, P-D6)', async () => {
    const message = await addIntakeJob({ intakeKind: 'messages', ageMinutes: 1 });
    const oneContact = await enqueueTagIntake([newContactPublicId()]);
    expect(await priorityOf(oneContact.jobId)).toBe(INSTAGRAM_TAG_EVENT_INTAKE_PRIORITY);
    const comment = await addIntakeJob({
      intakeKind: 'comments',
      ageMinutes: 4,
      addedFrom: oneContact.addedAt,
    });

    const result = await raiseAgedInstagramCommentIntakeJobs({
      now: oneContact.addedAt + 3 * MINUTE,
    });

    expect(result).toEqual({ raisedCount: 2, failedRaiseCount: 0 });
    expect(await priorityOf(oneContact.jobId)).toBe(1);
    expect(await priorityOf(comment)).toBe(1);
    expect(await takeOrder()).toEqual([comment, message, oneContact.jobId]);
  });
});
