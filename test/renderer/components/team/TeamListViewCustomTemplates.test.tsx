import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getSavedRequest = vi.hoisted(() => vi.fn());
const getData = vi.hoisted(() => vi.fn());
const aliveList = vi.hoisted(() => vi.fn());
const stop = vi.hoisted(() => vi.fn());
const processAlive = vi.hoisted(() => vi.fn());
const preparePreview = vi.hoisted(() => vi.fn());
const saveTemplate = vi.hoisted(() => vi.fn());
const recheckSave = vi.hoisted(() => vi.fn());
const listTemplates = vi.hoisted(() => vi.fn());
const storeState = vi.hoisted(() => {
  const noop = (): void => undefined;
  return {
    teams: [
      {
        teamName: 'alpha',
        displayName: 'Alpha',
        description: 'First team',
        memberCount: 1,
        taskCount: 0,
        lastActivity: null,
        projectPath: '/opt/acme/project',
      },
      {
        teamName: 'draft',
        displayName: 'Draft',
        description: '',
        memberCount: 0,
        taskCount: 0,
        lastActivity: null,
        pendingCreate: true,
      },
    ],
    teamManagementNoticeByTeam: {} as Record<string, unknown>,
    paneLayout: {
      panes: [
        {
          id: 'test-pane',
          activeTabId: 'templates-integration-test',
          tabs: [{ id: 'templates-integration-test', type: 'teams' }],
        },
      ],
    },
    getAllPaneTabs: vi.fn(),
    openTeamsCreationPage: vi.fn(),
    closeTeamsCreationPage: noop,
    teamsLoading: false,
    teamsError: null as string | null,
    fetchTeams: noop,
    openTab: noop,
    openTeamTab: vi.fn(),
    deleteTeam: noop,
    restoreTeam: noop,
    permanentlyDeleteTeam: noop,
    projects: [],
    globalTasks: [],
    fetchAllTasks: noop,
    repositoryGroups: [],
    selectedRepositoryId: null,
    selectedWorktreeId: null,
    selectedProjectId: null,
    activeProjectId: null,
    teamsProjectNavigationIntent: null,
    branchByPath: {},
    connectionMode: 'local',
    createTeam: noop,
    launchTeam: noop,
    provisioningErrorByTeam: {},
    clearProvisioningError: noop,
    provisioningRuns: {},
    provisioningSnapshotByTeam: {},
    currentProvisioningRunIdByTeam: {},
    leadActivityByTeam: {},
    openSettingsTab: noop,
  };
});

