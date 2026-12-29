import {
  OPENCODE_RUNTIME_GET_STATUS,
  OPENCODE_RUNTIME_INSTALL,
  OPENCODE_RUNTIME_INVALIDATE_STATUS,
} from '@preload/constants/ipcChannels';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  initializeOpenCodeRuntimeHandlers,
  registerOpenCodeRuntimeHandlers,
} from './openCodeRuntime';

import type { CapturedRuntimeSources } from '@features/agent-backend/main';
import type { OpenCodeRuntimeInstallerService } from '@main/services';
import type { OpenCodeRuntimeStatus, OpenCodeRuntimeStatusRequestOptions } from '@shared/types';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';

const selected = vi.hoisted(() => ({
  native: undefined as
    | {
        readOpenCodeRuntimeStatus?(
          options?: OpenCodeRuntimeStatusRequestOptions
        ): Promise<OpenCodeRuntimeStatus | null>;
      }
    | undefined,
  current: (() => true) as (() => boolean) | null,
  sources: undefined as CapturedRuntimeSources | undefined,
  sourceCaptures: vi.fn(),
  installationCaptures: vi.fn(),
  initializeFirstSelection: vi.fn(async () => true),
  packageOnly: false,
  supportOnly: false,
  captureError: null as Error | null,
}));
vi.mock('./agentBackend', () => ({
  getDesktopProviderStatusPort: () => selected.native,
  captureDesktopStatusRequest: () => selected.current,
  captureDesktopRuntimeSources: (...args: unknown[]) => {
    selected.sourceCaptures(...args);
    return selected.sources ? Promise.resolve(selected.sources) : undefined;
  },
  captureDesktopRuntimeInstallation: async (...args: unknown[]) => {
    selected.installationCaptures(...args);
    if (selected.supportOnly) {
      if (!selected.current?.()) throw new Error('Runtime installation sender is unavailable');
      return { kind: 'support-only', isCurrent: selected.current };
    }
    if (selected.packageOnly) {
      if (!selected.current?.()) throw new Error('Runtime installation sender is unavailable');
      return {
        kind: 'package-only',
        isCurrent: selected.current,
        initializeFirstSelection: selected.initializeFirstSelection,
      };
    }
    if (!selected.native && !selected.sources) return { kind: 'legacy' };
    return {
      kind: 'captured',
      isCurrent: selected.current,
      readAccount: async () =>
        (args[2] as { connectionContextToken?: string } | undefined)?.connectionContextToken,
      captureSources: async () => {
        selected.sourceCaptures();
        if (selected.captureError) throw selected.captureError;
        if (!selected.sources) throw new Error('Missing original source');
        return selected.sources;
      },
    };
  },
}));
afterEach(() => {
  selected.native = undefined;
  selected.current = () => true;
  selected.sources = undefined;
  selected.sourceCaptures.mockClear();
  selected.installationCaptures.mockClear();
  selected.initializeFirstSelection.mockReset().mockResolvedValue(true);
  selected.packageOnly = false;
  selected.supportOnly = false;
  selected.captureError = null;
  vi.restoreAllMocks();
});

function statusFixture() {
  const handlers = new Map<string, (event: IpcMainInvokeEvent, mode?: unknown) => unknown>();
  const legacy: OpenCodeRuntimeStatus = {
    installed: false,
    source: 'path',
    state: 'failed',
    version: '2.777.777 (TEST sentinel)',
  };
  const getStatus = vi.fn(async () => legacy);
  const getReadinessStatus = vi.fn(async (): Promise<OpenCodeRuntimeStatus> => legacy);
  const install = vi.fn();
  const invalidateStatusCache = vi.fn();
  initializeOpenCodeRuntimeHandlers({
    getStatus,
    getReadinessStatus,
    install,
    invalidateStatusCache,
  } as unknown as OpenCodeRuntimeInstallerService);
  registerOpenCodeRuntimeHandlers({
    handle: (name: string, handler: (event: IpcMainInvokeEvent, mode?: unknown) => unknown) =>
      handlers.set(name, handler),
  } as unknown as IpcMain);
  return {
    getStatus,
    getReadinessStatus,
    install,
    invalidateStatusCache,
    legacy,
    invoke: (options?: unknown) =>
      handlers.get(OPENCODE_RUNTIME_GET_STATUS)!({} as IpcMainInvokeEvent, options),
    invokeInstall: (options?: unknown) =>
      handlers.get(OPENCODE_RUNTIME_INSTALL)!({} as IpcMainInvokeEvent, options),
    invalidate: (mode?: unknown) =>
      handlers.get(OPENCODE_RUNTIME_INVALIDATE_STATUS)!({} as IpcMainInvokeEvent, mode),
  };
}

