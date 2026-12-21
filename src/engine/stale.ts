/**
 * Stale account page evidence. Pure: no I/O.
 *
 * A customer's account page "may contain outdated commitment information" when it was last edited
 * before the latest SLIPPED or STATUS_CHANGED event on one of that customer's promises on the epic.
 * This is evidence, not a verdict: the wording never says the page is wrong.
 */
import type { PromiseEvent, PromiseWithCustomer, StalePage } from '../shared/contracts';
import { formatDay, utcDateOfTimestamp } from './dates';

/** Event types that mean the commitment picture moved. */
const MOVE_EVENTS: ReadonlySet<PromiseEvent['type']> = new Set(['SLIPPED', 'STATUS_CHANGED']);

export const STALE_PAGE_WORDING = 'may contain outdated commitment information';

export interface PageMeta {
  title: string;
  url: string;
  /** ISO timestamp of the page's latest version. */
  lastEditedAt: string;
}

export interface StaleFinding {
  page: StalePage;
  /** Promise whose move made the page stale (gets one PAGE_MAY_BE_STALE event). */
  promiseId: string;
  /** createdAt of that move event. */
  movedAt: string;
  /** True when a PAGE_MAY_BE_STALE event already covers this move, so none is written again. */
  alreadyRecorded: boolean;
}

/** Milliseconds since epoch; timestamps from Jira, Confluence and us differ in format. */
function ms(timestamp: string): number {
  const t = Date.parse(timestamp.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(t) ? 0 : t;
}

function dayLabel(timestamp: string): string {
  const day = utcDateOfTimestamp(timestamp);
  return day ? formatDay(day, true) : timestamp;
}

export function staleReason(lastEditedAt: string, epicKey: string, movedAt: string): string {
  return `Page last edited ${dayLabel(lastEditedAt)}, before ${epicKey} moved on ${dayLabel(movedAt)}`;
}

/**
 * One finding per customer page at most. `pages` maps customer id to its page metadata
 * (customers without a readable page are simply absent).
 */
export function findStalePages(
  epicKey: string,
  promises: readonly PromiseWithCustomer[],
  events: readonly PromiseEvent[],
  pages: ReadonlyMap<string, PageMeta>,
): StaleFinding[] {
  const findings: StaleFinding[] = [];
  const byCustomer = new Map<string, PromiseWithCustomer[]>();
  for (const p of promises) {
    const list = byCustomer.get(p.customer.id) ?? [];
    list.push(p);
    byCustomer.set(p.customer.id, list);
  }
  for (const [customerId, customerPromises] of byCustomer) {
    const page = pages.get(customerId);
    const customer = customerPromises[0]?.customer;
    if (!page || !customer) continue;
    const ids = new Set(customerPromises.map((p) => p.id));
    let latest: PromiseEvent | null = null;
    for (const e of events) {
      if (ids.has(e.promiseId) && MOVE_EVENTS.has(e.type) && (!latest || ms(e.createdAt) > ms(latest.createdAt))) {
        latest = e;
      }
    }
    if (!latest || !(ms(page.lastEditedAt) < ms(latest.createdAt))) continue;
    const movedAt = latest.createdAt;
    const alreadyRecorded = events.some(
      (e) => e.type === 'PAGE_MAY_BE_STALE' && ids.has(e.promiseId) && ms(e.createdAt) >= ms(movedAt),
    );
    findings.push({
      page: {
        customerName: customer.name,
        pageTitle: page.title,
        pageUrl: page.url,
        lastEditedAt: page.lastEditedAt,
        reason: staleReason(page.lastEditedAt, epicKey, movedAt),
      },
      promiseId: latest.promiseId,
      movedAt,
      alreadyRecorded,
    });
  }
  return findings;
}
