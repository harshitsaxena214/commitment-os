/**
 * Impact calculations. Pure: no I/O.
 *
 * ARR exposure = sum of arrUsd over DISTINCT customers with at least one AT_RISK or BROKEN
 * promise in scope. Always display it with ARR_EXPOSURE_LABEL.
 */
import {
  AFFECTED_STATUSES,
  type ContextSource,
  type Customer,
  type EpicSnapshot,
  type ImpactSummary,
  type LinkedPage,
  type PromiseEvent,
  type PromiseStatus,
  type PromiseWithCustomer,
  type StalePage,
} from '../shared/contracts';

const AFFECTED: ReadonlySet<PromiseStatus> = new Set(AFFECTED_STATUSES);

export function isAffected(status: PromiseStatus): boolean {
  return AFFECTED.has(status);
}

/** Distinct affected customers, in order of first appearance. */
export function affectedCustomers(
  promises: ReadonlyArray<{ status: PromiseStatus; customer: Customer }>,
): Customer[] {
  const seen = new Map<string, Customer>();
  for (const p of promises) {
    if (isAffected(p.status) && !seen.has(p.customer.id)) seen.set(p.customer.id, p.customer);
  }
  return [...seen.values()];
}

/** Distinct-customer ARR exposure in whole US dollars. */
export function computeArrExposure(
  promises: ReadonlyArray<{ status: PromiseStatus; customer: Customer }>,
): number {
  return affectedCustomers(promises).reduce((sum, c) => sum + c.arrUsd, 0);
}

/** slipDays of the most recent SLIPPED or RECOVERED event, or null if the date never moved. */
export function latestSlipDays(events: readonly PromiseEvent[]): number | null {
  let latest: PromiseEvent | null = null;
  for (const e of events) {
    if ((e.type === 'SLIPPED' || e.type === 'RECOVERED') && e.slipDays !== null) {
      if (!latest || e.createdAt > latest.createdAt) latest = e;
    }
  }
  return latest ? latest.slipDays : null;
}

export interface BuildImpactInput {
  epic: EpicSnapshot;
  /** Promises on this epic, already evaluated, each joined to its customer. */
  promises: PromiseWithCustomer[];
  /** Events of those promises (any order). */
  events: readonly PromiseEvent[];
  contextSource: ContextSource;
  stalePages?: StalePage[];
  owningTeam?: string | null;
  linkedPages?: LinkedPage[];
}

export function buildImpactSummary(input: BuildImpactInput): ImpactSummary {
  const affected = affectedCustomers(input.promises);
  return {
    epic: input.epic,
    promises: input.promises,
    affectedCount: affected.length,
    arrExposureUsd: affected.reduce((sum, c) => sum + c.arrUsd, 0),
    slipDays: latestSlipDays(input.events),
    owners: [...new Set(affected.map((c) => c.ownerLabel))],
    contextSource: input.contextSource,
    stalePages: input.stalePages ?? [],
    owningTeam: input.owningTeam ?? null,
    linkedPages: input.linkedPages ?? [],
  };
}
