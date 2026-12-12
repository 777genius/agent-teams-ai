import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';

import {
  __resetTeamSliceModuleStateForTests,
  createTeamSlice,
} from '../../../src/renderer/store/slices/teamSlice';

import type { AppState } from '../../../src/renderer/store/types';
import type { TeamAggregateRead, TeamSummary } from '../../../src/shared/types';

const apiMock = vi.hoisted(() => ({
  teams: {
    list: vi.fn(),
    getMemberSpawnStatuses: vi.fn(),
  },
}));
vi.mock('@renderer/api', () => ({
  api: apiMock,
  isElectronMode: () => true,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const team = (teamName: string): TeamSummary => ({
  teamName,
  displayName: teamName,
  description: '',
  memberCount: 0,
  taskCount: 0,
  lastActivity: null,
});

function createSliceStore() {
  return create<AppState>()(
    (set, get, store) =>
      ({
        ...createTeamSlice(set as never, get as never, store as never),
        activeContextId: 'local',
        appConfig: null,
        paneLayout: { focusedPaneId: 'pane', panes: [] },
        getAllPaneTabs: vi.fn(() => []),
      }) as unknown as AppState
  );
}

describe('coalesced Team store reads', () => {
  beforeEach(() => {
    __resetTeamSliceModuleStateForTests();
    apiMock.teams.list.mockReset();
    apiMock.teams.getMemberSpawnStatuses.mockReset();
  });
  afterEach(() => {
    __resetTeamSliceModuleStateForTests();
  });

  it('runs one live Team list and one fresh successor for concurrent refreshes', async () => {
    const store = createSliceStore();
    store.setState({ teams: [team('TEST-old')] });
    const first = deferred<TeamSummary[]>(),
      second = deferred<TeamSummary[]>();
    apiMock.teams.list.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const calls = [
      store.getState().fetchTeams(),
      store.getState().fetchTeams(),
      store.getState().fetchTeams(),
    ];
    expect(apiMock.teams.list).toHaveBeenCalledTimes(1);
    first.resolve([team('TEST-before')]);
    await vi.waitFor(() => expect(apiMock.teams.list).toHaveBeenCalledTimes(2));
    // Waiting callers observe the read started after their call, not the predecessor.
    let settled = false;
    void Promise.all(calls.slice(1)).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    second.resolve([team('TEST-after')]);
    await Promise.all(calls);
    expect(apiMock.teams.list).toHaveBeenCalledTimes(2);
    expect(store.getState().teams.map((row) => row.teamName)).toEqual(['TEST-after']);
  });

  it.each(['rows', 'empty', 'failure'] as const)(
    'fences an ordinary stale %s result until the latest bounded successor publishes',
    async (outcome) => {
      const store = createSliceStore();
      const result = (name: string): TeamAggregateRead<TeamSummary> => ({
        items: [team(name)],
        unavailable: [{ kind: 'owner', ownerResourceRef: name, code: 'busy', outcome: 'rejected' }],
      });
      const visible = result('TEST-visible'),
        fresh = result('TEST-fresh');
      store.setState({
        teams: visible.items,
        teamsUnavailable: visible.unavailable,
        teamsError: 'TEST-visible-error',
      });
      const first = deferred<TeamAggregateRead<TeamSummary>>();
      const second = deferred<TeamAggregateRead<TeamSummary>>();
      const third = deferred<TeamAggregateRead<TeamSummary>>();
      apiMock.teams.list
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
        .mockReturnValueOnce(third.promise);
      const updates: unknown[] = [];
      const unsubscribe = store.subscribe((s) => updates.push([s.teams, s.teamsUnavailable]));
      const calls = [store.getState().fetchTeams(), store.getState().fetchTeams()];
      try {
        expect(apiMock.teams.list).toHaveBeenCalledTimes(1);
        if (outcome === 'failure') first.reject(new Error('TEST-obsolete'));
        else
          first.resolve({
            ...result('TEST-obsolete'),
            items: outcome === 'empty' ? [] : [team('TEST-obsolete')],
          });
        await vi.waitFor(() => expect(apiMock.teams.list).toHaveBeenCalledTimes(2));
        if (outcome === 'failure') {
          expect(vi.mocked(console.error).mock.calls.flat().map(String).join(' ')).toContain(
            'TEST-obsolete'
          );
          vi.mocked(console.error).mockClear();
        }
        expect(store.getState().teams).toBe(visible.items);
        expect(store.getState().teamsUnavailable).toBe(visible.unavailable);
        expect(store.getState().teamsError).toBe('TEST-visible-error');
        calls.push(store.getState().fetchTeams(), store.getState().fetchTeams());
        expect(apiMock.teams.list).toHaveBeenCalledTimes(2);
        second.resolve(result('TEST-intermediate'));
        await vi.waitFor(() => expect(apiMock.teams.list).toHaveBeenCalledTimes(3));
        expect(updates).toEqual([]);
        third.resolve(fresh);
        await Promise.all(calls);
        expect(apiMock.teams.list).toHaveBeenCalledTimes(3);
        expect(updates).toEqual([[fresh.items, fresh.unavailable]]);
        expect(store.getState().teamsError).toBeNull();
      } finally {
        unsubscribe();
        first.resolve(visible);
        second.resolve(visible);
        third.resolve(visible);
        await Promise.allSettled(calls);
        if (outcome === 'failure') vi.mocked(console.error).mockClear();
      }
    }
  );

  it('does not let a failed Team list settle or block later refreshes', async () => {
    const store = createSliceStore();
    store.setState({ teams: [team('TEST-old')] });
    const failed = deferred<TeamSummary[]>();
    apiMock.teams.list
      .mockReturnValueOnce(failed.promise)
      .mockResolvedValueOnce([team('TEST-joined')])
      .mockResolvedValueOnce([team('TEST-later')]);
    const original = store.getState().fetchTeams();
    const joined = store.getState().fetchTeams();
    failed.reject(new Error('TEST Host busy'));
    await Promise.all([original, joined]);
    expect(store.getState().teams.map((row) => row.teamName)).toEqual(['TEST-joined']);
    // The original failure is reported once by the IPC adapter.
    expect(vi.mocked(console.error).mock.calls.flat().map(String).join(' ')).toContain(
      'TEST Host busy'
    );
    vi.mocked(console.error).mockClear();
    await store.getState().fetchTeams();
    expect(apiMock.teams.list).toHaveBeenCalledTimes(3);
    expect(store.getState().teams.map((row) => row.teamName)).toEqual(['TEST-later']);
  });

  it('keeps a read witness on its own Team list', async () => {
    const store = createSliceStore();
    store.setState({ teams: [team('TEST-old')] });
    const live = deferred<TeamSummary[]>();
    apiMock.teams.list
      .mockReturnValueOnce(live.promise)
      .mockResolvedValueOnce([team('TEST-witnessed')]);
    const running = store.getState().fetchTeams();
    const witness = vi.fn();
    await store.getState().fetchTeams({ onCurrentRead: witness });
    expect(witness).toHaveBeenCalledWith([expect.objectContaining({ teamName: 'TEST-witnessed' })]);
    live.resolve([team('TEST-stale')]);
    await running;
  });

  it('runs one live member status read and one fresh successor per Team', async () => {
    const store = createSliceStore();
    const first = deferred<unknown>();
    apiMock.teams.getMemberSpawnStatuses
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue({ runId: null, statuses: {} });
    const calls = [
      store.getState().fetchMemberSpawnStatuses('TEST-team'),
      store.getState().fetchMemberSpawnStatuses('TEST-team'),
      store.getState().fetchMemberSpawnStatuses('TEST-team'),
    ];
    const other = store.getState().fetchMemberSpawnStatuses('TEST-other');
    expect(apiMock.teams.getMemberSpawnStatuses).toHaveBeenCalledTimes(2);
    first.reject(new Error('TEST Host busy'));
    await Promise.all([...calls, other]);
    expect(
      apiMock.teams.getMemberSpawnStatuses.mock.calls.filter(([name]) => name === 'TEST-team')
    ).toHaveLength(2);
  });
});
