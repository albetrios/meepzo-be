import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import type { InstagramConversationSenderType } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import type { InstagramConversationMessageKind } from './instagram-conversation-message.constants.js';
import type {
  InstagramConversationMessageAttachment,
  InstagramConversationMessageReaction,
  InstagramConversationMessageSentContent,
} from './instagram-conversation-message.schema.js';

/** Route 164's parsed query (2.B.8). */
export interface InstagramConversationMessageListInput {
  kind: InstagramConversationMessageKind | undefined;
  senderType: InstagramConversationSenderType | undefined;
  limit: number;
  after: string | undefined;
}

/** Route 165's parsed body (2.B.8): a text, a file, or both. */
export interface InstagramTeamReplyInput {
  text: string | undefined;
  /** `upl_…` of a usable `message-media` upload. */
  uploadPublicId: string | undefined;
  /** `igcm_…` of the message this one answers ⚠️ (owner test I1). */
  replyToMessagePublicId: string | undefined;
  /**
   * `svr_…` of the saved reply this one uses (routes-final § 3 SR4, SR6): its text when `text` is
   * left out, its placeholders filled from the contact, its use counted in the reply's commit.
   */
  savedReplyPublicId: string | undefined;
}

/** Route 7's parsed body (A4 routes-final § 3.8): re-send a reply that may have arrived. */
export interface InstagramTeamReplyRetryInput {
  /** `confirm_resend` — default `false`; only a `no_answer` or `worker_lost` failure needs it (IX4, PM-6). */
  confirmResend: boolean;
}

/** Route 166's parsed body: a reaction, or `null` to take ours back. */
export interface InstagramMessageReactionInput {
  reaction: string | null;
}

/** One file of a message as the routes show it (2.B.6). */
export interface InstagramConversationMessageAttachmentOutput {
  type: string;
  /** A short-lived link to our copy, or Meta's link while it lives; `null` when neither. */
  url: string | null;
}

/** Where a tap came from (A4 IX5): a button, a quick reply or a starter question. */
export type InstagramConversationMessageTapSource = 'button' | 'quick_reply' | 'starter';

/**
 * A tap as the routes show it (A4 IX5): its source, the title she tapped, and the automation or
 * broadcast whose message carried it — read from our own payload, never returned raw.
 */
export interface InstagramConversationMessageTapOutput {
  source: InstagramConversationMessageTapSource;
  title: string | null;
  automation: { id: string; name: string } | null;
  broadcast: { id: string; name: string } | null;
}

/**
 * The names a page's taps show (A4 IX5), by public id — `aut_…` → automation name, `brc_…` →
 * broadcast name; a public id missing here shows no automation or broadcast.
 */
export interface InstagramConversationMessageTapNames {
  automations: ReadonlyMap<string, string>;
  broadcasts: ReadonlyMap<string, string>;
}

/** The Instagram conversation message object (routes-final § 2.B.6). */
export interface InstagramConversationMessageOutput {
  /** `igcm_…`. */
  id: string;
  sender_type: InstagramConversationSenderType;
  kind: string;
  text: string | null;
  attachments: InstagramConversationMessageAttachmentOutput[];
  /** `igcm_…` of the message this one answers, when we hold it. */
  reply_to_message_id: string | null;
  reaction: { emoji: string } | null;
  automation: { id: string; name: string } | null;
  broadcast: { id: string; name: string } | null;
  sent_by: { member_id: string; name: string | null } | null;
  send_status: string | null;
  failure_reason: string | null;
  is_edited: boolean;
  is_unsent: boolean;
  /**
   * What we sent beyond the text (A4 IX1–IX2): buttons, quick replies, cards with the original URLs;
   * `null` for every other message.
   */
  sent_content: InstagramConversationMessageSentContent | null;
  /** Her tap (A4 IX5); `null` when the message is no tap. */
  tap: InstagramConversationMessageTapOutput | null;
  /** ISO 8601, or `null`. */
  seen_at: string | null;
  /** ISO 8601. */
  sent_at: string;
}

