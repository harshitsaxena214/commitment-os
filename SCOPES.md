# Scopes and permissions

Every scope in `manifest.yml` is listed here with the reason we need it. Keep this file in step
with the manifest. Adding or removing a scope is a major version change, so the app must be
redeployed and the installation upgraded (`forge install --upgrade`) before the change takes effect.

## Current scopes

| Scope | Why we need it | Used by |
| --- | --- | --- |
| `read:jira-work` | Read epics and their child issues: due date, status category, resolution date, assignee. Needed for status evaluation and the Customer Impact panel. Endpoints: `GET /rest/api/3/issue/{key}`, `POST /rest/api/3/search/jql` (children, `parent = KEY`), `GET /rest/api/3/mypermissions?permissions=ADMINISTER` (admin check for settings and reset). | `src/jira/epic.ts`, `src/jira/permissions.ts` |
| `write:jira-work` | Post the single, debounced impact comment on an epic when commitments newly become AT_RISK or BROKEN: `POST /rest/api/3/issue/{key}/comment` (as the app). | `src/services/epicComment.ts` |
| `manage:jira-project` | Demo loader only (admin page): create the company-managed `ROAD` project when it doesn't exist, or `ROAD2` onwards while a trashed project holds that key (`POST /rest/api/3/project`), and move it to the trash on reset if the loader created it (`DELETE /rest/api/3/project/{key}?enableUndo=true`). | `src/jira/admin.ts` |
| `manage:jira-configuration` | Paired with `manage:jira-project` for project creation (the project template, issue type scheme and board are configured with it). If `forge lint` reports it as unused, remove it. | `src/jira/admin.ts` |
| `read:space:confluence` | Demo loader: find the `ACCT` space (`GET /wiki/api/v2/spaces?keys=ACCT`) and check that Confluence is connected. | `src/confluence/pages.ts` |
| `write:space:confluence` | Demo loader: create the `ACCT` space when missing (`POST /wiki/api/v2/spaces`, falling back to `POST /wiki/rest/api/space`). The space is kept on reset, so there is no delete-space scope. | `src/confluence/pages.ts` |
| `read:page:confluence` | Read account pages' title, URL and last-edited time (`GET /wiki/api/v2/pages/{id}`, `GET /wiki/api/v2/spaces/{id}/pages?title=`) for stale-page evidence and linked pages. | `src/confluence/pages.ts`, `src/services/context.ts` |
| `write:page:confluence` | Demo loader: create one account page per customer (`POST /wiki/api/v2/pages`). | `src/services/demo.ts` |
| `delete:page:confluence` | Reset: delete the account pages the loader created (`DELETE /wiki/api/v2/pages/{id}`). | `src/services/demo.ts` |
| `read:graph:issue:jira` | Teamwork Graph: the epic (JiraWorkItem) in both persisted queries. | `src/graph/teamworkGraph.ts` |
| `read:graph:page:confluence` | Teamwork Graph: ConfluencePage nodes that link the epic. | `src/graph/teamworkGraph.ts` |
| `read:graph:user:atlassian` | Teamwork Graph: the epic's assignee (AtlassianUser), the hop between the work item and the team. | `src/graph/teamworkGraph.ts` |
| `read:graph:team:atlassian` | Teamwork Graph: the assignee's AtlassianTeam. | `src/graph/teamworkGraph.ts` |
| `storage:app` | Forge hosted app storage. All app data lives in Forge SQL (enabled by the `sql` module); no code calls the KVS or storage API. Kept so hosted storage keeps working; a candidate for removal after the hackathon once confirmed unneeded for Forge SQL. | Forge hosted storage |

`GET /rest/api/3/serverInfo` (site base URL for epic links) needs no scope.

Jira events `avi:jira:updated:issue` and `avi:jira:deleted:issue` (product triggers in
`src/triggers/handlers.ts`) require `read:jira-work`. Both triggers use `filter.ignoreSelf`, so our
own comment never re-enters the app. The daily `scheduledTrigger` needs no extra scope.

`GET /rest/api/3/issue/{key}/remotelink` (Confluence links on the epic, the Teamwork Graph
fallback) is covered by `read:jira-work`. Rovo actions need no extra scope; they reuse the same
Jira reads as the current user.

A missing Teamwork Graph scope does not fail the query: it silently returns fewer nodes. If
"Context: Teamwork Graph" shows but no team or pages appear, check these four scopes first, then
that the installation was upgraded after they were added.

The `rovo:mcp` module (`commitment-os-mcp`) exposes the same 4 actions as MCP tools and adds no
scope: tools run as the invoking user with the scopes above. External MCP access is off until a
site admin enables it ([docs/MCP.md](docs/MCP.md)).

`forge lint` is the source of truth for scopes. If it reports a missing or unused scope, follow it
and update this table.

## Non-scope permissions

| Permission | Why |
| --- | --- |
| `sql` module (`engine: mysql`) | Enables Forge SQL for the `customers`, `promises`, `promise_events` and `settings` tables. Adding it is a major version change. |
| `app.compatibility` (Jira required, Confluence optional) | Lets the same installation connect to Confluence for account pages, while every core feature works with Jira alone. |

