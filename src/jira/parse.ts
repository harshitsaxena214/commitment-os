/**
 * Pure parsing of Jira REST responses into contract types. No I/O, so it is unit-tested.
 */
import type { EpicSnapshot, StatusCategory } from '../shared/contracts';
import { utcDateOfTimestamp } from '../engine/dates';

/** Fields we request from GET /rest/api/3/issue/{key}. */
export const EPIC_FIELDS = [
  'summary',
  'duedate',
  'status',
  'resolutiondate',
  'statuscategorychangedate',
  'assignee',
] as const;

/** Canonical Jira issue key, e.g. "SSO-1". Used to validate input before it reaches JQL. */
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/;

export function normaliseIssueKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const key = value.trim().toUpperCase();
  return ISSUE_KEY.test(key) ? key : null;
}

export interface JiraIssueJson {
  id?: string;
  key?: string;
  self?: string;
  fields?: {
    summary?: string;
    duedate?: string | null;
    status?: { statusCategory?: { key?: string } };
    resolutiondate?: string | null;
    statuscategorychangedate?: string | null;
    assignee?: { displayName?: string } | null;
  };
}

export function toStatusCategory(key: string | undefined): StatusCategory {
  if (key === 'done') return 'done';
  if (key === 'indeterminate') return 'indeterminate';
  return 'new';
}

/**
 * "https://site.atlassian.net/rest/api/3/issue/1" -> "https://site.atlassian.net".
 * Returns '' for gateway URLs (api.atlassian.com), which is what app calls see in `self`.
 */
export function siteOrigin(self: string | undefined): string {
  if (!self) return '';
  try {
    const url = new URL(self);
    return url.hostname === 'api.atlassian.com' ? '' : url.origin;
  } catch {
    return '';
  }
}

/**
 * @param siteBaseUrl The site's base URL from /rest/api/3/serverInfo, e.g.
 *   "https://site.atlassian.net". Preferred over `issue.self` for browse links.
 */
export function parseEpicSnapshot(
  issue: JiraIssueJson,
  children: { total: number; open: number },
  siteBaseUrl?: string,
): EpicSnapshot {
  const fields = issue.fields ?? {};
  const key = issue.key ?? '';
  const statusCategory = toStatusCategory(fields.status?.statusCategory?.key);
  // Resolution date as a UTC calendar date. If a done epic has no resolution date (some
  // workflows never set one), fall back to when it entered the Done category.
  let resolutionDate = fields.resolutiondate ? utcDateOfTimestamp(fields.resolutiondate) : null;
  if (resolutionDate === null && statusCategory === 'done' && fields.statuscategorychangedate) {
    resolutionDate = utcDateOfTimestamp(fields.statuscategorychangedate);
  }
  const origin = (siteBaseUrl ?? '').replace(/\/+$/, '') || siteOrigin(issue.self);
  return {
    key,
    id: issue.id ?? '',
    summary: fields.summary ?? '',
    statusCategory,
    dueDate: fields.duedate ? fields.duedate.slice(0, 10) : null,
    resolutionDate,
    childTotal: children.total,
    childOpen: children.open,
    assigneeName: fields.assignee?.displayName ?? null,
    url: origin ? `${origin}/browse/${key}` : `/browse/${key}`,
  };
}