const ready: OpenCodeRuntimeStatus = {
  installed: true,
  source: 'captured-host',
  state: 'ready',
  version: '2.1.4',
  v2Support: 'ready',
};

describe('first Host selection from explicit OpenCode Retry', () => {
  it.each(['1.19.4', '1.19.6', '2.1.4'])(
    'initializes only after supported %s readiness',
    async (version) => {
      const f = statusFixture();
      selected.packageOnly = true;
      f.getReadinessStatus.mockResolvedValue({ ...ready, version });
      await expect(f.invalidate('cache-only')).resolves.toEqual({ success: true, data: undefined });
      expect(f.getReadinessStatus).not.toHaveBeenCalled();
      expect(selected.initializeFirstSelection).not.toHaveBeenCalled();
      await expect(f.invalidate()).resolves.toEqual({ success: true, data: undefined });
      expect(f.getReadinessStatus).toHaveBeenCalledExactlyOnceWith('captured-host');
      expect(selected.initializeFirstSelection).toHaveBeenCalledTimes(1);
      expect(selected.sourceCaptures).not.toHaveBeenCalled();
      expect(f.getStatus).not.toHaveBeenCalled();
      expect(f.install).not.toHaveBeenCalled();
    }
  );

  it.each<OpenCodeRuntimeStatus>([
    { ...ready, version: '1.15.999' },
    { ...ready, version: '1.19.4', state: 'failed', error: 'TEST version failed' },
    { ...ready, state: 'idle' },
    { ...ready, v2Support: 'required' },
    { ...ready, installed: false },
  ])('keeps first selection closed for $version/$state/$v2Support', async (status) => {
    const f = statusFixture();
    selected.packageOnly = true;
    f.getReadinessStatus.mockResolvedValue(status);
    await expect(f.invalidate()).resolves.toEqual({ success: true, data: undefined });
    expect(selected.initializeFirstSelection).not.toHaveBeenCalled();
    expect(selected.sourceCaptures).not.toHaveBeenCalled();
  });

  it('rejects a changed original foreground before selection and after initialization', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const f = statusFixture();
    selected.packageOnly = true;
    let current = true;
    selected.current = () => current;
    f.getReadinessStatus.mockImplementationOnce(async () => {
      current = false;
      return ready;
    });
    await expect(f.invalidate()).resolves.toMatchObject({ success: false });
    expect(selected.initializeFirstSelection).not.toHaveBeenCalled();
    current = true;
    f.getReadinessStatus.mockResolvedValue(ready);
    selected.initializeFirstSelection.mockImplementationOnce(async () => {
      current = false;
      return true;
    });
    await expect(f.invalidate()).resolves.toMatchObject({ success: false });
    expect(selected.initializeFirstSelection).toHaveBeenCalledTimes(1);
  });
});

type SourceSummary = Awaited<ReturnType<CapturedRuntimeSources['current']>>;
function sourceFixture() {
  const summary: SourceSummary = {
    sourceId: 'a'.repeat(64),
    revision: 'b'.repeat(64),
    profileId: 'runtime-source:' + 'b'.repeat(64),
    configRevision: 'runtime-source:' + 'b'.repeat(64),
    sourceKind: 'captured',
    nativeGeneration: 'v2',
    engineVersion: '2.1.4',
    configurationCurrent: true,
    preferencesDigest: 'c'.repeat(64),
  };
  const sources: CapturedRuntimeSources = {
    current: vi.fn(async () => ({ ...summary })),
    managementOriginal: vi.fn<CapturedRuntimeSources['managementOriginal']>(async () => {
      throw new Error('TEST unexpected management original');
    }),
    retained: vi.fn(async () => []),
    publish: vi.fn(async () => {
      throw new Error('TEST unexpected publication');
    }),
    refreshConfiguration: vi.fn(async () => {
      throw new Error('TEST unexpected refresh');
    }),
    recover: vi.fn(async () => null),
    lookup: vi.fn(async () => null),
  };
  const status: OpenCodeRuntimeStatus = {
    ...ready,
    engineVersion: '2.1.4',
    sourceRevision: summary.revision,
  };
  const read = vi.fn(async () => status);
  selected.native = { readOpenCodeRuntimeStatus: read };
  selected.sources = sources;
  return { summary, sources, status, read };
}
function expectNoSourceMutation(sources: CapturedRuntimeSources) {
  expect(sources.publish).not.toHaveBeenCalled();
  expect(sources.refreshConfiguration).not.toHaveBeenCalled();
  expect(sources.recover).not.toHaveBeenCalled();
  expect(sources.lookup).not.toHaveBeenCalled();
  expect(sources.retained).not.toHaveBeenCalled();
}

