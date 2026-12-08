import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type {
  InstagramConversationSenderType,
  InstagramConversationState,
  InstagramConversationTakenBy,
} from './instagram-conversation.constants.js';

/** Who calls a conversation route: the organization scope and the caller's `usr_…` id. */
export interface InstagramConversationCaller {
  scope: OrganizationPrincipalDatabaseScope;
  /** `usr_…` of the caller, or `null` for an API key (it holds no membership). */
  userPublicId: string | null;
}

/** Route 155's parsed query (2.A.8) as the service reads it. */
export interface InstagramConversationListQuery {
  state: InstagramConversationState | undefined;
  /** `me`, `none`, a `mem_…` id, or `undefined` for everyone's. */
  assignee: string | undefined;
  isUnread: boolean | undefined;
  isWindowClosing: boolean | undefined;
  channelAccountPublicId: string | undefined;
  tag: string | undefined;
  q: string | undefined;
  limit: number;
  after: string | undefined;
}

/** Route 155's query as the repository reads it: every public id resolved to its internal id. */
export interface InstagramConversationRepositoryListQuery {
  state: InstagramConversationState | undefined;
  /** `none` → nobody holds it; a number → that membership holds it; `undefined` → anyone's. */
  takenByMembershipId: number | 'none' | undefined;
  isUnread: boolean | undefined;
  /** The window-closing filter's moment (fix-automation-leftovers L-D5), or `undefined` for no filter. */
  windowClosing: { at: Date } | undefined;
  channelAccountId: number | undefined;
  tag: string | undefined;
  q: string | undefined;
  limit: number;
  after: string | undefined;
}

/** Route 159's parsed body (2.A.8); `undefined` keeps a field, `null` clears it. */
export interface InstagramConversationUpdateInput {
  state: InstagramConversationState | undefined;
  takenByMemberPublicId: string | null | undefined;
  snoozedUntil: Date | null | undefined;
  expectedUpdatedAt: string | undefined;
}

/** The conversation's contact as the inbox shows it (2.A.6). */
export interface InstagramConversationContactOutput {
  /** `con_…`. */
  id: string;
  username: string | null;
  full_name: string | null;
  profile_picture_url: string | null;
}

/** The conversation's newest message as the list shows it (2.A.6). */
export interface InstagramConversationLastMessageOutput {
  sender_type: InstagramConversationSenderType;
  /** The newest message's kind, or `null` before the message store has it. */
  kind: string | null;
  preview: string | null;
  at: string;
}

/** The 24-hour messaging window (2.A.6, I-D12): read from the contact's last DM, never stored. */
export interface InstagramConversationWindowOutput {
  is_open: boolean;
  /** When the window shuts, or `null` before her first DM. */
  ends_at: string | null;
  kind: 'standard';
}

/** The Instagram conversation object (routes 155, 157–162; routes-final § 2.A.6). */
export interface InstagramConversationOutput {
  /** `igcv_…`. */
  id: string;
  contact: InstagramConversationContactOutput;
  /** `cha_…`. */
  channel_account_id: string;
  state: InstagramConversationState;
  taken_by: InstagramConversationTakenBy | null;
  /** `mem_…` of the member who holds it, or `null`. */
  taken_by_member_id: string | null;
  taken_at: string | null;
  snoozed_until: string | null;
  unread_count: number;
  last_message: InstagramConversationLastMessageOutput;
  window: InstagramConversationWindowOutput;
  first_response_at: string | null;
  last_response_at: string | null;
  updated_at: string;
}

/** Route 156's badge counts (2.A.6). */
export interface InstagramConversationCountsOutput {
  /** Conversations with unread messages. */
  unread: number;
  /** Conversations the caller holds. */
  mine: number;
  /** Open conversations nobody holds. */
  unassigned: number;
  waiting_on_us: number;
}

/** One page of route 155. */
export interface InstagramConversationPageOutput {
  items: InstagramConversationOutput[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** Route 157's answer (CV7): the changed conversations and the next cursor. */
export interface InstagramConversationChangesOutput {
  items: InstagramConversationOutput[];
  next_since: string;
  is_full_reload_needed: boolean;
}

/** Route 159's answer: the conversation and the fields it changed (for the audit entry). */
export interface InstagramConversationUpdateResult {
  conversation: InstagramConversationOutput;
  changedFields: string[];
}
