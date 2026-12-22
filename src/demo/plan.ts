/**
 * The demo scenario. Pure data plus date maths, so tests can prove the expected statuses.
 *
 * Every date is relative to the anchor day T (the UTC day the loader first ran), so the demo
 * behaves the same whenever a judge installs the app.
 *
 * Two dates differ from the original brief so that the engine's documented rules give the
 * bracketed statuses with the default settings (riskBufferDays 5, openChildRatio 0.4,
 * lookaheadDays 14):
 *   - E3 is due T+19, not T+20. With T+20 the buffer to Larkspur's T+25 promise is exactly
 *     5 days, and the rule "promised - due <= riskBufferDays" makes it AT_RISK, not ON_TRACK.
 *   - E6 is due T+5, not T+10. With T+10 Orbitline's T+12 promise is AT_RISK because of the
 *     2-day buffer; with T+5 it is AT_RISK for the intended reason, 6 of 10 children open.
 */
import type { IsoDate, PromiseStatus } from '../shared/contracts';

export const DEMO_PROJECT_KEY = 'ROAD';
export const DEMO_PROJECT_NAME = 'Roadmap';
/** Also how reset recognises a project made by an earlier install of this app. */
export const DEMO_PROJECT_DESCRIPTION = 'Demo roadmap created by COMMITMENT OS';
/**
 * Keys and names to try in order. Jira keeps the key of a project in its trash reserved, so
 * loading again after a reset needs the next one.
 */
export const DEMO_PROJECT_CANDIDATES: ReadonlyArray<{ key: string; name: string }> = [
  { key: DEMO_PROJECT_KEY, name: DEMO_PROJECT_NAME },
  ...Array.from({ length: 8 }, (_, i) => ({
    key: `${DEMO_PROJECT_KEY}${i + 2}`,
    name: `${DEMO_PROJECT_NAME} ${i + 2}`,
  })),
];
export const DEMO_SPACE_KEY = 'ACCT';
export const DEMO_SPACE_NAME = 'Accounts';

export type DemoEpicId = 'E1' | 'E2' | 'E3' | 'E4' | 'E5' | 'E6';

export interface DemoEpicSpec {
  id: DemoEpicId;
  summary: string;
  /** Due date as days after T; null for no due date. */
  dueOffset: number | null;
  children: number;
  doneChildren: number;
  /** Transition the epic itself to Done (today). */
  epicDone: boolean;
}

export const DEMO_EPICS: readonly DemoEpicSpec[] = [
  { id: 'E1', summary: 'SSO for enterprise accounts', dueOffset: 21, children: 5, doneChildren: 0, epicDone: false },
  { id: 'E2', summary: 'Reporting module', dueOffset: 40, children: 4, doneChildren: 1, epicDone: false },
  { id: 'E3', summary: 'Audit log export', dueOffset: 19, children: 3, doneChildren: 2, epicDone: false },
  { id: 'E4', summary: 'CRM integration', dueOffset: 50, children: 4, doneChildren: 0, epicDone: false },
  { id: 'E5', summary: 'Mobile offline mode', dueOffset: 0, children: 3, doneChildren: 3, epicDone: true },
  { id: 'E6', summary: 'Usage-based billing', dueOffset: 5, children: 10, doneChildren: 4, epicDone: false },
];

/** The demo move: E1's due date goes from T+21 to T+35 (a 14-day slip). */
export const DEMO_MOVE = { epic: 'E1' as DemoEpicId, newDueOffset: 35 };

export type DemoCustomerId = 'northwind' | 'kestrel' | 'tamarind' | 'larkspur' | 'orbitline';

export interface DemoCustomerSpec {
  id: DemoCustomerId;
  name: string;
  arrUsd: number;
  ownerLabel: string;
  /** One-paragraph account description for the Confluence page. */
  about: string;
}

export const DEMO_CUSTOMERS: readonly DemoCustomerSpec[] = [
  { id: 'northwind', name: 'Northwind Freight', arrUsd: 180_000, ownerLabel: 'Maya Iyer (CSM)', about: 'Logistics company running our platform for 2,400 dispatch staff across 14 depots.' },
  { id: 'kestrel', name: 'Kestrel Health', arrUsd: 140_000, ownerLabel: 'Daniel Okafor (AE)', about: 'Regional clinic network using the platform for scheduling and patient reporting.' },
  { id: 'tamarind', name: 'Tamarind Labs', arrUsd: 90_000, ownerLabel: 'Maya Iyer (CSM)', about: 'Research software company that resells the platform through its partner portal.' },
  { id: 'larkspur', name: 'Larkspur Bank', arrUsd: 240_000, ownerLabel: 'Sofia Reyes (CSM)', about: 'Retail bank rolling the platform out to its branch network, with strict audit needs.' },
  { id: 'orbitline', name: 'Orbitline Retail', arrUsd: 60_000, ownerLabel: 'Daniel Okafor (AE)', about: 'Retail chain piloting usage-based plans and a CRM sync for its loyalty team.' },
];

