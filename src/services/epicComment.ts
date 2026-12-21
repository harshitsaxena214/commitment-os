/**
 * The one comment COMMITMENT OS posts on an epic when commitments newly become AT_RISK or
 * BROKEN. All numbers come from the engine; this only formats them.
 *
 * POST /rest/api/3/issue/{key}/comment as the app (scope: write:jira-work). The issue-updated
 * trigger uses `ignoreSelf`, so the event our comment raises never re-enters the app.
 */
import api, { getAppContext, route } from '@forge/api';
import { ARR_EXPOSURE_LABEL, type EpicSnapshot, type PromiseWithCustomer } from '../shared/contracts';
import { affectedCustomers, computeArrExposure, isAffected } from '../engine/impact';

export function formatUsd(amount: number): string {
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}

export interface CommentFacts {
  affectedPromises: number;
  arrExposureUsd: number;
  owners: string[];
}

export function commentFacts(promises: readonly PromiseWithCustomer[]): CommentFacts {
  const affected = promises.filter((p) => isAffected(p.status));
  return {
    affectedPromises: affected.length,
    arrExposureUsd: computeArrExposure(promises),
    owners: [...new Set(affectedCustomers(promises).map((c) => c.ownerLabel))],
  };
}

/** "2 customer commitments affected · ARR exposure $320,000 · owners: Priya Raman (CSM), Marcus Lee (AE)" */
export function commentSummaryLine(facts: CommentFacts): string {
  const noun = facts.affectedPromises === 1 ? 'commitment' : 'commitments';
  const owners = facts.owners.length > 0 ? facts.owners.join(', ') : 'none recorded';
  return `${facts.affectedPromises} customer ${noun} affected · ARR exposure ${formatUsd(facts.arrExposureUsd)} · owners: ${owners}`;
}

/** Atlassian Document Format body for the comment. */
export function buildCommentAdf(facts: CommentFacts, ledgerUrl: string | null): object {
  const summary: object[] = [{ type: 'text', text: commentSummaryLine(facts) }];
  if (ledgerUrl) {
    summary.push(
      { type: 'text', text: ' · ' },
      { type: 'text', text: 'Open the Commitment Ledger', marks: [{ type: 'link', attrs: { href: ledgerUrl } }] },
    );
  }
  return {
    version: 1,
    type: 'doc',
    content: [
      { type: 'paragraph', content: summary },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: `${ARR_EXPOSURE_LABEL}. Posted by COMMITMENT OS after a date or status change on this epic.`, marks: [{ type: 'em' }] },
        ],
      },
    ],
  };
}

/** Global page URL of the ledger for this environment, e.g. https://site/jira/apps/<app>/<env>. */
export function ledgerUrlFor(epicUrl: string): string | null {
  try {
    const origin = new URL(epicUrl).origin;
    const ctx = getAppContext();
    return `${origin}/jira/apps/${ctx.appAri.appId}/${ctx.environmentAri.environmentId}`;
  } catch {
    return null;
  }
}

export async function postEpicComment(
  epic: EpicSnapshot,
  promises: readonly PromiseWithCustomer[],
): Promise<void> {
  const body = buildCommentAdf(commentFacts(promises), ledgerUrlFor(epic.url));
  const response = await api.asApp().requestJira(route`/rest/api/3/issue/${epic.key}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ body }),
  });
  if (!response.ok) {
    throw new Error(`Posting comment on ${epic.key} failed: HTTP ${response.status}`);
  }
}
