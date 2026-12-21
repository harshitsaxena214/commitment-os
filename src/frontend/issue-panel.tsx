import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Link,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Tag,
  Text,
  useProductContext,
  xcss,
} from '@forge/react';
import { requestJira, rovo } from '@forge/bridge';
import type { ImpactSummary, LinkedPage, PromiseEvent, PromiseWithCustomer, StalePage } from '../shared/contracts';
import { invoke } from './api';
import { StatusLozenge } from './components/StatusLozenge';
import { RegisterCommitmentModal } from './components/RegisterCommitmentModal';
import {
  ARR_CAPTION,
  STATUS_LABEL,
  compareByStatusThenDate,
  deliveryLine,
  formatDate,
  formatTimestamp,
  formatUsdCompact,
  isAffected,
  plural,
} from './format';

const headerStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'radius.small',
  padding: 'space.200',
});

type EpicCheck = 'checking' | 'epic' | 'not-epic';

/** Rovo agent declared in manifest.yml (rovo:agent). */
const AGENT_KEY = 'commitment-os-agent';
const AGENT_NAME = 'Commitment OS';

type RovoState = 'checking' | 'enabled' | 'unavailable';

const SOURCE_LABEL: Record<LinkedPage['source'], string> = {
  'teamwork-graph': 'Teamwork Graph',
  'customer-page': 'Account page',
  'jira-remote-link': 'Jira link',
};

const StalePages = ({ pages }: { pages: StalePage[] }) =>
  pages.length === 0 ? null : (
    <SectionMessage appearance="warning" title="Account pages may contain outdated commitment information">
      <Stack space="space.100">
        {pages.map((p) => (
          <Stack key={p.pageUrl} space="space.0">
            <Link href={p.pageUrl} openNewTab>
              {`${p.customerName}: ${p.pageTitle}`}
            </Link>
            <Text size="small" color="color.text.subtle">{p.reason}</Text>
          </Stack>
        ))}
      </Stack>
    </SectionMessage>
  );

const LinkedPages = ({ pages }: { pages: LinkedPage[] }) =>
  pages.length === 0 ? null : (
    <Stack space="space.050">
      <Heading as="h3" size="xsmall">
        Linked pages
      </Heading>
      {pages.map((p) => (
        <Inline key={p.url} space="space.100" alignBlock="center">
          <Link href={p.url} openNewTab>
            {p.title}
          </Link>
          <Text size="small" color="color.text.subtlest">{SOURCE_LABEL[p.source]}</Text>
        </Inline>
      ))}
    </Stack>
  );

interface IssueContext {
  key?: string;
  type?: string;
}

/** Epic = hierarchy level 1 (works for company- and team-managed projects); falls back to the type name. */
async function isEpic(issue: IssueContext): Promise<boolean> {
  if (!issue.key) return false;
  try {
    const response = await requestJira(
      `/rest/api/3/issue/${encodeURIComponent(issue.key)}?fields=issuetype`,
      { headers: { Accept: 'application/json' } },
    );
    if (response.ok) {
      const body = (await response.json()) as {
        fields?: { issuetype?: { hierarchyLevel?: number; name?: string } };
      };
      const type = body.fields?.issuetype;
      return type?.hierarchyLevel === 1 || type?.name === 'Epic';
    }
  } catch {
    // fall through to the context value
  }
  return issue.type === 'Epic';
}

function describeEvent(e: PromiseEvent): string {
  switch (e.type) {
    case 'CREATED':
      return `Commitment registered${e.newStatus ? ` as ${STATUS_LABEL[e.newStatus]}` : ''}`;
    case 'SLIPPED':
      return e.slipDays !== null
        ? `Epic date slipped ${plural(e.slipDays, 'day')} (${formatDate(e.oldDueDate)} → ${formatDate(e.newDueDate)})`
        : e.note ?? 'Epic due date changed';
    case 'RECOVERED':
      return `Epic date pulled in ${plural(Math.abs(e.slipDays ?? 0), 'day')} (${formatDate(e.oldDueDate)} → ${formatDate(e.newDueDate)})`;
    case 'STATUS_CHANGED':
      return `${e.oldStatus ? STATUS_LABEL[e.oldStatus] : '—'} → ${e.newStatus ? STATUS_LABEL[e.newStatus] : '—'}${e.note ? `: ${e.note}` : ''}`;
    case 'CUSTOMER_INFORMED':
      return 'Customer marked as informed';
    case 'PAGE_MAY_BE_STALE':
      return e.note ?? 'Account page may be out of date';
    default:
      return e.note ?? e.type;
  }
}

