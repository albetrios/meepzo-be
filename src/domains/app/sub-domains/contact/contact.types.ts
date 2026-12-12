import type { AutomationOutcomesOutput } from '@/domains/app/sub-domains/automation-outcome/automation-outcome.serializer.js';
import type { AutomationContactTraceOutput } from '@/domains/app/sub-domains/automation-outcome/automation-trace.types.js';
import type { SegmentTagMatch } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.constants.js';
import type {
  ChannelActivityCursor,
  ChannelInboundEventKind,
} from '@/domains/app/app.channel-ports.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import type {
  ContactAssignee,
  ContactBulkActionKind,
  ContactInteractionKind,
  ContactPauseReason,
  ContactSortField,
} from './contact.constants.js';
import type { ContactExportRecord, ContactFilterWhere, ContactRow } from './contact.repository.js';
import type { ContactFilterBody } from './contact.dto.js';

/**
 * The Contact object (routes-final § 3.A.6, route 18): its public id, its channel account's public id,
 * every stored identity field, her activity times and the owner's and her own choices — never the
 * internal ids, the note (the detail's) or `deleted_at` (an erased contact is never returned).
 */
export interface ContactOutput {
  /** `con_…`. */
  id: string;
  /** `cha_…` — the account the contact came from (CT2). */
  channel_account_id: string;
  /** `instagram` (D27). */
  channel: string;
  instagram_user_id: string;
  username: string | null;
  full_name: string | null;
  profile_picture_url: string | null;
  followers_count: number | null;
  /** `null` = never checked. */
  is_following_account: boolean | null;
  follow_checked_at: string | null;
  /**
   * The account follows her (Meta's `is_business_follow_user`, feat-audience CT11); `null` = never
   * read.
   */
  is_followed_by_account: boolean | null;
  email: string | null;
  email_collected_at: string | null;
  phone: string | null;
  phone_collected_at: string | null;
  tags: string[];
  /** She wrote a stop word (CT6). */
  is_opted_out: boolean;
  opted_out_at: string | null;
  /** The team paused automations for her (CT5). */
  is_automations_paused: boolean;
  automations_paused_at: string | null;
  /** The way to start of her first run, or `null`. */
  came_in_via: string | null;
  came_in_ref: string | null;
  /** `aut_…` of her first run's automation, or `null`. */
  first_automation_id: string | null;
  first_seen_at: string;
  /** Never null. */
  last_message_received_at: string;
  last_direct_message_received_at: string | null;
  last_message_sent_at: string | null;
  first_message_at: string | null;
  last_comment_at: string | null;
  comment_count: number;
  last_story_activity_at: string | null;
  last_broadcast_at: string | null;
  /** Her last DM, story reply or tap + 24 h − 15 min is still ahead. */
  is_chat_open: boolean;
  /** Her counts (feat-notifications-links-tags-and-inbox BT3). */
  counts: ContactCountsOutput;
  /**
   * The automation of her newest open run (`running` or `waiting`) — `{ id: aut_…, name }` — or
   * `null` when she is in no automation (feat-audience CT8, AU-A4).
   */
  current_automation: { id: string; name: string } | null;
  /**
   * Her custom property values (feat-audience CT15, AU-D19): only the set ones, keyed by the
   * property's `key`, each as stored — a text, a number, a boolean, a `YYYY-MM-DD` date or a one-of
   * option's `value`; `{}` when none is set.
   */
  properties: Record<string, ContactPropertyValueOutput>;
  created_at: string;
  updated_at: string;
}

/**
 * A contact's counts (feat-notifications-links-tags-and-inbox BT3, F10): `link_clicks` — how many of
 * our tracked links she opened, one per sent button (repeat taps and link previews never count,
 * L-D10). At the final merge B3's `messages_sent`, `comments`, `automations_triggered` join it (BT4).
 */
export interface ContactCountsOutput {
  link_clicks: number;
}

/** One custom property value as the Contact shows it (feat-audience CT15). */
export type ContactPropertyValueOutput = string | number | boolean;

/**
 * The contact's custom property values (feat-audience CTC15, CT15, CT16) — the property service
 * (`contact/contact-property/`), wired by the app container, so the contact folder never imports it.
 */
