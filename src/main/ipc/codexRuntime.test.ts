import { CODEX_RUNTIME_INSTALL } from '@features/codex-runtime-installer/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { registerCodexRuntimeHandlers } from './codexRuntime';

import type {
  CapturedCodexInstallRequest,
  CodexRuntimeInstallRequest,
} from '@features/codex-runtime-installer/main';
import type { CapturedCodexResolver } from '@main/services/infrastructure/codexAppServer/CodexBinaryResolver';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';

const state = vi.hoisted(() => ({
  kind: 'package-only' as 'legacy' | 'captured' | 'package-only',
  current: true,
  sourceError: false,
  missingSources: false,
  capturedSources: vi.fn(),
  install: vi.fn(async (request?: CodexRuntimeInstallRequest) => {
    if (request && 'sources' in request) await request.sources;
    return { installed: true };
  }),
  resolver: { fingerprint: 'TEST-original-resolver' } as CapturedCodexResolver,
}));
vi.mock('@features/codex-runtime-installer/main', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@features/codex-runtime-installer/main')>()),
  createCodexRuntimeInstallerFeature: () => ({ install: state.install }),
}));
vi.mock('@main/services/infrastructure/codexAppServer/CodexBinaryResolver', () => ({
  CodexBinaryResolver: {
    captureSelection: (current: () => boolean) => {
      if (!current()) throw new Error('TEST sender context changed');
      return state.resolver;
    },
  },
}));
vi.mock('./agentBackend', () => ({
  captureDesktopRuntimeInstallation: async () => ({
    kind: state.kind,
    isCurrent: () => state.current,
  }),
  captureDesktopRuntimeSources: (
    _event: unknown,
    _runtime: unknown,
    guard: (current: () => boolean) => void
  ) => {
    state.capturedSources();
    guard(() => state.current);
    if (state.missingSources) return undefined;
    return state.sourceError
      ? Promise.reject(new Error('TEST captured source failed'))
      : Promise.resolve({});
  },
}));

beforeEach(() => {
  state.kind = 'package-only';
  state.current = true;
  state.sourceError = false;
  state.missingSources = false;
  state.capturedSources.mockClear();
  state.install.mockClear();
});
function invokeInstall() {
  const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>();
  registerCodexRuntimeHandlers({
    handle: (name: string, handler: (event: IpcMainInvokeEvent) => unknown) =>
      handlers.set(name, handler),
  } as unknown as IpcMain);
  return handlers.get(CODEX_RUNTIME_INSTALL)!({} as IpcMainInvokeEvent);
}

describe('Codex runtime installation admission', () => {
  it('uses package-only authority for an absent Host source without capturing a replacement source', async () => {
    await expect(invokeInstall()).resolves.toEqual({ success: true, data: { installed: true } });
    expect(state.install).toHaveBeenCalledWith({ kind: 'package-only', resolver: state.resolver });
    expect(state.capturedSources).not.toHaveBeenCalled();
  });
  it('retains the explicit Legacy route', async () => {
    state.kind = 'legacy';
    await expect(invokeInstall()).resolves.toMatchObject({ success: true });
    expect(state.install).toHaveBeenCalledWith();
    expect(state.capturedSources).not.toHaveBeenCalled();
  });
  it('rejects a changed package-only sender before acquisition', async () => {
    state.current = false;
    await expect(invokeInstall()).resolves.toMatchObject({ success: false });
    expect(state.install).not.toHaveBeenCalled();
  });
  it.each(['rejected', 'missing'] as const)(
    'never falls back when the original captured source is %s',
    async (failure) => {
      state.kind = 'captured';
      state.sourceError = failure === 'rejected';
      state.missingSources = failure === 'missing';
      await expect(invokeInstall()).resolves.toMatchObject({ success: false });
      expect(state.capturedSources).toHaveBeenCalledTimes(1);
      if (failure === 'missing') expect(state.install).not.toHaveBeenCalled();
      else {
        expect(state.install).toHaveBeenCalledTimes(1);
        const request = state.install.mock.calls[0][0] as CapturedCodexInstallRequest;
        expect(request.resolver).toBe(state.resolver);
        expect('sources' in request).toBe(true);
      }
    }
  );
});
