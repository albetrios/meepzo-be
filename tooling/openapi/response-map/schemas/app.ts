/**
 * App domain resource schemas — the channel connection (feat-instagram-dm-sending routes-final
 * § 1.6), the channel account (§ 1B.6), the Instagram account settings (§ 2.B.6), the
 * contact (§ 2.6), the automation (§ 4.A.6), the Instagram webhook event (§ 4.B.6) and the
 * segment (§ 7.B.6).
 */
import { INSTAGRAM_MESSAGE_ACCESS_STATES } from '@/shared/constants/instagram.constants.js';
import {
  CHANNEL_ACCOUNT_BLOCKERS,
  CHANNEL_CAPABILITY_FIXES,
  CHANNEL_FEATURE_KEYS,
  CHANNEL_FEATURE_REFUSAL_REASONS,
} from '@/domains/app/sub-domains/channel-account/channel-account-capabilities.constants.js';
import {
  AUTOMATION_ALSO_START_FROM_VALUES,
  AUTOMATION_DEFAULT_REPLY_MODES,
  AUTOMATION_KEYWORD_MATCHES,
  AUTOMATION_NEXT_POST_STATUSES,
  AUTOMATION_STATUSES,
  AUTOMATION_TARGET_SCOPES,
  AUTOMATION_TRIGGER_TYPES,
  AUTOMATION_WINDOW_STATES,
} from '@/domains/app/sub-domains/automation/automation.constants.js';
import {
  INSTAGRAM_WEBHOOK_EVENT_KINDS,
  INSTAGRAM_WEBHOOK_EVENT_SKIP_REASONS,
  INSTAGRAM_WEBHOOK_EVENT_STATUSES,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.constants.js';

// ── Instagram account settings (feat-instagram-dm-sending routes-final § 2.B.6) ──
// Mirrors serializeInstagramAccountSettings key for key. Each owner limit null = the settings file.
const nullableLimit = (maximum: number, minimum = 1) => ({
  type: 'integer',
  minimum,
  maximum,
  nullable: true,
});

export const instagramAccountSettingsSchema = {
  type: 'object',
  properties: {
    is_automation_enabled: { type: 'boolean' },
    opening_hour_limit: nullableLimit(750),
    opening_day_limit: { type: 'integer', minimum: 1, nullable: true },
    fast_hour_limit: { type: 'integer', minimum: 1, nullable: true },
    person_hour_limit: { type: 'integer', minimum: 1, nullable: true },
    broadcast_hour_limit: nullableLimit(2000),
    effective_limits: {
      type: 'object',
      properties: {
        opening_hour_limit: { type: 'integer' },
        opening_day_limit: { type: 'integer', nullable: true },
        fast_hour_limit: { type: 'integer' },
        person_hour_limit: { type: 'integer' },
        broadcast_hour_limit: { type: 'integer' },
      },
    },
    is_day_limit_enabled: { type: 'boolean' },
    is_automatic_notice_enabled: { type: 'boolean' },
    extra_stop_words: { type: 'array', items: { type: 'string' }, maxItems: 50 },
    is_comment_reply_trigger_enabled: { type: 'boolean' },
    is_once_per_person_per_post_enabled: { type: 'boolean' },
    is_mark_seen_after_reply_enabled: { type: 'boolean' },
    is_mark_seen_on_open_enabled: { type: 'boolean' },
    extra_delay_seconds_min: nullableLimit(20),
    extra_delay_seconds_max: nullableLimit(20),
    updated_by_user_id: { type: 'string', nullable: true },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

export const instagramAccountSettingsExample = {
  is_automation_enabled: true,
  opening_hour_limit: null,
  opening_day_limit: null,
  fast_hour_limit: null,
  person_hour_limit: null,
  broadcast_hour_limit: null,
  effective_limits: {
    opening_hour_limit: 150,
    opening_day_limit: null,
    fast_hour_limit: 10_000,
    person_hour_limit: 60,
    broadcast_hour_limit: 600,
  },
  is_day_limit_enabled: false,
  is_automatic_notice_enabled: false,
  extra_stop_words: [],
  is_comment_reply_trigger_enabled: true,
  is_once_per_person_per_post_enabled: true,
  is_mark_seen_after_reply_enabled: false,
  is_mark_seen_on_open_enabled: false,
  extra_delay_seconds_min: null,
  extra_delay_seconds_max: null,
  updated_by_user_id: null,
  updated_at: '2026-11-21T09:00:00.000Z',
};

// ── Channel account (feat-instagram-dm-sending routes-final § 1B.6) ──
// Mirrors serializeChannelAccountSummary / serializeChannelAccount key for key. Never a token.
// feat-meta-connect-flow IG4: the last "Allow access to messages" answer.
export const instagramMessageAccessSchema = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: [...INSTAGRAM_MESSAGE_ACCESS_STATES] },
    checked_at: { type: 'string', format: 'date-time', nullable: true },
  },
};

const instagramMessageAccessExample = { status: 'on', checked_at: '2026-11-21T09:01:00.000Z' };

export const channelAccountSummarySchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    channel: { type: 'string', enum: ['instagram'] },
    display_name: { type: 'string' },
    profile_picture_url: { type: 'string', nullable: true },
    connection_status: { type: 'string', enum: ['connected', 'error', 'revoked'] },
    channel_connection_id: { type: 'string' },
    is_paused: { type: 'boolean' },
    is_suspended: { type: 'boolean' },
    is_automation_enabled: { type: 'boolean' },
    has_sending_stop: { type: 'boolean' },
    connected_at: { type: 'string', format: 'date-time' },
    instagram: {
      type: 'object',
      nullable: true,
      properties: { message_access: instagramMessageAccessSchema },
    },
  },
};

export const channelAccountSummaryExample = {
  id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  channel: 'instagram',
  display_name: '@handmade.shop',
  profile_picture_url: 'https://scontent.cdninstagram.com/v/handmade-shop-profile.jpg',
  connection_status: 'connected',
  channel_connection_id: 'chc_p4k8m2x9q1w7n3v5a1b2c',
  is_paused: false,
  is_suspended: false,
  is_automation_enabled: true,
  has_sending_stop: false,
  connected_at: '2026-11-21T09:00:00.000Z',
  instagram: { message_access: instagramMessageAccessExample },
};

export const channelAccountSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    channel: { type: 'string', enum: ['instagram'] },
    display_name: { type: 'string' },
    connection_status: { type: 'string', enum: ['connected', 'error', 'revoked'] },
    channel_connection: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        provider: { type: 'string' },
        status: { type: 'string' },
      },
    },
    is_automation_enabled: { type: 'boolean' },
    is_paused: { type: 'boolean' },
    paused_at: { type: 'string', format: 'date-time', nullable: true },
    is_suspended: { type: 'boolean' },
    plan_stop_reason: {
      type: 'string',
      enum: ['plan_limit', 'plan_ended', 'plan_downgrade'],
      nullable: true,
      description:
        'The plan stop the account holds. Only `plan_ended` is still written (the organization read-only); `plan_limit` and `plan_downgrade` are stored values an account can hold until its next plan pass ends them — no plan caps the accounts (change-flowdm-no-limits CA3, CA5).',
    },
    plan_stopped_at: { type: 'string', format: 'date-time', nullable: true },
    active_stop: {
      type: 'object',
      nullable: true,
      properties: {
        lane: { type: 'string' },
        reason: { type: 'string' },
        stop_until: { type: 'string', format: 'date-time', nullable: true },
      },
    },
    new_account_limit_ends_at: { type: 'string', format: 'date-time', nullable: true },
    connected_by_user_id: { type: 'string', nullable: true },
    connected_at: { type: 'string', format: 'date-time' },
    disconnected_at: { type: 'string', format: 'date-time', nullable: true },
    instagram: {
      type: 'object',
      nullable: true,
      properties: {
        instagram_user_id: { type: 'string' },
        username: { type: 'string', nullable: true },
        account_type: {
          type: 'string',
          enum: ['business', 'creator'],
          nullable: true,
          description:
            'Not served by Meta for this login (Facebook Login for Business): null unless a later login tells',
        },
        is_private: {
          type: 'boolean',
          description:
            'Always false for a connected account: only professional (Business or Creator) accounts connect, and a professional Instagram account cannot be private. Meta serves no such field for this login',
        },
        followers_count: { type: 'integer' },
        profile_picture_url: { type: 'string', nullable: true },
        starter_questions_set_at: { type: 'string', format: 'date-time', nullable: true },
        is_webhook_subscribed: { type: 'boolean' },
        is_messages_webhook_missing: { type: 'boolean' },
        message_access: instagramMessageAccessSchema,
        profile_synced_at: { type: 'string', format: 'date-time', nullable: true },
        settings: instagramAccountSettingsSchema,
      },
    },
  },
};

export const channelAccountExample = {
  id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  channel: 'instagram',
  display_name: '@handmade.shop',
  connection_status: 'connected',
  channel_connection: { id: 'chc_p4k8m2x9q1w7n3v5a1b2c', provider: 'meta', status: 'connected' },
  is_automation_enabled: true,
  is_paused: false,
  paused_at: null,
  is_suspended: false,
  plan_stop_reason: null,
  plan_stopped_at: null,
  active_stop: null,
  new_account_limit_ends_at: '2026-11-28T09:00:00.000Z',
  connected_by_user_id: 'usr_m7n2p5q8w1r4x9k3a1b2c',
  connected_at: '2026-11-21T09:00:00.000Z',
  disconnected_at: null,
  instagram: {
    instagram_user_id: '17841400000000001',
    username: 'handmade.shop',
    account_type: 'business',
    is_private: false,
    followers_count: 1204,
    profile_picture_url: 'https://scontent.cdninstagram.com/v/handmade-shop-profile.jpg',
    starter_questions_set_at: null,
    is_webhook_subscribed: true,
    is_messages_webhook_missing: false,
    message_access: instagramMessageAccessExample,
    profile_synced_at: '2026-11-21T09:00:00.000Z',
    settings: instagramAccountSettingsExample,
  },
};

// ── Channel connection (feat-instagram-dm-sending routes-final § 1.6) ──
// Mirrors serializeChannelConnection key for key. Never the token.
const channelConnectionAccountSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    channel: { type: 'string', enum: ['instagram'] },
    display_name: { type: 'string' },
    profile_picture_url: { type: 'string', nullable: true },
    connection_status: { type: 'string', enum: ['connected', 'error', 'revoked'] },
  },
};

const channelConnectionAccountExample = {
  id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  channel: 'instagram',
  display_name: '@handmade.shop',
  profile_picture_url: 'https://scontent.cdninstagram.com/v/handmade-shop-profile.jpg',
  connection_status: 'connected',
};

export const channelConnectionSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    provider: { type: 'string', enum: ['meta'] },
    client_business_id: { type: 'string' },
    login_type: { type: 'string', enum: ['unified'] },
    status: { type: 'string', enum: ['connected', 'error', 'revoked'] },
    status_changed_at: { type: 'string', format: 'date-time' },
    scopes: { type: 'array', items: { type: 'string' } },
    has_ads_access: { type: 'boolean' },
    has_collaborators_access: { type: 'boolean' },
    connected_by_user_id: { type: 'string', nullable: true },
    connected_at: { type: 'string', format: 'date-time' },
    last_checked_at: { type: 'string', format: 'date-time', nullable: true },
    last_check_error: { type: 'string', nullable: true },
    disconnected_at: { type: 'string', format: 'date-time', nullable: true },
    channel_accounts: { type: 'array', items: channelConnectionAccountSchema },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

export const channelConnectionExample = {
  id: 'chc_q4w8n1v3a1b2ck7x9m2pr',
  provider: 'meta',
  client_business_id: '5550001234567890',
  login_type: 'unified',
  status: 'connected',
  status_changed_at: '2026-11-24T09:00:00.000Z',
  scopes: ['instagram_basic', 'instagram_manage_messages', 'instagram_manage_comments'],
  has_ads_access: false,
  has_collaborators_access: false,
  connected_by_user_id: 'usr_m7n2p5q8w1r4x9k3a1b2c',
  connected_at: '2026-11-24T09:00:00.000Z',
  last_checked_at: '2026-11-24T09:00:00.000Z',
  last_check_error: null,
  disconnected_at: null,
  channel_accounts: [channelConnectionAccountExample],
  created_at: '2026-11-24T09:00:00.000Z',
  updated_at: '2026-11-24T09:00:00.000Z',
};

// Routes 1 and 40.
export const channelConnectStartSchema = {
  type: 'object',
  properties: {
    login_url: { type: 'string', format: 'uri' },
    state_expires_at: { type: 'string', format: 'date-time' },
  },
};

export const channelConnectStartExample = {
  login_url:
    'https://www.facebook.com/dialog/oauth?client_id=1234567890&config_id=987654321&redirect_uri=https%3A%2F%2Fapp.example.com%2Fconnect%2Fmeta&response_type=code&state=Vh3k-example-state-43-characters-long-aaaaa&prompt=login',
  state_expires_at: '2026-11-24T09:10:00.000Z',
};