it('keeps runtime status and V2 maintenance on the exact selected account context', async () => {
  const f = statusFixture();
  const s = sourceFixture();
  const options = {
    projectPath: '/TEST/project',
    connectionContextToken: 'TEST-original-account',
  };
  await expect(f.invoke(options)).resolves.toMatchObject({ success: true });
  expect(s.read).toHaveBeenCalledExactlyOnceWith(options);
  expect(selected.sourceCaptures).toHaveBeenCalledExactlyOnceWith(
    expect.any(Object),
    'opencode',
    undefined,
    options
  );
  expectNoSourceMutation(s.sources);
});

it('refuses malformed account status context before any native status read', async () => {
  const f = statusFixture();
  const s = sourceFixture();
  for (const options of [
    null,
    [],
    { owner: 'TEST-foreign' },
    { projectPath: 'relative' },
    { connectionContextToken: '' },
    { connectionContextToken: 'x'.repeat(257) },
  ])
    await expect(f.invoke(options)).resolves.toMatchObject({ success: false });
  expect(s.read).not.toHaveBeenCalled();
  expect(selected.sourceCaptures).not.toHaveBeenCalled();
});

it('selected Host V2 status cannot be replaced by a global CLI sentinel', async () => {
  const f = statusFixture();
  const readOpenCodeRuntimeStatus = vi.fn(async () => ready);
  selected.native = { readOpenCodeRuntimeStatus };
  await expect(f.invoke()).resolves.toEqual({ success: true, data: ready });
  expect(readOpenCodeRuntimeStatus).toHaveBeenCalledOnce();
  expect(f.getStatus).not.toHaveBeenCalled();

  const s = sourceFixture();
  await expect(f.invalidate('cache-only')).resolves.toEqual({ success: true, data: undefined });
  expect(f.invalidateStatusCache).toHaveBeenCalledTimes(1);
  expect(selected.sourceCaptures).not.toHaveBeenCalled();
  expect(s.sources.current).not.toHaveBeenCalled();
  expect(f.getReadinessStatus).not.toHaveBeenCalled();
  expect(f.install).not.toHaveBeenCalled();
  expectNoSourceMutation(s.sources);

  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await expect(f.invalidate('refresh')).resolves.toMatchObject({ success: false });
  selected.current = () => false;
  await expect(f.invalidate('cache-only')).resolves.toMatchObject({ success: false });
  expect(f.invalidateStatusCache).toHaveBeenCalledTimes(1);
  expect(selected.sourceCaptures).not.toHaveBeenCalled();
  selected.current = () => true;
  await expect(f.invalidate()).resolves.toEqual({
    success: false,
    error: 'OpenCode installation could not be confirmed.',
  });
  expect(f.invalidateStatusCache).toHaveBeenCalledTimes(2);
  expect(selected.sourceCaptures).toHaveBeenCalledTimes(1);
  expect(s.sources.current).toHaveBeenCalledTimes(1);
  expect(s.sources.recover).toHaveBeenCalledTimes(1);
  expect(f.getReadinessStatus).toHaveBeenCalledTimes(1);
  expect(f.install).not.toHaveBeenCalled();
  expect(s.sources.publish).not.toHaveBeenCalled();
  expect(s.sources.refreshConfiguration).not.toHaveBeenCalled();
  expect(s.sources.lookup).not.toHaveBeenCalled();
  expect(f.getStatus).not.toHaveBeenCalled();
});

it('unselected Host preserves installer status while selected native V1 requires its own evidence', async () => {
  const f = statusFixture();
  await expect(f.invoke()).resolves.toEqual({ success: true, data: f.legacy });
  selected.native = { readOpenCodeRuntimeStatus: async () => null };
  await expect(f.invoke()).resolves.toEqual({
    success: false,
    error: 'Native runtime status could not be confirmed',
  });
  const captured: OpenCodeRuntimeStatus = {
    installed: true,
    source: 'captured-host',
    state: 'ready',
    nativeGeneration: 'v1',
  };
  selected.native = { readOpenCodeRuntimeStatus: async () => captured };
  await expect(f.invoke()).resolves.toEqual({ success: true, data: captured });
  expect(f.getStatus).toHaveBeenCalledTimes(1);
});

it('failed or absent native runtime evidence never falls back to a global CLI', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const f = statusFixture();
  selected.native = {};
  await expect(f.invoke()).resolves.toMatchObject({ success: false });
  selected.native = {
    readOpenCodeRuntimeStatus: async () => {
      throw new Error('Native runtime identity is unavailable');
    },
  };
  await expect(f.invoke()).resolves.toMatchObject({ success: false });
  expect(f.getStatus).not.toHaveBeenCalled();
});

