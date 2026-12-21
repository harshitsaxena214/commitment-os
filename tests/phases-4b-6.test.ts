import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  type Customer,
  type EpicSnapshot,
  type PromiseEvent,
  type PromiseWithCustomer,
} from '../src/shared/contracts';
import { evaluatePromise } from '../src/engine/status';
import { computeArrExposure } from '../src/engine/impact';
import { findStalePages, STALE_PAGE_WORDING } from '../src/engine/stale';
import {
  DEMO_CUSTOMERS,
  DEMO_EPICS,
  DEMO_MOVE,
  DEMO_PROMISES,
  accountPageBody,
  addDays,
} from '../src/demo/plan';
import { stateFromRecords } from '../src/services/demo';
import { pickIssueTypes } from '../src/jira/admin';
import { GraphQueryError, issueAri, parsePages, parseTeams } from '../src/graph/teamworkGraph';
import {
  getCommitmentImpact,
  impactParagraph,
  listCommitments,
  markInformed,
  parseStatus,
  registerCommitment,
} from '../src/actions/commitments';

const T = '2026-12-22';
const NOW = new Date(`${T}T09:00:00Z`);

function snapshot(epicId: string, dueOffset: number | null): EpicSnapshot {
  const spec = DEMO_EPICS.find((e) => e.id === epicId)!;
  return {
    key: `ROAD-${epicId.slice(1)}`,
    id: `1000${epicId.slice(1)}`,
    summary: spec.summary,
    statusCategory: spec.epicDone ? 'done' : 'indeterminate',
    dueDate: dueOffset === null ? null : addDays(T, dueOffset),
    resolutionDate: spec.epicDone ? T : null,
    childTotal: spec.children,
    childOpen: spec.children - spec.doneChildren,
    assigneeName: null,
    url: `https://example.atlassian.net/browse/ROAD-${epicId.slice(1)}`,
  };
}

function customer(id: string): Customer {
  const c = DEMO_CUSTOMERS.find((x) => x.id === id)!;
  return {
    id: c.id,
    name: c.name,
    arrUsd: c.arrUsd,
    ownerLabel: c.ownerLabel,
    ownerAccountId: null,
    confluencePageId: null,
    confluencePageUrl: null,
    createdAt: NOW.toISOString(),
  };
}

function evaluateAll(moved: boolean) {
  return DEMO_PROMISES.map((p) => {
    const spec = DEMO_EPICS.find((e) => e.id === p.epic)!;
    const due = moved && p.epic === DEMO_MOVE.epic ? DEMO_MOVE.newDueOffset : spec.dueOffset;
    const result = evaluatePromise({ promisedDate: addDays(T, p.promisedOffset) }, snapshot(p.epic, due), DEFAULT_SETTINGS, NOW);
    return { spec: p, status: result.status, customer: customer(p.customer) };
  });
}

describe('demo plan (default settings)', () => {
  it('loads with the statuses the demo script expects', () => {
    for (const r of evaluateAll(false)) expect([r.spec.id, r.status]).toEqual([r.spec.id, r.spec.expected]);
  });

  it('the demo move breaks the three SSO commitments and nothing else', () => {
    for (const r of evaluateAll(true)) expect([r.spec.id, r.status]).toEqual([r.spec.id, r.spec.expectedAfterMove]);
  });

  it('ledger shows $200K before the move, $410K on E1 and $470K after it', () => {
    expect(computeArrExposure(evaluateAll(false))).toBe(200_000);
    const after = evaluateAll(true);
    expect(computeArrExposure(after.filter((r) => r.spec.epic === 'E1'))).toBe(410_000);
    expect(computeArrExposure(after)).toBe(470_000);
  });

  it('dates are relative to T', () => {
    expect(addDays('2026-12-22', 21)).toBe('2027-01-12');
    expect(addDays('2027-02-27', 2)).toBe('2027-03-01');
  });

  it('account pages link the epic and escape customer text', () => {
    const body = accountPageBody(
      { ...DEMO_CUSTOMERS[0]!, about: 'A & B <script>' },
      [{ description: 'SSO', promisedDate: '2027-01-21', epicKey: 'ROAD-1', epicUrl: 'https://x.atlassian.net/browse/ROAD-1', epicDueDate: '2027-01-12' }],
    );
    expect(body).toContain('https://x.atlassian.net/browse/ROAD-1');
    expect(body).toContain('A &amp; B &lt;script&gt;');
    expect(body).not.toContain('<script>');
  });
});

