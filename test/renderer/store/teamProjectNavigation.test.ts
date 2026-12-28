import { beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';

import { createProjectSlice } from '../../../src/renderer/store/slices/projectSlice';
import { createRepositorySlice } from '../../../src/renderer/store/slices/repositorySlice';
import { createTeamTabNavigationActions } from '../../../src/renderer/store/team/teamTabNavigation';
import { resetContextScopedRequestEpochForTests } from '../../../src/renderer/store/utils/contextScopedRequestEpoch';

import type { AppState } from '../../../src/renderer/store/types';
import type { Project, RepositoryGroup } from '../../../src/renderer/types/data';

const apiMock = vi.hoisted(() => ({ getProjects: vi.fn(), getRepositoryGroups: vi.fn() }));
vi.mock('@renderer/api', () => ({ api: apiMock }));

const projects = ['a', 'b'].map((id) => ({
  id: `project-${id}`,
  path: `/TEST/${id}`,
  name: id,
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
    worktrees: ['a', 'b'].map((id) => ({
      id: `worktree-${id}`,
      path: `/TEST/${id}`,
      name: id,
      isMainWorktree: id === 'a',
      source: 'unknown',
      sessions: [],
      totalSessions: 0,
      createdAt: 0,
      mostRecentSession: 0,
    })),
  },
];

function fixture() {
  return create<AppState>()(
    (set, get, api) =>
      ({
        ...createProjectSlice(set, get, api),
        ...createRepositorySlice(set, get, api),
        ...createTeamTabNavigationActions(set, get),
        teamTabProjectNavigationIntent: null,
        activeContextId: 'local',
        activeProjectId: null,
        fetchSessionsInitial: vi.fn(async () => undefined),
      }) as unknown as AppState
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  resetContextScopedRequestEpochForTests();
});

describe('team project navigation ownership', () => {
  it.each(['flat', 'grouped'] as const)(
    'restores selection after an existing %s catalog read commits',
    async (mode) => {
      const store = fixture();
      const flat = deferred<Project[]>();
      const grouped = deferred<RepositoryGroup[]>();
      apiMock.getProjects.mockReturnValue(flat.promise);
      apiMock.getRepositoryGroups.mockReturnValue(grouped.promise);
      store.setState(
        mode === 'grouped'
          ? {
              projects,
              selectedProjectId: 'project-a',
              activeProjectId: 'project-a',
              viewMode: 'flat',
            }
          : {
              repositoryGroups: groups,
              selectedProjectId: 'worktree-a',
              selectedWorktreeId: 'worktree-a',
              selectedRepositoryId: 'repo',
            }
      );
      const read =
        mode === 'grouped'
          ? store.getState().fetchRepositoryGroups()
          : store.getState().fetchProjects();
      store.getState().setViewMode(mode);
      await Promise.resolve();
      expect(store.getState().selectedProjectId).toBeNull();
      flat.resolve(projects);
      grouped.resolve(groups);
      await read;
      await vi.waitFor(() =>
        expect(store.getState().selectedProjectId).toBe(
          mode === 'grouped' ? 'worktree-a' : 'project-a'
        )
      );
      expect(
        mode === 'grouped' ? apiMock.getRepositoryGroups : apiMock.getProjects
      ).toHaveBeenCalledTimes(1);
    }
  );

  it('keeps a resolved pending team target instead of restoring the previous project', async () => {
    const store = fixture();
    const read = deferred<RepositoryGroup[]>();
    apiMock.getRepositoryGroups.mockReturnValue(read.promise);
    store.setState({
      projects,
      selectedProjectId: 'project-a',
      activeProjectId: 'project-a',
      teamTabProjectNavigationIntent: { teamName: 'builders', projectPath: '/TEST/b' },
    });
    store.getState().setViewMode('grouped');
    read.resolve(groups);
    await vi.waitFor(() => expect(store.getState().selectedProjectId).toBe('project-b'));
    expect(store.getState().teamTabProjectNavigationIntent).toBeNull();
  });

  it('preserves an explicit project choice made while a mode switch is loading', async () => {
    const store = fixture();
    const read = deferred<RepositoryGroup[]>();
    apiMock.getRepositoryGroups.mockReturnValue(read.promise);
    store.setState({ projects, selectedProjectId: 'project-a', activeProjectId: 'project-a' });
    store.getState().setViewMode('grouped');
    store.getState().selectProject('project-b');
    read.resolve(groups);
    await store.getState().fetchRepositoryGroups();
    expect(store.getState().selectedProjectId).toBe('project-b');
  });

  it.each(['project', 'worktree', 'repository'] as const)(
    'invalidates an obsolete team target on explicit %s selection',
    (selection) => {
      const store = fixture();
      store.setState({
        projects,
        repositoryGroups: groups,
        teamTabProjectNavigationIntent: { teamName: 'builders', projectPath: '/TEST/missing' },
      });
      if (selection === 'project') store.getState().selectProject('project-b');
      else if (selection === 'worktree') store.getState().selectWorktree('worktree-b');
      else store.getState().selectRepository('repo');
      const selected = store.getState().selectedProjectId;
      expect(store.getState().teamTabProjectNavigationIntent).toBeNull();
      store.setState({
        projects: [...projects, { ...projects[0], id: 'missing', path: '/TEST/missing' }],
      });
      store.getState().resolveTeamTabProjectNavigationIntent();
      expect(store.getState().selectedProjectId).toBe(selected);
    }
  );

  it('does not restore a project after the active context changes', async () => {
    const store = fixture();
    const read = deferred<RepositoryGroup[]>();
    apiMock.getRepositoryGroups.mockReturnValue(read.promise);
    store.setState({ projects, repositoryGroups: groups, selectedProjectId: 'project-a' });
    store.getState().setViewMode('grouped');
    store.setState({ activeContextId: 'other' });
    read.resolve(groups);
    await store.getState().fetchRepositoryGroups();
    expect(store.getState().selectedProjectId).toBeNull();
  });
});