it('native runtime status requires the original sender and rejects a changed context after the read', async () => {
  const f = statusFixture();
  const readOpenCodeRuntimeStatus = vi.fn(async () => ready);
  selected.native = { readOpenCodeRuntimeStatus };
  selected.current = null;
  await expect(f.invoke()).resolves.toMatchObject({ success: false });
  expect(readOpenCodeRuntimeStatus).not.toHaveBeenCalled();
  let current = true;
  selected.current = () => current;
  readOpenCodeRuntimeStatus.mockImplementationOnce(async () => {
    current = false;
    return ready;
  });
  await expect(f.invoke()).resolves.toMatchObject({ success: false });
  expect(f.getStatus).not.toHaveBeenCalled();
});

it('the V1 native response is also discarded if the captured context changes while it is read', async () => {
  const f = statusFixture();
  let current = true;
  selected.current = () => current;
  selected.native = {
    readOpenCodeRuntimeStatus: async () => {
      current = false;
      return { installed: true, source: 'captured-host', state: 'ready', nativeGeneration: 'v1' };
    },
  };
  await expect(f.invoke()).resolves.toMatchObject({ success: false });
  expect(f.getStatus).not.toHaveBeenCalled();
});

it('adds only qualified CLI maintenance beside the original selected engine', async () => {
  const f = statusFixture();
  const s = sourceFixture();
  const cases: [OpenCodeRuntimeStatus, OpenCodeRuntimeStatus['cliMaintenance']][] = [
    [
      { installed: false, source: 'missing', state: 'idle', compatibleV2Version: '2.1.4' },
      { generation: 'v2', kind: 'missing', engineVersion: '2.1.4' },
    ],
    [
      {
        installed: true,
        source: 'path',
        state: 'idle',
        version: '2.0.21',
        compatibleV2Version: '2.1.4',
        v2Support: 'required',
        error: 'TEST missing support',
      },
      {
        generation: 'v2',
        kind: 'installed',
        cliVersion: '2.0.21',
        engineVersion: '2.1.4',
        support: 'required',
      },
    ],
    [
      {
        installed: true,
        source: 'app-managed',
        state: 'ready',
        version: '2.3.0',
        compatibleV2Version: '2.1.4',
        v2Support: 'ready',
      },
      {
        generation: 'v2',
        kind: 'installed',
        cliVersion: '2.3.0',
        engineVersion: '2.1.4',
        support: 'ready',
      },
    ],
  ];
  for (const [stock, maintenance] of cases) {
    f.getReadinessStatus.mockResolvedValueOnce(stock);
    await expect(f.invoke()).resolves.toEqual({
      success: true,
      data: { ...s.status, cliMaintenance: maintenance },
    });
  }
  expect(s.read).toHaveBeenCalledTimes(3);
  expect(s.sources.current).toHaveBeenCalledTimes(6);
  expect(f.getReadinessStatus).toHaveBeenCalledTimes(3);
  expect(f.getReadinessStatus.mock.calls).toEqual([
    ['captured-host'],
    ['captured-host'],
    ['captured-host'],
  ]);
  expect(f.getStatus).not.toHaveBeenCalled();
  expect(f.install).not.toHaveBeenCalled();
  expectNoSourceMutation(s.sources);
});

it('offers the OpenCode V1 install only while the embedded V1 engine has no installed CLI', async () => {
  const f = statusFixture();
  const s = sourceFixture();
  const { engineVersion: _engine, ...v1Summary } = s.summary;
  (s.sources.current as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
    ...v1Summary,
    nativeGeneration: 'v1',
    configurationCurrent: undefined,
  }));
  const v1: OpenCodeRuntimeStatus = {
    installed: true,
    source: 'captured-host',
    state: 'ready',
    nativeGeneration: 'v1',
    sourceRevision: s.summary.revision,
  };
  s.read.mockResolvedValue(v1);
  f.getReadinessStatus.mockResolvedValueOnce({
    installed: false,
    source: 'missing',
    state: 'idle',
  });
  await expect(f.invoke()).resolves.toEqual({
    success: true,
    data: { ...v1, cliMaintenance: { generation: 'v1', kind: 'missing' } },
  });
  // An installed PATH CLI is selected through the existing refresh, not offered again.
  f.getReadinessStatus.mockResolvedValueOnce({
    installed: true,
    source: 'path',
    state: 'ready',
    version: '1.19.4',
  });
  await expect(f.invoke()).resolves.toEqual({ success: true, data: v1 });
  // A failed optional CLI discovery keeps the engine status without an install offer.
  f.getReadinessStatus.mockRejectedValueOnce(new Error('TEST discovery unavailable'));
  await expect(f.invoke()).resolves.toEqual({ success: true, data: v1 });
  // A stale configuration is refreshed first; it never gets an install offer beside it.
  (s.sources.current as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
    ...v1Summary,
    nativeGeneration: 'v1',
    configurationCurrent: false,
  }));
  await expect(f.invoke()).resolves.toEqual({ success: true, data: v1 });
  // A selected V1 CLI already owns its update path.
  (s.sources.current as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
    ...v1Summary,
    nativeGeneration: 'v1',
    cliVersion: '1.19.4',
  }));
  await expect(f.invoke()).resolves.toEqual({ success: true, data: v1 });
  expect(f.getReadinessStatus).toHaveBeenCalledTimes(3);
  expect(f.install).not.toHaveBeenCalled();
  expectNoSourceMutation(s.sources);
});

