import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const selected = vi.hoisted(() => ({
  selectedTeamName: 'project-a-copy',
  selectedTeamLoading: false,
}));
vi.mock('@renderer/store', () => ({ useStore: { getState: () => selected } }));

import { useTeamFocusRefresh } from './useTeamFocusRefresh';

const roots: Root[] = [];
const refreshTeamData = vi.fn(async () => undefined);
const refreshTeamMessagesHead = vi.fn(async () => ({
  feedChanged: false,
  headChanged: false,
  feedRevision: null,
}));
const refreshMemberActivityMeta = vi.fn(async () => undefined);
const Probe = ({ active, loading = false }: { active: boolean; loading?: boolean }): null => {
  useTeamFocusRefresh({
    teamName: 'project-a-copy',
    isInteractive: active,
    loading,
    refreshTeamData,
    refreshTeamMessagesHead,
    refreshMemberActivityMeta,
  });
  return null;
};
async function render(root: Root, active: boolean, loading = false): Promise<void> {
  await act(async () => {
    root.render(<Probe active={active} loading={loading} />);
  });
}
function mount(): Root {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  return root;
}

describe('team board focus reconciliation', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    selected.selectedTeamLoading = false;
  });
  afterEach(() => {
    for (const root of roots.splice(0)) act(() => root.unmount());
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('reloads external tasks after a hidden page even when the same cached team stays selected', async () => {
    const root = mount();
    const board = ['original task'];
    const durableTasks = ['original task'];
    refreshTeamData.mockImplementation(async () => {
      board.splice(0, board.length, ...durableTasks);
    });
    await render(root, true);
    expect(refreshTeamData).toHaveBeenCalledTimes(1);
    await render(root, false);
    durableTasks.push('MCP task created while Schedules is active');
    expect(board).toEqual(['original task']);
    expect(selected.selectedTeamName).toBe('project-a-copy');

    await render(root, true);
    expect(refreshTeamData).toHaveBeenCalledTimes(2);
    expect(refreshTeamData).toHaveBeenLastCalledWith('project-a-copy', { withDedup: true });
    expect(board).toEqual(durableTasks);
    await render(root, true);
    expect(refreshTeamData).toHaveBeenCalledTimes(2);
  });

  it('waits for initial selection and stays quiet while hidden', async () => {
    const root = mount();
    selected.selectedTeamLoading = true;
    await render(root, true, true);
    expect(refreshTeamData).not.toHaveBeenCalled();
    selected.selectedTeamLoading = false;
    await render(root, true);
    expect(refreshTeamData).toHaveBeenCalledTimes(1);
    await render(root, false);
    await render(root, false, true);
    expect(refreshTeamData).toHaveBeenCalledTimes(1);
  });
});
