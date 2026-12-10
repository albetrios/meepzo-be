import { createHash, randomBytes } from 'node:crypto';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { UserService } from '@/domains/user/user.service.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import { NotFoundError } from '@/shared/errors/index.js';
import {
  TRUSTED_DEVICE_DAYS,
  TRUSTED_DEVICE_TOKEN_BYTES,
  TRUSTED_DEVICES_MAX,
} from './auth-trusted-device.constants.js';
import type { TrustedDeviceRepository } from './auth-trusted-device.repository.js';
import type { TrustedDeviceListEntry, TrustedDeviceOwner } from './auth-trusted-device.types.js';

/** SHA-256 hex of a trusted-device cookie value — the only form stored. */
function hashTrustedDeviceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** The hash of this request's cookie, or `null` without one — no row ever matches `null`. */
function hashCurrentToken(currentToken: string | undefined): string | null {
  return currentToken ? hashTrustedDeviceToken(currentToken) : null;
}

/**
 * "Trust this device for 30 days" (feat-instagram-dm-sending AT17, D56): creates, accepts and ends
 * the rows of `auth.trusted_devices`.
 *
 * @remarks
 * - **Algorithm:** {@link TrustedDeviceService.trustDevice} mints 32 random bytes (the cookie value),
 *   stores only their SHA-256 with `expires_at` = now + {@link TRUSTED_DEVICE_DAYS}, and revokes the
 *   oldest live row beyond {@link TRUSTED_DEVICES_MAX} under a per-user advisory lock.
 *   {@link TrustedDeviceService.acceptTrustedDevice} matches a cookie against the person's live rows
 *   (setting `last_used_at`, never moving `expires_at`). {@link TrustedDeviceService.listForUser}
 *   answers the person's live rows with `is_current` (change-sign-in TD2, TD3); the `revoke*`
 *   methods end rows early — one by id (TD4), or all of them.
 * - **Failure modes:** a cookie that matches nothing (another person's, an expired or a revoked
 *   one, garbage) is simply not accepted; {@link TrustedDeviceService.revokeOne} raises
 *   `NotFoundError('Trusted device')` when the id is not a live device of this person.
 * - **Side effects:** writes `auth.trusted_devices`, each call in its own (or the caller's pinned)
 *   `withAppDatabaseContext` with the owner's verified scope.
 * - **Notes:** whether a trusted device may skip the 2FA code at all (no organization requiring 2FA,
 *   never a `super_admin`) is decided by `completeFirstFactorAuth`; a trusted device never opens a
 *   step-up and its session's `mfa_verified_at` stays empty.
 */
export class TrustedDeviceService {
  constructor(
    private readonly repository: TrustedDeviceRepository,
    /** Resolves the person from the token's public id for the two `/auth/me/trusted-devices` routes (TD1). */
    private readonly userService: Pick<UserService, 'requireUserRecordByPublicId'>,
  ) {}

