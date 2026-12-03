import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { InstagramAccountSettingsOutput } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.types.js';
import type { InstagramAccountSettingsRow } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.repository.js';
import type { InstagramMessageAccessState } from '@/shared/constants/instagram.constants.js';
import type { InstagramAccountConnectionStatus } from './instagram-account.constants.js';
import type { InstagramAccountKey, InstagramAccountRow } from './instagram-account.repository.js';
import type { ChannelAccountKey } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import type { ChannelConnectionKey } from '@/domains/app/sub-domains/channel-connection/channel-connection.repository.js';

/**
 * The statuses a not-revoked account can carry (`connected` · `error`) — a revoked account is never
 * returned by the live reads.
 */
export type InstagramAccountVisibleConnectionStatus = Exclude<
  InstagramAccountConnectionStatus,
  'revoked'
>;

/**
 * The Instagram account object (feat-instagram-dm-sending routes-final § 2.A.6): the `instagram`
 * part of the channel account (1B.6, routes 7, 9–11). Never the token.
 *
 * @remarks
 * Snake_case wire keys; no id of its own — the account is named by the channel account's `id`
 * (`cha_…`, P47); timestamps ISO 8601.
 */
export interface InstagramAccountExtensionOutput {
  /** The Instagram user id — the webhooks' `entry.id`, equal to the channel account's provider id. */
  instagram_user_id: string;
  /** `null` only after the erasure. */
  username: string | null;
  /**
   * `business` · `creator`. Meta's IG User node does not serve it for our login (Facebook Login for
   * Business, Graph v27.0 — checked 2026-12-03, fix-loose-ends R4, P120), so it stays `null`.
   */
  account_type: string | null;
  /**
   * Always `false` for a connected account: only professional (Business or Creator) accounts connect,
   * and Instagram does not let a professional account be private — it must first become a personal
   * account (third-party guides; unverified on Meta's own help page, 2026-12-03). Meta serves no such
   * field for our login (P120). An account switched to personal is a lost connection, not a private
   * flag (fix-is-private-fact).
   */
  is_private: boolean;
  followers_count: number;
  profile_picture_url: string | null;
  /** The last send of its starter questions to Meta (D42); `null` while they wait to be sent. */
  starter_questions_set_at: string | null;
  /** Whether `subscribed_apps` succeeded — `false` means no events arrive yet. */
  is_webhook_subscribed: boolean;
  /**
   * Whether direct messages happen at Instagram but none reaches the webhook (P358) — Meta's limit
   * for an account shared without its linked Facebook Page: the screen asks for a reconnect with
   * `with_page: true` (route 40). Back to `false` with the next message that arrives.
   */
  is_messages_webhook_missing: boolean;
  /**
   * The last "Allow access to messages" answer (feat-meta-connect-flow IG4) — the probe's; the
   * stop is what blocks sending, and the two agree after any probe.
   */
  message_access: InstagramMessageAccessOutput;
  profile_synced_at: string | null;
  /** The account's settings (2.B.6). */
  settings: InstagramAccountSettingsOutput;
}

/**
 * The organization's live account and its encrypted token, read in one unit of work for an
 * Instagram call made after it closes — the post and story pickers (routes 5–6, IA16).
 *
 * @remarks
 * The token stays ciphertext: only the Instagram client decrypts it, right before its call (IA5).
 */
export interface InstagramAccountAccess {
  /** The not-revoked account — `connected` or `error`. */
  account: InstagramAccountRow;
  /** Its organization and internal id — the key every later call on it takes. */
  instagramAccount: InstagramAccountKey;
  /** The encrypted long-lived token; `null` when the account has none. */
  encryptedAccessToken: string | null;
}

/**
 * The named account a picker reads (routes 13–14, IA15): the Instagram row, its keys, its
 * connection's status and the connection's encrypted token — read in one unit of work, used after
 * it closes.
 *
 * @remarks
 * The token stays ciphertext: only the Meta client decrypts it, right before its call.
 */
