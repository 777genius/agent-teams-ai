import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ElectronAPI } from '@shared/types/api';

const mocks = vi.hoisted(() => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), send: vi.fn(), removeListener: vi.fn() },
  webUtils: { getPathForFile: vi.fn() },
}));
vi.mock('electron', () => mocks);
async function loadAPI(): Promise<ElectronAPI> {
  await import('../../src/preload/index');
  return mocks.contextBridge.exposeInMainWorld.mock.calls.find(
    ([name]) => name === 'electronAPI'
  )![1] as ElectronAPI;
}
beforeEach(() => {
  vi.resetModules();
  mocks.contextBridge.exposeInMainWorld.mockClear();
  mocks.ipcRenderer.invoke.mockReset();
});
describe('OpenCode account status preload contract', () => {
  it.each(['TEST-managed', 'TEST-native'])(
    'forwards the original project and opaque account token %s',
    async (connectionContextToken) => {
      const api = await loadAPI();
      const status = { installed: true, state: 'ready', source: 'captured-host' };
      mocks.ipcRenderer.invoke.mockResolvedValue({ success: true, data: status });
      const options = { projectPath: '/TEST/both-accounts', connectionContextToken };
      expect(await api.openCodeRuntime.getStatus(options)).toEqual(status);
      expect(mocks.ipcRenderer.invoke).toHaveBeenLastCalledWith(
        'openCodeRuntime:getStatus',
        options
      );
    }
  );
  it('preserves the unscoped status call shape for existing callers', async () => {
    const api = await loadAPI();
    mocks.ipcRenderer.invoke.mockResolvedValue({
      success: true,
      data: { installed: false, source: 'missing', state: 'idle' },
    });
    await api.openCodeRuntime.getStatus();
    expect(mocks.ipcRenderer.invoke).toHaveBeenLastCalledWith('openCodeRuntime:getStatus');
  });
});