// Route 2.
export const channelConnectResultSchema = {
  type: 'object',
  properties: {
    outcome: {
      type: 'string',
      enum: ['connected', 'reconnected', 'cancelled', 'no_accounts_shared'],
      description:
        "Which case the callback was (feat-meta-connect-flow CN2). `cancelled` (Meta's cancel, CN1) answers `{ outcome }` only, with `meta.error_reason`.",
    },
    is_reconnect: { type: 'boolean' },
    channel_connection: channelConnectionSchema,
    accounts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          channel: { type: 'string', enum: ['instagram'] },
          provider_account_id: { type: 'string' },
          username: { type: 'string', nullable: true },
          profile_picture_url: { type: 'string', nullable: true },
          state: { type: 'string', enum: ['connected_here', 'connected_elsewhere', 'free'] },
          channel_account_id: { type: 'string', nullable: true },
        },
      },
    },
    reconnected_account_ids: { type: 'array', items: { type: 'string' } },
    marked_not_shared_account_ids: { type: 'array', items: { type: 'string' } },
  },
};

export const channelConnectResultExample = {
  outcome: 'connected',
  is_reconnect: false,
  channel_connection: { ...channelConnectionExample, channel_accounts: [] },
  accounts: [
    {
      channel: 'instagram',
      provider_account_id: '17841400000000001',
      username: 'handmade.shop',
      profile_picture_url: null,
      state: 'free',
      channel_account_id: null,
    },
  ],
  reconnected_account_ids: [],
  marked_not_shared_account_ids: [],
};

// Route 151 (feat-meta-connect-flow CN7) — mirrors serializeNotSharedAnyMoreAsset / toConnectAccount.
export const channelSharedAssetSchema = {
  type: 'object',
  properties: {
    channel: { type: 'string', enum: ['instagram'] },
    provider_account_id: { type: 'string' },
    username: { type: 'string', nullable: true },
    profile_picture_url: { type: 'string', nullable: true },
    state: {
      type: 'string',
      enum: ['free', 'connected_here', 'connected_elsewhere', 'not_shared_any_more'],
    },
    channel_account_id: { type: 'string', nullable: true },
  },
};

export const channelSharedAssetExample = {
  channel: 'instagram',
  provider_account_id: '17841400000000001',
  username: 'handmade.shop',
  profile_picture_url: null,
  state: 'free',
  channel_account_id: null,
};

// Route 152 (feat-meta-connect-flow CN8).
export const channelConnectOptionsSchema = {
  type: 'object',
  properties: {
    provider: { type: 'string', enum: ['meta'] },
    is_configured: { type: 'boolean' },
    is_page_login_offered: { type: 'boolean' },
    can_manage: { type: 'boolean' },
  },
};

export const channelConnectOptionsExample = {
  provider: 'meta',
  is_configured: true,
  is_page_login_offered: false,
  can_manage: true,
};

// Route 153 (feat-meta-connect-flow AC1, AC2).
export const channelAccountCapabilitiesSchema = {
  type: 'object',
  properties: {
    channel_account_id: { type: 'string' },
    channel: { type: 'string', enum: ['instagram'] },
    scopes_source: { type: 'string', enum: ['account', 'connection'] },
    features: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          feature: { type: 'string', enum: [...CHANNEL_FEATURE_KEYS] },
          is_allowed: { type: 'boolean' },
          reason: { type: 'string', nullable: true, enum: [...CHANNEL_FEATURE_REFUSAL_REASONS] },
          permission: { type: 'string', nullable: true },
          plan_switch: { type: 'string', nullable: true },
          fix: { type: 'string', nullable: true, enum: [...CHANNEL_CAPABILITY_FIXES] },
        },
      },
    },
    blockers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          blocker: { type: 'string', enum: [...CHANNEL_ACCOUNT_BLOCKERS] },
          since: { type: 'string', format: 'date-time', nullable: true },
          fix: {
            type: 'string',
            enum: [...CHANNEL_CAPABILITY_FIXES],
            description:
              'What lifts the blocker. `plan_limit` and `plan_downgrade` answer `none` — a stop that ends by itself at the next plan pass; upgrading no longer lifts it (change-flowdm-no-limits CA6). `plan_ended` answers `upgrade`.',
          },
        },
      },
    },
  },
};

export const channelAccountCapabilitiesExample = {
  channel_account_id: 'cha_7k2m9p4q8r1s5t3v6w0xy',
  channel: 'instagram',
  scopes_source: 'connection',
  features: [
    {
      feature: 'email_ask',
      is_allowed: true,
      reason: null,
      permission: null,
      plan_switch: null,
      fix: null,
    },
    {
      feature: 'past_comments',
      is_allowed: false,
      reason: 'plan_lacks_feature',
      permission: null,
      plan_switch: 'past_comments',
      fix: 'upgrade',
    },
  ],
  blockers: [{ blocker: 'paused', since: '2026-11-26T10:00:00.000Z', fix: 'resume' }],
};

// Route 154 (feat-meta-connect-flow IG2).
export const instagramMessageAccessCheckSchema = {
  type: 'object',
  properties: {
    channel_account_id: { type: 'string' },
    status: { type: 'string', enum: [...INSTAGRAM_MESSAGE_ACCESS_STATES] },
    checked_at: { type: 'string', format: 'date-time', nullable: true },
    is_from_meta: { type: 'boolean' },
  },
};

export const instagramMessageAccessCheckExample = {
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  status: 'off',
  checked_at: '2026-11-26T10:00:00.000Z',
  is_from_meta: true,
};

// Route 3.
export const channelAccountPickResultSchema = {
  type: 'object',
  properties: {
    channel_connection_id: { type: 'string' },
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          provider_account_id: { type: 'string' },
          result: {
            type: 'string',
            enum: ['connected', 'already_connected', 'connected_elsewhere', 'not_assigned'],
          },
          channel_account: { ...channelConnectionAccountSchema, nullable: true },
        },
      },
    },
  },
};

export const channelAccountPickResultExample = {
  channel_connection_id: 'chc_q4w8n1v3a1b2ck7x9m2pr',
  results: [
    {
      provider_account_id: '17841400000000001',
      result: 'connected',
      channel_account: channelConnectionAccountExample,
    },
  ],
};

// ── The ad picker (routes 41 and 15, MC13) ──
// Mirror serializeMetaAdAccount / serializeMetaAd key for key (routes-final § 1.6).
export const metaAdAccountSchema = {
  type: 'object',
  properties: {
    ad_account_id: { type: 'string', description: "Meta's ad account id, digits, no act_ prefix" },
    name: { type: 'string', nullable: true },
    account_status: {
      type: 'integer',
      nullable: true,
      description: "Meta's account_status (1 active, 2 disabled, …)",
    },
  },
};

export const metaAdAccountExample = {
  ad_account_id: '1234567890123',
  name: 'Handmade Shop ads',
  account_status: 1,
};

export const metaAdSchema = {
  type: 'object',
  properties: {
    ad_id: { type: 'string' },
    name: { type: 'string', nullable: true },
    status: { type: 'string', nullable: true, description: "Meta's effective_status" },
    ad_account_id: { type: 'string' },
    instagram_media_id: { type: 'string', nullable: true },
    channel_account_id: {
      type: 'string',
      nullable: true,
      description:
        "The organization's channel account the ad runs as (matched by its Instagram id)",
    },
    thumbnail_url: { type: 'string', nullable: true },
    created_at: { type: 'string', nullable: true, description: "Meta's created_time, as sent" },
  },
};

export const metaAdExample = {
  ad_id: '120200000000000001',
  name: 'Winter sale',
  status: 'ACTIVE',
  ad_account_id: '1234567890123',
  instagram_media_id: '18030000000000001',
  channel_account_id: 'iga_q4w8n1v3a1b2ck7x9m2pr',
  thumbnail_url: 'https://scontent.cdninstagram.com/v/ad-thumbnail.jpg',
  created_at: '2026-11-01T10:00:00+0000',
};

/** `meta.ad_access` of the ad picker (MC13): `missing` → an empty list and "Connect an ad account". */
export const adAccessMetaProperty = {
  ad_access: {
    type: 'string',
    enum: ['granted', 'missing'],
    description:
      'granted when the connection holds ads_read; missing → the list is empty (offer Connect an ad account)',
  },
};

// ── Instagram media item (route 5) ──
// Mirrors serializeInstagramMediaItem key for key (routes-final § 1.C.6).
const instagramMediaChildSchema = {
  type: 'object',
  properties: {
    instagram_media_id: { type: 'string' },
    media_type: { type: 'string', enum: ['image', 'video'], nullable: true },
    media_url: { type: 'string', nullable: true },
    thumbnail_url: { type: 'string', nullable: true },
  },
};

// Mirrors InstagramMediaCollaborator (feat-instagram-collabs-and-media IM1).
const instagramMediaCollaboratorSchema = {
  type: 'object',
  properties: {
    instagram_user_id: { type: 'string' },
    username: { type: 'string' },
    invite_status: { type: 'string', enum: ['accepted', 'pending'] },
  },
};

export const instagramMediaItemSchema = {
  type: 'object',
  properties: {
    instagram_media_id: { type: 'string' },
    kind: { type: 'string', enum: ['post', 'reel', 'ad_post'] },
    caption: { type: 'string', nullable: true },
    media_type: { type: 'string', enum: ['image', 'video', 'carousel_album'], nullable: true },
    media_product_type: {
      type: 'string',
      enum: ['feed', 'reels', 'story', 'ad', 'live'],
      nullable: true,
    },
    media_url: { type: 'string', nullable: true },
    thumbnail_url: { type: 'string', nullable: true },
    permalink: { type: 'string', nullable: true },
    published_at: { type: 'string', format: 'date-time', nullable: true },
    comments_count: { type: 'integer', nullable: true },
    like_count: { type: 'integer', nullable: true },
    children: { type: 'array', items: instagramMediaChildSchema, nullable: true },
    collaborators: { type: 'array', items: instagramMediaCollaboratorSchema, maxItems: 5 },
  },
};

export const instagramMediaItemExample = {
  instagram_media_id: '18030000000000004',
  kind: 'post',
  caption: 'Three colours, one price — comment SHOP',
  media_type: 'carousel_album',
  media_product_type: 'feed',
  media_url: 'https://scontent.cdninstagram.com/v/handmade-shop-carousel-cover.jpg',
  thumbnail_url: null,
  permalink: 'https://www.instagram.com/p/HandmadeShopCarousel/',
  published_at: '2026-11-18T12:00:00.000Z',
  comments_count: 31,
  like_count: 512,
  children: [
    {
      instagram_media_id: '18030000000000005',
      media_type: 'image',
      media_url: 'https://scontent.cdninstagram.com/v/handmade-shop-carousel-red.jpg',
      thumbnail_url: null,
    },
    {
      instagram_media_id: '18030000000000006',
      media_type: 'video',
      media_url: 'https://scontent.cdninstagram.com/o1/v/handmade-shop-carousel-blue.mp4',
      thumbnail_url: 'https://scontent.cdninstagram.com/v/handmade-shop-carousel-blue-cover.jpg',
    },
  ],
  collaborators: [
    {
      instagram_user_id: '17841400000000077',
      username: 'studio.partner',
      invite_status: 'accepted',
    },
  ],
};

// ── Collaborative media item (feat-instagram-collabs-and-media route 3, IM6) ──
// Mirrors serializeInstagramCollaborativeMediaItem key for key.
export const instagramCollaborativeMediaItemSchema = {
  type: 'object',
  properties: {
    instagram_media_id: { type: 'string' },
    owner_username: { type: 'string', nullable: true },
    kind: { type: 'string', enum: ['post', 'reel', 'ad_post'] },
    caption: { type: 'string', nullable: true },
    media_type: { type: 'string', enum: ['image', 'video', 'carousel_album'], nullable: true },
    media_product_type: {
      type: 'string',
      enum: ['feed', 'reels', 'story', 'ad', 'live'],
      nullable: true,
    },
    media_url: { type: 'string', nullable: true },
    thumbnail_url: { type: 'string', nullable: true },
    permalink: { type: 'string', nullable: true },
    published_at: { type: 'string', format: 'date-time', nullable: true },
    comments_count: { type: 'integer', nullable: true },
    like_count: { type: 'integer', nullable: true },
    is_automatable: { type: 'boolean', enum: [false] },
    not_automatable_reason: { type: 'string', enum: ['not_owner'] },
  },
};

export const instagramCollaborativeMediaItemExample = {
  instagram_media_id: '18030000000000009',
  owner_username: 'studio.partner',
  kind: 'reel',
  caption: 'Our collab drop is live',
  media_type: 'video',
  media_product_type: 'reels',
  media_url: 'https://scontent.cdninstagram.com/o1/v/studio-partner-collab.mp4',
  thumbnail_url: 'https://scontent.cdninstagram.com/v/studio-partner-collab-cover.jpg',
  permalink: 'https://www.instagram.com/reel/StudioPartnerCollab/',
  published_at: '2026-12-01T10:00:00.000Z',
  comments_count: 12,
  like_count: 340,
  is_automatable: false,
  not_automatable_reason: 'not_owner',
};

