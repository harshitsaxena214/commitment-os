/**
 * Jira writes used by the demo loader and reset (admin page only). Every call runs as the
 * current user, who must be a Jira administrator (checked by the resolver).
 *
 * Endpoints and scopes:
 *   GET    /rest/api/3/project/{key}?expand=issueTypes   read:jira-work
 *   GET    /rest/api/3/project/search                    read:jira-work
 *   POST   /rest/api/3/project                           manage:jira-configuration
 *   DELETE /rest/api/3/project/{key}                     manage:jira-configuration / manage:jira-project
 *   POST   /rest/api/3/issue, /rest/api/3/issue/bulk     write:jira-work
 *   PUT    /rest/api/3/issue/{key}                       write:jira-work
 *   GET    /rest/api/3/issue/{key}/transitions           read:jira-work
 *   POST   /rest/api/3/issue/{key}/transitions           write:jira-work
 *   DELETE /rest/api/3/issue/{key}                       write:jira-work
 */
import api, { route } from '@forge/api';
import { DEMO_PROJECT_DESCRIPTION } from '../demo/plan';
import type { ProjectOption } from '../shared/contracts';

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/** Error with the HTTP status and Jira's own message, for clear notes in the UI. */
export class JiraRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function errorText(response: { text: () => Promise<string> }): Promise<string> {
  try {
    const body = await response.text();
    const parsed = JSON.parse(body) as { errorMessages?: string[]; errors?: Record<string, string> };
    const parts = [...(parsed.errorMessages ?? []), ...Object.values(parsed.errors ?? {})];
    return parts.length > 0 ? parts.join('; ') : body.slice(0, 300);
  } catch {
    return '';
  }
}

async function fail(what: string, response: { status: number; text: () => Promise<string> }): Promise<never> {
  const detail = await errorText(response);
  throw new JiraRequestError(`${what} failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`, response.status);
}

export interface ProjectIssueType {
  id: string;
  name: string;
  hierarchyLevel: number;
  subtask: boolean;
}

export interface ProjectDetails extends ProjectOption {
  description: string;
  issueTypes: ProjectIssueType[];
}

/** The project with its issue types, or null when it does not exist, is in the trash or is not visible. */
export async function getProject(key: string): Promise<ProjectDetails | null> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/project/${key}?expand=${'issueTypes'}`, {
      headers: { Accept: 'application/json' },
    });
  if (response.status === 404 || response.status === 403) return null;
  if (!response.ok) return fail(`Reading project ${key}`, response);
  const body = (await response.json()) as {
    id: string;
    key: string;
    name: string;
    description?: string;
    deleted?: boolean;
    issueTypes?: Array<{ id: string; name: string; hierarchyLevel?: number; subtask?: boolean }>;
  };
  if (body.deleted) return null;
  return {
    id: String(body.id),
    key: body.key,
    name: body.name,
    description: body.description ?? '',
    issueTypes: (body.issueTypes ?? []).map((t) => ({
      id: String(t.id),
      name: t.name,
      hierarchyLevel: t.hierarchyLevel ?? (t.subtask ? -1 : 0),
      subtask: t.subtask === true,
    })),
  };
}

/** Software projects the user can see, for the project picker. */
export async function listSoftwareProjects(): Promise<ProjectOption[]> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/project/search?typeKey=${'software'}&maxResults=${'50'}&orderBy=${'name'}`, {
      headers: { Accept: 'application/json' },
    });
  if (!response.ok) return fail('Listing projects', response);
  const body = (await response.json()) as { values?: Array<{ id: string; key: string; name: string }> };
  return (body.values ?? []).map((p) => ({ id: String(p.id), key: p.key, name: p.name }));
}

/** Company-managed (classic) Kanban software project template. */
export const COMPANY_MANAGED_KANBAN = 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic';

export async function createSoftwareProject(key: string, name: string, leadAccountId: string): Promise<void> {
  const response = await api.asUser().requestJira(route`/rest/api/3/project`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      key,
      name,
      projectTypeKey: 'software',
      projectTemplateKey: COMPANY_MANAGED_KANBAN,
      leadAccountId,
      assigneeType: 'UNASSIGNED',
      description: DEMO_PROJECT_DESCRIPTION,
    }),
  });
  if (!response.ok) return fail(`Creating project ${key}`, response);
}

/** Moves the project to the Jira trash (recoverable by an admin for 60 days). */
export async function deleteProject(key: string): Promise<void> {
  const response = await api.asUser().requestJira(route`/rest/api/3/project/${key}?enableUndo=${'true'}`, {
    method: 'DELETE',
  });
  if (response.status === 404) return;
  if (!response.ok) return fail(`Deleting project ${key}`, response);
}

