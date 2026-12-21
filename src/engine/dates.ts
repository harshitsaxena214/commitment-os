/**
 * UTC calendar-day helpers for the status engine. Pure, no time zones other than UTC.
 * An IsoDate is "YYYY-MM-DD".
 */
import type { IsoDate } from '../shared/contracts';

const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written as YYYY-MM-DD. */
export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== 'string') return false;
  const m = ISO_DATE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === value;
}

function toUtcMs(date: IsoDate): number {
  const m = ISO_DATE.exec(date);
  if (!m) throw new Error(`Not a YYYY-MM-DD date: ${date}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** The UTC calendar date of an instant. */
export function utcDateOf(instant: Date): IsoDate {
  return instant.toISOString().slice(0, 10);
}

/** UTC calendar date of an ISO timestamp such as Jira's "2027-01-28T17:05:00.000+0000". */
export function utcDateOfTimestamp(timestamp: string): IsoDate | null {
  // Jira writes offsets as +0000; Date needs +00:00.
  const normalised = timestamp.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const d = new Date(normalised);
  return Number.isNaN(d.getTime()) ? null : utcDateOf(d);
}

/** Whole calendar days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

/** "4 Feb", or "4 Feb 2028" when `withYear` is set. */
export function formatDay(date: IsoDate, withYear = false): string {
  const m = ISO_DATE.exec(date);
  if (!m) return date;
  const label = `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`;
  return withYear ? `${label} ${m[1]}` : label;
}

/** Format two dates for one sentence: years are shown only when they differ. */
export function formatPair(a: IsoDate, b: IsoDate): [string, string] {
  const withYear = a.slice(0, 4) !== b.slice(0, 4);
  return [formatDay(a, withYear), formatDay(b, withYear)];
}

export function pluralDays(n: number): string {
  return `${n} ${Math.abs(n) === 1 ? 'day' : 'days'}`;
}