const PromiseTable = ({ promises }: { promises: PromiseWithCustomer[] }) => {
  const rows = [...promises]
    .sort((a, b) => compareByStatusThenDate({ ...a, customerName: a.customer.name }, { ...b, customerName: b.customer.name }))
    .map((p) => ({
      key: p.id,
      cells: [
        {
          key: 'customer',
          content: (
            <Stack space="space.025">
              <Text>
                <Strong>{p.customer.name}</Strong>
              </Text>
              <Text size="small" color="color.text.subtle">
                {`${formatUsdCompact(p.customer.arrUsd)} ARR · ${p.customer.ownerLabel}`}
              </Text>
            </Stack>
          ),
        },
        {
          key: 'promise',
          content: (
            <Stack space="space.025">
              <Text>{p.description}</Text>
              <Text size="small" color="color.text.subtle">{`Promised ${formatDate(p.promisedDate)}`}</Text>
            </Stack>
          ),
        },
        {
          key: 'status',
          content: (
            <Stack space="space.050">
              <StatusLozenge status={p.status} />
              <Text size="small" color="color.text.subtle">{p.statusReason}</Text>
            </Stack>
          ),
        },
        {
          key: 'account',
          content: (
            <Stack space="space.050" alignInline="start">
              {p.customer.confluencePageUrl ? (
                <Link href={p.customer.confluencePageUrl} openNewTab>
                  Account page
                </Link>
              ) : (
                <Text size="small" color="color.text.subtlest">No account page</Text>
              )}
              {p.customerInformedAt && <Tag text="Customer informed" />}
            </Stack>
          ),
        },
      ],
    }));

  return (
    <DynamicTable
      label="Customer commitments on this epic"
      head={{
        cells: [
          { key: 'customer', content: 'Customer' },
          { key: 'promise', content: 'Commitment' },
          { key: 'status', content: 'Status' },
          { key: 'account', content: 'Account' },
        ],
      }}
      rows={rows}
    />
  );
};

const Timeline = ({ events, promises }: { events: PromiseEvent[]; promises: PromiseWithCustomer[] }) => {
  const customerByPromise = new Map(promises.map((p) => [p.id, p.customer.name]));
  const latest = (events || []).slice(0, 10);
  return (
    <Stack space="space.100">
      <Heading as="h3" size="xsmall">
        Timeline
      </Heading>
      {latest.length === 0 ? (
        <Text color="color.text.subtle">No changes recorded yet.</Text>
      ) : (
        latest.map((e) => (
          <Stack key={e.id} space="space.0">
            <Text>
              <Strong>{customerByPromise.get(e.promiseId) ?? 'Commitment'}</Strong>
              {` · ${describeEvent(e)}`}
            </Text>
            <Text size="small" color="color.text.subtlest">{formatTimestamp(e.createdAt)}</Text>
          </Stack>
        ))
      )}
    </Stack>
  );
};

