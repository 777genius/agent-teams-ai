import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WorkspaceTasks } from '@features/project-workspace/renderer/ui/WorkspaceTasks';
import { TeamProfile } from '@features/project-workspace/renderer/ui/TeamProfile';
import { ProjectTeamRows } from '@features/project-workspace/renderer/ui/ProjectTeamRows';
import type { GlobalTask, TeamSummary } from '@shared/types';

const data = vi.hoisted(() => ({
  teams: [] as TeamSummary[],
  index: [],
  loading: false,
  error: null as string | null,
  refreshTasks: vi.fn(),
  openDashboard: vi.fn(),
  openTask: vi.fn(),
}));
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@features/project-workspace/renderer/useWorkspaceData', () => ({
  useWorkspaceData: () => data,
}));
vi.mock('@features/project-workspace/renderer/workspaceNavigation', () => ({
  openProjectOverviewForPath: vi.fn(),
  openTeamProfile: vi.fn(),
}));
vi.mock('@renderer/components/team/TeamStatusBadge', () => ({
  TeamStatusBadge: ({ status }: { status: string }) =>
    React.createElement('span', { 'data-status': status }, status),
}));

const team: TeamSummary = {
  teamName: 'builders',
  displayName: 'Builders',
  description: '',
  memberCount: 0,
  taskCount: 0,
  lastActivity: null,
};

describe('project workspace views', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    data.teams = [team];
    data.index = [];
    data.error = null;
    data.loading = false;
    vi.clearAllMocks();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('labels returned completed work as needs fix and preserves review/approval/completion labels', async () => {
    const tasks = [
      { id: 'fix', reviewState: 'needsFix' },
      { id: 'review', reviewState: 'review' },
      { id: 'approved', reviewState: 'approved' },
      { id: 'done' },
    ].map(
      (patch) =>
        ({
          teamName: 'builders',
          teamDisplayName: 'Builders',
          status: 'completed',
          subject: patch.id,
          ...patch,
        }) as GlobalTask
    );
    await act(async () =>
      root.render(
        React.createElement(WorkspaceTasks, {
          rows: tasks.map((task) => ({ task, teamName: task.teamName })),
          names: new Map(),
          openTask: data.openTask,
        })
      )
    );
    const labels = [...host.querySelectorAll('li')].map(
      (row) => row.lastElementChild?.lastElementChild?.textContent
    );
    expect(labels).toEqual([
      'projectWorkspace.needsFix',
      'projectWorkspace.review',
      'projectWorkspace.approved',
      'projectWorkspace.done',
    ]);
  });

  it('shows task load failure and retry even when there is no shared history', async () => {
    data.error = 'unavailable';
    await act(async () =>
      root.render(React.createElement(TeamProfile, { teamName: 'builders', isActive: true }))
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'projectWorkspace.tasksUnavailable'
    );
    const retry = [...host.querySelectorAll('button')].find(
      (button) => button.textContent === 'projectWorkspace.retry'
    );
    await act(async () => retry?.click());
    expect(data.refreshTasks).toHaveBeenCalledOnce();
    data.error = null;
    data.loading = true;
    await act(async () =>
      root.render(React.createElement(TeamProfile, { teamName: 'builders', isActive: true }))
    );
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toBe('projectWorkspace.loading');
  });

  it('uses lead activity for a live project and preserves unknown liveness', async () => {
    const runtime = {
      aliveNames: ['builders'] as string[] | null,
      progressForTeam: () => null,
      openTeam: vi.fn(),
      leadActivityByTeam: { builders: 'active' as const },
    };
    const rows = [
      { team: { ...team, projectPath: '/TEST/project' }, projectPath: '/TEST/project' },
    ];
    await act(async () => root.render(React.createElement(ProjectTeamRows, { rows, runtime })));
    expect(host.querySelector('[data-status]')?.getAttribute('data-status')).toBe('active');
    runtime.aliveNames = null;
    await act(async () => root.render(React.createElement(ProjectTeamRows, { rows, runtime })));
    expect(host.textContent).toContain('projectWorkspace.statusUnavailable');
  });
});
