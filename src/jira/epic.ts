/**
 * Reads an epic from Jira and turns it into an EpicSnapshot for the status engine.
 *
 * - Issue fields: GET /rest/api/3/issue/{key} (summary, duedate, status.statusCategory,
 *   resolutiondate, statuscategorychangedate, assignee). Scope: read:jira-work.
 * - Children: POST /rest/api/3/search/jql with `parent = KEY`, paged by nextPageToken, counting
 *   open ones (status category not Done). Scope: read:jira-work.
 *
 * `as: 'user'` (resolvers, Rovo actions) applies the current user's Jira permissions.
 * `as: 'app'` is for triggers, which have no user.
 */
import api, { route } from '@forge/api';
import type { EpicSnapshot } from '../shared/contracts';
import { EPIC_FIELDS, type JiraIssueJson, normaliseIssueKey, parseEpicSnapshot } from './parse';

export type JiraPrincipal = 'user' | 'app';

/** Upper bound on children we page through for one epic. */
const MAX_CHILDREN = 1000;

type RequestJira = ReturnType<typeof api.asApp>['requestJira'];

function requestJira(as: JiraPrincipal): RequestJira {
  // Keep the method bound to its client.
  return (path, init) =>
    as === 'user' ? api.asUser().requestJira(path, init) : api.asApp().requestJira(path, init);
}

interface SearchPage {
  issues?: Array<{ fields?: { status?: { statusCategory?: { key?: string } } } }>;
  nextPageToken?: string;
}

async function countChildren(
  epicKey: string,
  as: JiraPrincipal,
): Promise<{ total: number; open: number }> {
  const request = requestJira(as);
  let total = 0;
  let open = 0;
  let nextPageToken: string | undefined;
  do {
    const body: Record<string, unknown> = {
      // epicKey has been validated by normaliseIssueKey and comes from Jira itself.
      jql: `parent = "${epicKey}"`,
      fields: ['status'],
      maxResults: 100,
    };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const response = await request(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`Jira search for children of ${epicKey} failed: HTTP ${response.status}`);
    }
    const page = (await response.json()) as SearchPage;
    for (const issue of page.issues ?? []) {
      total += 1;
      if (issue.fields?.status?.statusCategory?.key !== 'done') open += 1;
    }
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && total < MAX_CHILDREN);
  return { total, open };
}

let cachedSiteBaseUrl: string | null = null;

/** Site base URL (e.g. https://site.atlassian.net) from GET /rest/api/3/serverInfo (no scope needed). */
export async function siteBaseUrl(as: JiraPrincipal): Promise<string | undefined> {
  if (cachedSiteBaseUrl) return cachedSiteBaseUrl;
  try {
    const response = await requestJira(as)(route`/rest/api/3/serverInfo`, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { baseUrl?: string };
    if (body.baseUrl) cachedSiteBaseUrl = body.baseUrl;
    return body.baseUrl;
  } catch {
    return undefined;
  }
}

/**
 * Returns the epic snapshot, or null when the issue does not exist or the principal cannot see it.
 * Throws on invalid keys and on unexpected Jira errors.
 */
export async function fetchEpicSnapshot(
  epicKey: string,
  as: JiraPrincipal = 'user',
): Promise<EpicSnapshot | null> {
  const key = normaliseIssueKey(epicKey);
  if (!key) throw new Error(`"${epicKey}" is not a valid Jira issue key`);

  const response = await requestJira(as)(
    route`/rest/api/3/issue/${key}?fields=${EPIC_FIELDS.join(',')}`,
    { headers: { Accept: 'application/json' } },
  );
  if (response.status === 404 || response.status === 403) return null;
  if (!response.ok) {
    throw new Error(`Jira returned HTTP ${response.status} for issue ${key}`);
  }
  const issue = (await response.json()) as JiraIssueJson;
  // Use Jira's canonical key (the issue may have moved projects).
  const canonicalKey = normaliseIssueKey(issue.key) ?? key;
  const [children, baseUrl] = await Promise.all([
    countChildren(canonicalKey, as),
    siteBaseUrl(as),
  ]);
  return parseEpicSnapshot(issue, children, baseUrl);
}

export interface RemoteLink {
  title: string;
  url: string;
  /** e.g. "com.atlassian.confluence" for Confluence pages. */
  applicationType: string | null;
}

/**
 * Remote links of an issue: GET /rest/api/3/issue/{key}/remotelink (scope: read:jira-work).
 * Never throws; returns [] when they cannot be read.
 */
export async function fetchRemoteLinks(issueKey: string, as: JiraPrincipal = 'user'): Promise<RemoteLink[]> {
  const key = normaliseIssueKey(issueKey);
  if (!key) return [];
  try {
    const response = await requestJira(as)(route`/rest/api/3/issue/${key}/remotelink`, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return [];
    const body = (await response.json()) as Array<{
      object?: { url?: string; title?: string };
      application?: { type?: string; name?: string };
    }>;
    return (Array.isArray(body) ? body : [])
      .filter((l) => typeof l.object?.url === 'string')
      .map((l) => ({
        title: l.object?.title ?? l.object?.url ?? '',
        url: l.object?.url ?? '',
        applicationType: l.application?.type ?? null,
      }));
  } catch {
    return [];
  }
}
