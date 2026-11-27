import { describe, expect, it } from 'vitest';
import {
  validateEmptyInstagramConversationActionBody,
  validateInstagramConversationChangesQuery,
  validateListInstagramConversationsQuery,
  validateMarkInstagramConversationReadBody,
  validateUpdateInstagramConversationBody,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.validator.js';

const NOW = new Date('2026-11-27T09:00:00.000Z');

/** The `errors[].field` values of a thrown validation error. */
function fieldsOf(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    return ((error as { errors?: { field: string }[] }).errors ?? []).map((entry) => entry.field);
  }
  throw new Error('expected a validation error');
}

describe('instagram-conversation.validator', () => {
  describe('validateListInstagramConversationsQuery (route 155)', () => {
    it('reads the filters and turns the flags into booleans', () => {
      expect(
        validateListInstagramConversationsQuery({
          state: 'open',
          assignee: 'me',
          is_unread: 'true',
          is_window_closing: 'false',
          tag: 'vip',
          q: 'ja',
          limit: '10',
        }),
      ).toMatchObject({
        state: 'open',
        assignee: 'me',
        isUnread: true,
        isWindowClosing: false,
        tag: 'vip',
        q: 'ja',
        limit: 10,
      });
    });

    it('takes a member id as assignee and refuses anything else', () => {
      expect(
        validateListInstagramConversationsQuery({ assignee: 'mem_abcdefghij0123456789k' }).assignee,
      ).toBe('mem_abcdefghij0123456789k');
      expect(
        fieldsOf(() => validateListInstagramConversationsQuery({ assignee: 'usr_x' })),
      ).toEqual(['assignee']);
    });

    it('refuses a q outside 2–64, a bad state and an unknown parameter', () => {
      expect(fieldsOf(() => validateListInstagramConversationsQuery({ q: 'j' }))).toEqual(['q']);
      expect(
        fieldsOf(() => validateListInstagramConversationsQuery({ q: 'j'.repeat(65) })),
      ).toEqual(['q']);
      expect(
        fieldsOf(() => validateListInstagramConversationsQuery({ state: 'archived' })),
      ).toEqual(['state']);
      expect(() => validateListInstagramConversationsQuery({ sort: 'name' })).toThrow();
    });
  });

  it('requires since on route 157', () => {
    expect(validateInstagramConversationChangesQuery({ since: 'abc' })).toEqual({ since: 'abc' });
    expect(fieldsOf(() => validateInstagramConversationChangesQuery({}))).toEqual(['since']);
  });

  describe('validateUpdateInstagramConversationBody (route 159)', () => {
    it('reads a state, a member, a snooze within 30 days and expected_updated_at', () => {
      expect(
        validateUpdateInstagramConversationBody({
          data: {
            state: 'closed',
            taken_by_member_id: null,
            snoozed_until: '2026-11-28T09:00:00.000Z',
            expected_updated_at: '2026-11-27T08:00:00.000Z',
          },
          now: NOW,
        }),
      ).toEqual({
        state: 'closed',
        takenByMemberPublicId: null,
        snoozedUntil: new Date('2026-11-28T09:00:00.000Z'),
        expectedUpdatedAt: '2026-11-27T08:00:00.000Z',
      });
    });

    it('keeps null as a wake and undefined as unchanged', () => {
      expect(
        validateUpdateInstagramConversationBody({ data: { snoozed_until: null }, now: NOW })
          .snoozedUntil,
      ).toBeNull();
      expect(
        validateUpdateInstagramConversationBody({ data: { state: 'open' }, now: NOW }).snoozedUntil,
      ).toBeUndefined();
    });

    it('refuses a past or too-far snooze, an empty body and an unknown field', () => {
      for (const snoozedUntil of ['2026-11-27T08:59:59.000Z', '2026-12-27T09:00:01.000Z']) {
        expect(
          fieldsOf(() =>
            validateUpdateInstagramConversationBody({
              data: { snoozed_until: snoozedUntil },
              now: NOW,
            }),
          ),
        ).toEqual(['snoozed_until']);
      }
      expect(() => validateUpdateInstagramConversationBody({ data: {}, now: NOW })).toThrow();
      expect(() =>
        validateUpdateInstagramConversationBody({ data: { note: 'x' }, now: NOW }),
      ).toThrow();
    });
  });

  it('reads route 162’s optional message id and the empty action bodies', () => {
    expect(validateMarkInstagramConversationReadBody(undefined)).toEqual({
      upToMessagePublicId: undefined,
    });
    expect(
      validateMarkInstagramConversationReadBody({ up_to_message_id: 'igcm_abcdefghij0123456789k' }),
    ).toEqual({ upToMessagePublicId: 'igcm_abcdefghij0123456789k' });
    expect(
      fieldsOf(() => validateMarkInstagramConversationReadBody({ up_to_message_id: 'igcv_x' })),
    ).toEqual(['up_to_message_id']);
    expect(() => validateEmptyInstagramConversationActionBody(undefined)).not.toThrow();
    expect(() => validateEmptyInstagramConversationActionBody({ force: true })).toThrow();
  });
});