const IssuePanel = () => {
  const context = useProductContext();
  const issue = (context?.extension as { issue?: IssueContext } | undefined)?.issue;
  const epicKey = issue?.key ?? '';

  const [epicCheck, setEpicCheck] = useState<EpicCheck>('checking');
  const [impact, setImpact] = useState<ImpactSummary | null>(null);
  const [events, setEvents] = useState<PromiseEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [rovoState, setRovoState] = useState<RovoState>('checking');
  const [rovoError, setRovoError] = useState<string | null>(null);

  useEffect(() => {
    rovo
      .isEnabled()
      .then((enabled) => setRovoState(enabled ? 'enabled' : 'unavailable'))
      .catch(() => setRovoState('unavailable'));
  }, []);

  const openRovo = async () => {
    setRovoError(null);
    try {
      await rovo.open({
        type: 'forge',
        agentKey: AGENT_KEY,
        agentName: AGENT_NAME,
        prompt: `Draft customer updates for the commitments affected by ${epicKey}.`,
      });
    } catch (e) {
      setRovoError(e instanceof Error ? e.message : 'Rovo could not be opened.');
    }
  };

  const load = useCallback(async () => {
    if (!epicKey) return;
    setLoading(true);
    setError(null);
    try {
      const [impactResult, eventsResult] = await Promise.all([
        invoke('getImpactForEpic', { epicKey }),
        invoke('getEventsForEpic', { epicKey }),
      ]);
      if (!impactResult.ok) {
        setError(impactResult.error.message);
        return;
      }
      setImpact(impactResult.data);
      setEvents(eventsResult.ok ? eventsResult.data : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reach COMMITMENT OS.');
    } finally {
      setLoading(false);
    }
  }, [epicKey]);

  useEffect(() => {
    if (!issue) return;
    void isEpic(issue).then((epic) => setEpicCheck(epic ? 'epic' : 'not-epic'));
  }, [issue?.key]);

  useEffect(() => {
    if (epicCheck === 'epic') void load();
  }, [epicCheck, load]);

  const affected = useMemo(
    () => (impact?.promises || []).filter((p) => isAffected(p.status)),
    [impact],
  );

  if (!context || epicCheck === 'checking' || (epicCheck === 'epic' && loading && !impact)) {
    return <Spinner label="Loading customer impact" />;
  }

  if (epicCheck === 'not-epic') {
    return (
      <Text color="color.text.subtle">
        Customer Impact works on epics. Open the epic that delivers a customer commitment to see it.
      </Text>
    );
  }

  if (error) {
    return (
      <SectionMessage appearance="error" title="Customer impact could not be loaded">
        <Text>{error}</Text>
        <Button onClick={() => void load()}>Try again</Button>
      </SectionMessage>
    );
  }

  const modal = (
    <RegisterCommitmentModal
      epicKey={epicKey}
      isOpen={modalOpen}
      onClose={() => setModalOpen(false)}
      onRegistered={() => {
        setModalOpen(false);
        void load();
      }}
    />
  );

  if (!impact || impact.promises.length === 0) {
    return (
      <Stack space="space.150" alignInline="start">
        <Text>No customer commitments are linked to this epic yet.</Text>
        <Button appearance="primary" onClick={() => setModalOpen(true)}>
          Register commitment
        </Button>
        {modal}
      </Stack>
    );
  }

  const contextLabel = impact.contextSource === 'teamwork-graph' ? 'Teamwork Graph' : 'Jira REST';

  return (
    <Stack space="space.200">
      <Box xcss={headerStyle}>
        <Inline spread="space-between" alignBlock="start" shouldWrap rowSpace="space.150">
          <Stack space="space.050">
            <Heading as="h3" size="small">
              {plural(affected.length, 'affected commitment')}
            </Heading>
            <Text color="color.text.subtle">
              {deliveryLine(
                impact.epic.dueDate,
                impact.promises.map((p) => p.promisedDate),
              )}
            </Text>
            {impact.owners.length > 0 && (
              <Text size="small" color="color.text.subtle">{`Owners: ${impact.owners.join(', ')}`}</Text>
            )}
          </Stack>
          <Stack space="space.025" alignInline="end">
            <Heading as="h3" size="small">
              {`ARR exposure ${formatUsdCompact(impact.arrExposureUsd)}`}
            </Heading>
            <Text size="small" color="color.text.subtlest">{ARR_CAPTION}</Text>
          </Stack>
        </Inline>
      </Box>

      <PromiseTable promises={impact.promises} />

      <Inline space="space.100">
        <Button appearance="primary" onClick={() => setModalOpen(true)}>
          Register commitment
        </Button>
        {rovoState === 'enabled' && (
          <Button onClick={() => void openRovo()}>
            Draft customer updates
          </Button>
        )}
      </Inline>
      {rovoState === 'unavailable' && (
        <Text size="small" color="color.text.subtle">
          Drafting customer updates needs Rovo, which is not available on this site.
        </Text>
      )}
      {rovoError && <Text size="small" color="color.text.subtle">{rovoError}</Text>}

      <StalePages pages={impact.stalePages} />
      <LinkedPages pages={impact.linkedPages} />

      <Timeline events={events} promises={impact.promises} />

      <Text size="small" color="color.text.subtlest">
        {`Context: ${contextLabel}${impact.owningTeam ? ` · ${impact.contextSource === 'teamwork-graph' ? 'Owning team' : 'Epic assignee'}: ${impact.owningTeam}` : ''}`}
      </Text>
      {modal}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <IssuePanel />
  </React.StrictMode>,
);
