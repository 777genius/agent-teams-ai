import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { RunningTeamsSection } from '@features/running-teams/renderer';
import { expect, it, vi } from 'vitest';

import type { TeamSummary } from '@shared/types';

const fixture = vi.hoisted(() => {
  const projectA = 'C:/TEST-A';
  const projectB = 'C:/TEST-B';
  const team: TeamSummary = {
    teamName: 'builders',
    displayName: 'Builders',
    projectContextMode: 'per_project',
    projectPath: projectB,
    projectHistoryContexts: [
      { executionTeamName: 'ptc-a', projectPath: projectA },
      { executionTeamName: 'ptc-b', projectPath: projectB },
    ],
    description: '',
    memberCount: 1,
    taskCount: 0,
    lastActivity: null,
  };
  return {
    projectA,
    state: {
      teams: [team],
      globalTasks: [],
      openTeamTab: vi.fn(),
      provisioningRuns: {},
      currentProvisioningRunIdByTeam: {},
      provisioningSnapshotByTeam: {},
      leadActivityByTeam: {},
    },
  };
});

vi.mock('@renderer/api', () => ({
  api: { teams: { aliveList: async () => ['ptc-a', 'builders'] } },
}));
vi.mock('@renderer/store', () => ({
  useStore: (select: (state: typeof fixture.state) => unknown) => select(fixture.state),
}));
vi.mock('@renderer/store/slices/teamSlice', () => ({
  getCurrentProvisioningProgressForTeam: () => null,
  isTeamProvisioningActive: () => false,
}));
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@features/user-attention/renderer', () => ({
  useAttentionInbox: () => ({
    model: {
      tasks: [{ teamName: 'ptc-a' }, { teamName: 'ptc-b' }, { teamName: 'ptc-b' }],
      chats: [],
    },
  }),
}));

it.each([
  ['C:/TEST-A', 'C:/TEST-B', 'TEST-A'],
  ['/tmp/repo', '/tmp/Repo', 'repo'],
])(
  'opens the running project %s and shows only its attention count',
  async (projectPath, otherPath, label) => {
    fixture.state.teams[0].projectHistoryContexts = [
      { executionTeamName: 'ptc-b', projectPath: otherPath },
      { executionTeamName: 'ptc-a', projectPath },
    ];
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<RunningTeamsSection searchQuery="" />));
      const row = host.querySelector('button')!;
      expect(row.textContent).toContain('runningTeams.status.idle · ' + label);
      expect(row.querySelector('[aria-label="attention.tasks"]')?.textContent).toBe('1');
      await act(async () => row.click());
      expect(fixture.state.openTeamTab).toHaveBeenCalledWith('builders', projectPath);
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);
