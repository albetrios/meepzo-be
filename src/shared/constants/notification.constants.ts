import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';

/**
 * Canonical notification delivery channels.
 *
 * Single source of truth for the values enforced by the `chk_org_notif_channel`
 * and `chk_user_notif_prefs_channel` database check constraints. DTOs validate
 * against this list so an invalid channel is rejected as a 422 at the edge,
 * rather than slipping through to the database and surfacing the check
 * violation as an opaque 500.
 */
export const NOTIFICATION_CHANNELS = ['EMAIL', 'SMS', 'WEB_PUSH', 'IN_APP'] as const;

/** A delivery channel accepted by notification preference / policy endpoints. */
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/**
 * Canonical notification-type vocabulary — a single source of truth shared by the surfaces that
 * key notifications: user notification preferences, organization notification policies, and the
 * emitted in-app notifications (via the bulk seeder today; the live dispatch path when wired).
 *
 * Types are namespaced `domain.event`. DTOs validate `notification_type` against this list so an
 * unknown type is rejected as a 422 at the edge (mirroring `NOTIFICATION_CHANNELS`), keeping the
 * three surfaces on one vocabulary — a prerequisite for a preference to ever gate a delivery.
 */
export const NOTIFICATION_TYPES = [
  'system.welcome',
  'system.maintenance',
  'security.alert',
  'billing.usage_threshold',
  'billing.payment_succeeded',
  'billing.payment_failed',
  'membership.invite_accepted',
  'membership.invite_declined',
  'subscription.updated',
  'webhook.delivery_failed',
  // The organization's Instagram account must be connected again (launch IA9, D10).
  'instagram.reconnect_required',
  // feat-instagram-dm-sending UN8 (P80): the nine types of its seven kinds below; the inbox adds two.
  'automation.stopped',
  'contact.details_left',
  'membership.role_changed',
  'membership.removed',
  'report.weekly_summary',
  'broadcast.done',
  'automation.backfill_done',
  'billing.trial_ending',
  'billing.plan_choice_required',
  // feat-instagram-inbox CV10 (ROUTE row R12): the team inbox's two notices.
  'instagram.conversation_new_message',
  'instagram.conversation_window_closing',
  // feat-automation-health HP7 (ROUTE row R2): the health problems' six notices.
  'automation.delivery_failing',
  'automation.delivery_stopped',
  'instagram.token_expiring',
  'instagram.permission_missing',
  'instagram.insights_refused',
  'instagram.webhooks_silent',
  // feat-never-silent RG4: another app or Meta's Business Agent owns the account's conversations.
  'instagram.conversation_routing',
  // feat-instagram-collabs-and-media HL4: the post an automation answers is gone.
  'automation.post_unavailable',
  // fix-broadcast-missing-automation B-08: a broadcast cancelled because an automation its
  // conditions name is gone (purged).
  'broadcast.stopped',
] as const;

/** A notification type accepted by notification preference / policy endpoints. */
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * The channels a person chooses per notification kind (feat-instagram-dm-sending UN10): email,
 * in-app and push. `SMS` stays in {@link NOTIFICATION_CHANNELS} for the organization policies but
 * is not offered here. Push is saved, never sent yet (plan §49).
 */
export const NOTIFICATION_PREFERENCE_CHANNELS = ['EMAIL', 'IN_APP', 'WEB_PUSH'] as const;

/** A channel of {@link NOTIFICATION_PREFERENCE_CHANNELS}. */
export type NotificationPreferenceChannel = (typeof NOTIFICATION_PREFERENCE_CHANNELS)[number];

/**
 * Who a kind's notifications go to (feat-instagram-dm-sending UN2) — decided by permission codes,
 * never by role names. The resolver over the membership service is `resolveNotificationRecipients`
 * (notify's `notification-dispatch.service.ts`).
 */
