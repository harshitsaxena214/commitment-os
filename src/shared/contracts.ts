/**
 * COMMITMENT OS shared contract.
 *
 * Single source of truth for every type shared by resolvers, triggers, Rovo actions and the UI.
 * A teammate builds against this file in parallel: never change it without telling them.
 *
 * Conventions
 * - Field names are camelCase here; the SQL columns are snake_case and are mapped in the data layer.
 * - `IsoDate` is a UTC calendar date "YYYY-MM-DD". Status rules compare calendar days in UTC.
 * - `IsoDateTime` is an ISO 8601 UTC timestamp, for example "2026-12-21T09:30:00.000Z".
 * - Money is whole US dollars (`arrUsd`), never cents, never floats.
 * - This file is types and constants only. It must not import runtime packages.
 */

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** UTC calendar date, "YYYY-MM-DD". */
export type IsoDate = string;

/** ISO 8601 UTC timestamp. */
export type IsoDateTime = string;

export const PROMISE_STATUSES = ['KEPT', 'ON_TRACK', 'AT_RISK', 'BROKEN'] as const;
export type PromiseStatus = (typeof PROMISE_STATUSES)[number];

/** Statuses that count towards ARR exposure. */
export const AFFECTED_STATUSES: readonly PromiseStatus[] = ['AT_RISK', 'BROKEN'];

export const PROMISE_EVENT_TYPES = [
  'CREATED',
  'SLIPPED',
  'RECOVERED',
  'STATUS_CHANGED',
  'CUSTOMER_INFORMED',
  'PAGE_MAY_BE_STALE',
] as const;
export type PromiseEventType = (typeof PROMISE_EVENT_TYPES)[number];

/** Jira status category keys, as returned by the Jira REST API (`statusCategory.key`). */
export type StatusCategory = 'new' | 'indeterminate' | 'done';

/** Where owning-team and linked-page context came from. Shown as a visible label in the UI. */
export type ContextSource = 'teamwork-graph' | 'jira-rest';

/** The exact label that must accompany every ARR exposure figure. */
export const ARR_EXPOSURE_LABEL =
  'ARR exposure: revenue associated with affected commitments, not a loss forecast';

// ---------------------------------------------------------------------------
// Stored entities (one per SQL table)
// ---------------------------------------------------------------------------

/** Row of `customers`. */
export interface Customer {
  id: string;
  name: string;
  /** Annual recurring revenue in whole US dollars. */
  arrUsd: number;
  /** Display label for the account owner, for example "Priya Raman (CSM)". */
  ownerLabel: string;
  /** Atlassian account ID of the owner, when known. */
  ownerAccountId: string | null;
  confluencePageId: string | null;
  confluencePageUrl: string | null;
  createdAt: IsoDateTime;
}

/**
 * Row of `promises`: a commitment made to a customer that a Jira epic delivers.
 *
 * Named `CustomerPromise`, not `Promise`, so it never shadows the global `Promise` type.
 */
export interface CustomerPromise {
  id: string;
  customerId: string;
  epicKey: string;
  epicId: string;
  description: string;
  promisedDate: IsoDate;
  /** Where the promise was made: CRM record, email, contract clause. */
  sourceUrl: string | null;
  /** Computed by the status engine. Never set by Rovo or by a user. */
  status: PromiseStatus;
  /** Human-readable reason from the engine, for example "Epic due 4 Feb is 5 days after the promised 30 Jan". */
  statusReason: string;
  lastEvaluatedAt: IsoDateTime | null;
  customerInformedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
}

/** Row of `promise_events`: append-only history of a promise. */
export interface PromiseEvent {
  id: string;
  promiseId: string;
  type: PromiseEventType;
  oldStatus: PromiseStatus | null;
  newStatus: PromiseStatus | null;
  oldDueDate: IsoDate | null;
  newDueDate: IsoDate | null;
  /** Positive when the epic due date moved later, negative when it moved earlier. */
  slipDays: number | null;
  note: string | null;
  createdAt: IsoDateTime;
}

/** Contents of the `settings` table (key/value), typed. */
export interface Settings {
  /** AT_RISK when promisedDate - dueDate is this many days or fewer. */
  riskBufferDays: number;
  /** AT_RISK when open children / all children is above this ratio (0..1) ... */
  openChildRatio: number;
  /** ... and promisedDate - today is this many days or fewer. */
  lookaheadDays: number;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  riskBufferDays: 5,
  openChildRatio: 0.4,
  lookaheadDays: 14,
};

// ---------------------------------------------------------------------------
// Derived / view types
// ---------------------------------------------------------------------------

/** What we read from Jira about an epic. Input to the status engine. */
export interface EpicSnapshot {
  key: string;
  id: string;
  summary: string;
  statusCategory: StatusCategory;
  dueDate: IsoDate | null;
  /** UTC calendar date the epic was resolved, or null while unresolved. */
  resolutionDate: IsoDate | null;
  childTotal: number;
  childOpen: number;
  assigneeName: string | null;
  /** Browse URL of the epic. */
  url: string;
}