export interface DemoPromiseSpec {
  id: string;
  customer: DemoCustomerId;
  description: string;
  epic: DemoEpicId;
  promisedOffset: number;
  /** Expected status right after loading, with default settings. */
  expected: PromiseStatus;
  /** Expected status after the demo move. */
  expectedAfterMove: PromiseStatus;
}

export const DEMO_PROMISES: readonly DemoPromiseSpec[] = [
  { id: 'p1', customer: 'northwind', description: 'SSO for all staff', epic: 'E1', promisedOffset: 30, expected: 'ON_TRACK', expectedAfterMove: 'BROKEN' },
  { id: 'p2', customer: 'kestrel', description: 'SSO for clinic staff', epic: 'E1', promisedOffset: 32, expected: 'ON_TRACK', expectedAfterMove: 'BROKEN' },
  { id: 'p3', customer: 'tamarind', description: 'SSO for partner portal', epic: 'E1', promisedOffset: 33, expected: 'ON_TRACK', expectedAfterMove: 'BROKEN' },
  { id: 'p4', customer: 'kestrel', description: 'Reporting module', epic: 'E2', promisedOffset: 42, expected: 'AT_RISK', expectedAfterMove: 'AT_RISK' },
  { id: 'p5', customer: 'larkspur', description: 'Audit log export', epic: 'E3', promisedOffset: 25, expected: 'ON_TRACK', expectedAfterMove: 'ON_TRACK' },
  { id: 'p6', customer: 'orbitline', description: 'CRM integration', epic: 'E4', promisedOffset: 45, expected: 'BROKEN', expectedAfterMove: 'BROKEN' },
  { id: 'p7', customer: 'larkspur', description: 'Offline mode for branches', epic: 'E5', promisedOffset: 5, expected: 'KEPT', expectedAfterMove: 'KEPT' },
  { id: 'p8', customer: 'orbitline', description: 'Usage-based billing', epic: 'E6', promisedOffset: 12, expected: 'AT_RISK', expectedAfterMove: 'AT_RISK' },
];

/** T + n days, as a UTC calendar date. */
export function addDays(anchor: IsoDate, days: number): IsoDate {
  const [y, m, d] = anchor.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Title of a customer's account page. */
export function accountPageTitle(customer: DemoCustomerSpec): string {
  return `${customer.name}: account overview`;
}

/** Escape text for Confluence storage format (XHTML). */
function xml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Storage-format body of a customer's account page: the account, its owner and each promise
 * with a link to its epic. The page records the promised dates as they stood at load time,
 * which is what makes it a candidate for the stale-page check after the demo move.
 */
export function accountPageBody(
  customer: DemoCustomerSpec,
  promises: ReadonlyArray<{ description: string; promisedDate: IsoDate; epicKey: string; epicUrl: string; epicDueDate: IsoDate | null }>,
): string {
  const rows = promises
    .map(
      (p) =>
        `<tr><td>${xml(p.description)}</td><td>${xml(p.promisedDate)}</td>` +
        `<td><a href="${xml(p.epicUrl)}">${xml(p.epicKey)}</a></td>` +
        `<td>${p.epicDueDate ? xml(p.epicDueDate) : 'not set'}</td></tr>`,
    )
    .join('');
  return (
    `<p>${xml(customer.about)}</p>` +
    `<p><strong>Account owner:</strong> ${xml(customer.ownerLabel)}. ` +
    `<strong>ARR:</strong> $${customer.arrUsd.toLocaleString('en-US')}.</p>` +
    `<h2>Commitments</h2>` +
    `<table><tbody><tr><th>Commitment</th><th>Promised date</th><th>Epic</th><th>Epic due date</th></tr>${rows}</tbody></table>` +
    `<p><em>Created by COMMITMENT OS demo data. Dates as recorded when this page was written.</em></p>`
  );
}