// ── Instagram story (route 6) ──
// Mirrors serializeInstagramStory key for key; expires_at = published_at + 24 h.
export const instagramStorySchema = {
  type: 'object',
  properties: {
    instagram_story_id: { type: 'string' },
    media_type: { type: 'string', enum: ['image', 'video'], nullable: true },
    media_url: { type: 'string', nullable: true },
    thumbnail_url: { type: 'string', nullable: true },
    permalink: { type: 'string', nullable: true },
    published_at: { type: 'string', format: 'date-time', nullable: true },
    expires_at: { type: 'string', format: 'date-time', nullable: true },
  },
};

export const instagramStoryExample = {
  instagram_story_id: '17900000000000002',
  media_type: 'video',
  media_url: 'https://scontent.cdninstagram.com/o1/v/handmade-shop-story.mp4',
  thumbnail_url: 'https://scontent.cdninstagram.com/v/handmade-shop-story-thumbnail.jpg',
  permalink: 'https://www.instagram.com/stories/handmade.shop/17900000000000002/',
  published_at: '2026-11-21T09:40:00.000Z',
  expires_at: '2026-11-22T09:40:00.000Z',
};

// ── Meta callbacks (routes 7–8, § 1.D.6) ──
// Route 7's `data` is always null — Meta reads only the 200.
export const metaDeauthorizeAcknowledgementSchema = {
  type: 'object',
  nullable: true,
  description: "Always null — Meta reads only the status; the account's changes are not echoed.",
};

// Route 8: Meta's documented shape, outside the { data, meta } envelope.
// Mirrors serializeMetaDataDeletionAnswer key for key.
export const metaDataDeletionAnswerSchema = {
  type: 'object',
  description:
    "Meta's data-deletion answer — sent as it is, outside the { data, meta } envelope (Meta reads these two keys at the top level).",
  properties: {
    url: {
      type: 'string',
      format: 'uri',
      description:
        "The frontend's status page for this request: FRONTEND_URL + /instagram/data-deletion?code=<confirmation_code>.",
    },
    confirmation_code: {
      type: 'string',
      pattern: '^[a-z0-9]{21}$',
      description:
        'Derived from the signed request — Meta repeating one request gets the same code.',
    },
  },
  required: ['url', 'confirmation_code'],
  example: {
    url: 'http://localhost:5173/instagram/data-deletion?code=k3v9q2x7m1p8z4w6t0r5a',
    confirmation_code: 'k3v9q2x7m1p8z4w6t0r5a',
  },
};

// ── Contact ──
// Mirrors serializeContact key for key (routes-final § 3.A.6). Never the internal ids, the note or
// deleted_at.
const contactProperties = {
  id: { type: 'string' },
  channel_account_id: { type: 'string' },
  channel: { type: 'string', enum: ['instagram'] },
  instagram_user_id: { type: 'string' },
  username: { type: 'string', nullable: true },
  full_name: { type: 'string', nullable: true },
  profile_picture_url: { type: 'string', nullable: true },
  followers_count: { type: 'integer', minimum: 0, nullable: true },
  is_following_account: { type: 'boolean', nullable: true },
  follow_checked_at: { type: 'string', format: 'date-time', nullable: true },
  // Whether the account follows her (Meta's is_business_follow_user); null = never read
  // (feat-audience CT11).
  is_followed_by_account: { type: 'boolean', nullable: true },
  email: { type: 'string', format: 'email', nullable: true },
  email_collected_at: { type: 'string', format: 'date-time', nullable: true },
  phone: { type: 'string', nullable: true },
  phone_collected_at: { type: 'string', format: 'date-time', nullable: true },
  tags: { type: 'array', items: { type: 'string' } },
  is_opted_out: { type: 'boolean' },
  opted_out_at: { type: 'string', format: 'date-time', nullable: true },
  is_automations_paused: { type: 'boolean' },
  automations_paused_at: { type: 'string', format: 'date-time', nullable: true },
  came_in_via: { type: 'string', nullable: true },
  came_in_ref: { type: 'string', nullable: true },
  first_automation_id: { type: 'string', nullable: true },
  first_seen_at: { type: 'string', format: 'date-time' },
  last_message_received_at: { type: 'string', format: 'date-time' },
  last_direct_message_received_at: { type: 'string', format: 'date-time', nullable: true },
  last_message_sent_at: { type: 'string', format: 'date-time', nullable: true },
  first_message_at: { type: 'string', format: 'date-time', nullable: true },
  last_comment_at: { type: 'string', format: 'date-time', nullable: true },
  comment_count: { type: 'integer', minimum: 0 },
  last_story_activity_at: { type: 'string', format: 'date-time', nullable: true },
  last_broadcast_at: { type: 'string', format: 'date-time', nullable: true },
  is_chat_open: { type: 'boolean' },
  // feat-notifications-links-tags-and-inbox BT3: how many of our tracked links she opened (one per
  // sent button; repeat taps and link previews never count).
  counts: {
    type: 'object',
    properties: { link_clicks: { type: 'integer', minimum: 0 } },
  },
  // The automation of her newest open run (running or waiting), null in none (feat-audience CT8).
  current_automation: {
    type: 'object',
    nullable: true,
    properties: { id: { type: 'string' }, name: { type: 'string' } },
  },
  // Her custom property values by key, only the set ones — a text, number, boolean, YYYY-MM-DD
  // date or one-of option value (feat-audience CT15).
  properties: {
    type: 'object',
    additionalProperties: {
      oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
    },
  },
  created_at: { type: 'string', format: 'date-time' },
  updated_at: { type: 'string', format: 'date-time' },
};

export const contactSchema = {
  type: 'object',
  properties: contactProperties,
};

export const contactExample = {
  id: 'con_p3k8w2m9x4r7n1v5a1b2c',
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  channel: 'instagram',
  instagram_user_id: '17841455500000001',
  username: 'jordan.lee',
  full_name: 'Jordan Lee',
  profile_picture_url: 'https://scontent.cdninstagram.com/v/jordan-lee-profile.jpg',
  followers_count: 812,
  is_following_account: true,
  follow_checked_at: '2026-11-21T09:05:00.000Z',
  is_followed_by_account: false,
  email: 'jordan.lee@example.com',
  email_collected_at: '2026-11-21T09:06:00.000Z',
  phone: '+15550100123',
  phone_collected_at: '2026-11-21T09:06:20.000Z',
  tags: ['giveaway'],
  is_opted_out: false,
  opted_out_at: null,
  is_automations_paused: false,
  automations_paused_at: null,
  came_in_via: 'comment',
  came_in_ref: null,
  first_automation_id: 'aut_m4q8x2k9p7r3n1v5a1b2c',
  first_seen_at: '2026-11-21T09:00:00.000Z',
  last_message_received_at: '2026-11-21T09:06:20.000Z',
  last_direct_message_received_at: '2026-11-21T09:06:20.000Z',
  last_message_sent_at: '2026-11-21T09:06:30.000Z',
  first_message_at: '2026-11-21T09:06:20.000Z',
  last_comment_at: '2026-11-21T09:00:00.000Z',
  comment_count: 1,
  last_story_activity_at: null,
  last_broadcast_at: null,
  is_chat_open: true,
  counts: { link_clicks: 1 },
  current_automation: { id: 'aut_m4q8x2k9p7r3n1v5a1b2c', name: 'Price reply' },
  properties: { shoe_size: 42, vip: true, plan: 'gold', birthday: '1994-05-17' },
  created_at: '2026-11-21T09:00:00.000Z',
  updated_at: '2026-11-21T09:06:30.000Z',
};

// Mirrors serializeContactDetail (routes 19, 20): the Contact plus the owner-only fields (CT13).
export const contactDetailSchema = {
  type: 'object',
  properties: {
    ...contactProperties,
    note: { type: 'string', nullable: true },
    automations_paused_by_user_id: { type: 'string', nullable: true },
    last_opening_message_at: { type: 'string', format: 'date-time', nullable: true },
    first_automation: {
      type: 'object',
      nullable: true,
      properties: { id: { type: 'string' }, name: { type: 'string' } },
    },
    open_run_count: { type: 'integer', minimum: 0 },
    // Her engagement counts (feat-audience CT10, AU-D13): integers, never null, read at request time
    // from the stored rows — the detail and the PATCH answer only; open for a later link_clicks.
    counts: {
      type: 'object',
      description:
        'Read at request time from the stored rows, so messages_sent and automations_triggered shrink as those rows age out (messages after 12 months, runs after about 3–6 months).',
      properties: {
        messages_sent: {
          type: 'integer',
          minimum: 0,
          description:
            'Messages sent to her that reached sent: automation, broadcast and team replies, what the team typed in the Instagram app included; never her own. Counts the messages kept (12 months).',
        },
        comments: {
          type: 'integer',
          minimum: 0,
          description: 'Her lifetime comment count — the same number as comment_count.',
        },
        automations_triggered: {
          type: 'integer',
          minimum: 0,
          description:
            'Every stored automation run of hers, whatever its status. Counts the runs kept (about 3–6 months).',
        },
        link_clicks: {
          type: 'integer',
          minimum: 0,
          description:
            'How many of our tracked links she opened (one per sent button; repeat taps and link previews never count).',
        },
      },
      required: ['messages_sent', 'comments', 'automations_triggered', 'link_clicks'],
    },
    instagram_conversation: {
      type: 'object',
      nullable: true,
      properties: {
        id: { type: 'string' },
        state: { type: 'string', enum: ['open', 'waiting_on_us', 'waiting_on_contact', 'closed'] },
        taken_by: { type: 'string', enum: ['team_member', 'instagram_app'], nullable: true },
        unread_count: { type: 'integer', minimum: 0 },
        last_message_at: { type: 'string', format: 'date-time', nullable: true },
      },
    },
  },
};

export const contactDetailExample = {
  ...contactExample,
  note: 'Asked about sizes',
  automations_paused_by_user_id: null,
  last_opening_message_at: '2026-11-21T09:01:00.000Z',
  first_automation: { id: 'aut_m4q8x2k9p7r3n1v5a1b2c', name: 'Price reply' },
  open_run_count: 1,
  counts: { messages_sent: 6, comments: 1, automations_triggered: 2, link_clicks: 1 },
  instagram_conversation: {
    id: 'igcv_q2w8e4r6t1y3u5i7o9p0a',
    state: 'waiting_on_us',
    taken_by: null,
    unread_count: 2,
    last_message_at: '2026-11-21T09:06:00.000Z',
  },
};

// Mirrors serializeContactTagCount (route 22).
export const contactTagCountSchema = {
  type: 'object',
  properties: {
    tag: { type: 'string' },
    contact_count: { type: 'integer', minimum: 1 },
  },
};

export const contactTagCountExample = { tag: 'giveaway', contact_count: 312 };

// Route 21's answer (CT7), and the bulk-deletions route's with action `delete` (feat-audience CB9).
export const contactBulkActionResultSchema = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['add_tag', 'remove_tag', 'pause_automations', 'resume_automations', 'delete'],
    },
    matched_count: { type: 'integer', minimum: 0 },
    is_queued: { type: 'boolean' },
  },
};

export const contactBulkActionResultExample = {
  action: 'add_tag',
  matched_count: 1240,
  is_queued: true,
};

export const contactBulkDeletionResultExample = {
  action: 'delete',
  matched_count: 312,
  is_queued: true,
};

// feat-automation-health routes 5–6 (§ 2.6): an automation's health — all null while not live.
export const automationHealthSummarySchema = {
  type: 'object',
  properties: {
    status: { type: ['string', 'null'], enum: ['healthy', 'degraded', 'stopped', null] },
    reason: { type: ['string', 'null'] },
    since: { type: ['string', 'null'], format: 'date-time' },
  },
};

// feat-automation-health routes 3–4 (§ 2.6 Health problem) — mirrors serializeHealthProblem.
export const healthProblemSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    subject: { type: 'string', enum: ['automation', 'instagram_account', 'channel_connection'] },
    kind: { type: 'string' },
    automation: {
      type: ['object', 'null'],
      properties: { id: { type: 'string' }, name: { type: 'string' } },
    },
    channel_account_id: { type: ['string', 'null'] },
    channel_connection_id: { type: ['string', 'null'] },
    detail: { type: 'object', additionalProperties: true },
    opened_at: { type: 'string', format: 'date-time' },
    last_seen_at: { type: 'string', format: 'date-time' },
    resolved_at: { type: ['string', 'null'], format: 'date-time' },
    notified_at: { type: ['string', 'null'], format: 'date-time' },
    is_open: { type: 'boolean' },
  },
};