it('keeps native readiness when optional discovery fails or does not prove a compatible CLI', async () => {
  const f = statusFixture();
  const s = sourceFixture();
  const rejected: OpenCodeRuntimeStatus[] = [
    { installed: false, source: 'override', state: 'failed', error: 'TEST broken override' },
    { installed: false, source: 'path', state: 'failed', error: 'TEST failed version' },
    {
      installed: false,
      source: 'missing',
      state: 'idle',
      ignoredOverride: {
        binaryPath: '/TEST/missing-override',
        envName: 'TEST_OVERRIDE',
        version: null,
        reason: 'TEST missing',
      },
    },
    { installed: true, source: 'path', state: 'ready', version: '1.19.4' },
    {
      installed: true,
      source: 'path',
      state: 'ready',
      version: '2.3.0',
      compatibleV2Version: '2.9.9',
      v2Support: 'ready',
    },
    {
      installed: true,
      source: 'path',
      state: 'failed',
      version: '2.0.21',
      compatibleV2Version: '2.1.4',
      v2Support: 'ready',
    },
  ];
  for (const stock of rejected) {
    f.getReadinessStatus.mockResolvedValueOnce(stock);
    await expect(f.invoke()).resolves.toEqual({ success: true, data: s.status });
  }
  f.getReadinessStatus.mockRejectedValueOnce(new Error('TEST discovery unavailable'));
  await expect(f.invoke()).resolves.toEqual({ success: true, data: s.status });
  expect(s.sources.current).toHaveBeenCalledTimes(2 * (rejected.length + 1));
  expect(f.getStatus).not.toHaveBeenCalled();
  expect(f.install).not.toHaveBeenCalled();
  expectNoSourceMutation(s.sources);
});

it('never attaches maintenance to a replacement source or a changed original foreground', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const f = statusFixture();
  const changes: [keyof SourceSummary, unknown][] = [
    ['sourceId', 'd'.repeat(64)],
    ['revision', 'd'.repeat(64)],
    ['profileId', 'TEST replacement'],
    ['configRevision', 'TEST replacement'],
    ['sourceKind', 'path'],
    ['nativeGeneration', 'v1'],
    ['cliVersion', '2.0.21'],
    ['engineVersion', '2.9.9'],
    ['configurationCurrent', false],
    ['preferencesDigest', 'd'.repeat(64)],
  ];
  for (const [field, value] of changes) {
    const s = sourceFixture();
    f.getReadinessStatus.mockImplementationOnce(async () => {
      Object.assign(s.summary, { [field]: value });
      return { installed: false, source: 'missing', state: 'idle' };
    });
    await expect(f.invoke()).resolves.toMatchObject({ success: false });
    expect(s.sources.current).toHaveBeenCalledTimes(2);
    expectNoSourceMutation(s.sources);
  }
  const changed = sourceFixture();
  f.getReadinessStatus.mockImplementationOnce(async () => {
    changed.summary.preferencesDigest = 'd'.repeat(64);
    throw new Error('TEST optional discovery failure after source changed');
  });
  await expect(f.invoke()).resolves.toMatchObject({ success: false });
  expect(changed.sources.current).toHaveBeenCalledTimes(2);
  expectNoSourceMutation(changed.sources);
  const s = sourceFixture();
  let current = true;
  selected.current = () => current;
  f.getReadinessStatus.mockImplementationOnce(async () => {
    current = false;
    throw new Error('TEST optional discovery failure after foreground changed');
  });
  await expect(f.invoke()).resolves.toMatchObject({ success: false });
  expect(s.sources.current).toHaveBeenCalledTimes(2);
  expectNoSourceMutation(s.sources);
  expect(f.install).not.toHaveBeenCalled();
  expect(f.getStatus).not.toHaveBeenCalled();
});

