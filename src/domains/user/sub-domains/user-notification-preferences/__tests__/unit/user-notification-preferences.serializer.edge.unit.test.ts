import { describe, expect, it } from 'vitest';
import { serializeNotificationPreferences } from '@/domains/user/sub-domains/user-notification-preferences/user-notification-preferences.serializer.js';

function channelOf(
  output: ReturnType<typeof serializeNotificationPreferences>,
  kind: string,
  channel: string,
) {
  return output.kinds
    .find((entry) => entry.kind === kind)
    ?.channels.find((entry) => entry.channel === channel);
}

describe('serializeNotificationPreferences (route 135, UN9, UN10)', () => {
  it('answers the nine kinds in the screen order, each with EMAIL, IN_APP, WEB_PUSH', () => {
    const output = serializeNotificationPreferences([]);
    expect(output.kinds.map((entry) => entry.kind)).toEqual([
      'automation_problem',
      'direct_message_limit',
      'contact_details_left',
      'team_change',
      'billing',
      'weekly_summary',
      'broadcast_or_past_comments_done',
      'instagram_conversation_new_message',
      'instagram_conversation_window_closing',
    ]);
    for (const entry of output.kinds) {
      expect(entry.channels.map((channel) => channel.channel)).toEqual([
        'EMAIL',
        'IN_APP',
        'WEB_PUSH',
      ]);
    }
  });

  it('with no rows answers the defaults: email on for all nine kinds (NT4), billing email locked, in-app and push off and not offered (NT1, NT3)', () => {
    const output = serializeNotificationPreferences([]);
    expect(channelOf(output, 'contact_details_left', 'EMAIL')).toEqual({
      channel: 'EMAIL',
      is_enabled: true,
      is_default: true,
      is_locked: false,
      is_offered: true,
    });
    for (const entry of output.kinds) {
      expect(channelOf(output, entry.kind, 'EMAIL')?.is_enabled).toBe(true);
      for (const channel of ['IN_APP', 'WEB_PUSH']) {
        expect(channelOf(output, entry.kind, channel)).toEqual({
          channel,
          is_enabled: false,
          is_default: true,
          is_locked: false,
          is_offered: false,
        });
      }
    }
    expect(channelOf(output, 'billing', 'EMAIL')).toEqual({
      channel: 'EMAIL',
      is_enabled: true,
      is_default: true,
      is_locked: true,
      is_offered: true,
    });
  });

  it('a stored IN_APP row on still reads off and not offered (NT1)', () => {
    const output = serializeNotificationPreferences([
      { notification_type: 'broadcast.done', channel: 'IN_APP', is_enabled: true },
      { notification_type: 'automation.backfill_done', channel: 'IN_APP', is_enabled: true },
    ]);
    expect(channelOf(output, 'broadcast_or_past_comments_done', 'IN_APP')).toEqual({
      channel: 'IN_APP',
      is_enabled: false,
      is_default: false,
      is_locked: false,
      is_offered: false,
    });
  });

  it('a person who switched the inbox email off keeps it off (stored row wins over the new default)', () => {
    const output = serializeNotificationPreferences([
      {
        notification_type: 'instagram.conversation_new_message',
        channel: 'EMAIL',
        is_enabled: false,
      },
    ]);
    expect(channelOf(output, 'instagram_conversation_new_message', 'EMAIL')).toMatchObject({
      is_enabled: false,
      is_default: false,
    });
  });

  it('a stored row replaces the default; billing email stays on whatever a row says', () => {
    const output = serializeNotificationPreferences([
      { notification_type: 'contact.details_left', channel: 'EMAIL', is_enabled: true },
      { notification_type: 'billing.payment_failed', channel: 'EMAIL', is_enabled: false },
    ]);
    expect(channelOf(output, 'contact_details_left', 'EMAIL')).toMatchObject({
      is_enabled: true,
      is_default: false,
    });
    expect(channelOf(output, 'billing', 'EMAIL')).toMatchObject({
      is_enabled: true,
      is_locked: true,
    });
  });

  it('a kind is on only while every stored row of its types is on', () => {
    const output = serializeNotificationPreferences([
      { notification_type: 'broadcast.done', channel: 'EMAIL', is_enabled: true },
      { notification_type: 'automation.backfill_done', channel: 'EMAIL', is_enabled: false },
    ]);
    expect(channelOf(output, 'broadcast_or_past_comments_done', 'EMAIL')?.is_enabled).toBe(false);
  });

  it('ignores rows of a type in no kind and of SMS, and never exposes a row id', () => {
    const output = serializeNotificationPreferences([
      { notification_type: 'security.alert', channel: 'EMAIL', is_enabled: false },
      { notification_type: 'broadcast.done', channel: 'SMS', is_enabled: true },
    ]);
    expect(JSON.stringify(output)).not.toContain('security.alert');
    expect(JSON.stringify(output)).not.toContain('"id"');
  });
});