/** Route 164's page. */
export interface InstagramConversationMessagePageOutput {
  items: InstagramConversationMessageOutput[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** An inbound message as the webhook intake hands it over (CVC2), read from Meta's payload. */
export interface InboundInstagramConversationMessage {
  /** Meta's `mid`; `null` for an item Meta keyed without one (a postback without `mid`). */
  metaMessageId: string | null;
  kind: InstagramConversationMessageKind;
  text: string | null;
  attachments: InstagramConversationMessageAttachment[];
  replyToMetaMessageId: string | null;
  reaction: InstagramConversationMessageReaction | null;
  /**
   * The raw payload of a button, starter or quick-reply tap (A4 IX5, L-D23) — at most 1,000
   * characters; `null` or absent when the message is no tap.
   */
  tapPayload?: string | null | undefined;
}

/** The intake's write of one inbound message, in its event transaction (CVC2, K1). */
export interface RecordInboundConversationMessageInput {
  databaseHandle: WorkerDatabaseHandle;
  organizationId: number;
  /**
   * The job's organization scope for the new-message notice (CV10, R12), minted by the worker that
   * runs the intake — services never mint a job scope; without it no notice is sent.
   */
  noticeScope?: OrganizationPrincipalDatabaseScope | undefined;
  channelAccountId: number;
  contactId: number;
  message: InboundInstagramConversationMessage;
  sentAt: Date;
}

/** The intake's write of an echo the account sent from the Instagram app (CV4). */
export interface RecordInstagramAppConversationMessageInput {
  databaseHandle: WorkerDatabaseHandle;
  organizationId: number;
  channelAccountId: number;
  /** Her Instagram-scoped id (the echo's recipient) — her live contact on the account. */
  contactInstagramUserId: string;
  metaMessageId: string;
  text: string | null;
  sentAt: Date;
}

/** The sender's result save writing what it sent (CVC2): an automation's or a broadcast's DM. */
export interface RecordSentConversationMessageInput {
  databaseHandle: WorkerDatabaseHandle;
  organizationId: number;
  channelAccountId: number;
  contactId: number;
  senderType: 'automation' | 'broadcast';
  kind: InstagramConversationMessageKind;
  text: string | null;
  uploadPublicId: string | null;
  /**
   * The buttons, quick replies or cards it sent (A4 IX1–IX2) — written to `sent_content`; `null` or
   * absent for a text or file.
   */
  sentContent?: InstagramConversationMessageSentContent | null | undefined;
  metaMessageId: string | null;
  automationId: number | null;
  automationRunId: number | null;
  /** The run's split key — the analytics day count copies the run's post (feat-instagram-insights AN2). */
  automationRunStartedAt?: Date | null | undefined;
  broadcastId: number | null;
  instagramOutgoingMessageId: number;
  sentAt: Date;
}

/**
 * The conversation's writer the webhook intake and the sender's result save reach (K1) — wired in
 * the app container to the conversation message service.
 */
export interface InstagramConversationMessageRecorder {
  /** Answers the file copy to add after the commit (WC-6, R11), or `null` when nothing to copy. */
  recordInboundMessage(
    input: RecordInboundConversationMessageInput,
  ): Promise<InboundConversationMessageFileCopy | null>;
  recordInstagramAppMessage(input: RecordInstagramAppConversationMessageInput): Promise<void>;
  recordSentMessage(input: RecordSentConversationMessageInput): Promise<void>;
  applyMessageChange(
    input: ApplyConversationMessageChangeInput,
  ): Promise<AppliedConversationMessageChange>;
  deleteCopiedFiles(input: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    uploadPublicIds: readonly string[];
    runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<void>;
}

/** A message whose files the copy job copies after the intake's commit (WC-6, R11). */
export interface InboundConversationMessageFileCopy {
  messagePublicId: string;
  sentAt: Date;
}

/**
 * A change Meta sends to a message the inbox already holds (WC-2, CV9 — ROUTE row R11): her edit
 * (the new text), her unsend, or her read receipt (`seen` — every message of ours up to that one).
 */
export type InstagramConversationMessageChange =
  | { type: 'edit'; metaMessageId: string; text: string | null }
  | { type: 'unsent'; metaMessageId: string }
  | { type: 'seen'; metaMessageId: string };

/** The intake's write of one message change, in its event transaction (K1). */
export interface ApplyConversationMessageChangeInput {
  databaseHandle: WorkerDatabaseHandle;
  organizationId: number;
  channelAccountId: number;
  change: InstagramConversationMessageChange;
  /** When Meta says it happened — an edit's `edited_at`, a receipt's `seen_at`. */
  occurredAt: Date;
}

/** What a change did: the copied files an unsend leaves to remove after the commit. */
export interface AppliedConversationMessageChange {
  isApplied: boolean;
  /** `upl_…` of our copies of an unsent message's files — removed after the commit. */
  uploadPublicIdsToDelete: string[];
}

/**
 * The upload domain's server-side store of a DM file copied from Meta (WC-6, I-D7): its store,
 * its short-lived read links and its removal — wired to `UploadService`.
 */
export interface InstagramInboundFilePort {
  storeInboundMessageFile(input: {
    scope: OrganizationPrincipalDatabaseScope;
    contentType: string;
    body: Buffer;
    /** The task's database slot for the row insert (the S3 PUT runs outside it). */
    runInDatabaseSlot?: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<
    | { kind: 'stored'; uploadPublicId: string }
    | { kind: 'refused'; reason: 'type' | 'size' | 'content' }
  >;
  createInboundMessageFileReadUrls(input: {
    organizationId: number;
    organizationPublicId: string;
    uploadPublicIds: readonly string[];
  }): Promise<Map<string, string>>;
  /** In the caller's unit: the rows tombstoned, their object keys answered. */
  tombstoneInboundMessageFiles(input: {
    organizationId: number;
    organizationPublicId: string;
    uploadPublicIds: readonly string[];
  }): Promise<string[]>;
  /** After the commit, outside any unit: the objects deleted. */
  deleteInboundMessageObjects(fileKeys: readonly string[]): Promise<void>;
}