export const NOTIFICATION_RECIPIENTS_RULE = {
  /** Active members holding `automation:update` (Owner, Admin, Editor). */
  AUTOMATION_EDITORS: 'automation_editors',
  /** Holders of `membership:update` (Owner, Admin), plus the member the change is about. */
  MEMBERSHIP_MANAGERS_AND_MEMBER: 'membership_managers_and_member',
  /** Holders of `subscription:manage` (Owner, Admin). */
  BILLING_MANAGERS: 'billing_managers',
  /** Every active member. */
  EVERY_MEMBER: 'every_member',
  /** Whoever started the run or the broadcast, plus the `subscription:manage` holders. */
  STARTER_AND_BILLING_MANAGERS: 'starter_and_billing_managers',
  /**
   * The member holding the conversation while still active, else the `contact:update` holders
   * (feat-instagram-inbox CV10).
   */
  CONVERSATION_HOLDER_OR_CONTACT_EDITORS: 'conversation_holder_or_contact_editors',
} as const;

/** A value of {@link NOTIFICATION_RECIPIENTS_RULE}. */
export type NotificationRecipientsRule =
  (typeof NOTIFICATION_RECIPIENTS_RULE)[keyof typeof NOTIFICATION_RECIPIENTS_RULE];

/**
 * The channels the eight kinds offer (feat-notifications-links-tags-and-inbox NT1, L-D24, L-D28):
 * email only — no in-app row, no push.
 */
const EMAIL_ONLY_CHANNELS = ['EMAIL'] as const satisfies readonly NotificationPreferenceChannel[];

/**
 * One kind of {@link NOTIFICATION_KINDS}: its types, recipients, defaults, locked and offered
 * channels.
 */
export interface NotificationKindDefinition {
  kind: string;
  types: readonly NotificationType[];
  recipientsRule: NotificationRecipientsRule;
  /** The value a channel has while the person never chose one (no stored row). */
  defaults: Readonly<Record<NotificationPreferenceChannel, boolean>>;
  /** Channels always on: sent whatever a stored row says, and refused when set off (`422`). */
  lockedChannels: readonly NotificationPreferenceChannel[];
  /**
   * Channels the kind is sent on and a person may switch on (NT1). A channel not offered reads
   * off whatever a stored row says, writes no in-app row, and is refused when set on (`422`).
   */
  offeredChannels: readonly NotificationPreferenceChannel[];
}

/**
 * The eight notification kinds a person switches per channel, in the settings screen's order
 * (feat-instagram-dm-sending UN9, D54, P87; the inbox's two last, feat-instagram-inbox CV10). Each type belongs to at most one kind; a type in no
 * kind (`system.*`, `security.alert`, `webhook.delivery_failed`) is not in the grid and always sent.
 * The eight kinds are email only, email on by default (feat-notifications-links-tags-and-inbox NT1,
 * NT4): no in-app row is written for their types; a stored choice still wins over the default.
 * Preferences are stored one row per type of the kind (`auth.user_notification_preferences`). The
 * kind `direct_message_limit` left with the month limit (change-flowdm-no-limits NT1): its type
 * `billing.usage_threshold` stays in {@link NOTIFICATION_TYPES} in no kind, nothing sends it, and its
 * stored preference rows are no longer read.
 */