export interface ContactPropertyValuesPort {
  /** Every set value of the given contacts, by contact id then property key; a contact with none is absent. */
  listValuesForContacts(input: {
    organizationId: number;
    contactIds: readonly number[];
  }): Promise<ReadonlyMap<number, Readonly<Record<string, ContactPropertyValueOutput>>>>;
  /**
   * Writes and clears her values in the caller's unit (`null` clears): `422
   * contact_property_not_found` for a key her account does not have, `422
   * contact_property_value_invalid` for a value its definition refuses; answers the keys changed.
   */
  setContactValues(input: {
    organizationId: number;
    channelAccountId: number;
    contactId: number;
    values: Readonly<Record<string, unknown>>;
    updatedByUserId: number | null;
  }): Promise<{ changedKeys: string[] }>;
}

/** The Contact detail object (routes 19, 20): the Contact plus the owner-only fields (CT13). */
export interface ContactDetailOutput extends ContactOutput {
  note: string | null;
  /** `usr_…` of who paused her, or `null`. */
  automations_paused_by_user_id: string | null;
  last_opening_message_at: string | null;
  /** Her first run's automation — a deleted one keeps its name until purged — or `null`. */
  first_automation: { id: string; name: string } | null;
  /** Her `running` and `waiting` runs. */
  open_run_count: number;
  /**
   * Her engagement counts (feat-audience CT10, AU-D13): integers, never null, read at request time
   * from the stored rows.
   */
  counts: ContactDetailCountsOutput;
  /** Her Instagram conversation's summary (feat-instagram-inbox route 19), `null` before one exists. */
  instagram_conversation: ContactInstagramConversationSummaryOutput | null;
}

/**
 * The Contact detail's `counts` (feat-audience CT10, AU-D13): integers, never null, read at request
 * time from the stored rows — so `messages_sent` and `automations_triggered` shrink as those rows
 * age out (messages after 12 months, runs after about 3–6). `link_clicks` is how many of our
 * tracked links she opened (feat-notifications-links-tags-and-inbox BT3).
 */
export interface ContactDetailCountsOutput {
  /**
   * The messages sent to her that reached `sent`: automation, broadcast and team replies — what the
   * team typed in the Instagram app included (AU-A13) — never her own; kept 12 months.
   */
  messages_sent: number;
  /** Her lifetime comment count — the same number as the Contact's `comment_count` (AU-A23). */
  comments: number;
  /** Every stored run of hers, whatever its status; kept about 3–6 months. */
  automations_triggered: number;
  /** How many of our tracked links she opened (feat-notifications-links-tags-and-inbox BT3). */
  link_clicks: number;
}

/**
 * The two engagement counts read from stored rows for one contact (feat-audience CT10, CTC13) — the
 * detail's and the export's; `comments` is her row's `comment_count`, so it is not read here.
 */
export interface ContactEngagementCounts {
  /** Messages sent to her by an automation, a broadcast or the team (AU-D13, AU-A13). */
  messagesSent: number;
  /** Her stored runs, every status. */
  automationsTriggered: number;
}

/** The Instagram conversation summary a contact detail carries (feat-instagram-inbox route 19). */
export interface ContactInstagramConversationSummaryOutput {
  /** `igcv_…`. */
  id: string;
  state: string;
  /** `team_member` · `instagram_app`, or `null` while nobody holds it. */
  taken_by: string | null;
  unread_count: number;
  last_message_at: string | null;
}

/** One row of route 22 (CT8). */
export interface ContactTagCountOutput {
  tag: string;
  contact_count: number;
}

/**
 * Route 21's answer (CT7), and the bulk-deletions route's with `action: 'delete'` (feat-audience
 * CB9) — one shape, so the screen handles both alike.
 */
export interface ContactBulkActionOutput {
  action: ContactBulkActionKind;
  matched_count: number;
  /** Always `true`: the job is queued. */
  is_queued: true;
}

/**
 * The contact list's filters as the service reads them (route 18 and route 21's `filter`,
 * feat-audience CT1, CT3): the flat filters, each built by its twin condition, and the raw
 * `conditions` text — the one condition language, parsed through the audience filter port.
 */
