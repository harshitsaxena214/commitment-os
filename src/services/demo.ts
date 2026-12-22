/**
 * Demo data loader, demo move and reset (admin page).
 *
 * The loader is split into idempotent steps (DEMO_STEPS). The admin page calls them one by one,
 * so no resolver call comes near the time limit and each step gets its own tick. Everything a
 * step creates is recorded under `demo:*` keys (src/db/demoRecords.ts) before the next object is
 * made, so a step that fails half-way can simply be run again.
 *
 * Statuses are never set here: promises go through registerPromise, i.e. the status engine.
 */
import { randomUUID } from 'node:crypto';
import {
  DEMO_STEPS,
  type ApplyDemoMoveResponse,
  type Customer,
  type DemoState,
  type DemoStep,
  type IsoDate,
  type PromiseStatus,
  type ResetDemoDataResponse,
  type RunDemoStepResponse,
} from '../shared/contracts';
import { utcDateOf } from '../engine/dates';
import { buildImpactSummary } from '../engine/impact';
import {
  DEMO_CUSTOMERS,
  DEMO_EPICS,
  DEMO_MOVE,
  DEMO_PROJECT_CANDIDATES,
  DEMO_PROJECT_DESCRIPTION,
  DEMO_PROJECT_KEY,
  DEMO_PROMISES,
  DEMO_SPACE_KEY,
  DEMO_SPACE_NAME,
  accountPageBody,
  accountPageTitle,
  addDays,
} from '../demo/plan';
import * as demoDb from '../db/demoRecords';
import * as customersDb from '../db/customers';
import * as eventsDb from '../db/events';
import * as promisesDb from '../db/promises';
import * as jira from '../jira/admin';
import { siteBaseUrl } from '../jira/epic';
import * as confluence from '../confluence/pages';
import { refreshEpic, registerPromise } from './promises';
import { ValidationError } from './validation';
import { normaliseIssueKey } from '../jira/parse';

type Records = Map<string, string>;

const K = {
  anchor: 'demo:anchor',
  project: 'demo:project',
  epic: (id: string) => `demo:epic:${id}`,
  child: (epic: string, index: number) => `demo:child:${epic}:${index}`,
  customer: (id: string) => `demo:customer:${id}`,
  promise: (id: string) => `demo:promise:${id}`,
  space: 'demo:space',
  page: (customer: string) => `demo:page:${customer}`,
  note: (step: DemoStep) => `demo:note:${step}`,
  step: (step: DemoStep) => `demo:step:${step}`,
  move: 'demo:move',
};

export function stateFromRecords(records: Records): DemoState {
  const [projectKey, projectId, projectOrigin] = demoDb.splitRecord(records.get(K.project));
  const epicKeys: Record<string, string> = {};
  for (const spec of DEMO_EPICS) {
    const [key] = demoDb.splitRecord(records.get(K.epic(spec.id)));
    if (key) epicKeys[spec.id] = key;
  }
  return {
    anchorDate: records.get(K.anchor) ?? null,
    project:
      projectKey && projectId
        ? { key: projectKey, id: projectId, name: projectKey, createdByLoader: projectOrigin === 'created' }
        : null,
    completedSteps: DEMO_STEPS.filter((s) => records.get(K.step(s)) === 'done'),
    epicKeys,
    notes: DEMO_STEPS.map((s) => records.get(K.note(s))).filter((n): n is string => Boolean(n)),
    demoMoveApplied: records.get(K.move) === 'applied',
  };
}

export async function getDemoState(): Promise<DemoState> {
  return stateFromRecords(await demoDb.readDemoRecords());
}

/** The previous step must be done before a step runs (each builds on the last). */
function assertOrder(step: DemoStep, records: Records): void {
  const index = DEMO_STEPS.indexOf(step);
  const previous = index > 0 ? DEMO_STEPS[index - 1] : undefined;
  if (previous && records.get(K.step(previous)) !== 'done') {
    throw new ValidationError(`Run the "${previous}" step first`);
  }
}

function anchorOf(records: Records): IsoDate {
  const anchor = records.get(K.anchor);
  if (!anchor) throw new ValidationError('Run the "project" step first');
  return anchor;
}

function projectOf(records: Records): { key: string; id: string } {
  const [key, id] = demoDb.splitRecord(records.get(K.project));
  if (!key || !id) throw new ValidationError('Run the "project" step first');
  return { key, id };
}

function epicOf(records: Records, epicId: string): { key: string; id: string } {
  const [key, id] = demoDb.splitRecord(records.get(K.epic(epicId)));
  if (!key || !id) throw new ValidationError(`Demo epic ${epicId} has not been created yet`);
  return { key, id };
}

