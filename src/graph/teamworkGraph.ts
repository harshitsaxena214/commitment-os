/**
 * Teamwork Graph persisted queries.
 *
 * New Forge apps cannot run raw Cypher, so the two queries below are registered once (TWG Labs
 * Query Builder or POST /gateway/api/twg/cypher-queries) and executed by key with the GraphQL
 * `customQuery` field. Calls run as the user, so results respect what the user can see.
 * Scopes (manifest): read:graph:issue:jira, read:graph:page:confluence, read:graph:user:atlassian,
 * read:graph:team:atlassian. A missing scope silently returns empty results, so an empty answer
 * is treated as "no context", never as an error.
 *
 * Execution errors arrive as HTTP 200 with `errors[].extensions.code` (e.g. QUERY_NOT_FOUND).
 */
import api from '@forge/api';

/** Cypher for the linked-pages query. Parameter: $id = the epic's Jira issue ARI. */
export const LINKED_PAGES_CYPHER =
  'MATCH (page:ConfluencePage)-[:content_entity_links_entity]->(item:JiraWorkItem {ari: $id}) ' +
  'RETURN collect(distinct page) as pages';

/** Cypher for the owning-team query. Parameter: $id = the epic's Jira issue ARI. */
export const OWNING_TEAM_CYPHER =
  'MATCH (item:JiraWorkItem {ari: $id})<-[:atlassian_user_assigned_jira_work_item]-(user:AtlassianUser)' +
  '-[:atlassian_user_is_in_atlassian_team]->(team:AtlassianTeam) ' +
  'RETURN collect(distinct team) as teams';

export const CUSTOM_QUERY = `query commitmentOs_customQuery($queryKey: String!, $queryParams: CypherRequestParams) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 25) {
    edges {
      node {
        columns {
          key
          value {
            __typename
            ... on CypherQueryResultNode {
              id
              data {
                __typename
                ... on ConfluencePage { title webUrl lastUpdatedAt }
                ... on AtlassianTeam { displayName }
              }
            }
            ... on CypherQueryResultListNode {
              nodes {
                id
                data {
                  __typename
                  ... on ConfluencePage { title webUrl lastUpdatedAt }
                  ... on AtlassianTeam { displayName }
                }
              }
            }
          }
        }
      }
    }
  }
}`;

export function issueAri(cloudId: string, issueId: string): string {
  return `ari:cloud:jira:${cloudId}:issue/${issueId}`;
}

export class GraphQueryError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
  ) {
    super(message);
  }
}

type NodeData = Record<string, unknown> & { __typename?: string };

interface ResultNode {
  id?: string;
  data?: NodeData | null;
}

interface ColumnValue {
  __typename?: string;
  id?: string;
  data?: NodeData | null;
  nodes?: ResultNode[] | null;
}

export interface CustomQueryResponse {
  data?: {
    customQuery?: {
      edges?: Array<{ node?: { columns?: Array<{ key?: string; value?: ColumnValue | null }> } }>;
    } | null;
  } | null;
  errors?: Array<{ message?: string; extensions?: { code?: string } }>;
}

/** Every node's data in the response, flattening single nodes and lists. Pure. */
export function collectNodeData(response: CustomQueryResponse): NodeData[] {
  const firstError = response.errors?.[0];
  if (firstError) {
    throw new GraphQueryError(
      firstError.message ?? 'Teamwork Graph query failed',
      firstError.extensions?.code ?? null,
    );
  }
  const out: NodeData[] = [];
  for (const edge of response.data?.customQuery?.edges ?? []) {
    for (const column of edge.node?.columns ?? []) {
      const value = column.value;
      if (!value) continue;
      if (value.data) out.push(value.data);
      for (const n of value.nodes ?? []) if (n.data) out.push(n.data);
    }
  }
  return out;
}

export interface GraphPage {
  title: string;
  url: string;
  lastUpdatedAt: string | null;
}

export function parsePages(response: CustomQueryResponse): GraphPage[] {
  const seen = new Set<string>();
  const pages: GraphPage[] = [];
  for (const d of collectNodeData(response)) {
    const url = typeof d.webUrl === 'string' ? d.webUrl : null;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    pages.push({
      title: typeof d.title === 'string' && d.title ? d.title : url,
      url,
      lastUpdatedAt: typeof d.lastUpdatedAt === 'string' ? d.lastUpdatedAt : null,
    });
  }
  return pages;
}

export function parseTeams(response: CustomQueryResponse): string[] {
  const names = collectNodeData(response)
    .map((d) => (typeof d.displayName === 'string' ? d.displayName.trim() : ''))
    .filter(Boolean);
  return [...new Set(names)];
}

/** Run a persisted query as the current user. Throws GraphQueryError on any failure. */
export async function runPersistedQuery(
  queryKey: string,
  params: Record<string, string>,
): Promise<CustomQueryResponse> {
  const response = await api.asUser().requestTeamworkGraph(CUSTOM_QUERY, { queryKey, queryParams: params });
  if (!response.ok) {
    throw new GraphQueryError(`Teamwork Graph returned HTTP ${response.status}`, null);
  }
  return (await response.json()) as CustomQueryResponse;
}
