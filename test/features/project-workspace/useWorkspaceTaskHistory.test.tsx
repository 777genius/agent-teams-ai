import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { useWorkspaceTaskHistory } from '@features/project-workspace/renderer/useWorkspaceTaskHistory';
import { invalidateContextScopedRequestEpoch } from '@renderer/store/utils/contextScopedRequestEpoch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GlobalTask } from '@shared/types';

const getAllTasks = vi.hoisted(() => vi.fn());
vi.mock('@renderer/api', () => ({ api: { teams: { getAllTasks } } }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

const task = (id: string) => ({ id, teamName: 'builders' }) as GlobalTask;
let view: ReturnType<typeof useWorkspaceTaskHistory>;
const dashboardTasks: GlobalTask[] = [];
function Probe({ contextId = 'local', active = true, revision = dashboardTasks }) {
  view = useWorkspaceTaskHistory(contextId, active, revision);
  return React.createElement('span', null, view.tasks.map((row) => row.id).join(','));
}

describe('complete workspace task history', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    getAllTasks.mockReset();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('requests complete history independently of the bounded dashboard feed', async () => {
    getAllTasks.mockResolvedValue(Array.from({ length: 501 }, (_, index) => task(String(index))));
    await act(async () => root.render(React.createElement(Probe)));
    expect(getAllTasks).toHaveBeenCalledExactlyOnceWith({ includeHistory: true });
    expect(view.tasks).toHaveLength(501);
    expect(view.loading).toBe(false);
  });

  it('rejects a late result after context selection changes', async () => {
    const old = deferred<GlobalTask[]>();
    getAllTasks.mockReturnValueOnce(old.promise).mockResolvedValueOnce([task('remote')]);
    await act(async () => root.render(React.createElement(Probe)));
    await act(async () => root.render(React.createElement(Probe, { contextId: 'ssh-test' })));
    await act(async () => old.resolve([task('local-stale')]));
    expect(view.tasks.map((row) => row.id)).toEqual(['remote']);
  });

  it('invalidates history on a context epoch reset even when the context id is unchanged', async () => {
    const old = deferred<GlobalTask[]>();
    const fresh = deferred<GlobalTask[]>();
    getAllTasks.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    await act(async () => root.render(React.createElement(Probe)));
    await act(async () => invalidateContextScopedRequestEpoch());
    await act(async () => old.resolve([task('stale')]));
    expect(view.tasks).toEqual([]);
    expect(view.loading).toBe(true);
    await act(async () => fresh.resolve([task('fresh')]));
    expect(view.tasks.map((row) => row.id)).toEqual(['fresh']);
  });

  it('keeps a failed retry actionable until success, then silently retains usable history', async () => {
    getAllTasks.mockRejectedValueOnce(new Error('initial failure'));
    await act(async () => root.render(React.createElement(Probe)));
    expect(view.error).toBeTruthy();
    getAllTasks.mockRejectedValueOnce(new Error('retry failure'));
    await act(async () => view.refreshTasks());
    expect(view.error).toBeTruthy();
    getAllTasks.mockResolvedValueOnce([task('saved')]);
    await act(async () => view.refreshTasks());
    expect(view.error).toBeNull();
    getAllTasks.mockRejectedValueOnce(new Error('background failure'));
    await act(async () => root.render(React.createElement(Probe, { revision: [task('changed')] })));
    expect(view.error).toBeNull();
    expect(view.tasks.map((row) => row.id)).toEqual(['saved']);
  });

  it('does not read inactive history or accept a result after deactivation', async () => {
    const pending = deferred<GlobalTask[]>();
    getAllTasks.mockReturnValueOnce(pending.promise);
    await act(async () => root.render(React.createElement(Probe, { active: false })));
    expect(getAllTasks).not.toHaveBeenCalled();
    await act(async () => root.render(React.createElement(Probe)));
    await act(async () => root.render(React.createElement(Probe, { active: false })));
    await act(async () => pending.resolve([task('stale')]));
    expect(view.tasks).toEqual([]);
  });
});
