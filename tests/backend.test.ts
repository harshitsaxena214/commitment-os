import { describe, expect, it } from 'vitest';
import { ARR_EXPOSURE_LABEL, DEFAULT_SETTINGS, RESOLVER_NAMES } from '../src/shared/contracts';
import { handlers } from '../src/resolvers/handlers';
import { ping } from '../src/actions/ping';
import {
  ValidationError,
  validateCustomer,
  validateRegisterPromise,
  validateSettings,
} from '../src/services/validation';
import { fromDbDateTime, rowToPromise, toDbDateTime } from '../src/db/mappers';
import { settingsFromRows } from '../src/db/settings';
import { normaliseIssueKey, parseEpicSnapshot } from '../src/jira/parse';
import { MIGRATIONS } from '../src/db/migrations';

const context = {};

describe('contract', () => {
  it('implements exactly the resolvers named in the contract', () => {
    expect(Object.keys(handlers).sort()).toEqual([...RESOLVER_NAMES].sort());
  });

  it('keeps the agreed default thresholds and ARR label', () => {
    expect(DEFAULT_SETTINGS).toEqual({ riskBufferDays: 5, openChildRatio: 0.4, lookaheadDays: 14 });
    expect(ARR_EXPOSURE_LABEL).toBe(
      'ARR exposure: revenue associated with affected commitments, not a loss forecast',
    );
  });

  it('ping action returns pong', async () => {
    expect(await ping()).toBe('pong');
  });
});

