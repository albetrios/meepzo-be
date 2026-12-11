import type { PlanFeatureKey } from '@/domains/billing/sub-domains/plan/plan.constants.js';
import type { ChannelAccountChannel } from './channel-account.constants.js';
import { META_INSIGHTS_PERMISSION } from '@/domains/app/sub-domains/channel-connection/channel-connection.constants.js';

/**
 * The per-channel capability list and the feature catalogue the one feature check reads
 * (feat-instagram-dm-sending routes-final § 1B CA11, P48, P50, P83).
 *
 * @remarks
 * Code constants (P4): a later channel adds its entry to {@link CHANNEL_CAPABILITIES} and nothing
 * else changes. Each feature of {@link CHANNEL_FEATURES} reads exactly one plan switch of billing's
 * `PLAN_FEATURE_KEYS` (P83), or none when it is open on every plan (`insights`, N-D1; `card_images`,
 * M-D11) — a unit test pins that the sets agree; a new plan switch is a new billing migration (P103).
 */

/** The features an automation, a broadcast or a setting may use (CA11) — one plan switch each (P83). */
export const CHANNEL_FEATURE_KEYS = [
  'email_ask',
  'phone_ask',
  'reply_like_person',
  'multiple_public_reply_lines',
  'message_versions',
  'broadcasts',
  'segments',
  'past_comments',
  'extra_delay',
  'starter_questions',
  'mark_seen',
  // Meta's account, post and story numbers (feat-instagram-insights IN1) — open on every plan (N-D1).
  'insights',
  // A card's picture (feat-automation-messages AM11, M-D11) — open on every plan, untested by Meta.
  'card_images',
] as const;

/** One value of {@link CHANNEL_FEATURE_KEYS}. */
export type ChannelFeature = (typeof CHANNEL_FEATURE_KEYS)[number];

/** What one channel can do (CA11 (1)). */
export interface ChannelCapability {
  /** Its ways to start an automation (`trigger_type`, AU8). */
  readonly triggerTypes: readonly string[];
  /** Its automation steps. */
  readonly steps: readonly string[];
  /** Its message kinds. */
  readonly messageKinds: readonly string[];
  /** The features of {@link CHANNEL_FEATURE_KEYS} it supports. */
  readonly features: readonly ChannelFeature[];
}

/** One entry per channel — `instagram` the only one now (D27). */
export const CHANNEL_CAPABILITIES: Readonly<Record<ChannelAccountChannel, ChannelCapability>> = {
  instagram: {
    triggerTypes: [
      'comment',
      'live_comment',
      'story_reply',
      'story_mention',
      'story_repost',
      'mention',
      'dm_keyword',
      'first_message',
      'shared_post',
      'starter_question',
      'ref_link',
      'default_reply',
      'ad_comment',
      'ad_message',
      'tag_added',
      'tag_removed',
    ],
    steps: [
      'hello',
      'follow',
      'email',
      'phone',
      'messages',
      'tags',
      'public_reply',
      'hide_comment',
    ],
    messageKinds: ['text', 'image', 'cards', 'quick_replies', 'audio', 'file', 'post'],
    features: CHANNEL_FEATURE_KEYS,
  },
};

/** What one feature needs (CA11 (1)). */
export interface ChannelFeatureRequirement {
  /** The connection permission it needs, or `null` when the connect's own permissions suffice. */
  readonly permission: string | null;
  /**
   * The plan switch it reads (P83) — one of billing's `PLAN_FEATURE_KEYS`; `null` when the feature is
   * open on every plan (`insights`, feat-instagram-insights N-D1), so the plan step never refuses it.
   */
  readonly planSwitch: PlanFeatureKey | null;
  /** Whether Meta's test must have passed first (P36) — checked against the sending settings file's `APP_UNTESTED_META_FEATURES` (P36). */
  readonly isMetaTestRequired: boolean;
}

