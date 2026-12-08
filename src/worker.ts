import '@/shared/config/load-env-files.js';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import {
  initSentry,
  captureException,
  flushSentry,
} from '@/infrastructure/observability/sentry/sentry.js';
import { initPostHog, shutdownPostHog } from '@/infrastructure/observability/posthog/posthog.js';
import { closeBullMQMetricsQueues } from '@/infrastructure/observability/metrics/bullmq-metrics.js';
import { createUnhandledRejectionHandler } from '@/infrastructure/observability/unhandled-rejection.handler.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { closeRedis, connectRedis, redisConnection } from '@/infrastructure/cache/redis.client.js';
import {
  bullmqRedisConnection,
  closeBullMqRedis,
  connectBullMqRedis,
} from '@/infrastructure/cache/bullmq-redis.client.js';
import { warnWhenBullMqSharesCacheRedisHost } from '@/infrastructure/cache/redis-topology-warn.util.js';
import { closeDatabase } from '@/infrastructure/database/connection.js';
import { assertPostgresConnectionBudget } from '@/infrastructure/database/safety/assert-connection-budget.js';
import {
  assertDatabaseRoleRlsSafety,
  assertMaintenanceDatabaseRoleRlsSafety,
} from '@/infrastructure/database/safety/assert-database-rls-safety.js';
import { assertDatabaseTlsVerification } from '@/infrastructure/database/safety/assert-database-tls-safety.js';
import { assertRedisTlsVerification } from '@/infrastructure/cache/assert-redis-tls-safety.js';
import { assertRedisEndpointsEvictionPolicy } from '@/infrastructure/cache/assert-redis-eviction-policy.js';
import { usesSeparateBullMqRedisDatabase } from '@/infrastructure/cache/redis-url.util.js';
import { computeWorkerPostgresPoolDemand } from '@/infrastructure/queue/worker-runtime/worker-connection-budget.js';
import { setWorkerPostgresPoolDemandContext } from '@/infrastructure/queue/worker-runtime/worker-pool-demand-context.js';
import { registerPostgresPoolMetrics } from '@/infrastructure/observability/metrics/db-pool-metrics.js';
import {
  registerDomainWorkers,
  stopRssMonitoring,
  closeDeadLetterQueues,
} from '@/infrastructure/queue/bootstrap.js';
import { drainWorkerHandles } from '@/infrastructure/queue/worker-runtime/worker-close.util.js';
import {
  markWorkerHealthNotReady,
  markWorkerHealthReady,
  startWorkerHealthServer,
  stopWorkerHealthServer,
} from '@/infrastructure/queue/worker-runtime/worker-health.server.js';
import {
  getShutdownWatchdogMs,
  startShutdownBudget,
} from '@/infrastructure/queue/worker-runtime/shutdown-timing.util.js';
import { closeStripeWebhookQueue } from '@/domains/billing/sub-domains/stripe-webhook/queues/stripe-webhook.queue.js';
import { closeSubscriptionSeatSyncQueue } from '@/domains/billing/sub-domains/subscription/queues/subscription-seat-sync.queue.js';
import { closeMailQueue } from '@/infrastructure/mail/queues/mail.queue.js';
import { closeNotificationQueue } from '@/domains/notify/sub-domains/notification/queues/notification.queue.js';
import { closeNotificationContactDetailsQueue } from '@/domains/notify/sub-domains/notification/queues/notification-contact-details.queue.js';
import { closeNotificationWeeklySummaryQueue } from '@/domains/notify/sub-domains/notification/queues/notification-weekly-summary.queue.js';
import { closeWebhookDeliveryQueue } from '@/domains/notify/sub-domains/webhook/webhook-delivery/queues/webhook-delivery.queue.js';
import { closeUserDataExportQueue } from '@/domains/user/sub-domains/user-data-export/queues/user-data-export.queue.js';
import { closeChannelConnectionTokenCheckQueue } from '@/domains/app/sub-domains/channel-connection/queues/channel-connection-token-check.queue.js';
import { closeSubscriptionPlanStateCheckQueue } from '@/domains/billing/sub-domains/subscription/queues/subscription-plan-state-check.queue.js';
import { closeInstagramReconnectNoticeQueue } from '@/domains/app/sub-domains/instagram-account/queues/instagram-reconnect-notice.queue.js';
import { closeInstagramWebhookQueue } from '@/domains/app/sub-domains/instagram-webhook/queues/instagram-webhook.queue.js';
import { closeInstagramSendSlowQueue } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-slow.queue.js';
import { closeInstagramSendFastQueue } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';
import { closeInstagramTasksQueue } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-tasks.queue.js';
import { closeInstagramDatabaseTasksQueue } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-database-tasks.queue.js';

// Initialize Sentry before anything else
initSentry();
// Product analytics (no-op unless POSTHOG_KEY is set).
initPostHog();

process.on('uncaughtException', (error) => {
  captureException({ error, context: { tags: { source: 'worker_uncaughtException' } } });
  logger.fatal({ error }, 'uncaughtException');
  void flushSentry().finally(() => process.exit(1));
});

/**
 * Unhandled-rejection policy: a single un-awaited promise rejection (often from a
 * dependency) should NOT tear down the worker and abandon in-flight jobs, so we
 * meter (`process_unhandled_rejections_total`) + capture + log at error level instead
 * of exiting. We only escalate to a fatal exit if rejections arrive in a sustained
 * burst within a rolling window — a likely systemic failure — letting the supervisor
 * restart a genuinely broken process while tolerating isolated strays. The metric
 * exposes the sub-threshold rate so a persistent failing job path can page before it
 * hides indefinitely. (`uncaughtException` keeps the stricter exit behavior.)
 */