export const healthProblemExample = {
  id: 'hlpr_q4w7e1r5t6y0uk3j9x2m8',
  subject: 'automation',
  kind: 'delivery_failing',
  automation: { id: 'aut_k3j9x2m8q4w7e1r5t6y0u', name: 'Price list' },
  channel_account_id: 'cha_m8q4w7e1r5t6y0uk3j9x2',
  channel_connection_id: null,
  detail: { settled_count: 40, failed_count: 14 },
  opened_at: '2026-12-01T09:15:00.000Z',
  last_seen_at: '2026-12-01T10:15:00.000Z',
  resolved_at: null,
  notified_at: '2026-12-01T09:15:02.000Z',
  is_open: true,
};

export const healthProblemTotalsMetaProperty = {
  totals: {
    type: 'object',
    properties: {
      healthy: { type: 'integer', minimum: 0 },
      degraded: { type: 'integer', minimum: 0 },
      stopped: { type: 'integer', minimum: 0 },
    },
  },
};

const reasonCountSchema = {
  type: 'object',
  properties: {
    total: { type: 'integer', minimum: 0 },
    by_reason: {
      type: 'array',
      items: {
        type: 'object',
        properties: { reason: { type: 'string' }, count: { type: 'integer', minimum: 0 } },
      },
    },
  },
};

const funnelSchema = {
  type: 'object',
  properties: {
    triggered: { type: 'integer', minimum: 0 },
    ignored: reasonCountSchema,
    sent: { type: 'integer', minimum: 0 },
    unknown: { type: 'integer', minimum: 0 },
    skipped: reasonCountSchema,
    failed: reasonCountSchema,
    expired: reasonCountSchema,
    replied: { type: 'integer', minimum: 0 },
  },
};

// feat-automation-health route 4 (§ 2.6 Automation health) — mirrors getAutomationHealth.
export const automationHealthSchema = {
  type: 'object',
  properties: {
    status: {
      type: 'object',
      properties: {
        health_status: { type: ['string', 'null'], enum: ['healthy', 'degraded', 'stopped', null] },
        health_reason: { type: ['string', 'null'] },
        health_since: { type: ['string', 'null'], format: 'date-time' },
        last_delivered_at: { type: ['string', 'null'], format: 'date-time' },
        last_failed_at: { type: ['string', 'null'], format: 'date-time' },
      },
    },
    funnel: {
      type: 'object',
      properties: { today: funnelSchema, last_7_days: funnelSchema, last_30_days: funnelSchema },
    },
    open_problems: { type: 'array', items: healthProblemSchema },
  },
};

const funnelExample = {
  triggered: 120,
  ignored: { total: 8, by_reason: [{ reason: 'once_per_post', count: 8 }] },
  sent: 100,
  unknown: 2,
  skipped: { total: 4, by_reason: [{ reason: 'window_closed', count: 4 }] },
  failed: { total: 6, by_reason: [{ reason: 'too_fast', count: 6 }] },
  expired: { total: 0, by_reason: [] },
  replied: 41,
};

export const automationHealthExample = {
  status: {
    health_status: 'degraded',
    health_reason: 'delivery_failing',
    health_since: '2026-12-01T09:15:00.000Z',
    last_delivered_at: '2026-12-01T10:12:40.000Z',
    last_failed_at: '2026-12-01T10:13:05.000Z',
  },
  funnel: { today: funnelExample, last_7_days: funnelExample, last_30_days: funnelExample },
  open_problems: [healthProblemExample],
};

// feat-automation-health route 7 (§ 3.6 Instagram account health) — mirrors getAccountHealth.
export const instagramAccountHealthSchema = {
  type: 'object',
  properties: {
    channel_account_id: { type: 'string' },
    connection: { type: 'object', additionalProperties: true },
    permissions: {
      type: 'object',
      properties: {
        granted: { type: 'array', items: { type: 'string' } },
        needed: { type: 'array', items: { type: 'string' } },
        missing: { type: 'array', items: { type: 'string' } },
        fix: { type: ['string', 'null'], enum: ['reconnect', null] },
      },
    },
    webhooks: { type: 'object', additionalProperties: true },
    message_access: {
      type: 'object',
      properties: {
        state: { type: 'string' },
        checked_at: { type: ['string', 'null'], format: 'date-time' },
      },
    },
    // feat-never-silent RG4: another app or Meta's Business Agent owns her conversations.
    conversation_routing: {
      type: 'object',
      properties: {
        owned_elsewhere_since: { type: ['string', 'null'], format: 'date-time' },
        last_handoff_reason: {
          type: ['string', 'null'],
          enum: ['purchase_intent', 'payment_received', 'human_requested', 'other', null],
        },
        fix: { type: ['string', 'null'], enum: ['check_conversation_routing', null] },
      },
    },
    sending: { type: ['object', 'null'], additionalProperties: true },
    meta_usage: {
      type: 'object',
      properties: {
        percent: { type: 'integer', minimum: 0, maximum: 100 },
        band: { type: 'string', enum: ['normal', 'slow', 'wait'] },
        wait_until: { type: ['string', 'null'], format: 'date-time' },
      },
    },
    meta_state: {
      type: ['object', 'null'],
      properties: {
        stop_reason: { type: 'string' },
        until: { type: ['string', 'null'], format: 'date-time' },
      },
    },
    open_problems: { type: 'array', items: healthProblemSchema },
  },
};

export const instagramAccountHealthExample = {
  channel_account_id: 'cha_m8q4w7e1r5t6y0uk3j9x2',
  connection: {
    status: 'connected',
    status_changed_at: '2026-11-20T08:00:00.000Z',
    token_expires_at: null,
    token_expires_in_days: null,
    last_checked_at: '2026-12-01T03:10:00.000Z',
    last_check_error: null,
  },
  permissions: {
    granted: ['instagram_basic', 'instagram_manage_comments', 'instagram_manage_messages'],
    needed: ['instagram_basic', 'instagram_manage_comments', 'instagram_manage_messages'],
    missing: [],
    fix: null,
  },
  webhooks: {
    subscribed_at: '2026-11-20T08:01:00.000Z',
    last_event_received_at: '2026-12-01T09:55:00.000Z',
    messages_webhook_seen_at: '2026-12-01T09:00:00.000Z',
    messages_webhook_missing_at: null,
    silent_since: null,
  },
  message_access: { state: 'on', checked_at: '2026-11-20T08:02:00.000Z' },
  conversation_routing: { owned_elsewhere_since: null, last_handoff_reason: null, fix: null },
  sending: null,
  meta_usage: { percent: 12, band: 'normal', wait_until: null },
  meta_state: null,
  open_problems: [],
};

// feat-automation-health routes 1–2 (§ 1.6 Automation outcomes) — mirrors serializeAutomationOutcomes.
export const automationOutcomesSchema = {
  type: 'object',
  properties: {
    entries: {
      type: 'array',
      maxItems: 100,
      items: {
        type: 'object',
        properties: {
          at: { type: 'string', format: 'date-time' },
          automation: {
            type: ['object', 'null'],
            properties: { id: { type: 'string' }, name: { type: 'string' } },
          },
          outcome: {
            type: 'string',
            enum: [
              'triggered',
              'ignored',
              'sent',
              'unknown',
              'skipped',
              'failed',
              'expired',
              'replied',
            ],
          },
          reason: { type: ['string', 'null'] },
          source: { type: 'string', enum: ['run', 'message', 'event', 'comment_log'] },
          run_id: { type: ['string', 'null'] },
          message_type: { type: ['string', 'null'] },
          meta_error: {
            type: ['object', 'null'],
            properties: {
              code: { type: ['integer', 'null'] },
              subcode: { type: ['integer', 'null'] },
            },
          },
          retry: {
            type: ['object', 'null'],
            properties: {
              is_possible: { type: 'boolean' },
              why_not: { type: ['string', 'null'] },
            },
          },
        },
      },
    },
    is_truncated: { type: 'boolean' },
    windows: {
      type: 'object',
      properties: {
        runs_from: { type: 'string', format: 'date-time' },
        messages_from: { type: 'string', format: 'date-time' },
        events_from: { type: 'string', format: 'date-time' },
        comment_logs_from: { type: 'string', format: 'date-time' },
      },
    },
  },
};

export const automationOutcomesExample = {
  entries: [
    {
      at: '2026-12-01T09:14:05.000Z',
      automation: { id: 'aut_k3j9x2m8q4w7e1r5t6y0u', name: 'Price list' },
      outcome: 'failed',
      reason: 'too_fast',
      source: 'message',
      run_id: 'run_p0o9i8u7y6t5r4e3w2q1a',
      message_type: 'opening_message',
      meta_error: { code: 4, subcode: 2207051 },
      retry: { is_possible: true, why_not: null },
    },
    {
      at: '2026-12-01T09:14:02.000Z',
      automation: { id: 'aut_k3j9x2m8q4w7e1r5t6y0u', name: 'Price list' },
      outcome: 'triggered',
      reason: null,
      source: 'run',
      run_id: 'run_p0o9i8u7y6t5r4e3w2q1a',
      message_type: null,
      meta_error: null,
      retry: null,
    },
  ],
  is_truncated: false,
  windows: {
    runs_from: '2026-09-02T09:20:00.000Z',
    messages_from: '2026-11-01T09:20:00.000Z',
    events_from: '2026-11-23T09:20:00.000Z',
    comment_logs_from: '2026-09-02T09:20:00.000Z',
  },
};

// Routes 25 and 36 (3.A.6 Failed messages summary) — mirrors serializeFailedMessagesSummary.
export const failedMessagesSummarySchema = {
  type: 'object',
  properties: {
    failed_count: { type: 'integer', minimum: 0 },
    retryable_count: { type: 'integer', minimum: 0 },
    not_retryable: {
      type: 'object',
      properties: Object.fromEntries(
        [
          'too_old',
          'chat_closed',
          'final_for_person',
          'text_refused',
          'broadcast',
          'already_retried',
        ].map((reason) => [reason, { type: 'integer', minimum: 0 }]),
      ),
    },
    horizon_days: { type: 'integer', minimum: 1 },
  },
};

export const failedMessagesSummaryExample = {
  failed_count: 42,
  retryable_count: 30,
  not_retryable: {
    too_old: 5,
    chat_closed: 4,
    final_for_person: 2,
    text_refused: 0,
    broadcast: 0,
    already_retried: 1,
  },
  horizon_days: 30,
};

// Routes 26 and 37 (3.A.6 Failed messages retry) — mirrors serializeFailedMessagesRetry.
export const failedMessagesRetrySchema = {
  type: 'object',
  properties: {
    expected_retry_count: { type: 'integer', minimum: 0 },
    is_queued: { type: 'boolean' },
  },
};

export const failedMessagesRetryExample = { expected_retry_count: 30, is_queued: false };

// Route 24 (3.A.6 Contact activity item) — a message or a run event, never her text.
export const contactActivityItemSchema = {
  type: 'object',
  properties: {
    id: { type: ['string', 'null'] },
    source: { type: 'string', enum: ['message', 'run_event'] },
    occurred_at: { type: 'string', format: 'date-time' },
    automation: {
      type: ['object', 'null'],
      properties: { id: { type: 'string' }, name: { type: 'string' } },
    },
    automation_run_id: { type: ['string', 'null'] },
    broadcast_id: { type: ['string', 'null'] },
    message_type: { type: 'string' },
    message_number: { type: ['integer', 'null'] },
    status: { type: ['string', 'null'] },
    reason: { type: ['string', 'null'] },
    channel: { type: ['string', 'null'] },
    event_type: { type: 'string' },
  },
};

export const contactActivityItemExample = {
  id: 'igm_q2w8e4r6t1y3u5i7o9p0a',
  source: 'message',
  occurred_at: '2026-11-24T10:15:00.000000Z',
  automation: { id: 'aut_m4q8x2k9p7r3n1v5a1b2c', name: 'Price reply' },
  automation_run_id: 'run_k3j5h7g9f1d2s4a6p8o0i',
  broadcast_id: null,
  message_type: 'message',
  message_number: 1,
  status: 'sent',
  reason: null,
  channel: 'direct',
};

// ── Instagram webhook event ──
// Mirrors serializeInstagramWebhookEvent key for key. The payload is masked (WH17).
export const instagramWebhookEventSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    instagram_user_id: { type: 'string' },
    contact_instagram_user_id: { type: 'string', nullable: true },
    event_kind: { type: 'string', enum: [...INSTAGRAM_WEBHOOK_EVENT_KINDS] },
    event_key: { type: 'string' },
    status: { type: 'string', enum: [...INSTAGRAM_WEBHOOK_EVENT_STATUSES] },
    skip_reason: {
      type: 'string',
      enum: [...INSTAGRAM_WEBHOOK_EVENT_SKIP_REASONS],
      nullable: true,
    },
    error_message: { type: 'string', nullable: true },
    attempt_count: { type: 'integer', minimum: 0 },
    payload: { type: 'object', additionalProperties: true },
    occurred_at: { type: 'string', format: 'date-time', nullable: true },
    received_at: { type: 'string', format: 'date-time' },
    processed_at: { type: 'string', format: 'date-time', nullable: true },
  },
};

