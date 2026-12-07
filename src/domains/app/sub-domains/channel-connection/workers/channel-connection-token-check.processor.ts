import { META_PERMISSION_NAMES_MAX } from '@/domains/app/sub-domains/channel-connection/channel-connection.constants.js';
import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  type WorkerDatabaseHandle,
  runGlobalRetentionWorkerJob,
  runOrganizationScopedWorkerJob,
} from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { env } from '@/shared/config/env.config.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { reencryptFieldSecretToCurrentVersion } from '@/shared/utils/security/field-secret-encryption.util.js';
import {
  type InstagramAccountProfile,
  type MetaGraphUsageRecorder,
  debugMetaToken,
  listMetaAssignedInstagramAccounts,
  readInstagramAccountProfile,
  readMetaGrantedPermissions,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { notifyOrganizationKind } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';
import { INSTAGRAM_ACCOUNT_FRONTEND_PATH } from '@/domains/app/sub-domains/instagram-account/instagram-account.constants.js';
import type { ChannelConnectionMetaCallbackService } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta-callback.service.js';
import {
  CHANNEL_CONNECTION_CALLBACK_CHECK_MAX_ATTEMPTS,
  CHANNEL_CONNECTION_CALLBACK_CHECKS_PER_MINUTE,
  CHANNEL_CONNECTION_CALLBACK_CHECKS_PER_MINUTE_SLOW,
  CHANNEL_CONNECTION_CALLBACK_CHECK_SLOW_FROM_PERCENT,
  CHANNEL_CONNECTION_CALLBACK_CHECK_STOP_FROM_PERCENT,
  channelConnectionCallbackCheckRetryDelayMs,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-check.constants.js';
import {
  type ChannelConnectionPendingCheck,
  createRetentionChannelConnectionCheckRepository,
  createWorkerChannelConnectionCheckRepository,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-check.repository.js';
import {
  MetaGraphApiError,
  describeMetaGraphError,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { isMetaTokenRefused } from '@/domains/app/sub-domains/channel-connection/channel-connection-error.util.js';
import {
  type ChannelConnectionKey,
  createRetentionChannelConnectionRepository,
  createWorkerChannelConnectionRepository,
} from '@/domains/app/sub-domains/channel-connection/channel-connection.repository.js';
import { createWorkerChannelConnectionTokenRepository } from '@/domains/app/sub-domains/channel-connection/channel-connection-token.repository.js';
import type { ChannelConnectionService } from '@/domains/app/sub-domains/channel-connection/channel-connection.service.js';
import type {
  ChannelConnectionAccount,
  ChannelConnectionAccountPort,
} from '@/domains/app/sub-domains/channel-connection/channel-connection.types.js';
import type { ChannelConnectionUsageService } from '@/domains/app/sub-domains/channel-connection/channel-connection-usage.service.js';
import {
  type ChannelConnectionTokenCheckJobData,
  enqueueChannelConnectionTokenChecks,
} from '@/domains/app/sub-domains/channel-connection/queues/channel-connection-token-check.queue.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import {
  CHANNEL_CONNECTION_TOKEN_CHECK_INTERVAL_MS,
  CHANNEL_CONNECTION_TOKEN_CHECK_SWEEP_MAX_PAGES,
  CHANNEL_CONNECTION_TOKEN_CHECK_SWEEP_PAGE_SIZE,
  CHANNEL_CONNECTION_TOKEN_EXPIRY_WARNING_DAYS,
  CHANNEL_CONNECTION_UNPICKED_KEEP_DAYS,
} from './channel-connection-token-check.constants.js';

/**
 * What a failed Meta call of the token check means (MC10, MC11): `break` — Meta refused the token
 * itself (code 190), every account of the connection leaves `connected`; `permission` — Meta
 * refused a permission (code 10 or 200–299: the account is not Business or Creator any more, or a
 * permission was not granted — P354), only what that call read is touched; `defer` — Meta is down
 * or busy, its circuit is open, or the call failed on the way, nothing changes and a later sweep
 * tries again; `refused` — Meta refused only this request; `own_failure` — not Meta's answer but
 * ours (a token that does not decrypt, a missing Meta app setting, a code error), which no later
 * sweep cures by itself.
 *
 * @remarks
 * - **Algorithm:** filled by {@link classifyChannelConnectionTokenCheckFailure}.
 * - **Failure modes:** none — a value.
 * - **Side effects:** none.
 * - **Notes:** a code-10 "outside the messaging window" answer is `refused` in the client (D32),
 *   so it never breaks anything here. The daily check rethrows `own_failure` (the queue's attempts,
 *   then its dead-letter queue and one Sentry issue — fix-token-check-own-failure P-D2); the
 *   callback check has its own rule, {@link classifyChannelConnectionCallbackCheckFailure}, which
 *   fails it at once (fix-callback-check-head-of-line P-D6); the Instagram account jobs break nothing
 *   on it (P-D4).
 */
export type ChannelConnectionTokenCheckFailureAction =
  | 'break'
  | 'permission'
  | 'defer'
  | 'refused'
  | 'own_failure';

/**
 * Classes one failed Meta call of the token check (MC10): Meta's code 190 breaks the connection,
 * any other `auth` answer is a permission refusal, a `refused` answer is kept as this check's
 * error, Meta down or busy defers the check, and anything that is not Meta's answer is our own
 * failure.
 *
 * @remarks
 * - **Algorithm:** a failure that is not a `MetaGraphApiError` → `own_failure` (every network
 *   failure, timeout, 5xx and open circuit is already a `MetaGraphApiError` — `callMetaGraph` wraps
 *   it — so only our own failures reach here, such as the client's token decryption throwing
 *   before the call left); code 190 (`isMetaTokenRefused`, the routes' own test) → `break`; any other
 *   `MetaGraphApiError` of class `auth` (codes 10, 200–299) → `permission` (P354); `refused` →
 *   `refused`; `throttled` or `outage` (an open `metaGraphCircuit`, a timeout, a 5xx) → `defer`.
 * - **Failure modes:** none — pure.
 * - **Side effects:** none.
 * - **Notes:** exported for the unit test and for the Instagram account jobs (set-up, subscription
 *   check, starter-question sync — ROUTE row R40), which break the account alone on `break` and
 *   `permission`; the launch daily check's own classifier went with it at the R40 × R51 merge.
 *   Until fix-token-check-own-failure an own failure was `defer`, so a token that did not decrypt
 *   was deferred every hour, silently.
 */
export function classifyChannelConnectionTokenCheckFailure(
  error: unknown,
): ChannelConnectionTokenCheckFailureAction {
  if (!(error instanceof MetaGraphApiError)) return 'own_failure';
  if (isMetaTokenRefused(error)) return 'break';
  if (error.errorClass === 'auth') return 'permission';
  if (error.errorClass === 'refused') return 'refused';
  return 'defer';
}

/**
 * What a failed `debug_token` call means for a callback check (B-02): `defer` — try it later, after
 * the doubling wait; `fail` — decide it `failed` now.
 *
 * @remarks
 * - **Algorithm:** the answer of {@link classifyChannelConnectionCallbackCheckFailure}.
 * - **Failure modes:** none — type only.
 * - **Side effects:** none.
 * - **Notes:** narrower than {@link ChannelConnectionTokenCheckFailureAction}: a callback check
 *   never breaks a connection on its own — it revokes only on Meta's `isValid: false`.
 */
export type ChannelConnectionCallbackCheckFailureAction = 'defer' | 'fail';

/**
 * Classes one failed `debug_token` call of the paced callback check (fix-callback-check-head-of-line
 * B-02, P-D6): only a failure a later try can get past is deferred.
 *
 * @remarks
 * - **Algorithm:** a `MetaGraphApiError` of class `throttled` → `defer`; of class `outage` → `defer`
 *   when the outbound layer saw it (a 5xx, a timeout, a network error, an open circuit, an abort, an
 *   error it did not recognise), `fail` when Meta answered without the field the call reads
 *   (`buildMetaGraphMalformedAnswerError`, marked `isMalformedAnswer`); any other class (`auth`,
 *   `refused`) → `fail`; an error that
 *   is not Meta's (a token that cannot be decrypted — a retired key, a bad auth tag) → `fail`.
 * - **Failure modes:** none — pure.
 * - **Side effects:** none.
 * - **Notes:** the callback check's own rule; {@link classifyChannelConnectionTokenCheckFailure}
 *   stays the daily check's and the Instagram account jobs' (P-D7), whose deferrals the hourly sweep
 *   re-adds. A deferred check waits out a doubling backoff and fails at
 *   `CHANNEL_CONNECTION_CALLBACK_CHECK_MAX_ATTEMPTS` tries, so it never holds the queue's front.
 */
export function classifyChannelConnectionCallbackCheckFailure(
  error: unknown,
): ChannelConnectionCallbackCheckFailureAction {
  if (!(error instanceof MetaGraphApiError)) return 'fail';
  if (error.errorClass === 'throttled') return 'defer';
  if (error.errorClass !== 'outage') return 'fail';
  return error.isMalformedAnswer ? 'fail' : 'defer';
}

/**
 * The service steps the token check drives — the connection's guarded break (MC11) and the
 * account port's single-account break, profile refresh and account list (1B, 2), plus the usage
 * recorder of every Meta call (MC19).
 *
 * @remarks
 * - **Algorithm:** structural picks, so the processor depends only on the methods it calls.
 * - **Failure modes:** none — type only.
 * - **Side effects:** none on this type.
 * - **Notes:** supplied by the worker composition root (`appDomain`'s channel connection service,
 *   channel account service and usage service), never built here.
 */
export interface ChannelConnectionTokenCheckServices {
  connectionService: Pick<ChannelConnectionService, 'markConnectionBroken'>;
  accountPort: Pick<
    ChannelConnectionAccountPort,
    'listAccountsOfConnections' | 'markAccountBroken' | 'refreshAccountProfile'
  >;
  usageService?:
    | (Pick<ChannelConnectionUsageService, 'buildUsageRecorder'> &
        Partial<Pick<ChannelConnectionUsageService, 'readAppUsagePercent'>>)
    | undefined;
  /**
   * The one revoke of Meta's callbacks (fix-dm-engine-hardening CC1): the paced callback-check duty
   * calls it when Meta's `debug_token` says a connection's token is invalid. Absent → the duty is
   * logged and skipped.
   */
  metaCallbackService?:
    | Pick<ChannelConnectionMetaCallbackService, 'revokeConfirmedInvalidConnection'>
    | undefined;
  /** Meta's `debug_token` (CC1); the real client by default, a fake in tests. */
  debugToken?: typeof debugMetaToken | undefined;
  /** The owner notices of the duty (CC4); notify's `notifyOrganizationKind` by default. */
  notifyOrganization?: typeof notifyOrganizationKind | undefined;
  /**
   * The 10-minute webhook subscription sweep (WC-25, ROUTE row R40) that rides this queue — the
   * Instagram account jobs' `runInstagramWebhookSubscriptionCheckSweep`, wired by the worker
   * registry so this sub-domain never imports the account jobs. Absent → the sweep job is logged
   * and skipped.
   */
  webhookSubscriptionSweep?: (() => Promise<unknown>) | undefined;
}

/**
 * What one connection's token check did.
 *
 * @remarks
 * - **Algorithm:** `skipped` — the connection is not `connected` any more (or has no token);
 *   `revoked_unpicked` — no account was picked from it within
 *   {@link CHANNEL_CONNECTION_UNPICKED_KEEP_DAYS} days of its last login, so it was revoked and its
 *   token deleted (feat-meta-connect-flow CN9);
 *   `deferred` — Meta was down or busy, nothing changed; `broken` — Meta refused the token at
 *   `step` and the connection was broken (`isWinner` false when another caller broke it first);
 *   `refused` — Meta refused the account-list read, its codes kept as `last_check_error`;
 *   `permission_missing` — Meta refused the account-list read for a permission (P354): its codes
 *   kept, the granted permissions re-read into `scopes` (`scopesRefreshed`) and the accounts' own
 *   lists narrowed to them (U-D27);
 *   `checked` — the counts of accounts refreshed, found missing and refused for a permission
 *   (`permissionRefusedCount`), whether the list was read in full (`isListComplete`, P353) and
 *   whether the token ends soon (`isExpiringSoon`, P355);
 *   `superseded` — a reconnect replaced the token the check read before its `step`'s write
 *   (`assigned_accounts`, `profile` or `stamp`), so nothing was written (fix-check-reconnect-race).
 *   `reencrypted` tells whether the token moved off an old key version (S26).
 * - **Failure modes:** none — a return shape (Bull Board shows it as the job's return value).
 * - **Side effects:** none.
 * - **Notes:** logged as `app.channel_connection.token_check.completed`.
 */
export type ChannelConnectionTokenCheckResult =
  | { outcome: 'skipped'; reason: 'not_connected' | 'token_missing' }
  | { outcome: 'revoked_unpicked' }
  | { outcome: 'deferred'; step: 'assigned_accounts' | 'profile'; reencrypted: boolean }
  | {
      outcome: 'superseded';
      step: 'assigned_accounts' | 'profile' | 'stamp';
      reencrypted: boolean;
    }
  | {
      outcome: 'broken';
      step: 'assigned_accounts' | 'profile';
      isWinner: boolean;
      reencrypted: boolean;
    }
  | { outcome: 'refused'; reencrypted: boolean }
  | { outcome: 'permission_missing'; scopesRefreshed: boolean; reencrypted: boolean }
  | {
      outcome: 'checked';
      refreshedCount: number;
      missingCount: number;
      permissionRefusedCount: number;
      isListComplete: boolean;
      isExpiringSoon: boolean;
      reencrypted: boolean;
    };

/** The connection, its token and accounts, and what one check works with. */
interface TokenCheckTarget {
  organizationPublicId: string;
  connection: ChannelConnectionKey & { publicId: string };
  encryptedAccessToken: string;
  /** The token's end (`channel_connection_tokens.expires_at`), `null` when it never ends. */
  tokenExpiresAt: Date | null;
  accounts: ChannelConnectionAccount[];
  reencrypted: boolean;
  services: ChannelConnectionTokenCheckServices;
  recordUsage: MetaGraphUsageRecorder | undefined;
  requestId: string;
}

/** The snapshot of the first unit: the connection, its token (re-encrypted first) and accounts. */
async function readTarget({
  jobData,
  services,
}: {
  jobData: Pick<
    ChannelConnectionTokenCheckJobData,
    'organizationPublicId' | 'channelConnectionPublicId'
  >;
  services: ChannelConnectionTokenCheckServices;
}): Promise<
  | { outcome: 'skipped'; reason: 'not_connected' | 'token_missing' }
  | { outcome: 'revoked_unpicked' }
  | Omit<TokenCheckTarget, 'services' | 'recordUsage' | 'requestId'>
> {
  const { organizationPublicId, channelConnectionPublicId } = jobData;
  return runOrganizationScopedWorkerJob({
    job: { organizationPublicId },
    processor: async (databaseHandle) => {
      const connection = await createWorkerChannelConnectionRepository(
        databaseHandle,
      ).findByPublicIdInOrganization({ organizationPublicId, channelConnectionPublicId });
      if (connection === null || connection.status !== 'connected') {
        return { outcome: 'skipped' as const, reason: 'not_connected' as const };
      }
      const key: ChannelConnectionKey = {
        organizationId: connection.organization_id,
        channelConnectionId: connection.id,
      };
      const tokenRepository = createWorkerChannelConnectionTokenRepository(databaseHandle);
      // CN9: a login nobody picked from within the keep days is revoked, its token deleted.
      const unpickedBefore = new Date(
        Date.now() - CHANNEL_CONNECTION_UNPICKED_KEEP_DAYS * MILLISECONDS_PER_DAY,
      );
      if (connection.connected_at < unpickedBefore) {
        const connectionRepository = createWorkerChannelConnectionRepository(databaseHandle);
        // The pick's organization lock first, so a pick in flight commits before the guarded revoke.
        await connectionRepository.lockOrganizationForAccountLimit(connection.organization_id);
        const isRevoked = await connectionRepository.revokeUnpicked({
          ...key,
          connectedBefore: unpickedBefore,
        });
        if (isRevoked) {
          await tokenRepository.deleteByConnection(key);
          return { outcome: 'revoked_unpicked' as const };
        }
      }
      const token = await tokenRepository.findByConnection(key);
      if (token === null) return { outcome: 'skipped' as const, reason: 'token_missing' as const };
      // S26: a token still on an old key version moves to the current one; the plain token never
      // leaves the field-secret util. The guarded write leaves a token a reconnect replaced alone.
      let encryptedAccessToken = token.encryptedAccessToken;
      let reencrypted = false;
      const moved = reencryptFieldSecretToCurrentVersion(encryptedAccessToken);
      if (moved !== null) {
        reencrypted = await tokenRepository.replaceEncryptedAccessToken({
          ...key,
          previousEncryptedAccessToken: encryptedAccessToken,
          encryptedAccessToken: moved,
        });
        if (reencrypted) encryptedAccessToken = moved;
      }
      const accounts = await services.accountPort.listAccountsOfConnections({
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
        organizationId: connection.organization_id,
        channelConnectionIds: [connection.id],
      });
      return {
        organizationPublicId,
        connection: { ...key, publicId: connection.public_id },
        encryptedAccessToken,
        tokenExpiresAt: token.expiresAt,
        accounts,
        reencrypted,
      };
    },
  });
}

/**
 * fix-check-reconnect-race: runs a check's write on Meta's answer only while the connection still
 * holds the token the check read — in one organization unit that first locks the connection row
 * (the row a login's upsert locks first, so a reconnect in flight commits before; lock order
 * connection → token → accounts, as the login and route 5's disconnect — a login that moves the last
 * account off another connection locks that account first, a rare cycle Postgres resolves by
 * aborting one side, P-D11), then re-reads the token in a new statement. A service the
 * write calls joins this unit (same-organization reuse). A changed or missing token → `superseded`,
 * nothing written.
 */
async function whileTokenUnchanged<TResult>({
  organizationPublicId,
  connection,
  encryptedAccessToken,
  write,
}: {
  organizationPublicId: string;
  connection: ChannelConnectionKey;
  /** The ciphertext the check sent to Meta. */
  encryptedAccessToken: string;
  write: (databaseHandle: WorkerDatabaseHandle) => Promise<TResult>;
}): Promise<{ isSuperseded: true } | { isSuperseded: false; result: TResult }> {
  return runOrganizationScopedWorkerJob({
    job: { organizationPublicId },
    processor: async (databaseHandle) => {
      const locked =
        await createWorkerChannelConnectionRepository(databaseHandle).lockById(connection);
      const token =
        locked === null
          ? null
          : await createWorkerChannelConnectionTokenRepository(databaseHandle).findByConnection(
              connection,
            );
      if (token?.encryptedAccessToken !== encryptedAccessToken) {
        return { isSuperseded: true as const };
      }
      return { isSuperseded: false as const, result: await write(databaseHandle) };
    },
  });
}

/** {@link whileTokenUnchanged} for the token check's target. */
function whileTargetTokenUnchanged<TResult>({
  target,
  write,
}: {
  target: TokenCheckTarget;
  write: (databaseHandle: WorkerDatabaseHandle) => Promise<TResult>;
}): Promise<{ isSuperseded: true } | { isSuperseded: false; result: TResult }> {
  return whileTokenUnchanged({
    organizationPublicId: target.organizationPublicId,
    connection: {
      organizationId: target.connection.organizationId,
      channelConnectionId: target.connection.channelConnectionId,
    },
    encryptedAccessToken: target.encryptedAccessToken,
    write,
  });
}

/** The check's end when a reconnect replaced its token before `step`'s write — logged, nothing written. */
function supersededResult({
  target,
  step,
}: {
  target: TokenCheckTarget;
  step: 'assigned_accounts' | 'profile' | 'stamp';
}): ChannelConnectionTokenCheckResult {
  logger.info(
    {
      organizationPublicId: target.organizationPublicId,
      channelConnectionPublicId: target.connection.publicId,
      step,
    },
    'app.channel_connection.token_check.superseded',
  );
  return { outcome: 'superseded', step, reencrypted: target.reencrypted };
}

/** MC11: the connection and every `connected` account of it `error`, through the service. */
async function breakConnection({
  target,
  error,
  step,
}: {
  target: TokenCheckTarget;
  error: unknown;
  step: 'assigned_accounts' | 'profile';
}): Promise<ChannelConnectionTokenCheckResult> {
  const broken = await whileTargetTokenUnchanged({
    target,
    write: () =>
      target.services.connectionService.markConnectionBroken({
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: target.organizationPublicId }),
        channelConnection: {
          organizationId: target.connection.organizationId,
          channelConnectionId: target.connection.channelConnectionId,
        },
        lastCheckError: describeMetaGraphError(error),
        requestId: target.requestId,
      }),
  });
  if (broken.isSuperseded) return supersededResult({ target, step });
  const isWinner = broken.result;
  logger.warn(
    {
      organizationPublicId: target.organizationPublicId,
      channelConnectionPublicId: target.connection.publicId,
      step,
      isWinner,
      failure: describeMetaGraphError(error),
    },
    'app.channel_connection.token_check.broken',
  );
  return { outcome: 'broken', step, isWinner, reencrypted: target.reencrypted };
}

/**
 * The check's stamp: `last_checked_at` now, `last_check_error` cleared, Meta's codes or the
 * expiry flag; `scopes` replaced when given (P354), every account's own non-null list of the
 * connection narrowed to it in the same unit (change-instagram-ux-polish U-D27) — only while the
 * token is still the one the check read. Returns `false` when a reconnect replaced it (nothing
 * written, fix-check-reconnect-race).
 */
async function recordCheck({
  target,
  lastCheckError,
  scopes,
}: {
  target: TokenCheckTarget;
  lastCheckError: string | null;
  scopes?: readonly string[] | undefined;
}): Promise<boolean> {
  const stamped = await whileTargetTokenUnchanged({
    target,
    write: (databaseHandle) =>
      createWorkerChannelConnectionRepository(databaseHandle).recordTokenCheck({
        organizationId: target.connection.organizationId,
        channelConnectionId: target.connection.channelConnectionId,
        lastCheckError,
        scopes,
      }),
  });
  return !stamped.isSuperseded;
}

/**
 * MC10 / P354: Meta refused the account-list read for a permission (code 10, 200–299) — the token
 * still works, so nothing breaks. The granted permissions are re-read (best effort) into the
 * connection's `scopes`, so the feature check (P50) answers `permission_not_granted` — reconnect to
 * allow it — and Meta's codes are kept as `last_check_error`.
 */
async function recordPermissionMissing({
  target,
  error,
}: {
  target: TokenCheckTarget;
  error: unknown;
}): Promise<ChannelConnectionTokenCheckResult> {
  let scopes: string[] | undefined;
  try {
    const granted = await readMetaGrantedPermissions({
      encryptedAccessToken: target.encryptedAccessToken,
      requestId: target.requestId,
      recordUsage: target.recordUsage,
    });
    scopes = [...new Set(granted)].slice(0, META_PERMISSION_NAMES_MAX);
  } catch (permissionError) {
    logger.warn(
      {
        organizationPublicId: target.organizationPublicId,
        channelConnectionPublicId: target.connection.publicId,
        failure: describeMetaGraphError(permissionError),
      },
      'app.channel_connection.token_check.permissions_unread',
    );
  }
  const isStamped = await recordCheck({
    target,
    lastCheckError: describeMetaGraphError(error),
    scopes,
  });
  if (!isStamped) return supersededResult({ target, step: 'assigned_accounts' });
  logger.warn(
    {
      organizationPublicId: target.organizationPublicId,
      channelConnectionPublicId: target.connection.publicId,
      failure: describeMetaGraphError(error),
      scopesRefreshed: scopes !== undefined,
    },
    'app.channel_connection.token_check.permission_missing',
  );
  return {
    outcome: 'permission_missing',
    scopesRefreshed: scopes !== undefined,
    reencrypted: target.reencrypted,
  };
}

/**
 * P355: the `last_check_error` of a passing check — `null`, or `token_expires_soon (expires_at …)`
 * when the token ends within {@link CHANNEL_CONNECTION_TOKEN_EXPIRY_WARNING_DAYS} days (a
 * configuration whose token ends — Meta refuses it with code 190 once it has).
 */
function readExpiryFlag({ target, now }: { target: TokenCheckTarget; now: Date }): string | null {
  if (target.tokenExpiresAt === null) return null;
  const warnFrom =
    target.tokenExpiresAt.getTime() -
    CHANNEL_CONNECTION_TOKEN_EXPIRY_WARNING_DAYS * MILLISECONDS_PER_DAY;
  return now.getTime() >= warnFrom
    ? `token_expires_soon (expires_at ${target.tokenExpiresAt.toISOString()})`
    : null;
}

/** The profile read of one present account, or the failure's action. */
async function readProfile({
  target,
  account,
}: {
  target: TokenCheckTarget;
  account: ChannelConnectionAccount;
}): Promise<
  InstagramAccountProfile | { failure: ChannelConnectionTokenCheckFailureAction; error: unknown }
> {
  try {
    return await readInstagramAccountProfile({
      encryptedAccessToken: target.encryptedAccessToken,
      instagramUserId: account.providerAccountId,
      requestId: target.requestId,
      recordUsage: target.recordUsage,
    });
  } catch (error) {
    return { failure: classifyChannelConnectionTokenCheckFailure(error), error };
  }
}

/** One account of {@link checkAccounts}: what its step did, or the check's end (a break, a defer). */
type AccountCheckOutcome =
  | 'missing'
  | 'permission_refused'
  | 'refreshed'
  | 'unchanged'
  | ChannelConnectionTokenCheckResult;

/** What the token check knows of the assigned list (P353). */
interface AssignedList {
  ids: ReadonlySet<string>;
  /** `false` when the read stopped at the page cap — an account missing from it is not marked. */
  isComplete: boolean;
}

/**
 * The profile read's refusal for one account ({@link checkOneAccount}): a token refusal breaks the
 * connection, a transient one defers, a permission refusal breaks the account alone (P354), our own
 * failure (a token that does not decrypt) is rethrown for the queue's attempts, any other refusal is
 * logged and leaves the account as it is.
 */
async function handleProfileFailure({
  target,
  account,
  scope,
  profile,
}: {
  target: TokenCheckTarget;
  account: TokenCheckTarget['accounts'][number];
  scope: OrganizationPrincipalDatabaseScope;
  profile: Extract<Awaited<ReturnType<typeof readProfile>>, { failure: unknown }>;
}): Promise<AccountCheckOutcome> {
  if (profile.failure === 'break') {
    return breakConnection({ target, error: profile.error, step: 'profile' });
  }
  if (profile.failure === 'defer') {
    return { outcome: 'deferred', step: 'profile', reencrypted: target.reencrypted };
  }
  // Not Meta's answer but ours: no later sweep cures it, so the queue's attempts and its dead
  // letter make it seen (fix-token-check-own-failure P-D2) — never a silent defer.
  if (profile.failure === 'own_failure') throw profile.error;
  if (profile.failure === 'permission') {
    // P354: Meta refused this account alone (code 10 — not Business or Creator any more, or a
    // permission not granted): it breaks alone, its reconnect notice and its lanes stopped.
    logger.warn(
      {
        organizationPublicId: target.organizationPublicId,
        channelAccountPublicId: account.publicId,
        failure: describeMetaGraphError(profile.error),
      },
      'app.channel_connection.token_check.profile_permission_refused',
    );
    const broken = await whileTargetTokenUnchanged({
      target,
      write: () =>
        target.services.accountPort.markAccountBroken({
          scope,
          organizationId: target.connection.organizationId,
          channelAccountId: account.internalId,
          requestId: target.requestId,
          stopReason: 'wrong_permission',
        }),
    });
    if (broken.isSuperseded) return supersededResult({ target, step: 'profile' });
    return broken.result ? 'permission_refused' : 'unchanged';
  }
  logger.warn(
    {
      organizationPublicId: target.organizationPublicId,
      channelAccountPublicId: account.publicId,
      failure: describeMetaGraphError(profile.error),
    },
    'app.channel_connection.token_check.profile_refused',
  );
  return 'unchanged';
}

/**
 * MC10 for one connected Instagram account: missing from a list read in full → it breaks alone
 * (`account_not_shared`); present → its profile, a permission refusal of which breaks it alone
 * (`wrong_permission`, P354); missing from a capped list → left alone (P353).
 */
async function checkOneAccount({
  target,
  account,
  assigned,
}: {
  target: TokenCheckTarget;
  account: TokenCheckTarget['accounts'][number];
  assigned: AssignedList;
}): Promise<AccountCheckOutcome> {
  const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId: target.organizationPublicId });
  if (!assigned.ids.has(account.providerAccountId)) {
    if (!assigned.isComplete) return 'unchanged';
    // §25.9: the business no longer shares this account — it breaks alone (CA4).
    const broken = await whileTargetTokenUnchanged({
      target,
      write: () =>
        target.services.accountPort.markAccountBroken({
          scope,
          organizationId: target.connection.organizationId,
          channelAccountId: account.internalId,
          requestId: target.requestId,
          stopReason: 'account_not_shared',
        }),
    });
    if (broken.isSuperseded) return supersededResult({ target, step: 'assigned_accounts' });
    return broken.result ? 'missing' : 'unchanged';
  }
  const profile = await readProfile({ target, account });
  if ('failure' in profile) return handleProfileFailure({ target, account, scope, profile });
  const isRefreshed = await target.services.accountPort.refreshAccountProfile({
    scope,
    organizationId: target.connection.organizationId,
    channelAccountId: account.internalId,
    profile,
  });
  return isRefreshed ? 'refreshed' : 'unchanged';
}

