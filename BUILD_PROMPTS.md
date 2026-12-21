# COMMITMENT OS: Claude Code build prompts, phase by phase

Deadline: **Wed Dec 23, 01:30 IST** (Tue Dec 22, 12:00 PST). Aim to submit by **Tue 18:00 IST**.

## How to use this file

0. Open PowerShell, run `D:` then `cd D:\`, then start `claude`. Paste the master prompt and
   Phase 1. Claude Code gives you the `forge create` command; you run it, then reopen
   `claude` inside `D:\commitment-os` for every later phase.
1. Put this file in the repo root as `BUILD_PROMPTS.md` so both of you can see it.
2. Each developer runs their own Claude Code session in the same repo. Pull before each phase.
3. In every new session, paste the **Master context prompt** first, then the prompt for your phase.
4. After each phase: run the checks it lists, read the diff, then commit and push **yourself**.
5. Phases marked **∥** run in parallel: Dev 1 does backend, Dev 2 does frontend.

| Phase | Who | Time box (IST) | Can cut? |
|---|---|---|---|
| 1. Scaffold and shared contract | Both, together | Mon 00:30 – 02:00 | No |
| 2. Data layer and status engine ∥ 4A. Panel and ledger on mock data | Dev 1 ∥ Dev 2 | Mon 09:00 – 13:00 | No |
| 3. Triggers and impact ∥ 4B. Admin page and demo loader | Dev 1 ∥ Dev 2 | Mon 13:00 – 17:00 | No |
| 5. Rovo agent, actions and button | Dev 1 actions, Dev 2 button | Mon 17:00 – 20:00 | No |
| 6. Knowledge layer and Teamwork Graph | Dev 1 | Mon 20:00 – 23:00 | Partly |
| 7. MCP | Dev 1 | Mon 23:00 – 24:00 | Yes |
| 8. Hardening and fresh-install test | Both | Tue 09:00 – 13:00 | No |

**Feature freeze: Mon 24:00 IST.** Tuesday is for testing, the video and Devpost.

If you fall behind, cut in this order: Confluence macro → extra Teamwork Graph queries → MCP → ledger filters.
Never cut: status engine, trigger, issue panel, demo loader, Rovo drafts.

---

## Master context prompt (paste first in every session)

```
You are helping me build COMMITMENT OS, an Atlassian Forge app for the Codegeist 2026 hackathon.
Deadline: Tue Dec 22 2026, 12:00 PST. Judges install the app on a fresh Atlassian site from an
install link and test it themselves, so everything must work with no manual setup except one
"Load demo data" click.

PRODUCT (one line): connects what Sales/Customer Success promised customers to the Jira epics that
deliver it, and turns an engineering date change into business impact: affected customers,
ARR exposure, account owners, stale account pages, and Rovo-drafted customer updates.
Tagline: "Know who you'll let down before they find out."
Category: Apps for Business Teams. Bonus targets: Best Agents, Teamwork Graph, MCP.

PROJECT LOCATION: Windows, D: drive. The app lives in D:\commitment-os. Create and change
files only inside that folder. Use PowerShell-compatible commands.

NON-NEGOTIABLE RULES
1. Never run git commit, git push, git reset, git rebase or anything that changes git history,
   and never stage files for me. I commit and push myself. You may run git status and git diff.
2. Never run forge login or forge site provision. You may run forge lint and
   forge deploy -e development. Ask me before forge install, forge install --upgrade,
   or any production deploy.
3. Promise statuses and ARR numbers are computed deterministically in TypeScript. Rovo never
   decides a status or invents a date, amount or commitment. Rovo only turns facts returned
   by our actions into words.
4. Before using any Forge API or manifest key, check the current docs on developer.atlassian.com
   (Forge SQL, product events, scheduled triggers, UI Kit, rovo:agent, the action module,
   rovo:mcp, @forge/bridge rovo API, Teamwork Graph API, app compatibility for Jira+Confluence).
   Do not guess. Run forge lint after every manifest change and fix every error.
