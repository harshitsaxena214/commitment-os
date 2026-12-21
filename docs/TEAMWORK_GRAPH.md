# Teamwork Graph setup (optional)

With two persisted Cypher queries registered, the Customer Impact panel shows
**Context: Teamwork Graph** with the epic's owning team and the Confluence pages that link it.
Without them it shows **Context: Jira REST** and falls back to the epic assignee, the customers'
account pages and the epic's Jira remote links. Everything else works either way.

New Forge apps can't run raw Cypher, so each query is registered once and then run by its
`queryKey` (`src/graph/teamworkGraph.ts`, backend, `api.asUser().requestTeamworkGraph`).

## The two queries

Both take one parameter, `id`, the epic's Jira issue ARI:
`ari:cloud:jira:<cloudId>:issue/<issueId>`.

**1. Linked pages** (work item → Confluence pages that link it)

```cypher
MATCH (page:ConfluencePage)-[:content_entity_links_entity]->(item:JiraWorkItem {ari: $id}) RETURN collect(distinct page) as pages
```

**2. Owning team** (work item → assignee → their teams)

```cypher
MATCH (item:JiraWorkItem {ari: $id})<-[:atlassian_user_assigned_jira_work_item]-(user:AtlassianUser)-[:atlassian_user_is_in_atlassian_team]->(team:AtlassianTeam) RETURN collect(distinct team) as teams
```

Scopes in `manifest.yml` (one per object type the query touches, including the user hop):
`read:graph:issue:jira`, `read:graph:page:confluence`, `read:graph:user:atlassian`,
`read:graph:team:atlassian`. A missing scope returns empty results, not an error.

## Find a test ARI

1. Cloud id: open `https://<your-site>.atlassian.net/_edge/tenant_info` and copy `cloudId`.
2. Issue id: open `https://<your-site>.atlassian.net/rest/api/3/issue/ROAD-1?fields=summary` and
   copy `id` (a number, not the key).
3. ARI: `ari:cloud:jira:<cloudId>:issue/<id>`.

## Register in the Query Builder

1. Open https://teamwork-graph.atlassian.com/query-builder and sign in with the account you use on
   your development site. Pick that site.
2. Paste query 1. Add the parameter `id` with type `ARI` (required). Run it with the test ARI.
   It's fine if it returns nothing yet: link the epic from a Confluence page (paste the epic's
   URL on the page) and run again after a minute.
3. Submit it for registration against the COMMITMENT OS app. The app id is in `manifest.yml`
   (`app.id`, `ari:cloud:ecosystem::app/c768a21d-…`). Name it `commitment-os-linked-pages`.
4. Repeat for query 2 and name it `commitment-os-owning-team`. For it to return a team, the epic
   needs an assignee who belongs to an Atlassian team.
5. Open the **Saved queries** tab and copy each query's `queryKey`.

Alternative to steps 3 to 5: register with REST (signed in as the same account):

```http
POST https://<your-site>.atlassian.net/gateway/api/twg/cypher-queries
Content-Type: application/json

{
  "appId": "ari:cloud:ecosystem::app/c768a21d-5c7a-44a1-9be0-96d6bc93e3ea",
  "name": "commitment-os-linked-pages",
  "cypher": "<query 1 as one line>",
  "paramsSchema": [{ "name": "id", "type": "ARI", "required": true }]
}
```

The response has `queryKey`. A new query can take about a minute before it runs; until then the
app logs `QUERY_NOT_FOUND` and the panel stays on Jira REST.

## Where the keys go

Jira → Apps → **COMMITMENT OS settings** → **Teamwork Graph**: paste the keys into
**Linked pages query key** and **Owning team query key**, then **Save query keys**. They're stored
in the `settings` table (`twg:linkedPagesQueryKey`, `twg:owningTeamQueryKey`). Clear a field to
go back to Jira REST.

## Check it

Open an epic with commitments. The panel footer should read
`Context: Teamwork Graph · Owning team: <team>`. Clear the keys and it reads
`Context: Jira REST · Epic assignee: <name>`. If the query fails (for example `QUERY_NOT_FOUND`),
the panel falls back to Jira REST and `forge logs` shows the reason.