export const NOTIFICATION_KINDS = [
  {
    kind: 'automation_problem',
    types: [
      'automation.stopped',
      'instagram.reconnect_required',
      // The health problems' notices (feat-automation-health HP7) — one switch with the stop.
      'automation.delivery_failing',
      'automation.delivery_stopped',
      'instagram.token_expiring',
      'instagram.permission_missing',
      'instagram.insights_refused',
      'instagram.webhooks_silent',
      'instagram.conversation_routing',
      // The post an automation answers is gone (feat-instagram-collabs-and-media HL4).
      'automation.post_unavailable',
      // A broadcast stopped because an automation in its conditions is gone (B-08).
      'broadcast.stopped',
    ],
    recipientsRule: NOTIFICATION_RECIPIENTS_RULE.AUTOMATION_EDITORS,
    defaults: { EMAIL: true, IN_APP: false, WEB_PUSH: false },
    lockedChannels: [],
    offeredChannels: EMAIL_ONLY_CHANNELS,
  },
  {
    kind: 'contact_details_left',
    types: ['contact.details_left'],
    recipientsRule: NOTIFICATION_RECIPIENTS_RULE.AUTOMATION_EDITORS,
    defaults: { EMAIL: true, IN_APP: false, WEB_PUSH: false },
    lockedChannels: [],
    offeredChannels: EMAIL_ONLY_CHANNELS,
  },
  {
    kind: 'team_change',
    types: [
      'membership.invite_accepted',
      'membership.invite_declined',
      'membership.role_changed',
      'membership.removed',
    ],
    recipientsRule: NOTIFICATION_RECIPIENTS_RULE.MEMBERSHIP_MANAGERS_AND_MEMBER,
    defaults: { EMAIL: true, IN_APP: false, WEB_PUSH: false },
    lockedChannels: [],
    offeredChannels: EMAIL_ONLY_CHANNELS,
  },
  {
    kind: 'billing',
    types: [
      'billing.payment_failed',
      'billing.payment_succeeded',
      'subscription.updated',
      'billing.trial_ending',
      'billing.plan_choice_required',
    ],
    recipientsRule: NOTIFICATION_RECIPIENTS_RULE.BILLING_MANAGERS,
    defaults: { EMAIL: true, IN_APP: false, WEB_PUSH: false },
    lockedChannels: ['EMAIL'],
    offeredChannels: EMAIL_ONLY_CHANNELS,
  },
  {
    kind: 'weekly_summary',
    types: ['report.weekly_summary'],
    recipientsRule: NOTIFICATION_RECIPIENTS_RULE.EVERY_MEMBER,
    defaults: { EMAIL: true, IN_APP: false, WEB_PUSH: false },
    lockedChannels: [],
    offeredChannels: EMAIL_ONLY_CHANNELS,
  },
  {
    kind: 'broadcast_or_past_comments_done',
    types: ['broadcast.done', 'automation.backfill_done'],
    recipientsRule: NOTIFICATION_RECIPIENTS_RULE.STARTER_AND_BILLING_MANAGERS,
    defaults: { EMAIL: true, IN_APP: false, WEB_PUSH: false },
    lockedChannels: [],
    offeredChannels: EMAIL_ONLY_CHANNELS,
  },
  {
    // A new DM in the team inbox (feat-instagram-inbox CV10): by email, at most one per conversation
    // per 15-minute slot (feat-notifications-links-tags-and-inbox NT4, NT5).
    kind: 'instagram_conversation_new_message',
    types: ['instagram.conversation_new_message'],
    recipientsRule: NOTIFICATION_RECIPIENTS_RULE.CONVERSATION_HOLDER_OR_CONTACT_EDITORS,
    defaults: { EMAIL: true, IN_APP: false, WEB_PUSH: false },
    lockedChannels: [],
    offeredChannels: EMAIL_ONLY_CHANNELS,
  },
  {
    // A conversation waiting on the team with under 2 hours of Meta's window left (CV10).
    kind: 'instagram_conversation_window_closing',
    types: ['instagram.conversation_window_closing'],
    recipientsRule: NOTIFICATION_RECIPIENTS_RULE.CONVERSATION_HOLDER_OR_CONTACT_EDITORS,
    defaults: { EMAIL: true, IN_APP: false, WEB_PUSH: false },
    lockedChannels: [],
    offeredChannels: EMAIL_ONLY_CHANNELS,
  },
] as const satisfies readonly NotificationKindDefinition[];

/** A kind name of {@link NOTIFICATION_KINDS}. */
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]['kind'];

/** Every kind name of {@link NOTIFICATION_KINDS}, in the screen's order (the DTO's enum). */
export const NOTIFICATION_KIND_NAMES = NOTIFICATION_KINDS.map(
  (definition) => definition.kind,
) as unknown as readonly [NotificationKind, ...NotificationKind[]];

