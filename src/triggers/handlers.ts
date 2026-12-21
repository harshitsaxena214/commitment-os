/**
 * Forge trigger handlers. Every handler:
 *   - calls ensureSchema() first;
 *   - is idempotent (re-delivery finds nothing new: same due date, same status, debounced comment);
 *   - never throws: errors are logged and the invocation ends normally.
 *
 * Jira calls run as the app (triggers have no user).
 */
import { ensureSchema } from '../db/migrations';
import { epicHasPromises } from '../db/promises';
import { claimCommentSlot } from '../db/commentThrottle';
import { reevaluateAllPromises, refreshEpic } from '../services/promises';
import { postEpicComment } from '../services/epicComment';
import { normaliseIssueKey } from '../jira/parse';
import { candidateEpicKeys, newlyAffected, type IssueEvent } from './decide';

const LOG = '[commitment-os]';

/**
 * Re-evaluate every promise on one epic and, if any promise newly became AT_RISK or BROKEN,
 * post one debounced comment on the epic.
 */
export async function processEpic(epicKey: string, reason: string): Promise<void> {
  if (!(await epicHasPromises(epicKey))) return;
  const { epic, promises, previousStatus } = await refreshEpic(epicKey, 'app');
  const changed = promises.filter((p) => previousStatus.get(p.id) !== p.status);
  console.log(
    `${LOG} ${reason}: ${epicKey} due=${epic?.dueDate ?? (epic ? 'none' : 'DELETED')}; ` +
      `${promises.length} promise(s); ` +
      (changed.length
        ? `${changed.length} status change(s): ` +
          changed.map((p) => `${previousStatus.get(p.id)}->${p.status}`).join(', ')
        : 'no status change'),
  );

  const fresh = newlyAffected(previousStatus, promises);
  if (fresh.length === 0 || !epic) return; // nothing new, or the epic no longer exists to comment on
  if (!(await claimCommentSlot(epic.key))) {
    console.log(`${LOG} ${epic.key}: comment skipped (debounced, one per 10 minutes)`);
    return;
  }
  await postEpicComment(epic, promises);
  console.log(`${LOG} ${epic.key}: posted impact comment (${fresh.length} newly affected)`);
}

/** trigger: avi:jira:updated:issue (filter: ignoreSelf + changelog expression). */
export async function onIssueUpdated(event: IssueEvent): Promise<void> {
  try {
    await ensureSchema();
    const { asEpic, asParent } = candidateEpicKeys(event);
    if (asEpic) await processEpic(asEpic, 'epic updated');
    if (asParent && asParent !== asEpic) await processEpic(asParent, `child ${event.issue?.key} updated`);
  } catch (error) {
    console.error(`${LOG} onIssueUpdated failed for ${event.issue?.key}:`, (error as Error).message);
  }
}

/** trigger: avi:jira:deleted:issue. A deleted epic breaks its promises; a deleted child changes counts. */
export async function onIssueDeleted(event: IssueEvent): Promise<void> {
  try {
    await ensureSchema();
    if (event.selfGenerated) return;
    const key = normaliseIssueKey(event.issue?.key);
    const parent = normaliseIssueKey(event.issue?.fields?.parent?.key);
    if (key) await processEpic(key, 'issue deleted');
    if (parent && parent !== key) await processEpic(parent, `child ${key} deleted`);
  } catch (error) {
    console.error(`${LOG} onIssueDeleted failed for ${event.issue?.key}:`, (error as Error).message);
  }
}

/** scheduledTrigger (daily): re-evaluate every non-KEPT promise so time-based breaks appear. */
export async function onDailySchedule(): Promise<void> {
  try {
    await ensureSchema();
    const summary = await reevaluateAllPromises('app', new Date(), { skipKept: true });
    console.log(`${LOG} daily re-evaluation`, JSON.stringify(summary));
  } catch (error) {
    console.error(`${LOG} daily re-evaluation failed:`, (error as Error).message);
  }
}
