// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { captureRuntimeInstallation } from '../../../src/main/composition/captureRuntimeInstallation';

describe('Main runtime package acquisition scope', () => {
  it('authenticates before mode/source access and rechecks the captured generation after await', async () => {
    const runtimeInstallationMode = vi.fn(async () => 'package-only' as const);
    const captureRuntimeSources = vi.fn(async () => {
      throw new Error('no source');
    });
    const feature = { runtimeInstallationMode, captureRuntimeSources, captureOpenCodeReadAccount: vi.fn(), initializeFirstSelection: vi.fn() };
    const context = { contextId: 'local', isCurrent: () => true };
    await expect(captureRuntimeInstallation(feature, context, null, 'opencode')).rejects.toThrow(
      'sender'
    );
    expect(runtimeInstallationMode).not.toHaveBeenCalled();
    let current = true;
    runtimeInstallationMode.mockImplementation(async () => {
      current = false;
      return 'package-only';
    });
    await expect(
      captureRuntimeInstallation(feature, context, () => current, 'opencode')
    ).rejects.toThrow('context changed');
    expect(captureRuntimeSources).not.toHaveBeenCalled();
  });

  it('retains the selected project and account without falling back to global acquisition', async () => {
    const runtimeInstallationMode = vi.fn(async () => 'package-only' as const);
    const captureRuntimeSources = vi.fn(async () => {
      throw new Error('Original account changed');
    });
    const feature = { runtimeInstallationMode, captureRuntimeSources, captureOpenCodeReadAccount: vi.fn(), initializeFirstSelection: vi.fn() };
    const context = { contextId: 'local', isCurrent: () => true };
    const options = {
      projectPath: '/tmp/TEST-project',
      connectionContextToken: 'TEST-original-account',
    };
    let current = true;
    const scope = await captureRuntimeInstallation(feature, context, () => current, 'opencode', options);
    expect(scope.kind).toBe('captured');
    if (scope.kind !== 'captured') throw new Error('Expected captured source');
    options.connectionContextToken = 'TEST-other-account';
    await expect(scope.captureSources()).rejects.toThrow('Original account changed');
    expect(captureRuntimeSources).toHaveBeenCalledExactlyOnceWith(
      'local',
      '/tmp/TEST-project',
      'opencode',
      { isCurrent: expect.any(Function) },
      'TEST-original-account'
    );
    expect(runtimeInstallationMode).not.toHaveBeenCalled();
    current = false;
    await expect(scope.captureSources()).rejects.toThrow('context changed');
    expect(captureRuntimeSources).toHaveBeenCalledTimes(1);
  });

  it('does not recover a failed configured source through package-only acquisition', async () => {
    const feature = {
      initializeFirstSelection: vi.fn(),
      captureOpenCodeReadAccount: vi.fn(),
      runtimeInstallationMode: vi.fn(async (): Promise<'captured' | 'package-only'> => 'captured'),
      captureRuntimeSources: vi.fn(async () => {
        throw new Error('Original source changed');
      }),
    };
    const scope = await captureRuntimeInstallation(
      feature,
      { contextId: 'local', isCurrent: () => true },
      () => true,
      'opencode'
    );
    expect(scope.kind).toBe('captured');
    if (scope.kind !== 'captured') throw new Error('Expected original captured source');
    await expect(scope.captureSources()).rejects.toThrow('Original source changed');
    expect(feature.runtimeInstallationMode).toHaveBeenCalledTimes(1);
  });
});

it('retains support-only admission without borrowing a configured source', async () => {
  const captureRuntimeSources = vi.fn();
  const result = await captureRuntimeInstallation(
    { runtimeInstallationMode: async () => 'support-only', captureRuntimeSources, captureOpenCodeReadAccount: vi.fn(), initializeFirstSelection: vi.fn() },
    { contextId: 'local', isCurrent: () => true },
    () => true,
    'opencode'
  );
  expect(result.kind).toBe('support-only');
  expect(captureRuntimeSources).not.toHaveBeenCalled();
});

it('offers first selection only for unscoped OpenCode and retains the original context guard', async () => {
  let current = true;
  let capturedGuard: { isCurrent(): boolean } | undefined;
  const feature = {
    runtimeInstallationMode: vi.fn(async () => 'package-only' as const),
    captureRuntimeSources: vi.fn(),
    captureOpenCodeReadAccount: vi.fn(),
    initializeFirstSelection: vi.fn(async (guard: { isCurrent(): boolean }) => {
      capturedGuard = guard;
      return guard.isCurrent();
    }),
  };
  const context = { contextId: 'local', isCurrent: () => current };
  const scope = await captureRuntimeInstallation(feature, context, () => true, 'opencode');
  if (scope.kind !== 'package-only') throw new Error('Expected package-only installation');
  expect(feature.initializeFirstSelection).not.toHaveBeenCalled();
  await expect(scope.initializeFirstSelection!()).resolves.toBe(true);
  current = false;
  expect(capturedGuard!.isCurrent()).toBe(false);
  current = true;
  const codex = await captureRuntimeInstallation(feature, context, () => true, 'codex');
  expect(codex).not.toHaveProperty('initializeFirstSelection');
  const scoped = await captureRuntimeInstallation(feature, context, () => true, 'opencode', {
    connectionContextToken: 'TEST-account',
  });
  expect(scoped.kind).toBe('captured');
  expect(scoped).not.toHaveProperty('initializeFirstSelection');
  expect(feature.initializeFirstSelection).toHaveBeenCalledTimes(1);
});