/**
 * Kind names that left {@link NOTIFICATION_KINDS} but a preferences save still accepts and ignores
 * for one release (change-flowdm-no-limits D32, NT1): an older settings screen may still send
 * `direct_message_limit`, so the entry is dropped before the save instead of answering `400`.
 * Release 2 removes this list, and the unknown-kind `400` refuses the name again.
 */
export const RETIRED_NOTIFICATION_KIND_NAMES = ['direct_message_limit'] as const;

/** A kind name of {@link RETIRED_NOTIFICATION_KIND_NAMES}. */
export type RetiredNotificationKind = (typeof RETIRED_NOTIFICATION_KIND_NAMES)[number];

/** The kind a notification type belongs to, or `undefined` for a type outside the grid. */
export function findNotificationKindForType(type: string): NotificationKindDefinition | undefined {
  return NOTIFICATION_KINDS.find((definition) =>
    (definition.types as readonly string[]).includes(type),
  );
}

/**
 * The effective value of one kind × channel for one person (feat-instagram-dm-sending UN10, UN11;
 * feat-notifications-links-tags-and-inbox NT1).
 *
 * @remarks
 * A channel the kind does not offer (`offeredChannels`) is always off, whatever a stored row says
 * (`isOffered: false`). A locked channel is always on. Otherwise the person's stored rows for the
 * kind's types decide — all of them must be on (they are written together; a stray `false` from an
 * older per-type write keeps the channel off) — and with no stored row the kind's default applies.
 * Both the preferences read and the check before each send use this one rule.
 */
export function resolveNotificationKindChannel({
  definition,
  channel,
  storedValues,
}: {
  definition: NotificationKindDefinition;
  channel: NotificationPreferenceChannel;
  storedValues: readonly boolean[];
}): { isEnabled: boolean; isDefault: boolean; isLocked: boolean; isOffered: boolean } {
  if (!definition.offeredChannels.includes(channel)) {
    return {
      isEnabled: false,
      isDefault: storedValues.length === 0,
      isLocked: false,
      isOffered: false,
    };
  }
  if (definition.lockedChannels.includes(channel)) {
    return {
      isEnabled: true,
      isDefault: storedValues.length === 0,
      isLocked: true,
      isOffered: true,
    };
  }
  if (storedValues.length === 0) {
    return {
      isEnabled: definition.defaults[channel],
      isDefault: true,
      isLocked: false,
      isOffered: true,
    };
  }
  return {
    isEnabled: storedValues.every(Boolean),
    isDefault: false,
    isLocked: false,
    isOffered: true,
  };
}

/** Minutes in one slot of {@link buildNotificationThrottleSlotKey} (NT5). */
export const NOTIFICATION_THROTTLE_SLOT_MINUTES = 15;

/**
 * The 15-minute slot a time falls in, as a dedupe-key part (feat-notifications-links-tags-and-inbox
 * NT5): the time floored to {@link NOTIFICATION_THROTTLE_SLOT_MINUTES}, as an ISO string.
 *
 * @remarks
 * An emitter that adds this slot to its dedupe key (the inbox's new-message notice:
 * `instagram-conversation-new-message:<conversation>:<slot>`) sends at most one notice per key per
 * slot — the key lock and the outbox key keep it once, with no new state. Two notices can still go
 * a few seconds apart across a slot edge.
 */
export function buildNotificationThrottleSlotKey(at: Date): string {
  const slotMilliseconds = NOTIFICATION_THROTTLE_SLOT_MINUTES * MILLISECONDS_PER_MINUTE;
  return new Date(Math.floor(at.getTime() / slotMilliseconds) * slotMilliseconds).toISOString();
}

/**
 * Maximum rows a single `markAllReadForUser` UPDATE touches before looping
 * (audit #39). Bounds the lock footprint and the RETURNING id set so a user with
 * a very large unread backlog cannot turn "mark all read" into one unbounded,
 * long-held write that blocks concurrent notification inserts for that user.
 */
export const NOTIFICATION_MARK_ALL_READ_BATCH_SIZE = 1000;
