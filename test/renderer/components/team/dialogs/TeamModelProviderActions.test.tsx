import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { TeamModelProviderActions } from '@renderer/components/team/dialogs/TeamModelProviderActions';
import { TooltipProvider } from '@renderer/components/ui/tooltip';
import { createLoadingMultimodelCliStatus } from '@renderer/store/slices/cliInstallerSlice';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CliInstallationStatus } from '@shared/types';

vi.mock('@renderer/api', () => ({ api: {}, isElectronMode: () => true }));
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@renderer/components/team/dialogs/OpenCodeSourceDirectoryProvider', () => ({
  useOpenCodeSourceDirectory: () => null,
}));
const storeState = {
  appConfig: { general: { multimodelEnabled: true } },
  cliStatus: null as CliInstallationStatus | null,
  openCodeRuntimeError: null,
  codexRuntimeError: null,
  openSettingsTab: vi.fn(),
  invalidateCliStatus: vi.fn(async () => undefined),
  fetchCliStatus: vi.fn(async () => undefined),
  fetchCliProviderStatus: vi.fn(async () => true),
  invalidateOpenCodeRuntimeStatus: vi.fn(async () => undefined),
  fetchOpenCodeRuntimeStatus: vi.fn(async () => undefined),
  invalidateCodexRuntimeStatus: vi.fn(async () => undefined),
  fetchCodexRuntimeStatus: vi.fn(async () => undefined),
};
vi.mock('@renderer/store', () => ({
  useStore: Object.assign(
    (selector: (state: typeof storeState) => unknown) => selector(storeState),
    {
      getState: () => storeState,
    }
  ),
}));

const unmounts = new Set<() => void>();
async function render(onManageProviders?: (providerId: 'codex') => void) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const unmount = () => {
    root.unmount();
    host.remove();
    unmounts.delete(unmount);
  };
  unmounts.add(unmount);
  await act(async () => {
    root.render(
      <TooltipProvider>
        <TeamModelProviderActions
          providerId="codex"
          projectPath="/TEST/project"
          {...(onManageProviders ? { onManageProviders } : {})}
        />
      </TooltipProvider>
    );
  });
  return host;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  storeState.cliStatus = createLoadingMultimodelCliStatus();
});
afterEach(async () => {
  await act(async () => {
    for (const unmount of unmounts) unmount();
  });
  vi.unstubAllGlobals();
});

describe('team model provider actions', () => {
  it('opens provider settings from Manage Providers', async () => {
    const host = await render();
    const button = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-manage-providers"]'
    );
    expect(button?.disabled).toBe(false);
    await act(async () => {
      button!.click();
    });
    expect(storeState.openSettingsTab).toHaveBeenCalledExactlyOnceWith('providers');
  });

  it('refreshes the existing provider and installer status', async () => {
    const host = await render();
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('[data-testid="team-model-selector-refresh-providers"]')!
        .click();
    });
    expect(storeState.invalidateCliStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchCliStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchOpenCodeRuntimeStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchCodexRuntimeStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchCliProviderStatus).toHaveBeenCalledWith('codex', {
      checkReason: 'manual_refresh',
    });
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('invalidates the creation check of its provider once the refresh finished', async () => {
    const onManageProviders = vi.fn();
    const host = await render(onManageProviders);
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('[data-testid="team-model-selector-refresh-providers"]')!
        .click();
    });
    expect(onManageProviders).toHaveBeenCalledExactlyOnceWith('codex');
  });
});
