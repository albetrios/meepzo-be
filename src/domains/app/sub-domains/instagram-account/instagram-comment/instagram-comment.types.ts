import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import type {
  InstagramCommentAnsweredFilter,
  InstagramCommentReplyState,
} from './instagram-comment.constants.js';

/** Route 175's parsed query (routes-final § 1.8). */
export interface InstagramCommentListInput {
  /** Meta's id of one post or reel, or `undefined` for every post. */
  mediaId: string | undefined;
  answered: InstagramCommentAnsweredFilter;
  limit: number;
  after: string | undefined;
}

/** Route 176's parsed body (routes-final § 1.8): the reply's text, trimmed. */
export interface InstagramCommentReplyInput {
  text: string;
}

/** Who calls a comment route: the verified organization scope and the acting user (`usr_…`, `null` for an API key). */
export interface InstagramCommentCaller {
  scope: OrganizationPrincipalDatabaseScope;
  userPublicId: string | null;
  /** The HTTP request's id — every Meta call and break notice of the write carries it (tracing). */
  requestId: string;
}

/** The comment a write is on: its account (`cha_…`) and its id (`igco_…`). */
export interface InstagramCommentTarget {
  channelAccountPublicId: string;
  commentPublicId: string;
}

/** The Instagram comment object (routes-final § 1.6). */
export interface InstagramCommentOutput {
  /** `igco_…`. */
  id: string;
  /** `cha_…`. */
  channel_account_id: string;
  /** The post or reel it is on (Meta's id), with its link and picture once the post is stored. */
  /** `thumbnail_url` only on the list (route 175) — a write's answer leaves it out (the idempotency cache). */
  media: { id: string; permalink: string | null; thumbnail_url?: string | null } | null;
  /** Meta's id of the comment it answers, or `null`. */
  parent_id: string | null;
  /** `null` fields once the contact was erased. */
  commenter: { username: string | null; contact_id: string | null };
  /** `null` once the contact was erased. */
  text: string | null;
  /** ISO 8601. */
  commented_at: string;
  is_hidden: boolean;
  /** `team` once the team replied, else `automation` when an automation did, else `none`. */
  reply_state: InstagramCommentReplyState | 'automation';
  /** ISO 8601, the team's reply. */
  replied_at: string | null;
  /** `usr_…`, the member who replied; `null` for an API key or a purged user. */
  replied_by_user_id: string | null;
  /** The automation's latest public reply (the comment log's). */
  automation_reply: { status: 'sent'; text: string | null; at: string | null } | null;
}

/** One page of route 175. */
export interface InstagramCommentPageOutput {
  items: InstagramCommentOutput[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** One comment the webhook processing stores (WC-1), in the event's own transaction. */
export interface InstagramWebhookCommentInput {
  /** The event transaction's handle. */
  databaseHandle: WorkerDatabaseHandle;
  organizationId: number;
  channelAccountId: number;
  /** Her contact, recorded first in the same transaction. */
  contactId: number;
  instagramCommentId: string;
  instagramMediaId: string;
  /** Meta's `parent_id`, for a reply under a comment. */
  parentInstagramCommentId: string | null;
  username: string | null;
  commenterInstagramUserId: string;
  text: string | null;
  /** The comment's own time (the late-webhook read's, else the event's) — the month split key. */
  commentedAt: Date;
}

/**
 * The automation's hide of one comment (fix-instagram-automation-test-run IA1), in the caller's
 * unit: matched by the channel account and Meta's comment id.
 */
export interface InstagramAutomationHideInput {
  /** The caller's unit (the run engine's result commit). */
  databaseHandle: WorkerDatabaseHandle;
  organizationId: number;
  channelAccountId: number;
  /** Meta's comment id (the run's trigger comment). */
  instagramCommentId: string;
  /** When the hide went. */
  hiddenAt: Date;
}

/**
 * The comment inbox's writer the webhook intake calls (WC-1) — the narrow port, so the intake never
 * reaches the comment folder's repository.
 */
export interface InstagramCommentRecorder {
  recordWebhookComment(input: InstagramWebhookCommentInput): Promise<boolean>;
}
