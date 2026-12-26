import { createContext, runInContext } from 'node:vm';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';

import { selectRegisteredFixtureProject } from '../../../scripts/e2e/pr-monitor/packaged-launch';
import { createProjectSlice } from '../../../src/renderer/store/slices/projectSlice';
import { createRepositorySlice } from '../../../src/renderer/store/slices/repositorySlice';
import { createTeamTabNavigationActions } from '../../../src/renderer/store/team/teamTabNavigation';
import { resetContextScopedRequestEpochForTests } from '../../../src/renderer/store/utils/contextScopedRequestEpoch';
import { resolveProjectIdByPath } from '../../../src/renderer/utils/projectLookup';

import type { AppState } from '../../../src/renderer/store/types';
import type { RepositoryGroup } from '../../../src/renderer/types/data';

const apiMock = vi.hoisted(() => ({ getRepositoryGroups: vi.fn() }));
vi.mock('@renderer/api', () => ({ api: apiMock }));

const project = '/TEST/pr-monitor-project';
const projectId = 'TEST-registered-worktree';
const groups: RepositoryGroup[] = [
  {
    id: 'TEST-repository',
    identity: null,
    name: 'TEST repository',
    totalSessions: 0,
    mostRecentSession: 0,
    worktrees: [
      {
        id: projectId,
        path: project,
        name: 'TEST project',
        isMainWorktree: true,
        source: 'unknown',
        sessions: [],
        totalSessions: 0,
        createdAt: 0,
        mostRecentSession: 0,
      },
    ],
  },
];

function renderer() {
  const store = create<AppState>()(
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
  const context = createContext({ window: { __agentTeamsDevStore: store } });
  const evaluate = async (expression: string): Promise<unknown> =>
    await (runInContext(expression, context) as unknown);
  const client = {
    evaluate,
    waitFor: vi.fn(async (expression: string) => {
      await vi.waitUntil(() => evaluate(expression), { interval: 1, timeout: 100 });
    }),
  };
  return { store, client };
}

describe('native and packaged project entry', () => {
  beforeEach(() => {
    resetContextScopedRequestEpochForTests();
    apiMock.getRepositoryGroups.mockReset();
  });

  it('loads the production renderer registry on initial entry and in a fresh renderer', async () => {
    apiMock.getRepositoryGroups.mockResolvedValue(groups);
    for (let launch = 0; launch < 2; launch++) {
      const { store, client } = renderer();
      expect(
        resolveProjectIdByPath(
          project,
          store.getState().projects,
          store.getState().repositoryGroups
        )
      ).toBeNull();

      expect(await selectRegisteredFixtureProject(client, project)).toBe(projectId);

      const state = store.getState();
      expect(resolveProjectIdByPath(project, state.projects, state.repositoryGroups)).toBe(
        projectId
      );
      expect(state.selectedProjectId).toBe(projectId);
      expect(state.fetchSessionsInitial).toHaveBeenCalledWith(projectId);
    }
    expect(apiMock.getRepositoryGroups).toHaveBeenCalledTimes(2);
  });

  it('waits for an existing production load before selecting the registered worktree', async () => {
    let release!: (value: RepositoryGroup[]) => void;
    apiMock.getRepositoryGroups.mockReturnValue(
      new Promise<RepositoryGroup[]>((resolve) => {
        release = resolve;
      })
    );
    const { store, client } = renderer();
    const existingLoad = store.getState().fetchRepositoryGroups();
    const selection = selectRegisteredFixtureProject(client, project);

    // The selection now joins the production request before checking the registry.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(client.waitFor).not.toHaveBeenCalled();
    expect(store.getState().repositoryGroupsLoading).toBe(true);
    expect(store.getState().selectedProjectId).toBeNull();
    expect(apiMock.getRepositoryGroups).toHaveBeenCalledTimes(1);

    release(groups);
    await existingLoad;
    expect(await selection).toBe(projectId);
    expect(store.getState().repositoryGroupsLoading).toBe(false);
    expect(store.getState().selectedProjectId).toBe(projectId);
  });

  it('preserves a failed production registration instead of selecting a synthetic project', async () => {
    apiMock.getRepositoryGroups.mockRejectedValue(new Error('TEST project registry unavailable'));
    const { store, client } = renderer();

    await expect(selectRegisteredFixtureProject(client, project)).rejects.toThrow(
      'TEST project registry unavailable'
    );
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      [
        '[Store:repository]',
        expect.stringMatching(
          /^fetchRepositoryGroups failed ms=\d+: TEST project registry unavailable$/
        ),
      ],
    ]);
    vi.mocked(console.warn).mockClear();
    expect(store.getState().selectedProjectId).toBeNull();
    expect(store.getState().fetchSessionsInitial).not.toHaveBeenCalled();
  });

  it('requires the exact registered worktree path before selecting a project', async () => {
    apiMock.getRepositoryGroups.mockResolvedValue(groups);
    const { store, client } = renderer();

    await expect(selectRegisteredFixtureProject(client, `${project}-other`)).rejects.toThrow();
    expect(store.getState().selectedProjectId).toBeNull();
    expect(store.getState().fetchSessionsInitial).not.toHaveBeenCalled();
  });
});