describe('resolvers reject bad input before touching Jira or the database', () => {
  it('getImpactForEpic needs a valid issue key', async () => {
    const r = await handlers.getImpactForEpic({ payload: { epicKey: 'not a key' }, context });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('registerPromise rejects an impossible date', async () => {
    const r = await handlers.registerPromise({
      payload: { customerId: 'c1', epicKey: 'SSO-1', description: 'x', promisedDate: '2027-02-30' },
      context,
    });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('upsertCustomer rejects negative ARR', async () => {
    const r = await handlers.upsertCustomer({
      payload: { name: 'Northwind', arrUsd: -1, ownerLabel: 'Priya' },
      context,
    });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });
});

describe('validation', () => {
  it('normalises the epic key and trims text', () => {
    expect(
      validateRegisterPromise({
        customerId: 'c1',
        epicKey: ' sso-1 ',
        description: '  SSO live  ',
        promisedDate: '2027-01-30',
      }),
    ).toEqual({
      customerId: 'c1',
      epicKey: 'SSO-1',
      description: 'SSO live',
      promisedDate: '2027-01-30',
      sourceUrl: null,
    });
  });

  it('rejects JQL-looking keys', () => {
    expect(normaliseIssueKey('SSO-1" OR project = X')).toBeNull();
    expect(() =>
      validateRegisterPromise({
        customerId: 'c1',
        epicKey: 'SSO-1 OR 1=1',
        description: 'x',
        promisedDate: '2027-01-30',
      }),
    ).toThrow(ValidationError);
  });

  it('rejects non-http source URLs', () => {
    expect(() =>
      validateRegisterPromise({
        customerId: 'c1',
        epicKey: 'SSO-1',
        description: 'x',
        promisedDate: '2027-01-30',
        sourceUrl: 'javascript:alert(1)',
      }),
    ).toThrow('sourceUrl must be an http(s) URL');
  });

  it('accepts zero ARR and rejects fractional ARR', () => {
    expect(validateCustomer({ name: 'A', arrUsd: 0, ownerLabel: 'B' }).arrUsd).toBe(0);
    expect(() => validateCustomer({ name: 'A', arrUsd: 10.5, ownerLabel: 'B' })).toThrow(
      ValidationError,
    );
  });

  it('validates settings ranges', () => {
    expect(validateSettings({ riskBufferDays: 5, openChildRatio: 0.4, lookaheadDays: 14 })).toEqual(
      DEFAULT_SETTINGS,
    );
    expect(() =>
      validateSettings({ riskBufferDays: 5, openChildRatio: 1.5, lookaheadDays: 14 }),
    ).toThrow(ValidationError);
  });
});

describe('database mapping', () => {
  it('round-trips timestamps through DATETIME(3)', () => {
    expect(toDbDateTime('2026-12-21T09:30:00.123Z')).toBe('2026-12-21 09:30:00.123');
    expect(fromDbDateTime('2026-12-21 09:30:00.123')).toBe('2026-12-21T09:30:00.123Z');
    expect(fromDbDateTime('2026-12-21 09:30:00')).toBe('2026-12-21T09:30:00.000Z');
  });

  it('maps a promise row to the contract type', () => {
    expect(
      rowToPromise({
        id: 'p1',
        customer_id: 'c1',
        epic_key: 'SSO-1',
        epic_id: '10001',
        description: 'SSO',
        promised_date: '2027-01-30',
        source_url: null,
        status: 'BROKEN',
        status_reason: 'Epic due 4 Feb is 5 days after the promised 30 Jan',
        last_evaluated_at: '2026-12-21 09:30:00.000',
        customer_informed_at: null,
        created_at: '2026-12-21 09:30:00.000',
      }),
    ).toMatchObject({
      customerId: 'c1',
      promisedDate: '2027-01-30',
      status: 'BROKEN',
      lastEvaluatedAt: '2026-12-21T09:30:00.000Z',
      customerInformedAt: null,
    });
  });

  it('reads settings over defaults and ignores junk', () => {
    expect(
      settingsFromRows([
        { key: 'riskBufferDays', value: '7' },
        { key: 'lookaheadDays', value: 'abc' },
        { key: 'unknown', value: '1' },
      ]),
    ).toEqual({ riskBufferDays: 7, openChildRatio: 0.4, lookaheadDays: 14 });
  });

  it('has one idempotent statement per migration, in order', () => {
    expect(MIGRATIONS.map(([name]) => name)).toEqual([
      'v001_create_customers',
      'v002_create_promises',
      'v003_create_promise_events',
      'v004_create_settings',
    ]);
    for (const [, statement] of MIGRATIONS) {
      expect(statement).toMatch(/^CREATE TABLE IF NOT EXISTS /);
      expect(statement).not.toContain(';');
    }
  });
});

describe('Jira parsing', () => {
  const issue = {
    id: '10001',
    key: 'SSO-1',
    self: 'https://example.atlassian.net/rest/api/3/issue/10001',
    fields: {
      summary: 'SAML SSO',
      duedate: '2027-02-04',
      status: { statusCategory: { key: 'indeterminate' } },
      resolutiondate: null,
      statuscategorychangedate: '2026-12-01T10:00:00.000+0000',
      assignee: { displayName: 'Sam Ortiz' },
    },
  };

  it('builds an EpicSnapshot', () => {
    expect(parseEpicSnapshot(issue, { total: 12, open: 7 })).toEqual({
      key: 'SSO-1',
      id: '10001',
      summary: 'SAML SSO',
      statusCategory: 'indeterminate',
      dueDate: '2027-02-04',
      resolutionDate: null,
      childTotal: 12,
      childOpen: 7,
      assigneeName: 'Sam Ortiz',
      url: 'https://example.atlassian.net/browse/SSO-1',
    });
  });

  it('builds browse links from the site base URL, not the API gateway', () => {
    const viaGateway = {
      ...issue,
      self: 'https://api.atlassian.com/ex/jira/82915058/rest/api/3/issue/10001',
    };
    expect(parseEpicSnapshot(viaGateway, { total: 0, open: 0 }).url).toBe('/browse/SSO-1');
    expect(
      parseEpicSnapshot(viaGateway, { total: 0, open: 0 }, 'https://one.atlassian.net/').url,
    ).toBe('https://one.atlassian.net/browse/SSO-1');
  });

  it('falls back to the Done transition date when a done epic has no resolution date', () => {
    const done = {
      ...issue,
      fields: { ...issue.fields, status: { statusCategory: { key: 'done' } } },
    };
    expect(parseEpicSnapshot(done, { total: 0, open: 0 }).resolutionDate).toBe('2026-12-01');
  });
});
