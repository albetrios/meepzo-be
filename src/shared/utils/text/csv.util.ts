import { INTERNATIONAL_PHONE_NUMBER_PATTERN } from '@/shared/constants/record-fields.constants.js';
import { toText } from '@/shared/utils/validation/record-fields.util.js';

/** Cells a spreadsheet would run as a formula (CSV injection) — prefixed with `'` on export. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * {@link INTERNATIONAL_PHONE_NUMBER_PATTERN}, compiled once — a cell that is exactly a phone (`+` then
 * digits only) cannot hold a formula, so it is written as is (feat-audience AU-D31: a `'+34…` phone
 * breaks CRM imports).
 */
const INTERNATIONAL_PHONE_NUMBER = new RegExp(INTERNATIONAL_PHONE_NUMBER_PATTERN);

/**
 * A cell that is entirely a plain decimal — an optional `-`, digits, an optional `.` and digits
 * (`-12.5`, `-3`) — cannot hold a formula either, so it is written as is: a negative number custom
 * property stays a number in the spreadsheet (feat-audience AU-D36). Anchored, no flags: `-1+cmd` and
 * `-A1` are not plain decimals and are still defused.
 */
const PLAIN_DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * One CSV cell: arrays joined with `|`, objects as JSON, quoted when needed, formulas defused — a
 * strict phone (AU-D31) and a plain decimal (AU-D36) kept as is.
 */
function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = Array.isArray(value)
    ? value.map((item: unknown) => toText(item)).join('|')
    : toText(value);
  if (
    FORMULA_START.test(text) &&
    !INTERNATIONAL_PHONE_NUMBER.test(text) &&
    !PLAIN_DECIMAL.test(text)
  ) {
    text = `'${text}`;
  }
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** The header of rows without a fixed column list: the union of their keys, in first-seen order. */
function columnsOf(rows: readonly Record<string, unknown>[]): string[] {
  const columns: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) {
        seen.add(key);
        columns.push(key);
      }
    }
  }
  return columns;
}

/**
 * Rows as RFC 4180 CSV — the header is `columns` when given (in that order; a row's key outside it
 * is left out, a missing one is an empty cell — the contact export's fixed list, feat-audience CE5),
 * else the union of the rows' keys in first-seen order; cells that start like a formula are prefixed
 * with `'` so a spreadsheet shows them as text — except a cell that is exactly an international phone
 * number (`+` then 10–15 digits, AU-D31) or exactly a plain decimal (`-12.5`, `-3`, AU-D36), which
 * cannot run as a formula and is written as is.
 */
export function toCsv({
  rows,
  columns,
}: {
  rows: readonly Record<string, unknown>[];
  /** The fixed header, in order; absent = the rows' keys. */
  columns?: readonly string[] | undefined;
}): string {
  const header = columns ?? columnsOf(rows);
  const lines = [header.map(csvCell).join(',')];
  for (const row of rows) lines.push(header.map((column) => csvCell(row[column])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}
