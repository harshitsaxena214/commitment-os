/**
 * Resolver handlers, one per name in the shared contract (src/shared/contracts.ts).
 *
 * Handlers never throw to the UI: every failure is returned as a ResolverResult error and logged.
 * Jira reads in resolvers run as the current user, so users only see epics they can browse.
 */
import { randomUUID } from 'node:crypto';
import type { Handlers } from '@forge/resolver';
import type {
  Customer,
  LedgerRow,
  PromiseStatus,
  ResolverDefinitions,
  ResolverError,
  ResolverResult,
} from '../shared/contracts';
import { buildImpactSummary, computeArrExposure } from '../engine/impact';
import { normaliseIssueKey } from '../jira/parse';
import { currentUserIsJiraAdmin } from '../jira/permissions';
import * as customersDb from '../db/customers';
import * as eventsDb from '../db/events';
import * as promisesDb from '../db/promises';
import * as settingsDb from '../db/settings';
import {
  NotFoundError,
  deletePromise,
  refreshEpic,
  registerPromise,
  updatePromise,
} from '../services/promises';
import { ValidationError, validateCustomer, validateSettings } from '../services/validation';

class ForbiddenError extends Error {}

function ok<T>(data: T): ResolverResult<T> {
  return { ok: true, data };
}

function fail<T>(code: ResolverError['code'], message: string): ResolverResult<T> {
  return { ok: false, error: { code, message } };
}

