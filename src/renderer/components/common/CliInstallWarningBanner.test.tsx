// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { expect, it, vi } from 'vitest';

import { CliInstallWarningBanner } from './CliInstallWarningBanner';

const state = vi.hoisted(() => ({ installed: true, dashboard: true }));
vi.mock('@renderer/api', () => ({
  isElectronMode: () => true,
  api: {
    agentBackend: {
      getConnections: async () => ({
        state: 'hold',
        bindings: [],
        unavailableReason: 'node-missing',
      }),
    },
    openExternal: vi.fn(),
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
      cliStatus: {
        installed: state.installed,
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
  state.installed = mode.installed;
  state.dashboard = mode.dashboard;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<CliInstallWarningBanner />));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Reinstall the app');
    expect(host.querySelector('button')?.textContent).toBe('Download the app');
    expect(host.textContent).not.toContain('Install it from the Dashboard');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
