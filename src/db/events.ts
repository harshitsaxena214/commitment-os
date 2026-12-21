import type { PromiseEvent } from '../shared/contracts';
import { type PromiseEventRow, rowToEvent, toDbDateTime } from './mappers';
import { execute, query } from './sql';

const COLUMNS =
  'id, promise_id, type, old_status, new_status, old_due_date, new_due_date, slip_days, note, created_at';

export async function insertEvent(e: PromiseEvent): Promise<void> {
  await execute(
    `INSERT INTO promise_events (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    e.id,
    e.promiseId,
    e.type,
    e.oldStatus,
    e.newStatus,
    e.oldDueDate,
    e.newDueDate,
    e.slipDays,
    e.note,
    toDbDateTime(e.createdAt),
  );
}

/** Events of every promise on an epic, newest first. */
export async function listEventsForEpic(epicKey: string): Promise<PromiseEvent[]> {
  const rows = await query<PromiseEventRow>(
    `SELECT e.id, e.promise_id, e.type, e.old_status, e.new_status, e.old_due_date,
            e.new_due_date, e.slip_days, e.note, e.created_at
       FROM promise_events e
       JOIN promises p ON p.id = e.promise_id
      WHERE p.epic_key = ?
      ORDER BY e.created_at DESC, e.id`,
    epicKey,
  );
  return rows.map(rowToEvent);
}

/** The epic due date we last recorded for a promise, or null if never recorded. */
export async function lastKnownDueDate(promiseId: string): Promise<string | null> {
  const rows = await query<{ new_due_date: string }>(
    `SELECT new_due_date FROM promise_events
      WHERE promise_id = ? AND new_due_date IS NOT NULL
      ORDER BY created_at DESC
      LIMIT 1`,
    promiseId,
  );
  return rows[0] ? rows[0].new_due_date.slice(0, 10) : null;
}

export async function deleteEventsForPromise(promiseId: string): Promise<number> {
  return execute('DELETE FROM promise_events WHERE promise_id = ?', promiseId);
}

export async function deleteAllEvents(): Promise<number> {
  return execute('DELETE FROM promise_events');
}
