import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openTeamProfile } from '@features/project-workspace/renderer/workspaceNavigation';
import type { Tab } from '@renderer/types/tabs';

const state = vi.hoisted(() => ({
  teamByName: { builders: { displayName: 'New name' } },
  getAllPaneTabs: vi.fn<() => Tab[]>(),
  updateTabLabel: vi.fn(),
  setActiveTab: vi.fn(),
  openTab: vi.fn(),
}));
vi.mock('@renderer/store', () => ({ useStore: { getState: () => state } }));

describe('team profile navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it('updates a reused profile label after the team name changes', () => {
    state.getAllPaneTabs.mockReturnValue([
      {
        id: 'profile',
        type: 'team-profile',
        teamName: 'builders',
        label: 'Old name',
        createdAt: 1,
      },
    ]);
    openTeamProfile('builders');
    expect(state.updateTabLabel).toHaveBeenCalledWith('profile', 'New name');
    expect(state.setActiveTab).toHaveBeenCalledWith('profile');
    expect(state.openTab).not.toHaveBeenCalled();
  });
});