/** MC10 for the accounts: a missing one breaks alone; a present one gets its profile refreshed. */
async function checkAccounts({
  target,
  assigned,
}: {
  target: TokenCheckTarget;
  assigned: AssignedList;
}): Promise<
  | ChannelConnectionTokenCheckResult
  | { refreshedCount: number; missingCount: number; permissionRefusedCount: number }
> {
  let refreshedCount = 0;
  let missingCount = 0;
  let permissionRefusedCount = 0;
  for (const account of target.accounts) {
    if (account.connectionStatus !== 'connected' || account.channel !== 'instagram') continue;
    const outcome = await checkOneAccount({ target, account, assigned });
    if (outcome === 'missing') missingCount += 1;
    else if (outcome === 'permission_refused') permissionRefusedCount += 1;
    else if (outcome === 'refreshed') refreshedCount += 1;
    else if (outcome !== 'unchanged') return outcome;
  }
  return { refreshedCount, missingCount, permissionRefusedCount };
}

/**
 * The account-list read's refusal (MC10, MC11, P354): our own failure (a token that does not
 * decrypt) is rethrown for the queue's attempts (fix-token-check-own-failure P-D2), a token refusal
 * breaks the connection, a permission refusal re-reads the permissions, a transient one defers, any
 * other is stamped as `refused` — each write only while the token is still the one the check read.
 */
