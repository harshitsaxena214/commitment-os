# Scopes and permissions

Every scope in `manifest.yml` is listed here with the reason we need it. Keep this file in step
with the manifest. Adding or removing a scope is a major version change, so the app must be
redeployed and the installation upgraded (`forge install --upgrade`) before the change takes effect.

## Current scopes (Phase 1)

| Scope | Why we need it | Used by |
| --- | --- | --- |
| `read:jira-work` | Read epics and their child issues: due date, status category, resolution date, assignee. Needed for status evaluation and the Customer Impact panel. Endpoints: `GET /rest/api/3/issue/{key}`, `POST /rest/api/3/search/jql` (children, `parent = KEY`), `GET /rest/api/3/mypermissions?permissions=ADMINISTER` (admin check for settings and reset). | `src/jira/epic.ts`, `src/jira/permissions.ts` |
| `write:jira-work` | Post the single, debounced impact comment on an epic when commitments newly become AT_RISK or BROKEN: `POST /rest/api/3/issue/{key}/comment` (as the app). | `src/services/epicComment.ts` |
| `storage:app` | Forge app storage APIs. Forge SQL is enabled by the `sql` module itself; this scope stays in case we keep any KVS data (for example, caches). Remove it if nothing ends up using KVS or the storage API. | Later phases |

`GET /rest/api/3/serverInfo` (site base URL for epic links) needs no scope.

Jira events `avi:jira:updated:issue` and `avi:jira:deleted:issue` (product triggers in
`src/triggers/handlers.ts`) require `read:jira-work`. Both triggers use `filter.ignoreSelf`, so our
own comment never re-enters the app. The daily `scheduledTrigger` needs no extra scope.

## Non-scope permissions

| Permission | Why |
| --- | --- |
| `sql` module (`engine: mysql`) | Enables Forge SQL for the `customers`, `promises`, `promise_events` and `settings` tables. Adding it is a major version change. |
| `app.compatibility` (Jira required, Confluence optional) | Lets the same installation connect to Confluence for account pages, while every core feature works with Jira alone. |

## Expected in later phases (not added yet)

| Scope | Why | Check before adding |
| --- | --- | --- |
| `read:chat:rovo` | Forge docs list it as enabling our actions for agents customers build (the `rovo:mcp` module). | Confirm with the `rovo:mcp` docs when we add MCP. |
| Confluence read scopes (granular, for example `read:page:confluence`) | Read account pages' title, last-edited date and body to detect stale pages. | Use `get-api-required-scopes` for each endpoint we call. |
| Teamwork Graph scopes | Owning team and linked pages via the Teamwork Graph API (Preview). | Confirm in the Teamwork Graph API docs. |
