import { describe, expect, it } from 'vitest';
import {
  buildNotificationThrottleSlotKey,
  findNotificationKindForType,
  NOTIFICATION_KINDS,
  NOTIFICATION_THROTTLE_SLOT_MINUTES,
  resolveNotificationKindChannel,
} from '@/shared/constants/notification.constants.js';

/**
 * The kinds' channels (feat-notifications-links-tags-and-inbox NT1, NT4, NT5): the eight kinds are
 * email only and email on by default, a not-offered channel reads off whatever is stored, and the
 * inbox notice's 15-minute slot.
 */
describe('notification kinds — offered channels and defaults (NT1, NT4)', () => {
  it('the eight kinds offer email only, with email on by default', () => {
    expect(NOTIFICATION_KINDS).toHaveLength(8);
    for (const definition of NOTIFICATION_KINDS) {
      expect(definition.offeredChannels).toEqual(['EMAIL']);
      expect(definition.defaults.EMAIL).toBe(true);
    }
  });

  it('a type in no kind (security.alert, system.*, webhook.delivery_failed) stays outside the grid', () => {
    expect(findNotificationKindForType('security.alert')).toBeUndefined();
    expect(findNotificationKindForType('system.welcome')).toBeUndefined();
    expect(findNotificationKindForType('webhook.delivery_failed')).toBeUndefined();
  });

  it('a not-offered channel reads off and not offered, even with a stored row on', () => {
    const definition = findNotificationKindForType('broadcast.done')!;
    expect(
      resolveNotificationKindChannel({ definition, channel: 'IN_APP', storedValues: [true, true] }),
    ).toEqual({ isEnabled: false, isDefault: false, isLocked: false, isOffered: false });
    expect(
      resolveNotificationKindChannel({ definition, channel: 'WEB_PUSH', storedValues: [] }),
    ).toEqual({ isEnabled: false, isDefault: true, isLocked: false, isOffered: false });
  });

  it('an offered channel keeps the stored-row rule: a stored off wins over the new default', () => {
    const definition = findNotificationKindForType('instagram.conversation_new_message')!;
    expect(
      resolveNotificationKindChannel({ definition, channel: 'EMAIL', storedValues: [] }),
    ).toEqual({ isEnabled: true, isDefault: true, isLocked: false, isOffered: true });
    expect(
      resolveNotificationKindChannel({ definition, channel: 'EMAIL', storedValues: [false] }),
    ).toEqual({ isEnabled: false, isDefault: false, isLocked: false, isOffered: true });
  });

  it('billing email stays locked on and offered', () => {
    const definition = findNotificationKindForType('billing.payment_failed')!;
    expect(
      resolveNotificationKindChannel({ definition, channel: 'EMAIL', storedValues: [false] }),
    ).toEqual({ isEnabled: true, isDefault: false, isLocked: true, isOffered: true });
  });
});

describe('buildNotificationThrottleSlotKey (NT5)', () => {
  it('floors a time to its 15-minute slot', () => {
    expect(NOTIFICATION_THROTTLE_SLOT_MINUTES).toBe(15);
    expect(buildNotificationThrottleSlotKey(new Date('2026-12-11T10:00:00.000Z'))).toBe(
      '2026-12-11T10:00:00.000Z',
    );
    expect(buildNotificationThrottleSlotKey(new Date('2026-12-11T10:14:59.999Z'))).toBe(
      '2026-12-11T10:00:00.000Z',
    );
    expect(buildNotificationThrottleSlotKey(new Date('2026-12-11T10:15:00.000Z'))).toBe(
      '2026-12-11T10:15:00.000Z',
    );
  });

  it('two messages in one slot share the key; the next slot gets a new one', () => {
    const first = buildNotificationThrottleSlotKey(new Date('2026-12-11T10:31:00.000Z'));
    const second = buildNotificationThrottleSlotKey(new Date('2026-12-11T10:44:30.000Z'));
    const next = buildNotificationThrottleSlotKey(new Date('2026-12-11T10:45:01.000Z'));
    expect(first).toBe(second);
    expect(next).not.toBe(first);
  });
});