async function handleAssignedListFailure({
  target,
  error,
}: {
  target: TokenCheckTarget;
  error: unknown;
}): Promise<ChannelConnectionTokenCheckResult> {
  const failure = classifyChannelConnectionTokenCheckFailure(error);
  // Not Meta's answer but ours (a token that does not decrypt): rethrown for the queue's
  // attempts and dead letter, never deferred (fix-token-check-own-failure P-D2).
  if (failure === 'own_failure') throw error;
  if (failure === 'break') return breakConnection({ target, error, step: 'assigned_accounts' });
  if (failure === 'permission') return recordPermissionMissing({ target, error });
  if (failure === 'defer') {
    logger.warn(
      {
        organizationPublicId: target.organizationPublicId,
        channelConnectionPublicId: target.connection.publicId,
        failure: describeMetaGraphError(error),
      },
      'app.channel_connection.token_check.deferred',
    );
    return { outcome: 'deferred', step: 'assigned_accounts', reencrypted: target.reencrypted };
  }
  const isStamped = await recordCheck({ target, lastCheckError: describeMetaGraphError(error) });
  if (!isStamped) return supersededResult({ target, step: 'assigned_accounts' });
  return { outcome: 'refused', reencrypted: target.reencrypted };
}

/**
 * The daily token check of one organization's channel connection (routes-final § 1 MC10, MC11;
 * WC-34; P17): the token and its list of accounts, each connected account's profile, the old-key
 * token moved (S26).
 *
 * @remarks
 * - **Algorithm:** every database step runs in the organization's job scope
 *   (`runOrganizationScopedWorkerJob`, K8) and every Meta call outside any database context.
 *   (1) Read the connection by its public id — not `connected` → skipped; last login older than
 *   {@link CHANNEL_CONNECTION_UNPICKED_KEEP_DAYS} days with no account that is not revoked → revoked
 *   and its token deleted, nothing else (feat-meta-connect-flow CN9, one guarded statement) — its
 *   token (none →
 *   skipped, logged) and its not-revoked accounts; a token on an old key version is re-encrypted
 *   onto the current one in the same unit (S26). (2) `GET /me/assigned_instagram_accounts`, every
 *   page (P353). (3) Each `connected` Instagram account: missing from a list read in full → that
 *   account `error` alone (`account_not_shared` stop, its reconnect notice — CA4; never from a list
 *   the page cap cut); present → `GET /{instagram_user_id}` and the profile written with the
 *   channel account's `display_name` (P17). (4) `last_checked_at` now, `last_check_error` cleared —
 *   or `token_expires_soon (expires_at …)` when a dated token ends within
 *   {@link CHANNEL_CONNECTION_TOKEN_EXPIRY_WARNING_DAYS} days (P355).
 * - **Failure modes:** Meta refusing the token itself (code 190) at any call →
 *   `ChannelConnectionService.markConnectionBroken` (the connection and every connected account
 *   `error`, their lanes stopped, one reconnect notice per account — MC11, WC-46); another `auth`
 *   answer (codes 10, 200–299 — P354) on the list → nothing breaks, the granted permissions re-read
 *   into `scopes` and the codes stamped (`permission_missing`), on a profile → that account `error`
 *   alone (`wrong_permission` stop, its reconnect notice); Meta down, busy or its circuit open →
 *   `deferred`, nothing changes and the next hourly sweep adds the connection again (F3: the worker
 *   is never paused); Meta refusing the account list (`refused`) → stamped with its codes; a refused
 *   profile read is logged and skipped. Every write on Meta's answer — a break, an account's break,
 *   the stamp — runs only while the connection still holds the token the check read (the
 *   connection row locked, the token re-read): a reconnect meanwhile → `superseded`, nothing
 *   written, the next check reads the new token (fix-check-reconnect-race). Our own failures (the
 *   database, a token that does not decrypt — `own_failure` at the list or a profile read) are
 *   rethrown unchanged and take the queue's attempts, then its dead-letter queue and one Sentry
 *   issue. The failing step writes nothing and the check is not stamped; at a profile read, the
 *   earlier accounts' writes (a profile refresh, a guarded break) stand and are safe to repeat on
 *   the retry — a token that does not decrypt fails at the list read first
 *   (fix-token-check-own-failure P-D2).
 * - **Side effects:** Meta calls (their usage recorded per connection, MC19); writes the
 *   connection's check columns, the token's ciphertext (S26), profiles and display names; a break
 *   enqueues reconnect notices after its commit.
 * - **Notes:** safe to repeat — one job per connection per hour (the job id), a checked connection
 *   is not due for 24 hours, the breaks are guarded (only the winner tells), the profile write is
 *   the same data. Reads the token table through the worker token repository — a path
 *   `channel-connection-token-isolation.policy.unit.test.ts` allows (MC9); it hands the client the
 *   ciphertext only.
 */