5. UI: Forge UI Kit (@forge/react) only, Atlassian design tokens, calm neutral surfaces.
   Status colour appears only on Lozenge components. No gradients, glow or neon colours.
6. TypeScript strict mode. src/shared/contracts.ts is the single source of truth for types
   shared by resolvers and UI. Never change a contract without telling me, because my teammate
   builds against it in parallel.
7. Do only the phase I give you. At the end print: files changed, commands to verify,
   a manual test script, and anything left undone.

ARCHITECTURE
- Jira is the required app; Confluence is optional (multi-app compatibility). Every core
  feature must work with Jira only.
- Forge SQL tables: customers, promises, promise_events, settings.
- One pure status engine (src/engine/status.ts) used by triggers, resolvers, Rovo actions and MCP.
- Product trigger on Jira issue updates (due date, status, resolution) + daily scheduled trigger.
- UI: jira:issuePanel "Customer Impact", jira:globalPage "Commitment Ledger",
  jira:adminPage "COMMITMENT OS settings" (demo loader, reset, thresholds).
- Rovo agent "Commitment OS" with 4 actions; the same actions exposed through rovo:mcp.
- Teamwork Graph (Preview) for owning team and linked pages, always with a Jira REST fallback
  and a visible "Context: Teamwork Graph" / "Context: Jira REST" label.

DATA MODEL
customers(id, name, arr_usd INT, owner_label, owner_account_id NULL, confluence_page_id NULL,
          confluence_page_url NULL, created_at)
promises(id, customer_id, epic_key, epic_id, description, promised_date DATE, source_url NULL,
         status ENUM('KEPT','ON_TRACK','AT_RISK','BROKEN'), status_reason, last_evaluated_at,
         customer_informed_at NULL, created_at)
promise_events(id, promise_id, type ENUM('CREATED','SLIPPED','RECOVERED','STATUS_CHANGED',
               'CUSTOMER_INFORMED','PAGE_MAY_BE_STALE'), old_status, new_status,
               old_due_date, new_due_date, slip_days, note, created_at)
settings(key, value)  -- riskBufferDays=5, openChildRatio=0.4, lookaheadDays=14

STATUS RULES (evaluate in this order; dates are calendar days in UTC)
1. KEPT     epic is in a Done status category AND resolved on or before promised_date.
2. BROKEN   epic resolved after promised_date ("delivered late"), OR epic due date is after
            promised_date, OR today is after promised_date and the epic is not done.
3. AT_RISK  epic has no due date ("no delivery date set"), OR promised_date - due_date is
            riskBufferDays or less, OR open child issues / all child issues > openChildRatio
            AND promised_date - today is lookaheadDays or less.
4. ON_TRACK everything else.
Every result carries a human-readable status_reason, e.g.
"Epic due 4 Feb is 5 days after the promised 30 Jan".

ARR EXPOSURE = sum of arr_usd over DISTINCT customers that have at least one AT_RISK or BROKEN
promise in scope. Always label it "ARR exposure: revenue associated with affected commitments,
not a loss forecast".

Confirm you have read this. Do not write code until I give you a phase.
```

---

## Phase 1: Scaffold and shared contract (both developers, together)

```
PHASE 1: scaffold the app and agree the contract.

1. If D:\commitment-os does not contain a Forge app yet, tell me the exact command to run from
   D:\ (forge create, app name commitment-os, UI Kit, Jira issue panel template) and wait for
   me to run it. Then work only in D:\commitment-os.
   Create D:\commitment-os\CLAUDE.md containing the NON-NEGOTIABLE RULES above (especially:
   never git commit or push) and the project location, so every future session follows them.
