/**
 * What the demo loader created, so reset can delete exactly that and the loader can resume
 * without duplicates. Stored in the existing key/value `settings` table under `demo:*` keys
 * (no schema change; settingsFromRows ignores them).
 *
 *   demo:anchor                -> "2026-12-21" (day T)
 *   demo:project               -> "KEY|id|created" or "KEY|id|existing"
 *   demo:epic:E1               -> "ROAD-12|10045"
 *   demo:child:E1:0            -> "ROAD-13|10046"
 *   demo:progress              -> "done"
 *   demo:customer:northwind    -> customer id
 *   demo:promise:p1            -> promise id
 *   demo:space                 -> "ACCT|spaceId|created" or "ACCT|spaceId|existing"
 *   demo:page:northwind        -> Confluence page id
 *   demo:note:<step>           -> visible note
 *   demo:step:<step>           -> "done"
 *   demo:move                  -> "applied"
 */
import { execute, query } from './sql';

export const DEMO_PREFIX = 'demo:';

export async function readDemoRecords(): Promise<Map<string, string>> {
  const rows = await query<{ key: string; value: string }>(
    'SELECT `key`, value FROM settings WHERE `key` LIKE ?',
    `${DEMO_PREFIX}%`,
  );
  return new Map(rows.map((r) => [r.key, r.value]));
}

export async function writeDemoRecord(key: string, value: string): Promise<void> {
  if (!key.startsWith(DEMO_PREFIX)) throw new Error(`Demo record keys start with ${DEMO_PREFIX}`);
  await execute(
    'INSERT INTO settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = ?',
    key,
    value.slice(0, 255),
    value.slice(0, 255),
  );
}

export async function deleteDemoRecord(key: string): Promise<void> {
  await execute('DELETE FROM settings WHERE `key` = ?', key);
}

export async function deleteAllDemoRecords(): Promise<number> {
  return execute('DELETE FROM settings WHERE `key` LIKE ?', `${DEMO_PREFIX}%`);
}

/** Also clear the per-epic comment debounce rows (`lastComment:*`). */
export async function deleteCommentThrottleRows(): Promise<number> {
  return execute('DELETE FROM settings WHERE `key` LIKE ?', 'lastComment:%');
}

/** "a|b|c" -> ["a", "b", "c"] */
export function splitRecord(value: string | undefined): string[] {
  return value ? value.split('|') : [];
}