export const instagramWebhookEventExample = {
  id: 'iwe_k3m9p2q7r5t1v8w4x6y0z',
  instagram_user_id: '17841400000000001',
  contact_instagram_user_id: '17841400000000777',
  event_kind: 'comment',
  event_key: 'comment:18012345678901234',
  status: 'processed',
  skip_reason: null,
  error_message: null,
  attempt_count: 1,
  payload: {
    field: 'comments',
    value: {
      id: '18012345678901234',
      text: 'Send me the link please, write to a***@e',
      from: { id: '17841400000000777', username: 'acme_customer' },
      media: { id: '17900000000000001', media_product_type: 'FEED' },
    },
  },
  occurred_at: '2026-11-21T09:00:00.000Z',
  received_at: '2026-11-21T09:00:01.000Z',
  processed_at: '2026-11-21T09:00:03.000Z',
};

// ── Automation (feat-instagram-dm-sending routes-final § 4.A.6, ROUTE R13) ──
// Mirrors serializeAutomation / serializeAutomationListRow key for key. Never the internal ids or the
// soft-delete columns; every value list typed as its list (D19).
const automationCountsSchema = {
  type: 'object',
  properties: {
    runs_started: { type: 'integer', minimum: 0 },
    taps: { type: 'integer', minimum: 0 },
    typed_answers: { type: 'integer', minimum: 0 },
    tapped_percent: { type: 'number', nullable: true },
    by_version: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        properties: {
          runs_started: { type: 'integer' },
          taps: { type: 'integer' },
          typed_answers: { type: 'integer' },
        },
      },
    },
  },
};

// ── Automation backfill (feat-instagram-dm-sending § 4.C — routes 38–39) ──

export const automationBackfillSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', example: 'abf_q7w2e9r4t1y6u3i8a1b2c' },
    automation_id: { type: 'string', example: 'aut_m4q8x2k7p9r3t1v5a1b2c' },
    days: { type: 'integer', minimum: 1, maximum: 7 },
    status: { type: 'string', enum: ['queued', 'reading', 'done', 'failed'] },
    posts_read: { type: 'integer', minimum: 0 },
    found: { type: 'integer', minimum: 0 },
    matched: { type: 'integer', minimum: 0 },
    queued_count: { type: 'integer', minimum: 0 },
    fail_reason: { type: 'string', enum: ['meta_error', 'plan_feature_off'], nullable: true },
    requested_by_user_id: { type: 'string', nullable: true },
    created_at: { type: 'string', format: 'date-time' },
    started_at: { type: 'string', format: 'date-time', nullable: true },
    done_at: { type: 'string', format: 'date-time', nullable: true },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

export const automationBackfillExample = {
  id: 'abf_q7w2e9r4t1y6u3i8a1b2c',
  automation_id: 'aut_m4q8x2k7p9r3t1v5a1b2c',
  days: 3,
  status: 'queued',
  posts_read: 0,
  found: 0,
  matched: 0,
  queued_count: 0,
  fail_reason: null,
  requested_by_user_id: 'usr_a1b2c3d4e5f6g7h8i9j0k',
  created_at: '2026-11-21T09:00:00.000Z',
  started_at: null,
  done_at: null,
  updated_at: '2026-11-21T09:00:00.000Z',
};

export const automationSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    channel_account_id: { type: 'string' },
    name: { type: 'string' },
    status: { type: 'string', enum: [...AUTOMATION_STATUSES] },
    channel: { type: 'string' },
    trigger_type: { type: 'string', enum: [...AUTOMATION_TRIGGER_TYPES] },
    also_start_from: {
      type: 'array',
      items: { type: 'string', enum: [...AUTOMATION_ALSO_START_FROM_VALUES] },
    },
    target_scope: { type: 'string', enum: [...AUTOMATION_TARGET_SCOPES] },
    target_instagram_media_id: { type: 'string', nullable: true },
    target_instagram_story_id: { type: 'string', nullable: true },
    target_starts_at: { type: 'string', format: 'date-time', nullable: true },
    target_ends_at: { type: 'string', format: 'date-time', nullable: true },
    next_post_status: { type: 'string', enum: [...AUTOMATION_NEXT_POST_STATUSES], nullable: true },
    next_post_linked_at: { type: 'string', format: 'date-time', nullable: true },
    keywords: { type: 'array', items: { type: 'string' } },
    // feat-automation-triggers AT4, AT5: the match mode and the active window (`window_state` null without one).
    keyword_match: { type: 'string', enum: [...AUTOMATION_KEYWORD_MATCHES] },
    active_starts_at: { type: 'string', format: 'date-time', nullable: true },
    active_ends_at: { type: 'string', format: 'date-time', nullable: true },
    window_state: { type: 'string', enum: [...AUTOMATION_WINDOW_STATES], nullable: true },
    ref_code: { type: 'string', nullable: true },
    link_url: { type: 'string', format: 'uri', nullable: true },
    starter_questions: { type: 'array', items: { type: 'string' } },
    ad_id: { type: 'string', nullable: true },
    trigger_tag: { type: 'string', nullable: true },
    // A `mention` automation's sources (feat-instagram-engage IM3).
    mention_sources: {
      type: 'array',
      items: { type: 'string', enum: ['caption', 'comment'] },
      minItems: 1,
      maxItems: 2,
    },
    default_reply_mode: {
      type: 'string',
      enum: [...AUTOMATION_DEFAULT_REPLY_MODES],
      nullable: true,
    },
    is_public_reply_enabled: { type: 'boolean' },
    public_reply_texts: { type: 'array', items: { type: 'string' } },
    is_public_reply_mention_enabled: { type: 'boolean' },
    is_reply_like_person_enabled: { type: 'boolean' },
    public_reply_hour_limit: { type: 'integer', nullable: true },
    is_hide_comment_after_direct_message_enabled: { type: 'boolean' },
    steps: { type: 'object', description: 'hello, follow, email, phone, messages[], tags' },
    stopped_reason: { type: 'string', nullable: true },
    health: automationHealthSummarySchema,
    stopped_at: { type: 'string', format: 'date-time', nullable: true },
    cancelled_before_at: { type: 'string', format: 'date-time', nullable: true },
    counts: automationCountsSchema,
    pro_parts_off: { type: 'array', items: { type: 'string' } },
    open_backfill: { ...automationBackfillSchema, nullable: true },
    last_triggered_at: { type: 'string', format: 'date-time', nullable: true },
    published_at: { type: 'string', format: 'date-time', nullable: true },
    created_by_user_id: { type: 'string', nullable: true },
    updated_by_user_id: { type: 'string', nullable: true },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

export const automationExample = {
  id: 'aut_m4q8x2k7p9r3t1v5a1b2c',
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  name: 'Comment GUIDE for the free guide',
  status: 'live',
  channel: 'instagram',
  trigger_type: 'comment',
  also_start_from: ['dm'],
  target_scope: 'any',
  target_instagram_media_id: null,
  target_instagram_story_id: null,
  target_starts_at: null,
  target_ends_at: null,
  next_post_status: null,
  next_post_linked_at: null,
  keywords: ['guide'],
  keyword_match: 'contains',
  active_starts_at: null,
  active_ends_at: null,
  window_state: null,
  ref_code: null,
  link_url: null,
  starter_questions: [],
  ad_id: null,
  trigger_tag: null,
  mention_sources: ['caption', 'comment'],
  default_reply_mode: null,
  is_public_reply_enabled: true,
  public_reply_texts: ['Check your DMs!', 'Sent it to you', 'Look in your inbox'],
  is_public_reply_mention_enabled: true,
  is_reply_like_person_enabled: true,
  public_reply_hour_limit: 60,
  is_hide_comment_after_direct_message_enabled: false,
  steps: {
    hello: {
      on: true,
      versions: [
        {
          text: 'Hi {name}! Want the free guide?',
          buttons: [{ title: 'Send it', action: 'next' }],
        },
      ],
    },
    messages: [{ kind: 'text', wait_minutes: 0, text: 'Here is your guide' }],
    tags: { on: true, list: ['guide'] },
  },
  stopped_reason: null,
  health: { status: 'healthy', reason: null, since: '2026-12-01T09:00:00.000Z' },
  stopped_at: null,
  cancelled_before_at: null,
  counts: {
    runs_started: 1300,
    taps: 650,
    typed_answers: 13,
    tapped_percent: 51,
    by_version: { 'hello.1': { runs_started: 1300, taps: 650, typed_answers: 0 } },
  },
  pro_parts_off: [],
  open_backfill: null,
  last_triggered_at: '2026-11-21T09:00:00.000Z',
  published_at: '2026-11-20T10:00:00.000Z',
  created_by_user_id: 'usr_a1b2c3d4e5f6g7h8i9j0k',
  updated_by_user_id: 'usr_a1b2c3d4e5f6g7h8i9j0k',
  created_at: '2026-11-21T08:00:00.000Z',
  updated_at: '2026-11-21T08:30:00.000Z',
};

export const automationListRowSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    channel_account_id: { type: 'string' },
    name: { type: 'string' },
    status: { type: 'string', enum: [...AUTOMATION_STATUSES] },
    trigger_type: { type: 'string', enum: [...AUTOMATION_TRIGGER_TYPES] },
    stopped_reason: { type: 'string', nullable: true },
    // feat-automation-triggers AT4, AT5: the match mode and the active window (`window_state` null without one).
    keyword_match: { type: 'string', enum: [...AUTOMATION_KEYWORD_MATCHES] },
    active_starts_at: { type: 'string', format: 'date-time', nullable: true },
    active_ends_at: { type: 'string', format: 'date-time', nullable: true },
    window_state: { type: 'string', enum: [...AUTOMATION_WINDOW_STATES], nullable: true },
    health: automationHealthSummarySchema,
    runs_started: { type: 'integer', minimum: 0 },
    tapped_percent: { type: 'number', nullable: true },
    last_triggered_at: { type: 'string', format: 'date-time', nullable: true },
    updated_at: { type: 'string', format: 'date-time' },
    created_at: { type: 'string', format: 'date-time' },
  },
};

export const automationListRowExample = {
  id: 'aut_m4q8x2k7p9r3t1v5a1b2c',
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  name: 'Comment GUIDE for the free guide',
  status: 'live',
  trigger_type: 'comment',
  stopped_reason: null,
  keyword_match: 'contains',
  active_starts_at: null,
  active_ends_at: null,
  window_state: null,
  health: { status: 'healthy', reason: null, since: '2026-12-01T09:00:00.000Z' },
  runs_started: 1300,
  tapped_percent: 51,
  last_triggered_at: '2026-11-21T09:00:00.000Z',
  updated_at: '2026-11-21T08:30:00.000Z',
  created_at: '2026-11-21T08:00:00.000Z',
};

/** `meta.totals` of route 27 — the account's live count and all-time runs (AU10). */
export const automationTotalsMetaProperty = {
  totals: {
    type: 'object',
    properties: {
      live_count: { type: 'integer', minimum: 0 },
      runs_started: { type: 'integer', minimum: 0 },
    },
  },
};

/** `meta.warnings` of routes 30, 32 and the restore — never a refusal (AU13, AL3). */
export const automationWarningsMetaProperty = {
  warnings: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        reason: { type: 'string', enum: ['keyword_shared', 'account_private', 'ref_code_changed'] },
        field: { type: 'string' },
        detail: { type: 'string' },
      },
    },
  },
};

export const automationKeywordTestSchema = {
  type: 'object',
  properties: {
    is_match: { type: 'boolean' },
    matched_keyword: { type: 'string', nullable: true },
    match_kind: { type: 'string', enum: ['exact', 'close'], nullable: true },
    first_answering_automation: {
      type: 'object',
      nullable: true,
      properties: { id: { type: 'string' }, name: { type: 'string' } },
    },
    reason: {
      type: 'string',
      enum: ['no_keyword', 'not_live', 'outside_window', 'other_answers_first'],
      nullable: true,
    },
    // feat-never-silent AT1 (N-D19): the steps a run would pass.
    would_start: { type: 'boolean' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          step: { type: 'string', enum: ['live', 'matched', 'allowed', 'started'] },
          state: { type: 'string', enum: ['passed', 'stopped', 'not_checked'] },
          reason: { type: 'string', nullable: true },
        },
      },
    },
    checked_with: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        instagram_comment_id: { type: 'string', nullable: true },
        instagram_media_id: { type: 'string', nullable: true },
        contact_id: { type: 'string', nullable: true },
      },
    },
  },
};

export const automationKeywordTestExample = {
  is_match: true,
  matched_keyword: 'guide',
  match_kind: 'close',
  first_answering_automation: {
    id: 'aut_m4q8x2k7p9r3t1v5a1b2c',
    name: 'Comment GUIDE for the free guide',
  },
  reason: null,
  would_start: false,
  steps: [
    { step: 'live', state: 'passed', reason: null },
    { step: 'matched', state: 'passed', reason: null },
    { step: 'allowed', state: 'stopped', reason: 'contact_excluded' },
    { step: 'started', state: 'passed', reason: null },
  ],
  checked_with: {
    text: 'guida please',
    instagram_comment_id: 'igco_a1b2c3d4e5f6g7h8i9j0k',
    instagram_media_id: '17900000000000001',
    contact_id: 'con_a1b2c3d4e5f6g7h8i9j0k',
  },
};

