import { afterEach, expect, it, vi } from 'vitest';

import { resetContextScopedRequestEpochForTests } from '../../../src/renderer/store/utils/contextScopedRequestEpoch';
import { createTestStore } from './storeTestUtils';

const apiMock = vi.hoisted(() => ({
  context: { switch: vi.fn(async () => undefined) },
  getProjects: vi.fn(), getRepositoryGroups: vi.fn(async () => []), getSessionsByIds: vi.fn(async () => []),
  config: { get: vi.fn(), pinSession: vi.fn(), unpinSession: vi.fn() },
  notifications: { get: vi.fn(async () => ({ notifications: [], unreadCount: 0 })) },
  teams: { list: vi.fn(async () => []), getAllTasks: vi.fn(async () => []) },
}));
const storage = vi.hoisted(() => ({ saveSnapshot: vi.fn(), loadSnapshot: vi.fn() }));
vi.mock('@renderer/api', () => ({ api: apiMock }));
vi.mock('@renderer/services/contextStorage', () => ({ contextStorage: storage }));
vi.mock('@renderer/services/draftStorage', () => ({ draftStorage: { cleanupExpired: vi.fn() } }));

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function snapshot(projectId: string, pins: string[]) {
  const project = { id: projectId, name: projectId, path: `/test/${projectId}`, sessions: [], createdAt: '', updatedAt: '' };
  return { projects: [project], selectedProjectId: projectId, repositoryGroups: [], selectedRepositoryId: null,
    selectedWorktreeId: null, viewMode: 'flat', sessions: [{ id: 'existing' }], selectedSessionId: null,
    sessionsCursor: null, sessionsHasMore: false, sessionsTotalCount: 1, pinnedSessionIds: pins,
    notifications: [], unreadCount: 0, openTabs: [], activeTabId: null, selectedTabIds: [], activeProjectId: projectId,
    paneLayout: { panes: [{ id: 'pane-default', tabs: [], activeTabId: null, selectedTabIds: [], widthFraction: 1 }], focusedPaneId: 'pane-default' },
    sidebarCollapsed: false, _metadata: { contextId: 'test', capturedAt: Date.now(), version: 1 } };
}

afterEach(() => { resetContextScopedRequestEpochForTests(); vi.clearAllMocks(); });

it.each(['before return', 'after return'] as const)(
  'reconciles rejected optimistic pins in their original context (%s)', async (when) => {
    const rejected = deferred();
    const remote = snapshot('ssh-project', ['remote-pin']);
    const local = snapshot('local-project', ['existing']);
    const snapshots = new Map<string, unknown>([['ssh-dev', remote]]);
    storage.saveSnapshot.mockImplementation(async (id: string, value: unknown) => { snapshots.set(id, value); });
    storage.loadSnapshot.mockImplementation(async (id: string) => snapshots.get(id));
    apiMock.getProjects.mockResolvedValue([...local.projects, ...remote.projects]);
    apiMock.config.pinSession.mockReturnValueOnce(rejected.promise);
    apiMock.config.get.mockResolvedValue({ sessions: { pinnedSessions: { 'local-project': [{ sessionId: 'existing' }] } } });
    const store = createTestStore();
    store.setState({ projects: local.projects as never, selectedProjectId: 'local-project', activeProjectId: 'local-project',
      pinnedSessionIds: ['existing'], sessions: [{ id: 'existing' }] as never[] });
    const mutation = store.getState().togglePinSession('new-pin');
    await store.getState().switchContext('ssh-dev');
    expect(store.getState().pinnedSessionIds).toEqual(['remote-pin']);
    if (when === 'before return') { rejected.reject(new Error('pin failed')); await mutation; }
    expect(store.getState().pinnedSessionIds).toEqual(['remote-pin']);
    await store.getState().switchContext('local');
    if (when === 'after return') { rejected.reject(new Error('pin failed')); await mutation; }
    await vi.waitFor(() => expect(store.getState().pinnedSessionIds).toEqual(['existing']));
    expect(apiMock.config.get).toHaveBeenCalled();
  }
);


