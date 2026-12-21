/**
 * Impact and ledger views, shared by the UI resolvers and the Rovo actions so both always show the
 * same engine-computed facts.
 */
import type {
  Customer,
  ImpactSummary,
  LedgerFilters,
  LedgerRow,
  ListLedgerResponse,
  PromiseStatus,
  StalePage,
} from '../shared/contracts';
import { buildImpactSummary, computeArrExposure } from '../engine/impact';
import type { JiraPrincipal } from '../jira/epic';
import * as customersDb from '../db/customers';
import * as eventsDb from '../db/events';
import * as promisesDb from '../db/promises';
import { NotFoundError, refreshEpic, type RefreshedEpic } from './promises';
import { newPageCache, resolveEpicContext, stalePagesForEpic } from './context';

export interface ViewOptions {
  as?: JiraPrincipal;
  /** Needed for Teamwork Graph (issue ARIs). Without it context falls back to Jira REST. */
  cloudId?: string;
  now?: Date;
}

export async function getEpicImpact(epicKey: string, options: ViewOptions = {}): Promise<ImpactSummary> {
  const as = options.as ?? 'user';
  const { epic, promises } = await refreshEpic(epicKey, as, options.now ?? new Date());
  if (!epic) throw new NotFoundError(`Epic ${epicKey} was not found or is not visible to you`);
  const cache = newPageCache();
  const events = await eventsDb.listEventsForEpic(epic.key);
  const [context, stalePages] = await Promise.all([
    resolveEpicContext(epic, promises, { cloudId: options.cloudId, as, cache }),
    stalePagesForEpic(epic.key, promises, events, cache),
  ]);
  return buildImpactSummary({ epic, promises, events, ...context, stalePages });
}

function emptyTotals(): Record<PromiseStatus, number> {
  return { KEPT: 0, ON_TRACK: 0, AT_RISK: 0, BROKEN: 0 };
}

export async function buildLedger(filters: LedgerFilters = {}, options: ViewOptions = {}): Promise<ListLedgerResponse> {
  const as = options.as ?? 'user';
  const now = options.now ?? new Date();
  const [stored, customers] = await Promise.all([promisesDb.listAllPromises(), customersDb.listCustomers()]);
  const customerById = new Map(customers.map((c) => [c.id, c]));

  // Refresh each distinct epic once (re-evaluates its promises against live Jira data).
  const epicKeys = [...new Set(stored.map((p) => p.epicKey))];
  const refreshed = await Promise.all(
    epicKeys.map(async (key): Promise<readonly [string, RefreshedEpic | null]> => {
      try {
        return [key, await refreshEpic(key, as, now)] as const;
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

  // Stale account pages for the customers in view, one entry per page.
  const cache = newPageCache();
  const filteredIds = new Set(filtered.map((r) => r.promiseId));
  const stalePerEpic = await Promise.all(
    [...byEpic.entries()].map(async ([key, r]) => {
      if (!r) return [] as StalePage[];
      const inView = r.promises.filter((p) => filteredIds.has(p.id));
      if (inView.length === 0) return [] as StalePage[];
      const events = await eventsDb.listEventsForEpic(key);
      return stalePagesForEpic(key, inView, events, cache);
    }),
  );
  const seenPages = new Set<string>();
  const stalePages = stalePerEpic.flat().filter((s) => (seenPages.has(s.pageUrl) ? false : (seenPages.add(s.pageUrl), true)));

  const totals = emptyTotals();
  for (const r of filtered) totals[r.status] += 1;
  return {
    rows: filtered.map(({ customer: _customer, ...row }) => row),
    totals,
    arrExposureUsd: computeArrExposure(filtered),
    stalePages,
  };
}