// ── Instagram sending (feat-instagram-dm-sending § 6.A — routes 63–64) ──

const nullableDateTime = { type: 'string', format: 'date-time', nullable: true } as const;

export const instagramSendingStatusSchema = {
  type: 'object',
  properties: {
    channel_account_id: { type: 'string', example: 'cha_k7x9m2pqr4w8n1v3a1b2c' },
    is_paused: { type: 'boolean' },
    is_suspended: { type: 'boolean' },
    new_account_limit_until: nullableDateTime,
    lanes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          lane: { type: 'string', enum: ['slow', 'reply', 'fast', 'broadcast'] },
          state: { type: 'string', enum: ['ready', 'working', 'sleeping', 'stopped'] },
          waiting_count: { type: 'integer', minimum: 0 },
          wait_reason: {
            type: 'string',
            nullable: true,
            enum: ['box', 'gap', 'hour_limit', 'day_limit', 'not_before', 'stop', 'test'],
          },
          next_send_at: nullableDateTime,
          stop: {
            type: 'object',
            nullable: true,
            properties: {
              reason: { type: 'string' },
              until: nullableDateTime,
              started_at: nullableDateTime,
            },
          },
          plan_stop: {
            type: 'object',
            nullable: true,
            properties: {
              reason: { type: 'string', enum: ['plan_limit', 'plan_ended', 'plan_downgrade'] },
              since: nullableDateTime,
            },
          },
        },
      },
    },
    all_accounts_stop: {
      type: 'object',
      nullable: true,
      properties: { reason: { type: 'string' }, until: nullableDateTime },
    },
    estimate: {
      type: 'object',
      nullable: true,
      properties: {
        waiting: { type: 'integer' },
        will_go: { type: 'integer' },
        may_expire: { type: 'integer' },
        done_at: nullableDateTime,
      },
    },
    today: {
      type: 'object',
      properties: {
        sent: { type: 'integer' },
        unknown: { type: 'integer' },
        skipped: { type: 'integer' },
        skipped_window_closed: { type: 'integer' },
        expired: { type: 'integer' },
      },
    },
    window_closed_by_automation: {
      type: 'array',
      items: {
        type: 'object',
        properties: { automation_id: { type: 'string' }, count: { type: 'integer' } },
      },
    },
    last_broadcast: { type: 'object', nullable: true },
    last_backfill: { type: 'object', nullable: true },
    last_retry: { type: 'object', nullable: true },
    as_of: { type: 'string', format: 'date-time' },
  },
};

export const instagramSendingStatusExample = {
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  is_paused: false,
  is_suspended: false,
  new_account_limit_until: '2026-12-01T10:00:00.000Z',
  lanes: [
    {
      lane: 'slow',
      state: 'sleeping',
      waiting_count: 0,
      wait_reason: 'box',
      next_send_at: '2026-11-24T10:00:24.000Z',
      stop: null,
      plan_stop: null,
    },
    {
      lane: 'reply',
      state: 'ready',
      waiting_count: 0,
      wait_reason: null,
      next_send_at: null,
      stop: null,
      plan_stop: null,
    },
    {
      lane: 'fast',
      state: 'stopped',
      waiting_count: 0,
      wait_reason: 'stop',
      next_send_at: null,
      stop: {
        reason: 'too_fast',
        until: '2026-11-24T10:15:00.000Z',
        started_at: '2026-11-24T10:00:00.000Z',
      },
      plan_stop: null,
    },
    {
      lane: 'broadcast',
      state: 'ready',
      waiting_count: 0,
      wait_reason: null,
      next_send_at: null,
      stop: null,
      plan_stop: null,
    },
  ],
  all_accounts_stop: null,
  estimate: null,
  today: { sent: 42, unknown: 0, skipped: 3, skipped_window_closed: 1, expired: 0 },
  window_closed_by_automation: [],
  last_broadcast: null,
  last_backfill: null,
  last_retry: null,
  as_of: '2026-11-24T10:00:00.000Z',
};

export const appUsageSchema = {
  type: 'object',
  properties: {
    direct_messages: {
      type: 'object',
      properties: {
        used: { type: 'integer', minimum: 0 },
        resets_on: { type: 'string', format: 'date' },
      },
    },
    channel_accounts: {
      type: 'object',
      description:
        'The active channel accounts — `used` only: no plan caps them (change-flowdm-no-limits IS5).',
      properties: { used: { type: 'integer' } },
    },
    notices: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['payment_failed', 'plan_ended', 'trial_ending', 'being_set_up', 'paused'],
          },
          ends_on: { type: 'string', format: 'date', nullable: true },
        },
      },
    },
  },
};

export const appUsageExample = {
  direct_messages: { used: 820, resets_on: '2026-12-01' },
  channel_accounts: { used: 1 },
  notices: [],
};

// ── Segment (feat-instagram-dm-sending routes-final § 7.B.6) ──
// Mirrors serializeSegment key for key. `conditions` is the BC12 tree, documented on the request.
export const segmentSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    channel_account_id: { type: 'string' },
    name: { type: 'string' },
    conditions: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['and', 'or'] },
        items: { type: 'array', items: { type: 'object' } },
      },
    },
    condition_count: { type: 'integer', minimum: 1 },
    created_by_user_id: { type: 'string', nullable: true },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

export const segmentExample = {
  id: 'seg_p3k8x2m7q9r4t1v5a1b2c',
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  name: 'VIPs who commented this week',
  conditions: {
    op: 'and',
    items: [
      { field: 'tags', match: 'any', values: ['vip'] },
      { field: 'commented', post: 'any', days: 7 },
    ],
  },
  condition_count: 2,
  created_by_user_id: 'usr_a1b2c3d4e5f6g7h8i9j0k',
  created_at: '2026-11-24T10:00:00.000Z',
  updated_at: '2026-11-24T10:00:00.000Z',
};

// ── Saved reply (feat-instagram-inbox routes-final § 3.6) ──
// Mirrors serializeSavedReply key for key.
export const savedReplySchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    text: { type: 'string' },
    use_count: { type: 'integer', minimum: 0 },
    last_used_at: { type: 'string', format: 'date-time', nullable: true },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

export const savedReplyExample = {
  id: 'svr_q4w8e2r6t1y5u9i3o7p0a',
  title: 'Shipping times',
  text: 'Hi {first_name}! Orders ship within 2 working days.',
  use_count: 12,
  last_used_at: '2026-11-27T09:15:00.000Z',
  created_at: '2026-11-20T10:00:00.000Z',
  updated_at: '2026-11-24T10:00:00.000Z',
};

// ── Contact property (feat-audience routes-final § 1.B.6) ──
// Mirrors serializeContactProperty key for key.
export const contactPropertySchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    channel_account_id: { type: 'string' },
    key: { type: 'string' },
    label: { type: 'string' },
    type: { type: 'string', enum: ['text', 'number', 'yes_no', 'date', 'one_of'] },
    options: {
      type: 'array',
      nullable: true,
      items: {
        type: 'object',
        properties: { value: { type: 'string' }, label: { type: 'string' } },
      },
    },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

export const contactPropertyExample = {
  id: 'cprop_t3m8q1x6k2r9w4n7v5a1b',
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  key: 'plan',
  label: 'Plan',
  type: 'one_of',
  options: [
    { value: 'gold', label: 'Gold' },
    { value: 'silver', label: 'Silver' },
  ],
  created_at: '2026-12-09T10:00:00.000Z',
  updated_at: '2026-12-09T10:00:00.000Z',
};

// ── Contact export (feat-audience routes-final § 1.D.6) ──
// Mirrors serializeContactExport key for key.
export const contactExportSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    channel_account_id: { type: 'string' },
    status: { type: 'string', enum: ['pending', 'processing', 'completed', 'failed'] },
    row_count: { type: 'integer', minimum: 0, nullable: true },
    is_truncated: { type: 'boolean' },
    file_name: { type: 'string', nullable: true },
    byte_size: { type: 'integer', minimum: 0, nullable: true },
    download_url: { type: 'string', format: 'uri', nullable: true },
    download_url_expires_at: { type: 'string', format: 'date-time', nullable: true },
    expires_at: { type: 'string', format: 'date-time' },
    error_code: {
      type: 'string',
      enum: ['export_stuck', 'selection_invalid', 'storage_failed', 'build_failed'],
      nullable: true,
    },
    created_at: { type: 'string', format: 'date-time' },
    completed_at: { type: 'string', format: 'date-time', nullable: true },
    failed_at: { type: 'string', format: 'date-time', nullable: true },
  },
};

export const contactExportPendingExample = {
  id: 'cexp_m4q8t2w6y1r5u9i3o7p0a',
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  status: 'pending',
  row_count: null,
  is_truncated: false,
  file_name: null,
  byte_size: null,
  download_url: null,
  download_url_expires_at: null,
  expires_at: '2026-12-10T10:00:00.000Z',
  error_code: null,
  created_at: '2026-12-09T10:00:00.000Z',
  completed_at: null,
  failed_at: null,
};

export const contactExportCompletedExample = {
  ...contactExportPendingExample,
  status: 'completed',
  row_count: 1240,
  file_name: 'contacts-studio.lumen-2026-12-09.csv',
  byte_size: 186_512,
  download_url:
    'https://storage.example.com/contact-export/org_example/cexp_example.csv?X-Amz-Signature=…',
  download_url_expires_at: '2026-12-09T10:16:30.000Z',
  expires_at: '2026-12-10T10:01:30.000Z',
  completed_at: '2026-12-09T10:01:30.000Z',
};

// Mirrors serializeSegmentAudienceCount (route 82, BC14; feat-audience BS5 — skipped_in_automation,
// the part of can_receive_now holding an open automation run): null numbers while counting.
export const segmentAudienceCountSchema = {
  type: 'object',
  properties: {
    matched: { type: 'integer', minimum: 0, nullable: true },
    can_receive_now: { type: 'integer', minimum: 0, nullable: true },
    skipped_in_automation: { type: 'integer', minimum: 0, nullable: true },
    is_counting: { type: 'boolean' },
    counted_at: { type: 'string', format: 'date-time', nullable: true },
  },
};

export const segmentAudienceCountExample = {
  matched: 1240,
  can_receive_now: 312,
  skipped_in_automation: 27,
  is_counting: false,
  counted_at: '2026-11-24T10:00:00.000Z',
};

// ── Broadcast (feat-instagram-dm-sending routes-final § 7.A.6; feat-audience § 2.A.6) ──
// Mirrors serializeBroadcast key for key. `conditions` is the BC12 tree and `messages` the automation
// message list, both documented on the request; `skip_in_automation` is feat-audience BC1.
export const broadcastSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    channel_account_id: { type: 'string' },
    name: { type: 'string' },
    status: {
      type: 'string',
      enum: ['draft', 'scheduled', 'sending', 'waiting_for_chats', 'done', 'cancelled'],
    },
    mode: { type: 'string', enum: ['now', 'scheduled', 'when_chat_opens'] },
    segment_id: { type: 'string', nullable: true },
    conditions: {
      type: 'object',
      nullable: true,
      properties: {
        op: { type: 'string', enum: ['and', 'or'] },
        items: { type: 'array', items: { type: 'object' } },
      },
    },
    messages: { type: 'array', maxItems: 3, items: { type: 'object' } },
    start_automation_id: { type: 'string', nullable: true },
    skip_in_automation: { type: 'boolean' },
    scheduled_at: { type: 'string', format: 'date-time', nullable: true },
    ends_at: { type: 'string', format: 'date-time', nullable: true },
    started_at: { type: 'string', format: 'date-time', nullable: true },
    finished_at: { type: 'string', format: 'date-time', nullable: true },
    cancelled_at: { type: 'string', format: 'date-time', nullable: true },
    cancel_reason: {
      type: 'string',
      enum: [
        'owner',
        'plan_feature_off',
        'organization_off',
        'automation_gone',
        'audience_invalid',
      ],
      nullable: true,
    },
    numbers: {
      type: 'object',
      properties: {
        matched: { type: 'integer', minimum: 0 },
        sent: { type: 'integer', minimum: 0 },
        skipped: { type: 'integer', minimum: 0 },
        failed: { type: 'integer', minimum: 0 },
        replies: { type: 'integer', minimum: 0 },
        taps: { type: 'integer', minimum: 0 },
      },
    },
    created_by_user_id: { type: 'string', nullable: true },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