export interface InstagramAccountReadAccess {
  /** The not-revoked account — `connected` or `error` (the channel account's status). */
  account: InstagramAccountRow;
  /** The channel account's organization and internal id (P47). */
  channelAccount: ChannelAccountKey;
  /** Its connection's organization and internal id — the key of the break on 190 (MC11). */
  channelConnection: ChannelConnectionKey;
  /** The connection's status — `connected` · `error` · `revoked`. */
  connectionStatus: string;
  /**
   * `chc_…` — the connection's usage key (MC19); `null` when the connection is gone. Read by the
   * sender's usage pace (SN23).
   */
  channelConnectionPublicId: string | null;
  /** The connection's business portfolio id (the business-wide usage asset); `null` when gone. */
  clientBusinessId: string | null;
  /** The connection's encrypted token; `null` when it has none. */
  encryptedAccessToken: string | null;
}

/**
 * What Meta signed, in one organization the resolver named (IA19, IA20) — the part of
 * {@link InstagramAccountMetaDisconnectInput} and {@link InstagramAccountMetaErasureInput} they share.
 */
export interface InstagramAccountMetaRequest {
  /** That organization's verified scope, minted by the Meta callback service (ledgered there). */
  scope: OrganizationPrincipalDatabaseScope;
  /** Which accounts of that organization Meta's signed id reaches (MC15, P56). */
  match: InstagramAccountMetaMatch;
  /**
   * When Meta signed the request (`issued_at`, Unix seconds), or `null` when it sent none: an account
   * connected after it is left alone (D53).
   */
  issuedAt: number | null;
}

/**
 * Which accounts of one organization a Meta callback reaches (routes-final § 1 MC15, P56): the
 * account whose `provider_account_id` is the signed id (any status), or — when no account anywhere
 * carries that id — every not-revoked account of the organization's connections of that business.
 */
export type InstagramAccountMetaMatch =
  | {
      /** The signed id is an account's `provider_account_id` (for Meta: the Instagram user id). */
      kind: 'provider_account';
      /** The signed id. */
      providerAccountId: string;
    }
  | {
      /** The signed id is a connection's `client_business_id`. */
      kind: 'provider_business';
      /** `app.channel_connections.id` of the organization's connections of that business. */
      channelConnectionIds: readonly number[];
    };

/**
 * Input of {@link InstagramAccountService.disconnectForMeta} — Meta's deauthorize (IA19) or data
 * deletion (IA20) in one organization the resolver named.
 */
export interface InstagramAccountMetaDisconnectInput extends InstagramAccountMetaRequest {
  /** `true` for the data deletion: also erase each account's profile (IA20). */
  shouldEraseProfile: boolean;
}

/**
 * Input of {@link InstagramAccountErasureService.eraseForMeta}: the disconnect and, on a data
 * deletion, the profile and stored posts erased with it.
 */
export interface InstagramAccountMetaErasureInput extends InstagramAccountMetaRequest {
  /** `true` for the data deletion (IA20); `false` for the deauthorize (IA19). */
  shouldEraseData: boolean;
}

/**
 * What an erase changed in one organization — Meta's callback (IA19, IA20) or the organization's
 * delete (D54) — for the caller's audit entry.
 *
 * @remarks
 * Only accounts something changed on are named: one already revoked and erased is not.
 */
export interface InstagramAccountErasure {
  /** `cha_…` of every account something changed on (normally one). */
  instagramAccountPublicIds: string[];
  /** Stored posts erased (`0` on a deauthorize). */
  erasedPostCount: number;
  /**
   * The channel accounts this erase moved to `revoked` — the ones whose sending lanes Meta's
   * callbacks and an organization delete stop in the same unit of work, as route 8 does (CA8).
   */
  revokedChannelAccounts: ChannelAccountKey[];
}

/**
 * What an erase changed on one account of one organization (IA19, IA20, D54) — for the caller's
 * audit entry and its "was anything left to do" check.
 *
 * @remarks
 * All three flags `false` means the account was already revoked, held no token and (when the profile
 * is erased too) its profile was already erased: a repeat changed nothing.
 */
export interface InstagramAccountDisconnectChange {
  /** Its organization and internal id. */
  instagramAccount: InstagramAccountKey;
  /** The channel account's organization and internal id — the key the stored posts' erase takes (P47). */
  channelAccount: ChannelAccountKey;
  /** `cha_…`, for the audit entry. */
  instagramAccountPublicId: string;
  /** The account moved to `revoked` now (it was `connected` or `error`). */
  wasRevoked: boolean;
  /** A token row was there and is now erased. */
  wasTokenErased: boolean;
  /** The profile was erased now (it was asked for and not erased yet). */
  wasProfileErased: boolean;
}

