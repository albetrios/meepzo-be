import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import enErrors from '@/shared/locales/en/errors.json' with { type: 'json' };
import { publicIdPlaceholderFor } from '@/shared/utils/identity/public-id.util.js';
import { validateCreateSegmentBody } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.validator.js';
import {
  segmentAutomationPublicIds,
  segmentClickedLinkPublicIds,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.repository.js';
import type { SegmentConditions } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.dto.js';

const ACCOUNT_ID = publicIdPlaceholderFor('channelAccount');
const AUTOMATION_ID = publicIdPlaceholderFor('automation');
const BROADCAST_ID = publicIdPlaceholderFor('broadcast');

/** The create body with one condition. */
function createBody(condition: unknown): unknown {
  return {
    channel_account_id: ACCOUNT_ID,
    name: 'Clicked',
    conditions: { op: 'and', items: [condition] },
  };
}

/** The `errors[]` items (field and English message) a refused parse names. */
function refusedItems(parse: () => unknown): { field: string; message: string }[] {
  try {
    parse();
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    return ((error as ValidationError).errors ?? []).map((item) => ({
      field: item.field,
      message: String(item.message ?? ''),
    }));
  }
  throw new Error('expected a ValidationError');
}

/**
 * The `clicked_link` condition's shape (feat-notifications-links-tags-and-inbox routes-final § 5,
 * BT1, § 5.9): `clicked` · `not_clicked`, at most one of `automation_id` / `broadcast_id`,
 * `within_days` 1–90; and the tree's ids the services resolve (BT2).
 */
describe('broadcast-segment validator — clicked_link', () => {
  it.each([
    ['clicked, any link, the default window', { field: 'clicked_link', state: 'clicked' }],
    [
      'not_clicked of one automation',
      { field: 'clicked_link', state: 'not_clicked', automation_id: AUTOMATION_ID },
    ],
    [
      'clicked of one broadcast within 1 day',
      { field: 'clicked_link', state: 'clicked', broadcast_id: BROADCAST_ID, within_days: 1 },
    ],
    [
      'not_clicked within 90 days',
      { field: 'clicked_link', state: 'not_clicked', within_days: 90 },
    ],
  ])('accepts %s', (_label, condition) => {
    const parsed = validateCreateSegmentBody(createBody(condition));
    expect(parsed.conditions.items[0]).toEqual(condition);
  });

  it('refuses both automation_id and broadcast_id on conditions (400, § 5.9)', () => {
    const items = refusedItems(() =>
      validateCreateSegmentBody(
        createBody({
          field: 'clicked_link',
          state: 'clicked',
          automation_id: AUTOMATION_ID,
          broadcast_id: BROADCAST_ID,
        }),
      ),
    );
    expect(items.map((item) => item.field)).toEqual(['conditions']);
    // The DTO carries the translation key; the error handler translates it (be-i18n-message-guard).
    expect(items[0]?.message).toBe('errors:validation.segmentClickedLinkOneSource');
    expect(enErrors.validation.segmentClickedLinkOneSource).toBe(
      'Send automation_id or broadcast_id with clicked_link, not both',
    );
  });

  it.each([
    ['within_days 0', { field: 'clicked_link', state: 'clicked', within_days: 0 }],
    ['within_days 91', { field: 'clicked_link', state: 'clicked', within_days: 91 }],
    ['a fractional within_days', { field: 'clicked_link', state: 'clicked', within_days: 1.5 }],
    ['an unknown state', { field: 'clicked_link', state: 'opened' }],
    ['no state', { field: 'clicked_link' }],
    [
      'a malformed broadcast id',
      { field: 'clicked_link', state: 'clicked', broadcast_id: 'brd_nope' },
    ],
    [
      'an automation id in broadcast_id',
      { field: 'clicked_link', state: 'clicked', broadcast_id: AUTOMATION_ID },
    ],
    ['an unknown key', { field: 'clicked_link', state: 'clicked', days: 7 }],
  ])('refuses %s (400)', (_label, condition) => {
    expect(() => validateCreateSegmentBody(createBody(condition))).toThrow(ValidationError);
  });

  it('names the clicked_link automation among the automations, and its broadcasts apart (BT2)', () => {
    const otherAutomationId = AUTOMATION_ID.replace(/.$/, 'z');
    const conditions: SegmentConditions = {
      op: 'or',
      items: [
        { field: 'automation', automation_id: AUTOMATION_ID, state: 'started' },
        {
          op: 'and',
          items: [
            { field: 'clicked_link', state: 'clicked', automation_id: otherAutomationId },
            { field: 'clicked_link', state: 'not_clicked', broadcast_id: BROADCAST_ID },
            { field: 'clicked_link', state: 'clicked' },
          ],
        },
      ],
    };
    expect(segmentAutomationPublicIds(conditions)).toEqual([AUTOMATION_ID, otherAutomationId]);
    expect(segmentClickedLinkPublicIds(conditions)).toEqual({
      automationPublicIds: [otherAutomationId],
      broadcastPublicIds: [BROADCAST_ID],
    });
  });
});