export const broadcastExample = {
  id: 'brc_q8w2e4r6t1y3u5i7o9p0a',
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  name: 'Black Friday drop',
  status: 'sending',
  mode: 'now',
  segment_id: 'seg_p3k8x2m7q9r4t1v5a1b2c',
  conditions: { op: 'and', items: [{ field: 'tags', match: 'any', values: ['vip'] }] },
  messages: [{ kind: 'text', wait_minutes: 0, text: 'The drop is live — 30% off today only.' }],
  start_automation_id: null,
  skip_in_automation: true,
  scheduled_at: null,
  ends_at: null,
  started_at: '2026-11-25T10:00:00.000Z',
  finished_at: null,
  cancelled_at: null,
  cancel_reason: null,
  numbers: { matched: 312, sent: 120, skipped: 4, failed: 1, replies: 18, taps: 7 },
  created_by_user_id: 'usr_a1b2c3d4e5f6g7h8i9j0k',
  created_at: '2026-11-25T09:30:00.000Z',
  updated_at: '2026-11-25T10:00:00.000Z',
};

// ── Instagram conversation (feat-instagram-inbox routes-final § 2.A.6, routes 155–162) ──
// Mirrors serializeInstagramConversation key for key.
export const instagramConversationSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    contact: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        username: { type: 'string', nullable: true },
        full_name: { type: 'string', nullable: true },
        profile_picture_url: { type: 'string', nullable: true },
      },
    },
    channel_account_id: { type: 'string' },
    state: { type: 'string', enum: ['open', 'waiting_on_us', 'waiting_on_contact', 'closed'] },
    taken_by: { type: 'string', enum: ['team_member', 'instagram_app'], nullable: true },
    taken_by_member_id: { type: 'string', nullable: true },
    taken_at: { type: 'string', format: 'date-time', nullable: true },
    snoozed_until: { type: 'string', format: 'date-time', nullable: true },
    unread_count: { type: 'integer', minimum: 0 },
    last_message: {
      type: 'object',
      properties: {
        sender_type: {
          type: 'string',
          enum: ['contact', 'automation', 'broadcast', 'team_member', 'instagram_app'],
        },
        kind: { type: 'string', nullable: true },
        preview: { type: 'string', nullable: true, maxLength: 200 },
        at: { type: 'string', format: 'date-time' },
      },
    },
    window: {
      type: 'object',
      properties: {
        is_open: { type: 'boolean' },
        ends_at: { type: 'string', format: 'date-time', nullable: true },
        kind: { type: 'string', enum: ['standard'] },
      },
    },
    first_response_at: { type: 'string', format: 'date-time', nullable: true },
    last_response_at: { type: 'string', format: 'date-time', nullable: true },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

export const instagramConversationExample = {
  id: 'igcv_q2w8e4r6t1y3u5i7o9p0a',
  contact: {
    id: 'con_k7x9m2pqr4w8n1v3a1b2c',
    username: 'jane.doe',
    full_name: 'Jane Doe',
    profile_picture_url: null,
  },
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  state: 'waiting_on_us',
  taken_by: 'team_member',
  taken_by_member_id: 'mem_p3q8r2s7t1u6v4w9x5y0z',
  taken_at: '2026-11-21T09:05:00.000Z',
  snoozed_until: null,
  unread_count: 2,
  last_message: {
    sender_type: 'contact',
    kind: 'text',
    preview: 'Do you ship to Pune?',
    at: '2026-11-21T09:06:00.000Z',
  },
  window: { is_open: true, ends_at: '2026-11-22T08:51:00.000Z', kind: 'standard' },
  first_response_at: '2026-11-21T09:02:00.000Z',
  last_response_at: '2026-11-21T09:02:00.000Z',
  updated_at: '2026-11-21T09:06:00.000Z',
};

// Mirrors serializeInstagramConversationMessage (routes 164–166, feat-instagram-inbox § 2.B.6).
export const instagramConversationMessageSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    sender_type: {
      type: 'string',
      enum: ['contact', 'automation', 'broadcast', 'team_member', 'instagram_app'],
    },
    kind: {
      type: 'string',
      enum: [
        'text',
        'image',
        'video',
        'audio',
        'file',
        'story_reply',
        'story_mention',
        'shared_post',
        'button_tap',
        'reaction',
        'referral',
      ],
    },
    text: { type: 'string', nullable: true },
    attachments: {
      type: 'array',
      items: {
        type: 'object',
        properties: { type: { type: 'string' }, url: { type: 'string', nullable: true } },
      },
    },
    reply_to_message_id: { type: 'string', nullable: true },
    reaction: {
      type: 'object',
      nullable: true,
      properties: { emoji: { type: 'string' } },
    },
    automation: {
      type: 'object',
      nullable: true,
      properties: { id: { type: 'string' }, name: { type: 'string' } },
    },
    broadcast: {
      type: 'object',
      nullable: true,
      properties: { id: { type: 'string' }, name: { type: 'string' } },
    },
    sent_by: {
      type: 'object',
      nullable: true,
      properties: { member_id: { type: 'string' }, name: { type: 'string', nullable: true } },
    },
    send_status: { type: 'string', enum: ['sending', 'sent', 'failed'], nullable: true },
    failure_reason: { type: 'string', nullable: true },
    is_edited: { type: 'boolean' },
    is_unsent: { type: 'boolean' },
    seen_at: { type: 'string', format: 'date-time', nullable: true },
    sent_at: { type: 'string', format: 'date-time' },
  },
};

export const instagramConversationMessageExample = {
  id: 'igcm_h4j6k8l2m5n7p9q1r3s5t',
  sender_type: 'team_member',
  kind: 'text',
  text: 'Yes, we ship to Pune in 3 days.',
  attachments: [],
  reply_to_message_id: null,
  reaction: null,
  automation: null,
  broadcast: null,
  sent_by: { member_id: 'mem_p3q8r2s7t1u6v4w9x5y0z', name: 'Asha Rao' },
  send_status: 'sent',
  failure_reason: null,
  is_edited: false,
  is_unsent: false,
  seen_at: null,
  sent_at: '2026-11-21T09:07:00.000Z',
};

// Route 163's answer.
export const instagramTypingSentSchema = {
  type: 'object',
  properties: { is_sent: { type: 'boolean' } },
};

export const instagramTypingSentExample = { is_sent: true };

// Mirrors serializeInstagramConversationNote (routes 167–168, feat-instagram-inbox § 2.C.6).
export const instagramConversationNoteSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    text: { type: 'string' },
    author: {
      type: 'object',
      nullable: true,
      properties: { member_id: { type: 'string' }, name: { type: 'string', nullable: true } },
    },
    created_at: { type: 'string', format: 'date-time' },
  },
};

export const instagramConversationNoteExample = {
  id: 'igcn_k2m4n6p8q1r3s5t7v9w2x',
  text: 'Asked for the Pune price list — send it Monday.',
  author: { member_id: 'mem_p3q8r2s7t1u6v4w9x5y0z', name: 'Asha Rao' },
  created_at: '2026-11-21T09:08:00.000Z',
};

// Mirrors serializeInstagramComment (routes 175–178, feat-instagram-engage § 1.6; change-instagram-ux-polish § 4.6).
export const instagramCommentSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    channel_account_id: { type: 'string' },
    media: {
      type: 'object',
      nullable: true,
      properties: {
        id: { type: 'string' },
        permalink: { type: 'string', nullable: true },
        thumbnail_url: { type: 'string', nullable: true },
      },
    },
    parent_id: { type: 'string', nullable: true },
    commenter: {
      type: 'object',
      properties: {
        username: { type: 'string', nullable: true },
        contact_id: { type: 'string', nullable: true },
      },
    },
    text: { type: 'string', nullable: true },
    commented_at: { type: 'string', format: 'date-time' },
    is_hidden: { type: 'boolean' },
    reply_state: { type: 'string', enum: ['none', 'automation', 'team', 'unconfirmed'] },
    replied_at: { type: 'string', format: 'date-time', nullable: true },
    replied_by_user_id: { type: 'string', nullable: true },
    automation_reply: {
      type: 'object',
      nullable: true,
      properties: {
        status: { type: 'string', enum: ['sent'] },
        text: { type: 'string', nullable: true },
        at: { type: 'string', format: 'date-time', nullable: true },
      },
    },
    // change-instagram-ux-polish CM5: the team reply Instagram did not answer, while it settles.
    unconfirmed_reply: {
      type: 'object',
      nullable: true,
      properties: {
        text: { type: 'string', nullable: true },
        at: { type: 'string', format: 'date-time' },
      },
    },
  },
};

export const instagramCommentExample = {
  id: 'igco_m3n5p7q9r2s4t6v8w1x3y',
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  media: {
    id: '17900000000000001',
    permalink: 'https://www.instagram.com/p/C1a2B3c4D5e/',
    thumbnail_url: null,
  },
  parent_id: null,
  commenter: { username: 'pune.bakes', contact_id: 'con_q2w4e6r8t1y3u5i7o9p2a' },
  text: 'Price for the large box?',
  commented_at: '2026-11-21T09:08:00.000Z',
  is_hidden: false,
  reply_state: 'team',
  replied_at: '2026-11-21T09:15:00.000Z',
  replied_by_user_id: 'usr_p3q8r2s7t1u6v4w9x5y0z',
  automation_reply: null,
  unconfirmed_reply: null,
};

// Mirrors serializeInstagramConversationCounts (route 156).
export const instagramConversationCountsSchema = {
  type: 'object',
  properties: {
    unread: { type: 'integer', minimum: 0 },
    mine: { type: 'integer', minimum: 0 },
    unassigned: { type: 'integer', minimum: 0 },
    waiting_on_us: { type: 'integer', minimum: 0 },
  },
};

export const instagramConversationCountsExample = {
  unread: 4,
  mine: 2,
  unassigned: 3,
  waiting_on_us: 5,
};

// Route 157's extra meta (CV7): the next cursor and the full-reload signal.
export const instagramConversationChangesMetaProperties = {
  next_since: { type: 'string' },
  is_full_reload_needed: { type: 'boolean' },
};

// ── Instagram mention (feat-instagram-engage route 180) ──
// Mirrors serializeInstagramMention key for key.
export const instagramMentionSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', example: 'igmn_k3m9x2p7q4r8s1t5v6w0y' },
    channel_account_id: { type: 'string' },
    source: { type: 'string', enum: ['caption', 'comment'] },
    media: {
      type: 'object',
      properties: {
        instagram_media_id: { type: 'string' },
        permalink: { type: 'string', nullable: true },
        media_type: { type: 'string', nullable: true },
      },
    },
    comment_id: { type: 'string', nullable: true },
    mentioned_by: {
      type: 'object',
      properties: {
        username: { type: 'string', nullable: true },
        contact_id: { type: 'string', nullable: true },
      },
    },
    text: { type: 'string', nullable: true },
    is_text_read: { type: 'boolean' },
    mentioned_at: { type: 'string', format: 'date-time' },
    automation_run: {
      type: 'object',
      nullable: true,
      properties: { id: { type: 'string' }, status: { type: 'string' } },
    },
  },
};

export const instagramMentionExample = {
  id: 'igmn_k3m9x2p7q4r8s1t5v6w0y',
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  source: 'comment',
  media: {
    instagram_media_id: '17900000000000003',
    permalink: 'https://www.instagram.com/p/Cxyz123/',
    media_type: 'image',
  },
  comment_id: '17800000000000003',
  mentioned_by: { username: 'maria.makes', contact_id: 'con_m1n2o3p4q5r6s7t8u9v0w' },
  text: 'Look at this @handmade.shop',
  is_text_read: true,
  mentioned_at: '2026-11-28T09:00:00.000Z',
  automation_run: { id: 'run_z9y8x7w6v5u4t3s2r1q0p', status: 'completed' },
};

// ── Instagram tagged media (feat-instagram-engage route 181) ──
// Mirrors serializeInstagramTaggedMedia key for key.
export const instagramTaggedMediaSchema = {
  type: 'object',
  properties: {
    instagram_media_id: { type: 'string' },
    owner_username: { type: 'string', nullable: true },
    caption: { type: 'string', nullable: true },
    media_type: { type: 'string', nullable: true },
    media_url: { type: 'string', nullable: true },
    thumbnail_url: { type: 'string', nullable: true },
    permalink: { type: 'string', nullable: true },
    timestamp: { type: 'string', format: 'date-time', nullable: true },
  },
};

export const instagramTaggedMediaExample = {
  instagram_media_id: '17900000000000004',
  owner_username: 'maria.makes',
  caption: 'My new mug from @handmade.shop',
  media_type: 'image',
  media_url: 'https://scontent.cdninstagram.com/v/maria-makes-mug.jpg',
  thumbnail_url: null,
  permalink: 'https://www.instagram.com/p/Cabc456/',
  timestamp: '2026-11-27T18:20:00.000Z',
};

/** Our numbers of one period or the whole range (feat-instagram-insights routes-final § 1.6). */
const instagramAnalyticsNumbersProperties = {
  dms_sent: { type: 'integer', example: 42 },
  replies_received: { type: 'integer', example: 17 },
  links_tapped: { type: 'integer', example: 9 },
  emails_collected: { type: 'integer', example: 3 },
  phones_collected: { type: 'integer', example: 1 },
  new_contacts: { type: 'integer', example: 12 },
  responses: { type: 'integer', example: 6 },
  average_response_seconds: { type: 'integer', nullable: true, example: 540 },
};

