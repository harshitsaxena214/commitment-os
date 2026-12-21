# COMMITMENT OS: Devpost drafts

> Know who you'll let down before they find out.

Category: **Apps for Business Teams**. Bonus categories: **Best Agents**, **Teamwork Graph**, **MCP**.

## Inspiration

Sales and Customer Success promise customers features by a date. Engineering tracks the work in
Jira epics. When an epic's date moves, nobody connects it to the promises riding on it, and the
customer usually finds out first.

## What it does

COMMITMENT OS links each customer commitment (customer, what was promised, promised date) to the
Jira epic that delivers it. When an engineer changes the epic's due date, status or resolution,
the app immediately:

- re-evaluates every linked commitment with a deterministic status engine
  (**Kept, On track, At risk, Broken**), each with a plain-English reason such as
  "Epic due 25 Jan is 5 days after the promised 20 Jan";
- records the slip in a history timeline (slipped, recovered, status changed);
- shows the business impact on the epic: affected customers, account owners and
  **ARR exposure** (revenue associated with affected commitments, not a loss forecast), with each
  customer counted once;
- posts one debounced comment on the epic so the engineering team sees who is affected;
- flags Confluence account pages that may contain outdated commitment information;
- lets a CSM click **Draft customer updates**, and Rovo drafts an honest email per customer from
  the computed facts.

A daily job catches time-based breaks (a promised date passing with the work still open).

## How we built it (Forge)

Built entirely on Forge, UI Kit and Forge SQL, with no external backend and no egress. It is
eligible for Runs on Atlassian.

| Part | Forge feature |
| --- | --- |
| Customer Impact panel | `jira:issuePanel` (UI Kit) |
| Commitment Ledger | `jira:globalPage` (UI Kit) |
| Settings, demo loader, thresholds | `jira:adminPage` (UI Kit) |
| Data | Forge SQL (`sql` module, migration runner): customers, promises, promise_events, settings |
| React to Jira changes | `trigger` on `avi:jira:updated:issue` and `avi:jira:deleted:issue`, with `ignoreSelf` and a changelog filter expression |
| Time-based breaks | daily `scheduledTrigger` |
| Agent | `rovo:agent` with 4 `action` modules |
| External agents | `rovo:mcp` exposing the same 4 actions, plus `app.rovo` metadata |
| Multi-app | Jira required, Confluence optional (`app.compatibility`) |

The status rules live in one pure TypeScript function (`src/engine/status.ts`), shared by the
panel, the ledger, the triggers, the Rovo actions and MCP, and covered by unit tests at every rule
boundary. The demo loader seeds every date relative to the day it runs, so the demo shows the same
statuses whenever it is installed.

## Best Agents

- **Agent:** "Commitment OS" (`rovo:agent`), prompt in `prompts/agent.txt`.
- **Actions:** `get-commitment-impact` (GET), `list-commitments` (GET),
  `register-commitment` (CREATE), `mark-customer-informed` (UPDATE).
- **Grounding:** statuses and ARR are computed in TypeScript. The agent never decides a status or
  invents a date, amount or commitment; it must call `get-commitment-impact` before drafting and
  say so when a fact is missing. Customer-facing drafts contain no ARR.
- **In context:** the panel's **Draft customer updates** button opens the agent with
  `@forge/bridge` `rovo.open` and a prefilled prompt for that epic.
- **Writes are confirmed:** the agent confirms details before registering a commitment and only
  marks a customer as informed after the user confirms.

## Teamwork Graph

- The Customer Impact panel reads the epic's **linked Confluence pages** and **owning team**
  through two Teamwork Graph persisted queries (`requestTeamworkGraph`, as the user).
- Scopes for every hop: `read:graph:issue:jira`, `read:graph:page:confluence`,
  `read:graph:user:atlassian`, `read:graph:team:atlassian`.
- Query keys are entered on the settings page. How to register the queries:
  `docs/TEAMWORK_GRAPH.md`.
- **Fallback:** without the keys, or if a query fails, it uses Jira REST (the epic's assignee,
  the stored account pages and the epic's remote links). The panel always shows which source it
  used: "Context: Teamwork Graph" or "Context: Jira REST".

## MCP

- One `rovo:mcp` module ("Commitment OS") exposes the 4 actions as tools for Rovo Studio custom
  agents and third-party MCP clients at `https://mcp.atlassian.com/forge/<appId>`.
- The tools run with the invoking user's Jira permissions and return the same engine-computed
  facts as the panel.
- Setup and example: `docs/MCP.md`. External access must first be enabled by a site admin.

## Challenges

- Keeping AI honest: all numbers come from deterministic code, and the agent only phrases them.
- Making a demo that behaves the same on any day: every seed date is relative to install day.
- Avoiding feedback loops: our own comment must not re-trigger us, so the trigger uses `ignoreSelf`.
  Comments are debounced to one per epic per 10 minutes, with an atomic claim in Forge SQL.

## What's next

- A Confluence macro showing a customer's commitments on its account page.
- Pulling commitments directly from CRM records.
