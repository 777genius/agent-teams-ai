import React, { act, useContext } from 'react';
import { createRoot } from 'react-dom/client';

import { RuntimeProviderAccountContext } from '@features/runtime-provider-management/renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  OpenCodeSourceDirectoryProvider,
  useOpenCodeSourceDirectory,
} from './OpenCodeSourceDirectoryProvider';

const storeState = vi.hoisted(() => ({
  current: {
    openCodeRuntimeStatus: {
      installed: true,
      state: 'ready',
      version: '1.17.18',
      binaryPath: '/opt/opencode',
    } as { installed: boolean; state: string; version: string; binaryPath: string } | null,
    openCodeRuntimeStatusLoading: false,
    openCodeRuntimeError: null,
    fetchOpenCodeRuntimeStatus: vi.fn().mockResolvedValue(undefined),
    cliStatus: null,
    cliStatusLoading: false,
  },
}));

const scopedGetStatus = vi.hoisted(() => vi.fn());
vi.mock('@renderer/api', () => ({ api: { openCodeRuntime: { getStatus: scopedGetStatus } } }));

const quickConnect = vi.hoisted(() =>
  vi.fn(() => ({
    entries: [],
    loading: false,
    loaded: false,
    authoritativeLoaded: false,
    authoritativePending: true,
    error: null,
    refresh: vi.fn(),
  }))
);

vi.mock('@renderer/store', () => ({
  useStore: (selector: (state: unknown) => unknown) => selector(storeState.current),
}));
vi.mock(
  '@features/runtime-provider-management/renderer/hooks/useRuntimeProviderQuickConnect',
  () => ({
    useRuntimeProviderQuickConnect: quickConnect,
  })
);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  quickConnect.mockClear();
  scopedGetStatus.mockReset();
  storeState.current.openCodeRuntimeStatus = {
    installed: true,
    state: 'ready',
    version: '1.17.18',
    binaryPath: '/opt/opencode',
  };
  storeState.current.fetchOpenCodeRuntimeStatus.mockClear();
});