export async function processChannelConnectionTokenCheckJob({
  jobData,
  services,
  requestId,
}: {
  jobData: Pick<
    ChannelConnectionTokenCheckJobData,
    'organizationPublicId' | 'channelConnectionPublicId'
  >;
  services: ChannelConnectionTokenCheckServices;
  /** The job's id, as the request id of the Meta calls (`X-Request-Id`). */
  requestId: string;
}): Promise<ChannelConnectionTokenCheckResult> {
  const { organizationPublicId, channelConnectionPublicId } = jobData;
  const snapshot = await readTarget({ jobData, services });
  if ('outcome' in snapshot && snapshot.outcome === 'revoked_unpicked') {
    logger.info(
      { organizationPublicId, channelConnectionPublicId },
      'app.channel_connection.token_check.revoked_unpicked',
    );
    return snapshot;
  }
  if ('outcome' in snapshot) {
    if (snapshot.reason === 'token_missing') {
      // A connected connection keeps its token until it is revoked (MC8).
      logger.error(
        { organizationPublicId, channelConnectionPublicId },
        'app.channel_connection.token_check.token_missing',
      );
    }
    return snapshot;
  }
  const target: TokenCheckTarget = {
    ...snapshot,
    services,
    requestId,
    recordUsage: services.usageService?.buildUsageRecorder({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
      channelConnectionPublicId,
    }),
  };

  let assigned: AssignedList;
  try {
    const list = await listMetaAssignedInstagramAccounts({
      encryptedAccessToken: target.encryptedAccessToken,
      requestId,
      recordUsage: target.recordUsage,
    });
    assigned = {
      ids: new Set(list.accounts.map((account) => account.instagramUserId)),
      isComplete: list.isComplete,
    };
    if (!list.isComplete) {
      logger.warn(
        { organizationPublicId, channelConnectionPublicId, listedCount: list.accounts.length },
        'app.channel_connection.token_check.assigned_list_capped',
      );
    }
  } catch (error) {
    return handleAssignedListFailure({ target, error });
  }

  const accounts = await checkAccounts({ target, assigned });
  if ('outcome' in accounts) return accounts;
  const expiryFlag = readExpiryFlag({ target, now: new Date() });
  const isStamped = await recordCheck({ target, lastCheckError: expiryFlag });
  if (!isStamped) return supersededResult({ target, step: 'stamp' });
  if (expiryFlag !== null) {
    logger.warn(
      { organizationPublicId, channelConnectionPublicId, expiresAt: target.tokenExpiresAt },
      'app.channel_connection.token_check.token_expires_soon',
    );
  }
  const result: ChannelConnectionTokenCheckResult = {
    outcome: 'checked',
    ...accounts,
    isListComplete: assigned.isComplete,
    isExpiringSoon: expiryFlag !== null,
    reencrypted: target.reencrypted,
  };
  logger.info(
    { organizationPublicId, channelConnectionPublicId, ...result },
    'app.channel_connection.token_check.completed',
  );
  return result;
}

