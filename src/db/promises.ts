import type { CustomerPromise, PromiseStatus } from '../shared/contracts';
import { type PromiseRow, rowToPromise, toDbDateTime, toDbDateTimeOrNull } from './mappers';
import { execute, query } from './sql';

const COLUMNS =
  'id, customer_id, epic_key, epic_id, description, promised_date, source_url, status, ' +
  'status_reason, last_evaluated_at, customer_informed_at, created_at';

export async function getPromise(id: string): Promise<CustomerPromise | null> {
  const rows = await query<PromiseRow>(`SELECT ${COLUMNS} FROM promises WHERE id = ?`, id);
  return rows[0] ? rowToPromise(rows[0]) : null;
}

export async function listPromisesForEpic(epicKey: string): Promise<CustomerPromise[]> {
  const rows = await query<PromiseRow>(
    `SELECT ${COLUMNS} FROM promises WHERE epic_key = ? ORDER BY promised_date, created_at`,
    epicKey,
  );
  return rows.map(rowToPromise);
}

/** Cheap check used by triggers before any Jira call. */
export async function epicHasPromises(epicKey: string): Promise<boolean> {
  const rows = await query<{ one: number }>(
    'SELECT 1 AS one FROM promises WHERE epic_key = ? LIMIT 1',
    epicKey,
  );
  return rows.length > 0;
}

/** Every promise, oldest promised date first. Data volumes are small (one row per commitment). */
export async function listAllPromises(): Promise<CustomerPromise[]> {
  const rows = await query<PromiseRow>(
    `SELECT ${COLUMNS} FROM promises ORDER BY promised_date, created_at`,
  );
  return rows.map(rowToPromise);
}

export async function insertPromise(p: CustomerPromise): Promise<void> {
  await execute(
    `INSERT INTO promises (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    p.id,
    p.customerId,
    p.epicKey,
    p.epicId,
    p.description,
    p.promisedDate,
    p.sourceUrl,
    p.status,
    p.statusReason,
    toDbDateTimeOrNull(p.lastEvaluatedAt),
    toDbDateTimeOrNull(p.customerInformedAt),
    toDbDateTime(p.createdAt),
  );
}

/** Update the user-editable fields. Status is written separately by the engine. */
export async function updatePromiseDetails(p: CustomerPromise): Promise<void> {
  await execute(
    `UPDATE promises
        SET description = ?, promised_date = ?, source_url = ?, customer_informed_at = ?
      WHERE id = ?`,
    p.description,
    p.promisedDate,
    p.sourceUrl,
    toDbDateTimeOrNull(p.customerInformedAt),
    p.id,
  );
}

export async function updatePromiseStatus(
  id: string,
  status: PromiseStatus,
  statusReason: string,
  evaluatedAt: string,
  epicId: string,
): Promise<void> {
  await execute(
    `UPDATE promises
        SET status = ?, status_reason = ?, last_evaluated_at = ?, epic_id = ?
      WHERE id = ?`,
    status,
    statusReason,
    toDbDateTime(evaluatedAt),
    epicId,
    id,
  );
}

export async function deletePromise(id: string): Promise<number> {
  return execute('DELETE FROM promises WHERE id = ?', id);
}

export async function deleteAllPromises(): Promise<number> {
  return execute('DELETE FROM promises');
}
