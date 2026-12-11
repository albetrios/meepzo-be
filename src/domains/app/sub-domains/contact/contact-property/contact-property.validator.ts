import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import {
  CONTACT_PROPERTY_NUMBER_ABSOLUTE_LIMIT,
  CONTACT_PROPERTY_NUMBER_MAX_DECIMALS,
  CONTACT_PROPERTY_TEXT_MAX_LENGTH,
  type ContactPropertyType,
} from './contact-property.constants.js';
import {
  createContactPropertyBodyDto,
  listContactPropertiesQueryDto,
  updateContactPropertyBodyDto,
} from './contact-property.dto.js';
import type {
  ContactPropertyCreateInput,
  ContactPropertyOption,
  ContactPropertyUpdateInput,
  ContactPropertyValueReading,
} from './contact-property.types.js';

/** A calendar date as text: `YYYY-MM-DD`. */
const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Days in each month of a common year. */
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/** Whether `year` is a Gregorian leap year. */
function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Whether `text` is a real calendar date `YYYY-MM-DD` (CP6): year 0001–9999, month 01–12, a day the
 * month has (`2026-02-30` is not one; `2028-02-29` is). Pure arithmetic — no clock, no time zone.
 *
 * @remarks
 * Failure modes: none — `false` is the answer. Side effects: none. Notes: shared by the value check
 * and the `date` condition's `value`, `from` and `to`.
 */
export function isCalendarDate(text: string): boolean {
  const match = CALENDAR_DATE_PATTERN.exec(text);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const monthDays = month === 2 && isLeapYear(year) ? 29 : (DAYS_IN_MONTH[month - 1] ?? 0);
  return day <= monthDays;
}

/** How many decimals a finite number has, as JSON wrote it (`1.25` → 2, `1e-5` → 5). */
function decimalPlaces(value: number): number {
  const [mantissa = '', exponentText] = String(value).toLowerCase().split('e');
  const fraction = mantissa.split('.')[1] ?? '';
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  return Math.max(0, fraction.length - exponent);
}

/**
 * Whether `value` fits a `number` property (CP6): a finite JSON number, at most 4 decimals, an
 * absolute value below 10^14 — what `numeric(18,4)` holds without rounding.
 *
 * @remarks
 * Failure modes: none — `false` is the answer. Side effects: none.
 */
export function isContactPropertyNumber(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Math.abs(value) < CONTACT_PROPERTY_NUMBER_ABSOLUTE_LIMIT &&
    decimalPlaces(value) <= CONTACT_PROPERTY_NUMBER_MAX_DECIMALS
  );
}

/**
 * Checks one value against its property's definition (CP6, CT16) — the contact `PATCH`'s check and
 * the `property` condition's: `text` 1–500 characters after trim (stored trimmed); `number` a finite
 * number with at most 4 decimals and an absolute value below 10^14; `yes_no` a boolean; `date` a
 * real calendar date `YYYY-MM-DD`; `one_of` one of the property's option values.
 *
 * @remarks
 * Failure modes: none — a value that does not fit answers `isValid: false` with the message key of
 * the rule it broke; `null` never fits (the `PATCH` reads `null` as "clear" before it calls this).
 * Side effects: none.
 */
export function readContactPropertyValue({
  propertyType,
  options,
  value,
}: {
  propertyType: ContactPropertyType;
  /** The property's options — read for `one_of` only. */
  options: readonly ContactPropertyOption[] | null;
  value: unknown;
}): ContactPropertyValueReading {
  switch (propertyType) {
    case 'text':
      return readTextValue(value);
    case 'number':
      return isContactPropertyNumber(value)
        ? { isValid: true, value }
        : { isValid: false, messageKey: 'errors:validation.contactPropertyValueNumber' };
    case 'yes_no':
      return typeof value === 'boolean'
        ? { isValid: true, value }
        : { isValid: false, messageKey: 'errors:validation.contactPropertyValueYesNo' };
    case 'date':
      return readDateValue(value);
    case 'one_of':
      return readOneOfValue({ options, value });
  }
}

/** A `text` value: 1–500 characters after trim, stored trimmed. */
function readTextValue(value: unknown): ContactPropertyValueReading {
  const text = typeof value === 'string' ? value.trim() : '';
  // Characters as `varchar(500)` counts them — code points, not UTF-16 units.
  const characters = Array.from(text).length;
  if (characters >= 1 && characters <= CONTACT_PROPERTY_TEXT_MAX_LENGTH) {
    return { isValid: true, value: text };
  }
  return {
    isValid: false,
    messageKey: 'errors:validation.contactPropertyValueText',
    messageParams: { max: CONTACT_PROPERTY_TEXT_MAX_LENGTH },
  };
}

/** A `date` value: a real calendar date `YYYY-MM-DD`. */
function readDateValue(value: unknown): ContactPropertyValueReading {
  return typeof value === 'string' && isCalendarDate(value)
    ? { isValid: true, value }
    : { isValid: false, messageKey: 'errors:validation.contactPropertyValueDate' };
}

/** A `one_of` value: one of the property's option values. */
function readOneOfValue({
  options,
  value,
}: {
  options: readonly ContactPropertyOption[] | null;
  value: unknown;
}): ContactPropertyValueReading {
  return typeof value === 'string' && (options ?? []).some((option) => option.value === value)
    ? { isValid: true, value }
    : { isValid: false, messageKey: 'errors:validation.contactPropertyValueOption' };
}

/**
 * Parses RC-1's query with the strict {@link listContactPropertiesQueryDto}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a missing or malformed `channel_account_id` or an
 * unknown parameter.
 */
export function validateListContactPropertiesQuery(data: unknown): {
  channelAccountPublicId: string;
} {
  const parsed = parseWithSchema({ schema: listContactPropertiesQueryDto, data });
  return { channelAccountPublicId: parsed.channel_account_id };
}

/**
 * Parses RC-2's body with the strict {@link createContactPropertyBodyDto}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a key outside its pattern, a reserved one or one that
 * reads as a secret — an exact name the idempotency cache refuses (`file_url`, `download_url`, …) or
 * one holding a secret fragment (`api_key`, `session_id`, …; AU-D36), a label empty or over 50
 * characters after trim, an unknown type, options missing for `one_of` or sent for another type,
 * outside 1–50, a value outside its pattern, a repeated value or label, or an unknown field.
 */
export function validateCreateContactPropertyBody(data: unknown): ContactPropertyCreateInput {
  const parsed = parseWithSchema({ schema: createContactPropertyBodyDto, data });
  return {
    channelAccountPublicId: parsed.channel_account_id,
    key: parsed.key,
    label: parsed.label,
    type: parsed.type,
    options: parsed.options ?? null,
  };
}

/**
 * Parses RC-4's body with the strict {@link updateContactPropertyBodyDto}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on an empty body, a bad label or options list, a
 * malformed `expected_updated_at`, or any other field — `key` and `type` included (both are fixed).
 */
export function validateUpdateContactPropertyBody(data: unknown): ContactPropertyUpdateInput {
  const parsed = parseWithSchema({ schema: updateContactPropertyBodyDto, data });
  return {
    label: parsed.label,
    options: parsed.options,
    expectedUpdatedAt: parsed.expected_updated_at,
  };
}