/** Each feature's requirements (CA11 (1)); the PRO switches are off on Free (D35, D57). */
export const CHANNEL_FEATURES: Readonly<Record<ChannelFeature, ChannelFeatureRequirement>> = {
  email_ask: {
    permission: 'instagram_manage_messages',
    planSwitch: 'email_ask',
    isMetaTestRequired: false,
  },
  phone_ask: {
    permission: 'instagram_manage_messages',
    planSwitch: 'phone_ask',
    isMetaTestRequired: false,
  },
  reply_like_person: {
    permission: 'instagram_manage_comments',
    planSwitch: 'reply_like_person',
    isMetaTestRequired: false,
  },
  multiple_public_reply_lines: {
    permission: 'instagram_manage_comments',
    planSwitch: 'multiple_public_reply_lines',
    isMetaTestRequired: false,
  },
  message_versions: {
    permission: 'instagram_manage_messages',
    planSwitch: 'message_versions',
    isMetaTestRequired: false,
  },
  broadcasts: {
    permission: 'instagram_manage_messages',
    planSwitch: 'broadcasts',
    isMetaTestRequired: false,
  },
  segments: { permission: null, planSwitch: 'segments', isMetaTestRequired: false },
  past_comments: {
    permission: 'instagram_manage_comments',
    planSwitch: 'past_comments',
    isMetaTestRequired: false,
  },
  extra_delay: { permission: null, planSwitch: 'extra_delay', isMetaTestRequired: false },
  starter_questions: {
    permission: 'instagram_manage_messages',
    planSwitch: 'starter_questions',
    isMetaTestRequired: false,
  },
  mark_seen: {
    permission: 'instagram_manage_messages',
    planSwitch: 'mark_seen',
    isMetaTestRequired: true,
  },
  // The optional login permission (IN1, N-D2): refused `permission_not_granted`, fix `reconnect`.
  insights: {
    permission: META_INSIGHTS_PERMISSION,
    planSwitch: null,
    isMetaTestRequired: false,
  },
  // A card's picture: no plan switch, Meta's test first (`APP_UNTESTED_META_FEATURES`, M-D11).
  card_images: {
    permission: 'instagram_manage_messages',
    planSwitch: null,
    isMetaTestRequired: true,
  },
};

/** The four reasons the one feature check refuses with, in its order (CA11 (2), P61). */
export const CHANNEL_FEATURE_REFUSAL_REASONS = [
  'channel_lacks_feature',
  'permission_not_granted',
  'plan_lacks_feature',
  'feature_not_offered',
] as const;

/** One value of {@link CHANNEL_FEATURE_REFUSAL_REASONS}. */
export type ChannelFeatureRefusalReason = (typeof CHANNEL_FEATURE_REFUSAL_REASONS)[number];

/**
 * What the owner does to lift a refusal or a blocker (feat-meta-connect-flow AC2, AC3) — the
 * capability read's `fix` (route 153); `none` when nothing the owner does lifts it.
 */
export const CHANNEL_CAPABILITY_FIXES = [
  'reconnect',
  'reconnect_with_page',
  'turn_on_message_access',
  'share_account_in_meta',
  'upgrade',
  'resume',
  'none',
] as const;

/** One value of {@link CHANNEL_CAPABILITY_FIXES}. */
export type ChannelCapabilityFix = (typeof CHANNEL_CAPABILITY_FIXES)[number];

/**
 * The fix of each feature refusal (feat-meta-connect-flow AC3): Meta's login asks for a missing
 * permission again, a plan change turns a switch on, and Meta's review or the channel itself is
 * nothing the owner can fix.
 */
export const CHANNEL_FEATURE_REFUSAL_FIXES: Readonly<
  Record<ChannelFeatureRefusalReason, ChannelCapabilityFix>
> = {
  channel_lacks_feature: 'none',
  permission_not_granted: 'reconnect',
  plan_lacks_feature: 'upgrade',
  feature_not_offered: 'none',
};

/**
 * The account-level states that stop sending whatever the feature (feat-meta-connect-flow AC2),
 * each read from what is already stored: the connection or account in `error`, the lane stop
 * the sending service holds, the plan stop, the missing messaging webhooks, the owner's pause.
 */
export const CHANNEL_ACCOUNT_BLOCKERS = [
  'connection_error',
  'login_expired',
  'account_not_shared',
  'wrong_permission',
  'access_off',
  'app_not_approved',
  'account_flagged',
  'blocked',
  'instagram_down',
  'too_fast',
  'plan_limit',
  'plan_ended',
  'plan_downgrade',
  'messages_webhook_missing',
  'paused',
] as const;

/** One value of {@link CHANNEL_ACCOUNT_BLOCKERS}. */
export type ChannelAccountBlocker = (typeof CHANNEL_ACCOUNT_BLOCKERS)[number];

/**
 * The fix of each blocker (feat-meta-connect-flow AC2); a stop that ends by itself is `none` —
 * `plan_limit` and `plan_downgrade` too: nothing writes them any more and the release after the
 * deploy ends a stored one, so upgrading no longer lifts it (change-flowdm-no-limits CA6).
 */
export const CHANNEL_ACCOUNT_BLOCKER_FIXES: Readonly<
  Record<ChannelAccountBlocker, ChannelCapabilityFix>
> = {
  connection_error: 'reconnect',
  login_expired: 'reconnect',
  account_not_shared: 'share_account_in_meta',
  wrong_permission: 'reconnect',
  access_off: 'turn_on_message_access',
  app_not_approved: 'none',
  account_flagged: 'none',
  blocked: 'none',
  instagram_down: 'none',
  too_fast: 'none',
  plan_limit: 'none',
  plan_ended: 'upgrade',
  plan_downgrade: 'none',
  messages_webhook_missing: 'reconnect_with_page',
  paused: 'resume',
};
