import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import englishErrors from '@/shared/locales/en/errors.json' with { type: 'json' };
import spanishErrors from '@/shared/locales/es/errors.json' with { type: 'json' };
import { IDEMPOTENCY_SECRET_RESPONSE_FIELD_NAMES } from '@/shared/utils/idempotency/idempotency-fingerprint.util.js';
import { isSecretKey } from '@/shared/utils/security/sensitive-redaction.util.js';
import {
  CONTACT_PROPERTY_OPTIONS_MAX_COUNT,
  CONTACT_PROPERTY_RESERVED_KEYS,
  CONTACT_PROPERTY_TEXT_MAX_LENGTH,
} from '@/domains/app/sub-domains/contact/contact-property/contact-property.constants.js';
import { createContactPropertyBodyDto } from '@/domains/app/sub-domains/contact/contact-property/contact-property.dto.js';
import {
  isCalendarDate,
  isContactPropertyNumber,
  readContactPropertyValue,
  validateCreateContactPropertyBody,
  validateListContactPropertiesQuery,
  validateUpdateContactPropertyBody,
} from '@/domains/app/sub-domains/contact/contact-property/contact-property.validator.js';

/** The `errors[].field` values of a refused parse. */
function fieldsOf(parse: () => unknown): string[] {
  try {
    parse();
  } catch (error) {
    if (error instanceof ValidationError) return (error.errors ?? []).map((entry) => entry.field);
    throw error;
  }
  throw new Error('expected a ValidationError');
}

const CHANNEL_ACCOUNT_ID = 'cha_a1b2c3d4e5f6g7h8i9j0k';

const OPTIONS = [
  { value: 'gold', label: 'Gold' },
  { value: 'silver', label: 'Silver' },
];

/** A valid create body, any field overridden. */
function createBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    channel_account_id: CHANNEL_ACCOUNT_ID,
    key: 'shoe_size',
    label: 'Shoe size',
    type: 'number',
    ...overrides,
  };
}

/**
 * The contact property's parsing and value check (feat-audience routes-final § 1.B, CP2–CP6, CP9,
 * CPC2): the key's pattern, the reserved export columns and no key that reads as a secret — an
 * exact name the idempotency cache refuses or one holding a secret fragment (AU-D36),
 * the label trimmed to 1–50, the five types, the options exactly for `one_of` (1–50, each value and each label once), the strict change
 * body (`key` and `type` fixed), and each type's value rule — the one check the contact `PATCH` and
 * the `property` condition share.
 */
