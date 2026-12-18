// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { expect, it, vi } from 'vitest';

import { CliInstallWarningBanner } from './CliInstallWarningBanner';

const state = vi.hoisted(() => ({
  activeContextId: 'local',
  health: vi.fn(),
  installed: true,
  dashboard: true,
  launchError: null as string | null,
  connections: { state: 'hold', bindings: [], unavailableReason: 'node-missing' } as object,
  restart: vi.fn(),
}));
vi.mock('@renderer/api', () => ({
  isElectronMode: () => true,
  api: {
    cliInstaller: { getStatus: state.health },
    agentBackend: {
      getConnections: async () => state.connections,
    },
    openExternal: vi.fn(),
    windowControls: { relaunch: state.restart },
  },
}));
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({
    t: (key: string, options?: { defaultValue: string }) => options?.defaultValue ?? key,
  }),
}));
vi.mock('@renderer/store', () => ({
  useStore: (select: (state: object) => unknown) =>
    select({
      activeContextId: state.activeContextId,
      isContextSwitching: false,
      cliStatus: {
        installed: state.installed,
        launchError: state.launchError,
        supportsSelfUpdate: false,
        binaryPath: null,
        displayName: 'Agent Teams Host',
      },
      cliStatusLoading: false,
      openDashboard: vi.fn(),
      paneLayout: {
        focusedPaneId: 'main',
        panes: [
          {
            id: 'main',
            tabs: state.dashboard ? [] : [{ id: 'team', type: 'team' }],
            activeTabId: state.dashboard ? null : 'team',
          },
        ],
      },
    }),
}));
vi.mock('zustand/react/shallow', () => ({ useShallow: (select: unknown) => select }));

it.each([
  { installed: true, dashboard: true },
  { installed: false, dashboard: false },
])('shows app repair without offering Host installation: %o', async (mode) => {
  state.connections = { state: 'hold', bindings: [], unavailableReason: 'node-missing' };
  state.launchError = null;
  state.installed = mode.installed;
  state.dashboard = mode.dashboard;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<CliInstallWarningBanner />));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'install the latest version of the app'
    );
    expect(host.querySelector('button')?.textContent).toBe('Download latest version');
    expect(host.textContent).not.toContain('Install it from the Dashboard');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it.each([true, false])(
  'shows a failed Host health check even with ready discovery, dashboard=%s',
  async (dashboard) => {
    state.activeContextId = 'local';
    state.health.mockResolvedValue({
      installed: false,
      supportsSelfUpdate: false,
      binaryPath: null,
      launchError: 'Host startup failed',
    });
    state.connections = { state: 'ready', bindings: [] };
    state.installed = false;
    state.launchError = 'Host startup failed';
    state.dashboard = dashboard;
    state.restart.mockResolvedValue(undefined);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<CliInstallWarningBanner />));
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        'Restart the app to try again'
      );
      expect(host.textContent).not.toContain('Install it from the Dashboard');
      await act(async () => host.querySelector('button')!.click());
      expect(state.restart).toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('does not reuse the previous context CLI failure after healthy Host discovery', async () => {
  state.activeContextId = 'local';
  state.connections = { state: 'ready', bindings: [] };
  state.installed = false;
  state.launchError = 'Old owner startup failed';
  state.dashboard = false;
  state.health
    .mockReset()
    .mockResolvedValueOnce({
      installed: false,
      supportsSelfUpdate: false,
      binaryPath: null,
      launchError: 'Old owner startup failed',
    })
    .mockResolvedValueOnce({ installed: true });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<CliInstallWarningBanner />));
    expect(host.textContent).toContain('Restart the app to try again');
    state.activeContextId = 'remote';
    await act(async () => root.render(<CliInstallWarningBanner />));
    expect(host.textContent).toBe('');
    expect(state.health).toHaveBeenCalledTimes(2);
    expect(state.health).toHaveBeenLastCalledWith({ providerStatusMode: 'defer' });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