it('waits for all bulk writes before reconciling a partially successful pin operation', async () => {
  const failed = deferred();
  const succeeded = deferred();
  apiMock.config.pinSession.mockReturnValueOnce(failed.promise).mockReturnValueOnce(succeeded.promise);
  apiMock.config.get.mockResolvedValue({ sessions: { pinnedSessions: {
    'local-project': [{ sessionId: 'existing' }, { sessionId: 'successful' }],
  } } });
  const store = createTestStore();
  store.setState({ selectedProjectId: 'local-project', pinnedSessionIds: ['existing'],
    sessions: [{ id: 'existing' }, { id: 'successful' }] as never[] });
  const mutation = store.getState().pinMultipleSessions(['failed', 'successful']);
  await Promise.resolve();
  failed.reject(new Error('pin failed'));
  await Promise.resolve();
  expect(apiMock.config.get).not.toHaveBeenCalled();
  succeeded.resolve();
  await mutation;
  await vi.waitFor(() => expect(store.getState().pinnedSessionIds).toEqual(['existing', 'successful']));
});

it('keeps reconciled pins when the restored context finishes a slow project refresh', async () => {
  const rejected = deferred();
  const projects = deferred<unknown[]>();
  const remote = snapshot('ssh-project', ['remote-pin']);
  const local = snapshot('local-project', ['existing']);
  const snapshots = new Map<string, unknown>([['ssh-dev', remote]]);
  storage.saveSnapshot.mockImplementation(async (id: string, value: unknown) => { snapshots.set(id, value); });
  storage.loadSnapshot.mockImplementation(async (id: string) => snapshots.get(id));
  apiMock.getProjects.mockResolvedValueOnce([...local.projects, ...remote.projects]).mockReturnValueOnce(projects.promise);
  apiMock.config.pinSession.mockReturnValueOnce(rejected.promise);
  apiMock.config.get.mockResolvedValue({ sessions: { pinnedSessions: { 'local-project': [{ sessionId: 'existing' }, { sessionId: 'late-pin' }] } } });
  apiMock.getSessionsByIds.mockResolvedValueOnce([{ id: 'late-pin' }] as never[]);
  const store = createTestStore();
  store.setState({ projects: local.projects as never, selectedProjectId: 'local-project', activeProjectId: 'local-project',
    pinnedSessionIds: ['existing'], sessions: [{ id: 'existing' }] as never[] });
  const mutation = store.getState().togglePinSession('new-pin');
  await store.getState().switchContext('ssh-dev');
  rejected.reject(new Error('pin failed')); await mutation;
  const returning = store.getState().switchContext('local');
  await vi.waitFor(() => expect(store.getState().sessions.map((session) => session.id)).toContain('late-pin'));
  expect(store.getState().pinnedSessionIds).toEqual(['existing', 'late-pin']);
  projects.resolve([...local.projects, ...remote.projects]);
  await returning;
  expect(store.getState().pinnedSessionIds).toEqual(['existing', 'late-pin']);
  expect(store.getState().sessions.map((session) => session.id)).toContain('late-pin');
});

it('waits for a newer pin write before reconciling an older rejected write', async () => {
  const oldWrite = deferred();
  const newWrite = deferred();
  apiMock.config.pinSession.mockReturnValueOnce(oldWrite.promise).mockReturnValueOnce(newWrite.promise);
  apiMock.config.get.mockResolvedValue({ sessions: { pinnedSessions: {
    'local-project': [{ sessionId: 'existing' }, { sessionId: 'new' }],
  } } });
  const store = createTestStore();
  store.setState({ selectedProjectId: 'local-project', pinnedSessionIds: ['existing'],
    sessions: [{ id: 'existing' }, { id: 'new' }] as never[] });
  const oldMutation = store.getState().togglePinSession('old');
  // Model an intervening context activation without changing the selected project.
  const { invalidateContextScopedRequestEpoch } = await import('../../../src/renderer/store/utils/contextScopedRequestEpoch');
  invalidateContextScopedRequestEpoch();
  const newMutation = store.getState().togglePinSession('new');
  oldWrite.reject(new Error('old pin failed'));
  await oldMutation;
  expect(apiMock.config.get).not.toHaveBeenCalled();
  newWrite.resolve();
  await newMutation;
  await vi.waitFor(() => expect(store.getState().pinnedSessionIds).toEqual(['existing', 'new']));
});


