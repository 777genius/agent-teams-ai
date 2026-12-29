import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GlobalTask, TeamReadUnavailable, TeamSummary } from '../../../../src/shared/types';

interface StoreState {
  globalTasks: GlobalTask[];
  globalDeletedTasks: GlobalTask[];
  globalTasksLoading: boolean;
  globalTasksInitialized: boolean;
  globalTasksUnavailable: TeamReadUnavailable[];
  globalTasksError: string | null;
  openTeamTab: ReturnType<typeof vi.fn>;
  fetchAllTasks: ReturnType<typeof vi.fn>;
  fetchAllDeletedTasks: ReturnType<typeof vi.fn>;
  restoreTask: ReturnType<typeof vi.fn>;
  fetchProjects: ReturnType<typeof vi.fn>;
  fetchRepositoryGroups: ReturnType<typeof vi.fn>;
  softDeleteTask: ReturnType<typeof vi.fn>;
  projects: { path: string; name: string; sessions: unknown[]; totalSessions?: number }[];
  projectsLoading: boolean;
  projectsInitialized: boolean;
  projectsError: string | null;
  viewMode: 'flat' | 'grouped';
  repositoryGroups: {
    id: string;
    name: string;
    totalSessions: number;
    worktrees: { path: string }[];
  }[];
  repositoryGroupsLoading: boolean;
  repositoryGroupsInitialized: boolean;
  repositoryGroupsError: string | null;
  teams: (Pick<TeamSummary, 'teamName' | 'displayName'> & Partial<TeamSummary>)[];
  provisioningRuns: Record<string, { state: string; runId: string; updatedAt: string }>;
  currentProvisioningRunIdByTeam: Record<string, string | null>;
  leadActivityByTeam: Record<string, 'active' | 'idle' | 'offline'>;
}

const storeState = {} as StoreState;
const toggleCollapsedGroup = vi.fn();
const sidebarTaskItemRenderSpy = vi.hoisted(() => vi.fn());
const taskLocalState = {
  pinnedIds: new Set<string>(),
  pinnedProjectKeys: new Set<string>(),
  archivedIds: new Set<string>(),
  renamedSubjects: new Map<string, string>(),
  isPinned: vi.fn(() => false),
  isProjectPinned: vi.fn((projectKey: string) => taskLocalState.pinnedProjectKeys.has(projectKey)),
  isArchived: vi.fn(() => false),
  getRenamedSubject: vi.fn(() => undefined),
  togglePin: vi.fn(),
  toggleProjectPin: vi.fn(),
  toggleArchive: vi.fn(),
  renameTask: vi.fn(),
};

const storeListeners = new Set<() => void>();
function notifyStoreUpdate(): void {
  storeListeners.forEach((l) => l());
}

vi.mock('../../../../src/renderer/store', () => ({
  useStore: Object.assign(
    (selector: (state: StoreState) => unknown) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { useState, useEffect } = require('react') as typeof import('react');
      const [, setVersion] = useState(0);
      useEffect(() => {
        const listener = () => setVersion((v) => v + 1);
        storeListeners.add(listener);
        return () => {
          storeListeners.delete(listener);
        };
      }, []);
      return selector(storeState);
    },
    {
      getState: () => storeState,
      subscribe: (listener: () => void) => {
        storeListeners.add(listener);
        return () => {
          storeListeners.delete(listener);
        };
      },
    }
  ),
}));

vi.mock('zustand/react/shallow', () => ({
  useShallow: <T>(selector: T) => selector,
}));

vi.mock('../../../../src/renderer/components/common/ConfirmDialog', () => ({
  confirm: vi.fn(() => Promise.resolve(true)),
}));

vi.mock('../../../../src/renderer/hooks/useCollapsedGroups', () => ({
  useCollapsedGroups: () => ({
    isCollapsed: () => false,
    toggle: toggleCollapsedGroup,
  }),
}));

vi.mock('../../../../src/renderer/hooks/useTaskLocalState', () => ({
  useTaskLocalState: () => taskLocalState,
}));

