import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { invalidateContextScopedRequestEpoch } from '@renderer/store/utils/contextScopedRequestEpoch';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RuntimeProviderAccountContext } from './runtimeProviderAccountContext';
import { useAccountOpenCodeRuntimeStatus } from './useAccountOpenCodeRuntimeStatus';

import type { OpenCodeRuntimeStatus } from '@shared/types/cliInstaller';

const mocks = vi.hoisted(() => ({ getStatus: vi.fn() }));
vi.mock('@renderer/api', () => ({ api: { openCodeRuntime: { getStatus: mocks.getStatus } } }));
const ready = (name: string): OpenCodeRuntimeStatus => ({
  installed: true,
  state: 'ready',
  source: 'captured-host',
  version: '2.0.0',
  sourceRevision: name,
});
let root: Root | undefined;
let host: HTMLDivElement | undefined;
let observed: ReturnType<typeof useAccountOpenCodeRuntimeStatus>;
const Probe = ({
  projectPath = '/TEST/account-status',
  enabled = true,
}: {
  token?: string;
  projectPath?: string;
  enabled?: boolean;
}) => {
  observed = useAccountOpenCodeRuntimeStatus({ projectPath, enabled });
  return null;
};
async function render(token?: string, projectPath?: string, enabled = true) {
  if (!root) {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () =>
    root!.render(
      <RuntimeProviderAccountContext.Provider value={token}>
        <Probe projectPath={projectPath} enabled={enabled} />
      </RuntimeProviderAccountContext.Provider>
    )
  );
}
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  host?.remove();
  mocks.getStatus.mockReset();
  vi.unstubAllGlobals();
});

describe('account-scoped OpenCode runtime status', () => {
  it.each(['TEST-managed-connected', 'TEST-native-connected'])(
    'checks the exact selected token when both account namespaces are connected: %s',
    async (token) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      mocks.getStatus.mockResolvedValue(ready(token));
      await render(token);
      expect(mocks.getStatus).toHaveBeenCalledExactlyOnceWith({
        projectPath: '/TEST/account-status',
        connectionContextToken: token,
      });
      expect(observed.status).toEqual(ready(token));
      expect(observed.loading).toBe(false);
      expect(observed.scoped).toBe(true);
    }
  );
  it('shares only the in-flight read between source discovery and selectors in the same account scope', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    let finish!: (status: OpenCodeRuntimeStatus) => void;
    mocks.getStatus.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    host = document.createElement('div');
    root = createRoot(host);
    await act(async () =>
      root!.render(
        <RuntimeProviderAccountContext.Provider value="TEST-shared-status">
          <Probe />
          <Probe />
        </RuntimeProviderAccountContext.Provider>
      )
    );
    expect(mocks.getStatus).toHaveBeenCalledTimes(1);
    await act(async () => finish(ready('TEST-shared-status')));
    expect(observed.status?.sourceRevision).toBe('TEST-shared-status');
    mocks.getStatus.mockResolvedValue(ready('TEST-fresh-read'));
    await act(async () => observed.refresh());
    expect(mocks.getStatus).toHaveBeenCalledTimes(2);
    expect(observed.status?.sourceRevision).toBe('TEST-fresh-read');
  });

  it('discards source, project, and connection changes across awaits', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const pending: Array<(status: OpenCodeRuntimeStatus) => void> = [];
    mocks.getStatus.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    await render('TEST-first');
    const firstRefresh = observed.refresh;
    await render('TEST-second');
    await act(async () => pending[0]!(ready('wrong-first-account')));
    expect(observed.status).toBeNull();
    await render('TEST-second', '/TEST/other-project');
    await act(async () => pending[1]!(ready('wrong-project')));
    expect(observed.status).toBeNull();
    await act(async () => invalidateContextScopedRequestEpoch());
    await act(async () => pending[2]!(ready('wrong-connection')));
    expect(observed.status).toBeNull();
    await act(async () => pending[3]!(ready('current')));
    expect(observed.status?.sourceRevision).toBe('current');
    await act(async () => firstRefresh());
    expect(mocks.getStatus).toHaveBeenCalledTimes(4);
  });
  it('does not request global status without a token or override a retained legacy scope', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    await render();
    expect(observed.scoped).toBe(false);
    expect(observed.loading).toBe(false);
    await render('TEST-retained-parent', undefined, false);
    expect(mocks.getStatus).not.toHaveBeenCalled();
    expect(observed.status).toBeNull();
  });
  it('reports a scoped failure for retry without borrowing a previous account result', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.getStatus
      .mockResolvedValueOnce(ready('TEST-old'))
      .mockRejectedValueOnce(new Error('TEST unavailable'));
    await render('TEST-old');
    await render('TEST-current');
    expect(observed.status).toMatchObject({
      installed: false,
      state: 'failed',
      error: 'TEST unavailable',
    });
    expect(observed.status).not.toHaveProperty('sourceRevision');
    mocks.getStatus.mockResolvedValue(ready('TEST-current'));
    await act(async () => observed.refresh());
    expect(observed.status?.sourceRevision).toBe('TEST-current');
    expect(observed.error).toBeNull();
  });
});
