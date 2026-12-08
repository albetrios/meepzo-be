import { describe, expect, it } from 'vitest';
import {
  fillSavedReplyPlaceholders,
  firstNameOf,
} from '@/domains/app/sub-domains/saved-reply/saved-reply-placeholder.util.js';

/**
 * A saved reply's placeholders (feat-instagram-inbox routes-final § 3 SR6): `{first_name}` her first
 * name, else her username; `{username}` her username; an empty value left out with the text tidied;
 * a long name cut to fit the byte cap.
 */
describe('fillSavedReplyPlaceholders', () => {
  it('fills her first name and username', () => {
    expect(
      fillSavedReplyPlaceholders({
        text: 'Hi {first_name}! (@{username})',
        fullName: 'Jane Doe',
        username: 'jane.doe',
        maxBytes: 1000,
      }),
    ).toBe('Hi Jane! (@jane.doe)');
  });

  it('uses her username for {first_name} when she has no name', () => {
    expect(
      fillSavedReplyPlaceholders({
        text: 'Hi {first_name}!',
        fullName: null,
        username: 'jane.doe',
        maxBytes: 1000,
      }),
    ).toBe('Hi jane.doe!');
  });

  it('leaves a placeholder out when she has neither, tidying the space around it', () => {
    expect(
      fillSavedReplyPlaceholders({
        text: 'Hi {first_name}, thanks!',
        fullName: null,
        username: null,
        maxBytes: 1000,
      }),
    ).toBe('Hi, thanks!');
  });

  it('cuts a long name so the filled text stays within the byte cap', () => {
    const filled = fillSavedReplyPlaceholders({
      text: `${'a'.repeat(990)} {first_name}`,
      fullName: 'Bartholomew Longname',
      username: null,
      maxBytes: 1000,
    });
    expect(Buffer.byteLength(filled, 'utf8')).toBeLessThanOrEqual(1000);
  });

  it('keeps a text without placeholders as it is', () => {
    expect(
      fillSavedReplyPlaceholders({
        text: 'We ship in 2 days.',
        fullName: 'Jane Doe',
        username: 'jane.doe',
        maxBytes: 1000,
      }),
    ).toBe('We ship in 2 days.');
  });

  it('reads the first word of a full name', () => {
    expect(firstNameOf('  Jane   Doe ')).toBe('Jane');
    expect(firstNameOf('')).toBeNull();
    expect(firstNameOf(null)).toBeNull();
  });
});
