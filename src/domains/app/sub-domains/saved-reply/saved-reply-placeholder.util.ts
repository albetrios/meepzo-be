import { fillInstagramName } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.js';

/** `{first_name}` as a saved reply writes it (SR6). */
const FIRST_NAME_PLACEHOLDER = /\{first_name\}/g;

/** `{username}` as a saved reply writes it (SR6). */
const USERNAME_PLACEHOLDER = /\{username\}/g;

/** The first word of a full name, or `null` when there is none. */
export function firstNameOf(fullName: string | null): string | null {
  const first = fullName?.trim().split(/\s+/)[0] ?? '';
  return first.length > 0 ? first : null;
}

/**
 * Fills a saved reply's `{first_name}` (her first name, else her username) and `{username}` (her
 * username) — routes-final § 3 SR6, through the composer's `{name}` filler, so an empty value is
 * left out with the space or punctuation around it tidied and a long value is cut to fit `maxBytes`.
 *
 * @remarks
 * Pure. Each placeholder kind is filled in turn as the composer's `{name}`: a text that already
 * holds a literal `{name}` gets it filled with her first name too (the composer's own placeholder).
 */
export function fillSavedReplyPlaceholders({
  text,
  fullName,
  username,
  maxBytes,
}: {
  text: string;
  fullName: string | null;
  username: string | null;
  maxBytes: number;
}): string {
  const withFirstName = fillInstagramName({
    text: text.replace(FIRST_NAME_PLACEHOLDER, '{name}'),
    name: firstNameOf(fullName) ?? username,
    limit: { maxBytes },
  });
  return fillInstagramName({
    text: withFirstName.replace(USERNAME_PLACEHOLDER, '{name}'),
    name: username,
    limit: { maxBytes },
  });
}
