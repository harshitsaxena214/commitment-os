import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  HelperMessage,
  Inline,
  Label,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
  xcss,
} from '@forge/react';
import {
  DEMO_STEPS,
  type DemoState,
  type DemoStep,
  type IntegrationSettings,
  type ProjectOption,
  type Settings,
} from '../shared/contracts';
import { invoke } from './api';
import { formatDate, formatUsdCompact, ARR_CAPTION, plural } from './format';

/**
 * COMMITMENT OS admin page: demo data, status thresholds and Teamwork Graph query keys.
 * No page Heading: Jira shows the module title at the top of admin pages.
 */

const sectionStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'radius.small',
  padding: 'space.200',
});

const STEP_LABEL: Record<DemoStep, string> = {
  project: 'Find or create the Roadmap (ROAD) project',
  epics: 'Create 6 epics with due dates',
  children: 'Create 29 child work items',
  progress: 'Move finished work to Done',
  customers: 'Add 5 customers',
  promises: 'Register 8 commitments (statuses from the engine)',
  confluence: 'Create account pages in Confluence',
};

type StepState = 'pending' | 'running' | 'done' | 'failed';

interface StepView {
  state: StepState;
  message?: string;
}

interface FieldEvent {
  target: { value: string };
}
const valueOf = (e: unknown): string => (e as FieldEvent)?.target?.value ?? '';

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

const StepRow = ({ step, view }: { step: DemoStep; view: StepView }) => (
  <Inline space="space.100" alignBlock="start">
    <Box xcss={xcss({ minWidth: '88px' })}>
      {view.state === 'done' && <Lozenge appearance="success">✓ Done</Lozenge>}
      {view.state === 'running' && <Spinner size="small" label={`Running: ${STEP_LABEL[step]}`} />}
      {view.state === 'failed' && <Lozenge appearance="removed">Failed</Lozenge>}
      {view.state === 'pending' && <Lozenge>Waiting</Lozenge>}
    </Box>
    <Stack space="space.0">
      <Text>{STEP_LABEL[step]}</Text>
      {view.message && <Text size="small" color="color.text.subtle">{view.message}</Text>}
    </Stack>
  </Inline>
);

