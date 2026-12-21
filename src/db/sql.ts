/**
 * Thin wrapper around @forge/sql.
 *
 * Every query goes through `query()` / `execute()` with `?` placeholders and bound parameters.
 * Never build SQL by concatenating values.
 */
import { sql, type UpdateQueryResponse } from '@forge/sql';
import { ensureSchema } from './migrations';

export type SqlParam = string | number | null;

/** Run a SELECT and return its rows. */
export async function query<Row>(statement: string, ...params: SqlParam[]): Promise<Row[]> {
  await ensureSchema();
  const result = await sql.prepare<Row>(statement).bindParams(...params).execute();
  return result.rows as Row[];
}

/** Run an INSERT / UPDATE / DELETE and return the number of affected rows. */
export async function execute(statement: string, ...params: SqlParam[]): Promise<number> {
  await ensureSchema();
  const result = await sql
    .prepare<UpdateQueryResponse>(statement)
    .bindParams(...params)
    .execute();
  return (result.rows as UpdateQueryResponse).affectedRows;
}