export interface ContactFilter {
  q: string | undefined;
  /** The tags `tagsMatch` reads; empty = no tag filter. */
  tags: readonly string[];
  /**
   * How `tags` match (feat-audience CT5): `all` — every one held (`tags @> …`), `any` — at least
   * one, `none` — none of them; `undefined` reads as `all` (today's rule). Only with `tags`.
   */
  tagsMatch: SegmentTagMatch | undefined;
  hasEmail: boolean | undefined;
  hasPhone: boolean | undefined;
  /** `true` = following, `false` = checked and not following; never-checked matches neither. */
  isFollowingAccount: boolean | undefined;
  /**
   * The account follows her (`true`) or was read and does not (`false`) (feat-audience CT11); a
   * contact whose profile was never read matches neither.
   */
  isFollowedByAccount: boolean | undefined;
  /** Inclusive lower bound on `first_seen_at`. */
  firstSeenFrom: Date | undefined;
  /** Exclusive upper bound on `first_seen_at`. */
  firstSeenTo: Date | undefined;
  /** `aut_…` — the contacts that had a run of this automation (CT5); an unknown one gives an empty page. */
  automationPublicId: string | undefined;
  /** Opted out (`true`) or not (`false`) (CT12). */
  isOptedOut: boolean | undefined;
  /** Automations paused (`true`) or not (`false`) (CT12). */
  isAutomationsPaused: boolean | undefined;
  /** One or more ways to start of her first run; empty = no filter (CT12). */
  cameInVia: readonly string[];
  /** `aut_…` of her first run's automation (CT12); an unknown one gives an empty page. */
  firstAutomationPublicId: string | undefined;
  /** She holds an open run of any automation (`true`) or none (`false`) (feat-audience CT7). */
  isInAutomation: boolean | undefined;
  /**
   * Her conversation has unread messages (`true`) or not (`false` — none unread, or no
   * conversation) (feat-audience CT4).
   */
  isUnread: boolean | undefined;
  /**
   * Her conversation is taken by the caller's active membership (`me`) or by nobody (`none` — nobody
   * took it, or she has no conversation) (feat-audience CT4). List and bulk filter only (AU-D8).
   */
  assignee: ContactAssignee | undefined;
  /**
   * Her chat window is open (`true`) or not (`false` — closed, or she never wrote)
   * (feat-audience CT9).
   */
  isWindowOpen: boolean | undefined;
  /**
   * Her follower count at least this (feat-audience CT6), inclusive; an unknown count never
   * matches.
   */
  followersMin: number | undefined;
  /**
   * Her follower count at most this (feat-audience CT6), inclusive; an unknown count never
   * matches.
   */
  followersMax: number | undefined;
  /**
   * The `conditions` query text as sent (feat-audience CT1): URL-decoded JSON, 2–4,000 characters,
   * parsed in the service; `undefined` = no tree. The cursor fingerprint folds it raw (CT14).
   */
  conditionsText: string | undefined;
}

/** The contact list's parsed query (route 9, routes-final § 2.8) as the service reads it. */
export interface ContactListQuery extends ContactFilter {
  limit: number;
  after: string | undefined;
  sort: ContactSortField | undefined;
  order: 'asc' | 'desc' | undefined;
  /** `cha_…` — the account whose contacts are listed (CT2, required); an unknown one gives an empty page. */
  channelAccountPublicId: string;
}

/**
 * What the repository's list takes: the query with the sort and order resolved, and the filter's
 * SQL built by the audience filter port (feat-audience CTC5) — the repository adds only `q`.
 */
export interface ContactRepositoryListQuery
  extends Omit<ContactListQuery, 'sort' | 'order' | 'channelAccountPublicId'> {
  sort: ContactSortField;
  order: 'asc' | 'desc';
  /** The internal id of the listed account (the service resolved `channelAccountPublicId`). */
  channelAccountId: number;
  /** The flat filters and the `conditions` tree as SQL (the port's); `undefined` = no filter. */
  filterWhere: ContactFilterWhere;
}

/**
 * The contact filter as SQL (the {@link ContactAudienceFilterPort}'s answer): readable with its
 * `WHERE` part (`undefined` = no filter; an unknown flat automation reads `false`), or — a stored
 * bulk filter only — not readable: it no longer parses or names a reference that is gone, so the
 * action fails and never widens (feat-audience CB1).
 */
export type ContactFilterSql =
  | { isReadable: true; where: ContactFilterWhere }
  | { isReadable: false };

