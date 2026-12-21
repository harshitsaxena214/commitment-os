/**
 * Debounce for epic comments: at most one COMMITMENT OS comment per epic per window.
 *
 * Stored in the existing key/value `settings` table under `lastComment:<EPIC-KEY>` with an ISO
 * timestamp value (no schema change). The claim is atomic, so two trigger invocations arriving
 * together cannot both post:
 *   1. INSERT IGNORE creates the row the first time (1 row affected = claimed);
 *   2. otherwise a conditional UPDATE moves the timestamp only if the window has passed
 *      (1 row affected = claimed). ISO-8601 UTC strings compare correctly as text.
 */
import { execute } from './sql';

export const COMMENT_WINDOW_MS = 10 * 60 * 1000;

export function throttleKey(epicKey: string): string {
  return `lastComment:${epicKey}`;
}

/** Returns true when this caller may post a comment on the epic now. */
export async function claimCommentSlot(epicKey: string, now: Date = new Date()): Promise<boolean> {
  const key = throttleKey(epicKey);
  const nowIso = now.toISOString();
  const inserted = await execute(
    'INSERT IGNORE INTO settings (`key`, value) VALUES (?, ?)',
    key,
    nowIso,
  );
  if (inserted === 1) return true;
  const cutoffIso = new Date(now.getTime() - COMMENT_WINDOW_MS).toISOString();
  const updated = await execute(
    'UPDATE settings SET value = ? WHERE `key` = ? AND value <= ?',
    nowIso,
    key,
    cutoffIso,
  );
  return updated === 1;
}
