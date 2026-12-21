/**
 * Input validation for writes. Pure: throws ValidationError with a message fit for the UI.
 */
import type { CustomerPromise, IsoDate, Settings, UpsertCustomerRequest } from '../shared/contracts';
import { isIsoDate } from '../engine/dates';
import { normaliseIssueKey } from '../jira/parse';

export class ValidationError extends Error {}

const MAX_DESCRIPTION = 2000;
const MAX_URL = 1024;
const MAX_NAME = 255;

function nonEmptyString(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ValidationError(`${field} is required`);
  }
  const trimmed = value.trim();
  if (trimmed.length > max) throw new ValidationError(`${field} must be at most ${max} characters`);
  return trimmed;
}

function optionalUrl(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > MAX_URL) {
    throw new ValidationError(`${field} must be a URL of at most ${MAX_URL} characters`);
  }
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('protocol');
  } catch {
    throw new ValidationError(`${field} must be an http(s) URL`);
  }
  return value;
}

function isoDate(value: unknown, field: string): IsoDate {
  if (!isIsoDate(value)) throw new ValidationError(`${field} must be a date in YYYY-MM-DD format`);
  return value;
}

function isoTimestampOrNull(value: unknown, field: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || Number.isNaN(new Date(value).getTime())) {
    throw new ValidationError(`${field} must be an ISO 8601 timestamp or null`);
  }
  return new Date(value).toISOString();
}

export function validateRegisterPromise(input: {
  customerId: unknown;
  epicKey: unknown;
  description: unknown;
  promisedDate: unknown;
  sourceUrl?: unknown;
}): {
  customerId: string;
  epicKey: string;
  description: string;
  promisedDate: IsoDate;
  sourceUrl: string | null;
} {
  const customerId = nonEmptyString(input.customerId, 'customerId', 36);
  const epicKey = normaliseIssueKey(input.epicKey);
  if (!epicKey) throw new ValidationError('epicKey must be a Jira issue key such as SSO-1');
  return {
    customerId,
    epicKey,
    description: nonEmptyString(input.description, 'description', MAX_DESCRIPTION),
    promisedDate: isoDate(input.promisedDate, 'promisedDate'),
    sourceUrl: optionalUrl(input.sourceUrl, 'sourceUrl'),
  };
}

export function validatePromisePatch(input: {
  description?: unknown;
  promisedDate?: unknown;
  sourceUrl?: unknown;
  customerInformedAt?: unknown;
}): Partial<Pick<CustomerPromise, 'description' | 'promisedDate' | 'sourceUrl' | 'customerInformedAt'>> {
  const patch: Partial<
    Pick<CustomerPromise, 'description' | 'promisedDate' | 'sourceUrl' | 'customerInformedAt'>
  > = {};
  if (input.description !== undefined) {
    patch.description = nonEmptyString(input.description, 'description', MAX_DESCRIPTION);
  }
  if (input.promisedDate !== undefined) {
    patch.promisedDate = isoDate(input.promisedDate, 'promisedDate');
  }
  if (input.sourceUrl !== undefined) patch.sourceUrl = optionalUrl(input.sourceUrl, 'sourceUrl');
  if (input.customerInformedAt !== undefined) {
    patch.customerInformedAt = isoTimestampOrNull(input.customerInformedAt, 'customerInformedAt');
  }
  return patch;
}

export function validateCustomer(input: Partial<UpsertCustomerRequest> | undefined): {
  id: string | undefined;
  name: string;
  arrUsd: number;
  ownerLabel: string;
  ownerAccountId: string | null;
  confluencePageId: string | null;
  confluencePageUrl: string | null;
} {
  if (!input) throw new ValidationError('Customer details are required');
  if (typeof input.arrUsd !== 'number' || !Number.isInteger(input.arrUsd) || input.arrUsd < 0) {
    throw new ValidationError('arrUsd must be a whole, non-negative number of US dollars');
  }
  if (input.arrUsd > 2_147_483_647) throw new ValidationError('arrUsd is too large');
  const optionalString = (v: unknown, field: string, max: number): string | null => {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string' || v.length > max) {
      throw new ValidationError(`${field} must be text of at most ${max} characters`);
    }
    return v;
  };
  return {
    id: input.id === undefined ? undefined : nonEmptyString(input.id, 'id', 36),
    name: nonEmptyString(input.name, 'name', MAX_NAME),
    arrUsd: input.arrUsd,
    ownerLabel: nonEmptyString(input.ownerLabel, 'ownerLabel', MAX_NAME),
    ownerAccountId: optionalString(input.ownerAccountId, 'ownerAccountId', 128),
    confluencePageId: optionalString(input.confluencePageId, 'confluencePageId', 64),
    confluencePageUrl: optionalUrl(input.confluencePageUrl, 'confluencePageUrl'),
  };
}

export function validateSettings(s: unknown): Settings {
  if (typeof s !== 'object' || s === null) throw new ValidationError('Settings are required');
  const { riskBufferDays, openChildRatio, lookaheadDays } = s as Record<string, unknown>;
  const wholeDays = (v: unknown, field: string): number => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 365) {
      throw new ValidationError(`${field} must be a whole number of days between 0 and 365`);
    }
    return v;
  };
  if (typeof openChildRatio !== 'number' || !(openChildRatio >= 0 && openChildRatio <= 1)) {
    throw new ValidationError('openChildRatio must be a number between 0 and 1');
  }
  return {
    riskBufferDays: wholeDays(riskBufferDays, 'riskBufferDays'),
    openChildRatio,
    lookaheadDays: wholeDays(lookaheadDays, 'lookaheadDays'),
  };
}
