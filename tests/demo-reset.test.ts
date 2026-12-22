import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => new Map<string, string>());

vi.mock('../src/db/demoRecords', () => ({
  readDemoRecords: async () => new Map(store),
  writeDemoRecord: async (key: string, value: string) => void store.set(key, value),
  deleteDemoRecord: async (key: string) => void store.delete(key),
  deleteAllDemoRecords: async () => store.clear(),
  deleteCommentThrottleRows: async () => 0,
  splitRecord: (value?: string) => (value ? value.split('|') : []),
}));
vi.mock('../src/db/customers', () => ({ deleteAllCustomers: async () => 5 }));
vi.mock('../src/db/promises', () => ({ deleteAllPromises: async () => 8 }));
vi.mock('../src/db/events', () => ({ deleteAllEvents: async () => 17 }));
vi.mock('../src/jira/admin', async (original) => ({
  ...(await original<typeof import('../src/jira/admin')>()),
  getProject: vi.fn(),
  createSoftwareProject: vi.fn(),
  deleteProject: vi.fn(),
  deleteIssue: vi.fn(),
  listSoftwareProjects: vi.fn(async () => []),
}));

import * as jira from '../src/jira/admin';
import { DEMO_PROJECT_DESCRIPTION } from '../src/demo/plan';
import { resetDemoData, runDemoStep } from '../src/services/demo';

const project = (key: string, id: string, description: string): jira.ProjectDetails => ({
  key,
  id,
  name: 'Roadmap',
  description,
  issueTypes: [
    { id: '1', name: 'Epic', hierarchyLevel: 1, subtask: false },
    { id: '2', name: 'Story', hierarchyLevel: 0, subtask: false },
  ],
});

function loaded(origin: 'created' | 'existing') {
  store.set('demo:project', `ROAD|10201|${origin}`);
  store.set('demo:epic:E1', 'ROAD-1|1');
  store.set('demo:child:E1:0', 'ROAD-2|2');
}

beforeEach(() => {
  store.clear();
  vi.resetAllMocks();
});

describe('reset', () => {
  it('trashes a project the loader created', async () => {
    loaded('created');
    const r = await resetDemoData();
    expect(jira.deleteProject).toHaveBeenCalledWith('ROAD');
    expect(jira.deleteIssue).not.toHaveBeenCalled();
    expect(r).toMatchObject({ projectDeleted: true, issuesDeleted: 2, notes: [] });
    expect(store.size).toBe(0);
  });

  it('trashes a project left by an earlier install of the app', async () => {
    loaded('existing');
    vi.mocked(jira.getProject).mockResolvedValue(project('ROAD', '10201', DEMO_PROJECT_DESCRIPTION));
    expect(await resetDemoData()).toMatchObject({ projectDeleted: true, issuesDeleted: 2 });
  });

  it.each([
    ['has its own description', project('ROAD', '10201', 'Our real roadmap')],
    ['is a different project now', project('ROAD', '99999', DEMO_PROJECT_DESCRIPTION)],
    ['is gone', null],
  ])('never trashes a project that %s', async (_, current) => {
    loaded('existing');
    vi.mocked(jira.getProject).mockResolvedValue(current);
    vi.mocked(jira.deleteIssue).mockResolvedValue(true);
    expect(await resetDemoData()).toMatchObject({ projectDeleted: false, issuesDeleted: 2, notes: [] });
    expect(jira.deleteProject).not.toHaveBeenCalled();
  });

  it('says once, in plain words, when Jira refuses to delete the work items', async () => {
    loaded('existing');
    vi.mocked(jira.getProject).mockResolvedValue(project('ROAD', '10201', ''));
    vi.mocked(jira.deleteIssue).mockRejectedValue(new jira.JiraRequestError('Deleting ROAD-2 failed (HTTP 403)', 403));
    const r = await resetDemoData();
    expect(r.issuesDeleted).toBe(0);
    expect(r.notes).toEqual([
      '2 demo work items are still in ROAD; delete them there. First error: Deleting ROAD-2 failed (HTTP 403)',
    ]);
  });
});

describe('loading again after a reset', () => {
  it('takes the next key while the trashed project still holds ROAD', async () => {
    vi.mocked(jira.getProject).mockImplementation(async (key) =>
      key === 'ROAD2' ? project('ROAD2', '10202', DEMO_PROJECT_DESCRIPTION) : null,
    );
    vi.mocked(jira.createSoftwareProject).mockImplementation(async (key) => {
      if (key === 'ROAD') throw new jira.JiraRequestError('key in use', 400);
    });
    const r = await runDemoStep('project', { accountId: 'a1' });
    expect(r.needsProjectChoice).toBeUndefined();
    expect(jira.createSoftwareProject).toHaveBeenLastCalledWith('ROAD2', 'Roadmap 2', 'a1');
    expect(store.get('demo:project')).toBe('ROAD2|10202|created');
  });

  it('does not keep trying when the user may not create projects', async () => {
    vi.mocked(jira.getProject).mockResolvedValue(null);
    vi.mocked(jira.createSoftwareProject).mockRejectedValue(new jira.JiraRequestError('forbidden', 403));
    vi.mocked(jira.listSoftwareProjects).mockResolvedValue([]);
    const r = await runDemoStep('project', { accountId: 'a1' });
    expect(jira.createSoftwareProject).toHaveBeenCalledTimes(1);
    expect(r.needsProjectChoice?.reason).toContain('forbidden');
  });
});
