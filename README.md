# COMMITMENT OS

**Know who you'll let down before they find out.**

COMMITMENT OS links what Sales and Customer Success promised customers to the Jira epics that
deliver them. When an engineering date changes, it shows the business impact: which customers are
affected, the ARR exposure, the account owners, any account pages that may be stale, and a
Rovo-drafted customer update.

An Atlassian Forge app for Codegeist 2026 (Apps for Business Teams). Jira is required;
Confluence is optional.

> ARR exposure: revenue associated with affected commitments, not a loss forecast.

## Modules

| Module | Title | Purpose |
| --- | --- | --- |
| `jira:issuePanel` | Customer Impact | On an epic: affected customers, ARR exposure, owners, stale pages |
| `jira:globalPage` | Commitment Ledger | Every promise across customers and epics, filterable |
| `jira:adminPage` | COMMITMENT OS settings | Load or reset demo data, demo move, status thresholds, Teamwork Graph keys |
| `rovo:agent` | Commitment OS | Turns facts from our actions into words; never decides status |
| `action` (4) | get-commitment-impact, list-commitments, register-commitment, mark-customer-informed | The agent's only source of facts |

## Development

Requirements: Node.js 22.x or 24.x and the Forge CLI (`npm install -g @forge/cli@latest`),
logged in with `forge login`.

Install dependencies:

```powershell
npm install
```

Type-check (TypeScript strict):

```powershell
npm run typecheck
```

Run the tests (vitest):

```powershell
npm test
```

Watch mode while developing:

```powershell
npm run test:watch
```

Validate the manifest:

```powershell
forge lint
```

Deploy to the development environment:

```powershell
forge deploy -e development
```

Install on a site, first time only. Rerun with `--upgrade` after scope or permission changes:

```powershell
forge install --environment development --product jira --site <your-site>.atlassian.net
```

Stream logs from the development environment:

```powershell
forge logs -e development --since 15m
```

### Where things live

- `manifest.yml`: modules, resources, scopes. Scopes are justified in [SCOPES.md](SCOPES.md).
- `src/shared/contracts.ts`: the shared type contract between resolvers and UI.
- `src/engine/`: the deterministic status engine and impact calculations.
- `src/db/`: Forge SQL migrations and repositories.
- `src/jira/`: Jira REST reads.
- `src/services/`: shared workflows and validation.
- `src/resolvers/`: resolver handlers.
- `src/actions/`: Rovo action handlers.
- `src/demo/`, `src/services/demo.ts`: the demo data plan and the stepwise loader and reset.
- `src/graph/`: Teamwork Graph persisted queries ([setup](docs/TEAMWORK_GRAPH.md)).
- `src/confluence/`: Confluence account pages.
- `src/frontend/`: UI Kit entry points (`issue-panel.tsx`, `ledger.tsx`, `admin.tsx`).
- `prompts/agent.txt`: the Rovo agent prompt.
- `tests/`: vitest tests.