/**
 * The one condition language, as the contact service reaches it (feat-audience BS2, AU-A1): the
 * condition service of the segment folder implements it and the app container wires it, so
 * `contact/` imports none of the tree's schemas, builders or services.
 *
 * @remarks
 * Notes: `field` is the request path the filter was sent at (`querystring`, `body.filter`) — tree
 * errors answer `400` at `<field>.conditions.<path>` — or `null` for a stored filter (a bulk piece).
 * It runs inside the caller's unit of work.
 */
export interface ContactAudienceFilterPort {
  buildContactFilterSql(input: {
    organizationId: number;
    channelAccountId: number;
    filter: ContactFilter;
    field: string | null;
    /**
     * The caller's active membership for `assignee=me` (feat-audience CT4, CB2) — the contact
     * service resolves it through {@link ContactCallerMembershipResolver}; `null` (an API key, no
     * membership) selects nobody. Read only when `filter.assignee` is `me`.
     */
    callerMembershipId?: number | null;
  }): Promise<ContactFilterSql>;
}

/**
 * Who a conversation's `assignee` filter names (feat-audience CT4): a membership (`me`, resolved),
 * or `none` — nobody took it, or she has no conversation.
 */
export type ContactInboxAssignee = { membershipId: number } | 'none';

/**
 * The inbox's facts as the condition language reaches them (feat-audience AU-A9, BSC6): join-only
 * SQL fragments correlated to `app.contacts`, built by the app-level inbox reader
 * (`app-contact-inbox.repository.ts`) and wired by the app container, so `contact/` and
 * `broadcast/` import no channel's inbox.
 *
 * @remarks
 * Notes: each fragment is a boolean that is never NULL — `false` for a contact with no conversation.
 */
export interface ContactInboxConditionPort {
  /** `has_unread` / `is_unread`: her conversation has unread messages (`true`) or not (`false`). */
  hasUnreadSql(value: boolean): ContactFilterWhere;
  /** `assignee`: her conversation is taken by the membership, or by nobody (`none`). */
  assigneeSql(assignee: ContactInboxAssignee): ContactFilterWhere;
}

/**
 * Resolves the caller's active membership in the organization (feat-audience CT4, CB2) for
 * `assignee=me`: `null` when the user holds none. Runs inside the caller's unit of work.
 */
export type ContactCallerMembershipResolver = (input: {
  organizationId: number;
  userPublicId: string;
}) => Promise<number | null>;

/**
 * Counts the messages sent to each contact (feat-audience CT10, AU-D13, AU-A13): the app-level inbox
 * reader's join-only count over the stored conversation messages, wired by the app container
 * (AU-A9). Answers contact id → count; a contact with none may be absent. Runs inside the caller's
 * unit of work.
 */
export type ContactMessagesSentCounter = (input: {
  organizationId: number;
  contactIds: readonly number[];
}) => Promise<ReadonlyMap<number, number>>;

/**
 * A bulk selection as stored and queued (feat-audience CTC2, CB1): exactly one of the named ids or
 * the request's `filter` verbatim — the wire shape, snake_case — re-read strictly by every piece.
 */
export interface ContactSelection {
  contactPublicIds: readonly string[] | null;
  filter: ContactFilterBody | null;
  /**
   * A delete's click time (ISO, the database clock — feat-audience CB5, AU-A21): when its snapshot
   * of the matched ids was taken (AU-D34) — its pieces erase that snapshot, never re-read the
   * selection; absent for the tag and pause actions.
   */
  selectedAt?: string;
}

/**
 * One page of the CSV export's build (feat-audience CE4, CE5, CTC18): the page's contacts in
 * internal-key order, each with her engagement counts (`messages_sent`, `automations_triggered`).
 */
export interface ContactExportPage {
  contacts: Array<ContactExportRecord & ContactEngagementCounts>;
  /** The last contact's internal id — the next page's cursor; `null` on an empty page. */
  lastContactId: number | null;
}