it('requires original current configuration and matching native revision before discovery', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const f = statusFixture();
  const s = sourceFixture();
  s.summary.revision = 'd'.repeat(64);
  await expect(f.invoke()).resolves.toMatchObject({ success: false });
  const published = sourceFixture();
  published.summary.cliVersion = '2.0.21';
  await expect(f.invoke()).resolves.toEqual({ success: true, data: published.status });
  const stale = sourceFixture();
  stale.summary.configurationCurrent = false;
  await expect(f.invoke()).resolves.toEqual({ success: true, data: stale.status });
  const failed = sourceFixture();
  failed.status.state = 'failed';
  await expect(f.invoke()).resolves.toEqual({ success: true, data: failed.status });
  expect(failed.sources.current).not.toHaveBeenCalled();
  expect(f.getReadinessStatus).not.toHaveBeenCalled();
  expect(f.getStatus).not.toHaveBeenCalled();
  expect(f.install).not.toHaveBeenCalled();
  for (const entry of [s, published, stale, failed]) expectNoSourceMutation(entry.sources);
});

describe('OpenCode runtime install IPC', () => {
  it('preserves an explicit fresh V2 install choice without borrowing Host source authority', async () => {
    const f = statusFixture();
    selected.packageOnly = true;
    f.install.mockResolvedValue({
      installed: true,
      version: '2.1.4',
      source: 'app-managed',
      state: 'ready',
      v2Support: 'ready',
    });
    expect(await f.invokeInstall({ generation: 'v2', supportOnly: false })).toMatchObject({
      success: true,
      data: { version: '2.1.4', state: 'failed', error: expect.stringContaining('Restart') },
    });
    expect(f.install).toHaveBeenCalledExactlyOnceWith(
      { generation: 'v2', supportOnly: false },
      'desktop-bootstrap'
    );
    expect(selected.sourceCaptures).not.toHaveBeenCalled();
    expect(selected.initializeFirstSelection).not.toHaveBeenCalled();
  });
  it.each(['1.19.5', '1.19.6'])(
    'requires restart without source publication after compatible V1 %s package acquisition',
    async (version) => {
      const f = statusFixture();
      selected.packageOnly = true;
      selected.native = { readOpenCodeRuntimeStatus: vi.fn() };
      f.install.mockResolvedValue({
        installed: true,
        source: 'app-managed',
        state: 'ready',
        version,
      });
      await expect(f.invokeInstall({ generation: 'v1' })).resolves.toMatchObject({
        success: true,
        data: {
          installed: true,
          version,
          state: 'failed',
          error: 'OpenCode is installed locally. Restart the app to make it available for teams.',
        },
      });
      expect(f.install).toHaveBeenCalledExactlyOnceWith({ generation: 'v1' }, 'desktop-bootstrap');
      expect(selected.sourceCaptures).not.toHaveBeenCalled();
      f.getReadinessStatus.mockResolvedValue({
        installed: true,
        source: 'app-managed',
        state: 'ready',
        version,
      });
      await expect(f.invoke()).resolves.toMatchObject({
        success: true,
        data: {
          installed: true,
          version,
          state: 'failed',
          error: 'OpenCode is installed locally. Restart the app to make it available for teams.',
        },
      });
      expect(f.getReadinessStatus).toHaveBeenCalledWith('captured-host');
      expect(selected.native.readOpenCodeRuntimeStatus).not.toHaveBeenCalled();
      await expect(f.invalidate()).resolves.toEqual({ success: true, data: undefined });
      expect(selected.sourceCaptures).not.toHaveBeenCalled();
    }
  );

  it.each(['1.19.4', '2.1.4'])(
    'preserves a failed package acquisition with an existing OpenCode %s installation',
    async (version) => {
      const f = statusFixture();
      selected.packageOnly = true;
      const failed: OpenCodeRuntimeStatus = {
        installed: true,
        source: 'app-managed',
        state: 'failed',
        version,
        error: 'TEST package acquisition failed',
      };
      f.install.mockResolvedValue(failed);
      await expect(f.invokeInstall({ generation: 'v2', supportOnly: false })).resolves.toEqual({
        success: true,
        data: failed,
      });
      expect(selected.sourceCaptures).not.toHaveBeenCalled();
    }
  );

  it('refuses unauthorized package acquisition and never falls back from failed captured source authority', async () => {
    const f = statusFixture();
    selected.packageOnly = true;
    selected.current = null;
    await expect(f.invokeInstall()).resolves.toMatchObject({ success: false });
    expect(f.install).not.toHaveBeenCalled();
    selected.packageOnly = false;
    selected.current = () => true;
    sourceFixture();
    selected.captureError = new Error('Original source changed');
    await expect(f.invokeInstall()).resolves.toMatchObject({
      success: false,
      error: 'Original source changed',
    });
    expect(f.install).not.toHaveBeenCalled();
  });

  it('forwards the generation and rejects unsupported caller fields before installation', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const handlers = new Map<string, (event: IpcMainInvokeEvent, options?: unknown) => unknown>();
    const install = vi
      .fn()
      .mockResolvedValue({ installed: false, source: 'missing', state: 'idle' });
    initializeOpenCodeRuntimeHandlers({ install } as unknown as OpenCodeRuntimeInstallerService);
    registerOpenCodeRuntimeHandlers({
      handle: (name: string, handler: (event: IpcMainInvokeEvent, options?: unknown) => unknown) =>
        handlers.set(name, handler),
    } as unknown as IpcMain);
    const invoke = handlers.get(OPENCODE_RUNTIME_INSTALL)!;
    await expect(invoke({} as IpcMainInvokeEvent, { generation: 'v2' })).resolves.toMatchObject({
      success: true,
    });
    expect(install).toHaveBeenCalledWith({ generation: 'v2' });
    await expect(
      invoke({} as IpcMainInvokeEvent, { generation: 'nightly' })
    ).resolves.toMatchObject({ success: false });
    await expect(invoke({} as IpcMainInvokeEvent, { binaryPath: '/other' })).resolves.toMatchObject(
      { success: false }
    );
    await expect(
      invoke({} as IpcMainInvokeEvent, {
        generation: 'v2',
        target: 'captured-host',
      })
    ).resolves.toMatchObject({ success: false });
    expect(install).toHaveBeenCalledTimes(1);
  });

  it('forwards the selected account to Main but not to native package acquisition', async () => {
    const f = statusFixture();
    sourceFixture();
    f.install.mockResolvedValue({
      installed: false,
      source: 'missing',
      state: 'failed',
      error: 'TEST native acquisition unavailable',
    });
    const context = {
      projectPath: '/TEST/project',
      connectionContextToken: 'TEST-original-account',
    };
    await expect(f.invokeInstall({ generation: 'v2', ...context })).resolves.toMatchObject({
      success: true,
      data: { state: 'failed', error: 'TEST native acquisition unavailable' },
    });
    expect(selected.installationCaptures).toHaveBeenCalledExactlyOnceWith(
      expect.any(Object),
      'opencode',
      context
    );
    expect(f.install).toHaveBeenCalledExactlyOnceWith({ generation: 'v2' }, 'captured-host');
  });

  it('rejects scoped installs when Main cannot provide the original captured source', async () => {
    const f = statusFixture();
    const options = { generation: 'v2', connectionContextToken: 'TEST-original-account' };
    await expect(f.invokeInstall(options)).resolves.toMatchObject({ success: false });
    selected.packageOnly = true;
    await expect(f.invokeInstall(options)).resolves.toMatchObject({ success: false });
    selected.packageOnly = false;
    selected.supportOnly = true;
    await expect(f.invokeInstall({ ...options, supportOnly: true })).resolves.toMatchObject({
      success: false,
    });
    expect(f.install).not.toHaveBeenCalled();
    selected.installationCaptures.mockClear();
    await expect(f.invokeInstall({ ...options, projectPath: 'relative' })).resolves.toMatchObject({
      success: false,
    });
    await expect(
      f.invokeInstall({ ...options, connectionContextToken: '' })
    ).resolves.toMatchObject({
      success: false,
    });
    expect(selected.installationCaptures).not.toHaveBeenCalled();
  });

  it('uses Host acquisition policy only after Main captures the original runtime source', async () => {
    const f = statusFixture();
    const s = sourceFixture();
    f.install.mockResolvedValue({
      installed: false,
      source: 'missing',
      state: 'failed',
      error: 'TEST native acquisition unavailable',
    });
    await expect(f.invokeInstall({ generation: 'v2' })).resolves.toMatchObject({
      success: true,
      data: { state: 'failed', error: 'TEST native acquisition unavailable' },
    });
    expect(s.sources.current).toHaveBeenCalledExactlyOnceWith();
    expect(s.sources.recover).toHaveBeenCalledExactlyOnceWith();
    expect(f.install).toHaveBeenCalledExactlyOnceWith({ generation: 'v2' }, 'captured-host');
    expect(s.sources.publish).not.toHaveBeenCalled();
    expect(f.getStatus).not.toHaveBeenCalled();
  });
});