describe('OpenCodeSourceDirectoryProvider', () => {
  it.each(['TEST-managed-connected', 'TEST-native-connected'])(
    'opens the exact selected account directory despite an unavailable unscoped status: %s',
    async (connectionContextToken) => {
      storeState.current.openCodeRuntimeStatus = null;
      scopedGetStatus.mockResolvedValue({
        installed: true,
        state: 'ready',
        source: 'captured-host',
        version: '1.17.18',
        sourceRevision: connectionContextToken,
      });
      const root = createRoot(document.createElement('div'));
      try {
        await act(async () =>
          root.render(
            <OpenCodeSourceDirectoryProvider
              enabled
              projectPath="/TEST/both-accounts"
              connectionContextToken={connectionContextToken}
            >
              <span />
            </OpenCodeSourceDirectoryProvider>
          )
        );
        expect(scopedGetStatus).toHaveBeenCalledExactlyOnceWith({
          projectPath: '/TEST/both-accounts',
          connectionContextToken,
        });
        expect(storeState.current.fetchOpenCodeRuntimeStatus).not.toHaveBeenCalled();
        expect(quickConnect).toHaveBeenLastCalledWith({
          enabled: true,
          projectPath: '/TEST/both-accounts',
          connectionContextToken,
          runtimeRevision: JSON.stringify(['ready', '1.17.18', null, connectionContextToken]),
        });
      } finally {
        await act(async () => root.unmount());
      }
    }
  );

  it('preserves an inherited account token for descendant model selectors', async () => {
    storeState.current.openCodeRuntimeStatus = null;
    scopedGetStatus.mockResolvedValue({
      installed: true,
      state: 'ready',
      source: 'captured-host',
      version: '1.17.18',
    });
    const host = document.createElement('div');
    const root = createRoot(host);
    const ReadToken = () => <span>{useContext(RuntimeProviderAccountContext)}</span>;
    try {
      await act(async () =>
        root.render(
          <RuntimeProviderAccountContext.Provider value="TEST-inherited">
            <OpenCodeSourceDirectoryProvider enabled projectPath="/TEST/inherited">
              <ReadToken />
            </OpenCodeSourceDirectoryProvider>
          </RuntimeProviderAccountContext.Provider>
        )
      );
      expect(host.textContent).toBe('TEST-inherited');
      expect(scopedGetStatus).toHaveBeenCalledExactlyOnceWith({
        projectPath: '/TEST/inherited',
        connectionContextToken: 'TEST-inherited',
      });
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('retains deferred discovery only while current-scope selector consumers remain mounted', async () => {
    const Demand = ({ path }: { path: string }) => {
      useOpenCodeSourceDirectory(path, true);
      return null;
    };
    const root = createRoot(document.createElement('div'));
    const render = (path: string, consumers: number, enabled = true) =>
      root.render(
        <OpenCodeSourceDirectoryProvider enabled={enabled} deferDiscovery projectPath={path}>
          {Array.from({ length: consumers }, (_, index) => (
            <Demand key={index} path={path} />
          ))}
        </OpenCodeSourceDirectoryProvider>
      );
    const expectEnabled = (enabled: boolean, path: string) =>
      expect(quickConnect).toHaveBeenLastCalledWith({
        enabled,
        projectPath: path,
        runtimeRevision: JSON.stringify(['ready', '1.17.18', '/opt/opencode']),
      });
    try {
      await act(async () => {
        render('/TEST/project-A', 0);
      });
      expectEnabled(false, '/TEST/project-A');
      await act(async () => {
        render('/TEST/project-A', 2);
      });
      expectEnabled(true, '/TEST/project-A');
      await act(async () => {
        render('/TEST/project-A', 1);
      });
      expectEnabled(true, '/TEST/project-A');
      await act(async () => {
        render('/TEST/project-B', 0);
      });
      expectEnabled(false, '/TEST/project-B');
      await act(async () => {
        render('/TEST/project-A', 0);
      });
      expectEnabled(false, '/TEST/project-A');
      await act(async () => {
        render('/TEST/project-A', 1);
      });
      expectEnabled(true, '/TEST/project-A');
      await act(async () => {
        render('/TEST/project-A', 0, false);
      });
      await act(async () => {
        render('/TEST/project-A', 0);
      });
      expectEnabled(false, '/TEST/project-A');
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('does not start directory discovery for a missing runtime', async () => {
    storeState.current.openCodeRuntimeStatus = null;
    const root = createRoot(document.createElement('div'));
    try {
      await act(async () => {
        root.render(
          <OpenCodeSourceDirectoryProvider enabled projectPath="/workspace/project">
            <span>Dialog</span>
          </OpenCodeSourceDirectoryProvider>
        );
      });
      expect(quickConnect).toHaveBeenLastCalledWith({
        enabled: false,
        projectPath: '/workspace/project',
        runtimeRevision: null,
      });
      expect(storeState.current.fetchOpenCodeRuntimeStatus).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('starts global source discovery on open before a project is selected', async () => {
    const root = createRoot(document.createElement('div'));
    try {
      await act(async () => {
        root.render(
          <OpenCodeSourceDirectoryProvider enabled projectPath={null}>
            <span>Dialog</span>
          </OpenCodeSourceDirectoryProvider>
        );
      });
      expect(quickConnect).toHaveBeenLastCalledWith({
        enabled: true,
        projectPath: null,
        runtimeRevision: JSON.stringify(['ready', '1.17.18', '/opt/opencode']),
      });
      await act(async () => {
        root.render(
          <OpenCodeSourceDirectoryProvider enabled projectPath="/workspace/selected-project">
            <span>Dialog</span>
          </OpenCodeSourceDirectoryProvider>
        );
      });
      expect(quickConnect).toHaveBeenLastCalledWith({
        enabled: true,
        projectPath: '/workspace/selected-project',
        runtimeRevision: JSON.stringify(['ready', '1.17.18', '/opt/opencode']),
      });
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('subscribes once to a lightweight directory read for the exact project', async () => {
    const root = createRoot(document.createElement('div'));
    try {
      await act(async () => {
        root.render(
          <OpenCodeSourceDirectoryProvider enabled projectPath="/workspace/test-project">
            <span>Dialog</span>
          </OpenCodeSourceDirectoryProvider>
        );
      });
      expect(quickConnect).toHaveBeenCalledWith({
        enabled: true,
        projectPath: '/workspace/test-project',
        runtimeRevision: JSON.stringify(['ready', '1.17.18', '/opt/opencode']),
      });

      await act(async () => {
        root.render(
          <OpenCodeSourceDirectoryProvider enabled={false} projectPath="/workspace/test-project">
            <span>Dialog</span>
          </OpenCodeSourceDirectoryProvider>
        );
      });
      expect(quickConnect).toHaveBeenLastCalledWith({
        enabled: false,
        projectPath: '/workspace/test-project',
        runtimeRevision: JSON.stringify(['ready', '1.17.18', '/opt/opencode']),
      });
    } finally {
      await act(async () => root.unmount());
    }
  });
});
