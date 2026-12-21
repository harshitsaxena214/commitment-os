/**
 * Pure conversions between Forge SQL rows (snake_case, JSON-normalised strings) and contract types.
 *
 * Forge SQL returns DATE as "YYYY-MM-DD" and DATETIME as "YYYY-MM-DD HH:MM:SS[.fff]" strings.
 * We store every timestamp in UTC.
 */
import type {
  Customer,
  CustomerPromise,
  PromiseEvent,
  PromiseEventType,
  PromiseStatus,
} from '../shared/contracts';

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

/** ISO 8601 timestamp -> DATETIME(3) literal in UTC, e.g. "2026-12-21 09:30:00.000". */
export function toDbDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid timestamp: ${iso}`);
  return d.toISOString().replace('T', ' ').replace('Z', '');
}

export function toDbDateTimeOrNull(iso: string | null | undefined): string | null {
  return iso === null || iso === undefined ? null : toDbDateTime(iso);
}

/** DATETIME string from Forge SQL -> ISO 8601 UTC timestamp. */
export function fromDbDateTime(value: string): string {
  const d = new Date(`${value.trim().replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid DATETIME from database: ${value}`);
  return d.toISOString();
}

export function fromDbDateTimeOrNull(value: string | null | undefined): string | null {
  return value === null || value === undefined ? null : fromDbDateTime(value);
}

/** DATE string from Forge SQL -> "YYYY-MM-DD" (defensive: drops any time part). */
export function fromDbDateOrNull(value: string | null | undefined): string | null {
  return value === null || value === undefined ? null : value.slice(0, 10);
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export interface CustomerRow {
  id: string;
  name: string;
  arr_usd: number;
  owner_label: string;
  owner_account_id: string | null;
  confluence_page_id: string | null;
  confluence_page_url: string | null;
  created_at: string;
}

export interface PromiseRow {
  id: string;
  customer_id: string;
  epic_key: string;
  epic_id: string;
  description: string;
  promised_date: string;
  source_url: string | null;
  status: PromiseStatus;
  status_reason: string;
  last_evaluated_at: string | null;
  customer_informed_at: string | null;
  created_at: string;
}

export interface PromiseEventRow {
  id: string;
  promise_id: string;
  type: PromiseEventType;
  old_status: PromiseStatus | null;
  new_status: PromiseStatus | null;
  old_due_date: string | null;
  new_due_date: string | null;
  slip_days: number | null;
  note: string | null;
  created_at: string;
}

export function rowToCustomer(r: CustomerRow): Customer {
  return {
    id: r.id,
    name: r.name,
    arrUsd: Number(r.arr_usd),
    ownerLabel: r.owner_label,
    ownerAccountId: r.owner_account_id,
    confluencePageId: r.confluence_page_id,
    confluencePageUrl: r.confluence_page_url,
    createdAt: fromDbDateTime(r.created_at),
  };
}

export function rowToPromise(r: PromiseRow): CustomerPromise {
  return {
    id: r.id,
    customerId: r.customer_id,
    epicKey: r.epic_key,
    epicId: r.epic_id,
    description: r.description,
    promisedDate: r.promised_date.slice(0, 10),
    sourceUrl: r.source_url,
    status: r.status,
    statusReason: r.status_reason,
    lastEvaluatedAt: fromDbDateTimeOrNull(r.last_evaluated_at),
    customerInformedAt: fromDbDateTimeOrNull(r.customer_informed_at),
    createdAt: fromDbDateTime(r.created_at),
  };
}

export function rowToEvent(r: PromiseEventRow): PromiseEvent {
  return {
    id: r.id,
    promiseId: r.promise_id,
    type: r.type,
    oldStatus: r.old_status,
    newStatus: r.new_status,
    oldDueDate: fromDbDateOrNull(r.old_due_date),
    newDueDate: fromDbDateOrNull(r.new_due_date),
    slipDays: r.slip_days === null ? null : Number(r.slip_days),
    note: r.note,
    createdAt: fromDbDateTime(r.created_at),
  };
}