vi.mock('../../../../src/renderer/components/team/activity/AnimatedHeightReveal', () => ({
  AnimatedHeightReveal: ({ children }: React.PropsWithChildren) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock('../../../../src/renderer/components/sidebar/TaskContextMenu', () => ({
  TaskContextMenu: ({ children }: React.PropsWithChildren) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock('../../../../src/renderer/components/sidebar/ProjectContextMenu', () => ({
  ProjectContextMenu: ({ children }: React.PropsWithChildren) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock('../../../../src/renderer/components/sidebar/SidebarTaskItem', () => ({
  SidebarTaskItem: ({
    task,
    hideProjectName,
    teamOffline,
    displaySubjectOverride,
  }: {
    task: GlobalTask;
    hideProjectName?: boolean;
    teamOffline?: boolean;
    displaySubjectOverride?: string;
  }) => {
    sidebarTaskItemRenderSpy(task.id);
    return React.createElement(
      'div',
      {
        'data-testid': 'sidebar-task-item',
        'data-hide-project-name': hideProjectName ? 'true' : 'false',
        'data-team-offline': teamOffline ? 'true' : 'false',
      },
      displaySubjectOverride ?? task.subject
    );
  },
}));

vi.mock('../../../../src/renderer/components/sidebar/TaskFiltersPopover', () => ({
  TaskFiltersPopover: () => null,
}));

vi.mock('../../../../src/renderer/components/ui/popover', () => ({
  Popover: ({ children }: React.PropsWithChildren) =>
    React.createElement(React.Fragment, null, children),
  PopoverTrigger: ({ children }: React.PropsWithChildren) =>
    React.createElement(React.Fragment, null, children),
  PopoverContent: ({ children }: React.PropsWithChildren) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock('../../../../src/renderer/components/ui/tooltip', () => ({
  Tooltip: ({ children }: React.PropsWithChildren) =>
    React.createElement(React.Fragment, null, children),
  TooltipTrigger: ({ children }: React.PropsWithChildren) =>
    React.createElement(React.Fragment, null, children),
  TooltipContent: ({ children }: React.PropsWithChildren) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock('lucide-react', () => {
  const Icon = (props: React.SVGProps<SVGSVGElement>) => React.createElement('svg', props);
  return {
    Archive: Icon,
    ArrowUpDown: Icon,
    Check: Icon,
    CheckCircle: Icon,
    ChevronDown: Icon,
    ChevronRight: Icon,
    Clock: Icon,
    Filter: Icon,
    Folder: Icon,
    ListTodo: Icon,
    Pin: Icon,
    Play: Icon,
    Search: Icon,
    X: Icon,
  };
});

import { GlobalTaskList } from '../../../../src/renderer/components/sidebar/GlobalTaskList';
import { defaultTaskFiltersState } from '../../../../src/renderer/components/sidebar/taskFiltersState';
import { TeamListFilterPopover } from '../../../../src/renderer/components/team/TeamListFilterPopover';
import { TeamTaskStatusSummary } from '../../../../src/renderer/components/team/TeamTaskStatusSummary';

function flushMicrotasks(): Promise<void> {
  return Promise.resolve();
}

function setElectronApiForTest(value: unknown): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value,
  });
}

function findButton(host: HTMLElement, label: string): HTMLButtonElement | null {
  return (
    Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === label
    ) ?? null
  );
}

function visibleSubjects(host: HTMLElement): string[] {
  return Array.from(host.querySelectorAll('[data-testid="sidebar-task-item"]')).map(
    (node) => node.textContent ?? ''
  );
}

function makeTask(index: number, overrides: Partial<GlobalTask> = {}): GlobalTask {
  const timestamp = String(60 - index).padStart(2, '0');
  return {
    id: `task-${index}`,
    displayId: `task${index}`,
    teamName: 'alpha-team',
    teamDisplayName: 'Alpha Team',
    subject: `Task ${index}`,
    description: '',
    status: 'in_progress',
    owner: 'alice',
    createdAt: `2026-04-18T10:${timestamp}:00.000Z`,
    updatedAt: `2026-04-18T10:${timestamp}:00.000Z`,
    reviewState: 'none',
    blockedBy: [],
    blocks: [],
    comments: [],
    attachments: [],
    workIntervals: [],
    projectPath: '/workspace/hookplex',
    ...overrides,
  };
}

describe('GlobalTaskList project grouping', () => {
  beforeEach(() => {
    storeState.globalTasks = [];
    storeState.globalDeletedTasks = [];
    storeState.globalTasksLoading = false;
    storeState.globalTasksInitialized = true;
    storeState.globalTasksUnavailable = [];
    storeState.globalTasksError = null;
    storeState.openTeamTab = vi.fn();
    storeState.fetchAllTasks = vi.fn(() => Promise.resolve(undefined));
    storeState.fetchAllDeletedTasks = vi.fn(() => Promise.resolve(undefined));
    storeState.restoreTask = vi.fn(() => Promise.resolve(undefined));
    storeState.fetchProjects = vi.fn(() => Promise.resolve(undefined));
    storeState.fetchRepositoryGroups = vi.fn(() => Promise.resolve(undefined));
    storeState.softDeleteTask = vi.fn(() => Promise.resolve(undefined));
    storeState.projects = [];
    storeState.projectsLoading = false;
    storeState.projectsInitialized = false;
    storeState.projectsError = null;
    storeState.viewMode = 'flat';
    storeState.repositoryGroups = [];
    storeState.repositoryGroupsLoading = false;
    storeState.repositoryGroupsInitialized = false;
    storeState.repositoryGroupsError = null;
    storeState.teams = [{ teamName: 'alpha-team', displayName: 'Alpha Team' }];
    storeState.provisioningRuns = {};
    storeState.currentProvisioningRunIdByTeam = {};
    storeState.leadActivityByTeam = {};
    toggleCollapsedGroup.mockReset();
    taskLocalState.pinnedIds.clear();
    taskLocalState.pinnedProjectKeys.clear();
    taskLocalState.archivedIds.clear();
    taskLocalState.renamedSubjects.clear();
    taskLocalState.isPinned.mockClear();
    taskLocalState.isProjectPinned.mockClear();
    taskLocalState.isArchived.mockClear();
    taskLocalState.getRenamedSubject.mockClear();
    taskLocalState.togglePin.mockClear();
    taskLocalState.toggleProjectPin.mockClear();
    taskLocalState.toggleArchive.mockClear();
    taskLocalState.renameTask.mockClear();
    sidebarTaskItemRenderSpy.mockClear();
    setElectronApiForTest(undefined);
    localStorage.clear();
    localStorage.setItem('sidebarTasksGrouping', 'project');
  });

  afterEach(() => {
    document.body.innerHTML = '';
    setElectronApiForTest(undefined);
    vi.unstubAllGlobals();
    storeListeners.clear();
  });


  for (const filter of ['project', 'status', 'deleted'] as const) {
    it(`keeps unavailable-resource notice and original controls visible through the ${filter} filter`, async () => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      storeState.globalTasks = [makeTask(1, { ownerResourceRef: 'TEST-healthy-owner' })];
      storeState.globalTasksUnavailable = [
        { kind: 'owner', ownerResourceRef: 'TEST-private-owner-reference', code: 'unavailable', outcome: 'unknown' },
        { kind: 'team', teamName: 'TEST-original-missing-team', displayName: 'Missing team', code: 'busy', outcome: 'rejected' },
      ];
      const filters = defaultTaskFiltersState();
      if (filter === 'project') filters.projectPath = '/TEST-no-matching-project';
      else {
        filters.statusIds = new Set();
        if (filter === 'deleted') filters.showDeleted = true;
      }
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      try {
        await act(async () => {
          root.render(React.createElement(GlobalTaskList, { contextId: 'local', filters }));
          await flushMicrotasks();
        });
        const notice = host.querySelector<HTMLElement>('[data-team-aggregate-notice="tasks"]');
        expect(notice?.dataset.state).toBe('partial');
        expect(notice?.dataset.teamCount).toBe('1');
        expect(notice?.dataset.ownerCount).toBe('1');
        expect(notice?.dataset.loadedCount).toBe('1');
        expect(notice?.textContent).toContain('Not everything loaded');
        expect(notice?.textContent).not.toContain('owner');
        expect(notice?.textContent).not.toContain('1 loaded');
        expect(host.textContent).not.toContain('TEST-private-owner-reference');
        expect(visibleSubjects(host)).toEqual([]);
        expect(host.textContent).toContain('No loaded tasks match this view.');
        expect(storeState.fetchAllTasks).not.toHaveBeenCalled();
        await act(async () => {
          notice!.querySelector<HTMLButtonElement>('[data-unavailable-team="TEST-original-missing-team"]')!.click();
          findButton(notice!, 'Refresh')!.click();
          await flushMicrotasks();
        });
        expect(storeState.openTeamTab).toHaveBeenCalledTimes(1);
        expect(storeState.openTeamTab).toHaveBeenCalledWith('TEST-original-missing-team');
        expect(storeState.fetchAllTasks).toHaveBeenCalledTimes(1);
      } finally { await act(async () => root.unmount()); }
    });
  }

  it('qualifies pinned and project counts while keeping healthy rows visible through search and recovery', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.globalTasks = [makeTask(1), makeTask(2)];
    taskLocalState.pinnedIds.add('alpha-team:task-1');
    storeState.globalTasksUnavailable = [
      { kind: 'owner', ownerResourceRef: 'TEST-owner', code: 'unavailable', outcome: 'unknown' },
    ];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => { root.render(React.createElement(GlobalTaskList, { contextId: 'local' })); await flushMicrotasks(); });
      expect(visibleSubjects(host)).toEqual(['Task 1', 'Task 2']);
      expect(host.querySelector('[data-task-count-scope="loaded"]')?.textContent).toContain('Loaded tasks');
      expect(host.textContent).toContain('1 loaded');
      const notice = host.querySelector('[data-team-aggregate-notice="tasks"]');
      await act(async () => {
        host.querySelector<HTMLButtonElement>('button[aria-label="Search tasks..."]')!.click();
        await flushMicrotasks();
      });
      const input = host.querySelector<HTMLInputElement>('input[placeholder="Search tasks..."]')!;
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      await act(async () => {
        setValue.call(input, 'TEST-no-matching-task');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await flushMicrotasks();
      });
      expect(visibleSubjects(host)).toEqual([]);
      expect(host.querySelector('[data-team-aggregate-notice="tasks"]')).toBe(notice);
      expect(host.textContent).toContain('No loaded tasks match this view.');
      await act(async () => {
        storeState.globalTasksUnavailable = [];
        notifyStoreUpdate();
        await flushMicrotasks();
      });
      expect(host.querySelector('[data-team-aggregate-notice="tasks"]')).toBeNull();
      expect(storeState.fetchAllTasks).not.toHaveBeenCalled();
    } finally { await act(async () => root.unmount()); }
  });

  it('keeps stale rows and qualifies time counts when the last complete aggregate refresh fails', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.setItem('sidebarTasksGrouping', 'time');
    storeState.globalTasks = [makeTask(1)];
    storeState.globalTasksError = 'TEST original aggregate refresh failed';
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => { root.render(React.createElement(GlobalTaskList, { contextId: 'local' })); await flushMicrotasks(); });
      expect(visibleSubjects(host)).toEqual(['Task 1']);
      const notice = host.querySelector<HTMLElement>('[data-team-aggregate-notice="tasks"]');
      expect(notice?.dataset.state).toBe('stale');
      expect(notice?.textContent).toContain('TEST original aggregate refresh failed');
      expect(notice?.textContent).toContain('may be out of date');
      expect(Array.from(host.querySelectorAll('button')).some((button) => button.textContent?.includes('1 loaded'))).toBe(true);
      expect(storeState.fetchAllTasks).not.toHaveBeenCalled();
    } finally { await act(async () => root.unmount()); }
  });

  it('does not turn unknown Team liveness or task breakdown into zero counts', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(React.Fragment, null,
          React.createElement(TeamTaskStatusSummary, { unknown: true }),
          React.createElement(TeamListFilterPopover, {
            teams: [], aliveTeams: [], aliveKnown: false, incomplete: true,
            filter: { selectedStatuses: new Set<string>() }, selectedProjectPath: null,
            onFilterChange: vi.fn(), onProjectChange: vi.fn(),
          })
        ));
        await flushMicrotasks();
      });
      expect(host.querySelector('[data-task-counts="unknown"]')?.textContent).toContain('Tasks not loaded');
      expect(host.querySelector('[role="progressbar"]')).toBeNull();
      expect(host.textContent?.match(/Unknown/g)).toHaveLength(2);
      expect(host.textContent).not.toContain('(0)');
    } finally { await act(async () => root.unmount()); }
  });

  it('does not fetch tasks on mount', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.globalTasksLoading = false;
    storeState.globalTasksInitialized = false;

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
    });

    expect(storeState.fetchAllTasks).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('fetches repository groups when grouped project filter data is needed', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.viewMode = 'grouped';

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
    });

    expect(storeState.fetchRepositoryGroups).not.toHaveBeenCalled();
    expect(storeState.fetchProjects).not.toHaveBeenCalled();

    await act(async () => {
      root.render(
        React.createElement(GlobalTaskList, {
          contextId: 'local',
          filtersPopoverOpen: true,
          onFiltersPopoverOpenChange: vi.fn(),
        })
      );
      await flushMicrotasks();
    });

    expect(storeState.fetchRepositoryGroups).toHaveBeenCalledTimes(1);
    expect(storeState.fetchProjects).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('fetches flat projects when flat project filter data is needed', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
    });

    expect(storeState.fetchProjects).not.toHaveBeenCalled();
    expect(storeState.fetchRepositoryGroups).not.toHaveBeenCalled();

    await act(async () => {
      root.render(
        React.createElement(GlobalTaskList, {
          contextId: 'local',
          filtersPopoverOpen: true,
          onFiltersPopoverOpenChange: vi.fn(),
        })
      );
      await flushMicrotasks();
    });

    expect(storeState.fetchProjects).toHaveBeenCalledTimes(1);
    expect(storeState.fetchRepositoryGroups).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('does not duplicate project filter data fetches while a repository fetch is already pending', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.viewMode = 'grouped';
    storeState.repositoryGroupsLoading = true;

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(GlobalTaskList, {
          contextId: 'local',
          filtersPopoverOpen: true,
          onFiltersPopoverOpenChange: vi.fn(),
        })
      );
      await flushMicrotasks();
    });

    expect(storeState.fetchRepositoryGroups).not.toHaveBeenCalled();
    expect(storeState.fetchProjects).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('does not refetch repository groups after an empty grouped result is initialized', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.viewMode = 'grouped';

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(GlobalTaskList, {
          contextId: 'local',
          filtersPopoverOpen: true,
          onFiltersPopoverOpenChange: vi.fn(),
        })
      );
      await flushMicrotasks();
    });

    expect(storeState.fetchRepositoryGroups).toHaveBeenCalledTimes(1);

    storeState.repositoryGroupsLoading = true;
    await act(async () => {
      notifyStoreUpdate();
      await flushMicrotasks();
    });

    storeState.repositoryGroupsLoading = false;
    storeState.repositoryGroupsInitialized = true;
    storeState.repositoryGroups = [];
    await act(async () => {
      notifyStoreUpdate();
      await flushMicrotasks();
    });

    expect(storeState.fetchRepositoryGroups).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('shows five tasks first, then expands and collapses with Show more and Show less', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.globalTasks = Array.from({ length: 6 }, (_, index) => makeTask(index + 1));

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
    });

    expect(visibleSubjects(host)).toEqual(['Task 1', 'Task 2', 'Task 3', 'Task 4', 'Task 5']);
    expect(findButton(host, 'Show more')).not.toBeNull();
    expect(findButton(host, 'Show less')).toBeNull();

    await act(async () => {
      findButton(host, 'Show more')?.click();
      await flushMicrotasks();
    });

    expect(visibleSubjects(host)).toEqual([
      'Task 1',
      'Task 2',
      'Task 3',
      'Task 4',
      'Task 5',
      'Task 6',
    ]);
    expect(findButton(host, 'Show less')).not.toBeNull();

    await act(async () => {
      findButton(host, 'Show less')?.click();
      await flushMicrotasks();
    });

    expect(visibleSubjects(host)).toEqual(['Task 1', 'Task 2', 'Task 3', 'Task 4', 'Task 5']);
    expect(findButton(host, 'Show less')).toBeNull();

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('hides project labels in task cards when grouped by project', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.globalTasks = [makeTask(1), makeTask(2)];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
    });

    expect(
      Array.from(host.querySelectorAll('[data-testid="sidebar-task-item"]')).map((node) =>
        node.getAttribute('data-hide-project-name')
      )
    ).toEqual(['true', 'true']);

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('hides team headers when a project has tasks from only one team', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.globalTasks = [makeTask(1), makeTask(2)];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
    });

    expect(host.textContent).not.toContain('Team: Alpha Team');

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('keeps team headers when a project has tasks from multiple teams', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.globalTasks = [
      makeTask(1),
      makeTask(2, {
        teamName: 'beta-team',
        teamDisplayName: 'Beta Team',
      }),
    ];
    storeState.teams = [
      { teamName: 'alpha-team', displayName: 'Alpha Team' },
      { teamName: 'beta-team', displayName: 'Beta Team' },
    ];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
    });

    expect(host.textContent).toContain('Team: Alpha Team');
    expect(host.textContent).toContain('Team: Beta Team');

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('marks task cards as offline when the owning team has gone offline', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.globalTasks = [makeTask(1)];
    storeState.leadActivityByTeam = { 'alpha-team': 'offline' };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
    });

    expect(
      host.querySelector('[data-testid="sidebar-task-item"]')?.getAttribute('data-team-offline')
    ).toBe('true');

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('marks task cards as offline when the owning team has a partial launch failure', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const aliveList = vi.fn(() => Promise.resolve([]));
    setElectronApiForTest({ teams: { aliveList } });
    storeState.globalTasks = [makeTask(1)];
    storeState.teams = [
      {
        teamName: 'alpha-team',
        displayName: 'Alpha Team',
        partialLaunchFailure: true,
        teamLaunchState: 'partial_failure',
      },
    ];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(aliveList).toHaveBeenCalled();
    expect(
      host.querySelector('[data-testid="sidebar-task-item"]')?.getAttribute('data-team-offline')
    ).toBe('true');

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('searches locally renamed subjects live and ignores the obsolete subject', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.setItem('sidebarTasksGrouping', 'none');
    storeState.globalTasks = [makeTask(1)];
    taskLocalState.renamedSubjects.set('alpha-team:task-1', 'Visible New Name');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
    });

    const searchButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.getAttribute('aria-label')?.toLowerCase().includes('search')
    );
    expect(searchButton).toBeTruthy();
    await act(async () => {
      searchButton!.click();
      await flushMicrotasks();
    });

    const input = host.querySelector<HTMLInputElement>('input[type="text"]');
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(input, '  visible new NAME  ');
      input!.dispatchEvent(new Event('input', { bubbles: true }));
      await flushMicrotasks();
    });
    expect(visibleSubjects(host)).toEqual(['Visible New Name']);

    await act(async () => {
      setValue.call(input, '  Task 1  ');
      input!.dispatchEvent(new Event('input', { bubbles: true }));
      await flushMicrotasks();
    });
    expect(visibleSubjects(host)).toEqual([]);

    await act(async () => {
      setValue.call(input, '  another live name  ');
      input!.dispatchEvent(new Event('input', { bubbles: true }));
      await flushMicrotasks();
    });
    expect(visibleSubjects(host)).toEqual([]);

    await act(async () => {
      taskLocalState.renamedSubjects = new Map(taskLocalState.renamedSubjects).set(
        'alpha-team:task-1',
        'Another Live Name'
      );
      notifyStoreUpdate();
      await flushMicrotasks();
    });
    expect(visibleSubjects(host)).toEqual(['Another Live Name']);

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('marks task cards as offline when alive-list is initialized before teams are loaded', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const aliveList = vi.fn(() => Promise.resolve([]));
    setElectronApiForTest({ teams: { aliveList } });
    storeState.globalTasks = [makeTask(1)];
    storeState.teams = [];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(aliveList).toHaveBeenCalled();
    expect(
      host.querySelector('[data-testid="sidebar-task-item"]')?.getAttribute('data-team-offline')
    ).toBe('true');

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('keeps the hard visible limit when new tasks arrive after expansion', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.globalTasks = Array.from({ length: 10 }, (_, index) => makeTask(index + 1));

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
    });

    await act(async () => {
      findButton(host, 'Show more')?.click();
      await flushMicrotasks();
    });

    expect(visibleSubjects(host)).toHaveLength(10);
    expect(findButton(host, 'Show less')).not.toBeNull();

    storeState.globalTasks = [
      makeTask(0, {
        id: 'task-new',
        displayId: 'task-new',
        subject: 'Task 0',
        createdAt: '2026-04-18T11:00:00.000Z',
        updatedAt: '2026-04-18T11:00:00.000Z',
      }),
      ...Array.from({ length: 10 }, (_, index) => makeTask(index + 1)),
    ];

    await act(async () => {
      notifyStoreUpdate();
      await flushMicrotasks();
    });

    expect(visibleSubjects(host)).toHaveLength(10);
    expect(visibleSubjects(host)).toEqual([
      'Task 0',
      'Task 1',
      'Task 2',
      'Task 3',
      'Task 4',
      'Task 5',
      'Task 6',
      'Task 7',
      'Task 8',
      'Task 9',
    ]);
    expect(visibleSubjects(host)).not.toContain('Task 10');
    expect(findButton(host, 'Show more')).not.toBeNull();
    expect(findButton(host, 'Show less')).not.toBeNull();

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('does not rerender unchanged task rows when refreshed task objects keep the same visible fields', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.globalTasks = [makeTask(1), makeTask(2)];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
    });

    expect(sidebarTaskItemRenderSpy).toHaveBeenCalledTimes(2);
    sidebarTaskItemRenderSpy.mockClear();

    storeState.globalTasks = [makeTask(1), makeTask(2, { subject: 'Task 2 updated' })];
    await act(async () => {
      notifyStoreUpdate();
      await flushMicrotasks();
    });

    expect(visibleSubjects(host)).toEqual(['Task 1', 'Task 2 updated']);
    expect(sidebarTaskItemRenderSpy.mock.calls.map(([taskId]) => taskId)).toEqual(['task-2']);

    sidebarTaskItemRenderSpy.mockClear();
    storeState.globalTasks = [
      makeTask(1, {
        comments: [
          {
            id: 'comment-1',
            author: 'alice',
            text: 'note',
            createdAt: '2026-04-18T11:00:00.000Z',
            type: 'regular',
          },
        ],
      }),
      makeTask(2, { subject: 'Task 2 updated' }),
    ];
    await act(async () => {
      notifyStoreUpdate();
      await flushMicrotasks();
    });

    expect(sidebarTaskItemRenderSpy.mock.calls.map(([taskId]) => taskId)).toEqual(['task-1']);

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });

  it('renders pinned project folders before unpinned ones', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.globalTasks = [
      makeTask(1, {
        projectPath: '/workspace/newer',
        updatedAt: '2026-04-18T12:00:00.000Z',
      }),
      makeTask(2, {
        projectPath: '/workspace/older-pinned',
        updatedAt: '2026-04-18T09:00:00.000Z',
      }),
    ];
    taskLocalState.pinnedProjectKeys.add('/workspace/older-pinned');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(GlobalTaskList));
      await flushMicrotasks();
    });

    const folderLabels = Array.from(host.querySelectorAll('button'))
      .map((button) => button.textContent ?? '')
      .filter((text) => text.includes('older-pinned') || text.includes('newer'));

    expect(folderLabels[0]).toContain('older-pinned');
    expect(folderLabels[1]).toContain('newer');
    expect(visibleSubjects(host)).toEqual(['Task 2', 'Task 1']);

    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  });
});
