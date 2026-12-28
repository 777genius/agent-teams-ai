import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  invalidateContextScopedRequestEpoch,
  resetContextScopedRequestEpochForTests,
} from '../../../src/renderer/store/utils/contextScopedRequestEpoch';
import { installMockElectronAPI, type MockElectronAPI } from '../../mocks/electronAPI';

import { createTestStore, type TestStore } from './storeTestUtils';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function page(id: string) {
  return {
    sessions: [{ id }] as never[],
    nextCursor: 'cursor',
    hasMore: true,
    totalCount: 2,
  };
}

describe('session read ownership', () => {
  let store: TestStore;
  let mockAPI: MockElectronAPI;

  beforeEach(() => {
    resetContextScopedRequestEpochForTests();
    mockAPI = installMockElectronAPI();
    store = createTestStore();
    store.setState({
      selectedProjectId: 'project-a',
      sessions: page('a').sessions,
      sessionsCursor: 'cursor',
      sessionsHasMore: true,
    });
  });

  afterEach(() => {
    resetContextScopedRequestEpochForTests();
    vi.restoreAllMocks();
  });

  it.each(['success', 'failure'] as const)(
    'discards old pagination %s without clearing a newer page load',
    async (outcome) => {
      const oldPage = deferred<ReturnType<typeof page>>();
      const nextPage = deferred<ReturnType<typeof page>>();
      mockAPI.getSessionsPaginated
        .mockReturnValueOnce(oldPage.promise)
        .mockResolvedValueOnce(page('b'))
        .mockReturnValueOnce(nextPage.promise);
      const oldLoad = store.getState().fetchSessionsMore();
      store.getState().selectProject('project-b');
      await vi.waitFor(() => expect(store.getState().sessions[0]?.id).toBe('b'));
      const nextLoad = store.getState().fetchSessionsMore();

      if (outcome === 'success') oldPage.resolve(page('late-a'));
      else oldPage.reject(new Error('late-a failure'));
      await oldLoad;

      expect(store.getState().sessions.map((session) => session.id)).toEqual(['b']);
      expect(store.getState().sessionsError).toBeNull();
      expect(store.getState().sessionsLoadingMore).toBe(true);
      nextPage.resolve(page('b-more'));
      await nextLoad;
      expect(store.getState().sessions.map((session) => session.id)).toEqual(['b', 'b-more']);
      expect(store.getState().sessionsLoadingMore).toBe(false);
    }
  );

  it('finishes pagination after opening the dashboard', async () => {
    const pending = deferred<ReturnType<typeof page>>();
    mockAPI.getSessionsPaginated.mockReturnValueOnce(pending.promise);
    const load = store.getState().fetchSessionsMore();
    store.getState().openDashboard();
    pending.resolve(page('more'));
    await load;
    expect(store.getState().sessions.map((session) => session.id)).toEqual(['a', 'more']);
    expect(store.getState().sessionsLoadingMore).toBe(false);
  });

  it.each(['navigation roundtrip', 'same-project reload'] as const)(
    'rejects a late page after %s even with the same project and cursor',
    async (transition) => {
      const oldPage = deferred<ReturnType<typeof page>>();
      mockAPI.getSessionsPaginated
        .mockReturnValueOnce(oldPage.promise)
        .mockResolvedValue(page('fresh-a'));
      const oldLoad = store.getState().fetchSessionsMore();
      if (transition === 'navigation roundtrip') {
        store.getState().selectProject('project-b');
        store.getState().selectProject('project-a');
        await vi.waitFor(() => expect(store.getState().sessions[0]?.id).toBe('fresh-a'));
      } else {
        await store.getState().fetchSessionsInitial('project-a');
      }
      oldPage.resolve(page('late-a'));
      await oldLoad;

      expect(store.getState().sessions.map((session) => session.id)).toEqual(['fresh-a']);
      expect(store.getState().sessionsLoadingMore).toBe(false);
    }
  );

  it.each(['project', 'context', 'context roundtrip'] as const)(
    'discards late pin and hidden configuration after a %s change',
    async (transition) => {
      const config = deferred<unknown>();
      mockAPI.config.get.mockReturnValue(config.promise);
      const pins = store.getState().loadPinnedSessions();
      const hidden = store.getState().loadHiddenSessions();
      if (transition === 'project') store.setState({ selectedProjectId: 'project-b' });
      else {
        invalidateContextScopedRequestEpoch();
        if (transition === 'context') store.setState({ activeContextId: 'ssh-dev' });
      }
      store.setState({ pinnedSessionIds: ['current-pin'], hiddenSessionIds: ['current-hidden'] });
      config.resolve({
        sessions: {
          pinnedSessions: { 'project-a': [{ sessionId: 'old-pin' }] },
          hiddenSessions: { 'project-a': [{ sessionId: 'old-hidden' }] },
        },
      });
      await Promise.all([pins, hidden]);

      expect(store.getState().pinnedSessionIds).toEqual(['current-pin']);
      expect(store.getState().hiddenSessionIds).toEqual(['current-hidden']);
      expect(mockAPI.getSessionsByIds).not.toHaveBeenCalled();
    }
  );

  it('keeps pending pin and hidden configuration reads current during a same-project reload', async () => {
    const config = deferred<unknown>();
    const initial = deferred<ReturnType<typeof page>>();
    mockAPI.config.get.mockReturnValue(config.promise);
    mockAPI.getSessionsPaginated.mockReturnValue(initial.promise);
    const pins = store.getState().loadPinnedSessions();
    const hidden = store.getState().loadHiddenSessions();
    const reload = store.getState().fetchSessionsInitial('project-a');
    config.resolve({
      sessions: {
        pinnedSessions: { 'project-a': [{ sessionId: 'a' }] },
        hiddenSessions: { 'project-a': [{ sessionId: 'hidden-a' }] },
      },
    });
    await Promise.all([pins, hidden]);

    expect(store.getState().pinnedSessionIds).toEqual(['a']);
    expect(store.getState().hiddenSessionIds).toEqual(['hidden-a']);
    initial.resolve(page('a'));
    await reload;
  });

  it.each(['pin', 'hidden'] as const)(
    'rolls back a failed %s mutation during a same-project reload',
    async (kind) => {
      const mutation = deferred<void>();
      const initial = deferred<ReturnType<typeof page>>();
      mockAPI.config.pinSession.mockReturnValue(mutation.promise);
      mockAPI.getSessionsPaginated.mockReturnValue(initial.promise);
      Object.assign(mockAPI.config, { hideSession: vi.fn().mockReturnValue(mutation.promise) });
      store.setState({ pinnedSessionIds: ['existing'], hiddenSessionIds: ['existing'] });
      const change =
        kind === 'pin'
          ? store.getState().togglePinSession('new-id')
          : store.getState().toggleHideSession('new-id');
      const reload = store.getState().fetchSessionsInitial('project-a');
      mutation.reject(new Error('pin rejected'));
      await change;

      expect(store.getState()[kind === 'pin' ? 'pinnedSessionIds' : 'hiddenSessionIds']).toEqual([
        'existing',
      ]);
      initial.resolve(page('a'));
      await reload;
    }
  );

  it('preserves current pin and hidden IDs when old configuration reads fail', async () => {
    const config = deferred<unknown>();
    mockAPI.config.get.mockReturnValue(config.promise);
    const pins = store.getState().loadPinnedSessions();
    const hidden = store.getState().loadHiddenSessions();
    invalidateContextScopedRequestEpoch();
    store.setState({ pinnedSessionIds: ['current-pin'], hiddenSessionIds: ['current-hidden'] });
    config.reject(new Error('old configuration failure'));
    await Promise.all([pins, hidden]);

    expect(store.getState().pinnedSessionIds).toEqual(['current-pin']);
    expect(store.getState().hiddenSessionIds).toEqual(['current-hidden']);
  });

  it('discards missing pinned sessions that arrive after the context changes', async () => {
    const missing = deferred<never[]>();
    mockAPI.config.get.mockResolvedValue({
      sessions: { pinnedSessions: { 'project-a': [{ sessionId: 'old-pin' }] } },
    });
    mockAPI.getSessionsByIds.mockReturnValue(missing.promise);
    const pins = store.getState().loadPinnedSessions();
    await vi.waitFor(() => expect(mockAPI.getSessionsByIds).toHaveBeenCalled());
    invalidateContextScopedRequestEpoch();
    store.setState({
      activeContextId: 'ssh-dev',
      sessions: [{ id: 'current' }] as never[],
      pinnedSessionIds: ['current-pin'],
    });
    missing.resolve([{ id: 'old-pin' }] as never[]);
    await pins;

    expect(store.getState().sessions.map((session) => session.id)).toEqual(['current']);
    expect(store.getState().pinnedSessionIds).toEqual(['current-pin']);
  });
});