  /** Trusts this browser for the person: returns the raw cookie value, its row's public id and its end. */
  async trustDevice(options: {
    owner: TrustedDeviceOwner;
    userAgent: string | undefined;
  }): Promise<{
    token: string;
    public_id: string;
    expires_at: Date;
    revoked_public_ids: string[];
  }> {
    const token = randomBytes(TRUSTED_DEVICE_TOKEN_BYTES).toString('base64url');
    const expiresAt = new Date(Date.now() + TRUSTED_DEVICE_DAYS * MILLISECONDS_PER_DAY);
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: options.owner.public_id }),
      callback: async () => {
        await this.repository.acquireCreationQuotaLock(options.owner.id);
        const revokedPublicIds = await this.repository.revokeOldestLiveBeyond({
          userId: options.owner.id,
          keepCount: TRUSTED_DEVICES_MAX - 1,
        });
        const row = await this.repository.create({
          user_id: options.owner.id,
          token_hash: hashTrustedDeviceToken(token),
          user_agent: options.userAgent?.slice(0, 512) ?? null,
          expires_at: expiresAt,
        });
        return {
          token,
          public_id: row.public_id,
          expires_at: row.expires_at,
          revoked_public_ids: revokedPublicIds,
        };
      },
    });
  }

  /**
   * Whether `token` is a live, unexpired trusted device of this person; marks it used when it is.
   * An absent or empty token is `false` without a query.
   */
  async acceptTrustedDevice(options: {
    owner: TrustedDeviceOwner;
    token: string | undefined;
  }): Promise<boolean> {
    if (!options.token) return false;
    const tokenHash = hashTrustedDeviceToken(options.token);
    const row = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: options.owner.public_id }),
      callback: () => this.repository.touchLiveByTokenHash({ userId: options.owner.id, tokenHash }),
    });
    return row !== null;
  }

  /**
   * Ends every trusted device of the person — or every one but this browser's (`keepToken`, the
   * "sign out everywhere else" case). Returns the public ids it ended.
   */
  async revokeAllForUser(options: {
    owner: TrustedDeviceOwner;
    keepToken?: string | undefined;
  }): Promise<string[]> {
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: options.owner.public_id }),
      callback: () =>
        this.repository.revokeAllForUser({
          userId: options.owner.id,
          ...(options.keepToken
            ? { exceptTokenHash: hashTrustedDeviceToken(options.keepToken) }
            : {}),
        }),
    });
  }

  /**
   * The person's live trusted devices, newest first (at most `TRUSTED_DEVICES_MAX`), each marked
   * `is_current` when its hash is this browser's cookie (change-sign-in TD2, TD3).
   *
   * @remarks
   * - **Algorithm:** resolves the person from `userPublicId`, reads their live rows under their
   *   verified scope, and compares each row's `token_hash` with the SHA-256 of `currentToken`.
   * - **Failure modes:** `NotFoundError('User')` from the user lookup for a deleted person.
   * - **Side effects:** none — a read.
   * - **Notes:** `token_hash` never leaves this method; no cookie marks every row `false`.
   */
  async listForUser(options: {
    userPublicId: string;
    currentToken: string | undefined;
  }): Promise<TrustedDeviceListEntry[]> {
    const user = await this.userService.requireUserRecordByPublicId(options.userPublicId);
    const rows = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: user.public_id }),
      callback: () => this.repository.listLiveForUser({ userId: user.id }),
    });
    const currentHash = hashCurrentToken(options.currentToken);
    return rows.map((row) => ({
      public_id: row.public_id,
      user_agent: row.user_agent,
      created_at: row.created_at,
      last_used_at: row.last_used_at,
      expires_at: row.expires_at,
      is_current: row.token_hash === currentHash,
    }));
  }

  /**
   * Revokes one of the person's live trusted devices by its public id (change-sign-in TD4); answers
   * whether it was this browser's, so the caller clears the cookie.
   *
   * @remarks
   * - **Algorithm:** resolves the person, then one `UPDATE … SET revoked_at = now()` on their live
   *   row with that public id under their verified scope; `was_current` compares the returned hash
   *   with the SHA-256 of `currentToken`.
   * - **Failure modes:** `NotFoundError('Trusted device')` when no live row of this person carries
   *   the id (another person's — RLS hides it —, unknown, revoked or expired);
   *   `NotFoundError('User')` for a deleted person.
   * - **Side effects:** sets `revoked_at` on one `auth.trusted_devices` row. Sessions are untouched
   *   (TD5): that browser stays signed in and its next sign-in asks for the 2FA code.
   * - **Notes:** the strong re-sign-in is the route's pre-handler; the audit row is the handler's.
   */
  async revokeOne(options: {
    userPublicId: string;
    trustedDevicePublicId: string;
    currentToken: string | undefined;
  }): Promise<{ was_current: boolean }> {
    const user = await this.userService.requireUserRecordByPublicId(options.userPublicId);
    const revoked = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: user.public_id }),
      callback: () =>
        this.repository.revokeOneByPublicId({
          userId: user.id,
          publicId: options.trustedDevicePublicId,
        }),
    });
    if (!revoked) {
      throw new NotFoundError('Trusted device');
    }
    return { was_current: revoked.token_hash === hashCurrentToken(options.currentToken) };
  }
}
