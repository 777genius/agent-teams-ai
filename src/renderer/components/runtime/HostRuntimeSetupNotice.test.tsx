// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HostRuntimeSetupNotice } from './HostRuntimeSetupNotice';

import type { BackendConnectionSnapshot } from '@features/agent-backend/contracts';

const mocks = vi.hoisted(() => ({ read: vi.fn(), open: vi.fn(), restart: vi.fn() }));
vi.mock('@renderer/api', () => ({
  api: {
    agentBackend: { getConnections: mocks.read },
    openExternal: mocks.open,
    windowControls: { relaunch: mocks.restart },
  },
}));
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({
    t: (_key: string, options: { defaultValue: string }) => options.defaultValue,
  }),
}));

describe('HostRuntimeSetupNotice', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.read.mockReset();
    mocks.open.mockReset();
    mocks.restart.mockReset().mockResolvedValue(undefined);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const render = (refreshKey: string) =>
    act(async () => root.render(<HostRuntimeSetupNotice refreshKey={refreshKey} />));

  it('offers app repair for missing built-in components instead of asking to install Node', async () => {
    mocks.read.mockResolvedValue({
      state: 'hold',
      bindings: [],
      unavailableReason: 'node-missing',
    });
    await render('idle');
    expect(host.textContent).toContain('Reinstall the app');
    expect(host.textContent).toContain('saved teams remain unchanged');
    expect(host.textContent).not.toMatch(/install node/i);
    await act(async () => host.querySelector('button')!.click());
    expect(mocks.open).toHaveBeenCalledWith(
      'https://github.com/777genius/agent-teams-ai/releases/latest'
    );
  });

  it('uses the existing guarded app restart for a failed startup instead of promising a provider recheck', async () => {
    mocks.read.mockResolvedValue({
      state: 'hold',
      bindings: [],
      unavailableReason: 'initialization-failed',
    });
    await render('idle');
    expect(host.textContent).toContain('Restart the app to retry');
    await act(async () => host.querySelector('button')!.click());
    expect(mocks.restart).toHaveBeenCalledTimes(1);
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('does not restore an old setup error after a newer readiness read succeeds', async () => {
    const old = Promise.withResolvers<BackendConnectionSnapshot>();
    mocks.read
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce({ state: 'ready', bindings: [] });
    await render('checking');
    await render('completed');
    await act(async () =>
      old.resolve({ state: 'hold', bindings: [], unavailableReason: 'initialization-failed' })
    );
    expect(host.textContent).toBe('');
  });
});
