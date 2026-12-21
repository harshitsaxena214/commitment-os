import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Label,
  Link,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tag,
  Text,
  xcss,
} from '@forge/react';
import {
  PROMISE_STATUSES,
  type Customer,
  type LedgerFilters,
  type ListLedgerResponse,
  type PromiseStatus,
} from '../shared/contracts';
import { invoke } from './api';
import { StatusLozenge } from './components/StatusLozenge';
import {
  ARR_CAPTION,
  STATUS_LABEL,
  STATUS_RANK,
  compareByStatusThenDate,
  formatDate,
  formatUsdCompact,
} from './format';

const cardStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'radius.small',
  padding: 'space.200',
  minWidth: '180px',
});

interface Option<T extends string> {
  label: string;
  value: T;
}

const STATUS_OPTIONS: Option<PromiseStatus>[] = [...PROMISE_STATUSES]
  .sort((a, b) => STATUS_RANK[a] - STATUS_RANK[b])
  .map((s) => ({ label: STATUS_LABEL[s], value: s }));

const SummaryCard = ({ label, value, caption }: { label: string; value: string; caption?: string }) => (
  <Box xcss={cardStyle}>
    <Stack space="space.050">
      <Text size="small" color="color.text.subtle">{label}</Text>
      <Heading as="h2" size="medium">
        {value}
      </Heading>
      {caption && <Text size="small" color="color.text.subtlest">{caption}</Text>}
    </Stack>
  </Box>
);

const Ledger = () => {
  const [statuses, setStatuses] = useState<Option<PromiseStatus>[]>([]);
  const [customer, setCustomer] = useState<Option<string> | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [data, setData] = useState<ListLedgerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const filters: LedgerFilters = useMemo(
    () => ({
      ...(statuses.length > 0 ? { statuses: statuses.map((s) => s.value) } : {}),
      ...(customer ? { customerId: customer.value } : {}),
    }),
    [statuses, customer],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await invoke('listLedger', { filters });
      if (result.ok) setData(result.data);
      else setError(result.error.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reach COMMITMENT OS.');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    void invoke('listCustomers').then((result) => {
      if (result.ok) setCustomers(result.data);
    });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sortedRows = useMemo(
    () => [...(data?.rows || [])].sort(compareByStatusThenDate),
    [data],
  );

  const customerOptions: Option<string>[] = (customers || []).map((c) => ({ label: c.name, value: c.id }));
  const filtered = statuses.length > 0 || customer !== null;

  if (!data && loading) return <Spinner label="Loading the Commitment Ledger" />;

  if (error && !data) {
    return (
      <SectionMessage appearance="error" title="The Commitment Ledger could not be loaded">
        <Text>{error}</Text>
        <Button onClick={() => void load()}>Try again</Button>
      </SectionMessage>
    );
  }

  const rows = sortedRows.map((r) => ({
    key: r.promiseId,
    cells: [
      { key: 'status', content: <StatusLozenge status={r.status} /> },
      {
        key: 'customer',
        content: (
          <Stack space="space.025">
            <Text>
              <Strong>{r.customerName}</Strong>
            </Text>
            <Text size="small" color="color.text.subtle">{`${formatUsdCompact(r.customerArrUsd)} ARR · ${r.ownerLabel}`}</Text>
          </Stack>
        ),
      },
      {
        key: 'promise',
        content: (
          <Stack space="space.025">
            <Text>{r.description}</Text>
            <Text size="small" color="color.text.subtle">{`Promised ${formatDate(r.promisedDate)}`}</Text>
          </Stack>
        ),
      },
      {
        key: 'epic',
        content: (
          <Stack space="space.025">
            {r.epicUrl ? <Link href={r.epicUrl}>{r.epicKey}</Link> : <Text>{r.epicKey}</Text>}
            {r.epicSummary && <Text size="small" color="color.text.subtle">{r.epicSummary}</Text>}
            <Text size="small" color="color.text.subtlest">
              {r.epicDueDate ? `Due ${formatDate(r.epicDueDate)}` : 'No due date'}
            </Text>
          </Stack>
        ),
      },
      { key: 'reason', content: <Text size="small">{r.statusReason}</Text> },
      {
        key: 'informed',
        content: r.customerInformedAt ? <Tag text="Customer informed" /> : <Text size="small" color="color.text.subtlest">Not yet</Text>,
      },
    ],
  }));

  return (
    <Stack space="space.300">
      <Inline space="space.200" shouldWrap>
        <SummaryCard label="Commitments" value={String(sortedRows.length)} />
        <SummaryCard label="At risk" value={String(data?.totals.AT_RISK ?? 0)} />
        <SummaryCard label="Broken" value={String(data?.totals.BROKEN ?? 0)} />
        <SummaryCard
          label="ARR exposure"
          value={formatUsdCompact(data?.arrExposureUsd ?? 0)}
          caption={ARR_CAPTION}
        />
      </Inline>

      <Inline space="space.200" alignBlock="end" shouldWrap>
        <Box xcss={xcss({ minWidth: '260px' })}>
          <Stack space="space.050">
            <Label labelFor="status-filter">Status</Label>
            <Select
              inputId="status-filter"
              isMulti
              options={STATUS_OPTIONS}
              value={statuses}
              placeholder="All statuses"
              onChange={(value: Option<PromiseStatus>[] | null) => setStatuses(value ? [...value] : [])}
            />
          </Stack>
        </Box>
        <Box xcss={xcss({ minWidth: '220px' })}>
          <Stack space="space.050">
            <Label labelFor="customer-filter">Customer</Label>
            <Select
              inputId="customer-filter"
              isClearable
              options={customerOptions}
              value={customer}
              placeholder="All customers"
              onChange={(value: Option<string> | null) => setCustomer(value)}
            />
          </Stack>
        </Box>
        {filtered && (
          <Button
            appearance="subtle"
            onClick={() => {
              setStatuses([]);
              setCustomer(null);
            }}
          >
            Clear filters
          </Button>
        )}
      </Inline>

      {error && (
        <SectionMessage appearance="warning" title="Showing the last loaded results">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {(data?.stalePages ?? []).length > 0 && (
        <SectionMessage appearance="warning" title="Account pages may contain outdated commitment information">
          <Stack space="space.100">
            {(data?.stalePages ?? []).map((p) => (
              <Stack key={p.pageUrl} space="space.0">
                <Link href={p.pageUrl} openNewTab>
                  {`${p.customerName}: ${p.pageTitle}`}
                </Link>
                <Text size="small" color="color.text.subtle">{p.reason}</Text>
              </Stack>
            ))}
          </Stack>
        </SectionMessage>
      )}

      <DynamicTable
        label="Customer commitments"
        isLoading={loading}
        head={{
          cells: [
            { key: 'status', content: 'Status' },
            { key: 'customer', content: 'Customer' },
            { key: 'promise', content: 'Commitment' },
            { key: 'epic', content: 'Epic' },
            { key: 'reason', content: 'Why' },
            { key: 'informed', content: 'Informed' },
          ],
        }}
        rows={rows}
        rowsPerPage={25}
        emptyView={
          <EmptyState
            header={filtered ? 'No commitments match these filters' : 'No commitments yet'}
            description={
              filtered
                ? 'Clear the filters to see every commitment.'
                : 'Open an epic and use Register commitment in the Customer Impact panel.'
            }
          />
        }
      />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <Ledger />
  </React.StrictMode>,
);