/**
 * What one sweep did.
 *
 * @remarks
 * - **Algorithm:** `listedCount` due connections were read, `addedCount` checks were handed to the
 *   queue (BullMQ drops the add of a connection already added this hour), `capped` when the sweep
 *   stopped at {@link CHANNEL_CONNECTION_TOKEN_CHECK_SWEEP_MAX_PAGES} pages.
 * - **Failure modes:** none — a return shape.
 * - **Side effects:** none.
 * - **Notes:** logged as `app.channel_connection.token_check.sweep_completed`.
 */
export interface ChannelConnectionTokenCheckSweepResult {
  listedCount: number;
  addedCount: number;
  capped: boolean;
}

/**
 * The hourly sweep of the token check (MC10): lists every `connected` connection of every live
 * organization whose last check is 24 hours old (or never ran) and hands one check per connection
 * — so per organization — to the queue.
 *
 * @remarks
 * - **Algorithm:** page by id ({@link CHANNEL_CONNECTION_TOKEN_CHECK_SWEEP_PAGE_SIZE} a page): one
 *   short read under `runGlobalRetentionWorkerJob` (the connection policy's sweep arm, `USING`
 *   only — it reads every organization's row and can change none; `idx_channel_connections_check_due`),
 *   then, with the context closed, one `addBulk` of the page's checks keyed by connection and UTC
 *   hour. The checks spread over the day by themselves: each connection is due 24 hours after it
 *   was connected or last checked.
 * - **Failure modes:** a failed read throws to BullMQ; a failed add is logged
 *   (`app.channel_connection.token_check.enqueue_failed`) and those connections stay due for the
 *   next sweep. Reaching {@link CHANNEL_CONNECTION_TOKEN_CHECK_SWEEP_MAX_PAGES} logs
 *   `…sweep_capped` at error.
 * - **Side effects:** jobs on the token-check queue; no row is changed.
 * - **Notes:** a repeatable job on the token-check queue (`scheduler.ts`), run by the token-check
 *   worker; it never reads the token table (MC9). `now` is injectable for tests.
 */
