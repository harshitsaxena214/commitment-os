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
  IntegrationSettings,
  ResolverDefinitions,
  ResolverError,
  ResolverResult,
} from '../shared/contracts';
import { normaliseIssueKey } from '../jira/parse';
import { currentUserIsJiraAdmin } from '../jira/permissions';
import * as customersDb from '../db/customers';
import * as eventsDb from '../db/events';
import * as settingsDb from '../db/settings';
import * as integrationDb from '../db/integrationSettings';
import {
  NotFoundError,
  deletePromise,
  reevaluateAllPromises,
  registerPromise,
  updatePromise,
} from '../services/promises';
import { buildLedger, getEpicImpact } from '../services/impact';
import * as demo from '../services/demo';
import { ValidationError, validateCustomer, validateSettings } from '../services/validation';

class ForbiddenError extends Error {}

const SHOW_ERROR_DETAIL = new Set(['runDemoStep', 'applyDemoMove', 'resetDemoData']);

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
    // Admin-only demo actions show the Jira/Confluence error itself, so the admin can act on it.
    if (SHOW_ERROR_DETAIL.has(name)) return fail('INTERNAL', message);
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

function contextString(context: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = context?.[key];
  return typeof value === 'string' && value ? value : undefined;
}

/** A persisted query key: a short opaque token (letters, digits, - and _). Empty clears it. */
function validQueryKey(value: unknown, label: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new ValidationError(`${label} must be text`);
  const key = value.trim();
  if (!key) return null;
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(key)) {
    throw new ValidationError(`${label} must be the queryKey from the Query Builder (letters, digits, - and _)`);
  }
  return key;
}

export const handlers: Handlers<ResolverDefinitions> = {
  getImpactForEpic: ({ payload, context }) =>
    guarded('getImpactForEpic', async () =>
      getEpicImpact(requireEpicKey(payload?.epicKey), { as: 'user', cloudId: contextString(context, 'cloudId') }),
    ),

  listLedger: ({ payload }) => guarded('listLedger', () => buildLedger(payload?.filters ?? {}, { as: 'user' })),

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

  getDemoState: () =>
    guarded('getDemoState', async () => {
      await requireAdmin();
      return demo.getDemoState();
    }),

  runDemoStep: ({ payload, context }) =>
    guarded('runDemoStep', async () => {
      await requireAdmin();
      if (!payload || typeof payload.step !== 'string') throw new ValidationError('step is required');
      if (payload.projectKey !== undefined && typeof payload.projectKey !== 'string') {
        throw new ValidationError('projectKey must be text');
      }
      return demo.runDemoStep(payload.step, {
        accountId: contextString(context, 'accountId'),
        projectKey: payload.projectKey,
      });
    }),

  applyDemoMove: () =>
    guarded('applyDemoMove', async () => {
      await requireAdmin();
      return demo.applyDemoMove();
    }),

  resetDemoData: () =>
    guarded('resetDemoData', async () => {
      await requireAdmin();
      return demo.resetDemoData();
    }),

  recalculateAll: () =>
    guarded('recalculateAll', async () => {
      await requireAdmin();
      return reevaluateAllPromises('user');
    }),

  getIntegrationSettings: () =>
    guarded('getIntegrationSettings', async () => {
      await requireAdmin();
      return integrationDb.getIntegrationSettings();
    }),

  saveIntegrationSettings: ({ payload }) =>
    guarded('saveIntegrationSettings', async () => {
      await requireAdmin();
      const valid: IntegrationSettings = {
        twgLinkedPagesQueryKey: validQueryKey(payload?.twgLinkedPagesQueryKey, 'Linked pages query key'),
        twgOwningTeamQueryKey: validQueryKey(payload?.twgOwningTeamQueryKey, 'Owning team query key'),
      };
      return integrationDb.saveIntegrationSettings(valid);
    }),

  getEventsForEpic: ({ payload }) =>
    guarded('getEventsForEpic', async () => eventsDb.listEventsForEpic(requireEpicKey(payload?.epicKey))),
};