/** Run a handler body and turn thrown errors into a typed failure. */
async function guarded<T>(name: string, body: () => Promise<T>): Promise<ResolverResult<T>> {
  try {
    return ok(await body());
  } catch (error) {
    if (error instanceof ValidationError) return fail('VALIDATION', error.message);
    if (error instanceof NotFoundError) return fail('NOT_FOUND', error.message);
    if (error instanceof ForbiddenError) return fail('FORBIDDEN', error.message);
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Resolver ${name} failed:`, message);
    return fail('INTERNAL', `Something went wrong in ${name}. Check the app logs.`);
  }
}

async function requireAdmin(): Promise<void> {
  if (!(await currentUserIsJiraAdmin())) {
    throw new ForbiddenError('Only Jira administrators can do this');
  }
}

function requireEpicKey(value: unknown): string {
  const key = normaliseIssueKey(value);
  if (!key) throw new ValidationError('epicKey must be a Jira issue key such as SSO-1');
  return key;
}

function emptyTotals(): Record<PromiseStatus, number> {
  return { KEPT: 0, ON_TRACK: 0, AT_RISK: 0, BROKEN: 0 };
}

export const handlers: Handlers<ResolverDefinitions> = {
  getImpactForEpic: ({ payload }) =>
    guarded('getImpactForEpic', async () => {
      const epicKey = requireEpicKey(payload?.epicKey);
      const { epic, promises } = await refreshEpic(epicKey, 'user');
      if (!epic) throw new NotFoundError(`Epic ${epicKey} was not found or is not visible to you`);
      const events = await eventsDb.listEventsForEpic(epic.key);
      return buildImpactSummary({ epic, promises, events, contextSource: 'jira-rest' });
    }),

  listLedger: ({ payload }) =>
    guarded('listLedger', async () => {
      const filters = payload?.filters ?? {};
      const [stored, customers] = await Promise.all([
        promisesDb.listAllPromises(),
        customersDb.listCustomers(),
      ]);
      const customerById = new Map(customers.map((c) => [c.id, c]));

      // Refresh each distinct epic once (re-evaluates its promises against live Jira data).
      const epicKeys = [...new Set(stored.map((p) => p.epicKey))];
      const refreshed = await Promise.all(
        epicKeys.map(async (key) => {
          try {
            return [key, await refreshEpic(key, 'user')] as const;
          } catch (error) {
            console.warn(`listLedger: could not refresh ${key}:`, (error as Error).message);
            return [key, null] as const;
          }
        }),
      );
      const byEpic = new Map(refreshed);

      const rows: Array<LedgerRow & { customer: Customer }> = [];
      for (const p of stored) {
        const refreshedEpic = byEpic.get(p.epicKey) ?? null;
        const current = refreshedEpic?.promises.find((x) => x.id === p.id) ?? p;
        const customer = customerById.get(p.customerId);
        if (!customer) continue;
        const epic = refreshedEpic?.epic ?? null;
        rows.push({
          customer,
          promiseId: current.id,
          customerId: customer.id,
          customerName: customer.name,
          customerArrUsd: customer.arrUsd,
          ownerLabel: customer.ownerLabel,
          epicKey: current.epicKey,
          epicSummary: epic?.summary ?? null,
          epicDueDate: epic?.dueDate ?? null,
          epicUrl: epic?.url ?? null,
          description: current.description,
          promisedDate: current.promisedDate,
          status: current.status,
          statusReason: current.statusReason,
          customerInformedAt: current.customerInformedAt,
          lastEvaluatedAt: current.lastEvaluatedAt,
        });
      }

      const search = filters.search?.trim().toLowerCase();
      const filtered = rows.filter(
        (r) =>
          (!filters.statuses?.length || filters.statuses.includes(r.status)) &&
          (!filters.customerId || r.customerId === filters.customerId) &&
          (!filters.epicKey || r.epicKey === filters.epicKey.toUpperCase()) &&
          (!search ||
            r.customerName.toLowerCase().includes(search) ||
            r.epicKey.toLowerCase().includes(search) ||
            r.description.toLowerCase().includes(search)),
      );

      const totals = emptyTotals();
      for (const r of filtered) totals[r.status] += 1;
      return {
        rows: filtered.map(({ customer: _customer, ...row }) => row),
        totals,
        arrExposureUsd: computeArrExposure(filtered),
      };
    }),

  registerPromise: ({ payload }) =>
    guarded('registerPromise', async () => {
      if (!payload) throw new ValidationError('Promise details are required');
      const { promise } = await registerPromise(payload, 'user');
      return promise;
    }),

  updatePromise: ({ payload }) =>
    guarded('updatePromise', async () => {
      if (!payload || typeof payload.id !== 'string') throw new ValidationError('id is required');
      return updatePromise(payload, 'user');
    }),

  deletePromise: ({ payload }) =>
    guarded('deletePromise', async () => {
      if (!payload || typeof payload.id !== 'string') throw new ValidationError('id is required');
      const deleted = await deletePromise(payload.id);
      if (!deleted) throw new NotFoundError('Promise not found');
      return { id: payload.id, deleted };
    }),

  listCustomers: () => guarded('listCustomers', () => customersDb.listCustomers()),

  upsertCustomer: ({ payload }) =>
    guarded('upsertCustomer', async () => {
      const valid = validateCustomer(payload);
      if (valid.id) {
        const existing = await customersDb.getCustomer(valid.id);
        if (!existing) throw new NotFoundError('Customer not found');
        const updated: Customer = { ...existing, ...valid, id: existing.id };
        await customersDb.updateCustomer(updated);
        return updated;
      }
      const created: Customer = {
        ...valid,
        id: randomUUID(),
        createdAt: new Date().toISOString(),
      };
      await customersDb.insertCustomer(created);
      return created;
    }),

  getSettings: () => guarded('getSettings', () => settingsDb.getSettings()),

  saveSettings: ({ payload }) =>
    guarded('saveSettings', async () => {
      await requireAdmin();
      return settingsDb.saveSettings(validateSettings(payload));
    }),

  loadDemoData: () =>
    guarded('loadDemoData', async () => {
      await requireAdmin();
      throw new ValidationError('The demo data loader is not built yet. It arrives with the admin page.');
    }),

  resetDemoData: () =>
    guarded('resetDemoData', async () => {
      await requireAdmin();
      const eventsDeleted = await eventsDb.deleteAllEvents();
      const promisesDeleted = await promisesDb.deleteAllPromises();
      const customersDeleted = await customersDb.deleteAllCustomers();
      return { customersDeleted, promisesDeleted, eventsDeleted };
    }),

  getEventsForEpic: ({ payload }) =>
    guarded('getEventsForEpic', async () => eventsDb.listEventsForEpic(requireEpicKey(payload?.epicKey))),
};
