/**
 * Display helpers for the UI. Pure and presentation-only: statuses and ARR come from the
 * backend engine; nothing here decides a status.
 */
import { ARR_EXPOSURE_LABEL, type PromiseStatus } from '../shared/contracts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The caption under every ARR figure: the part of ARR_EXPOSURE_LABEL after "ARR exposure: ". */
export const ARR_CAPTION = ARR_EXPOSURE_LABEL.replace(/^ARR exposure:\s*/, '');

/** $410K, $1.25M, $900. */
export function formatUsdCompact(amount: number): string {
  const abs = Math.abs(amount);
  if (abs >= 1_000_000) return `$${trim(amount / 1_000_000)}M`;
  if (abs >= 1_000) return `$${trim(amount / 1_000)}K`;
  return `$${Math.round(amount)}`;
}

function trim(n: number): string {
  return Number(n.toFixed(2)).toString();
}

/** "2027-01-30" -> "30 Jan 2027". Leaves anything unexpected unchanged. */
export function formatDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!m) return isoDate;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** ISO timestamp -> "21 Dec 2026, 16:22 UTC". */
export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${formatDate(d.toISOString())}, ${hh}:${mm} UTC`;
}

/** Whole UTC calendar days from a to b. */
export function daysBetween(a: string, b: string): number {
  const toMs = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`);
  return Math.round((toMs(b) - toMs(a)) / 86_400_000);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${Math.abs(n) === 1 ? one : many}`;
}

/**
 * Delivery line for the panel header.
 * "Epic due 4 Feb 2027, 5 days after the earliest promise (30 Jan 2027)" when slipped past it.
 */
export function deliveryLine(dueDate: string | null, promisedDates: readonly string[]): string {
  if (!dueDate) return 'No delivery date set on the epic';
  const earliest = [...promisedDates].sort()[0];
  if (earliest && dueDate > earliest) {
    return `Epic due ${formatDate(dueDate)}, ${plural(daysBetween(earliest, dueDate), 'day')} after the earliest promise (${formatDate(earliest)})`;
  }
  return `Epic due ${formatDate(dueDate)}`;
}

export type LozengeAppearance = 'success' | 'default' | 'moved' | 'removed';

export const STATUS_APPEARANCE: Record<PromiseStatus, LozengeAppearance> = {
  KEPT: 'success',
  ON_TRACK: 'default',
  AT_RISK: 'moved',
  BROKEN: 'removed',
};

export const STATUS_LABEL: Record<PromiseStatus, string> = {
  KEPT: 'Kept',
  ON_TRACK: 'On track',
  AT_RISK: 'At risk',
  BROKEN: 'Broken',
};

/** Ledger order: Broken, At risk, On track, Kept. */
export const STATUS_RANK: Record<PromiseStatus, number> = {
  BROKEN: 0,
  AT_RISK: 1,
  ON_TRACK: 2,
  KEPT: 3,
};

export function isAffected(status: PromiseStatus): boolean {
  return status === 'AT_RISK' || status === 'BROKEN';
}

/** Sort by status rank, then promised date, then customer name. */
export function compareByStatusThenDate<
  T extends { status: PromiseStatus; promisedDate: string; customerName?: string },
>(a: T, b: T): number {
  return (
    STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
    a.promisedDate.localeCompare(b.promisedDate) ||
    (a.customerName ?? '').localeCompare(b.customerName ?? '')
  );
}
