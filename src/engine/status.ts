/**
 * The COMMITMENT OS status engine. Pure and deterministic: the same inputs always give the same
 * status and reason. Used by resolvers, triggers, Rovo actions and MCP. Rovo never decides a
 * status; it only repeats what this returns.
 *
 * Rules, evaluated in order on UTC calendar days:
 *   1. KEPT     epic in a Done status category AND resolved on or before the promised date.
 *   2. BROKEN   resolved after the promised date ("delivered late"), OR epic due date after the
 *               promised date, OR today is after the promised date and the epic is not done.
 *   3. AT_RISK  no due date, OR the epic is not done and its due date is before today (overdue),
 *               OR promised - due <= riskBufferDays, OR
 *               (open children / all children > openChildRatio AND promised - today <= lookaheadDays).
 *   4. ON_TRACK everything else.
 *
 * Agreed edge cases:
 *   - Done with no resolution date at all: AT_RISK, "Done but no resolution date recorded".
 *     (src/jira/epic.ts already falls back to the status-category change date when Jira has
 *     no resolution date, so this only happens when neither exists.)
 *   - On the promised date itself the promise is not yet BROKEN ("after" is strict).
 *   - An epic with no child issues never triggers the child-ratio rule.
 *   - A linked epic that was deleted (the app itself can no longer see it): BROKEN via
 *     deletedEpicResult().
 */
import type {
  CustomerPromise,
  EpicSnapshot,
  IsoDate,
  Settings,
  StatusResult,
} from '../shared/contracts';
import { daysBetween, formatDay, formatPair, pluralDays, utcDateOf } from './dates';

/** The parts of a promise the engine reads. */
export type EvaluablePromise = Pick<CustomerPromise, 'promisedDate'>;

export function evaluatePromise(
  promise: EvaluablePromise,
  epic: EpicSnapshot,
  settings: Settings,
  today: Date,
): StatusResult {
  const promised: IsoDate = promise.promisedDate;
  const todayDate = utcDateOf(today);
  const isDone = epic.statusCategory === 'done';
  const resolved = epic.resolutionDate;

  // 1. KEPT
  if (isDone && resolved !== null && resolved <= promised) {
    if (resolved === promised) {
      return { status: 'KEPT', reason: `Delivered on the promised date, ${formatDay(promised)}` };
    }
    const [r, p] = formatPair(resolved, promised);
    return {
      status: 'KEPT',
      reason: `Delivered ${r}, ${pluralDays(daysBetween(resolved, promised))} before the promised ${p}`,
    };
  }

  // 2. BROKEN
  if (resolved !== null && resolved > promised) {
    const [r, p] = formatPair(resolved, promised);
    return {
      status: 'BROKEN',
      reason: `Delivered late: resolved ${r}, ${pluralDays(daysBetween(promised, resolved))} after the promised ${p}`,
    };
  }
  if (isDone && resolved === null) {
    // Cannot prove the delivery date; flag rather than guess.
    return { status: 'AT_RISK', reason: 'Epic is done but no resolution date is recorded' };
  }
  if (epic.dueDate !== null && epic.dueDate > promised) {
    const [d, p] = formatPair(epic.dueDate, promised);
    return {
      status: 'BROKEN',
      reason: `Epic due ${d} is ${pluralDays(daysBetween(promised, epic.dueDate))} after the promised ${p}`,
    };
  }
  if (todayDate > promised && !isDone) {
    const [p, t] = formatPair(promised, todayDate);
    return {
      status: 'BROKEN',
      reason: `Promised date ${p} has passed (today is ${t}) and the epic is not done`,
    };
  }

  // 3. AT_RISK
  if (epic.dueDate === null) {
    return { status: 'AT_RISK', reason: 'No delivery date set on the epic' };
  }
  if (!isDone && epic.dueDate < todayDate) {
    const [d] = formatPair(epic.dueDate, todayDate);
    return {
      status: 'AT_RISK',
      reason: `Epic was due ${d} and is still open (${pluralDays(daysBetween(epic.dueDate, todayDate))} overdue)`,
    };
  }
  const buffer = daysBetween(epic.dueDate, promised);
  if (buffer <= settings.riskBufferDays) {
    const [d, p] = formatPair(epic.dueDate, promised);
    const reason =
      buffer === 0
        ? `Epic is due on the promised date, ${p}, with no buffer (buffer needed: ${pluralDays(settings.riskBufferDays)})`
        : `Epic due ${d} is only ${pluralDays(buffer)} before the promised ${p} (buffer needed: ${pluralDays(settings.riskBufferDays)})`;
    return { status: 'AT_RISK', reason };
  }
  const daysLeft = daysBetween(todayDate, promised);
  if (
    epic.childTotal > 0 &&
    epic.childOpen / epic.childTotal > settings.openChildRatio &&
    daysLeft <= settings.lookaheadDays
  ) {
    return {
      status: 'AT_RISK',
      reason: `${epic.childOpen} of ${epic.childTotal} child issues are still open with ${pluralDays(daysLeft)} to the promised ${formatDay(promised)}`,
    };
  }

  // 4. ON_TRACK
  const [d, p] = formatPair(epic.dueDate, promised);
  return {
    status: 'ON_TRACK',
    reason: `Epic due ${d} is ${pluralDays(buffer)} before the promised ${p}`,
  };
}

/**
 * Result for a promise whose epic was deleted. Only use it when the APP cannot see the epic
 * (a user without permission is not a deletion).
 */
export function deletedEpicResult(epicKey: string): StatusResult {
  return { status: 'BROKEN', reason: `Epic ${epicKey} deleted: the commitment has no delivery plan` };
}
