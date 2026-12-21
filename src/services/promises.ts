/**
 * Promise workflows shared by resolvers, triggers and Rovo actions.
 * Status always comes from the engine; this layer only reads Jira, calls the engine and persists.
 */
import { randomUUID } from 'node:crypto';
import type {
  Customer,
  CustomerPromise,
  EpicSnapshot,
  IsoDate,
  PromiseEvent,
  PromiseStatus,
  PromiseWithCustomer,
  Settings,
  StatusResult,
} from '../shared/contracts';
import { deletedEpicResult, evaluatePromise } from '../engine/status';
import { daysBetween, formatPair } from '../engine/dates';
import { fetchEpicSnapshot, type JiraPrincipal } from '../jira/epic';
import * as customersDb from '../db/customers';
import * as eventsDb from '../db/events';
import * as promisesDb from '../db/promises';
import * as settingsDb from '../db/settings';
import { ValidationError, validatePromisePatch, validateRegisterPromise } from './validation';

export { ValidationError };
export class NotFoundError extends Error {}

export function newEvent(
  promiseId: string,
  type: PromiseEvent['type'],
  createdAt: string,
  fields: Partial<Omit<PromiseEvent, 'id' | 'promiseId' | 'type' | 'createdAt'>> = {},
): PromiseEvent {
  return {
    id: randomUUID(),
    promiseId,
    type,
    oldStatus: null,
    newStatus: null,
    oldDueDate: null,
    newDueDate: null,
    slipDays: null,
    note: null,
    createdAt,
    ...fields,
  };
}

function evaluate(
  promise: CustomerPromise,
  epic: EpicSnapshot | null,
  settings: Settings,
  now: Date,
): StatusResult {
  return epic ? evaluatePromise(promise, epic, settings, now) : deletedEpicResult(promise.epicKey);
}

/**
 * Re-evaluate one stored promise against a fresh epic snapshot and persist the outcome:
 * - SLIPPED / RECOVERED when the epic due date moved since we last recorded it;
 * - STATUS_CHANGED when the status changed;
 * - always refresh status_reason and last_evaluated_at.
 */
export async function reevaluatePromise(
  promise: CustomerPromise,
  epic: EpicSnapshot | null,
  settings: Settings,
  now: Date = new Date(),
): Promise<CustomerPromise> {
  const nowIso = now.toISOString();
  const result = evaluate(promise, epic, settings, now);

  if (epic) {
    const previousDue = await eventsDb.lastKnownDueDate(promise.id);
    if (previousDue !== epic.dueDate && (previousDue !== null || epic.dueDate !== null)) {
      const slipDays =
        previousDue !== null && epic.dueDate !== null ? daysBetween(previousDue, epic.dueDate) : null;
      const type = slipDays !== null && slipDays < 0 ? 'RECOVERED' : 'SLIPPED';
      await eventsDb.insertEvent(
        newEvent(promise.id, type, nowIso, {
          oldDueDate: previousDue,
          newDueDate: epic.dueDate,
          slipDays,
          note: dueDateChangeNote(previousDue, epic.dueDate),
        }),
      );
    }
  }

  if (result.status !== promise.status) {
    await eventsDb.insertEvent(
      newEvent(promise.id, 'STATUS_CHANGED', nowIso, {
        oldStatus: promise.status,
        newStatus: result.status,
        newDueDate: epic?.dueDate ?? null,
        note: result.reason,
      }),
    );
  }

  await promisesDb.updatePromiseStatus(
    promise.id,
    result.status,
    result.reason,
    nowIso,
    epic?.id ?? promise.epicId,
  );
  return {
    ...promise,
    status: result.status,
    statusReason: result.reason,
    lastEvaluatedAt: nowIso,
    epicId: epic?.id ?? promise.epicId,
  };
}