export async function runChannelConnectionTokenCheckSweep(
  options: { now?: Date } = {},
): Promise<ChannelConnectionTokenCheckSweepResult> {
  const sweptAt = options.now ?? new Date();
  const dueBefore = new Date(sweptAt.getTime() - CHANNEL_CONNECTION_TOKEN_CHECK_INTERVAL_MS);
  let afterId = 0;
  let listedCount = 0;
  let addedCount = 0;
  for (let page = 0; page < CHANNEL_CONNECTION_TOKEN_CHECK_SWEEP_MAX_PAGES; page += 1) {
    const cursor = afterId;
    const candidates = await runGlobalRetentionWorkerJob((databaseHandle) =>
      createRetentionChannelConnectionRepository(databaseHandle).listDueForTokenCheck({
        dueBefore,
        afterId: cursor,
        limit: CHANNEL_CONNECTION_TOKEN_CHECK_SWEEP_PAGE_SIZE,
      }),
    );
    listedCount += candidates.length;
    const lastCandidate = candidates.at(-1);
    if (lastCandidate !== undefined) {
      afterId = lastCandidate.id;
      try {
        addedCount += await enqueueChannelConnectionTokenChecks({
          targets: candidates.map(({ organizationPublicId, channelConnectionPublicId }) => ({
            organizationPublicId,
            channelConnectionPublicId,
          })),
          sweptAt,
        });
      } catch (error) {
        logger.warn(
          { error, pageSize: candidates.length },
          'app.channel_connection.token_check.enqueue_failed',
        );
      }
    }
    if (candidates.length < CHANNEL_CONNECTION_TOKEN_CHECK_SWEEP_PAGE_SIZE) {
      const result = { listedCount, addedCount, capped: false };
      logger.info(result, 'app.channel_connection.token_check.sweep_completed');
      return result;
    }
  }
  const result = { listedCount, addedCount, capped: true };
  logger.error(result, 'app.channel_connection.token_check.sweep_capped');
  return result;
}

/**
 * How many callback checks one minute may work at Meta's app-wide usage `appUsagePercent`
 * (fix-dm-engine-hardening CC4, K5: "at most N per minute, N from the Meta usage share"): the full
 * rate below 80 %, the slow rate from 80 %, none from 95 %; the full rate when no reading was seen.
 *
 * @remarks
 * Algorithm: two thresholds. Failure modes: none — pure. Side effects: none. Notes: the reading is
 * this process's latest `X-App-Usage` (per process, D48); `debug_token` spends the app's own quota.
 */
export function channelConnectionCallbackChecksPerMinute(appUsagePercent: number | null): number {
  if (
    appUsagePercent === null ||
    appUsagePercent < CHANNEL_CONNECTION_CALLBACK_CHECK_SLOW_FROM_PERCENT
  ) {
    return CHANNEL_CONNECTION_CALLBACK_CHECKS_PER_MINUTE;
  }
  if (appUsagePercent < CHANNEL_CONNECTION_CALLBACK_CHECK_STOP_FROM_PERCENT) {
    return CHANNEL_CONNECTION_CALLBACK_CHECKS_PER_MINUTE_SLOW;
  }
  return 0;
}

/** What one check of the paced duty came to. */
type CallbackCheckOutcome = 'valid' | 'invalid' | 'failed' | 'deferred';

/**
 * What one minute of the paced callback-check duty did (fix-dm-engine-hardening CC4, WC-21).
 *
 * @remarks
 * - **Algorithm:** `limit` the minute's rate; `listedCount` pending checks read; one count per
 *   outcome — `deferred` stays pending (Meta down or busy, or a reconnect replaced the token Meta
 *   judged invalid — fix-check-reconnect-race), the others are decided.
 * - **Failure modes:** none — a return shape.
 * - **Side effects:** none.
 * - **Notes:** logged as `app.channel_connection.callback_check.completed`.
 */
export interface ChannelConnectionCallbackCheckResult {
  limit: number;
  listedCount: number;
  validCount: number;
  invalidCount: number;
  failedCount: number;
  deferredCount: number;
}

