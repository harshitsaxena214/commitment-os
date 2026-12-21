/**
 * Rovo actions for the Commitment OS agent (manifest: action -> function -> index.<export>).
 *
 * Every fact returned comes from the status engine and our tables; nothing here estimates or
 * guesses. Inputs are validated and every failure is returned as a clear "ERROR:" line so the
 * agent can tell the user instead of inventing an answer. Inputs are never used for authorization:
 * Jira reads run as the invoking user, so the agent only sees epics that user can browse.
 */
import { randomUUID } from 'node:crypto';
import {
  ARR_EXPOSURE_LABEL,
  PROMISE_STATUSES,
  type Customer,
  type ImpactSummary,
  type LedgerRow,
  type ListLedgerResponse,
  type PromiseStatus,
} from '../shared/contracts';
import { formatDay } from '../engine/dates';
import { isAffected } from '../engine/impact';
import { normaliseIssueKey } from '../jira/parse';
import * as customersDb from '../db/customers';
import { buildLedger, getEpicImpact } from '../services/impact';
import { NotFoundError, markCustomerInformed, registerPromise } from '../services/promises';
import { ValidationError, validateCustomer, validateRegisterPromise } from '../services/validation';
import { fetchEpicSnapshot } from '../jira/epic';

interface ActionContext {
  cloudId?: string;
  jira?: { issueKey?: string };
}

type ActionPayload = Record<string, unknown> & { context?: ActionContext };

const STATUS_WORD: Record<PromiseStatus, string> = {
  KEPT: 'Kept',
  ON_TRACK: 'On track',
  AT_RISK: 'At risk',
  BROKEN: 'Broken',
};

function usd(n: number): string {
  return `$${n.toLocaleString('en-US')}`;
}

function errorText(message: string): string {
  return `ERROR: ${message} Do not guess or fill in values; tell the user what is missing.`;
}

async function run(name: string, body: () => Promise<string>): Promise<string> {
  try {
    return await body();
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError) return errorText(error.message);
    console.error(`Rovo action ${name} failed:`, (error as Error).message);
    return errorText(`${name} could not finish because of an unexpected error.`);
  }
}

