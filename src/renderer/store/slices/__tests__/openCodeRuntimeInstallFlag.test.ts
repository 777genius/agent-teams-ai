import { isOpenCodeRuntimeActionBusy } from '@renderer/components/dashboard/runtimeInstallActionUi';
import {
  createCliInstallerSlice,
  createLoadingMultimodelCliStatus,
} from '@renderer/store/slices/cliInstallerSlice';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';

import type { CliInstallerSlice } from '@renderer/store/slices/cliInstallerSlice';
import type { OpenCodeRuntimeStatus } from '@shared/types';
import type { ElectronAPI } from '@shared/types/api';
import type { StateCreator } from 'zustand';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
const ready = (sourceRevision: string): OpenCodeRuntimeStatus => ({
  installed: true,
  source: 'app-managed',
  state: 'ready',
  version: '2.6.7',
  engineVersion: '2.1.4',
  v2Support: 'ready',
  sourceRevision,
});
const originalApi = window.electronAPI;
afterEach(() => {
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: originalApi });
});

describe('OpenCode runtime actions during a background status read', () => {
  it('stays actionable, runs one install for two clicks and drops the late read', async () => {
    const read = deferred<OpenCodeRuntimeStatus>();
    const install = vi.fn(async () => ready('b'.repeat(64)));
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        openCodeRuntime: {
          getStatus: vi.fn(() => read.promise),
          install,
          invalidateStatus: vi.fn(async () => undefined),
        },
        cliInstaller: {
          invalidateStatus: vi.fn(async () => undefined),
          getProviderStatus: vi.fn(async () => createLoadingMultimodelCliStatus().providers[0]),
          verifyProviderModels: vi.fn(),
        },
      } as unknown as ElectronAPI,
    });
    const store = createStore<CliInstallerSlice>()(
      createCliInstallerSlice as unknown as StateCreator<CliInstallerSlice>
    );
    store.setState({
      cliStatus: { ...createLoadingMultimodelCliStatus(), installed: true },
      openCodeRuntimeStatus: ready('a'.repeat(64)),
    });
    const busy = () => {
      const s = store.getState();
      return isOpenCodeRuntimeActionBusy(
        s.openCodeRuntimeStatus,
        s.openCodeRuntimeStatusLoading,
        s.openCodeRuntimeInstallInFlight === true
      );
    };

    const pendingRead = store.getState().fetchOpenCodeRuntimeStatus();
    expect(store.getState().openCodeRuntimeStatusLoading).toBe(true);
    expect(busy()).toBe(false);

    const first = store.getState().installOpenCodeRuntime({ generation: 'v2', supportOnly: true });
    const second = store.getState().installOpenCodeRuntime({ generation: 'v2', supportOnly: true });
    expect(store.getState().openCodeRuntimeInstallInFlight).toBe(true);
    expect(busy()).toBe(true);
    await Promise.all([first, second]);
    expect(install).toHaveBeenCalledTimes(1);
    expect(store.getState().openCodeRuntimeInstallInFlight).toBe(false);

    read.resolve(ready('c'.repeat(64)));
    await pendingRead;
    expect(store.getState().openCodeRuntimeStatus?.sourceRevision).toBe('b'.repeat(64));
  });
});

describe('provider model refresh after an OpenCode support install', () => {
  async function attemptsFor(previousRevision: string, installedRevision: string) {
    const invalidate = vi.fn(async () => undefined);
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        openCodeRuntime: {
          getStatus: vi.fn(async () => ready(installedRevision)),
          install: vi.fn(async () => ready(installedRevision)),
          invalidateStatus: vi.fn(async () => undefined),
        },
        cliInstaller: {
          invalidateStatus: invalidate,
          // No model list ever arrives, so every allowed attempt is used.
          getProviderStatus: vi.fn(async () => createLoadingMultimodelCliStatus().providers[0]),
          verifyProviderModels: vi.fn(),
        },
      } as unknown as ElectronAPI,
    });
    const store = createStore<CliInstallerSlice>()(
      createCliInstallerSlice as unknown as StateCreator<CliInstallerSlice>
    );
    store.setState({
      cliStatus: { ...createLoadingMultimodelCliStatus(), installed: true },
      openCodeRuntimeStatus: ready(previousRevision),
    });
    await store.getState().installOpenCodeRuntime({ generation: 'v2', supportOnly: true });
    return invalidate.mock.calls.length;
  }

  it('reads once when repairing the same ready source, three times for any other install', async () => {
    expect(await attemptsFor('a'.repeat(64), 'a'.repeat(64))).toBe(1);
    expect(await attemptsFor('a'.repeat(64), 'b'.repeat(64))).toBe(3);
  });
});