/** The epic type (hierarchy level 1) and a standard child type (level 0, not a subtask; Story first). */
export function pickIssueTypes(types: readonly ProjectIssueType[]): { epic: ProjectIssueType; child: ProjectIssueType } | null {
  const epic = types.find((t) => t.hierarchyLevel === 1 && !t.subtask);
  const standard = types.filter((t) => t.hierarchyLevel === 0 && !t.subtask);
  const child =
    standard.find((t) => t.name.toLowerCase() === 'story') ??
    standard.find((t) => t.name.toLowerCase() === 'task') ??
    standard[0];
  return epic && child ? { epic, child } : null;
}

export interface NewIssue {
  projectId: string;
  issueTypeId: string;
  summary: string;
  dueDate?: string | null;
  parentKey?: string;
}

export interface CreatedIssue {
  id: string;
  key: string;
}

function issueFields(issue: NewIssue): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    project: { id: issue.projectId },
    issuetype: { id: issue.issueTypeId },
    summary: issue.summary,
  };
  if (issue.dueDate) fields.duedate = issue.dueDate;
  if (issue.parentKey) fields.parent = { key: issue.parentKey };
  return fields;
}

export async function createIssue(issue: NewIssue): Promise<CreatedIssue> {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ fields: issueFields(issue) }),
  });
  if (!response.ok) return fail(`Creating "${issue.summary}"`, response);
  const body = (await response.json()) as { id: string; key: string };
  return { id: String(body.id), key: body.key };
}

/**
 * Bulk create (at most 50). Returns one entry per input, in input order: the created issue, or
 * null where Jira rejected that element (so the caller can record what exists and retry the rest).
 */
export async function createIssues(issues: readonly NewIssue[]): Promise<{ created: Array<CreatedIssue | null>; errors: string[] }> {
  if (issues.length === 0) return { created: [], errors: [] };
  if (issues.length > 50) throw new Error('Bulk create takes at most 50 issues');
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/bulk`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ issueUpdates: issues.map((i) => ({ fields: issueFields(i) })) }),
  });
  // 201 = all created; 400 can still carry partial successes.
  const body = (await response.json().catch(() => ({}))) as {
    issues?: Array<{ id: string; key: string }>;
    errors?: Array<{ failedElementNumber?: number; elementErrors?: { errorMessages?: string[]; errors?: Record<string, string> } }>;
  };
  const failed = new Set((body.errors ?? []).map((e) => e.failedElementNumber));
  const createdQueue = [...(body.issues ?? [])];
  const created = issues.map((_, index) => {
    if (failed.has(index)) return null;
    const next = createdQueue.shift();
    return next ? { id: String(next.id), key: next.key } : null;
  });
  const errors = (body.errors ?? []).map((e) => {
    const parts = [...(e.elementErrors?.errorMessages ?? []), ...Object.values(e.elementErrors?.errors ?? {})];
    return parts.join('; ') || 'rejected by Jira';
  });
  if (!response.ok && created.every((c) => c === null)) {
    throw new JiraRequestError(`Creating issues failed (HTTP ${response.status})${errors[0] ? `: ${errors[0]}` : ''}`, response.status);
  }
  return { created, errors };
}

export async function setDueDate(issueKey: string, dueDate: string): Promise<void> {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ fields: { duedate: dueDate } }),
  });
  if (!response.ok) return fail(`Setting the due date of ${issueKey}`, response);
}

/** Current status category of an issue ("new", "indeterminate", "done"). */
export async function statusCategoryOf(issueKey: string): Promise<string | null> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=${'status'}`, { headers: { Accept: 'application/json' } });
  if (!response.ok) return null;
  const body = (await response.json()) as { fields?: { status?: { statusCategory?: { key?: string } } } };
  return body.fields?.status?.statusCategory?.key ?? null;
}

/**
 * Move an issue to a status in the Done category, using whichever transition the workflow
 * offers. Returns false when it is already done; throws when no Done transition exists.
 */
export async function transitionToDone(issueKey: string): Promise<boolean> {
  if ((await statusCategoryOf(issueKey)) === 'done') return false;
  const list = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, { headers: { Accept: 'application/json' } });
  if (!list.ok) return fail(`Reading transitions of ${issueKey}`, list);
  const body = (await list.json()) as {
    transitions?: Array<{ id: string; name: string; to?: { statusCategory?: { key?: string } } }>;
  };
  const done = (body.transitions ?? []).find((t) => t.to?.statusCategory?.key === 'done');
  if (!done) throw new Error(`${issueKey} has no transition to a Done status in its workflow`);
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ transition: { id: done.id } }),
  });
  if (!response.ok) return fail(`Moving ${issueKey} to Done`, response);
  return true;
}

/** Delete an issue. Returns false when it no longer exists. */
export async function deleteIssue(issueKey: string): Promise<boolean> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?deleteSubtasks=${'true'}`, { method: 'DELETE' });
  if (response.status === 404) return false;
  if (!response.ok) return fail(`Deleting ${issueKey}`, response);
  return true;
}
