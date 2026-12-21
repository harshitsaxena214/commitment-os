/**
 * Confluence calls (optional product). Every function degrades: when Confluence is not connected
 * to this installation, or the user cannot see a page, callers get null/false and carry on.
 *
 * Endpoints and scopes (granular), all as the current user:
 *   GET    /wiki/api/v2/spaces?keys=        read:space:confluence
 *   POST   /wiki/api/v2/spaces               write:space:confluence  (falls back to POST /wiki/rest/api/space)
 *   GET    /wiki/api/v2/pages?space-id=&title=, GET /wiki/api/v2/pages/{id}   read:page:confluence
 *   POST   /wiki/api/v2/pages                write:page:confluence
 *   DELETE /wiki/api/v2/pages/{id}           delete:page:confluence
 */
import api, { route } from '@forge/api';

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

export interface ConfluenceSpace {
  id: string;
  key: string;
  name: string;
}

export interface ConfluencePageMeta {
  id: string;
  title: string;
  url: string;
  /** When the current version was created, i.e. the last edit. */
  lastEditedAt: string;
}

interface PageJson {
  id?: string | number;
  title?: string;
  version?: { createdAt?: string };
  _links?: { webui?: string; base?: string };
}

/** True when this installation can reach Confluence for the current user. */
export async function confluenceAvailable(): Promise<boolean> {
  try {
    const response = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/spaces?limit=${'1'}`, { headers: { Accept: 'application/json' } });
    return response.ok;
  } catch {
    return false;
  }
}

export async function findSpace(key: string): Promise<ConfluenceSpace | null> {
  const response = await api
    .asUser()
    .requestConfluence(route`/wiki/api/v2/spaces?keys=${key}`, { headers: { Accept: 'application/json' } });
  if (!response.ok) return null;
  const body = (await response.json()) as { results?: Array<{ id: string | number; key: string; name: string }> };
  const space = body.results?.[0];
  return space ? { id: String(space.id), key: space.key, name: space.name } : null;
}

/** Create a space with the v2 API, falling back to the v1 API where v2 creation is not offered. */
export async function createSpace(key: string, name: string, description: string): Promise<ConfluenceSpace> {
  const v2 = await api.asUser().requestConfluence(route`/wiki/api/v2/spaces`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ key, name, description: { value: description, representation: 'plain' } }),
  });
  if (v2.ok) {
    const body = (await v2.json()) as { id: string | number; key: string; name: string };
    return { id: String(body.id), key: body.key, name: body.name };
  }
  const v1 = await api.asUser().requestConfluence(route`/wiki/rest/api/space`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ key, name, description: { plain: { value: description, representation: 'plain' } } }),
  });
  if (!v1.ok) {
    throw new Error(`Creating the Confluence space ${key} failed (HTTP ${v2.status}, then ${v1.status})`);
  }
  const body = (await v1.json()) as { id: string | number; key: string; name: string };
  return { id: String(body.id), key: body.key, name: body.name };
}

function pageUrl(page: PageJson, base: string | undefined): string {
  const webui = page._links?.webui ?? '';
  const root = page._links?.base ?? base ?? '';
  return webui.startsWith('http') ? webui : `${root}${webui}`;
}

function toMeta(page: PageJson, base: string | undefined): ConfluencePageMeta | null {
  if (page.id === undefined) return null;
  return {
    id: String(page.id),
    title: page.title ?? '',
    url: pageUrl(page, base),
    lastEditedAt: page.version?.createdAt ?? '',
  };
}

export async function findPageByTitle(spaceId: string, title: string): Promise<ConfluencePageMeta | null> {
  const response = await api
    .asUser()
    .requestConfluence(route`/wiki/api/v2/pages?space-id=${spaceId}&title=${title}&status=${'current'}`, {
      headers: { Accept: 'application/json' },
    });
  if (!response.ok) return null;
  const body = (await response.json()) as { results?: PageJson[]; _links?: { base?: string } };
  const page = body.results?.[0];
  return page ? toMeta(page, body._links?.base) : null;
}

export async function createPage(spaceId: string, title: string, storageBody: string): Promise<ConfluencePageMeta> {
  const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ spaceId, status: 'current', title, body: { representation: 'storage', value: storageBody } }),
  });
  if (!response.ok) throw new Error(`Creating the page "${title}" failed (HTTP ${response.status})`);
  const page = (await response.json()) as PageJson;
  const meta = toMeta(page, undefined);
  if (!meta) throw new Error(`Confluence did not return an id for "${title}"`);
  return meta;
}

/** Title, URL and last-edited time of a page, or null when it cannot be read. Never throws. */
export async function getPageMeta(pageId: string): Promise<ConfluencePageMeta | null> {
  try {
    const response = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/pages/${pageId}`, { headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    return toMeta((await response.json()) as PageJson, undefined);
  } catch {
    return null;
  }
}

/** Returns false when the page no longer exists. */
export async function deletePage(pageId: string): Promise<boolean> {
  const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, { method: 'DELETE' });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`Deleting Confluence page ${pageId} failed (HTTP ${response.status})`);
  return true;
}