/** Output of the status engine (`src/engine/status.ts`). */
export interface StatusResult {
  status: PromiseStatus;
  reason: string;
}

/** An account page that may no longer match the epic's dates. */
export interface StalePage {
  customerName: string;
  pageTitle: string;
  pageUrl: string;
  lastEditedAt: IsoDateTime;
  reason: string;
}

export type PromiseWithCustomer = CustomerPromise & { customer: Customer };

/** A Confluence page connected to an epic, from Teamwork Graph or from our fallbacks. */
export interface LinkedPage {
  title: string;
  url: string;
  /** Where we found the link. */
  source: 'teamwork-graph' | 'customer-page' | 'jira-remote-link';
}

/** Everything the Customer Impact panel and the Rovo impact action need for one epic. */
export interface ImpactSummary {
  epic: EpicSnapshot;
  promises: PromiseWithCustomer[];
  /** Number of DISTINCT customers with at least one AT_RISK or BROKEN promise on this epic. */
  affectedCount: number;
  /** Sum of arrUsd over those distinct customers. Always shown with ARR_EXPOSURE_LABEL. */
  arrExposureUsd: number;
  /** Days the epic due date moved in its most recent change (positive = later); null if it never moved. */
  slipDays: number | null;
  /** Distinct owner labels of affected customers. */
  owners: string[];
  contextSource: ContextSource;
  stalePages: StalePage[];
  /**
   * Team that owns the epic. With contextSource 'teamwork-graph' this is the assignee's Atlassian
   * team; with 'jira-rest' it falls back to the epic assignee's display name. Null when unknown.
   */
  owningTeam: string | null;
  /** Confluence pages connected to the epic (Teamwork Graph, customer pages, Jira remote links). */
  linkedPages: LinkedPage[];
}

/** One row of the Commitment Ledger. Flat so it maps directly onto DynamicTable cells. */
export interface LedgerRow {
  promiseId: string;
  customerId: string;
  customerName: string;
  customerArrUsd: number;
  ownerLabel: string;
  epicKey: string;
  /** Null when the epic could not be read (deleted, or not visible to the app). */
  epicSummary: string | null;
  epicDueDate: IsoDate | null;
  epicUrl: string | null;
  description: string;
  promisedDate: IsoDate;
  status: PromiseStatus;
  statusReason: string;
  customerInformedAt: IsoDateTime | null;
  lastEvaluatedAt: IsoDateTime | null;
}

export interface LedgerFilters {
  /** Only these statuses. Omit or leave empty for all. */
  statuses?: PromiseStatus[];
  customerId?: string;
  epicKey?: string;
  /** Case-insensitive match on customer name, epic key or description. */
  search?: string;
}

// ---------------------------------------------------------------------------
// Resolver requests and responses
// ---------------------------------------------------------------------------

export type ResolverErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'INTERNAL';

export interface ResolverError {
  code: ResolverErrorCode;
  message: string;
}

/** Every resolver returns this envelope instead of throwing, so the UI can show a clear message. */
export type ResolverResult<T> = { ok: true; data: T } | { ok: false; error: ResolverError };

export interface GetImpactForEpicRequest {
  epicKey: string;
}

export interface ListLedgerRequest {
  filters?: LedgerFilters;
}

export interface ListLedgerResponse {
  rows: LedgerRow[];
  /** Count of rows per status after filtering. */
  totals: Record<PromiseStatus, number>;
  /** ARR exposure across the filtered rows (distinct customers). */
  arrExposureUsd: number;
  /** Account pages of customers in the filtered rows that may contain outdated commitment information. */
  stalePages: StalePage[];
}

/** Status is never part of a request: the engine computes it on save. */
export interface RegisterPromiseRequest {
  customerId: string;
  epicKey: string;
  description: string;
  promisedDate: IsoDate;
  sourceUrl?: string | null;
}

export interface UpdatePromiseRequest {
  id: string;
  description?: string;
  promisedDate?: IsoDate;
  sourceUrl?: string | null;
  /** Set to mark the customer as informed (records a CUSTOMER_INFORMED event); null clears it. */
  customerInformedAt?: IsoDateTime | null;
}

export interface DeletePromiseRequest {
  id: string;
}

export interface DeletePromiseResponse {
  id: string;
  deleted: boolean;
}

export interface UpsertCustomerRequest {
  /** Omit to create a new customer. */
  id?: string;
  name: string;
  arrUsd: number;
  ownerLabel: string;
  ownerAccountId?: string | null;
  confluencePageId?: string | null;
  confluencePageUrl?: string | null;
}

export type SaveSettingsRequest = Settings;

// ---------------------------------------------------------------------------
// Demo data (admin page). The loader runs one idempotent step per resolver call, so no single
// call comes near the resolver time limit and the UI can tick each step as it finishes.
// ---------------------------------------------------------------------------

export const DEMO_STEPS = ['project', 'epics', 'children', 'progress', 'customers', 'promises', 'confluence'] as const;
export type DemoStep = (typeof DEMO_STEPS)[number];