function dueDateChangeNote(from: IsoDate | null, to: IsoDate | null): string {
  if (from && to) {
    const [a, b] = formatPair(from, to);
    return `Epic due date moved from ${a} to ${b}`;
  }
  if (to) return 'Epic due date was set';
  return 'Epic due date was removed';
}

export interface RefreshedEpic {
  /** Null only when the epic is confirmed deleted (the app itself cannot see it). */
  epic: EpicSnapshot | null;
  promises: PromiseWithCustomer[];
  /** Status of each promise before this refresh, by promise id. */
  previousStatus: Map<string, PromiseStatus>;
}

export interface RefreshOptions {
  /** Leave KEPT promises untouched (daily job). */
  skipKept?: boolean;
}

/**
 * Read the epic from Jira, re-evaluate every promise on it, and join customers.
 *
 * Deletion is decided as the app: if a user cannot see the epic but the app can, this throws
 * NotFoundError and changes nothing, so a permissions gap never breaks a promise.
 */
export async function refreshEpic(
  epicKey: string,
  as: JiraPrincipal,
  now: Date = new Date(),
  options: RefreshOptions = {},
): Promise<RefreshedEpic> {
  const [fetched, stored, settings, customers] = await Promise.all([
    fetchEpicSnapshot(epicKey, as),
    promisesDb.listPromisesForEpic(epicKey),
    settingsDb.getSettings(),
    customersDb.listCustomers(),
  ]);
  let epic = fetched;
  if (!epic && as === 'user') {
    const visibleToApp = await fetchEpicSnapshot(epicKey, 'app');
    if (visibleToApp) throw new NotFoundError(`Epic ${epicKey} is not visible to you`);
    epic = null; // confirmed deleted
  }
  const byId = new Map(customers.map((c) => [c.id, c]));
  const previousStatus = new Map(stored.map((p) => [p.id, p.status]));
  const promises: PromiseWithCustomer[] = [];
  for (const p of stored) {
    const updated =
      options.skipKept && p.status === 'KEPT' ? p : await reevaluatePromise(p, epic, settings, now);
    const customer = byId.get(p.customerId);
    if (customer) promises.push({ ...updated, customer });
  }
  return { epic, promises, previousStatus };
}

export interface ReevaluateAllResult {
  epics: number;
  promises: number;
  statusChanges: number;
  failedEpics: string[];
}

/**
 * Re-evaluate stored promises, one Jira read per distinct epic. The daily scheduled trigger
 * calls this as the app with skipKept, so time-based breaks appear without touching KEPT
 * promises. An epic that fails to load is skipped and reported, so one bad epic never blocks
 * the rest.
 */
export async function reevaluateAllPromises(
  as: JiraPrincipal,
  now: Date = new Date(),
  options: RefreshOptions = {},
): Promise<ReevaluateAllResult> {
  const stored = await promisesDb.listAllPromises();
  const candidates = options.skipKept ? stored.filter((p) => p.status !== 'KEPT') : stored;
  const epicKeys = [...new Set(candidates.map((p) => p.epicKey))];
  const result: ReevaluateAllResult = { epics: 0, promises: 0, statusChanges: 0, failedEpics: [] };
  for (const key of epicKeys) {
    try {
      const { promises, previousStatus } = await refreshEpic(key, as, now, options);
      const evaluated = promises.filter((p) => !(options.skipKept && previousStatus.get(p.id) === 'KEPT'));
      result.epics += 1;
      result.promises += evaluated.length;
      result.statusChanges += evaluated.filter((p) => previousStatus.get(p.id) !== p.status).length;
    } catch (error) {
      console.error(`reevaluateAllPromises: ${key} failed:`, (error as Error).message);
      result.failedEpics.push(key);
    }
  }
  return result;
}

export interface RegisterPromiseInput {
  customerId: unknown;
  epicKey: unknown;
  description: unknown;
  promisedDate: unknown;
  sourceUrl?: unknown;
}

/**
 * Validate, read the epic, evaluate the status, store the promise and its CREATED event.
 * The stored row already carries the engine's status (never a placeholder).
 */
