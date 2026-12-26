import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { GlobalTaskDetailDialog } from './GlobalTaskDetailDialog';

const mocks = vi.hoisted(() => {
  const state = {
    activeContextId: 'local',
    globalTaskDetail: { contextId: 'local', teamName: 'host-team:a', taskId: 't1' },
    closeGlobalTaskDetail: vi.fn(),
    ensureTaskDetail: vi.fn(),
    setTaskDetailSurfaceInterest: vi.fn(),
    taskDetailById: {},
    openTeamTab: vi.fn(),
    openTaskDetailReview: vi.fn(),
    repositoryGroups: [],
    projects: [],
  };
  return { state, getProjectContextView: vi.fn() };
});

vi.mock('@renderer/api', () => ({
  api: { teams: { getProjectContextView: mocks.getProjectContextView } },
}));
vi.mock('@renderer/store', () => {
  const useStore = Object.assign((selector: (s: unknown) => unknown) => selector(mocks.state), {
    getState: () => mocks.state,
  });
  return { useStore };
});
vi.mock('@renderer/store/slices/teamSlice', () => ({
  selectTeamDataForName: () => null,
  selectResolvedMembersForTeamName: () => [],
}));
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@features/team-task-detail/renderer', () => ({
  taskDetailKey: () => 'k',
  useTaskDetailSession: () => ({ openInTaskTab: () => false, isOriginCurrent: () => true }),
}));
vi.mock('./TaskDetailDialog', () => ({
  TaskDetailDialog: (props: { headerExtra: React.ReactNode }) => (
    <div role="dialog">{props.headerExtra}</div>
  ),
}));

describe('GlobalTaskDetailDialog Open team', () => {
  afterEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('keeps the dialog open and shows the refusal code when the team cannot be opened', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.getProjectContextView.mockRejectedValue(Object.assign(new Error('x'), { code: 'busy' }));
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<GlobalTaskDetailDialog />);
    });
    const button = host.querySelector('button')!;
    expect(button.getAttribute('data-open-team-error')).toBeNull();
    await act(async () => {
      button.click();
      await Promise.resolve();
    });
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'dialogs.actions.openTeamFailed'
    );
    expect(button.getAttribute('data-open-team-error')).toBe('busy');
    expect(mocks.state.closeGlobalTaskDetail).not.toHaveBeenCalled();
    expect(mocks.state.openTeamTab).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('closes the dialog and opens the team on success', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.getProjectContextView.mockResolvedValue({ state: 'ok' });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<GlobalTaskDetailDialog />);
    });
    await act(async () => {
      host.querySelector('button')!.click();
      await Promise.resolve();
    });
    expect(mocks.state.closeGlobalTaskDetail).toHaveBeenCalledTimes(1);
    expect(mocks.state.openTeamTab).toHaveBeenCalledWith('host-team:a');
    await act(async () => root.unmount());
  });
});