/**
 * The account an Instagram webhook delivery entry is for, and the state its events are stored by
 * (routes-final § 4.A, WH3, WH10) — read in the organization's own scope after the resolver found
 * it.
 *
 * @remarks
 * Ids and two flags only — never the token or the profile. "The account itself" is its Instagram
 * user id (WH9): the webhook's `entry.id`, also the id send URLs take under Unified Login.
 */
export interface InstagramWebhookAccountState {
  /** Its organization and internal id. */
  instagramAccount: InstagramAccountKey;
  /** `app.channel_accounts.id` it extends — the key the events are stored under (R16, § 5.B.3). */
  channelAccountId: number;
  /** `cha_…`. */
  instagramAccountPublicId: string;
  /** The Instagram user id (the delivery entry's `id`). */
  instagramUserId: string;
  /** `connected` or `error` — a revoked account is never returned. */
  connectionStatus: InstagramAccountVisibleConnectionStatus;
  /** The account's automation switch (`is_automation_enabled`). */
  isAutomationEnabled: boolean;
  /** The last messaging webhook item seen (`messages_webhook_seen_at`, P358); `null` before the first. */
  messagesWebhookSeenAt: Date | null;
  /** Whether the subscription check flagged missing messaging webhooks (`messages_webhook_missing_at`, P358). */
  isMessagesWebhookMissing: boolean;
}

/**
 * The account Instagram webhook event processing works for (routes-final § 4.A, WH12, WH13): the
 * organization's account with the job's public id, in any status, its automation switch and — only
 * while it is `connected` — its encrypted token, for the reads processing makes itself (a new
 * contact's profile, a post not stored yet).
 *
 * @remarks
 * A revoked account is returned too (unlike {@link InstagramWebhookAccountState}): its waiting
 * events still need their key to be marked `skipped` (`account_disconnected`), or the stuck-event
 * pick-up would find them for ever. The token stays ciphertext (IA5).
 */
export interface InstagramWebhookProcessingAccount {
  /** Its organization and internal id. */
  instagramAccount: InstagramAccountKey;
  /** `app.channel_accounts.id` it extends — the key the events are claimed under (R16, § 5.B.3). */
  channelAccountId: number;
  /** `cha_…`. */
  instagramAccountPublicId: string;
  /** Any status — `connected`, `error` or `revoked`. */
  connectionStatus: InstagramAccountConnectionStatus;
  /** The account's automation switch (`is_automation_enabled`; on when it has no settings row). */
  isAutomationEnabled: boolean;
  /** The encrypted long-lived token — `null` unless the account is `connected` and has one. */
  encryptedAccessToken: string | null;
  /** Its Instagram user id — the mention reads' path (feat-instagram-engage IM2). */
  instagramUserId: string;
  /** Its username — a mention by the account itself is not stored (IM1); `null` when unknown. */
  username: string | null;
}

/**
 * What the run engine sends with (routes-final § 3.B, AU5, AU19, AU20): the event's account — the
 * organization's not-revoked account with that public id — its encrypted token, the ids a send
 * needs, and its reply-safety settings; read in one unit of work, used after it closes.
 *
 * @remarks
 * The token stays ciphertext: only the Instagram client decrypts it, right before its call (IA5).
 */
export interface InstagramAutomationAccountAccess {
  /** Its organization and internal id — the key the automations and runs name. */
  instagramAccount: InstagramAccountKey;
  /** `app.channel_accounts.id` it extends — the key contacts name (ROUTE row R10). */
  channelAccountId: number;
  /** `cha_…`. */
  instagramAccountPublicId: string;
  /** The Instagram user id send URLs take (`POST /{instagram_user_id}/messages`). */
  instagramUserId: string;
  /** The account's username — the follow request's profile link (schema-routes § 10). */
  username: string | null;
  /** `connected` or `error` — a revoked account is never returned. */
  connectionStatus: InstagramAccountVisibleConnectionStatus;
  /** The encrypted long-lived token; `null` when the account has none. */
  encryptedAccessToken: string | null;
  /** The account's settings row (reply safety, AU20); `null` when it has none (the defaults apply). */
  settings: InstagramAccountSettingsRow | null;
}

/** The last "Allow access to messages" answer on the account (feat-meta-connect-flow IG4). */
export interface InstagramMessageAccessOutput {
  status: InstagramMessageAccessState;
  /** When it was read; `null` until the first probe. */
  checked_at: string | null;
}
