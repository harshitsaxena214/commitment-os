# Install and try COMMITMENT OS (for judges)

About 5 minutes. You need an Atlassian Cloud site where you are a site admin. Jira is required;
Confluence is optional (it adds account pages and stale-page evidence).

## 1. Install

1. Open the install link from our Devpost submission.
2. Choose your site and **Jira**, review the requested scopes and approve. (What each scope is
   for: [SCOPES.md](SCOPES.md).)
3. Optional: if your site has Confluence, the installer offers to connect COMMITMENT OS to it
   too. Approve it to get Confluence account pages.
4. Make sure **Rovo** is turned on for the site (Atlassian Administration → Rovo). Everything
   except the Rovo agent and the "Draft customer updates" button works without it.

## 2. Load the demo

1. In Jira, open **Settings (cog) → Apps → COMMITMENT OS settings** (in the left menu, under Apps).
2. Click **Load demo data**. Each step gets a tick; it takes about a minute. It creates:
   - a company-managed project **Roadmap (ROAD)**, or uses an existing ROAD project;
   - 6 epics and 29 child work items, all dated relative to today;
   - 5 customers and 8 commitments, with statuses computed by the engine:
     4 on track, 2 at risk, 1 broken, 1 kept;
   - if Confluence is connected, a space **Accounts (ACCT)** with one page per customer.
3. Open **Apps → Commitment Ledger** (Jira top navigation). It shows 8 commitments and
   **ARR exposure $200K**.

ARR exposure always means revenue associated with affected commitments, not a loss forecast.

## 3. The demo move

1. Open **ROAD-1 "SSO for enterprise accounts"**.
2. Show the panel: click the **apps button** (four squares, next to the issue title) and choose
   **Customer Impact**. Jira adds issue panels this way, once per issue.
3. Move ROAD-1's **Due date 14 days later**, either in Jira or with **Move ROAD-1 by 14 days** on
   the settings page.
4. Within seconds the Customer Impact panel shows **3 affected commitments** (Northwind Freight,
   Kestrel Health, Tamarind Labs, all Broken, each with its reason) and **ARR exposure $410K**.
   The ledger now shows **$470K**. With Confluence connected, the three account pages are flagged
   as possibly containing outdated commitment information.
5. Click **Draft customer updates**. The Commitment OS agent opens in Rovo, calls
   `get-commitment-impact`, and drafts one honest email per affected customer from its account
   owner, using only the computed dates and statuses (no ARR in customer-facing text).
6. Try in Rovo chat: "What did we promise Larkspur Bank?" or
   "Which commitments are at risk this month?"

## Reset

**COMMITMENT OS settings → Reset demo data** removes everything the loader created (customers,
commitments, history, the demo work items and pages; the ROAD project goes to the Jira trash if
the loader created it). It asks for confirmation first.

You can load again straight away. Jira reserves the key of a project in its trash, so the next
demo project may be **ROAD2** (then ROAD3, and so on) with work items ROAD2-1 onwards.

## Optional: MCP and Teamwork Graph

- MCP tools for external AI clients: [docs/MCP.md](docs/MCP.md). A site admin must enable
  external MCP access first.
- Teamwork Graph context (owning team, linked pages): [docs/TEAMWORK_GRAPH.md](docs/TEAMWORK_GRAPH.md).
  Without the query keys the panel shows "Context: Jira REST" and works the same.