/** One page of contacts as the service returns it to the controller. */
export interface ContactPageOutput {
  items: ContactOutput[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
  /** The capped total on the first page; `null` after it. */
  total: number | null;
}

/**
 * What one registered erasure step receives (routes-final § 2.10, CT8): the erased contact, inside
 * route 10's transaction, before the row itself is anonymised.
 */
export interface ContactErasureStepInput {
  /** `tenancy.organizations.id`. */
  organizationId: number;
  /** `app.contacts.id`. */
  contactId: number;
  /** The contact's Instagram user id, still set when the step runs (cleared right after). */
  instagramUserId: string;
}

/**
 * A step another sub-domain registers through the app container to erase its copies of a
 * contact's personal data in the same transaction as the contact (CT8) — sub-domain 3's comment
 * logs and run trigger text. It runs inside route 10's unit of work, so its repository calls join
 * that transaction; a throw rolls the whole erase back.
 */
export type ContactErasureStep = (input: ContactErasureStepInput) => Promise<void>;

/**
 * Route 2's read of feat-never-silent (TR5): one contact's recent traces — the automation trace
 * service, wired by the container like the outcome reader.
 */
export type ContactAutomationTraceReader = (input: {
  organizationId: number;
  contactId: number;
  contactPublicId: string;
  /** One automation's only; an `aut_…` of none answers no entry. */
  automationId?: number | undefined;
}) => Promise<AutomationContactTraceOutput>;

/**
 * The "why did — or didn't — she get it" read (feat-automation-health route 1, AO6): her runs, her
 * automation messages, her webhook events' ignores and her comment logs, merged. The app container
 * fills it with the automation outcomes' lookup (CT8's hook pattern); it runs inside the route's unit
 * of work, after the contact was checked live.
 */
export type ContactAutomationOutcomeReader = (input: {
  organizationId: number;
  contactId: number;
  channelAccountId: number;
  /** Her Instagram user id — the webhook events name her by it. */
  instagramUserId: string | null;
  /** One automation's only; an `aut_…` of none answers no entry. */
  automationId?: number | undefined;
}) => Promise<AutomationOutcomesOutput>;

/**
 * The contacts list's automation lookup (routes-final § 3.B.8, CT5): the internal id of the
 * organization's automation with this public id — deleted ones included, their runs stay — or
 * `null`. The app container fills it with sub-domain 3's `findAutomationIdForFilter`, so contacts
 * never import the automation sub-domain (CT8's hook pattern); it runs inside the list's unit of
 * work.
 */
export type ContactAutomationFilterResolver = (input: {
  scope: OrganizationPrincipalDatabaseScope;
  /** `tenancy.organizations.id` of the scope's organization. */
  organizationId: number;
  /** `aut_…` from the query. */
  automationPublicId: string;
}) => Promise<number | null>;

/** The organization and the job's database handle every worker-side contact operation runs on (CT2). */
export interface ContactWorkerTarget {
  /** The handle of the caller's organization-scoped job (`runOrganizationScopedWorkerJob`). */
  databaseHandle: WorkerDatabaseHandle;
  /** `tenancy.organizations.id` — every statement names it (be-rls-tenant-isolation-guard). */
  organizationId: number;
}

/** One live contact of the job's organization (CT2). */
export interface ContactWorkerKey extends ContactWorkerTarget {
  /** `app.contacts.id`. */
  contactId: number;
}

/** Input of `recordContactInteraction` (routes-final § 2.10, CT18). */
export interface RecordContactInteractionInput extends ContactWorkerTarget {
  /** `app.channel_accounts.id` — the account the event came to (CT2). */
  channelAccountId: number;
  /** The webhook's `sender.id` / `from.id`. */
  instagramUserId: string;
  /** The username the event carried, when it carried one. */
  username: string | null;
  /** The event's own time. */
  occurredAt: Date;
  interactionKind: ContactInteractionKind;
}

/**
 * Input of `recordInboundContactEvent` (routes-final § 3.A.10, CT18 — the inbound seam): one saved
 * event of a person, in channel-neutral words — the provider's person id and the normalized kind.
 */
export interface RecordInboundContactEventInput extends ContactWorkerTarget {
  /** `app.channel_accounts.id` — the account the event came to (CT2). */
  channelAccountId: number;
  /** The provider's id of the person (Instagram's `sender.id` / `from.id`) — digits. */
  providerUserId: string;
  /** The normalized kind (WH27); `owner_message` never reaches contacts. */
  kind: Exclude<ChannelInboundEventKind, 'owner_message' | 'unsend'>;
  /** The event's own time. */
  occurredAt: Date;
  /** The username the event carried, when it carried one. */
  username: string | null;
}

/** The result of `recordInboundContactEvent`. */
export interface InboundContactEventResult extends ContactInteractionResult {
  /** `true` when this event is her first message in the chat (`first_message_at` was empty). */
  isFirstMessage: boolean;
}

/** The result of `recordContactInteraction`: the live contact and whether this event created it. */
export interface ContactInteractionResult {
  contact: ContactRow;
  /** `true` when the event created the contact — sub-domain 4 reads the profile then (CQ3). */
  isNewContact: boolean;
}

/** What one Instagram profile read or follow check found; a field left `undefined` is not touched. */
export interface ContactProfileInput {
  username?: string | null;
  fullName?: string | null;
  profilePictureUrl?: string | null;
  followersCount?: number | null;
  /** The follow check's answer; sets `follow_checked_at` too. */
  isFollowingAccount?: boolean;
  /**
   * Whether the account follows her (Meta's `is_business_follow_user`, feat-audience CT11); only a
   * `true` / `false` is saved — absent leaves the stored answer as is (never blanked).
   */
  isFollowedByAccount?: boolean;
}

/** The answer of `recordContactEmail` / `recordContactPhone` for a live contact. */
export type ContactCollectedValueResult =
  | { outcome: 'saved'; contact: ContactRow }
  | { outcome: 'invalid' };

/** Input of route 23's (and route 19's) service call. */
export interface ContactDeleteInput {
  scope: OrganizationPrincipalDatabaseScope;
  /** `con_…` from the path. */
  contactPublicId: string;
}

/**
 * What one registered pause step receives (routes-final § 3.10, CTC4): the contact whose automations
 * stop, inside the commit that sets her pause (route 20, the bulk job) or her opt-out (CT6).
 */
export interface ContactPauseStepInput {
  /** `tenancy.organizations.id`. */
  organizationId: number;
  /** `app.contacts.id`. */
  contactId: number;
  /** `contact_excluded` (the owner's pause) or `opted_out` (her stop word). */
  reason: ContactPauseReason;
  /**
   * The job's handle when the pause runs in a worker unit (the opt-out, the bulk job); `undefined`
   * on a route, whose repositories join the request's unit of work.
   */
  databaseHandle?: WorkerDatabaseHandle;
}

/**
 * A step another sub-domain registers through the app container to stop what it holds for a contact
 * whose automations are paused (CTC4, beside {@link ContactErasureStep}): 4.B cancels her open runs,
 * 6 skips her waiting messages — each with the reason given. It runs inside the pausing unit of work,
 * so a throw rolls the pause back.
 */
export type ContactPauseStep = (input: ContactPauseStepInput) => Promise<void>;

/**
 * One tag change as the tag-event recorder receives it (CT5; the table is 3.B's, ROUTE row R11).
 */
export interface ContactTagChangeEvent {
  organizationId: number;
  channelAccountId: number;
  contactId: number;
  tag: string;
  kind: 'added' | 'removed';
  /** `owner` (routes 20, 21) or `automation` (the tag step). */
  source: 'owner' | 'automation';
  /** The automation of a tag step; `null` for the owner. */
  sourceAutomationId: number | null;
  /** How many tag starts led to this change (0 for the owner). */
  chainNumber: number;
}

/**
 * The tag-event port (routes-final § 3.B, CT5, D45): writes one `app.contact_tag_events` row per
 * change inside the tag change's unit of work and hands the events to intake after commit. ROUTE
 * row R11 built it — `ContactTagEventService` (`contact/contact-tag-event/`), passed by the app
 * container as `ports.tagEventRecorder`.
 */
export interface ContactTagEventRecorder {
  /** Writes the events in the caller's unit of work (the request's, or the job's handle). */
  recordContactTagEvents(input: {
    events: readonly ContactTagChangeEvent[];
    databaseHandle?: WorkerDatabaseHandle;
  }): Promise<void>;
}

/**
 * One bulk action as route 21 — or the bulk-deletions route, kind `delete` (feat-audience CB7) —
 * hands it to the job (CT7, WC-36).
 */
export interface ContactBulkActionJobInput {
  organizationPublicId: string;
  channelAccountPublicId: string;
  action: ContactBulkActionKind;
  /** The tag of `add_tag` / `remove_tag`; `null` for the pause actions and `delete`. */
  tag: string | null;
  /**
   * `rename_tag`'s new name (feat-notifications-links-tags-and-inbox CG6); absent or `null` for every
   * other action.
   */
  targetTag?: string | null;
  /** Exactly one of the two selections. */
  contactPublicIds: readonly string[] | null;
  /** The list filters (route 18's, without sort and paging) as sent — the wire shape (CB1). */
  filter: ContactFilterBody | null;
  /**
   * A delete's click time (ISO, CB5): when its snapshot was taken (AU-D34) — kept for the record;
   * absent otherwise.
   */
  selectedAt?: string;
  /** The acting user's public id — the pause's `automations_off_by_user_id`. */
  actorUserPublicId: string;
  /**
   * The action row's token (fix-dm-engine-hardening R11 — with `RESUME_SWEEPS_ENABLED`, and always
   * for a delete, feat-audience AU-D34): its jobs' handle; absent, the port draws a fresh one (no
   * row).
   */
  bulkActionToken?: string;
}

/**
 * A stalled action's next piece as the resume duty hands it back to the queue (fix-dm-engine-hardening
 * R11, CT2): the row's action, selection and cursor, under its token.
 */
export interface ContactBulkActionResumeInput extends ContactBulkActionJobInput {
  bulkActionToken: string;
  /** The row's committed cursor (`con_…`); `null` before the first piece. */
  afterContactPublicId: string | null;
  /** The duty round's time — one resume job per action and round (its job id). */
  resumedAt: Date;
}

/**
 * One piece of a bulk action as the `contact-bulk-action` job hands it to the contact service
 * (WC-36, R46): the action and selection of route 21 or of the bulk-deletions route (feat-audience
 * CB7), and the cursor. A delete's piece reads neither the selection nor the click time: it erases
 * its row's snapshot (AU-D34).
 */
export interface ContactBulkActionPieceInput {
  channelAccountPublicId: string;
  action: ContactBulkActionKind;
  tag: string | null;
  /** `rename_tag`'s new name (CG6); absent or `null` for every other action. */
  targetTag?: string | null;
  contactPublicIds: readonly string[] | null;
  /**
   * The stored filter as the job carries it — unchecked; the piece re-reads it strictly and a filter
   * that no longer reads fails the action (feat-audience CB1, CBC3).
   */
  filter: Readonly<Record<string, unknown>> | null;
  /** The acting user's public id — the pause's `automations_off_by_user_id`. */
  actorUserPublicId: string;
  /** The contact the previous piece ended on (`con_…`); `null` for the first piece. */
  afterContactPublicId: string | null;
  /**
   * The action row's token (fix-dm-engine-hardening R11): with `RESUME_SWEEPS_ENABLED` and a row —
   * for a delete always, its row holding its snapshot (feat-audience AU-D34) — the piece reads its
   * cursor from the row and commits the next one with its contacts.
   */
  bulkActionToken?: string;
}

/** What one bulk piece did (WC-36): how many contacts changed, the cursor, whether it was the last. */
export interface ContactBulkActionPieceResult {
  changedCount: number;
  /** The last contact the piece read (`con_…`) — the next piece's cursor. */
  lastContactPublicId: string | null;
  isLastPiece: boolean;
  /**
   * True when the stored filter no longer reads (feat-audience CBC3): no contact was touched and the
   * action row, if any, ended `failed`.
   */
  isFilterUnreadable?: boolean;
  /**
   * True when a delete has no snapshot to erase from (feat-audience AU-D34) — no row, or a row
   * written before the snapshot: nobody was erased and the row, if any, ended `failed`.
   */
  isSnapshotMissing?: boolean;
}

/**
 * The bulk-action queue port (CT7, WC-36): enqueues the first `contact-bulk-action` job on the
 * database-heavy task queue (`instagram-database-tasks`, S19 — ROUTE row R46), after route 21's
 * count, which works the selection in pieces of 500 (100 for a delete — feat-audience CB5), each
 * piece chaining the next. The app container passes it; without it (a unit test) route 21 and the
 * bulk-deletions route answer `503 contact_bulk_action_unavailable`.
 */
export interface ContactBulkActionQueue {
  enqueueContactBulkAction(input: ContactBulkActionJobInput): Promise<void>;
  /**
   * Re-adds a stalled action's next piece (fix-dm-engine-hardening R11, CT2): a job id unique to
   * the round, deduplicated by the action, so one resume per action is live at a time.
   */
  resumeContactBulkAction(input: ContactBulkActionResumeInput): Promise<void>;
}

/**
 * The detail's automation summary (CT13): the `{ id, name }` of her first run's automation — a
 * deleted one included until purged — or `null`.
 */
export interface ContactFirstAutomationSummary {
  id: string;
  name: string;
}

/** What `findContactSendState` answers (3.A.10): every send's gate re-reads it. */
export interface ContactSendState {
  isErased: boolean;
  isOptedOut: boolean;
  isAutomationsPaused: boolean;
  lastDirectMessageReceivedAt: Date | null;
}

/** Route 20's parsed body (CT5). */
export interface ContactUpdateInput {
  /** `undefined` = unchanged; `null` = cleared. */
  note: string | null | undefined;
  addTags: readonly string[];
  removeTags: readonly string[];
  isAutomationsPaused: boolean | undefined;
  /** `<key>` → the value as sent, `null` clears (feat-audience CT16); absent = unchanged. */
  properties?: Readonly<Record<string, unknown>> | undefined;
  expectedUpdatedAt: Date | undefined;
}

/**
 * Route 21's parsed body (CT7), or the bulk-deletions route's with `action: 'delete'` and no tag
 * (feat-audience CB4).
 */
export interface ContactBulkActionInput {
  channelAccountPublicId: string;
  action: ContactBulkActionKind;
  tag: string | null;
  contactPublicIds: readonly string[] | null;
  /** The request's `filter` as sent — the wire shape, stored and queued verbatim (CB1). */
  filter: ContactFilterBody | null;
}

/**
 * One run event of her "what happened" (routes-final § 3.A CT14, route 24), as the run engine's
 * reader answers it — the app container passes `AutomationRunService.listContactRunEvents`, so
 * contacts never import the automation sub-domain.
 */
export interface ContactRunEventEntry {
  id: number;
  /** `cursorTimestampSelection` text of the event's time. */
  cursor_created_at: string;
  event_type: string;
  status: string | null;
  automation_public_id: string;
  automation_name: string;
  automation_run_public_id: string;
}

/** The run engine's reader of her runs' history (route 24), newest first after the cursor. */
export type ContactRunEventReader = (input: {
  scope: OrganizationPrincipalDatabaseScope;
  organizationId: number;
  contactId: number;
  after: ChannelActivityCursor | null;
  limit: number;
}) => Promise<ContactRunEventEntry[]>;

/** One Contact activity item (routes-final § 3.A.6, route 24) — never her own text. */
export interface ContactActivityItemOutput {
  /** The message's `igm_…`; `null` for a run event (run events carry no public id). */
  id: string | null;
  source: 'message' | 'run_event';
  occurred_at: string;
  automation: { id: string; name: string } | null;
  automation_run_id: string | null;
  broadcast_id: string | null;
  message_type?: string;
  message_number?: number | null;
  status: string | null;
  reason?: string | null;
  channel?: string | null;
  event_type?: string;
}

/** Route 24's page: the items, the next cursor and why older entries show only run history. */
export interface ContactActivityPageOutput {
  items: ContactActivityItemOutput[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
  messageHorizonDays: number;
}

/** Her conversation's summary as a channel's inbox stores it (route 19), or `null` when she has none. */
export interface ContactConversationSummary {
  public_id: string;
  state: string;
  taken_by: string | null;
  unread_count: number;
  last_message_at: Date;
}

/**
 * The tracked links' batched count of the links each contact opened (routes 18, 19 — `counts.link_clicks`,
 * feat-notifications-links-tags-and-inbox BT3): one read for a page of contacts, run inside the
 * caller's unit; a contact who opened none is absent (read as 0). Contacts never import the
 * tracked-link folder.
 */
export type ContactLinkClickCounter = (input: {
  organizationId: number;
  contactIds: readonly number[];
}) => Promise<ReadonlyMap<number, number>>;

/**
 * The channel inbox's reader of her conversation summary (route 19, feat-instagram-inbox R7) — run
 * inside the caller's unit; contacts never import a channel's folder (CTC12).
 */
export type ContactConversationSummaryReader = (input: {
  organizationId: number;
  contactId: number;
}) => Promise<ContactConversationSummary | null>;
