/**
 * Forge SQL schema, applied with the migrationRunner pattern from the Forge SQL docs.
 *
 * - One statement per migration (Forge SQL allows a single statement per call).
 * - Every statement is idempotent (CREATE TABLE IF NOT EXISTS), so re-runs are safe.
 * - The runner records applied names per installation and skips them next time.
 * - Never edit or reorder an existing migration. Add a new one with the next version number.
 *
 * `ensureSchema()` runs the migrations at most once per warm function instance. It is called
 * from every repository query (so the first resolver call applies the schema) and should be
 * called at the start of every trigger handler.
 */
import { migrationRunner } from '@forge/sql';

const STATUS_ENUM = "ENUM('KEPT','ON_TRACK','AT_RISK','BROKEN')";
const EVENT_TYPE_ENUM =
  "ENUM('CREATED','SLIPPED','RECOVERED','STATUS_CHANGED','CUSTOMER_INFORMED','PAGE_MAY_BE_STALE')";

export const CREATE_CUSTOMERS = `CREATE TABLE IF NOT EXISTS customers (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  arr_usd INT NOT NULL,
  owner_label VARCHAR(255) NOT NULL,
  owner_account_id VARCHAR(128) NULL,
  confluence_page_id VARCHAR(64) NULL,
  confluence_page_url VARCHAR(1024) NULL,
  created_at DATETIME(3) NOT NULL
)`;

export const CREATE_PROMISES = `CREATE TABLE IF NOT EXISTS promises (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  customer_id VARCHAR(36) NOT NULL,
  epic_key VARCHAR(64) NOT NULL,
  epic_id VARCHAR(32) NOT NULL,
  description VARCHAR(2000) NOT NULL,
  promised_date DATE NOT NULL,
  source_url VARCHAR(1024) NULL,
  status ${STATUS_ENUM} NOT NULL,
  status_reason VARCHAR(500) NOT NULL,
  last_evaluated_at DATETIME(3) NULL,
  customer_informed_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL,
  INDEX idx_promises_epic_key (epic_key),
  INDEX idx_promises_customer_id (customer_id)
)`;

export const CREATE_PROMISE_EVENTS = `CREATE TABLE IF NOT EXISTS promise_events (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  promise_id VARCHAR(36) NOT NULL,
  type ${EVENT_TYPE_ENUM} NOT NULL,
  old_status ${STATUS_ENUM} NULL,
  new_status ${STATUS_ENUM} NULL,
  old_due_date DATE NULL,
  new_due_date DATE NULL,
  slip_days INT NULL,
  note VARCHAR(1000) NULL,
  created_at DATETIME(3) NOT NULL,
  INDEX idx_promise_events_promise (promise_id, created_at)
)`;

export const CREATE_SETTINGS = `CREATE TABLE IF NOT EXISTS settings (
  \`key\` VARCHAR(64) NOT NULL PRIMARY KEY,
  value VARCHAR(255) NOT NULL
)`;

/** Ordered migrations. Names are permanent once deployed. */
export const MIGRATIONS: ReadonlyArray<readonly [name: string, statement: string]> = [
  ['v001_create_customers', CREATE_CUSTOMERS],
  ['v002_create_promises', CREATE_PROMISES],
  ['v003_create_promise_events', CREATE_PROMISE_EVENTS],
  ['v004_create_settings', CREATE_SETTINGS],
];

// The docs require a single migrationRunner invocation per app: enqueue once at module load.
let runner = migrationRunner;
for (const [name, statement] of MIGRATIONS) {
  runner = runner.enqueue(name, statement);
}

let schemaReady: Promise<void> | null = null;

/** Apply pending migrations once per warm instance. Retries on the next call if it failed. */
export function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = runner
      .run()
      .then((applied) => {
        if (applied.length > 0) console.log('COMMITMENT OS migrations applied:', applied);
      })
      .catch((error: unknown) => {
        schemaReady = null;
        throw error;
      });
  }
  return schemaReady;
}
