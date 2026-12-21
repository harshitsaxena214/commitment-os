import { describe, expect, it } from 'vitest';
import type { Customer, PromiseStatus, PromiseWithCustomer } from '../src/shared/contracts';
import { candidateEpicKeys, newlyAffected } from '../src/triggers/decide';
import {
  buildCommentAdf,
  commentFacts,
  commentSummaryLine,
  formatUsd,
} from '../src/services/epicComment';
import { throttleKey } from '../src/db/commentThrottle';

const change = (field: string) => ({ field, fieldId: field, from: 'a', to: 'b' });

describe('candidateEpicKeys', () => {
  it('acts on an epic whose due date changed', () => {
    expect(
      candidateEpicKeys({ issue: { key: 'MSD-1' }, changelog: { items: [change('duedate')] } }),
    ).toEqual({ asEpic: 'MSD-1', asParent: null });
  });

  it('ignores unrelated field changes', () => {
    expect(
      candidateEpicKeys({ issue: { key: 'MSD-1' }, changelog: { items: [change('description')] } }),
    ).toEqual({ asEpic: null, asParent: null });
  });

  it('re-evaluates the parent when a child changes status', () => {
    expect(
      candidateEpicKeys({
        issue: { key: 'MSD-7', fields: { parent: { key: 'MSD-1' } } },
        changelog: { items: [change('status')] },
      }),
    ).toEqual({ asEpic: 'MSD-7', asParent: 'MSD-1' });
  });

  it('does not touch the parent for a child due-date change', () => {
    expect(
      candidateEpicKeys({
        issue: { key: 'MSD-7', fields: { parent: { key: 'MSD-1' } } },
        changelog: { items: [change('duedate')] },
      }).asParent,
    ).toBeNull();
  });

  it('ignores self-generated events', () => {
    expect(
      candidateEpicKeys({
        selfGenerated: true,
        issue: { key: 'MSD-1' },
        changelog: { items: [change('duedate')] },
      }),
    ).toEqual({ asEpic: null, asParent: null });
  });
});

describe('newlyAffected', () => {
  const prev = new Map<string, PromiseStatus>([
    ['a', 'ON_TRACK'],
    ['b', 'AT_RISK'],
    ['c', 'ON_TRACK'],
  ]);

  it('reports only promises that entered AT_RISK or BROKEN', () => {
    expect(
      newlyAffected(prev, [
        { id: 'a', status: 'BROKEN' }, // newly affected
        { id: 'b', status: 'BROKEN' }, // already affected: no new comment
        { id: 'c', status: 'ON_TRACK' },
      ]),
    ).toEqual(['a']);
  });

  it('recovery never counts as newly affected', () => {
    expect(newlyAffected(new Map([['a', 'BROKEN' as PromiseStatus]]), [{ id: 'a', status: 'ON_TRACK' }])).toEqual([]);
  });

  it('is idempotent: a re-delivered event finds nothing new', () => {
    const after = new Map<string, PromiseStatus>([['a', 'BROKEN']]);
    expect(newlyAffected(after, [{ id: 'a', status: 'BROKEN' }])).toEqual([]);
  });
});

function customer(id: string, arrUsd: number, ownerLabel: string): Customer {
  return {
    id,
    name: id,
    arrUsd,
    ownerLabel,
    ownerAccountId: null,
    confluencePageId: null,
    confluencePageUrl: null,
    createdAt: '2026-11-01T00:00:00.000Z',
  };
}

function pwc(id: string, c: Customer, status: PromiseStatus): PromiseWithCustomer {
  return {
    id,
    customerId: c.id,
    epicKey: 'SSO-1',
    epicId: '1',
    description: 'x',
    promisedDate: '2027-01-30',
    sourceUrl: null,
    status,
    statusReason: 'r',
    lastEvaluatedAt: null,
    customerInformedAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    customer: c,
  };
}

describe('epic comment', () => {
  const northwind = customer('northwind', 180_000, 'Priya Raman (CSM)');
  const kestrel = customer('kestrel', 140_000, 'Marcus Lee (AE)');
  const tamarind = customer('tamarind', 90_000, 'Dana Okafor (CSM)');
  const promises = [
    pwc('p1', northwind, 'BROKEN'),
    pwc('p2', northwind, 'AT_RISK'),
    pwc('p3', kestrel, 'AT_RISK'),
    pwc('p4', tamarind, 'ON_TRACK'),
  ];

  it('summarises affected commitments, distinct-customer ARR and owners', () => {
    expect(commentSummaryLine(commentFacts(promises))).toBe(
      '3 customer commitments affected · ARR exposure $320,000 · owners: Priya Raman (CSM), Marcus Lee (AE)',
    );
  });

  it('uses the singular for one commitment', () => {
    expect(commentSummaryLine(commentFacts([pwc('p1', tamarind, 'BROKEN')]))).toBe(
      '1 customer commitment affected · ARR exposure $90,000 · owners: Dana Okafor (CSM)',
    );
  });

  it('builds ADF with the ledger link and the ARR label', () => {
    const adf = buildCommentAdf(commentFacts(promises), 'https://site/jira/apps/a/e') as {
      type: string;
      content: Array<{ content: Array<{ text: string; marks?: Array<{ attrs?: { href?: string } }> }> }>;
    };
    expect(adf.type).toBe('doc');
    const link = adf.content[0]?.content.find((n) => n.marks?.[0]?.attrs?.href);
    expect(link?.marks?.[0]?.attrs?.href).toBe('https://site/jira/apps/a/e');
    expect(adf.content[1]?.content[0]?.text).toContain(
      'ARR exposure: revenue associated with affected commitments, not a loss forecast',
    );
  });

  it('formats dollars and the throttle key', () => {
    expect(formatUsd(1234567)).toBe('$1,234,567');
    expect(throttleKey('SSO-1')).toBe('lastComment:SSO-1');
    expect(throttleKey('ABCDEFGHIJKLMNOPQRSTUVWXYZ-99999999').length).toBeLessThanOrEqual(64);
  });
});