/** The analytics object of routes 182–184 (feat-instagram-insights routes-final § 1.6). */
export const instagramAnalyticsSchema = {
  type: 'object',
  properties: {
    range: {
      type: 'object',
      properties: {
        from: { type: 'string', format: 'date', example: '2026-11-23' },
        to: { type: 'string', format: 'date', example: '2026-11-29' },
        time_zone: { type: 'string', example: 'Asia/Kolkata' },
        group_by: { type: 'string', enum: ['day', 'week', 'month'], example: 'week' },
      },
      required: ['from', 'to', 'time_zone', 'group_by'],
    },
    totals: {
      type: 'object',
      properties: instagramAnalyticsNumbersProperties,
      required: Object.keys(instagramAnalyticsNumbersProperties),
    },
    series: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          period_start: { type: 'string', format: 'date', example: '2026-11-23' },
          ...instagramAnalyticsNumbersProperties,
        },
        required: ['period_start', ...Object.keys(instagramAnalyticsNumbersProperties)],
      },
    },
  },
  required: ['range', 'totals', 'series'],
};

/** The numbers of {@link instagramAnalyticsExample}'s one week. */
const instagramAnalyticsExampleNumbers = {
  dms_sent: 42,
  replies_received: 17,
  links_tapped: 9,
  emails_collected: 3,
  phones_collected: 1,
  new_contacts: 12,
  responses: 6,
  average_response_seconds: 540,
};

/** An example analytics object (routes 182–184): one week. */
export const instagramAnalyticsExample = {
  range: { from: '2026-11-23', to: '2026-11-29', time_zone: 'Asia/Kolkata', group_by: 'week' },
  totals: instagramAnalyticsExampleNumbers,
  series: [{ period_start: '2026-11-23', ...instagramAnalyticsExampleNumbers }],
};

// ── Instagram insights (feat-instagram-insights routes 185–188) ──
// The insight routes' extra meta (§ 2.5): the account's insights status and its fix.
export const instagramInsightsMetaProperties = {
  insights_status: { type: 'string', enum: ['available', 'permission_not_granted'] },
  fix: { type: 'string', nullable: true, enum: ['reconnect', null] },
};

/** Meta's metrics as answered: name → number (⚠️ names unverified — owner test NO1). */
const instagramInsightMetricsSchema = {
  type: 'object',
  additionalProperties: { type: 'number' },
};

const instagramInsightSeriesPointSchema = {
  type: 'object',
  properties: {
    snapshot_date: { type: 'string', format: 'date' },
    metrics: instagramInsightMetricsSchema,
  },
};

// Mirrors serializeInstagramAccountInsights key for key.
export const instagramAccountInsightsSchema = {
  type: 'object',
  properties: {
    insights_status: { type: 'string', enum: ['available', 'permission_not_granted'] },
    latest: {
      type: 'object',
      nullable: true,
      properties: {
        snapshot_date: { type: 'string', format: 'date' },
        metrics: instagramInsightMetricsSchema,
        demographics: { type: 'object', nullable: true, additionalProperties: true },
      },
    },
    series: { type: 'array', items: instagramInsightSeriesPointSchema },
  },
};

export const instagramAccountInsightsExample = {
  insights_status: 'available',
  latest: {
    snapshot_date: '2026-11-28',
    metrics: { reach: 1240, views: 3100, accounts_engaged: 140, total_interactions: 212 },
    demographics: null,
  },
  series: [
    { snapshot_date: '2026-11-27', metrics: { reach: 1180, views: 2950 } },
    { snapshot_date: '2026-11-28', metrics: { reach: 1240, views: 3100 } },
  ],
};

// Mirrors serializeInstagramInsightMedia key for key.
const instagramInsightMediaSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', description: "Meta's media id (digits)." },
    permalink: { type: 'string', nullable: true },
    thumbnail_url: { type: 'string', nullable: true },
    media_type: { type: 'string', nullable: true },
    posted_at: { type: 'string', format: 'date-time', nullable: true },
  },
};

const instagramInsightMediaExample = {
  id: '17900000000000003',
  permalink: 'https://www.instagram.com/p/Cxyz123/',
  thumbnail_url: null,
  media_type: 'image',
  posted_at: '2026-11-20T10:00:00.000Z',
};

export const instagramMediaInsightSchema = {
  type: 'object',
  properties: {
    media: instagramInsightMediaSchema,
    latest_metrics: { ...instagramInsightMetricsSchema, nullable: true },
    dms_started: { type: 'integer' },
    rank_value: { type: 'number', nullable: true },
  },
};

export const instagramMediaInsightExample = {
  media: instagramInsightMediaExample,
  latest_metrics: { reach: 820, views: 1400, likes: 64 },
  dms_started: 37,
  rank_value: 37,
};

export const instagramMediaInsightDetailSchema = {
  type: 'object',
  properties: {
    media: instagramInsightMediaSchema,
    series: { type: 'array', items: instagramInsightSeriesPointSchema },
    dms_started_series: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          day_date: { type: 'string', format: 'date' },
          dms_started: { type: 'integer' },
        },
      },
    },
  },
};

export const instagramMediaInsightDetailExample = {
  media: instagramInsightMediaExample,
  series: [{ snapshot_date: '2026-11-28', metrics: { reach: 820, views: 1400 } }],
  dms_started_series: [{ day_date: '2026-11-28', dms_started: 5 }],
};

// Mirrors serializeInstagramStoryInsight key for key.
export const instagramStoryInsightSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', example: 'igsi_k3m9x2p7q4r8s1t5v6w0y' },
    instagram_story_id: { type: 'string' },
    permalink: { type: 'string', nullable: true },
    media_type: { type: 'string', nullable: true },
    metrics: instagramInsightMetricsSchema,
    story_posted_at: { type: 'string', format: 'date-time', nullable: true },
    received_at: { type: 'string', format: 'date-time' },
  },
};

export const instagramStoryInsightExample = {
  id: 'igsi_k3m9x2p7q4r8s1t5v6w0y',
  instagram_story_id: '17900000000000006',
  permalink: null,
  media_type: null,
  metrics: { reach: 40, replies: 1 },
  story_posted_at: null,
  received_at: '2026-11-28T09:00:00.000Z',
};

// feat-never-silent routes 1–2 (routes-final § 1.6 Trace) — mirrors AutomationTraceService.
const automationTraceStepsSchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      step: {
        type: 'string',
        enum: [
          'received',
          'matched',
          'allowed',
          'started',
          'public_reply',
          'opening_dm',
          'replied',
        ],
      },
      state: { type: 'string', enum: ['passed', 'stopped', 'not_reached', 'unknown'] },
      reason: { type: ['string', 'null'] },
      fix: { type: ['string', 'null'] },
      at: { type: ['string', 'null'], format: 'date-time' },
      // Meta's numeric error on a refused send (AC-1).
      meta_error: {
        type: ['object', 'null'],
        properties: {
          code: { type: ['integer', 'null'] },
          subcode: { type: ['integer', 'null'] },
        },
      },
    },
  },
};

const automationTraceAutomationSchema = {
  type: ['object', 'null'],
  properties: { id: { type: 'string' }, name: { type: 'string' } },
};

const automationTraceStateSchema = {
  type: 'string',
  enum: ['passed', 'stopped', 'not_reached', 'unknown'],
};

export const automationCommentTraceSchema = {
  type: 'object',
  properties: {
    subject: { type: 'string', enum: ['comment'] },
    comment: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        media_id: { type: 'string' },
        text: { type: ['string', 'null'] },
        commented_at: { type: 'string', format: 'date-time' },
      },
    },
    automation: automationTraceAutomationSchema,
    run_id: { type: ['string', 'null'] },
    steps: automationTraceStepsSchema,
    outcome: automationTraceStateSchema,
    window: { type: 'object', properties: { kept_from: { type: 'string', format: 'date-time' } } },
    is_older_than_kept: { type: 'boolean' },
  },
};

export const automationCommentTraceExample = {
  subject: 'comment',
  comment: {
    id: 'igco_k3j9x2m8q4w7e1r5t6y0u',
    media_id: '17895695668004550',
    text: 'price?',
    commented_at: '2026-12-01T09:14:00.000Z',
  },
  automation: { id: 'aut_k3j9x2m8q4w7e1r5t6y0u', name: 'Price list' },
  run_id: 'run_p0o9i8u7y6t5r4e3w2q1a',
  steps: [
    {
      step: 'received',
      state: 'passed',
      reason: null,
      fix: null,
      at: '2026-12-01T09:14:00.000Z',
      meta_error: null,
    },
    {
      step: 'matched',
      state: 'passed',
      reason: null,
      fix: null,
      at: '2026-12-01T09:14:02.000Z',
      meta_error: null,
    },
    { step: 'allowed', state: 'passed', reason: null, fix: null, at: null, meta_error: null },
    {
      step: 'started',
      state: 'passed',
      reason: null,
      fix: null,
      at: '2026-12-01T09:14:02.000Z',
      meta_error: null,
    },
    {
      step: 'public_reply',
      state: 'not_reached',
      reason: 'not_used',
      fix: null,
      at: null,
      meta_error: null,
    },
    {
      step: 'opening_dm',
      state: 'stopped',
      reason: 'window_closed',
      fix: 'reply_within_window',
      at: null,
      meta_error: { code: 10, subcode: 2534022 },
    },
    { step: 'replied', state: 'not_reached', reason: null, fix: null, at: null, meta_error: null },
  ],
  outcome: 'stopped',
  window: { kept_from: '2026-09-02T09:20:00.000Z' },
  is_older_than_kept: false,
};

export const automationContactTraceSchema = {
  type: 'object',
  properties: {
    subject: { type: 'string', enum: ['contact'] },
    contact_id: { type: 'string' },
    entries: {
      type: 'array',
      maxItems: 20,
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['comment', 'message'] },
          at: { type: 'string', format: 'date-time' },
          instagram_comment_id: { type: 'string' },
          media_id: { type: 'string' },
          automation: automationTraceAutomationSchema,
          run_id: { type: ['string', 'null'] },
          steps: automationTraceStepsSchema,
          outcome: automationTraceStateSchema,
          message_type: { type: 'string' },
          state: automationTraceStateSchema,
          reason: { type: ['string', 'null'] },
          fix: { type: ['string', 'null'] },
          meta_error: {
            type: ['object', 'null'],
            properties: {
              code: { type: ['integer', 'null'] },
              subcode: { type: ['integer', 'null'] },
            },
          },
        },
      },
    },
    is_truncated: { type: 'boolean' },
    window: { type: 'object', properties: { kept_from: { type: 'string', format: 'date-time' } } },
  },
};

export const automationContactTraceExample = {
  subject: 'contact',
  contact_id: 'con_a1s2d3f4g5h6j7k8l9z0x',
  entries: [
    {
      kind: 'message',
      at: '2026-12-01T10:02:00.000Z',
      automation: { id: 'aut_q1w2e3r4t5y6u7i8o9p0a', name: 'Welcome' },
      run_id: 'run_z9x8c7v6b5n4m3l2k1j0h',
      message_type: 'opening_message',
      state: 'passed',
      reason: null,
      fix: null,
      meta_error: null,
    },
  ],
  is_truncated: false,
  window: { kept_from: '2026-09-02T09:20:00.000Z' },
};

// ── Account diagnostics (feat-never-silent § 4 — route 4) ──

/** Route 1's comment trace without the comment's text (SD2). */
const diagnosticsCommentTraceSchema = {
  ...automationCommentTraceSchema,
  properties: {
    ...automationCommentTraceSchema.properties,
    comment: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        media_id: { type: 'string' },
        commented_at: { type: 'string', format: 'date-time' },
      },
    },
  },
};

export const instagramAccountDiagnosticsSchema = {
  type: 'object',
  properties: {
    generated_at: { type: 'string', format: 'date-time' },
    channel_account_id: { type: 'string', example: 'cha_k7x9m2pqr4w8n1v3a1b2c' },
    account_health: instagramAccountHealthSchema,
    open_problems: { type: 'array', items: healthProblemSchema },
    funnel: {
      type: 'object',
      properties: { today: funnelSchema, last_7_days: funnelSchema },
    },
    comment_trace: { ...diagnosticsCommentTraceSchema, type: ['object', 'null'] },
  },
};

export const instagramAccountDiagnosticsExample = {
  generated_at: '2026-12-02T10:30:00.000Z',
  channel_account_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
  account_health: instagramAccountHealthExample,
  open_problems: [],
  funnel: { today: funnelExample, last_7_days: funnelExample },
  comment_trace: (({ text: _text, ...comment }) => ({
    ...automationCommentTraceExample,
    comment,
  }))(automationCommentTraceExample.comment),
};