const DemoSection = () => {
  const [state, setState] = useState<DemoState | null>(null);
  const [steps, setSteps] = useState<Record<DemoStep, StepView> | null>(null);
  const [running, setRunning] = useState(false);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<{ reason: string; projects: ProjectOption[] } | null>(null);
  const [picked, setPicked] = useState<{ label: string; value: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetNotes, setResetNotes] = useState<string[] | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveResult, setMoveResult] = useState<string | null>(null);
  const startedAt = useRef<number>(0);

  const loadState = useCallback(async () => {
    const result = await invoke('getDemoState');
    if (result.ok) setState(result.data);
    else setError(result.error.message);
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const runFrom = useCallback(async (from: number, projectKey?: string) => {
    setRunning(true);
    setError(null);
    const views = {} as Record<DemoStep, StepView>;
    DEMO_STEPS.forEach((s, i) => {
      views[s] = i < from ? { state: 'done' } : { state: 'pending' };
    });
    setSteps((prev) => (from > 0 && prev ? { ...prev } : { ...views }));
    for (let i = from; i < DEMO_STEPS.length; i += 1) {
      const step = DEMO_STEPS[i]!;
      setSteps((prev) => ({ ...(prev ?? views), [step]: { state: 'running' } }));
      try {
        const result = await invoke('runDemoStep', i === from && projectKey ? { step, projectKey } : { step });
        if (!result.ok) {
          setSteps((prev) => ({ ...(prev ?? views), [step]: { state: 'failed', message: result.error.message } }));
          setError(`${STEP_LABEL[step]} failed: ${result.error.message} Running Load demo data again resumes from here.`);
          break;
        }
        setState(result.data.state);
        if (result.data.needsProjectChoice) {
          setSteps((prev) => ({ ...(prev ?? views), [step]: { state: 'pending', message: result.data.needsProjectChoice!.reason } }));
          setChoice(result.data.needsProjectChoice);
          break;
        }
        setSteps((prev) => ({ ...(prev ?? views), [step]: { state: 'done', message: result.data.message } }));
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Could not reach COMMITMENT OS.';
        setSteps((prev) => ({ ...(prev ?? views), [step]: { state: 'failed', message } }));
        setError(message);
        break;
      }
    }
    setElapsedMs(Date.now() - startedAt.current);
    setRunning(false);
  }, []);

  const load = () => {
    startedAt.current = Date.now();
    setElapsedMs(null);
    setMoveResult(null);
    setResetNotes(null);
    setChoice(null);
    void runFrom(0);
  };

  const usePickedProject = () => {
    if (!picked) return;
    setChoice(null);
    void runFrom(0, picked.value);
  };

  const reset = async () => {
    setResetting(true);
    setError(null);
    try {
      const result = await invoke('resetDemoData');
      if (result.ok) {
        const r = result.data;
        setResetNotes([
          `Removed ${plural(r.customersDeleted, 'customer')}, ${plural(r.promisesDeleted, 'commitment')}, ${plural(r.eventsDeleted, 'history event')}, ${plural(r.issuesDeleted, 'Jira work item')} and ${plural(r.pagesDeleted, 'Confluence page')}${r.projectDeleted ? ', and moved the demo project to the Jira trash' : ''}.`,
          ...r.notes,
        ]);
        setSteps(null);
        setElapsedMs(null);
        setMoveResult(null);
      } else {
        setError(result.error.message);
      }
    } finally {
      setResetting(false);
      setConfirmReset(false);
      void loadState();
    }
  };

  const applyMove = async () => {
    setMoving(true);
    setError(null);
    try {
      const result = await invoke('applyDemoMove');
      if (result.ok) {
        const m = result.data;
        setMoveResult(
          `${m.epicKey} now due ${formatDate(m.newDueDate)}${m.oldDueDate ? ` (was ${formatDate(m.oldDueDate)})` : ''}. ${plural(m.affectedCount, 'customer')} affected, ARR exposure ${formatUsdCompact(m.arrExposureUsd)} (${ARR_CAPTION}).`,
        );
        void loadState();
      } else {
        setError(result.error.message);
      }
    } finally {
      setMoving(false);
    }
  };

  if (!state) {
    return error ? (
      <SectionMessage appearance="error" title="Demo data">
        <Text>{error}</Text>
      </SectionMessage>
    ) : (
      <Spinner label="Loading demo data state" />
    );
  }

  const loaded = state.completedSteps.includes('promises');
  const viewFor = (s: DemoStep): StepView =>
    steps?.[s] ?? (state.completedSteps.includes(s) ? { state: 'done' } : { state: 'pending' });
  const e1 = state.epicKeys.E1;

  return (
    <Stack space="space.200">
      <Heading as="h2" size="small">
        Demo data
      </Heading>
      <Text color="color.text.subtle">
        Seeds a Jira project, six epics, five customers and eight commitments. Every date is relative to the day you
        load it, and loading again only fills in what is missing.
      </Text>
      {state.anchorDate && (
        <Text size="small" color="color.text.subtlest">
          {`Loaded relative to ${formatDate(state.anchorDate)}${state.project ? ` in project ${state.project.key}` : ''}.`}
        </Text>
      )}

      <Box xcss={sectionStyle}>
        <Stack space="space.150">
          {DEMO_STEPS.map((s) => (
            <StepRow key={s} step={s} view={viewFor(s)} />
          ))}
          {elapsedMs !== null && <Text size="small" color="color.text.subtle">{`Total time: ${seconds(elapsedMs)}`}</Text>}
        </Stack>
      </Box>

      {choice && (
        <SectionMessage appearance="warning" title="Choose a project for the demo data">
          <Stack space="space.100">
            <Text>{choice.reason}</Text>
            <Box xcss={xcss({ minWidth: '280px' })}>
              <Stack space="space.050">
                <Label labelFor="demo-project">Project</Label>
                <Select
                  inputId="demo-project"
                  options={choice.projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }))}
                  value={picked}
                  onChange={(v: { label: string; value: string } | null) => setPicked(v)}
                />
              </Stack>
            </Box>
            <Inline space="space.100">
              <Button appearance="primary" isDisabled={!picked || running} onClick={usePickedProject}>
                Use this project
              </Button>
            </Inline>
          </Stack>
        </SectionMessage>
      )}

      {state.notes.map((n) => (
        <SectionMessage key={n} appearance="information">
          <Text>{n}</Text>
        </SectionMessage>
      ))}
      {error && (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      )}
      {resetNotes && (
        <SectionMessage appearance="success" title="Demo data removed">
          {resetNotes.map((n) => (
            <Text key={n}>{n}</Text>
          ))}
        </SectionMessage>
      )}

      <Inline space="space.100" shouldWrap>
        <Button appearance="primary" isDisabled={running || resetting} onClick={load}>
          {running ? 'Loading…' : 'Load demo data'}
        </Button>
        <Button isDisabled={running || resetting} onClick={() => setConfirmReset(true)}>
          Reset demo data
        </Button>
      </Inline>

      {loaded && e1 && (
        <Box xcss={sectionStyle}>
          <Stack space="space.100">
            <Heading as="h3" size="xsmall">
              Demo move
            </Heading>
            <Text>
              {state.demoMoveApplied
                ? `${e1} has been moved. Open it to see the affected commitments.`
                : `Moves ${e1} (SSO for enterprise accounts) from T+21 to T+35, a 14-day slip that breaks three SSO commitments. You can also change its due date in Jira yourself.`}
            </Text>
            {moveResult && <Text color="color.text.subtle">{moveResult}</Text>}
            <Inline>
              <Button isDisabled={moving || running || state.demoMoveApplied} onClick={() => void applyMove()}>
                {moving ? 'Moving…' : `Move ${e1} by 14 days`}
              </Button>
            </Inline>
          </Stack>
        </Box>
      )}

      <ModalTransition>
        {confirmReset && (
          <Modal onClose={() => setConfirmReset(false)}>
            <ModalHeader>
              <ModalTitle>Reset demo data?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text>
                  This removes every customer, commitment and history event in COMMITMENT OS, plus the Jira work items
                  and Confluence pages the loader created. If the loader created the demo project, the whole project
                  goes to the Jira trash, including anything you added to it.
                </Text>
                <Text>Commitments you registered yourself are removed too.</Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirmReset(false)}>
                Cancel
              </Button>
              <Button appearance="danger" isDisabled={resetting} onClick={() => void reset()}>
                {resetting ? 'Removing…' : 'Reset demo data'}
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};

