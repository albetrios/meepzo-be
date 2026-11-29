/**
 * The one-time analytics fill (feat-instagram-insights WC-5, AN4, N-D4): adds one
 * `instagram-analytics-fill` task per organization with a connected Instagram account to the
 * database-heavy task queue; the worker rebuilds each organization's past days from what is still
 * stored (runs 90 days, conversation messages a year, contacts all). Run once at release, after the
 * deploy; running it again is safe — a task already queued is not added twice, and a fill writes the
 * same values.
 *
 * Usage:
 *   pnpm ops:instagram-analytics-fill
 *
 * Prints the run log: the accounts read, the organizations, the tasks added. Runs in its own process,
 * so its database pools and queue close with it.
 */
import { isMain, parseCommandLine } from '@tooling/setup/common/script.js';

/**
 * Adds the fill of every organization with a connected Instagram account; returns the run-log line.
 * Pages the connected accounts as the webhook subscription sweep does (its page size and cap).
 */
export async function runInstagramAnalyticsFillCommand(): Promise<string> {
  const {
    INSTAGRAM_WEBHOOK_SUBSCRIPTION_SWEEP_MAX_PAGES: ACCOUNT_MAX_PAGES,
    INSTAGRAM_WEBHOOK_SUBSCRIPTION_SWEEP_PAGE_SIZE: ACCOUNT_PAGE_SIZE,
  } = await import(
    '@/domains/app/sub-domains/instagram-account/queues/instagram-account-tasks.queue.js'
  );
  const { runGlobalRetentionWorkerJob } = await import(
    '@/infrastructure/queue/worker-runtime/worker-processor.util.js'
  );
  const { createRetentionInstagramAccountRepository } = await import(
    '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js'
  );
  const { enqueueInstagramDatabaseTask, closeInstagramDatabaseTasksQueue } = await import(
    '@/domains/app/sub-domains/instagram-sending/queues/instagram-database-tasks.queue.js'
  );
  const { INSTAGRAM_ANALYTICS_FILL_JOB_NAME, instagramAnalyticsFillJobId } = await import(
    '@/domains/app/sub-domains/instagram-analytics/queues/instagram-analytics-fill.job.schema.js'
  );
  const { closeDatabase } = await import('@/infrastructure/database/connection.js');
  const organizationPublicIds = new Set<string>();
  let accountCount = 0;
  try {
    let afterId = 0;
    for (let page = 0; page < ACCOUNT_MAX_PAGES; page += 1) {
      const cursor = afterId;
      const accounts = await runGlobalRetentionWorkerJob((databaseHandle) =>
        createRetentionInstagramAccountRepository(
          databaseHandle,
        ).listConnectedForWebhookSubscriptionSweep({ afterId: cursor, limit: ACCOUNT_PAGE_SIZE }),
      );
      accountCount += accounts.length;
      for (const account of accounts) organizationPublicIds.add(account.organizationPublicId);
      const last = accounts.at(-1);
      if (last === undefined || accounts.length < ACCOUNT_PAGE_SIZE) break;
      afterId = last.id;
    }
    for (const organizationPublicId of organizationPublicIds) {
      await enqueueInstagramDatabaseTask({
        jobName: INSTAGRAM_ANALYTICS_FILL_JOB_NAME,
        jobId: instagramAnalyticsFillJobId(organizationPublicId),
        organizationPublicId,
        taskInput: {},
      });
    }
    return `analytics fill: ${accountCount} connected accounts, ${organizationPublicIds.size} organizations, ${organizationPublicIds.size} tasks added`;
  } finally {
    await closeInstagramDatabaseTasksQueue();
    await closeDatabase();
  }
}

async function main(): Promise<void> {
  await import('@/shared/config/load-env-files.js');
  parseCommandLine({ args: process.argv.slice(2), options: {} });
  const line = await runInstagramAnalyticsFillCommand();
  process.stdout.write(`${line}\n`);
}

if (isMain(import.meta.url)) {
  main()
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      process.stderr.write(`✗ ${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    });
}