/**
 * A try of a check that Meta answered busy or down, or whose database step failed (B-02, P-D10):
 * moved back by the doubling wait — or, at the try cap, given up as `failed` with a warn log.
 * `null` when the guarded write changed nothing (another run decided the check first).
 */
async function deferCallbackCheck(
  check: ChannelConnectionPendingCheck,
): Promise<'deferred' | 'failed' | null> {
  const attemptCount = check.attemptCount + 1;
  if (attemptCount >= CHANNEL_CONNECTION_CALLBACK_CHECK_MAX_ATTEMPTS) {
    const isDecided = await recordCallbackCheckResult({ check, result: 'failed', isAttempt: true });
    // Another run decided it first: nothing given up here, nothing counted.
    if (!isDecided) return null;
    logger.warn(
      {
        organizationPublicId: check.organizationPublicId,
        channelConnectionPublicId: check.channelConnectionPublicId,
        reason: check.reason,
        attemptCount,
      },
      'app.channel_connection.callback_check.gave_up',
    );
    return 'failed';
  }
  const isDeferred = await runOrganizationScopedWorkerJob({
    job: { organizationPublicId: check.organizationPublicId },
    processor: (databaseHandle) =>
      createWorkerChannelConnectionCheckRepository(databaseHandle).recordCheckDeferral({
        organizationId: check.organizationId,
        checkId: check.checkId,
        retryDelayMs: channelConnectionCallbackCheckRetryDelayMs(attemptCount),
      }),
  });
  return isDeferred ? 'deferred' : null;
}

/** {@link deferCallbackCheck} for a check whose step threw — best effort: a failing write leaves it as it is. */
async function deferAfterStepFailure(
  check: ChannelConnectionPendingCheck,
): Promise<'deferred' | 'failed' | null> {
  try {
    return await deferCallbackCheck(check);
  } catch (error) {
    logger.warn(
      {
        organizationPublicId: check.organizationPublicId,
        channelConnectionPublicId: check.channelConnectionPublicId,
        errorName: error instanceof Error ? error.name : typeof error,
      },
      'app.channel_connection.callback_check.defer_failed',
    );
    return null;
  }
}

/** The ciphertext of a pending check's connection, or why it cannot be checked (`null`). */
async function readCheckedToken(
  check: ChannelConnectionPendingCheck,
): Promise<{ encryptedAccessToken: string } | null> {
  return runOrganizationScopedWorkerJob({
    job: { organizationPublicId: check.organizationPublicId },
    processor: async (databaseHandle) => {
      const connection = await createWorkerChannelConnectionRepository(
        databaseHandle,
      ).findByPublicIdInOrganization({
        organizationPublicId: check.organizationPublicId,
        channelConnectionPublicId: check.channelConnectionPublicId,
      });
      if (connection === null || connection.status === 'revoked') return null;
      const token = await createWorkerChannelConnectionTokenRepository(
        databaseHandle,
      ).findByConnection({
        organizationId: check.organizationId,
        channelConnectionId: check.channelConnectionId,
      });
      return token === null ? null : { encryptedAccessToken: token.encryptedAccessToken };
    },
  });
}

/** A check's result, in its organization's job scope; `token_verified_at` with a valid one. */
async function recordCallbackCheckResult({
  check,
  result,
  isAttempt = false,
}: {
  check: ChannelConnectionPendingCheck;
  result: 'valid' | 'invalid' | 'failed';
  isAttempt?: boolean;
}): Promise<boolean> {
  return runOrganizationScopedWorkerJob({
    job: { organizationPublicId: check.organizationPublicId },
    processor: async (databaseHandle) => {
      const isDecided = await createWorkerChannelConnectionCheckRepository(
        databaseHandle,
      ).recordCheckResult({
        organizationId: check.organizationId,
        checkIds: [check.checkId],
        result,
        isAttempt,
      });
      if (isDecided && result === 'valid') {
        await createWorkerChannelConnectionRepository(databaseHandle).recordTokenVerified({
          organizationId: check.organizationId,
          channelConnectionId: check.channelConnectionId,
        });
      }
      return isDecided;
    },
  });
}

/**
 * The owner's notice of a decided check (CC4, WC-21; routes-final § 2.10): a revoked connection —
 * "Meta reports the app was removed…" (`instagram.reconnect_required`); a person's removal that
 * left the token working — "…your connection is still active" (`automation.stopped` kind's
 * notice, as the missed-comment notice). Once per connection and day; a failure is logged.
 */
async function noticeOwners({
  check,
  outcome,
  services,
}: {
  check: ChannelConnectionPendingCheck;
  outcome: 'valid' | 'invalid';
  services: ChannelConnectionTokenCheckServices;
}): Promise<void> {
  const notify = services.notifyOrganization ?? notifyOrganizationKind;
  const day = new Date().toISOString().slice(0, 10);
  const problem =
    outcome === 'invalid'
      ? 'meta_app_removed_connection_revoked'
      : 'meta_app_removed_connection_active';
  try {
    await notify({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: check.organizationPublicId }),
      type: outcome === 'invalid' ? 'instagram.reconnect_required' : 'automation.stopped',
      copy: {
        key:
          outcome === 'invalid'
            ? 'metaAppRemovedConnectionRevoked'
            : 'metaAppRemovedConnectionActive',
      },
      dedupeKey: `meta-callback-check:${check.channelConnectionPublicId}:${problem}:${day}`,
      actionPath: INSTAGRAM_ACCOUNT_FRONTEND_PATH,
      data: { problem, channel_connection_id: check.channelConnectionPublicId },
    });
  } catch (error) {
    logger.warn(
      {
        organizationPublicId: check.organizationPublicId,
        channelConnectionPublicId: check.channelConnectionPublicId,
        problem,
        errorName: error instanceof Error ? error.name : typeof error,
      },
      'app.channel_connection.callback_check.notice_failed',
    );
  }
}

/**
 * True for a `debug_token` failure that says the next call of this round would fail the same way:
 * Meta throttled the app, or the `instagram` circuit is open (B-02, P-D18).
 */
function stopsCallbackCheckRound(error: unknown): boolean {
  return (
    error instanceof MetaGraphApiError &&
    (error.errorClass === 'throttled' || error.category === 'circuit_open')
  );
}

/**
 * What one check came to — `null` when nothing changed (not counted) — and whether the round stops
 * after it (P-D18).
 */
interface CallbackCheckStep {
  outcome: CallbackCheckOutcome | null;
  stopsRound: boolean;
}

