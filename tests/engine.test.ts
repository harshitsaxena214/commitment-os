import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  type Customer,
  type EpicSnapshot,
  type PromiseEvent,
  type PromiseStatus,
  type PromiseWithCustomer,
  type Settings,
} from '../src/shared/contracts';
import { deletedEpicResult, evaluatePromise } from '../src/engine/status';
import { buildImpactSummary, computeArrExposure } from '../src/engine/impact';
import { daysBetween, isIsoDate, utcDateOfTimestamp } from '../src/engine/dates';

const TODAY = new Date('2026-12-21T12:00:00Z');
const settings: Settings = { ...DEFAULT_SETTINGS }; // buffer 5, ratio 0.4, lookahead 14

function epic(overrides: Partial<EpicSnapshot> = {}): EpicSnapshot {
  return {
    key: 'SSO-1',
    id: '10001',
    summary: 'SAML SSO',
    statusCategory: 'indeterminate',
    dueDate: '2027-01-10',
    resolutionDate: null,
    childTotal: 10,
    childOpen: 2,
    assigneeName: 'Sam Ortiz',
    url: 'https://example.atlassian.net/browse/SSO-1',
    ...overrides,
  };
}

const promise = (promisedDate: string) => ({ promisedDate });

describe('evaluatePromise: KEPT', () => {
  it('done and resolved before the promised date', () => {
    const r = evaluatePromise(
      promise('2027-01-30'),
      epic({ statusCategory: 'done', resolutionDate: '2027-01-28' }),
      settings,
      TODAY,
    );
    expect(r).toEqual({
      status: 'KEPT',
      reason: 'Delivered 28 Jan, 2 days before the promised 30 Jan',
    });
  });

  it('done and resolved exactly on the promised date', () => {
    const r = evaluatePromise(
      promise('2027-01-30'),
      epic({ statusCategory: 'done', resolutionDate: '2027-01-30' }),
      settings,
      TODAY,
    );
    expect(r).toEqual({ status: 'KEPT', reason: 'Delivered on the promised date, 30 Jan' });
  });

  it('stays KEPT even after the promised date has passed', () => {
    const r = evaluatePromise(
      promise('2026-12-01'),
      epic({ statusCategory: 'done', resolutionDate: '2026-11-30', dueDate: '2026-12-20' }),
      settings,
      TODAY,
    );
    expect(r.status).toBe('KEPT');
  });
});

describe('evaluatePromise: BROKEN', () => {
  it('delivered late (resolved after the promised date)', () => {
    const r = evaluatePromise(
      promise('2027-01-30'),
      epic({ statusCategory: 'done', resolutionDate: '2027-02-03' }),
      settings,
      TODAY,
    );
    expect(r).toEqual({
      status: 'BROKEN',
      reason: 'Delivered late: resolved 3 Feb, 4 days after the promised 30 Jan',
    });
  });

  it('epic due date after the promised date (the spec example)', () => {
    const r = evaluatePromise(promise('2027-01-30'), epic({ dueDate: '2027-02-04' }), settings, TODAY);
    expect(r).toEqual({
      status: 'BROKEN',
      reason: 'Epic due 4 Feb is 5 days after the promised 30 Jan',
    });
  });

  it('due one day after the promised date is BROKEN, not AT_RISK', () => {
    const r = evaluatePromise(promise('2027-01-30'), epic({ dueDate: '2027-01-31' }), settings, TODAY);
    expect(r.status).toBe('BROKEN');
    expect(r.reason).toBe('Epic due 31 Jan is 1 day after the promised 30 Jan');
  });

  it('today has passed the promised date and the epic is not done', () => {
    const r = evaluatePromise(promise('2026-12-20'), epic({ dueDate: '2026-12-15' }), settings, TODAY);
    expect(r).toEqual({
      status: 'BROKEN',
      reason: 'Promised date 20 Dec has passed (today is 21 Dec) and the epic is not done',
    });
  });

  it('is not BROKEN on the promised date itself', () => {
    const r = evaluatePromise(promise('2026-12-21'), epic({ dueDate: '2026-12-10' }), settings, TODAY);
    expect(r.status).not.toBe('BROKEN');
  });

  it('shows years in the reason when the dates fall in different years', () => {
    const r = evaluatePromise(promise('2027-12-30'), epic({ dueDate: '2028-01-04' }), settings, TODAY);
    expect(r.reason).toBe('Epic due 4 Jan 2028 is 5 days after the promised 30 Dec 2027');
  });
});