it('reconciles overlapping successful pin and unpin writes after reverse completion', async () => {
  const pin = deferred();
  const unpin = deferred();
  apiMock.config.pinSession.mockReturnValueOnce(pin.promise);
  apiMock.config.unpinSession.mockReturnValueOnce(unpin.promise);
  apiMock.config.get.mockResolvedValue({ sessions: { pinnedSessions: { 'local-project': [{ sessionId: 'same' }] } } });
  const store = createTestStore();
  store.setState({ selectedProjectId: 'local-project', pinnedSessionIds: [], sessions: [{ id: 'same' }] as never[] });
  const first = store.getState().togglePinSession('same');
  const second = store.getState().togglePinSession('same');
  unpin.resolve(); await second;
  expect(apiMock.config.get).not.toHaveBeenCalled();
  pin.resolve(); await first;
  await vi.waitFor(() => expect(store.getState().pinnedSessionIds).toEqual(['same']));
});

it('retries a failed pin reconciliation without another navigation', async () => {
  vi.useFakeTimers();
  try {
    const failed = deferred();
    const succeeded = deferred();
    apiMock.config.pinSession.mockReturnValueOnce(failed.promise).mockReturnValueOnce(succeeded.promise);
    apiMock.config.get.mockRejectedValueOnce(new Error('temporarily offline')).mockResolvedValueOnce({
      sessions: { pinnedSessions: { 'local-project': [{ sessionId: 'successful' }] } },
    });
    const store = createTestStore();
    store.setState({ selectedProjectId: 'local-project', pinnedSessionIds: [], sessions: [{ id: 'successful' }] as never[] });
    const mutation = store.getState().pinMultipleSessions(['failed', 'successful']);
    await Promise.resolve();
    failed.reject(new Error('pin failed')); succeeded.resolve();
    await mutation;
    await Promise.resolve(); await Promise.resolve();
    expect(apiMock.config.get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(apiMock.config.get).toHaveBeenCalledTimes(2);
    expect(store.getState().pinnedSessionIds).toEqual(['successful']);
  } finally { vi.useRealTimers(); }
});

it('retries loading a missing pinned session after a transient read failure', async () => {
  vi.useFakeTimers();
  try {
    const failed = deferred();
    const succeeded = deferred();
    apiMock.config.pinSession.mockReturnValueOnce(failed.promise).mockReturnValueOnce(succeeded.promise);
    apiMock.config.get.mockResolvedValue({ sessions: { pinnedSessions: { 'local-project': [{ sessionId: 'successful' }] } } });
    apiMock.getSessionsByIds.mockRejectedValueOnce(new Error('temporarily offline')).mockResolvedValueOnce([{ id: 'successful' }] as never[]);
    const store = createTestStore();
    store.setState({ selectedProjectId: 'local-project', pinnedSessionIds: [], sessions: [] });
    const mutation = store.getState().pinMultipleSessions(['failed', 'successful']);
    await Promise.resolve();
    failed.reject(new Error('pin failed')); succeeded.resolve();
    await mutation;
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(apiMock.getSessionsByIds).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(apiMock.getSessionsByIds).toHaveBeenCalledTimes(2);
    expect(store.getState().sessions.map((session) => session.id)).toContain('successful');
  } finally { vi.useRealTimers(); }
});