process.on(
  'unhandledRejection',
  createUnhandledRejectionHandler({ process: 'worker', sentrySource: 'worker_unhandledRejection' }),
);

async function main() {
  process.env.MEEPZO_BE_RUNTIME = 'worker';

  /** Fail fast on insecure DB/Redis transport before opening connections. No-op outside hosted. */
  assertDatabaseTlsVerification();
  assertRedisTlsVerification();

  /** Avoids a startup race where the first scheduled job's direct command on the shared
   * `redisConnection` (lazyConnect + enableOfflineQueue:false) fails with
   * "Stream isn't writeable" before the lazy connect completes. */
  await connectRedis();
  await connectBullMqRedis();
  // Notification emails are rendered here, in the recipient's language.
  await initializeI18nextForBackgroundWork();
  warnWhenBullMqSharesCacheRedisHost();
  // An evicting Redis drops job data, locks and idempotency entries — refuse to start on one.
  await assertRedisEndpointsEvictionPolicy({
    cacheClient: redisConnection,
    queueClient: bullmqRedisConnection,
    queuesOnSeparateInstance: usesSeparateBullMqRedisDatabase(),
  });
  setWorkerPostgresPoolDemandContext(computeWorkerPostgresPoolDemand());
  await assertPostgresConnectionBudget({ assertWorkerConcurrency: true });
  await assertDatabaseRoleRlsSafety();
  await assertMaintenanceDatabaseRoleRlsSafety();
  registerPostgresPoolMetrics();

  const { createWorkerContainers } = await import('@/worker-containers.js');
  const workers = await registerDomainWorkers(createWorkerContainers());
  await startWorkerHealthServer();
  markWorkerHealthReady(workers.length);

  const shutdown = async (signal: string) => {
    markWorkerHealthNotReady();
    logger.info({ signal }, 'Worker shutdown requested');
    stopRssMonitoring();

    // Every close step below draws on one budget; the watchdog fires its buffer after it ends.
    startShutdownBudget();
    const watchdogMs = getShutdownWatchdogMs();
    const watchdogTimer = setTimeout(() => {
      logger.error({ watchdogMs }, 'Worker shutdown timeout exceeded');
      process.exit(1);
    }, watchdogMs).unref();

    try {
      /**
       * Order matters: drain workers first so no new DB / Redis work starts, then close
       * DLQ producer queues, then shared infra (Redis, Postgres pool), and finally flush
       * telemetry.
       */
      await stopWorkerHealthServer();
      // K6 (fix-dm-engine-hardening): no new job, started provider calls finish (save included),
      // claimed-but-unstarted sends go back to waiting — all before any queue or pool closes.
      await drainWorkerHandles(workers);
      await Promise.allSettled([
        closeDeadLetterQueues(),
        closeStripeWebhookQueue(),
        closeSubscriptionSeatSyncQueue(), // REQ-4: seat-quantity sync producer queue
        closeMailQueue(),
        closeNotificationQueue(),
        closeNotificationContactDetailsQueue(),
        closeNotificationWeeklySummaryQueue(),
        closeWebhookDeliveryQueue(),
        closeUserDataExportQueue(), // sec-r4-R1: was missing from shutdown sequence
        // Launch IA9: a break enqueues its reconnect notice.
        closeInstagramReconnectNoticeQueue(),
        // feat-instagram-dm-sending MC10: the token check's hourly sweep adds its checks.
        closeChannelConnectionTokenCheckQueue(),
        closeSubscriptionPlanStateCheckQueue(),
        // WH12 / WH15: a job that yielded adds its follow-up; the stuck-event pick-up adds jobs.
        closeInstagramWebhookQueue(),
        // SN2 (R37): the send and task producers — a released turn, a repair duty or a task adds
        // the next ticket.
        closeInstagramSendSlowQueue(),
        closeInstagramSendFastQueue(),
        closeInstagramTasksQueue(),
        closeInstagramDatabaseTasksQueue(),
      ]);
      // Pooled BullMQ clients (queue gauges, readiness depth probes, the Redis-saturation
      // sampler) hold Redis sockets for the process lifetime — release them before the
      // shared connections go.
      await closeBullMQMetricsQueues();
      await Promise.allSettled([closeRedis(), closeBullMqRedis(), closeDatabase()]);
      // Flush pending product-analytics events (no-op when PostHog is disabled).
      await shutdownPostHog();
      await flushSentry();
      clearTimeout(watchdogTimer);
      process.exit(0);
    } catch (error) {
      logger.error({ error }, 'Worker shutdown failed');
      clearTimeout(watchdogTimer);
      process.exit(1);
    }
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  logger.info({ workerCount: workers.length }, 'Worker started');
}

main().catch((error) => {
  captureException({ error, context: { tags: { source: 'worker_startup' } } });
  // sec-r5-runtime: explicit message/stack/name fields are required because
  // pino's default behaviour serialises `Error` objects as `{}` (non-enumerable
  // properties). Without these, the worker startup error in production logs
  // shows only "Worker failed to start" with no context — leaving an operator
  // unable to diagnose why the worker process is restart-looping. The same
  // pattern is applied in `error-handler.middleware.ts` for the HTTP path.
  logger.error(
    {
      error,
      errorMessage: error instanceof Error ? error.message : String(error),
      errorStack: error instanceof Error ? error.stack : undefined,
      errorName: error instanceof Error ? error.name : undefined,
    },
    'Worker failed to start',
  );
  void flushSentry().finally(() => process.exit(1));
});
