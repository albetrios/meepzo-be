import { describe, expect, it } from 'vitest';
import englishCommon from '@/shared/locales/en/common.json' with { type: 'json' };
import spanishCommon from '@/shared/locales/es/common.json' with { type: 'json' };
import englishErrors from '@/shared/locales/en/errors.json' with { type: 'json' };
import spanishErrors from '@/shared/locales/es/errors.json' with { type: 'json' };
import {
  NOTIFICATION_KINDS,
  type NotificationType,
} from '@/shared/constants/notification.constants.js';

/**
 * The copy keys each type of the eight kinds is sent with, as its emitters name them
 * (`common:notifications.<key>Title` / `…Message`). A new emitter of a kind's type adds its key
 * here, so the email it sends has copy in every language (feat-notifications-links-tags-and-inbox
 * NT7).
 */
const COPY_KEYS_BY_TYPE: Readonly<Partial<Record<NotificationType, readonly string[]>>> = {
  'automation.stopped': [
    'automationStopped',
    'missedCommentsFound',
    'metaAppRemovedConnectionActive',
    'ownerProblemBlocked',
    'ownerProblemConnectionStopped',
    'ownerProblemMessageAccessOff',
    'ownerProblemPlanEnded',
    'ownerProblemPlanSwitchOff',
    'ownerProblemLongStop',
  ],
  'instagram.reconnect_required': [
    'instagramReconnectRequired',
    'instagramAccountSetupFailed',
    'instagramMessagesWebhookMissing',
    'metaAppRemovedConnectionRevoked',
  ],
  'automation.delivery_failing': ['healthDeliveryFailing'],
  'automation.delivery_stopped': ['healthDeliveryStopped'],
  'automation.post_unavailable': ['healthPostUnavailable'],
  'instagram.token_expiring': ['healthTokenExpiring'],
  'instagram.permission_missing': ['healthPermissionMissing'],
  'instagram.insights_refused': ['healthInsightsRefused'],
  'instagram.webhooks_silent': ['healthWebhooksSilent'],
  'instagram.conversation_routing': ['healthConversationRouting'],
  'broadcast.stopped': ['broadcastStopped'],
  'contact.details_left': ['contactDetailsLeft'],
  'membership.invite_accepted': ['invitationAccepted'],
  'membership.invite_declined': ['invitationDeclined'],
  'membership.role_changed': ['membershipRoleChanged'],
  'membership.removed': ['membershipRemoved'],
  'billing.payment_failed': ['billingPaymentFailed'],
  'subscription.updated': ['planMovedDownQuestionStepsOff'],
  'billing.plan_choice_required': ['billingPlanChoiceRequired'],
  'report.weekly_summary': ['weeklySummary'],
  'broadcast.done': ['broadcastDone'],
  'automation.backfill_done': ['automationBackfillDone'],
  'instagram.conversation_new_message': [
    'instagramConversationNewMessage',
    'instagramConversationNewMessageUnnamed',
  ],
  'instagram.conversation_window_closing': [
    'instagramConversationWindowClosing',
    'instagramConversationWindowClosingUnnamed',
  ],
};

/**
 * Types of the eight kinds with no copy of their own to check: no emitter sends them
 * (`billing.payment_succeeded`), or B1 deletes them (`direct_message_limit`'s
 * `billing.usage_threshold`, `billing.trial_ending` — routes-final § 4 NT7).
 */
const TYPES_WITHOUT_COPY: ReadonlySet<NotificationType> = new Set([
  'billing.payment_succeeded',
  'billing.usage_threshold',
  'billing.trial_ending',
]);

const LOCALES = [
  { language: 'en', notifications: englishCommon.notifications as Record<string, string> },
  { language: 'es', notifications: spanishCommon.notifications as Record<string, string> },
];

/** Whether a locale has the key itself or its plural forms (`_one` / `_other`). */
function hasCopy(notifications: Record<string, string>, key: string): boolean {
  return (
    typeof notifications[key] === 'string' ||
    (typeof notifications[`${key}_one`] === 'string' &&
      typeof notifications[`${key}_other`] === 'string')
  );
}

describe('the eight kinds’ copy (feat-notifications-links-tags-and-inbox NT7)', () => {
  const kindTypes = NOTIFICATION_KINDS.flatMap((definition) => [...definition.types]);

  it('every type of the eight kinds is either mapped to its copy keys or listed as having none', () => {
    const unaccounted = kindTypes.filter(
      (type) => COPY_KEYS_BY_TYPE[type] === undefined && !TYPES_WITHOUT_COPY.has(type),
    );
    expect(unaccounted).toEqual([]);
  });

  it.each(
    LOCALES.flatMap(({ language, notifications }) =>
      Object.entries(COPY_KEYS_BY_TYPE).flatMap(([type, keys]) =>
        (keys ?? []).map((key) => ({ language, notifications, type, key })),
      ),
    ),
  )('$language has the title and message of $key ($type)', ({ notifications, key }) => {
    expect(hasCopy(notifications, `${key}Title`)).toBe(true);
    expect(hasCopy(notifications, `${key}Message`)).toBe(true);
  });

  it('the not-offered refusal has its message in en and es (NT2)', () => {
    expect(typeof englishErrors.notificationChannelNotOffered).toBe('string');
    expect(typeof spanishErrors.notificationChannelNotOffered).toBe('string');
  });
});