describe('evaluatePromise: AT_RISK', () => {
  it('no due date on the epic', () => {
    const r = evaluatePromise(promise('2027-03-01'), epic({ dueDate: null }), settings, TODAY);
    expect(r).toEqual({ status: 'AT_RISK', reason: 'No delivery date set on the epic' });
  });

  it('buffer exactly riskBufferDays is AT_RISK', () => {
    const r = evaluatePromise(promise('2027-02-09'), epic({ dueDate: '2027-02-04' }), settings, TODAY);
    expect(r).toEqual({
      status: 'AT_RISK',
      reason: 'Epic due 4 Feb is only 5 days before the promised 9 Feb (buffer needed: 5 days)',
    });
  });

  it('buffer riskBufferDays + 1 is ON_TRACK', () => {
    const r = evaluatePromise(promise('2027-02-10'), epic({ dueDate: '2027-02-04' }), settings, TODAY);
    expect(r.status).toBe('ON_TRACK');
  });

  it('due on the promised date (zero buffer)', () => {
    const r = evaluatePromise(promise('2027-02-04'), epic({ dueDate: '2027-02-04' }), settings, TODAY);
    expect(r.status).toBe('AT_RISK');
    expect(r.reason).toBe(
      'Epic is due on the promised date, 4 Feb, with no buffer (buffer needed: 5 days)',
    );
  });

  it('open child ratio above threshold with exactly lookaheadDays left is AT_RISK', () => {
    // Promised 4 Jan is exactly 14 days after today (21 Dec); due 28 Dec leaves a 7-day buffer,
    // so only the child-ratio rule can make it AT_RISK.
    const r = evaluatePromise(
      promise('2027-01-04'),
      epic({ dueDate: '2026-12-28', childTotal: 10, childOpen: 5 }),
      settings,
      TODAY,
    );
    expect(daysBetween('2026-12-21', '2027-01-04')).toBe(14);
    expect(r).toEqual({
      status: 'AT_RISK',
      reason: '5 of 10 child issues are still open with 14 days to the promised 4 Jan',
    });
  });

  it('same open ratio with lookaheadDays + 1 left is ON_TRACK', () => {
    const r = evaluatePromise(
      promise('2027-01-05'),
      epic({ dueDate: '2026-12-29', childTotal: 10, childOpen: 5 }),
      settings,
      TODAY,
    );
    expect(r.status).toBe('ON_TRACK');
  });

  it('open ratio exactly at openChildRatio is not above it', () => {
    const r = evaluatePromise(
      promise('2027-01-04'),
      epic({ dueDate: '2026-12-28', childTotal: 10, childOpen: 4 }),
      settings,
      TODAY,
    );
    expect(r.status).toBe('ON_TRACK');
  });

  it('no child issues never triggers the child-ratio rule', () => {
    const r = evaluatePromise(
      promise('2027-01-04'),
      epic({ dueDate: '2026-12-28', childTotal: 0, childOpen: 0 }),
      settings,
      TODAY,
    );
    expect(r.status).toBe('ON_TRACK');
  });

  it('done without any resolution date is AT_RISK, not guessed', () => {
    const r = evaluatePromise(
      promise('2027-01-30'),
      epic({ statusCategory: 'done', resolutionDate: null }),
      settings,
      TODAY,
    );
    expect(r).toEqual({ status: 'AT_RISK', reason: 'Epic is done but no resolution date is recorded' });
  });

  it('a deleted epic breaks the promise', () => {
    expect(deletedEpicResult('SSO-9')).toEqual({
      status: 'BROKEN',
      reason: 'Epic SSO-9 deleted: the commitment has no delivery plan',
    });
  });

  it('overdue epic with a future promise is AT_RISK', () => {
    // MSD-1 on the dev site: due 29 Aug 2025, still in progress, promised 1 Mar 2027.
    const r = evaluatePromise(promise('2027-03-01'), epic({ dueDate: '2025-08-29' }), settings, TODAY);
    expect(r).toEqual({
      status: 'AT_RISK',
      reason: 'Epic was due 29 Aug 2025 and is still open (479 days overdue)',
    });
  });

  it('overdue epic whose promised date has also passed is still BROKEN', () => {
    const r = evaluatePromise(promise('2026-12-20'), epic({ dueDate: '2026-12-10' }), settings, TODAY);
    expect(r.status).toBe('BROKEN');
    expect(r.reason).toBe(
      'Promised date 20 Dec has passed (today is 21 Dec) and the epic is not done',
    );
  });

  it('epic due today is not overdue', () => {
    const r = evaluatePromise(promise('2027-03-01'), epic({ dueDate: '2026-12-21' }), settings, TODAY);
    expect(r.status).toBe('ON_TRACK');
    expect(r.reason).toBe('Epic due 21 Dec 2026 is 70 days before the promised 1 Mar 2027');
  });

  it('one day overdue uses the singular', () => {
    const r = evaluatePromise(promise('2027-03-01'), epic({ dueDate: '2026-12-20' }), settings, TODAY);
    expect(r.reason).toBe('Epic was due 20 Dec and is still open (1 day overdue)');
  });

  it('a done epic is never overdue', () => {
    const r = evaluatePromise(
      promise('2027-03-01'),
      epic({ statusCategory: 'done', resolutionDate: '2026-12-01', dueDate: '2026-11-01' }),
      settings,
      TODAY,
    );
    expect(r.status).toBe('KEPT');
  });

  it('respects custom thresholds', () => {
    const strict: Settings = { riskBufferDays: 10, openChildRatio: 0.4, lookaheadDays: 14 };
    const r = evaluatePromise(promise('2027-02-10'), epic({ dueDate: '2027-02-04' }), strict, TODAY);
    expect(r.status).toBe('AT_RISK');
  });
});

