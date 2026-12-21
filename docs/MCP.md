# COMMITMENT OS over MCP

COMMITMENT OS exposes its four Rovo actions as MCP tools through one `rovo:mcp` module
(`commitment-os-mcp`, name "Commitment OS"). The tools are the same Forge functions the
Commitment OS agent uses, so every answer comes from the deterministic status engine: an MCP
client gets the same statuses, reasons and ARR exposure as the Jira panel.

## Tools

| Tool (action key) | Verb | What it does |
| --- | --- | --- |
| `get-commitment-impact` | GET | For one epic (`epicKey`): due date and slip, each customer commitment with its engine-computed status and reason, ARR exposure, account pages and owning team. |
| `list-commitments` | GET | Lists commitments, optionally filtered by `customerName` or `status` (`KEPT`, `ON_TRACK`, `AT_RISK`, `BROKEN`). |
| `register-commitment` | CREATE | Records a commitment on an epic (`customerName`, `epicKey`, `promisedDate`, `description`, optional `arrUsd`, `ownerLabel`). Creates the customer if new. The status is computed on save. |
| `mark-customer-informed` | UPDATE | Records that a customer was told about a change (`epicKey`, `customerName`, `note`). |

Tools run with the invoking user's Jira permissions: a user only gets facts about epics they can
browse. ARR figures always mean "ARR exposure: revenue associated with affected commitments, not
a loss forecast".

App metadata for discovery (`app.rovo`): tag `cmtos`, keywords `commitments`,
`customer-promises`, `arr`.

## Where the tools appear

1. **Rovo Studio custom agents.** Once the app is installed, a user building a custom agent in
   Rovo Studio can add the "Commitment OS" tools to it.
2. **Third-party MCP clients (Preview).** Each installed app exposes its tools at:

   ```
   https://mcp.atlassian.com/forge/c768a21d-5c7a-44a1-9be0-96d6bc93e3ea
   ```

   (`https://mcp.atlassian.com/forge/<appId>`, where `<appId>` is the UUID after
   `ari:cloud:ecosystem::app/` in `manifest.yml`.)

## Enable external MCP access (site or org admin)

External MCP exposure is off by default and is set per site.

1. Go to **Atlassian Administration → Apps → Sites → *your site* → Connected apps**.
2. Select **COMMITMENT OS** and open its app details.
3. Turn on the tools you want to expose (all four for the full experience).

## Connect a client

Add the endpoint above as a remote MCP server in your client. For example, in Claude Code:

```powershell
claude mcp add --transport http commitment-os https://mcp.atlassian.com/forge/c768a21d-5c7a-44a1-9be0-96d6bc93e3ea
```

On first use the client opens Atlassian's OAuth 2.1 consent screen: pick the site (only sites
where the app is installed and exposure is enabled are listed), review the app's scopes and
tools, and approve.

## Example

> Which commitments break if SSO ships 3 weeks late?

A client would call `list-commitments` to find the commitments on the SSO epic, then
`get-commitment-impact` for that epic to get each promised date, the current due date and the
statuses. The engine only evaluates the epic's real due date, so to answer "what if" the client
compares a due date 21 days later against each promised date: anything promised before the new
date would break. To see the engine's verdict for real, move the epic's due date in Jira; the
trigger re-evaluates within seconds and `get-commitment-impact` returns the new statuses.