describe('contact-property validator', () => {
  describe('isCalendarDate', () => {
    it('accepts a real calendar date, leap days included', () => {
      expect(isCalendarDate('2026-12-09')).toBe(true);
      expect(isCalendarDate('2028-02-29')).toBe(true);
      expect(isCalendarDate('2000-02-29')).toBe(true);
      expect(isCalendarDate('0001-01-01')).toBe(true);
    });

    it('refuses a day the month lacks, a bad month, year 0 and any other shape', () => {
      expect(isCalendarDate('2026-02-29')).toBe(false);
      expect(isCalendarDate('1900-02-29')).toBe(false);
      expect(isCalendarDate('2026-04-31')).toBe(false);
      expect(isCalendarDate('2026-13-01')).toBe(false);
      expect(isCalendarDate('2026-00-10')).toBe(false);
      expect(isCalendarDate('0000-01-01')).toBe(false);
      expect(isCalendarDate('2026-1-09')).toBe(false);
      expect(isCalendarDate('2026-12-09T00:00:00Z')).toBe(false);
      expect(isCalendarDate('')).toBe(false);
    });
  });

  describe('isContactPropertyNumber', () => {
    it('accepts a finite number with at most 4 decimals below 10^14', () => {
      expect(isContactPropertyNumber(42)).toBe(true);
      expect(isContactPropertyNumber(-12.3456)).toBe(true);
      expect(isContactPropertyNumber(0)).toBe(true);
      expect(isContactPropertyNumber(99_999_999_999_999)).toBe(true);
    });

    it('refuses 5 decimals, 10^14, a non-finite number and text', () => {
      expect(isContactPropertyNumber(1.23456)).toBe(false);
      expect(isContactPropertyNumber(1e-5)).toBe(false);
      expect(isContactPropertyNumber(1e14)).toBe(false);
      expect(isContactPropertyNumber(-1e14)).toBe(false);
      expect(isContactPropertyNumber(Number.NaN)).toBe(false);
      expect(isContactPropertyNumber(Number.POSITIVE_INFINITY)).toBe(false);
      expect(isContactPropertyNumber('42')).toBe(false);
    });
  });

  describe('readContactPropertyValue', () => {
    it('trims a text value and counts characters, not UTF-16 units', () => {
      expect(
        readContactPropertyValue({ propertyType: 'text', options: null, value: '  Red  ' }),
      ).toEqual({ isValid: true, value: 'Red' });
      const atCap = '😀'.repeat(CONTACT_PROPERTY_TEXT_MAX_LENGTH);
      expect(
        readContactPropertyValue({ propertyType: 'text', options: null, value: atCap }).isValid,
      ).toBe(true);
      expect(
        readContactPropertyValue({ propertyType: 'text', options: null, value: `${atCap}a` }),
      ).toEqual({
        isValid: false,
        messageKey: 'errors:validation.contactPropertyValueText',
        messageParams: { max: CONTACT_PROPERTY_TEXT_MAX_LENGTH },
      });
      expect(
        readContactPropertyValue({ propertyType: 'text', options: null, value: '   ' }).isValid,
      ).toBe(false);
      expect(
        readContactPropertyValue({ propertyType: 'text', options: null, value: 7 }).isValid,
      ).toBe(false);
    });

    it('keeps a number, a boolean and a calendar date as sent', () => {
      expect(
        readContactPropertyValue({ propertyType: 'number', options: null, value: 42.5 }),
      ).toEqual({ isValid: true, value: 42.5 });
      expect(
        readContactPropertyValue({ propertyType: 'yes_no', options: null, value: false }),
      ).toEqual({ isValid: true, value: false });
      expect(
        readContactPropertyValue({ propertyType: 'date', options: null, value: '1994-05-17' }),
      ).toEqual({ isValid: true, value: '1994-05-17' });
    });

    it('refuses each type a value of another shape with its own message key', () => {
      expect(
        readContactPropertyValue({ propertyType: 'number', options: null, value: '42' }),
      ).toEqual({ isValid: false, messageKey: 'errors:validation.contactPropertyValueNumber' });
      expect(
        readContactPropertyValue({ propertyType: 'yes_no', options: null, value: 'yes' }),
      ).toEqual({ isValid: false, messageKey: 'errors:validation.contactPropertyValueYesNo' });
      expect(
        readContactPropertyValue({ propertyType: 'date', options: null, value: '2026-02-30' }),
      ).toEqual({ isValid: false, messageKey: 'errors:validation.contactPropertyValueDate' });
    });

    it('takes a one_of value only from its options, by value', () => {
      expect(
        readContactPropertyValue({ propertyType: 'one_of', options: OPTIONS, value: 'gold' }),
      ).toEqual({ isValid: true, value: 'gold' });
      expect(
        readContactPropertyValue({ propertyType: 'one_of', options: OPTIONS, value: 'Gold' }),
      ).toEqual({ isValid: false, messageKey: 'errors:validation.contactPropertyValueOption' });
      expect(
        readContactPropertyValue({ propertyType: 'one_of', options: null, value: 'gold' }).isValid,
      ).toBe(false);
    });

    it('never accepts null — the PATCH reads null as clear before it asks', () => {
      for (const propertyType of ['text', 'number', 'yes_no', 'date', 'one_of'] as const) {
        expect(
          readContactPropertyValue({ propertyType, options: OPTIONS, value: null }).isValid,
        ).toBe(false);
      }
    });
  });

  describe('validateListContactPropertiesQuery', () => {
    it('reads the account and refuses a missing, malformed or unknown parameter', () => {
      expect(
        validateListContactPropertiesQuery({ channel_account_id: CHANNEL_ACCOUNT_ID }),
      ).toEqual({ channelAccountPublicId: CHANNEL_ACCOUNT_ID });
      expect(fieldsOf(() => validateListContactPropertiesQuery({}))).toContain(
        'channel_account_id',
      );
      expect(
        fieldsOf(() => validateListContactPropertiesQuery({ channel_account_id: 'cha_short' })),
      ).toContain('channel_account_id');
      expect(() =>
        validateListContactPropertiesQuery({ channel_account_id: CHANNEL_ACCOUNT_ID, page: 2 }),
      ).toThrow(ValidationError);
    });
  });

  describe('validateCreateContactPropertyBody', () => {
    it('reads a property, trimming the label, with no options unless one_of', () => {
      expect(validateCreateContactPropertyBody(createBody({ label: '  Shoe size  ' }))).toEqual({
        channelAccountPublicId: CHANNEL_ACCOUNT_ID,
        key: 'shoe_size',
        label: 'Shoe size',
        type: 'number',
        options: null,
      });
      expect(
        validateCreateContactPropertyBody(
          createBody({ key: 'plan', label: 'Plan', type: 'one_of', options: OPTIONS }),
        ).options,
      ).toEqual(OPTIONS);
    });

    it('refuses a key outside its pattern (CP2)', () => {
      for (const key of ['Shoe', '1size', '_size', 'shoe-size', '', 'a'.repeat(41)]) {
        expect(fieldsOf(() => validateCreateContactPropertyBody(createBody({ key })))).toContain(
          'key',
        );
      }
      expect(
        validateCreateContactPropertyBody(createBody({ key: `a${'b'.repeat(39)}` })).key,
      ).toHaveLength(40);
    });

    it("refuses every one of the export's fixed columns as a key (CP2)", () => {
      for (const key of CONTACT_PROPERTY_RESERVED_KEYS) {
        expect(fieldsOf(() => validateCreateContactPropertyBody(createBody({ key })))).toContain(
          'key',
        );
      }
    });

    // The key is a JSON key of the contact PATCH answer, which the idempotency cache will not keep
    // when a key reads as a secret — an exact name it refuses (file_url, download_url) or one holding
    // a secret fragment (AU-D36).
    it('refuses a key that reads as a secret at key with its own message, and takes a near miss (CP2)', () => {
      for (const key of [
        'api_key',
        'session_id',
        'coupon_secret',
        'discount_token',
        'jwt',
        'file_url',
        'download_url',
      ]) {
        expect(fieldsOf(() => validateCreateContactPropertyBody(createBody({ key })))).toEqual([
          'key',
        ]);
        expect(
          createContactPropertyBodyDto
            .safeParse(createBody({ key }))
            .error?.issues.map((issue) => ({
              path: issue.path.map(String).join('.'),
              message: issue.message,
            })),
        ).toEqual([{ path: 'key', message: 'errors:validation.contactPropertyKeySecret' }]);
      }
      for (const key of ['discount_code', 'file_urls', 'download']) {
        expect(validateCreateContactPropertyBody(createBody({ key })).key).toBe(key);
      }
    });

    // The message names the exact field names the cache refuses that hold no secret fragment, so a
    // person told "reads like a secret" for file_url sees why (AU-D36).
    it('names in its message every exact name the cache refuses that holds no secret fragment (CP2)', () => {
      const exactNamesOnly = [...IDEMPOTENCY_SECRET_RESPONSE_FIELD_NAMES].filter(
        (name) => !isSecretKey(name),
      );
      expect(exactNamesOnly).toEqual(
        expect.arrayContaining(['download_url', 'upload_url', 'file_url', 'recovery_codes']),
      );
      for (const name of exactNamesOnly) {
        expect(englishErrors.validation.contactPropertyKeySecret).toContain(name);
        expect(spanishErrors.validation.contactPropertyKeySecret).toContain(name);
      }
    });

    it('refuses an empty or too-long label and an unknown type (CP3, CP4)', () => {
      expect(
        fieldsOf(() => validateCreateContactPropertyBody(createBody({ label: '   ' }))),
      ).toContain('label');
      expect(
        fieldsOf(() => validateCreateContactPropertyBody(createBody({ label: 'x'.repeat(51) }))),
      ).toContain('label');
      expect(
        fieldsOf(() => validateCreateContactPropertyBody(createBody({ type: 'list' }))),
      ).toContain('type');
    });

    it('needs options for one_of and refuses them for every other type (CP5)', () => {
      expect(
        fieldsOf(() => validateCreateContactPropertyBody(createBody({ type: 'one_of' }))),
      ).toContain('options');
      expect(
        fieldsOf(() => validateCreateContactPropertyBody(createBody({ options: OPTIONS }))),
      ).toContain('options');
    });

    it('refuses 0 or 51 options, a bad value, a repeated value and a label repeated in any case (CP5)', () => {
      const oneOf = (options: unknown) =>
        fieldsOf(() =>
          validateCreateContactPropertyBody(createBody({ key: 'plan', type: 'one_of', options })),
        );
      expect(oneOf([])).toContain('options');
      expect(
        oneOf(
          Array.from({ length: CONTACT_PROPERTY_OPTIONS_MAX_COUNT + 1 }, (_, index) => ({
            value: `option_${index}`,
            label: `Option ${index}`,
          })),
        ),
      ).toContain('options');
      expect(oneOf([{ value: 'Gold', label: 'Gold' }])).toContain('options');
      expect(oneOf([{ value: 'a'.repeat(41), label: 'Long' }])).toContain('options');
      expect(
        oneOf([
          { value: 'gold', label: 'Gold' },
          { value: 'gold', label: 'Golden' },
        ]),
      ).toContain('options');
      expect(
        oneOf([
          { value: 'gold', label: 'Gold' },
          { value: 'golden', label: 'GOLD' },
        ]),
      ).toContain('options');
    });

    it('refuses an unknown field', () => {
      expect(() =>
        validateCreateContactPropertyBody(createBody({ description: 'Their shoe size' })),
      ).toThrow(ValidationError);
    });
  });

  describe('validateUpdateContactPropertyBody', () => {
    it('reads a label, a full option list and expected_updated_at', () => {
      expect(
        validateUpdateContactPropertyBody({
          label: ' Tier ',
          options: OPTIONS,
          expected_updated_at: '2026-12-09T09:00:00.000Z',
        }),
      ).toEqual({ label: 'Tier', options: OPTIONS, expectedUpdatedAt: '2026-12-09T09:00:00.000Z' });
    });

    it('needs at least one of label and options', () => {
      expect(() => validateUpdateContactPropertyBody({})).toThrow(ValidationError);
      expect(() =>
        validateUpdateContactPropertyBody({ expected_updated_at: '2026-12-09T09:00:00.000Z' }),
      ).toThrow(ValidationError);
    });

    it('refuses key and type — both are fixed (CP2, CP4)', () => {
      expect(() => validateUpdateContactPropertyBody({ label: 'Size', key: 'size' })).toThrow(
        ValidationError,
      );
      expect(() => validateUpdateContactPropertyBody({ label: 'Size', type: 'text' })).toThrow(
        ValidationError,
      );
    });

    it('refuses a malformed expected_updated_at and a bad option list', () => {
      expect(
        fieldsOf(() =>
          validateUpdateContactPropertyBody({ label: 'Size', expected_updated_at: 'yesterday' }),
        ),
      ).toContain('expected_updated_at');
      expect(fieldsOf(() => validateUpdateContactPropertyBody({ options: [] }))).toContain(
        'options',
      );
    });
  });
});