export interface DemoProject {
  key: string;
  id: string;
  name: string;
  /** True when the loader created the project (reset then deletes it). */
  createdByLoader: boolean;
}

export interface DemoState {
  /** Day the loader started (T). Every demo date is relative to it. Null before the first run. */
  anchorDate: IsoDate | null;
  project: DemoProject | null;
  /** Steps finished so far, in DEMO_STEPS order. */
  completedSteps: DemoStep[];
  /** Demo epic keys by demo id (E1..E6), as Jira returned them. */
  epicKeys: Record<string, string>;
  /** Visible notes, for example "Confluence is not connected, so account pages were skipped". */
  notes: string[];
  /** True when E1's due date has been moved by the demo move. */
  demoMoveApplied: boolean;
}

export interface RunDemoStepRequest {
  step: DemoStep;
  /** Only for step 'project': seed into this project instead of finding or creating ROAD. */
  projectKey?: string;
}

export interface ProjectOption {
  key: string;
  id: string;
  name: string;
}

export interface RunDemoStepResponse {
  step: DemoStep;
  /** One line for the progress list, e.g. "Created 6 epics". */
  message: string;
  /** Set when step 'project' could not find or create ROAD: the UI shows a project picker. */
  needsProjectChoice?: { reason: string; projects: ProjectOption[] };
  state: DemoState;
}

export interface ApplyDemoMoveResponse {
  epicKey: string;
  oldDueDate: IsoDate | null;
  newDueDate: IsoDate;
  affectedCount: number;
  arrExposureUsd: number;
}

export interface ResetDemoDataResponse {
  customersDeleted: number;
  promisesDeleted: number;
  eventsDeleted: number;
  issuesDeleted: number;
  projectDeleted: boolean;
  pagesDeleted: number;
  /** Anything that could not be removed, in plain words. */
  notes: string[];
}

export interface RecalculateAllResponse {
  epics: number;
  promises: number;
  statusChanges: number;
  failedEpics: string[];
}

/** Teamwork Graph persisted query keys, registered in the TWG Query Builder. Null = not set. */
export interface IntegrationSettings {
  twgLinkedPagesQueryKey: string | null;
  twgOwningTeamQueryKey: string | null;
}

export interface GetEventsForEpicRequest {
  epicKey: string;
}

/**
 * The resolver contract. Compatible with the `Definitions` type shared by `@forge/resolver`
 * (`makeResolver`) and `@forge/bridge` (`makeInvoke`), so both sides are type-checked against it.
 * A resolver with no parameter is invoked without a payload.
 */
export type ResolverDefinitions = {
  getImpactForEpic: (req: GetImpactForEpicRequest) => ResolverResult<ImpactSummary>;
  listLedger: (req: ListLedgerRequest) => ResolverResult<ListLedgerResponse>;
  registerPromise: (req: RegisterPromiseRequest) => ResolverResult<CustomerPromise>;
  updatePromise: (req: UpdatePromiseRequest) => ResolverResult<CustomerPromise>;
  deletePromise: (req: DeletePromiseRequest) => ResolverResult<DeletePromiseResponse>;
  listCustomers: () => ResolverResult<Customer[]>;
  upsertCustomer: (req: UpsertCustomerRequest) => ResolverResult<Customer>;
  getSettings: () => ResolverResult<Settings>;
  saveSettings: (req: SaveSettingsRequest) => ResolverResult<Settings>;
  getDemoState: () => ResolverResult<DemoState>;
  runDemoStep: (req: RunDemoStepRequest) => ResolverResult<RunDemoStepResponse>;
  applyDemoMove: () => ResolverResult<ApplyDemoMoveResponse>;
  resetDemoData: () => ResolverResult<ResetDemoDataResponse>;
  recalculateAll: () => ResolverResult<RecalculateAllResponse>;
  getIntegrationSettings: () => ResolverResult<IntegrationSettings>;
  saveIntegrationSettings: (req: IntegrationSettings) => ResolverResult<IntegrationSettings>;
  getEventsForEpic: (req: GetEventsForEpicRequest) => ResolverResult<PromiseEvent[]>;
};

export type ResolverName = keyof ResolverDefinitions;

export const RESOLVER_NAMES = [
  'getImpactForEpic',
  'listLedger',
  'registerPromise',
  'updatePromise',
  'deletePromise',
  'listCustomers',
  'upsertCustomer',
  'getSettings',
  'saveSettings',
  'getDemoState',
  'runDemoStep',
  'applyDemoMove',
  'resetDemoData',
  'recalculateAll',
  'getIntegrationSettings',
  'saveIntegrationSettings',
  'getEventsForEpic',
] as const satisfies readonly ResolverName[];

/** Request payload type for a resolver (`undefined` for resolvers without a payload). */
export type ResolverRequest<N extends ResolverName> = Parameters<ResolverDefinitions[N]>[0];

/** Unwrapped success data type for a resolver. */
export type ResolverData<N extends ResolverName> =
  ReturnType<ResolverDefinitions[N]> extends ResolverResult<infer T> ? T : never;
