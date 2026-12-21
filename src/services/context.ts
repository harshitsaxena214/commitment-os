/**
 * Context around an epic: who owns it, which Confluence pages talk about it, and which customer
 * account pages may contain outdated commitment information.
 *
 * Owning team and linked pages come from Teamwork Graph persisted queries when their keys are set
 * on the admin page. Otherwise (or when a query fails) they fall back to Jira REST: the epic
 * assignee's name, the customers' stored account pages and the epic's Jira remote links.
 * `contextSource` says which one was used, and the UI shows it.
 */
import type {
  ContextSource,
  EpicSnapshot,
  LinkedPage,
  PromiseEvent,
  PromiseWithCustomer,
  StalePage,
} from '../shared/contracts';
import { STALE_PAGE_WORDING, findStalePages, type PageMeta } from '../engine/stale';
import { getPageMeta } from '../confluence/pages';
import { fetchRemoteLinks, type JiraPrincipal } from '../jira/epic';
import { GraphQueryError, issueAri, parsePages, parseTeams, runPersistedQuery } from '../graph/teamworkGraph';
import { getIntegrationSettings } from '../db/integrationSettings';
import * as eventsDb from '../db/events';
import { newEvent } from './promises';

export interface EpicContext {
  contextSource: ContextSource;
  owningTeam: string | null;
  linkedPages: LinkedPage[];
}

/** Customer id -> account page metadata, shared across epics within one request. */
export type PageCache = Map<string, Promise<PageMeta | null>>;

export function newPageCache(): PageCache {
  return new Map();
}

function customerPageMeta(p: PromiseWithCustomer, cache: PageCache): Promise<PageMeta | null> {
  const c = p.customer;
  if (!c.confluencePageId) return Promise.resolve(null);
  let pending = cache.get(c.id);
  if (!pending) {
    const pageId = c.confluencePageId;
    pending = getPageMeta(pageId).then((meta) =>
      meta ? { title: meta.title, url: c.confluencePageUrl ?? meta.url, lastEditedAt: meta.lastEditedAt } : null,
    );
    cache.set(c.id, pending);
  }
  return pending;
}

async function pagesByCustomer(
  promises: readonly PromiseWithCustomer[],
  cache: PageCache,
): Promise<Map<string, PageMeta>> {
  const distinct = [...new Map(promises.map((p) => [p.customer.id, p])).values()];
  const metas = await Promise.all(distinct.map((p) => customerPageMeta(p, cache)));
  const map = new Map<string, PageMeta>();
  distinct.forEach((p, i) => {
    const meta = metas[i];
    if (meta) map.set(p.customer.id, meta);
  });
  return map;
}

/**
 * Stale account pages for one epic. Writes one PAGE_MAY_BE_STALE event per page and move, so the
 * history shows when the evidence first appeared. Never throws: evidence is optional.
 */
export async function stalePagesForEpic(
  epicKey: string,
  promises: readonly PromiseWithCustomer[],
  events: readonly PromiseEvent[],
  cache: PageCache = newPageCache(),
): Promise<StalePage[]> {
  try {
    const pages = await pagesByCustomer(promises, cache);
    if (pages.size === 0) return [];
    const findings = findStalePages(epicKey, promises, events, pages);
    const now = new Date().toISOString();
    await Promise.all(
      findings
        .filter((f) => !f.alreadyRecorded)
        .map((f) =>
          eventsDb.insertEvent(
            newEvent(f.promiseId, 'PAGE_MAY_BE_STALE', now, {
              note: `${f.page.pageTitle} ${STALE_PAGE_WORDING}. ${f.page.reason}.`,
            }),
          ),
        ),
    );
    return findings.map((f) => f.page);
  } catch (error) {
    console.warn(`stalePagesForEpic ${epicKey}:`, (error as Error).message);
    return [];
  }
}

function isConfluenceLink(link: { url: string; applicationType: string | null }): boolean {
  return link.applicationType === 'com.atlassian.confluence' || /\/wiki\//.test(link.url);
}

function dedupe(pages: LinkedPage[]): LinkedPage[] {
  const seen = new Set<string>();
  return pages.filter((p) => (seen.has(p.url) ? false : (seen.add(p.url), true)));
}

async function tryGraph<T>(label: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    const code = error instanceof GraphQueryError && error.code ? ` (${error.code})` : '';
    console.warn(`Teamwork Graph ${label} query failed${code}:`, (error as Error).message);
    return null;
  }
}

export async function resolveEpicContext(
  epic: EpicSnapshot,
  promises: readonly PromiseWithCustomer[],
  options: { cloudId?: string; as?: JiraPrincipal; cache?: PageCache } = {},
): Promise<EpicContext> {
  const cache = options.cache ?? newPageCache();
  const keys = await getIntegrationSettings().catch(() => ({
    twgLinkedPagesQueryKey: null,
    twgOwningTeamQueryKey: null,
  }));
  const ari = options.cloudId ? issueAri(options.cloudId, epic.id) : null;

  const [graphPages, graphTeams, customerPages] = await Promise.all([
    ari && keys.twgLinkedPagesQueryKey
      ? tryGraph('linked pages', async () => parsePages(await runPersistedQuery(keys.twgLinkedPagesQueryKey!, { id: ari })))
      : Promise.resolve(null),
    ari && keys.twgOwningTeamQueryKey
      ? tryGraph('owning team', async () => parseTeams(await runPersistedQuery(keys.twgOwningTeamQueryKey!, { id: ari })))
      : Promise.resolve(null),
    pagesByCustomer(promises, cache),
  ]);
  const usedGraph = graphPages !== null || graphTeams !== null;

  const linked: LinkedPage[] = (graphPages ?? []).map((p) => ({ title: p.title, url: p.url, source: 'teamwork-graph' }));
  for (const meta of customerPages.values()) {
    linked.push({ title: meta.title, url: meta.url, source: 'customer-page' });
  }
  for (const p of promises) {
    if (!p.customer.confluencePageId && p.customer.confluencePageUrl) {
      linked.push({ title: `${p.customer.name} account page`, url: p.customer.confluencePageUrl, source: 'customer-page' });
    }
  }
  if (graphPages === null) {
    const remote = await fetchRemoteLinks(epic.key, options.as ?? 'user');
    for (const link of remote.filter(isConfluenceLink)) {
      linked.push({ title: link.title || link.url, url: link.url, source: 'jira-remote-link' });
    }
  }

  const team = graphTeams && graphTeams.length > 0 ? graphTeams.join(', ') : null;
  return {
    contextSource: usedGraph ? 'teamwork-graph' : 'jira-rest',
    owningTeam: team ?? epic.assigneeName,
    linkedPages: dedupe(linked),
  };
}