async function issueTypesFor(projectKey: string) {
  const project = await jira.getProject(projectKey);
  if (!project) throw new ValidationError(`Project ${projectKey} was not found or is not visible to you`);
  const types = jira.pickIssueTypes(project.issueTypes);
  if (!types) {
    throw new ValidationError(
      `Project ${projectKey} needs an epic-level issue type and a standard issue type (for example Story or Task)`,
    );
  }
  return { project, types };
}

async function markDone(step: DemoStep, note?: string): Promise<void> {
  if (note) await demoDb.writeDemoRecord(K.note(step), note);
  else await demoDb.deleteDemoRecord(K.note(step));
  await demoDb.writeDemoRecord(K.step(step), 'done');
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

/**
 * Create the demo project under the first free key. A 400 means the key or name is taken (for
 * example by a project in the Jira trash), so the next one is tried; anything else is final.
 */
async function createDemoProject(accountId: string): Promise<string> {
  let firstError: unknown;
  for (const { key, name } of DEMO_PROJECT_CANDIDATES) {
    try {
      await jira.createSoftwareProject(key, name, accountId);
      return key;
    } catch (error) {
      firstError ??= error;
      if (!(error instanceof jira.JiraRequestError && error.status === 400)) throw error;
    }
  }
  throw firstError;
}

async function stepProject(records: Records, accountId: string | undefined, chosenKey: string | undefined, now: Date) {
  let message: string;
  if (chosenKey !== undefined) {
    const key = normaliseIssueKey(`${chosenKey}-1`)?.replace(/-1$/, '');
    if (!key) throw new ValidationError('projectKey must be a Jira project key such as ROAD');
    const { project } = await issueTypesFor(key);
    await demoDb.writeDemoRecord(K.project, `${project.key}|${project.id}|existing`);
    message = `Seeding into the chosen project ${project.key} (${project.name})`;
  } else if (records.get(K.project)) {
    const { key } = projectOf(records);
    await issueTypesFor(key);
    message = `Using project ${key}`;
  } else {
    const existing = await jira.getProject(DEMO_PROJECT_KEY);
    if (existing) {
      await issueTypesFor(existing.key);
      await demoDb.writeDemoRecord(K.project, `${existing.key}|${existing.id}|existing`);
      message = `Using the existing project ${existing.key} (${existing.name})`;
    } else {
      let reason: string | null = null;
      let createdKey: string | null = null;
      if (!accountId) {
        reason = 'Your account id was not available, so the project could not be created.';
      } else {
        try {
          createdKey = await createDemoProject(accountId);
        } catch (error) {
          reason = `Jira did not create the demo project: ${(error as Error).message}`;
        }
      }
      const created = createdKey ? await jira.getProject(createdKey) : null;
      if (!created) {
        return {
          message: 'Choose a project for the demo data',
          needsProjectChoice: {
            reason: reason ?? `Project ${createdKey} was created but could not be read back.`,
            projects: await jira.listSoftwareProjects(),
          },
        };
      }
      await issueTypesFor(created.key);
      await demoDb.writeDemoRecord(K.project, `${created.key}|${created.id}|created`);
      message = `Created the company-managed project ${created.key} (${created.name})`;
    }
  }
  if (!records.get(K.anchor)) await demoDb.writeDemoRecord(K.anchor, utcDateOf(now));
  await markDone('project');
  return { message };
}

async function stepEpics(records: Records) {
  const anchor = anchorOf(records);
  const project = projectOf(records);
  const { types } = await issueTypesFor(project.key);
  let created = 0;
  for (const spec of DEMO_EPICS) {
    if (records.get(K.epic(spec.id))) continue;
    const issue = await jira.createIssue({
      projectId: project.id,
      issueTypeId: types.epic.id,
      summary: spec.summary,
      dueDate: spec.dueOffset === null ? null : addDays(anchor, spec.dueOffset),
    });
    await demoDb.writeDemoRecord(K.epic(spec.id), `${issue.key}|${issue.id}`);
    created += 1;
  }
  await markDone('epics');
  return { message: created > 0 ? `Created ${created} epics (${types.epic.name})` : 'All 6 epics already exist' };
}

async function stepChildren(records: Records) {
  const project = projectOf(records);
  const { types } = await issueTypesFor(project.key);
  const pending: Array<{ recordKey: string; issue: jira.NewIssue }> = [];
  for (const spec of DEMO_EPICS) {
    const epic = epicOf(records, spec.id);
    for (let i = 0; i < spec.children; i += 1) {
      if (records.get(K.child(spec.id, i))) continue;
      pending.push({
        recordKey: K.child(spec.id, i),
        issue: {
          projectId: project.id,
          issueTypeId: types.child.id,
          summary: `${spec.summary}: part ${i + 1} of ${spec.children}`,
          parentKey: epic.key,
        },
      });
    }
  }
  let created = 0;
  const errors: string[] = [];
  for (let start = 0; start < pending.length; start += 50) {
    const batch = pending.slice(start, start + 50);
    const result = await jira.createIssues(batch.map((b) => b.issue));
    errors.push(...result.errors);
    for (let i = 0; i < batch.length; i += 1) {
      const issue = result.created[i];
      const entry = batch[i];
      if (issue && entry) {
        await demoDb.writeDemoRecord(entry.recordKey, `${issue.key}|${issue.id}`);
        created += 1;
      }
    }
  }
  if (errors.length > 0) {
    throw new Error(`Jira rejected ${errors.length} child issues (${errors[0]}). Run this step again to retry them.`);
  }
  await markDone('children');
  const total = DEMO_EPICS.reduce((n, e) => n + e.children, 0);
  return { message: created > 0 ? `Created ${created} child issues (${types.child.name})` : `All ${total} child issues already exist` };
}

async function stepProgress(records: Records) {
  const toDone: string[] = [];
  for (const spec of DEMO_EPICS) {
    for (let i = 0; i < spec.doneChildren; i += 1) {
      const [key] = demoDb.splitRecord(records.get(K.child(spec.id, i)));
      if (!key) throw new ValidationError(`Child ${i + 1} of ${spec.id} is missing; run the children step again`);
      toDone.push(key);
    }
  }
  // Children first, then the epics that are delivered today.
  const moved = await Promise.all(toDone.map((key) => jira.transitionToDone(key)));
  const doneEpics = DEMO_EPICS.filter((e) => e.epicDone).map((e) => epicOf(records, e.id).key);
  const movedEpics = await Promise.all(doneEpics.map((key) => jira.transitionToDone(key)));
  await markDone('progress');
  const count = moved.filter(Boolean).length + movedEpics.filter(Boolean).length;
  return {
    message:
      count > 0
        ? `Moved ${toDone.length} child issues and ${doneEpics.join(', ')} to Done`
        : 'Done issues were already in place',
  };
}

async function stepCustomers(records: Records, now: Date) {
  let created = 0;
  for (const spec of DEMO_CUSTOMERS) {
    const recordedId = records.get(K.customer(spec.id));
    if (recordedId && (await customersDb.getCustomer(recordedId))) continue;
    const existing = await customersDb.findCustomerByName(spec.name);
    if (existing) {
      await demoDb.writeDemoRecord(K.customer(spec.id), existing.id);
      continue;
    }
    const customer: Customer = {
      id: randomUUID(),
      name: spec.name,
      arrUsd: spec.arrUsd,
      ownerLabel: spec.ownerLabel,
      ownerAccountId: null,
      confluencePageId: null,
      confluencePageUrl: null,
      createdAt: now.toISOString(),
    };
    await customersDb.insertCustomer(customer);
    await demoDb.writeDemoRecord(K.customer(spec.id), customer.id);
    created += 1;
  }
  await markDone('customers');
  return { message: created > 0 ? `Created ${created} customers` : 'All 5 customers already exist' };
}

const STATUS_WORDS: Record<PromiseStatus, string> = {
  ON_TRACK: 'on track',
  AT_RISK: 'at risk',
  BROKEN: 'broken',
  KEPT: 'kept',
};

async function stepPromises(records: Records, now: Date) {
  const anchor = anchorOf(records);
  const results = await Promise.all(
    DEMO_PROMISES.map(async (spec) => {
      const recordedId = records.get(K.promise(spec.id));
      if (recordedId) {
        const existing = await promisesDb.getPromise(recordedId);
        if (existing) return existing.status;
      }
      const customerId = records.get(K.customer(spec.customer));
      if (!customerId) throw new ValidationError('Run the customers step first');
      const { promise } = await registerPromise(
        {
          customerId,
          epicKey: epicOf(records, spec.epic).key,
          description: spec.description,
          promisedDate: addDays(anchor, spec.promisedOffset),
        },
        'user',
        now,
      );
      await demoDb.writeDemoRecord(K.promise(spec.id), promise.id);
      return promise.status;
    }),
  );
  await markDone('promises');
  const counts = new Map<PromiseStatus, number>();
  for (const s of results) counts.set(s, (counts.get(s) ?? 0) + 1);
  const summary = (['ON_TRACK', 'AT_RISK', 'BROKEN', 'KEPT'] as PromiseStatus[])
    .filter((s) => counts.get(s))
    .map((s) => `${counts.get(s)} ${STATUS_WORDS[s]}`)
    .join(', ');
  return { message: `${results.length} commitments in place: ${summary}` };
}

async function stepConfluence(records: Records) {
  if (!(await confluence.confluenceAvailable())) {
    const note = 'Confluence is not connected to this site, so account pages were skipped. Every other feature works with Jira alone.';
    await markDone('confluence', note);
    return { message: note };
  }
  const anchor = anchorOf(records);
  let space: confluence.ConfluenceSpace | null = null;
  const [, recordedSpaceId] = demoDb.splitRecord(records.get(K.space));
  try {
    space = await confluence.findSpace(DEMO_SPACE_KEY);
    if (space && !recordedSpaceId) await demoDb.writeDemoRecord(K.space, `${space.key}|${space.id}|existing`);
    if (!space) {
      space = await confluence.createSpace(
        DEMO_SPACE_KEY,
        DEMO_SPACE_NAME,
        'Customer account pages created by COMMITMENT OS demo data.',
      );
      await demoDb.writeDemoRecord(K.space, `${space.key}|${space.id}|created`);
    }
  } catch (error) {
    const note = `Account pages were skipped: ${(error as Error).message}.`;
    await markDone('confluence', note);
    return { message: note };
  }

  const site = (await siteBaseUrl('user')) ?? '';
  let created = 0;
  for (const spec of DEMO_CUSTOMERS) {
    const customerId = records.get(K.customer(spec.id));
    const customer = customerId ? await customersDb.getCustomer(customerId) : null;
    if (!customer) continue;
    const recordedPage = records.get(K.page(spec.id));
    let page = recordedPage ? await confluence.getPageMeta(recordedPage) : null;
    if (!page) page = await confluence.findPageByTitle(space.id, accountPageTitle(spec));
    if (!page) {
      const promises = DEMO_PROMISES.filter((p) => p.customer === spec.id).map((p) => {
        const epicKey = epicOf(records, p.epic).key;
        const epicSpec = DEMO_EPICS.find((e) => e.id === p.epic);
        return {
          description: p.description,
          promisedDate: addDays(anchor, p.promisedOffset),
          epicKey,
          epicUrl: `${site}/browse/${epicKey}`,
          epicDueDate: epicSpec?.dueOffset === null || !epicSpec ? null : addDays(anchor, epicSpec.dueOffset),
        };
      });
      page = await confluence.createPage(space.id, accountPageTitle(spec), accountPageBody(spec, promises));
      created += 1;
    }
    await demoDb.writeDemoRecord(K.page(spec.id), page.id);
    const url = page.url.startsWith('/') ? `${site}/wiki${page.url}` : page.url;
    await customersDb.updateCustomer({ ...customer, confluencePageId: page.id, confluencePageUrl: url });
  }
  await markDone('confluence');
  return {
    message: created > 0 ? `Created the ${space.key} space pages for ${created} customers` : `Account pages in ${space.key} are in place`,
  };
}

export interface StepContext {
  accountId?: string;
  projectKey?: string;
  now?: Date;
}

export async function runDemoStep(step: DemoStep, ctx: StepContext = {}): Promise<RunDemoStepResponse> {
  if (!DEMO_STEPS.includes(step)) throw new ValidationError(`Unknown demo step: ${String(step)}`);
  const now = ctx.now ?? new Date();
  const records = await demoDb.readDemoRecords();
  assertOrder(step, records);
  let outcome: Omit<RunDemoStepResponse, 'step' | 'state'>;
  switch (step) {
    case 'project':
      outcome = await stepProject(records, ctx.accountId, ctx.projectKey, now);
      break;
    case 'epics':
      outcome = await stepEpics(records);
      break;
    case 'children':
      outcome = await stepChildren(records);
      break;
    case 'progress':
      outcome = await stepProgress(records);
      break;
    case 'customers':
      outcome = await stepCustomers(records, now);
      break;
    case 'promises':
      outcome = await stepPromises(records, now);
      break;
    case 'confluence':
      outcome = await stepConfluence(records);
      break;
  }
  return { step, ...outcome, state: await getDemoState() };
}

// ---------------------------------------------------------------------------
// Demo move
// ---------------------------------------------------------------------------

/** Move E1's due date from T+21 to T+35 in Jira and re-evaluate its promises straight away. */
export async function applyDemoMove(now: Date = new Date()): Promise<ApplyDemoMoveResponse> {
  const records = await demoDb.readDemoRecords();
  if (records.get(K.step('promises')) !== 'done') {
    throw new ValidationError('Load the demo data before applying the demo move');
  }
  const anchor = anchorOf(records);
  const epic = epicOf(records, DEMO_MOVE.epic);
  const spec = DEMO_EPICS.find((e) => e.id === DEMO_MOVE.epic);
  const newDueDate = addDays(anchor, DEMO_MOVE.newDueOffset);
  await jira.setDueDate(epic.key, newDueDate);
  const refreshed = await refreshEpic(epic.key, 'user', now);
  if (!refreshed.epic) throw new Error(`${epic.key} could not be read after the move`);
  const events = await eventsDb.listEventsForEpic(epic.key);
  const impact = buildImpactSummary({
    epic: refreshed.epic,
    promises: refreshed.promises,
    events,
    contextSource: 'jira-rest',
  });
  await demoDb.writeDemoRecord(K.move, 'applied');
  return {
    epicKey: epic.key,
    oldDueDate: spec && spec.dueOffset !== null ? addDays(anchor, spec.dueOffset) : null,
    newDueDate,
    affectedCount: impact.affectedCount,
    arrExposureUsd: impact.arrExposureUsd,
  };
}

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

/**
 * True when the loader made this project: in this install (recorded as "created"), or in an
 * earlier install whose records are gone, recognised by the description the loader writes.
 */
async function isLoaderProject(key: string, id: string | undefined, origin: string | undefined): Promise<boolean> {
  if (origin === 'created') return true;
  const project = await jira.getProject(key);
  return project !== null && project.id === id && project.description.trim() === DEMO_PROJECT_DESCRIPTION;
}

export async function resetDemoData(): Promise<ResetDemoDataResponse> {
  const records = await demoDb.readDemoRecords();
  const notes: string[] = [];

  // 1. Confluence pages the loader recorded (the space itself is kept).
  let pagesDeleted = 0;
  for (const spec of DEMO_CUSTOMERS) {
    const pageId = records.get(K.page(spec.id));
    if (!pageId) continue;
    try {
      if (await confluence.deletePage(pageId)) pagesDeleted += 1;
    } catch (error) {
      notes.push((error as Error).message);
    }
  }
  const [spaceKey, , spaceOrigin] = demoDb.splitRecord(records.get(K.space));
  if (spaceKey && spaceOrigin === 'created') {
    notes.push(`The empty ${spaceKey} Confluence space was kept; the next load reuses it. Delete it in Confluence space settings if you no longer need it.`);
  }

  // 2. Jira: delete the project if the loader created it, otherwise each recorded issue.
  const [projectKey, projectId, projectOrigin] = demoDb.splitRecord(records.get(K.project));
  const childKeys: string[] = [];
  const epicKeys: string[] = [];
  for (const [key, value] of records) {
    const [issueKey] = demoDb.splitRecord(value);
    if (!issueKey) continue;
    if (key.startsWith('demo:child:')) childKeys.push(issueKey);
    else if (key.startsWith('demo:epic:')) epicKeys.push(issueKey);
  }
  let issuesDeleted = 0;
  let projectDeleted = false;
  if (projectKey) {
    try {
      if (await isLoaderProject(projectKey, projectId, projectOrigin)) {
        await jira.deleteProject(projectKey);
        projectDeleted = true;
        issuesDeleted = childKeys.length + epicKeys.length;
      }
    } catch (error) {
      notes.push(`${(error as Error).message}. Deleting its demo issues one by one instead.`);
    }
  }
  if (!projectDeleted) {
    const failed: string[] = [];
    let firstFailure = '';
    for (const keys of [childKeys, epicKeys]) {
      const results = await Promise.all(
        keys.map((k) =>
          jira.deleteIssue(k).catch((error: unknown) => {
            failed.push(k);
            firstFailure ||= (error as Error).message;
            return false;
          }),
        ),
      );
      issuesDeleted += results.filter(Boolean).length;
    }
    // One note, not one per issue: the usual cause is a missing "Delete work items" permission.
    if (failed.length > 0) {
      notes.push(
        `${failed.length} demo work items are still in ${projectKey ?? 'Jira'}; delete them there. First error: ${firstFailure}`,
      );
    }
  }

  // 3. Our tables.
  const eventsDeleted = await eventsDb.deleteAllEvents();
  const promisesDeleted = await promisesDb.deleteAllPromises();
  const customersDeleted = await customersDb.deleteAllCustomers();
  await demoDb.deleteCommentThrottleRows();
  await demoDb.deleteAllDemoRecords();

  return { customersDeleted, promisesDeleted, eventsDeleted, issuesDeleted, projectDeleted, pagesDeleted, notes };
}