/** One pending check: Meta's `debug_token`, then the result, the revoke on invalid, the notice. */
async function workCallbackCheck({
  check,
  services,
  requestId,
}: {
  check: ChannelConnectionPendingCheck;
  services: ChannelConnectionTokenCheckServices & {
    metaCallbackService: NonNullable<ChannelConnectionTokenCheckServices['metaCallbackService']>;
  };
  requestId: string;
}): Promise<CallbackCheckStep> {
  const logFields = {
    organizationPublicId: check.organizationPublicId,
    channelConnectionPublicId: check.channelConnectionPublicId,
    reason: check.reason,
  };
  const token = await readCheckedToken(check);
  if (token === null) {
    await recordCallbackCheckResult({ check, result: 'failed' });
    return { outcome: 'failed', stopsRound: false };
  }
  let isValid: boolean;
  try {
    ({ isValid } = await (services.debugToken ?? debugMetaToken)({
      encryptedAccessToken: token.encryptedAccessToken,
      requestId,
      recordUsage: services.usageService?.buildUsageRecorder({
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: check.organizationPublicId }),
        channelConnectionPublicId: check.channelConnectionPublicId,
      }),
    }));
  } catch (error) {
    const failure = classifyChannelConnectionCallbackCheckFailure(error);
    logger.warn(
      { ...logFields, failure: describeMetaGraphError(error), action: failure },
      'app.channel_connection.callback_check.meta_failed',
    );
    // Meta down or busy: tried again after the doubling wait, given up at the cap (B-02).
    if (failure === 'defer') {
      return {
        outcome: await deferCallbackCheck(check),
        stopsRound: stopsCallbackCheckRound(error),
      };
    }
    await recordCallbackCheckResult({ check, result: 'failed' });
    return { outcome: 'failed', stopsRound: false };
  }
  if (isValid) {
    const isDecided = await recordCallbackCheckResult({ check, result: 'valid' });
    // A person's removal that changed nothing: the owner is told the connection still works.
    if (isDecided && check.reason !== 'scheduled') {
      await noticeOwners({ check, outcome: 'valid', services });
    }
    return { outcome: 'valid', stopsRound: false };
  }
  // Verified: Meta says the token is invalid — the one case a callback revokes (CC1) — only while
  // the connection still holds that token (fix-check-reconnect-race).
  const revoked = await whileTokenUnchanged({
    organizationPublicId: check.organizationPublicId,
    connection: {
      organizationId: check.organizationId,
      channelConnectionId: check.channelConnectionId,
    },
    encryptedAccessToken: token.encryptedAccessToken,
    write: () =>
      services.metaCallbackService.revokeConfirmedInvalidConnection({
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: check.organizationPublicId }),
        channelConnection: {
          organizationId: check.organizationId,
          channelConnectionId: check.channelConnectionId,
        },
        channelConnectionPublicId: check.channelConnectionPublicId,
        shouldEraseData: check.reason === 'data_deletion',
      }),
  });
  if (revoked.isSuperseded) {
    // A reconnect replaced the token Meta judged: the check stays pending, asked again later.
    // Not a failure and not a try (D-3): the check stays due, asked again next minute with the
    // current token, its try count unchanged.
    logger.info(logFields, 'app.channel_connection.callback_check.superseded');
    return { outcome: null, stopsRound: false };
  }
  const change = revoked.result;
  const isDecided = await recordCallbackCheckResult({ check, result: 'invalid' });
  logger.warn(
    {
      ...logFields,
      revokedChannelConnectionPublicIds: change?.revokedChannelConnectionPublicIds ?? [],
      channelAccountPublicIds: change?.channelAccountPublicIds ?? [],
      erasedPostCount: change?.erasedPostCount ?? 0,
    },
    'app.channel_connection.callback_check.revoked',
  );
  if (isDecided && change !== null) await noticeOwners({ check, outcome: 'invalid', services });
  return { outcome: 'invalid', stopsRound: false };
}

/**
 * The paced callback-check duty (fix-dm-engine-hardening R20, routes-final § 2 CC1, CC4, CCC3;
 * WC-21; AC-14): every minute, the due pending checks Meta's callbacks queued — at most
 * {@link channelConnectionCallbackChecksPerMinute} a minute — asked of Meta's `debug_token`; a
 * connection is revoked only when Meta says its token is invalid.
 *
 * @remarks
 * - **Algorithm:** the minute's rate from this process's app-wide Meta usage; the pending checks of
 *   live organizations whose next try is due, earliest first (B-02), read under `runGlobalRetentionWorkerJob` (the sweep arm, `USING`
 *   only); per check: the connection and its token ciphertext in the organization's job scope
 *   (gone, revoked or tokenless → `failed`), then `debug_token` outside any database context:
 *   valid → `valid` with the connection's `token_verified_at`, and — for a callback's own check —
 *   the owner's "still active" notice; invalid → the connection revoked through
 *   `ChannelConnectionMetaCallbackService.revokeConfirmedInvalidConnection` (its accounts and token,
 *   and for a data-deletion check the business's profiles and posts — D3), `invalid`, and the
 *   owner's "removed" notice — only while the connection still holds the token Meta judged (the
 *   connection row locked, the token re-read, in the revoke's unit): a reconnect meanwhile → nothing
 *   revoked, the check left due and asked again next minute with the current token, not counted as
 *   a try (fix-check-reconnect-race, D-3); Meta busy or down (`classifyChannelConnectionCallbackCheckFailure`)
 *   → one more try, the next one after a doubling wait (1 min to 1 h), `failed` at
 *   `CHANNEL_CONNECTION_CALLBACK_CHECK_MAX_ATTEMPTS`; any other failure → `failed` at once (B-02). A
 *   throttled answer or an open circuit ends the round: the checks after it are not called and stay
 *   due for the next minute (P-D18). A round that worked any check logs the checks still pending (its
 *   backlog).
 * - **Failure modes:** a check whose database step fails is logged and counted as a deferred try
 *   (best effort, P-D10); the duty goes on. A deferral or give-up is counted only when its guarded
 *   write changed the row. Nothing happens while `META_CALLBACK_VERIFY_ENABLED` is off or the callback service is not
 *   wired (the callbacks queue no check then).
 * - **Side effects:** Meta calls (their usage recorded per connection); the checks' results, the
 *   connections' `token_verified_at`, revokes, notices.
 * - **Notes:** a repeatable job on the token-check queue every minute (`scheduler.ts`), run by the
 *   token-check worker. Safe to run twice: a decided check is never decided again.
 */
export async function runChannelConnectionCallbackChecks({
  services,
  requestId,
}: {
  services: ChannelConnectionTokenCheckServices;
  requestId: string;
}): Promise<ChannelConnectionCallbackCheckResult> {
  const limit = channelConnectionCallbackChecksPerMinute(
    services.usageService?.readAppUsagePercent?.() ?? null,
  );
  const result: ChannelConnectionCallbackCheckResult = {
    limit,
    listedCount: 0,
    validCount: 0,
    invalidCount: 0,
    failedCount: 0,
    deferredCount: 0,
  };
  const metaCallbackService = services.metaCallbackService;
  if (!env.META_CALLBACK_VERIFY_ENABLED || metaCallbackService === undefined || limit === 0) {
    return result;
  }
  const checks = await runGlobalRetentionWorkerJob((databaseHandle) =>
    createRetentionChannelConnectionCheckRepository(databaseHandle).listPendingChecks({ limit }),
  );
  result.listedCount = checks.length;
  for (const [index, check] of checks.entries()) {
    try {
      const { outcome, stopsRound } = await workCallbackCheck({
        check,
        services: { ...services, metaCallbackService },
        requestId,
      });
      if (outcome !== null) result[`${outcome}Count`] += 1;
      if (stopsRound) {
        // Meta throttled the app or the circuit is open: the rest stay untouched and due (P-D18).
        logger.info(
          { remainingCount: checks.length - index - 1 },
          'app.channel_connection.callback_check.round_stopped',
        );
        break;
      }
    } catch (error) {
      logger.warn(
        {
          organizationPublicId: check.organizationPublicId,
          channelConnectionPublicId: check.channelConnectionPublicId,
          errorName: error instanceof Error ? error.name : typeof error,
        },
        'app.channel_connection.callback_check.failed',
      );
      // A database step failed: counted as a try, so the check cannot hold the front (P-D10).
      const outcome = await deferAfterStepFailure(check);
      if (outcome !== null) result[`${outcome}Count`] += 1;
    }
  }
  if (result.listedCount > 0) {
    const backlog = await runGlobalRetentionWorkerJob((databaseHandle) =>
      createRetentionChannelConnectionCheckRepository(databaseHandle).countPendingChecks(),
    );
    logger.info({ ...result, backlog }, 'app.channel_connection.callback_check.completed');
  }
  return result;
}