vi.mock('@renderer/api', () => ({
  isElectronMode: () => true,
  api: {
    teams: { getSavedRequest, getData, aliveList, stop, processAlive },
    tokenUsage: {
      getBudgetStatus: async () => ({
        period: {
          key: '2026-11',
          from: '2026-11-01T00:00:00Z',
          to: '2026-12-01T00:00:00Z',
          timeZone: 'UTC',
        },
        computedAt: '2026-11-25T00:00:00Z',
        stale: false,
        degraded: false,
        notificationPolicy: { enabled: false, nativeToasts: false },
        options: [],
        targets: [],
      }),
      onBudgetStatusChanged: () => () => undefined,
    },
    customTeamTemplates: { preparePreview, saveTemplate, recheckSave, listTemplates },
  },
}));
vi.mock('@renderer/store', () => ({
  useStore: Object.assign(
    (selector?: (state: typeof storeState) => unknown) =>
      typeof selector === 'function' ? selector(storeState) : storeState,
    { getState: () => storeState }
  ),
}));
vi.mock('zustand/react/shallow', () => ({ useShallow: (selector: unknown) => selector }));
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key}|${Object.values(values).join(',')}` : key,
  }),
}));
vi.mock('@renderer/hooks/useTheme', () => ({ useTheme: () => ({ isLight: false }) }));
vi.mock('@renderer/hooks/useBranchSync', () => ({ useBranchSync: () => undefined }));
vi.mock('@renderer/analytics/productAnalytics', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, classifyAnalyticsError: () => 'unknown', recordTeamStop: vi.fn() };
});
vi.mock('@renderer/components/common/ConfirmDialog', () => ({ confirm: vi.fn() }));
vi.mock('@features/recent-projects/renderer', () => ({
  recordRecentProjectOpenPaths: vi.fn(),
}));
vi.mock('@features/external-agent-connection/renderer', () => ({
  ExternalAgentPromptAction: () => null,
}));
vi.mock('@renderer/components/team/dialogs/teamRelaunchFlow', () => ({
  executeTeamRelaunch: vi.fn(),
}));
vi.mock('@renderer/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? React.createElement('div', null, children) : null,
  DialogContent: ({
    children,
    // Stripped before the rest-spread so the dialog-only prop never reaches the
    // DOM element as an unknown attribute.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- retaining the destructuring is the prop-safety behavior under test
    closeDisabled: _closeDisabled,
    ...props
  }: {
    children: React.ReactNode;
    closeDisabled?: boolean;
    [key: string]: unknown;
  }) => React.createElement('div', { role: 'dialog', ...props }, children),
  DialogDescription: ({ children }: { children: React.ReactNode }) =>
    React.createElement('p', null, children),
  DialogFooter: ({ children }: { children: React.ReactNode }) =>
    React.createElement('footer', null, children),
  DialogHeader: ({ children }: { children: React.ReactNode }) =>
    React.createElement('header', null, children),
  DialogTitle: ({ children }: { children: React.ReactNode }) =>
    React.createElement('h2', null, children),
}));

vi.mock('@renderer/components/team/dialogs/CreateTeamDialog', () => ({
  CreateTeamDialog: ({ existingTeamNames }: { existingTeamNames: string[] }) => (
    <output data-testid="team-list-create-names">{existingTeamNames.join('|')}</output>
  ),
}));

import { useOrganizationCreateTeamDialog } from '@features/organizations/renderer/hooks/useOrganizationCreateTeamDialog';
import { TeamListView } from '@renderer/components/team/TeamListView';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

const preview = {
  sourceTeamName: 'alpha',
  name: 'Alpha',
  teamPrompt: 'Lead the work.',
  members: [{ name: 'ann', role: 'Developer' }],
  warnings: [{ code: 'noRecordedRoster' as const }],
  canonicalContent: 'canonical',
  previewToken: 'token-1',
};

function buttonByLabel(label: string, scope: ParentNode = host): HTMLButtonElement {
  const found = Array.from(scope.querySelectorAll('button')).find(
    (candidate) => candidate.getAttribute('aria-label') === label
  );
  if (!found) throw new Error(`button not found: ${label}\n${scope.textContent}`);
  return found;
}

function buttonByText(label: string, scope: ParentNode = host): HTMLButtonElement {
  const found = Array.from(scope.querySelectorAll('button')).find((candidate) =>
    candidate.textContent?.includes(label)
  );
  if (!found) throw new Error(`button not found: ${label}\n${scope.textContent}`);
  return found;
}

/** The alpha row card (a config-only card has no Copy action). */
function alphaCard(): Element {
  const cards = Array.from(host.querySelectorAll('[role="button"]'));
  const card = cards.find((candidate) => candidate.textContent?.includes('Alpha'));
  if (!card) throw new Error(`alpha card not found\n${host.textContent}`);
  return card;
}

async function renderView(): Promise<void> {
  await act(async () => {
    root.render(<TeamListView tabId="templates-integration-test" isActive />);
    await Promise.resolve();
  });
}

/** Resolves every lazy dialog chunk inside act. */
async function flush(): Promise<void> {
  await act(async () => {
    await Promise.all([
      import('@features/custom-team-templates/renderer/ui/SaveAsTemplateDialog'),
      import('@features/custom-team-templates/renderer/ui/MyTemplatesDialog'),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  getSavedRequest.mockReset();
  getData.mockReset();
  aliveList.mockReset();
  stop.mockReset();
  processAlive.mockReset();
  preparePreview.mockReset();
  saveTemplate.mockReset();
  recheckSave.mockReset();
  listTemplates.mockReset();
  aliveList.mockResolvedValue([]);
  stop.mockResolvedValue(undefined);
  processAlive.mockResolvedValue(false);
  getSavedRequest.mockResolvedValue({
    runtimeSelectionVersion: 1,
    description: 'First team',
    cwd: '/opt/acme/project',
    prompt: 'Lead the work.',
    members: [{ name: 'ann' }],
  });
  getData.mockResolvedValue({ config: {}, members: [] });
  preparePreview.mockResolvedValue({ status: 'previewReady', preview });
  saveTemplate.mockResolvedValue({
    status: 'created',
    template: {
      templateId: 'template-1',
      name: 'Alpha',
      schemaVersion: 1,
      teamPrompt: 'Lead the work.',
      members: preview.members,
    },
  });
  listTemplates.mockResolvedValue({ status: 'empty' });
  storeState.getAllPaneTabs.mockReset();
  storeState.getAllPaneTabs.mockReturnValue(
    storeState.paneLayout.panes.flatMap((pane) => pane.tabs)
  );
  storeState.openTeamsCreationPage.mockReset();
  storeState.openTeamTab = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it('reserves the original name after an imported team acquires a Host selection key', async () => {
  const originalTeams = storeState.teams;
  const pane = storeState.paneLayout.panes[0]!;
  const originalTabs = pane.tabs;
  const legacy = originalTeams[0]!;
  const imported = {
    ...legacy,
    teamName: 'host-team:imported-alpha',
    budgetTeamName: 'alpha',
    displayName: 'Alpha renamed',
  };
  storeState.teams = [imported, originalTeams[1]!];
  pane.tabs = [Object.assign({}, originalTabs[0], { teamsCreationPage: true })];
  function OrganizationCreateNames() {
    const { existingTeamNames } = useOrganizationCreateTeamDialog();
    return <output data-testid="organization-create-names">{existingTeamNames.join('|')}</output>;
  }
  try {
    await act(async () => {
      root.render(
        <>
          <TeamListView tabId="templates-integration-test" isActive />
          <OrganizationCreateNames />
        </>
      );
    });
    await flush();
    expect(host.querySelector('[data-testid="team-list-create-names"]')?.textContent).toBe(
      'alpha|draft'
    );
    expect(host.querySelector('[data-testid="organization-create-names"]')?.textContent).toBe(
      'alpha|draft'
    );
  } finally {
    storeState.teams = originalTeams;
    pane.tabs = originalTabs;
  }
});

describe('TeamListView custom team template actions', () => {
  it('renders Save as Template beside Copy team without changing Copy team behavior', async () => {
    await renderView();
    const card = alphaCard();
    const labels = Array.from(card.querySelectorAll('button')).map((button) =>
      button.getAttribute('aria-label')
    );
    expect(labels).toContain('list.actions.copyTeam');
    expect(labels).toContain('customTemplates.actions.saveAsTemplate');
    expect(labels.indexOf('customTemplates.actions.saveAsTemplate')).toBeGreaterThan(
      labels.indexOf('list.actions.copyTeam')
    );

    // Save as Template prepares a preview and never triggers the copy flow.
    await act(async () => {
      buttonByLabel('customTemplates.actions.saveAsTemplate', card).click();
      await Promise.resolve();
    });
    await flush();
    expect(preparePreview).toHaveBeenCalledWith({
      sourceTeamName: 'alpha',
      name: 'Alpha',
      description: '',
    });
    expect(getSavedRequest).not.toHaveBeenCalled();
    expect(storeState.openTeamsCreationPage).not.toHaveBeenCalled();
    expect(storeState.openTeamTab).not.toHaveBeenCalled();

    await act(async () => buttonByText('actions.close').click());
    expect(host.querySelector('[role="dialog"]')).toBeNull();

    // Copy team reads the saved request and seeds the shared creation page.
    await act(async () => {
      buttonByLabel('list.actions.copyTeam', card).click();
      await Promise.resolve();
    });
    await flush();
    expect(getSavedRequest).toHaveBeenCalledWith('alpha');
    expect(storeState.openTeamsCreationPage).toHaveBeenCalledTimes(1);
    expect(storeState.openTeamsCreationPage).toHaveBeenCalledWith(
      {
        copyData: expect.objectContaining({
          teamName: 'alpha-1',
          runtimeSelectionVersion: 1,
          description: 'First team',
          cwd: '/opt/acme/project',
          prompt: 'Lead the work.',
          members: [expect.objectContaining({ name: 'ann' })],
        }),
      },
      true
    );
    expect(preparePreview).toHaveBeenCalledTimes(1);
    expect(saveTemplate).not.toHaveBeenCalled();
    expect(storeState.openTeamTab).not.toHaveBeenCalled();
  });

  it('copies the selected Host label while preserving its opaque read target', async () => {
    const originalTeams = storeState.teams;
    const key = 'host-team:copy-source';
    const row = originalTeams[0]!;
    storeState.teams = [
      { ...row, teamName: key },
      { ...row, teamName: 'host-team:copy-other', displayName: 'Alpha-1' },
      { ...row, teamName: 'alpha-2', displayName: 'Unrelated legacy label' },
      { ...row, teamName: 'host-team:empty-label', displayName: '' },
    ];
    const request = {
      runtimeSelectionVersion: 1,
      description: 'Source description',
      cwd: '/opt/source/project',
      prompt: 'Source prompt',
      providerId: 'opencode',
      model: 'TEST-source-model',
    };
    getSavedRequest.mockResolvedValueOnce({ ...request, members: [{ name: 'ann' }] });
    try {
      await renderView();
      const card = host.querySelector('[data-team-name="' + key + '"]');
      expect(card).not.toBeNull();
      await act(async () => buttonByLabel('list.actions.copyTeam', card!).click());
      await flush();
      expect(getSavedRequest).toHaveBeenCalledExactlyOnceWith(key);
      expect(getData).not.toHaveBeenCalled();
      expect(storeState.openTeamsCreationPage).toHaveBeenCalledExactlyOnceWith(
        {
          copyData: expect.objectContaining({
            ...request,
            teamName: 'alpha-3',
            members: [expect.objectContaining({ name: 'ann' })],
          }),
        },
        true
      );
    } finally {
      storeState.teams = originalTeams;
    }
  });

  it.each(['missing', 'empty', 'sanitized-empty'])(
    'refuses a Host copy with an unavailable original source label: %s',
    async (kind) => {
      const originalTeams = storeState.teams;
      const key = 'host-team:copy-source';
      const source = { ...originalTeams[0]!, teamName: key };
      storeState.teams = [source, ...originalTeams.slice(1)];
      try {
        await renderView();
        const card = host.querySelector('[data-team-name="' + key + '"]');
        expect(card).not.toBeNull();
        if (kind === 'missing') storeState.teams.shift();
        else source.displayName = kind === 'empty' ? ' ' : '---';
        await act(async () => buttonByLabel('list.actions.copyTeam', card!).click());
        await flush();
        expect(getSavedRequest).not.toHaveBeenCalled();
        expect(getData).not.toHaveBeenCalled();
        expect(storeState.openTeamsCreationPage).not.toHaveBeenCalled();
      } finally {
        storeState.teams = originalTeams;
      }
    }
  );

  it('keeps Save as Template available for config-only teams without offering Copy', async () => {
    await renderView();
    const draftCard = Array.from(host.querySelectorAll('[role="button"]')).find((candidate) =>
      candidate.textContent?.includes('Draft')
    );
    if (!draftCard) throw new Error('draft card not found');
    const labels = Array.from(draftCard.querySelectorAll('button')).map((button) =>
      button.getAttribute('aria-label')
    );
    expect(labels).not.toContain('list.actions.copyTeam');
    expect(labels).toContain('customTemplates.actions.saveAsTemplate');
    await act(async () => {
      buttonByLabel('customTemplates.actions.saveAsTemplate', draftCard).click();
      await Promise.resolve();
    });
    await flush();
    expect(preparePreview).toHaveBeenCalledWith({
      sourceTeamName: 'draft',
      name: 'Draft',
      description: '',
    });
    expect(storeState.openTeamTab).not.toHaveBeenCalled();
  });

  it('keeps row navigation out of the save dialog it opened', async () => {
    await renderView();
    const card = alphaCard();

    await act(async () => {
      buttonByLabel('customTemplates.actions.saveAsTemplate', card).click();
      await Promise.resolve();
    });
    await flush();
    expect(storeState.openTeamTab).not.toHaveBeenCalled();

    // The dialog is portaled for layout but stays a React descendant of the row,
    // so inner clicks and Enter/Space presses must not reach the row handler.
    const nameField = host.querySelector('#custom-template-name');
    expect(nameField).not.toBeNull();
    act(() => {
      nameField?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      nameField?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      nameField?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(storeState.openTeamTab).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    // A real row click still opens the team, so the guard is not swallowing it.
    act(() => {
      card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(storeState.openTeamTab).toHaveBeenCalledWith('alpha', '/opt/acme/project');
  });

  it('opens the Templates dialog from the list header', async () => {
    await renderView();
    const headerButton = buttonByText('customTemplates.actions.templates');
    expect(listTemplates).not.toHaveBeenCalled();
    await act(async () => {
      headerButton.click();
      await Promise.resolve();
    });
    await flush();
    expect(listTemplates).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('customTemplates.library.title');
    expect(preparePreview).not.toHaveBeenCalled();
  });
});

describe('TeamListView Stop refresh', () => {
  it.each([
    {
      case: 'a new live run after successful Stop',
      failStop: false,
      probe: false,
      refreshed: ['alpha'],
      status: 'running',
    },
    {
      case: 'a new live run after a lost Stop response',
      failStop: true,
      probe: false,
      refreshed: ['alpha'],
      status: 'running',
    },
    {
      case: 'a confirmed stopped team',
      failStop: false,
      probe: false,
      refreshed: [],
      status: 'offline',
    },
    {
      case: 'an unavailable refresh after successful Stop',
      failStop: false,
      probe: false,
      refreshed: null,
      status: 'unknown',
    },
    {
      case: 'a failed Stop with a live team',
      failStop: true,
      probe: true,
      refreshed: ['alpha'],
      status: 'running',
    },
    {
      case: 'an unconfirmed Stop with unavailable reads',
      failStop: true,
      probe: null,
      refreshed: null,
      status: 'unknown',
    },
  ])(
    'preserves refreshed state and actions for $case',
    async ({ failStop, probe, refreshed, status }) => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      let settleStop!: () => void;
      stop.mockImplementationOnce(
        () =>
          new Promise<void>((resolve, reject) => {
            settleStop = () =>
              failStop ? reject(new Error('TEST Stop response lost')) : resolve();
          })
      );
      aliveList.mockResolvedValue(['alpha']);
      await renderView();
      const readsBeforeStop = aliveList.mock.calls.length;
      expect(alphaCard().textContent).toContain('list.status.running');
      expect(buttonByLabel('list.actions.stopTeam', alphaCard()).disabled).toBe(false);

      await act(async () => {
        buttonByLabel('list.actions.stopTeam', alphaCard()).click();
        await Promise.resolve();
      });
      expect(stop).toHaveBeenCalledExactlyOnceWith('alpha');
      expect(aliveList).toHaveBeenCalledTimes(readsBeforeStop);
      const stopping = buttonByLabel('list.actions.stopping', alphaCard());
      expect(stopping.disabled).toBe(true);
      act(() => stopping.click());
      expect(stop).toHaveBeenCalledTimes(1);

      if (probe === null) processAlive.mockRejectedValue(new Error('TEST probe unavailable'));
      else processAlive.mockResolvedValue(probe);
      if (refreshed === null) aliveList.mockRejectedValue(new Error('TEST alive list unavailable'));
      else aliveList.mockResolvedValue(refreshed);
      await act(async () => {
        settleStop();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(stop).toHaveBeenCalledExactlyOnceWith('alpha');
      expect(processAlive).toHaveBeenCalledTimes(failStop ? 1 : 0);
      expect(aliveList).toHaveBeenCalledTimes(readsBeforeStop + 1);
      const card = alphaCard();
      expect(card.textContent).toContain(
        status === 'unknown' ? 'list.aggregate.unknown' : `list.status.${status}`
      );
      const labels = Array.from(card.querySelectorAll('button')).map((button) =>
        button.getAttribute('aria-label')
      );
      expect(labels.includes('list.actions.stopTeam')).toBe(status === 'running');
      expect(labels.includes('list.actions.launchTeam')).toBe(status === 'offline');
      expect(labels).not.toContain('list.actions.stopping');
      if (status === 'running')
        expect(buttonByLabel('list.actions.stopTeam', card).disabled).toBe(false);
      if (status === 'offline')
        expect(buttonByLabel('list.actions.launchTeam', card).disabled).toBe(false);
      expect(storeState.openTeamTab).not.toHaveBeenCalled();
      expect(errors).toHaveBeenCalledTimes(failStop ? (probe === null ? 2 : 1) : 0);
    }
  );
});
