// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import {
  invalidateContextScopedRequestEpoch,
  resetContextScopedRequestEpochForTests,
} from '@renderer/store/utils/contextScopedRequestEpoch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HostRuntimeSetupNotice } from './HostRuntimeSetupNotice';

import type { BackendConnectionSnapshot } from '@features/agent-backend/contracts';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  open: vi.fn(),
  restart: vi.fn(),
  context: { activeContextId: 'local', isContextSwitching: false },
}));
vi.mock('@renderer/store', () => ({
  useStore: (select: (state: typeof mocks.context) => unknown) => select(mocks.context),
}));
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
    resetContextScopedRequestEpochForTests();
    mocks.context.activeContextId = 'local';
    mocks.context.isContextSwitching = false;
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
    expect(host.textContent).toContain('install the latest version of the app');
    expect(host.textContent).toContain('Your teams are not affected');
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
    expect(host.textContent).toContain('Restart the app to try again');
    await act(async () => host.querySelector('button')!.click());
    expect(mocks.restart).toHaveBeenCalledTimes(1);
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('explains the required account restoration before retrying a changed saved setup', async () => {
    mocks.read.mockResolvedValue({
      state: 'hold',
      bindings: [],
      unavailableReason: 'account-settings-changed',
    });
    await render('changed');
    expect(host.textContent).toContain('Sign back in with the accounts you used before');
    expect(host.textContent).toContain('Your teams are not affected');
    await act(async () => host.querySelector('button')!.click());
    expect(mocks.restart).toHaveBeenCalledTimes(1);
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
  it('retries a context-invalidated read when the context switch settles without polling', async () => {
    const old = Promise.withResolvers<BackendConnectionSnapshot>();
    mocks.read.mockReturnValueOnce(old.promise).mockResolvedValue({
      state: 'hold',
      bindings: [],
      unavailableReason: 'initialization-failed',
    });
    await render('application-startup');
    mocks.context.isContextSwitching = true;
    await act(async () => invalidateContextScopedRequestEpoch());
    await render('application-startup');
    await act(async () => old.reject(new Error('Context changed')));
    expect(mocks.read).toHaveBeenCalledTimes(1);
    mocks.context.activeContextId = 'remote';
    mocks.context.isContextSwitching = false;
    await render('application-startup');
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('Restart the app to try again');
  });

  it('drops a result invalidated before its effect cleanup runs', async () => {
    const old = Promise.withResolvers<BackendConnectionSnapshot>();
    mocks.read.mockReturnValueOnce(old.promise).mockResolvedValue({ state: 'ready', bindings: [] });
    await render('application-startup');
    await act(async () => {
      invalidateContextScopedRequestEpoch();
      old.resolve({ state: 'hold', bindings: [], unavailableReason: 'node-missing' });
    });
    expect(host.textContent).toBe('');
    expect(mocks.read).toHaveBeenCalledTimes(2);
  });
  it('does not show an observed setup error from a previous context', async () => {
    mocks.read.mockResolvedValueOnce({
      state: 'hold',
      bindings: [],
      unavailableReason: 'node-missing',
    });
    await render('application-startup');
    expect(host.textContent).toContain('install the latest version of the app');

    const pending = Promise.withResolvers<BackendConnectionSnapshot>();
    mocks.read.mockReturnValueOnce(pending.promise);
    mocks.context.activeContextId = 'remote';
    await render('application-startup');
    expect(host.textContent).toBe('');

    await act(async () => pending.resolve({ state: 'ready', bindings: [] }));
    expect(host.textContent).toBe('');
  });
});