describe('demo state', () => {
  it('reads progress from the recorded demo keys', () => {
    const state = stateFromRecords(
      new Map([
        ['demo:anchor', T],
        ['demo:project', 'ROAD|10001|created'],
        ['demo:epic:E1', 'ROAD-1|20001'],
        ['demo:step:project', 'done'],
        ['demo:step:epics', 'done'],
        ['demo:note:confluence', 'Confluence is not connected'],
        ['demo:move', 'applied'],
      ]),
    );
    expect(state).toMatchObject({
      anchorDate: T,
      project: { key: 'ROAD', id: '10001', createdByLoader: true },
      completedSteps: ['project', 'epics'],
      epicKeys: { E1: 'ROAD-1' },
      notes: ['Confluence is not connected'],
      demoMoveApplied: true,
    });
  });

  it('picks an epic-level type and a standard child type', () => {
    const types = pickIssueTypes([
      { id: '1', name: 'Sub-task', hierarchyLevel: -1, subtask: true },
      { id: '2', name: 'Task', hierarchyLevel: 0, subtask: false },
      { id: '3', name: 'Story', hierarchyLevel: 0, subtask: false },
      { id: '4', name: 'Epic', hierarchyLevel: 1, subtask: false },
    ]);
    expect(types?.epic.id).toBe('4');
    expect(types?.child.id).toBe('3');
    expect(pickIssueTypes([{ id: '2', name: 'Task', hierarchyLevel: 0, subtask: false }])).toBeNull();
  });
});

function event(promiseId: string, type: PromiseEvent['type'], createdAt: string): PromiseEvent {
  return { id: `${promiseId}-${type}-${createdAt}`, promiseId, type, oldStatus: null, newStatus: null, oldDueDate: null, newDueDate: null, slipDays: null, note: null, createdAt };
}

describe('stale account pages', () => {
  const northwind = customer('northwind');
  const promises = [{ id: 'p1', customer: northwind } as unknown as PromiseWithCustomer];
  const pages = new Map([['northwind', { title: 'Northwind Freight: account overview', url: 'https://x/wiki/p/1', lastEditedAt: '2026-12-22T08:00:00.000Z' }]]);

  it('flags a page edited before the latest move, with careful wording', () => {
    const findings = findStalePages('ROAD-1', promises, [event('p1', 'SLIPPED', '2026-12-23T10:00:00.000Z')], pages);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.page.reason).toBe('Page last edited 22 Dec 2026, before ROAD-1 moved on 23 Dec 2026');
    expect(findings[0]!.alreadyRecorded).toBe(false);
    expect(STALE_PAGE_WORDING).toBe('may contain outdated commitment information');
    expect(findings[0]!.page.reason).not.toMatch(/wrong/i);
  });

  it('does not flag a page edited after the move', () => {
    expect(findStalePages('ROAD-1', promises, [event('p1', 'SLIPPED', '2026-12-21T10:00:00.000Z')], pages)).toEqual([]);
  });

  it('ignores events that are not moves', () => {
    expect(findStalePages('ROAD-1', promises, [event('p1', 'CUSTOMER_INFORMED', '2026-12-23T10:00:00.000Z')], pages)).toEqual([]);
  });

  it('records the PAGE_MAY_BE_STALE event only once per move', () => {
    const events = [event('p1', 'STATUS_CHANGED', '2026-12-23T10:00:00.000Z'), event('p1', 'PAGE_MAY_BE_STALE', '2026-12-23T10:05:00.000Z')];
    expect(findStalePages('ROAD-1', promises, events, pages)[0]!.alreadyRecorded).toBe(true);
  });

  it('compares Jira-style offsets correctly', () => {
    const jiraStyle = new Map([['northwind', { ...pages.get('northwind')!, lastEditedAt: '2026-12-23T12:00:00.000+0530' }]]);
    // 12:00+05:30 is 06:30Z, before the 10:00Z move.
    expect(findStalePages('ROAD-1', promises, [event('p1', 'SLIPPED', '2026-12-23T10:00:00.000Z')], jiraStyle)).toHaveLength(1);
  });
});