2. Manifest:
   - app.compatibility: jira required, confluence optional (check the current docs syntax).
   - Modules: jira:issuePanel (title "Customer Impact"), jira:globalPage ("Commitment Ledger"),
     jira:adminPage ("COMMITMENT OS settings"), each with a placeholder UI Kit component.
   - A rovo:agent "Commitment OS" whose prompt lives in a resource file
     (prompts/agent.txt), with one placeholder action `ping` that returns "pong".
   - Forge SQL declared per the current Forge SQL docs.
   - Minimal scopes for now: read:jira-work, write:jira-work, storage:app. Keep a SCOPES.md
     that lists every scope and why we need it; update it in later phases.
3. Create src/shared/contracts.ts with:
   - Types: Customer, Promise, PromiseEvent, PromiseStatus, Settings,
     EpicSnapshot { key, id, summary, statusCategory, dueDate, resolutionDate,
                    childTotal, childOpen, assigneeName, url },
     StatusResult { status, reason },
     ImpactSummary { epic: EpicSnapshot, promises: (Promise & { customer: Customer })[],
                     affectedCount, arrExposureUsd, slipDays, owners: string[],
                     contextSource: 'teamwork-graph' | 'jira-rest', stalePages: StalePage[] },
     LedgerRow, StalePage { customerName, pageTitle, pageUrl, lastEditedAt, reason }.
   - Resolver names and their request/response types:
     getImpactForEpic, listLedger(filters), registerPromise, updatePromise, deletePromise,
     listCustomers, upsertCustomer, getSettings, saveSettings, loadDemoData, resetDemoData,
     getEventsForEpic.
4. Create src/resolvers/index.ts with every resolver returning typed mock data built from the
   demo scenario (Northwind $180K, Kestrel $140K, Tamarind $90K on one SSO epic), so the
   frontend can build before the backend exists.
5. Add vitest and a `test` script. Add a README.md section "Development" with the commands.
6. Run forge lint. Then forge deploy -e development. Tell me to run forge install.

Done when: the panel, ledger and admin pages show placeholder text on my dev site, the agent
answers "ping" in Rovo chat, and forge lint is clean.
```

---

## Phase 2 (Dev 1): Data layer and status engine

```
PHASE 2 (backend): data layer and status engine. Do not touch UI files.

1. Forge SQL migrations for customers, promises, promise_events, settings, exactly as in the
   data model, using the migration runner pattern from the current Forge SQL docs. Run
   migrations idempotently on the first resolver call and from the trigger handlers.