export async function registerPromise(
  input: RegisterPromiseInput,
  as: JiraPrincipal,
  now: Date = new Date(),
): Promise<{ promise: CustomerPromise; customer: Customer; epic: EpicSnapshot }> {
  const valid = validateRegisterPromise(input);

  const customer = await customersDb.getCustomer(valid.customerId);
  if (!customer) throw new ValidationError('customerId must be an existing customer');

  const epic = await fetchEpicSnapshot(valid.epicKey, as);
  if (!epic) throw new NotFoundError(`Epic ${valid.epicKey} was not found or is not visible to you`);

  const settings = await settingsDb.getSettings();
  const nowIso = now.toISOString();
  const result = evaluatePromise({ promisedDate: valid.promisedDate }, epic, settings, now);

  const promise: CustomerPromise = {
    id: randomUUID(),
    customerId: customer.id,
    epicKey: epic.key,
    epicId: epic.id,
    description: valid.description,
    promisedDate: valid.promisedDate,
    sourceUrl: valid.sourceUrl,
    status: result.status,
    statusReason: result.reason,
    lastEvaluatedAt: nowIso,
    customerInformedAt: null,
    createdAt: nowIso,
  };
  await promisesDb.insertPromise(promise);
  await eventsDb.insertEvent(
    newEvent(promise.id, 'CREATED', nowIso, {
      newStatus: result.status,
      newDueDate: epic.dueDate,
      note: result.reason,
    }),
  );
  return { promise, customer, epic };
}

export interface UpdatePromiseInput {
  id: string;
  description?: unknown;
  promisedDate?: unknown;
  sourceUrl?: unknown;
  customerInformedAt?: unknown;
}

export async function updatePromise(
  input: UpdatePromiseInput,
  as: JiraPrincipal,
  now: Date = new Date(),
): Promise<CustomerPromise> {
  const existing = await promisesDb.getPromise(input.id);
  if (!existing) throw new NotFoundError('Promise not found');
  const patch = validatePromisePatch(input);

  const updated: CustomerPromise = { ...existing, ...patch };
  await promisesDb.updatePromiseDetails(updated);

  const nowIso = now.toISOString();
  if (patch.customerInformedAt && patch.customerInformedAt !== existing.customerInformedAt) {
    await eventsDb.insertEvent(
      newEvent(existing.id, 'CUSTOMER_INFORMED', nowIso, {
        note: 'Account owner marked the customer as informed',
      }),
    );
  }

  if (patch.promisedDate !== undefined && patch.promisedDate !== existing.promisedDate) {
    const [epic, settings] = await Promise.all([
      fetchEpicSnapshot(existing.epicKey, as),
      settingsDb.getSettings(),
    ]);
    return reevaluatePromise(updated, epic, settings, now);
  }
  return updated;
}

export async function deletePromise(id: string): Promise<boolean> {
  const existing = await promisesDb.getPromise(id);
  if (!existing) return false;
  await eventsDb.deleteEventsForPromise(id);
  await promisesDb.deletePromise(id);
  return true;
}

/**
 * Mark every promise of one customer on one epic as informed, recording one CUSTOMER_INFORMED
 * event per promise with the given note. Used by the Rovo action after the user confirms.
 */
export async function markCustomerInformed(
  epicKey: string,
  customerId: string,
  note: string,
  now: Date = new Date(),
): Promise<CustomerPromise[]> {
  const promises = (await promisesDb.listPromisesForEpic(epicKey)).filter((p) => p.customerId === customerId);
  const nowIso = now.toISOString();
  const updated: CustomerPromise[] = [];
  for (const p of promises) {
    const next: CustomerPromise = { ...p, customerInformedAt: nowIso };
    await promisesDb.updatePromiseDetails(next);
    await eventsDb.insertEvent(newEvent(p.id, 'CUSTOMER_INFORMED', nowIso, { note }));
    updated.push(next);
  }
  return updated;
}