function text(payload: ActionPayload, field: string, required: boolean, max = 500): string | undefined {
  const value = payload[field];
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    if (required) throw new ValidationError(`${field} is required.`);
    return undefined;
  }
  if (typeof value !== 'string') throw new ValidationError(`${field} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new ValidationError(`${field} must be at most ${max} characters.`);
  return trimmed;
}

function epicKeyFrom(payload: ActionPayload): string {
  const raw = text(payload, 'epicKey', false) ?? payload.context?.jira?.issueKey;
  if (!raw) throw new ValidationError('epicKey is required (a Jira key such as ROAD-1).');
  const key = normaliseIssueKey(raw);
  if (!key) throw new ValidationError(`"${raw}" is not a Jira issue key such as ROAD-1.`);
  return key;
}

/** Accepts KEPT/ON_TRACK/AT_RISK/BROKEN in any case, with spaces or hyphens. */
export function parseStatus(value: string): PromiseStatus {
  const normalised = value.trim().toUpperCase().replace(/[\s-]+/g, '_');
  const status = PROMISE_STATUSES.find((s) => s === normalised);
  if (!status) throw new ValidationError(`status must be one of ${PROMISE_STATUSES.join(', ')}.`);
  return status;
}

async function findCustomer(name: string): Promise<Customer> {
  const exact = await customersDb.findCustomerByName(name);
  if (exact) return exact;
  const all = await customersDb.listCustomers();
  const partial = all.filter((c) => c.name.toLowerCase().includes(name.toLowerCase()));
  if (partial.length === 1 && partial[0]) return partial[0];
  const known = all.map((c) => c.name).join(', ') || 'none yet';
  throw new NotFoundError(
    partial.length > 1
      ? `"${name}" matches several customers: ${partial.map((c) => c.name).join(', ')}. Ask which one.`
      : `No customer named "${name}". Known customers: ${known}.`,
  );
}

// ---------------------------------------------------------------------------
// Formatting (pure)
// ---------------------------------------------------------------------------

export function impactFacts(impact: ImpactSummary) {
  return {
    epic: {
      key: impact.epic.key,
      summary: impact.epic.summary,
      dueDate: impact.epic.dueDate,
      url: impact.epic.url,
      done: impact.epic.statusCategory === 'done',
    },
    slipDays: impact.slipDays,
    affectedCount: impact.affectedCount,
    arrExposureUsd: impact.arrExposureUsd,
    arrExposureLabel: ARR_EXPOSURE_LABEL,
    owningTeam: impact.owningTeam,
    contextSource: impact.contextSource,
    commitments: impact.promises.map((p) => ({
      customer: p.customer.name,
      accountOwner: p.customer.ownerLabel,
      description: p.description,
      promisedDate: p.promisedDate,
      status: p.status,
      statusReason: p.statusReason,
      affected: isAffected(p.status),
      accountPageUrl: p.customer.confluencePageUrl,
      customerInformedAt: p.customerInformedAt,
    })),
    stalePages: impact.stalePages,
    linkedPages: impact.linkedPages,
  };
}

export function impactParagraph(impact: ImpactSummary): string {
  const e = impact.epic;
  const due = e.dueDate ? `due ${formatDay(e.dueDate, true)}` : 'without a due date';
  const moved =
    impact.slipDays && impact.slipDays !== 0
      ? `, after its latest date change moved it ${Math.abs(impact.slipDays)} days ${impact.slipDays > 0 ? 'later' : 'earlier'}`
      : '';
  const affected = impact.promises.filter((p) => isAffected(p.status));
  const parts = [`${e.key} (${e.summary}) is ${due}${moved}.`];
  if (impact.promises.length === 0) {
    parts.push('No customer commitments are registered on it.');
  } else {
    parts.push(
      `${affected.length} of ${impact.promises.length} customer commitments are affected${
        affected.length ? `: ${affected.map((p) => `${p.customer.name} (${STATUS_WORD[p.status]}: ${p.statusReason})`).join('; ')}` : ''
      }.`,
    );
    if (affected.length) {
      parts.push(`ARR exposure is ${usd(impact.arrExposureUsd)} (revenue associated with affected commitments, not a loss forecast).`);
    }
  }
  if (impact.stalePages.length) {
    parts.push(`${impact.stalePages.map((s) => s.pageTitle).join(', ')} may contain outdated commitment information.`);
  }
  if (impact.owningTeam) parts.push(`Owning team: ${impact.owningTeam}.`);
  return parts.join(' ');
}

export function ledgerFacts(ledger: ListLedgerResponse) {
  return {
    count: ledger.rows.length,
    totals: ledger.totals,
    arrExposureUsd: ledger.arrExposureUsd,
    arrExposureLabel: ARR_EXPOSURE_LABEL,
    commitments: ledger.rows.map((r: LedgerRow) => ({
      customer: r.customerName,
      accountOwner: r.ownerLabel,
      description: r.description,
      promisedDate: r.promisedDate,
      status: r.status,
      statusReason: r.statusReason,
      epicKey: r.epicKey,
      epicSummary: r.epicSummary,
      epicDueDate: r.epicDueDate,
      customerInformedAt: r.customerInformedAt,
    })),
    stalePages: ledger.stalePages,
  };
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export async function getCommitmentImpact(payload: ActionPayload = {}): Promise<string> {
  return run('get-commitment-impact', async () => {
    const epicKey = epicKeyFrom(payload);
    const impact = await getEpicImpact(epicKey, { as: 'user', cloudId: payload.context?.cloudId });
    return `${impactParagraph(impact)}\n\nFACTS (use only these): ${JSON.stringify(impactFacts(impact))}`;
  });
}

export async function listCommitments(payload: ActionPayload = {}): Promise<string> {
  return run('list-commitments', async () => {
    const customerName = text(payload, 'customerName', false, 120);
    const statusText = text(payload, 'status', false, 20);
    const customer = customerName ? await findCustomer(customerName) : null;
    const statuses = statusText ? [parseStatus(statusText)] : undefined;
    const ledger = await buildLedger(
      { ...(customer ? { customerId: customer.id } : {}), ...(statuses ? { statuses } : {}) },
      { as: 'user' },
    );
    const scope = [customer ? `for ${customer.name}` : '', statuses ? `with status ${statuses[0]}` : '']
      .filter(Boolean)
      .join(' ');
    const head =
      ledger.rows.length === 0
        ? `No commitments found${scope ? ` ${scope}` : ''}.`
        : `${ledger.rows.length} commitments${scope ? ` ${scope}` : ''}: ${ledger.totals.BROKEN} broken, ${ledger.totals.AT_RISK} at risk, ${ledger.totals.ON_TRACK} on track, ${ledger.totals.KEPT} kept. ARR exposure ${usd(ledger.arrExposureUsd)} (revenue associated with affected commitments, not a loss forecast).`;
    return `${head}\n\nFACTS (use only these): ${JSON.stringify(ledgerFacts(ledger))}`;
  });
}

export async function registerCommitment(payload: ActionPayload = {}): Promise<string> {
  return run('register-commitment', async () => {
    const customerName = text(payload, 'customerName', true, 120)!;
    const epicKey = epicKeyFrom(payload);
    const promisedDate = text(payload, 'promisedDate', true, 10)!;
    const description = text(payload, 'description', true, 500)!;
    const arrRaw = payload.arrUsd;

    let customer = await customersDb.findCustomerByName(customerName);
    let createdCustomer = false;
    if (!customer) {
      if (arrRaw === undefined || arrRaw === null || arrRaw === '') {
        throw new ValidationError(
          `"${customerName}" is a new customer, so its ARR in US dollars (arrUsd) is required. Ask the user for it.`,
        );
      }
      const arrUsd = typeof arrRaw === 'number' ? arrRaw : Number(arrRaw);
      const valid = validateCustomer({
        name: customerName,
        arrUsd,
        ownerLabel: text(payload, 'ownerLabel', false, 120) ?? 'Owner not set',
      });
      customer = { ...valid, id: randomUUID(), createdAt: new Date().toISOString() };
      createdCustomer = true;
    }
    if (createdCustomer) {
      // Check the commitment and the epic before creating the customer, so a bad date or key
      // never leaves an orphan customer behind.
      validateRegisterPromise({ customerId: customer.id, epicKey, description, promisedDate });
      if (!(await fetchEpicSnapshot(epicKey, 'user'))) {
        throw new NotFoundError(`Epic ${epicKey} was not found or is not visible to you.`);
      }
      await customersDb.insertCustomer(customer);
    }
    const { promise, epic } = await registerPromise(
      { customerId: customer.id, epicKey, description, promisedDate },
      'user',
    );
    return [
      `Registered "${promise.description}" for ${customer.name} on ${epic.key}, promised ${formatDay(promise.promisedDate, true)}.`,
      createdCustomer ? `Created the new customer ${customer.name} with ARR ${usd(customer.arrUsd)}.` : '',
      `Status computed by Commitment OS: ${promise.status} (${promise.statusReason}).`,
    ]
      .filter(Boolean)
      .join(' ');
  });
}

export async function markInformed(payload: ActionPayload = {}): Promise<string> {
  return run('mark-customer-informed', async () => {
    const epicKey = epicKeyFrom(payload);
    const customerName = text(payload, 'customerName', true, 120)!;
    const note = text(payload, 'note', true, 240)!;
    const customer = await findCustomer(customerName);
    const updated = await markCustomerInformed(epicKey, customer.id, note);
    if (updated.length === 0) {
      throw new NotFoundError(`${customer.name} has no commitments on ${epicKey}.`);
    }
    return `Marked ${customer.name} as informed about ${epicKey} (${updated.length} commitment${updated.length === 1 ? '' : 's'}). Note recorded: "${note}".`;
  });
}
