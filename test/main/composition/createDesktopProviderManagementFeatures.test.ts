// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDesktopProviderManagementFeatures } from '../../../src/main/composition/createDesktopProviderManagementFeatures';

import type { composeGatewayProviderRuntime } from '../../../src/main/services/gateway/composeGatewayProviderRuntime';
import type { HostTeamOperation } from '@features/agent-backend/main';

const mocks = vi.hoisted(() => ({ compose: vi.fn(), http: vi.fn(), original: vi.fn() }));
vi.mock('@features/agent-backend/main', () => ({ captureHostTeamReads: vi.fn() }));
vi.mock('@features/runtime-provider-management', () => ({
  createOpenCodeInputDeclarationResolver: vi.fn(() => vi.fn()),
}));
vi.mock('@features/runtime-provider-management/main', async () => ({
  createRuntimeProviderManagementFeature: vi.fn(() => ({ loadModels: vi.fn() })),
  assertOpenCodeInlineConfigOverrideSafe: (
    await import('../../../src/features/runtime-provider-management/main/infrastructure/openCodeGlobalConfigOverrides')
  ).assertOpenCodeInlineConfigOverrideSafe,
}));
vi.mock('../../../src/main/ipc/agentBackend', () => ({
  captureDesktopAgentBackendHttpScope: mocks.http,
  captureDesktopAgentBackendOriginalReadScope: mocks.original,
  configureDesktopHostTeamOperations: vi.fn(),
  getDesktopProviderManagementPort: vi.fn(),
}));
vi.mock('@main/services/gateway/composeGatewayProviderRuntime', () => ({
  composeGatewayProviderRuntime: mocks.compose,
}));
vi.mock('@main/services/infrastructure/openCodeRuntimeResolverCache', () => ({
  getOpenCodeRuntimeResolverCacheGeneration: vi.fn(),
}));
vi.mock('@main/utils/safeWebContentsSend', () => ({ safeSendToRenderer: vi.fn() }));
vi.mock('electron', () => ({ shell: { openExternal: vi.fn() } }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.compose.mockReturnValue({
    gatewayProviderRuntime: {},
    gatewayProviderConnector: {},
    gatewayLaunchRuntime: { hostOperations: vi.fn() },
    readHostUsageAliases: async () => new Map(),
  });
});

function fixture(environment: Record<string, string> = {}) {
  let backendCurrent = true;
  let contextCurrent = true;
  const read = vi.fn(async (operation: HostTeamOperation, guard: { isCurrent(): boolean }) => {
    if (!guard.isCurrent()) throw new Error('Original backend unavailable');
    return { originalOwner: operation.ownerResourceRef, originalContext: operation.contextId };
  });
  const retained = {
    feature: { originalTeamOperations: { read } },
    isCurrent: () => backendCurrent,
  };
  const assertProfile = vi.fn(() => {
    if (!backendCurrent || !contextCurrent) throw new Error('Original context changed');
  });
  const assertOpenCodeArtifacts = vi.fn(async () => ({
    environments: [environment],
    assertCurrent: assertProfile,
  }));
  mocks.original.mockReturnValue(retained);
  mocks.http.mockReturnValue({
    contextId: 'context-A',
    isCurrent: () => contextCurrent,
    feature: { originalTeamOperations: { assertOpenCodeArtifacts } },
  });
  createDesktopProviderManagementFeatures({
    ipcMain: {} as Parameters<typeof composeGatewayProviderRuntime>[0]['ipcMain'],
    apiKeys: { save: vi.fn(), readValueById: vi.fn() },
    appDataPath: '/TEST-data',
    configuration: { runConfigurationOperation: vi.fn() },
    getMainWindow: () => null,
    getRendererUrl: () => undefined,
  });
  const ports = mocks.compose.mock.calls[0][0] as Parameters<
    typeof composeGatewayProviderRuntime
  >[0];
  const operation: HostTeamOperation = {
    ownerResourceRef: 'owner-A',
    contextId: 'context-A',
    commandId: 'command-A',
    handle: { handleId: 'handle-A' },
    method: 'runtime.read',
    payload: { memberId: 'alice', expectedGeneration: '1' },
  };
  return {
    ports,
    operation,
    read,
    assertProfile,
    assertOpenCodeArtifacts,
    switchContext() {
      contextCurrent = false;
      mocks.http.mockReturnValue({ contextId: 'context-B', isCurrent: () => true });
    },
    replaceBackend() {
      backendCurrent = false;
      mocks.original.mockReturnValue({
        feature: { originalTeamOperations: { read: vi.fn() } },
        isCurrent: () => true,
      });
    },
  };
}

describe('Original Host gateway composition authority', () => {
  it('reads the stored original owner after UI context switches and refuses a replaced backend', async () => {
    const f = fixture();
    f.switchContext();
    await expect(f.ports.readHostOperation!(f.operation)).resolves.toEqual({
      originalOwner: 'owner-A',
      originalContext: 'context-A',
    });
    expect(f.read).toHaveBeenCalledOnce();
    expect(mocks.http).not.toHaveBeenCalled();
    f.replaceBackend();
    await expect(f.ports.readHostOperation!(f.operation)).rejects.toThrow('Original Host backend');
    expect(f.read).toHaveBeenCalledOnce();
    expect(mocks.original).toHaveBeenCalledOnce();
  });

  it('retains the same interactive context guard through later publication checks', async () => {
    const f = fixture();
    const guard = await f.ports.assertHostArtifactOwner!(
      f.operation,
      '/TEST-private',
      'gateway-test'
    );
    expect(guard).toBeTypeOf('function');
    if (typeof guard !== 'function') throw new Error('Missing captured publication guard');
    guard();
    f.switchContext();
    expect(() => guard()).toThrow('Original context changed');
    expect(mocks.http).toHaveBeenCalledOnce();
    expect(f.assertOpenCodeArtifacts).toHaveBeenCalledOnce();
  });

  it.each([true, false])(
    'checks the actual captured inline provider before publishing (same=%s)',
    async (same) => {
      const f = fixture({
        OPENCODE_CONFIG_CONTENT: JSON.stringify({
          provider: {
            [same ? 'gateway-test' : 'unrelated']: {
              options: { baseURL: 'https://captured.example' },
            },
          },
        }),
      });
      const capture = f.ports.assertHostArtifactOwner!(
        f.operation,
        '/TEST-private',
        'gateway-test'
      );
      if (same) await expect(capture).rejects.toMatchObject({ code: 'config-conflict' });
      else {
        const guard = await capture;
        if (typeof guard !== 'function') throw new Error('Missing captured publication guard');
        expect(() => guard()).not.toThrow();
      }
    }
  );
});