describe('Teamwork Graph results', () => {
  it('builds the issue ARI', () => {
    expect(issueAri('cloud-1', '10001')).toBe('ari:cloud:jira:cloud-1:issue/10001');
  });

  it('reads pages from list and single nodes, without duplicates', () => {
    const pages = parsePages({
      data: {
        customQuery: {
          edges: [
            {
              node: {
                columns: [
                  {
                    key: 'pages',
                    value: {
                      __typename: 'CypherQueryResultListNode',
                      nodes: [
                        { id: 'a', data: { __typename: 'ConfluencePage', title: 'SSO spec', webUrl: 'https://x/wiki/1', lastUpdatedAt: '2026-12-01T00:00:00Z' } },
                        { id: 'b', data: { __typename: 'ConfluencePage', title: 'SSO spec', webUrl: 'https://x/wiki/1' } },
                      ],
                    },
                  },
                ],
              },
            },
            { node: { columns: [{ key: 'pages', value: { __typename: 'CypherQueryResultNode', data: { title: 'Rollout', webUrl: 'https://x/wiki/2' } } }] } },
          ],
        },
      },
    });
    expect(pages.map((p) => p.url)).toEqual(['https://x/wiki/1', 'https://x/wiki/2']);
  });

  it('reads team names and treats an empty answer as no context', () => {
    expect(parseTeams({ data: { customQuery: { edges: [{ node: { columns: [{ key: 'teams', value: { nodes: [{ data: { displayName: 'Identity' } }] } }] } }] } } })).toEqual(['Identity']);
    expect(parseTeams({ data: { customQuery: { edges: [] } } })).toEqual([]);
  });

  it('turns GraphQL errors (HTTP 200) into a GraphQueryError with the code', () => {
    try {
      parsePages({ data: { customQuery: null }, errors: [{ message: 'not found', extensions: { code: 'QUERY_NOT_FOUND' } }] });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(GraphQueryError);
      expect((error as GraphQueryError).code).toBe('QUERY_NOT_FOUND');
    }
  });
});

describe('Rovo actions validate before touching Jira or the database', () => {
  it('get-commitment-impact needs an epic key', async () => {
    expect(await getCommitmentImpact({})).toMatch(/^ERROR: epicKey is required/);
    expect(await getCommitmentImpact({ epicKey: 'not a key' })).toMatch(/^ERROR: "not a key" is not a Jira issue key/);
  });

  it('list-commitments rejects an unknown status', async () => {
    expect(await listCommitments({ status: 'late' })).toMatch(/^ERROR: status must be one of/);
  });

  it('register-commitment needs every required field', async () => {
    expect(await registerCommitment({ epicKey: 'ROAD-1' })).toMatch(/^ERROR: customerName is required/);
    expect(await registerCommitment({ customerName: 'Acme', epicKey: 'ROAD-1', promisedDate: '2027-01-01' })).toMatch(
      /^ERROR: description is required/,
    );
  });

  it('mark-customer-informed needs a note', async () => {
    expect(await markInformed({ epicKey: 'ROAD-1', customerName: 'Acme' })).toMatch(/^ERROR: note is required/);
  });

  it('parses statuses written in plain words', () => {
    expect(parseStatus('at risk')).toBe('AT_RISK');
    expect(parseStatus('on-track')).toBe('ON_TRACK');
    expect(parseStatus('BROKEN')).toBe('BROKEN');
  });

  it('summarises impact only from engine facts', () => {
    const kestrel = customer('kestrel');
    const text = impactParagraph({
      epic: snapshot('E1', 35),
      promises: [
        { id: 'p2', status: 'BROKEN', statusReason: 'Epic due 26 Jan is 3 days after the promised 23 Jan', customer: kestrel } as unknown as PromiseWithCustomer,
      ],
      affectedCount: 1,
      arrExposureUsd: 140_000,
      slipDays: 14,
      owners: [kestrel.ownerLabel],
      contextSource: 'jira-rest',
      stalePages: [],
      owningTeam: null,
      linkedPages: [],
    });
    expect(text).toContain('moved it 14 days later');
    expect(text).toContain('Kestrel Health (Broken: Epic due 26 Jan is 3 days after the promised 23 Jan)');
    expect(text).toContain('ARR exposure is $140,000 (revenue associated with affected commitments, not a loss forecast)');
  });
});