describe('default Host V2 support-only recovery', () => {
  it('refuses a replaced V1 native selection during repair beside a healthy Host', async () => {
    const f = statusFixture();
    selected.packageOnly = true;
    f.install.mockResolvedValue({
      installed: true,
      version: '1.19.4',
      source: 'path',
      state: 'failed',
      error: 'OpenCode V2 native selection changed',
    });
    expect(await f.invokeInstall({ generation: 'v2', supportOnly: true })).toMatchObject({
      success: false,
      error: expect.stringContaining('changed'),
    });
  });
  it('offers the same qualified V2 support repair beside a healthy Host without an OpenCode target', async () => {
    const f = statusFixture();
    selected.packageOnly = true;
    selected.native = { readOpenCodeRuntimeStatus: vi.fn() };
    const required: OpenCodeRuntimeStatus = {
      installed: true,
      version: '2.1.4',
      source: 'path',
      state: 'idle',
      v2Support: 'required',
      compatibleV2Version: '2.1.4',
    };
    f.getReadinessStatus.mockResolvedValue(required);
    expect(await f.invoke()).toMatchObject({
      success: true,
      data: { state: 'idle', v2Support: 'required' },
    });
    f.install.mockResolvedValue({ ...required, state: 'ready', v2Support: 'ready' });
    expect(await f.invokeInstall({ generation: 'v2', supportOnly: true })).toMatchObject({
      success: true,
      data: { state: 'failed', error: expect.stringContaining('Restart') },
    });
    expect(f.install).toHaveBeenCalledExactlyOnceWith(
      { generation: 'v2', supportOnly: true },
      'desktop-support'
    );
    expect(selected.sourceCaptures).not.toHaveBeenCalled();
  });
  it('preserves a failed repair instead of replacing its native-change diagnostic with success', async () => {
    const f = statusFixture();
    selected.supportOnly = true;
    f.install.mockResolvedValue({
      installed: true,
      version: '2.1.4',
      source: 'path',
      state: 'failed',
      v2Support: 'ready',
      error: 'OpenCode selection changed during support repair',
    });
    expect(await f.invokeInstall({ generation: 'v2', supportOnly: true })).toMatchObject({
      success: true,
      data: { state: 'failed', error: 'OpenCode selection changed during support repair' },
    });
  });
  it('offers existing support installation without claiming the held Host is ready', async () => {
    const f = statusFixture();
    selected.supportOnly = true;
    selected.native = { readOpenCodeRuntimeStatus: vi.fn() };
    const required: OpenCodeRuntimeStatus = {
      installed: true,
      version: '2.1.4',
      source: 'path',
      state: 'idle',
      v2Support: 'required',
    };
    f.getReadinessStatus.mockResolvedValue(required);
    expect(await f.invoke()).toMatchObject({
      success: true,
      data: { state: 'idle', v2Support: 'required' },
    });
    f.install.mockResolvedValue({ ...required, state: 'ready', v2Support: 'ready' });
    expect(await f.invokeInstall({ generation: 'v2', supportOnly: true })).toMatchObject({
      success: true,
      data: { state: 'failed', v2Support: 'ready', error: expect.stringContaining('Restart') },
    });
    expect(f.install).toHaveBeenCalledExactlyOnceWith(
      { generation: 'v2', supportOnly: true },
      'desktop-support'
    );
    expect(selected.sourceCaptures).not.toHaveBeenCalled();
  });
  it.each([undefined, { generation: 'v1' }, { generation: 'v2' }, { supportOnly: true }])(
    'rejects native installation or ambiguous support intent %j before effect',
    async (options) => {
      const f = statusFixture();
      selected.supportOnly = true;
      expect(await f.invokeInstall(options)).toMatchObject({ success: false });
      expect(f.install).not.toHaveBeenCalled();
    }
  );
  it('refuses stale sender and context and changed selected generation', async () => {
    const f = statusFixture();
    selected.supportOnly = true;
    selected.current = () => false;
    expect(await f.invokeInstall({ generation: 'v2', supportOnly: true })).toMatchObject({
      success: false,
    });
    expect(f.install).not.toHaveBeenCalled();
    let current = true;
    selected.current = () => current;
    f.install.mockImplementation(async () => {
      current = false;
      return {
        installed: true,
        version: '2.1.4',
        source: 'path',
        state: 'ready',
        v2Support: 'ready',
      };
    });
    expect(await f.invokeInstall({ generation: 'v2', supportOnly: true })).toMatchObject({
      success: false,
    });
    selected.current = () => true;
    selected.native = { readOpenCodeRuntimeStatus: vi.fn() };
    f.getReadinessStatus.mockResolvedValue({
      installed: true,
      version: '1.19.4',
      source: 'path',
      state: 'ready',
    });
    expect(await f.invoke()).toMatchObject({ success: false });
  });
});
