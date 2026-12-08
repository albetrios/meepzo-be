import { randomUUID } from 'node:crypto';
import { type Job, Queue, Worker } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  INSTAGRAM_INTAKE_LOW_PRIORITY,
  INSTAGRAM_INTAKE_PRIORITY,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';
import type { InstagramWebhookEventIntakeGroup } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.constants.js';
import {
  closeInstagramWebhookQueue,
  INSTAGRAM_TAG_EVENT_INTAKE_JOB_NAME,
  INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES,
  INSTAGRAM_WEBHOOK_QUEUE_NAME,
} from '@/domains/app/sub-domains/instagram-webhook/queues/instagram-webhook.queue.js';
import { runInstagramWebhookReclaimJob } from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-webhook-reclaim.processor.js';

/**
 * AC-3 (fix-instagram-pipeline-tuning T3, P-D7, WC-2): under a stream of DM intake jobs (priority 1)
 * a comment intake job (priority 5) is never taken — until the every-minute stuck-event pick-up
 * finds it waiting past `INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES` and raises it; the next job a worker
 * takes is then that comment job, ahead of the DM backlog, and the DMs follow. The real intake
 * queue in this worker's Redis namespace, the real pick-up (its database reads find no stuck event)
 * and a worker taking jobs by hand. A bulk tag change's intake job (priority 10) is raised the same way
 * after 10 minutes, to the tail of priority 1 (fix-tag-intake-ageing, TB-18).
 */

const MINUTE = 60_000;
const ORGANIZATION_PUBLIC_ID = 'org_acmeshop0000000000001';

let queue: Queue;
let worker: Worker;
const token = randomUUID();

/** Adds one intake job as `enqueueInstagramWebhookIntake` would, added `ageMinutes` ago. */
async function addIntakeJob({
  intakeKind,
  ageMinutes,
}: {
  intakeKind: InstagramWebhookEventIntakeGroup;
  ageMinutes: number;
}): Promise<string> {
  const channelAccountPublicId = `cha_${randomUUID().replaceAll('-', '').slice(0, 21)}`;
  const jobId = `intake-${intakeKind}-${channelAccountPublicId}-${randomUUID()}`;
  await queue.add(
    INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES[intakeKind],
    { organizationPublicId: ORGANIZATION_PUBLIC_ID, channelAccountPublicId, intakeKind },
    {
      jobId,
      priority: INSTAGRAM_INTAKE_PRIORITY[intakeKind],
      timestamp: Date.now() - ageMinutes * MINUTE,
    },
  );
  return jobId;
}

/**
 * Adds one bulk tag-intake job as `enqueueInstagramTagEventIntake` would for a piece of contacts
 * (priority 10, no deduplication), added `ageMinutes` ago.
 */
async function addBulkTagIntakeJob({ ageMinutes }: { ageMinutes: number }): Promise<string> {
  const contactPublicIds = [0, 1].map(() => `con_${randomUUID().replaceAll('-', '').slice(0, 21)}`);
  const jobId = `intake-tag-events-${contactPublicIds[0]}-${randomUUID()}`;
  await queue.add(
    INSTAGRAM_TAG_EVENT_INTAKE_JOB_NAME,
    { organizationPublicId: ORGANIZATION_PUBLIC_ID, contactPublicIds },
    {
      jobId,
      priority: INSTAGRAM_INTAKE_LOW_PRIORITY,
      timestamp: Date.now() - ageMinutes * MINUTE,
    },
  );
  return jobId;
}

/** The next job a worker takes, finished at once (the intake itself is not under test). */
async function takeNextJob(): Promise<Job> {
  const job = (await worker.getNextJob(token, { block: false })) as Job | undefined;
  if (job === undefined) throw new Error('no job waiting');
  await job.moveToCompleted('done', token, false);
  return job;
}