2. src/db/*.ts repository functions with parameterised queries only (no string concatenation).
3. src/engine/status.ts: pure function
   evaluatePromise(promise, epic: EpicSnapshot, settings, today: Date): StatusResult
   implementing the STATUS RULES in order, with the reason strings.
   src/engine/impact.ts: buildImpactSummary(...) computing affectedCount, distinct-customer
   ARR exposure, slipDays and owners.
4. tests/engine.test.ts: at least 14 cases: each status, each rule boundary (exactly
   riskBufferDays, exactly lookaheadDays), missing due date, delivered late, no children,
   duplicate customer counted once in ARR, today passing the promised date.
5. src/jira/epic.ts: fetchEpicSnapshot(epicKey) using the Jira REST API (issue fields
   duedate, status.statusCategory, resolutiondate, assignee; children via JQL parent = KEY).
6. Replace the mock resolvers with real ones, keeping the contract types unchanged.
   registerPromise validates input (epic exists, date valid, ARR >= 0) and writes a CREATED
   event, then evaluates the status immediately.

Verify: npm test passes; forge lint clean; deploy to development; register a promise from the
Forge tunnel or a temporary test resolver and show me the stored row and computed status.
```

## Phase 4A (Dev 2): Issue panel and ledger on mock data

```
PHASE 4A (frontend): issue panel and ledger against the mock resolvers. Do not touch
src/engine, src/db or triggers. Use only types from src/shared/contracts.ts.

1. Issue panel "Customer Impact" (jira:issuePanel, UI Kit):
   - Header: "<n> affected commitments", "ARR exposure $410K" with a small caption
     "revenue associated with affected commitments, not a loss forecast".
   - Delivery line: "Epic due <date>, <slip> days after the earliest promise" when slipped.
   - Table of promises: customer, promise, promised date, status Lozenge
     (KEPT success, ON_TRACK default, AT_RISK moved, BROKEN removed), status reason,
     ARR, owner, account page link if any, "Customer informed" badge.
   - Event timeline (latest 10) from getEventsForEpic.
   - Buttons: "Register commitment" (modal form: customer select or new customer + ARR +
     owner label, description, promised date; epic key prefilled from context) and
     "Draft customer updates" (disabled placeholder; wired in phase 5).
   - Footer: small "Context: Teamwork Graph / Jira REST" label from ImpactSummary.
   - Empty state on epics with no commitments: one sentence + "Register commitment".
   - Show the panel on Epic issues only; elsewhere a one-line note.
2. Global page "Commitment Ledger":
   - Summary row: total commitments, at risk, broken, total ARR exposure.
   - Table sorted Broken, At risk, On track, Kept, then promised date; filters by status and
     customer; each epic key links to the issue.
3. Loading, error and empty states everywhere. Calm neutral styling, design tokens only.

Verify: deploy to development; screenshots of the panel on a test epic and the ledger, both
rendering the mock $410K scenario.
```

---

## Phase 3 (Dev 1): Triggers and impact

```
PHASE 3 (backend): react to Jira changes.

1. Product trigger on the Jira issue-updated event (check the exact event name and the
   changelog payload shape in the docs). Use the trigger filter that ignores events caused by
   the app itself, so our own comments cannot loop.
   - Only act when the issue is an epic that has promises, and the changelog touches
     duedate, status or resolution.
   - Fetch a fresh EpicSnapshot, re-evaluate every linked promise, write SLIPPED or RECOVERED
     events (with old/new due date and slip_days) and STATUS_CHANGED events when a status
     changes.
   - If any promise newly became AT_RISK or BROKEN, post ONE comment on the epic (ADF) as the
     app: "<n> customer commitments affected · ARR exposure $X · owners: ..." with a link to
     the ledger. Debounce: at most one comment per epic per 10 minutes (store last comment time).
2. Child issue changes: when a child of a promised epic changes status, re-evaluate the parent
   epic's promises (no comment unless a status changes).
3. Daily scheduled trigger: re-evaluate every non-KEPT promise so time-based breaks appear.
4. Handlers must be idempotent and must never throw on missing epics (deleted epics mark
   promises BROKEN with reason "epic deleted").
5. Add the scopes you need to manifest and SCOPES.md.

Verify: on the dev site, change a promised epic's due date past a promised date; within
seconds the panel shows BROKEN, the timeline shows SLIPPED, and exactly one comment appears.
Move it back: RECOVERED and ON_TRACK, no extra comment. Show forge logs.
```

## Phase 4B (Dev 2): Admin page and demo loader

```
PHASE 4B (frontend + seeding): admin page with Load demo data / Reset demo data and settings.
All demo dates are RELATIVE to the day the loader runs (T = today), so the demo behaves the
same whenever judges install it.

1. Project: if a project with key ROAD exists, use it. Otherwise try to create a
   company-managed software project "Roadmap" with key ROAD via REST; if that fails, show a
   project picker and seed into the chosen project. Discover issue type names via the API;
   never assume "Epic" and "Story" ids. Set children with the parent field.
2. Seed these epics (store the returned keys, never hardcode ROAD-12):
   E1 "SSO for enterprise accounts"          due T+21, 5 child stories, all open
   E2 "Reporting module"                     due T+40, 4 children, 1 done
   E3 "Audit log export"                     due T+20, 3 children, 2 done
   E4 "CRM integration"                      due T+50, 4 children, open
   E5 "Mobile offline mode"                  transitioned to Done today, 3 children done
   E6 "Usage-based billing"                  due T+10, 10 children, 4 done (60% open)
3. Customers (owner labels are text, because the judge's site has one user):
   Northwind Freight $180,000 "Maya Iyer (CSM)"; Kestrel Health $140,000 "Daniel Okafor (AE)";
   Tamarind Labs $90,000 "Maya Iyer (CSM)"; Larkspur Bank $240,000 "Sofia Reyes (CSM)";
   Orbitline Retail $60,000 "Daniel Okafor (AE)".
4. Promises (expected status right after loading in brackets):
   Northwind  "SSO for all staff"            E1 promised T+30 [ON_TRACK]
   Kestrel    "SSO for clinic staff"         E1 promised T+32 [ON_TRACK]
   Tamarind   "SSO for partner portal"       E1 promised T+33 [ON_TRACK]
   Kestrel    "Reporting module"             E2 promised T+42 [AT_RISK, within buffer]
   Larkspur   "Audit log export"             E3 promised T+25 [ON_TRACK]
   Orbitline  "CRM integration"              E4 promised T+45 [BROKEN, due after promise]
   Larkspur   "Offline mode for branches"    E5 promised T+5  [KEPT]
   Orbitline  "Usage-based billing"          E6 promised T+12 [AT_RISK, 60% open]
   THE DEMO MOVE: change E1 due date from T+21 to T+35 -> Northwind, Kestrel and Tamarind all
   BROKEN, 3 affected, ARR exposure $410K, slip 14 days.
5. If Confluence is connected, create space "Accounts" (key ACCT) with one page per customer
   describing the account and its promises, each mentioning its epic's URL; store page id/url
   on the customer. If Confluence is not connected, skip with a visible note.
6. Reset demo data deletes everything the loader created (track created ids in settings) and
   clears our tables. Ask for confirmation in the UI first.
7. Settings form for riskBufferDays, openChildRatio, lookaheadDays with "Recalculate all".
8. Progress UI: each step with a tick; total time shown; the loader is idempotent.

Verify: on an empty test project, Load demo data produces exactly the bracketed statuses.
Before the demo move the ledger shows ARR exposure $200K (Kestrel $140K + Orbitline $60K,
each customer counted once). After the demo move, the E1 panel shows $410K and the ledger
shows $470K (Northwind, Kestrel, Tamarind, Orbitline).
```

---

## Phase 5: Rovo agent, actions and button (Dev 1 actions, Dev 2 button)

```
PHASE 5: Rovo.

Dev 1, actions (check the current action module docs for inputs, actionVerb and return shape):
1. get-commitment-impact(epicKey)  -> ImpactSummary as compact JSON plus a one-paragraph
   plain summary. actionVerb GET.
2. list-commitments(customerName?, status?) -> rows with customer, epic, promised date, status,
   reason, ARR. actionVerb GET.
3. register-commitment(customerName, epicKey, promisedDate, description, arrUsd?) -> creates
   the customer if new. actionVerb CREATE. The agent must confirm details with the user first.
4. mark-customer-informed(epicKey, customerName, note) -> writes CUSTOMER_INFORMED event.
   actionVerb UPDATE.
Every action validates inputs, returns clear errors, and never returns invented values.

Agent prompt (prompts/agent.txt), rules to encode:
- You are the Commitment OS assistant for Customer Success and Sales teams.
- Before drafting any customer message, call get-commitment-impact and use only its dates,
  amounts, statuses and reasons. If a fact is missing, say so; never estimate.
- Draft one short, honest, proactive email per affected customer: what changed, new expected
  date, what we are doing, when they will hear next. No blame, no internal jargon,
  no ARR in customer-facing text.
- Mention which account page you used, if any. End by offering to mark customers as informed.
- Conversation starters: "Which commitments are at risk this month?",
  "Draft updates for customers affected by <epic>", "What did we promise Larkspur Bank?".

Dev 2, button:
5. Wire "Draft customer updates" in the issue panel to the @forge/bridge rovo.open API with
   our agent's key and a prefilled prompt: "Draft customer updates for the commitments
   affected by <EPIC-KEY>." Hide the button with a note if Rovo is unavailable.

Verify: after the demo move, click the button; Rovo calls get-commitment-impact and drafts
three emails with the right dates and no invented numbers. Ask "What did we promise Larkspur
Bank?" and register a new commitment from chat.
```

---

## Phase 6 (Dev 1): Knowledge layer and Teamwork Graph

```
PHASE 6: knowledge intelligence + Teamwork Graph. Every part must degrade gracefully.

1. Stale page evidence (deterministic, no AI): for each customer with a Confluence page, if
   the page's last-modified time is earlier than the latest SLIPPED or STATUS_CHANGED event on
   one of its promises, add a StalePage with reason "Page last edited <date>, before <epic>
   moved on <date>". Write a PAGE_MAY_BE_STALE event once. Show it in the panel and ledger.
   Wording: "may contain outdated commitment information", never "is wrong".
2. Teamwork Graph (Preview): read the "Call the Teamwork Graph API" docs and the Relationship
   types reference. Raw Cypher is not available to new apps, so:
   a) Write the Cypher for (i) the Jira work item -> Confluence pages that link it and
      (ii) the work item's assignee -> the teams they belong to. Use the exact relationship
      names from the reference.
   b) Give me step-by-step instructions to register each as a persisted query in the TWG
      Query Builder and where to put the returned queryKey (settings or a constant).
   c) Call them with requestTeamworkGraph (backend, asUser) and add the per-object read
      scopes each traversal needs, including intermediate hops.
   d) Fallbacks: pages from our stored customer page ids and Jira remote links; team from the
      epic assignee. Set ImpactSummary.contextSource accordingly.
3. Optional if time remains: a Confluence macro "Customer commitments" that shows a
   customer's promises and statuses on its account page.

Verify: with TWG queries registered, the panel shows "Context: Teamwork Graph" and the owning
team; with the queryKey removed, it shows "Context: Jira REST" and still works.
```

## Phase 7 (Dev 1): MCP

```
PHASE 7: expose our 4 actions through one rovo:mcp module (name "Commitment OS", tools = the
4 action keys) and add the app.rovo metadata the docs require for apps with rovo:mcp. Write
docs/MCP.md: what the tools do, the endpoint format https://mcp.atlassian.com/forge/<appId>,
how a site admin enables external MCP access, and an example question
"Which commitments break if SSO ships 3 weeks late?". forge lint must be clean.
```

---

## Phase 8 (both): Hardening and fresh-install test

```
PHASE 8: make it judge-proof.

1. Review every resolver, trigger and action for: unhandled promise rejections, missing
   permission checks (only site admins may load/reset demo data or change settings),
   SQL injection, and errors shown to users as raw stack traces.
2. Remove debug logging. Confirm SCOPES.md matches the manifest exactly.
3. Write INSTALL.md for judges: open install link -> approve scopes -> (optional) connect
   Confluence -> make sure Rovo is on -> Apps -> COMMITMENT OS settings -> Load demo data ->
   open the SSO epic -> change its due date by +14 days -> watch the panel ->
   click Draft customer updates.
4. Write DEVPOST.md drafts: description, how it meets the Forge requirement, and separate
   sections for Best Agents, Teamwork Graph and MCP (modules, actions, queries, scopes,
   fallbacks). No placeholder claims: only what the code does.
5. Tell me the commands to deploy to production and to get the distribution install link.
   I will run them, install on a site that never had the app, and paste you any errors.
```

---

## Things to fix in the idea document before Devpost

- Remove the stray website names left in the text (capterra.com, appsmith.com, triangel.ai, community.atlassian.com).
- The example table puts Kestrel on the Reporting epic, but the $410K scenario needs Kestrel on the SSO epic. The seed data above gives Kestrel both promises, so both stories hold.
- "Iss quarter mein complete" is not a date. Every promise needs a concrete promised date, or the status rules cannot work.
- Seed dates are relative to the install day. Fixed dates like 15 March would show different statuses depending on when judges install (judging runs Jan 5 – Feb 3, 2027).
