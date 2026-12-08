import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { ChannelAccountKey } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';

/** The parsed query of route 188 (§ 2.8): the keyset page, newest first. */
export interface InstagramStoryInsightListQuery {
  limit: number;
  after: string | undefined;
}

/** What route 188's service reads with. */
export interface InstagramStoryInsightListInput {
  scope: OrganizationPrincipalDatabaseScope;
  /** `cha_…` — the route's `{channel_account_id}`. */
  channelAccountPublicId: string;
  query: InstagramStoryInsightListQuery;
}

/**
 * The story insight (routes-final § 2.6) — one ended story of route 188 with its final numbers.
 *
 * @remarks
 * Snake_case wire keys; `instagram_story_id` is Meta's id; `metrics` are the webhook's names as sent
 * (⚠️ owner test NO1); `permalink`, `media_type` and `story_posted_at` come from the stored story when
 * we kept it, else `null`.
 */
export interface InstagramStoryInsightOutput {
  id: string;
  instagram_story_id: string;
  permalink: string | null;
  media_type: string | null;
  metrics: Record<string, number>;
  /** ISO 8601, or `null`. */
  story_posted_at: string | null;
  /** ISO 8601 — when the webhook brought the numbers. */
  received_at: string;
}

/** One page of route 188, with the account's insights status (§ 2.5). */
export interface InstagramStoryInsightPage {
  items: InstagramStoryInsightOutput[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
  insights_status: 'available' | 'permission_not_granted';
}

/** A story's numbers as the webhook processing stores them (WC-3, IN4). */
export interface InstagramStoryInsightIntake {
  channelAccount: ChannelAccountKey;
  instagramStoryId: string;
  metrics: Record<string, number>;
  /** The webhook event's time — the month split key. */
  receivedAt: Date;
}
