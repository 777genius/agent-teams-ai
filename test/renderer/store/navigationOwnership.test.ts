import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installMockElectronAPI, type MockElectronAPI } from '../../mocks/electronAPI';

import { createTestStore, type TestStore } from './storeTestUtils';

import type { Project, RepositoryGroup } from '../../../src/renderer/types/data';

const projects = ['a', 'b'].map((name) => ({
  id: `project-${name}`,
  path: `/TEST/${name}`,
  name,
  sessions: [],
  totalSessions: 0,
  mostRecentSession: 0,
  createdAt: 0,
})) satisfies Project[];
const groups: RepositoryGroup[] = [
  {
    id: 'repo',
    identity: null,
    name: 'repo',
    totalSessions: 0,
    mostRecentSession: 0,
    worktrees: projects.map((project) => ({
      ...project,
      id: `worktree-${project.name}`,
      isMainWorktree: project.name === 'a',
      source: 'unknown',
    })),
  },
];
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const page = (id: string) => ({
  sessions: [{ id, createdAt: 1 }] as never[],
  nextCursor: null,
  hasMore: false,
  totalCount: 1,
});

describe('project navigation request ownership', () => {
  let api: MockElectronAPI;
  let store: TestStore;
  beforeEach(() => {
    api = installMockElectronAPI();
    store = createTestStore();
    store.setState({
      projects,
      repositoryGroups: [],
      selectedProjectId: 'project-a',
      activeProjectId: 'project-a',
      activeContextId: 'local',
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it.each(['clearActiveProject', 'clearSelection'] as const)(
    'does not restore a project after select-then-%s',
    async (clear) => {
      const catalog = deferred<RepositoryGroup[]>();
      api.getRepositoryGroups.mockReturnValue(catalog.promise);
      store.getState().setViewMode('grouped');
      store.getState().selectProject('project-b');
      store.getState()[clear]();
      catalog.resolve(groups);
      await store.getState().fetchRepositoryGroups();
      expect(store.getState().selectedProjectId).toBeNull();
      expect(store.getState().selectedWorktreeId).toBeNull();
    }
  );

  it('does not restore a project after a direct project reset', async () => {
    const catalog = deferred<RepositoryGroup[]>();
    api.getRepositoryGroups.mockReturnValue(catalog.promise);
    store.getState().setViewMode('grouped');
    store.getState().clearActiveProject();
    catalog.resolve(groups);
    await store.getState().fetchRepositoryGroups();
    expect(store.getState().selectedProjectId).toBeNull();
  });

  it('cancels a pending team target when an existing session tab is activated', async () => {
    store
      .getState()
      .openTab({ type: 'session', label: 'A', projectId: 'project-a', sessionId: 'session-a' });
    const sessionTabId = store.getState().activeTabId!;
    store.getState().openTeamTab('builders', '/TEST/missing');
    expect(store.getState().teamTabProjectNavigationIntent).not.toBeNull();
    store.getState().setActiveTab(sessionTabId);
    expect(store.getState().teamTabProjectNavigationIntent).toBeNull();
    store.setState({
      projects: [...projects, { ...projects[0], id: 'missing', path: '/TEST/missing' }],
    });
    store.getState().resolveTeamTabProjectNavigationIntent();
    expect(store.getState().selectedProjectId).toBe('project-a');
    expect(store.getState().selectedSessionId).toBe('session-a');
  });

  it.each(['success', 'failure'] as const)(
    'ignores a late restoration session %s after another project loads',
    async (outcome) => {
      const catalog = deferred<RepositoryGroup[]>();
      const restored = deferred<ReturnType<typeof page>>();
      const selected = deferred<ReturnType<typeof page>>();
      api.getRepositoryGroups.mockReturnValue(catalog.promise);
      api.getSessionsPaginated
        .mockReturnValueOnce(restored.promise)
        .mockReturnValueOnce(selected.promise);
      store.getState().setViewMode('grouped');
      catalog.resolve(groups);
      await store.getState().fetchRepositoryGroups();
      expect(api.getSessionsPaginated).toHaveBeenCalledTimes(1);
      store.getState().selectProject('project-b');
      selected.resolve(page('session-b'));
      await vi.waitFor(() => expect(store.getState().sessions[0]?.id).toBe('session-b'));
      if (outcome === 'success') restored.resolve(page('session-a'));
      else restored.reject(new Error('TEST stale request'));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(store.getState().selectedProjectId).toBe('project-b');
      expect(store.getState().sessions[0]?.id).toBe('session-b');
      expect(store.getState().sessionsError).toBeNull();
      expect(store.getState().sessionsLoading).toBe(false);
    }
  );

  it('finishes the project session read when activating a session in that same project', async () => {
    store
      .getState()
      .openTab({ type: 'session', label: 'A', projectId: 'project-a', sessionId: 'session-a' });
    const tabId = store.getState().activeTabId!;
    const pending = deferred<ReturnType<typeof page>>();
    api.getSessionsPaginated.mockReturnValueOnce(pending.promise);
    const read = store.getState().fetchSessionsInitial('project-a');
    store.getState().setActiveTab(tabId);
    pending.resolve(page('session-a'));
    await read;
    expect(store.getState().sessions[0]?.id).toBe('session-a');
    expect(store.getState().sessionsLoading).toBe(false);
  });

  it('does not restore a project after opening the dashboard during catalog loading', async () => {
    const catalog = deferred<RepositoryGroup[]>();
    api.getRepositoryGroups.mockReturnValue(catalog.promise);
    store.getState().setViewMode('grouped');
    store.getState().openDashboard();
    catalog.resolve(groups);
    await store.getState().fetchRepositoryGroups();
    expect(store.getState().selectedProjectId).toBeNull();
  });

  it('finishes the project session read when opening the dashboard', async () => {
    const pending = deferred<ReturnType<typeof page>>();
    api.getSessionsPaginated.mockReturnValueOnce(pending.promise);
    const read = store.getState().fetchSessionsInitial('project-a');
    store.getState().openDashboard();
    pending.resolve(page('session-a'));
    await read;
    expect(store.getState().sessions[0]?.id).toBe('session-a');
    expect(store.getState().sessionsLoading).toBe(false);
  });

  it('keeps the newest initial session read for the same project', async () => {
    const old = deferred<ReturnType<typeof page>>();
    api.getSessionsPaginated.mockReturnValueOnce(old.promise).mockResolvedValueOnce(page('new'));
    const first = store.getState().fetchSessionsInitial('project-a');
    await store.getState().fetchSessionsInitial('project-a');
    old.resolve(page('old'));
    await first;
    expect(store.getState().sessions[0]?.id).toBe('new');
  });

  it('ignores initial session results after changing workspace context', async () => {
    const old = deferred<ReturnType<typeof page>>();
    api.getSessionsPaginated.mockReturnValueOnce(old.promise);
    const first = store.getState().fetchSessionsInitial('project-a');
    store.setState({ activeContextId: 'other', sessions: page('current').sessions });
    old.resolve(page('old'));
    await first;
    expect(store.getState().sessions[0]?.id).toBe('current');
  });
});