describe('comment intake ageing under a DM stream (fix-instagram-pipeline-tuning AC-3)', () => {
  beforeAll(async () => {
    await cleanupDatabase();
    queue = new Queue(INSTAGRAM_WEBHOOK_QUEUE_NAME, {
      connection: getBullMQConnectionOptions(),
      prefix: getBullMQKeyPrefix(),
    });
    worker = new Worker(INSTAGRAM_WEBHOOK_QUEUE_NAME, null, {
      connection: getBullMQConnectionOptions(),
      prefix: getBullMQKeyPrefix(),
    });
  });

  beforeEach(async () => {
    // Other suites in this worker can leave intake jobs on the shared test queue.
    await queue.drain(true);
  });

  afterAll(async () => {
    await queue.drain(true);
    await worker.close();
    await queue.close();
    await closeInstagramWebhookQueue();
  });

  it('takes the aged comment job next once the pick-up has run, then the DMs', async () => {
    const comment = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 3 });
    // The stream: three DM jobs wait behind each other, and a new one arrives after each take.
    const backlog = [
      await addIntakeJob({ intakeKind: 'messages', ageMinutes: 1 }),
      await addIntakeJob({ intakeKind: 'messages', ageMinutes: 0.5 }),
      await addIntakeJob({ intakeKind: 'messages', ageMinutes: 0 }),
    ];

    // Before the pick-up: DMs keep going first — the comment job waits.
    expect((await takeNextJob()).id).toBe(backlog[0]);
    backlog.push(await addIntakeJob({ intakeKind: 'messages', ageMinutes: 0 }));
    expect((await takeNextJob()).id).toBe(backlog[1]);
    backlog.push(await addIntakeJob({ intakeKind: 'messages', ageMinutes: 0 }));

    const result = await runInstagramWebhookReclaimJob({ requestId: 'reclaim-ageing-test' });
    expect(result).toMatchObject({ listedCount: 0, raisedCommentJobCount: 1, failedRaiseCount: 0 });

    // The next job taken is the comment job, ahead of the DM backlog; the DMs follow in order.
    const next = await takeNextJob();
    expect(next.id).toBe(comment);
    expect(next.name).toBe(INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES.comments);
    expect(next.priority).toBe(INSTAGRAM_INTAKE_PRIORITY.messages);
    expect([(await takeNextJob()).id, (await takeNextJob()).id, (await takeNextJob()).id]).toEqual(
      backlog.slice(2),
    );
  });

  it('leaves a comment job under the ageing time behind the DMs', async () => {
    const comment = await addIntakeJob({ intakeKind: 'comments', ageMinutes: 1 });
    const message = await addIntakeJob({ intakeKind: 'messages', ageMinutes: 0 });

    const result = await runInstagramWebhookReclaimJob({ requestId: 'reclaim-ageing-test' });

    expect(result).toMatchObject({ raisedCommentJobCount: 0 });
    expect((await takeNextJob()).id).toBe(message);
    expect((await takeNextJob()).id).toBe(comment);
  });

  it('takes an aged bulk tag-intake job once the pick-up has raised it, after the DMs already waiting (fix-tag-intake-ageing, TB-18)', async () => {
    const tag = await addBulkTagIntakeJob({ ageMinutes: 11 });
    const backlog = [
      await addIntakeJob({ intakeKind: 'messages', ageMinutes: 1 }),
      await addIntakeJob({ intakeKind: 'messages', ageMinutes: 0.5 }),
    ];

    // Before the pick-up: the DM stream keeps going first — the tag job waits.
    expect((await takeNextJob()).id).toBe(backlog[0]);
    backlog.push(await addIntakeJob({ intakeKind: 'messages', ageMinutes: 0 }));

    const result = await runInstagramWebhookReclaimJob({ requestId: 'reclaim-ageing-test' });
    expect(result).toMatchObject({ listedCount: 0, raisedCommentJobCount: 1, failedRaiseCount: 0 });
    const later = await addIntakeJob({ intakeKind: 'messages', ageMinutes: 0 });

    // The DMs already waiting first (the tail of priority 1), then the tag job, then a later DM.
    expect([(await takeNextJob()).id, (await takeNextJob()).id]).toEqual(backlog.slice(1));
    const next = await takeNextJob();
    expect(next.id).toBe(tag);
    expect(next.name).toBe(INSTAGRAM_TAG_EVENT_INTAKE_JOB_NAME);
    expect(next.priority).toBe(INSTAGRAM_INTAKE_PRIORITY.messages);
    expect((await takeNextJob()).id).toBe(later);
  });
});