const SettingsSection = () => {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Record<keyof Settings, string>>({ riskBufferDays: '', openChildRatio: '', lookaheadDays: '' });
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState<'save' | 'recalc' | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const apply = (s: Settings) => {
    setSettings(s);
    setDraft({
      riskBufferDays: String(s.riskBufferDays),
      openChildRatio: String(s.openChildRatio),
      lookaheadDays: String(s.lookaheadDays),
    });
    setFormKey((k) => k + 1);
  };

  useEffect(() => {
    void invoke('getSettings').then((r) => {
      if (r.ok) apply(r.data);
      else setMessage({ ok: false, text: r.error.message });
    });
  }, []);

  const save = async () => {
    setBusy('save');
    setMessage(null);
    try {
      const result = await invoke('saveSettings', {
        riskBufferDays: Number(draft.riskBufferDays),
        openChildRatio: Number(draft.openChildRatio),
        lookaheadDays: Number(draft.lookaheadDays),
      });
      if (result.ok) {
        apply(result.data);
        setMessage({ ok: true, text: 'Settings saved. Use Recalculate all to apply them to existing commitments now.' });
      } else {
        setMessage({ ok: false, text: result.error.message });
      }
    } finally {
      setBusy(null);
    }
  };

  const recalc = async () => {
    setBusy('recalc');
    setMessage(null);
    try {
      const result = await invoke('recalculateAll');
      if (result.ok) {
        const r = result.data;
        setMessage({
          ok: r.failedEpics.length === 0,
          text: `Re-evaluated ${plural(r.promises, 'commitment')} on ${plural(r.epics, 'epic')}: ${plural(r.statusChanges, 'status change')}.${r.failedEpics.length ? ` Could not read ${r.failedEpics.join(', ')}.` : ''}`,
        });
      } else {
        setMessage({ ok: false, text: result.error.message });
      }
    } finally {
      setBusy(null);
    }
  };

  if (!settings) return message ? <Text>{message.text}</Text> : <Spinner label="Loading settings" />;

  const field = (key: keyof Settings, label: string, help: string) => (
    <Box xcss={xcss({ minWidth: '200px' })}>
      <Stack space="space.050">
        <Label labelFor={`setting-${key}`}>{label}</Label>
        <Textfield
          key={`${key}-${formKey}`}
          id={`setting-${key}`}
          type="number"
          defaultValue={draft[key]}
          onChange={(e: unknown) => {
            const v = valueOf(e);
            setDraft((d) => ({ ...d, [key]: v }));
          }}
        />
        <HelperMessage>{help}</HelperMessage>
      </Stack>
    </Box>
  );

  return (
    <Stack space="space.200">
      <Heading as="h2" size="small">
        Status thresholds
      </Heading>
      <Inline space="space.200" shouldWrap alignBlock="start">
        {field('riskBufferDays', 'Risk buffer (days)', 'At risk when the epic is due this close to the promised date.')}
        {field('openChildRatio', 'Open work ratio (0 to 1)', 'At risk when more than this share of child work is open…')}
        {field('lookaheadDays', 'Lookahead (days)', '…and the promised date is this close.')}
      </Inline>
      {message && (
        <SectionMessage appearance={message.ok ? 'success' : 'error'}>
          <Text>{message.text}</Text>
        </SectionMessage>
      )}
      <Inline space="space.100">
        <Button appearance="primary" isDisabled={busy !== null} onClick={() => void save()}>
          {busy === 'save' ? 'Saving…' : 'Save settings'}
        </Button>
        <Button isDisabled={busy !== null} onClick={() => void recalc()}>
          {busy === 'recalc' ? 'Recalculating…' : 'Recalculate all'}
        </Button>
      </Inline>
    </Stack>
  );
};

