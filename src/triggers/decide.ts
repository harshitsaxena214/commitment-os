/**
 * Pure decisions for the Jira event triggers (unit-tested, no I/O).
 */
import { normaliseIssueKey } from '../jira/parse';

/** Changelog fields on an epic that can change a promise's status. */
export const EPIC_FIELDS = new Set(['duedate', 'status', 'resolution']);
/** Changelog fields on a child that change the parent's open/total child counts. */
export const CHILD_FIELDS = new Set(['status', 'resolution', 'IssueParentAssociation']);

export interface ChangelogItem {
  field?: string;
  fieldId?: string;
  from?: string | null;
  to?: string | null;
}

export interface IssueEvent {
  selfGenerated?: boolean;
  issue?: { key?: string; fields?: { parent?: { key?: string } } };
  changelog?: { items?: ChangelogItem[] };
}

function touches(items: readonly ChangelogItem[], fields: ReadonlySet<string>): boolean {
  return items.some((i) => fields.has(i.fieldId ?? '') || fields.has(i.field ?? ''));
}

/**
 * Which issue keys to check for promises after an issue-updated event:
 * - the issue itself, when its due date, status or resolution changed;
 * - its parent, when the child's status, resolution or parent link changed.
 * Self-generated events never qualify (belt and braces with the manifest's ignoreSelf filter).
 */
export function candidateEpicKeys(event: IssueEvent): { asEpic: string | null; asParent: string | null } {
  if (event.selfGenerated) return { asEpic: null, asParent: null };
  const items = event.changelog?.items ?? [];
  const key = normaliseIssueKey(event.issue?.key);
  const parent = normaliseIssueKey(event.issue?.fields?.parent?.key);
  return {
    asEpic: key && touches(items, EPIC_FIELDS) ? key : null,
    asParent: parent && touches(items, CHILD_FIELDS) ? parent : null,
  };
}

/** Promise ids that moved from an unaffected status into AT_RISK or BROKEN. */
export function newlyAffected<S extends string>(
  previous: ReadonlyMap<string, S>,
  current: ReadonlyArray<{ id: string; status: S }>,
): string[] {
  const affected = (s: S | undefined) => s === 'AT_RISK' || s === 'BROKEN';
  return current.filter((p) => affected(p.status) && !affected(previous.get(p.id))).map((p) => p.id);
}