describe('evaluatePromise: ON_TRACK', () => {
  it('plenty of buffer and few open children', () => {
    const r = evaluatePromise(promise('2027-03-15'), epic({ dueDate: '2027-02-04' }), settings, TODAY);
    expect(r).toEqual({
      status: 'ON_TRACK',
      reason: 'Epic due 4 Feb is 39 days before the promised 15 Mar',
    });
  });
});

// ---------------------------------------------------------------------------
// Impact
// ---------------------------------------------------------------------------

function customer(id: string, name: string, arrUsd: number, ownerLabel: string): Customer {
  return {
    id,
    name,
    arrUsd,
    ownerLabel,
    ownerAccountId: null,
    confluencePageId: null,
    confluencePageUrl: null,
    createdAt: '2026-11-01T00:00:00.000Z',
  };
}

const northwind = customer('c1', 'Northwind', 180_000, 'Priya Raman (CSM)');
const kestrel = customer('c2', 'Kestrel', 140_000, 'Marcus Lee (AE)');
const tamarind = customer('c3', 'Tamarind', 90_000, 'Dana Okafor (CSM)');

function pwc(id: string, c: Customer, status: PromiseStatus): PromiseWithCustomer {
  return {
    id,
    customerId: c.id,
    epicKey: 'SSO-1',
    epicId: '10001',
    description: 'SSO',
    promisedDate: '2027-01-30',
    sourceUrl: null,
    status,
    statusReason: 'test',
    lastEvaluatedAt: null,
    customerInformedAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    customer: c,
  };
}

function slip(id: string, slipDays: number, createdAt: string): PromiseEvent {
  return {
    id,
    promiseId: 'p1',
    type: 'SLIPPED',
    oldStatus: null,
    newStatus: null,
    oldDueDate: '2027-01-23',
    newDueDate: '2027-02-04',
    slipDays,
    note: null,
    createdAt,
  };
}

describe('impact', () => {
  it('counts a customer with two affected promises once in ARR exposure', () => {
    const promises = [
      pwc('p1', northwind, 'BROKEN'),
      pwc('p2', northwind, 'AT_RISK'),
      pwc('p3', kestrel, 'AT_RISK'),
      pwc('p4', tamarind, 'ON_TRACK'),
    ];
    expect(computeArrExposure(promises)).toBe(320_000);
  });

  it('ignores KEPT and ON_TRACK promises in exposure', () => {
    expect(
      computeArrExposure([pwc('p1', northwind, 'KEPT'), pwc('p2', tamarind, 'ON_TRACK')]),
    ).toBe(0);
  });

  it('buildImpactSummary computes count, exposure, owners and latest slip', () => {
    const summary = buildImpactSummary({
      epic: epic({ dueDate: '2027-02-04' }),
      promises: [
        pwc('p1', northwind, 'BROKEN'),
        pwc('p2', kestrel, 'AT_RISK'),
        pwc('p3', kestrel, 'BROKEN'),
        pwc('p4', tamarind, 'ON_TRACK'),
      ],
      events: [slip('e1', 7, '2026-12-01T00:00:00.000Z'), slip('e2', 12, '2026-12-19T00:00:00.000Z')],
      contextSource: 'jira-rest',
    });
    expect(summary.affectedCount).toBe(2);
    expect(summary.arrExposureUsd).toBe(320_000);
    expect(summary.owners).toEqual(['Priya Raman (CSM)', 'Marcus Lee (AE)']);
    expect(summary.slipDays).toBe(12);
    expect(summary.stalePages).toEqual([]);
  });

  it('slipDays is null when the date never moved', () => {
    const summary = buildImpactSummary({
      epic: epic(),
      promises: [],
      events: [],
      contextSource: 'jira-rest',
    });
    expect(summary.slipDays).toBeNull();
    expect(summary.affectedCount).toBe(0);
    expect(summary.arrExposureUsd).toBe(0);
  });
});

describe('dates', () => {
  it('validates real calendar dates', () => {
    expect(isIsoDate('2027-01-30')).toBe(true);
    expect(isIsoDate('2027-02-30')).toBe(false);
    expect(isIsoDate('30/01/2027')).toBe(false);
  });

  it('reads Jira timestamps as UTC calendar dates', () => {
    expect(utcDateOfTimestamp('2027-01-28T23:30:00.000-0500')).toBe('2027-01-29');
    expect(utcDateOfTimestamp('2027-01-28T10:00:00.000+0000')).toBe('2027-01-28');
    expect(utcDateOfTimestamp('not a date')).toBeNull();
  });
});