const IntegrationSection = () => {
  const [keys, setKeys] = useState<IntegrationSettings | null>(null);
  const [draft, setDraft] = useState<IntegrationSettings>({ twgLinkedPagesQueryKey: null, twgOwningTeamQueryKey: null });
  const [formKey, setFormKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void invoke('getIntegrationSettings').then((r) => {
      if (r.ok) {
        setKeys(r.data);
        setDraft(r.data);
        setFormKey((k) => k + 1);
      } else {
        setMessage({ ok: false, text: r.error.message });
      }
    });
  }, []);

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const result = await invoke('saveIntegrationSettings', draft);
      if (result.ok) {
        setKeys(result.data);
        setMessage({ ok: true, text: 'Saved. Open an epic to see "Context: Teamwork Graph" in the Customer Impact panel.' });
      } else {
        setMessage({ ok: false, text: result.error.message });
      }
    } finally {
      setSaving(false);
    }
  };

  if (!keys) return message ? <Text>{message.text}</Text> : <Spinner label="Loading Teamwork Graph settings" />;

  const field = (key: keyof IntegrationSettings, label: string, help: string) => (
    <Box xcss={xcss({ minWidth: '320px' })}>
      <Stack space="space.050">
        <Label labelFor={`twg-${key}`}>{label}</Label>
        <Textfield
          key={`${key}-${formKey}`}
          id={`twg-${key}`}
          defaultValue={draft[key] ?? ''}
          placeholder="queryKey from the Query Builder"
          onChange={(e: unknown) => {
            const v = valueOf(e).trim();
            setDraft((d) => ({ ...d, [key]: v || null }));
          }}
        />
        <HelperMessage>{help}</HelperMessage>
      </Stack>
    </Box>
  );

  return (
    <Stack space="space.200">
      <Heading as="h2" size="small">
        Teamwork Graph
      </Heading>
      <Text color="color.text.subtle">
        Optional. With these persisted query keys the Customer Impact panel reads the owning team and linked Confluence
        pages from Teamwork Graph. Leave them empty to use Jira REST (epic assignee, account pages and remote links).
      </Text>
      <Inline space="space.200" shouldWrap alignBlock="start">
        {field('twgLinkedPagesQueryKey', 'Linked pages query key', 'Confluence pages that link the epic.')}
        {field('twgOwningTeamQueryKey', 'Owning team query key', "Teams of the epic's assignee.")}
      </Inline>
      {message && (
        <SectionMessage appearance={message.ok ? 'success' : 'error'}>
          <Text>{message.text}</Text>
        </SectionMessage>
      )}
      <Inline>
        <Button appearance="primary" isDisabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save query keys'}
        </Button>
      </Inline>
    </Stack>
  );
};

const Admin = () => (
  <Stack space="space.400">
    <DemoSection />
    <SettingsSection />
    <IntegrationSection />
  </Stack>
);

ForgeReconciler.render(
  <React.StrictMode>
    <Admin />
  </React.StrictMode>,
);
