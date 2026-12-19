// @vitest-environment node
import { createHash } from 'node:crypto';

import {
  BOUND_CONTROL_CONTEXT_HEADER,
  MCP_BRIDGE_TOKEN_HEADER,
} from '@features/external-agent-connection/contracts';
import { BoundControlContext } from '@features/external-agent-connection/main/BoundControlContext';
import { createDesktopExternalAgentConnection } from '@features/external-agent-connection/main/composition/createDesktopExternalAgentConnection';
import { getDesktopMcpChildEnvironment } from '@features/external-agent-connection/main/desktopMcpEnvironment';
import { createMcpRegistrationStore } from '@features/external-agent-connection/main/mcpRegistrationStore';
import { describe, expect, it, vi } from 'vitest';

import type { NativeRendererCdp } from '@features/external-agent-connection/main/NativeRendererCdp';
import type { ApiKeyEntry, ApiKeySaveRequest, ApiKeyStorageStatus } from '@shared/types/extensions';

const root = (value: string) => createHash('sha256').update(value).digest('hex');
function vault() {
  let bytes: string | null = null;
  let entries: ApiKeyEntry[] = [];
  let secure = true;
  const port = {
    getStorageStatus: vi.fn(
      async (): Promise<ApiKeyStorageStatus> => ({
        encryptionMethod: secure ? 'os-keychain' : 'aes-local',
        backend: 'controlled-keychain',
        fileSecure: true,
      })
    ),
    list: vi.fn(async () => entries),
    readValueById: vi.fn(
      async (_id: string, _policy?: { requireSecureBackend?: boolean }) => bytes
    ),
    replaceByEnvVarName: vi.fn(
      async (request: Omit<ApiKeySaveRequest, 'id'>): Promise<ApiKeyEntry> => {
        bytes = request.value;
        const entry: ApiKeyEntry = {
          id: 'private-original',
          name: request.name,
          envVarName: request.envVarName,
          scope: request.scope,
          maskedValue: '***',
          createdAt: 'test',
        };
        entries = [entry];
        return entry;
      }
    ),
  };
  return {
    port,
    lock: () => {
      secure = false;
    },
    corrupt: (raw: string) => {
      bytes = raw;
    },
    duplicate: () => {
      entries.push({ ...entries[0]!, id: 'foreign-duplicate' });
    },
  };
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function headers(context: BoundControlContext, token: string) {
  return {
    [BOUND_CONTROL_CONTEXT_HEADER]: JSON.stringify(context.snapshot()),
    [MCP_BRIDGE_TOKEN_HEADER]: token,
  };
}

describe('private MCP registration persistence', () => {
  it('uses the same private encrypted record after an ordinary cold restart and never resurrects an older root token', async () => {
    const owner = vault();
    const first = createMcpRegistrationStore(owner.port);
    const a = await first.read(root('a'));
    expect(/^[\w-]{43}$/.test(a)).toBe(true);
    const restarted = createMcpRegistrationStore(owner.port);
    expect((await restarted.read(root('a'))) === a).toBe(true);
    expect(owner.port.replaceByEnvVarName).toHaveBeenCalledTimes(1);
    const b = await restarted.read(root('b'));
    const returned = await restarted.read(root('a'));
    expect(b !== a && returned !== a && returned !== b).toBe(true);
    expect(owner.port.replaceByEnvVarName).toHaveBeenCalledTimes(3);
    expect(owner.port.readValueById).toHaveBeenCalledWith('private-original', {
      requireSecureBackend: true,
    });
  });
  it('rotates a same-root context explicitly, while a child replacement only reads the existing registration', async () => {
    const owner = vault(),
      store = createMcpRegistrationStore(owner.port);
    const original = await store.read(root('a'));
    const replacement = await store.rotate(root('a'));
    expect(original !== replacement).toBe(true);
    expect((await store.read(root('a'))) === replacement).toBe(true);
    expect(owner.port.replaceByEnvVarName).toHaveBeenCalledTimes(2);
  });
  it('refuses unavailable secure storage before any plaintext fallback or replacement', async () => {
    const owner = vault();
    owner.lock();
    await expect(createMcpRegistrationStore(owner.port).read(root('a'))).rejects.toThrow(
      'Secure storage'
    );
    expect(owner.port.list).not.toHaveBeenCalled();
    expect(owner.port.replaceByEnvVarName).not.toHaveBeenCalled();
  });
  it('holds corrupt or ambiguous existing credentials without overwriting them', async () => {
    const owner = vault(),
      store = createMcpRegistrationStore(owner.port);
    await store.read(root('a'));
    owner.corrupt('{invalid');
    await expect(store.read(root('a'))).rejects.toThrow('invalid');
    owner.duplicate();
    await expect(store.rotate(root('a'))).rejects.toThrow('ambiguous');
    expect(owner.port.replaceByEnvVarName).toHaveBeenCalledTimes(1);
  });
});

describe('captured MCP bridge admission', () => {
  it('retains the original backend owner through capture, credential read and awaited work', async () => {
    const context = new BoundControlContext('app', '/sandbox/original');
    let current = true;
    const child = context.captureMcpBridge('r'.repeat(43), () => current);
    const entered = deferred(),
      resume = deferred();
    let effects = 0;
    const request = context.withMcpBridge(headers(context, child.token), async (guard) => {
      entered.resolve();
      await resume.promise;
      if (guard()) effects++;
    });
    const refused = expect(request).rejects.toThrow('APP_CONTEXT_MISMATCH');
    await entered.promise;
    current = false;
    expect(() => context.readMcpRegistration(context.snapshot())).toThrow('APP_CONTEXT_MISMATCH');
    expect(() => context.captureMcpBridge('r'.repeat(43), () => current)).toThrow(
      'APP_CONTEXT_MISMATCH'
    );
    resume.resolve();
    await refused;
    expect(effects).toBe(0);
  });
  it('requires the private child token and exact captured context, not public discovery expectations alone', async () => {
    const context = new BoundControlContext('app', '/sandbox/original');
    const child = context.captureMcpBridge('r'.repeat(43));
    const action = vi.fn(async (current: () => boolean) => current());
    for (const candidate of [
      {},
      { ...headers(context, child.token), [MCP_BRIDGE_TOKEN_HEADER]: 'x'.repeat(43) },
      { ...headers(context, child.token), [MCP_BRIDGE_TOKEN_HEADER]: 'é'.repeat(43) },
      { ...headers(context, child.token), [MCP_BRIDGE_TOKEN_HEADER]: [child.token] },
      {
        ...headers(context, child.token),
        [BOUND_CONTROL_CONTEXT_HEADER]: JSON.stringify({
          ...context.snapshot(),
          connectionGeneration: 99,
        }),
      },
    ])
      await expect(context.withMcpBridge(candidate, action)).rejects.toThrow();
    expect(action).not.toHaveBeenCalled();
    expect(await context.withMcpBridge(headers(context, child.token), action)).toBe(true);
    expect(JSON.stringify(context.snapshot()).includes(child.token)).toBe(false);
  });
  it('revokes the original child on replacement and a late original revoke cannot revoke its successor', async () => {
    const context = new BoundControlContext('app', '/sandbox/original');
    const first = context.captureMcpBridge('r'.repeat(43));
    const second = context.captureMcpBridge('r'.repeat(43));
    first.revoke();
    await expect(
      context.withMcpBridge(headers(context, first.token), async () => true)
    ).rejects.toThrow();
    expect(
      await context.withMcpBridge(headers(context, second.token), async (current) => current())
    ).toBe(true);
    second.revoke();
    await expect(
      context.withMcpBridge(headers(context, second.token), async () => true)
    ).rejects.toThrow();
  });
  it('closes currentness before drain and refuses a result crossing the original context boundary', async () => {
    const context = new BoundControlContext('app', '/sandbox/original');
    const child = context.captureMcpBridge('r'.repeat(43));
    const entered = deferred(),
      resume = deferred();
    let current!: () => boolean,
      effects = 0;
    const request = context.withMcpBridge(headers(context, child.token), async (guard) => {
      current = guard;
      entered.resolve();
      await resume.promise;
      if (guard()) effects++;
      return 'original';
    });
    const rejected = expect(request).rejects.toThrow('APP_CONTEXT_MISMATCH');
    await entered.promise;
    const drained = context.closeAdmission();
    expect(current()).toBe(false);
    expect(effects).toBe(0);
    resume.resolve();
    await rejected;
    await drained;
    context.rebind('/sandbox/next');
    await expect(
      context.withMcpBridge(headers(context, child.token), async () => true)
    ).rejects.toThrow();
    expect(effects).toBe(0);
  });
});

describe('dedicated MCP captured backend mode', () => {
  function fixture(selected: boolean | undefined, httpEnabled = true) {
    let ownerCurrent = true;
    let prepare!: () => Promise<{ environment: Record<string, string>; revoke(): void }>;
    let revoke: (() => void) | undefined;
    let handle: { url: string; generation: number } | null = null;
    const environments: Record<string, string>[] = [];
    const credentials = {
      read: vi.fn(async () => 'r'.repeat(43)),
      rotate: vi.fn(async () => 's'.repeat(43)),
    };
    const options: Parameters<typeof createDesktopExternalAgentConnection>[0] = {
      appInstanceId: 'owner-mode',
      userDataPath: '/sandbox/owner-mode',
      getRoot: () => '/sandbox/owner-root',
      getMainContents: () => null,
      isTrustedRenderer: () => false,
      getCdpEnabled: () => false,
      getAppVersion: () => 'test',
      isLocalContext: () => true,
      getControlUrl: () => 'http://127.0.0.1:41000',
      startControl: async () => undefined,
      reconfigureRoot: async () => undefined,
      mcpCredentials: credentials,
      captureBackendOwner: () =>
        selected === undefined ? undefined : { selected, isCurrent: () => ownerCurrent },
      cdp: {
        read: async () => ({ cdp: { status: 'disabled' }, reason: null }),
      } as unknown as NativeRendererCdp,
      httpEnabled,
      mcp: {
        configurePrivateChild: (factory) => {
          prepare = factory;
          return () => revoke?.();
        },
        getCurrentHandle: () => handle,
        ensureStarted: async () => {
          if (!handle) {
            const child = await prepare();
            revoke = child.revoke;
            const shared = getDesktopMcpChildEnvironment();
            for (const key of [
              'AGENT_TEAMS_MCP_BACKEND_OWNER',
              'AGENT_TEAMS_MCP_REGISTRATION_TOKEN',
              'AGENT_TEAMS_MCP_BRIDGE_TOKEN',
            ])
              expect(shared[key]).toBeUndefined();
            environments.push(child.environment);
            handle = { url: 'http://127.0.0.1:41001/mcp', generation: 1 };
          }
          return handle;
        },
        stop: async () => {
          revoke?.();
          handle = null;
        },
        appContext: { bind: () => () => undefined },
      },
    };
    const connection = createDesktopExternalAgentConnection(options);
    return {
      connection,
      credentials,
      environments,
      enableHttp: () => {
        options.httpEnabled = true;
      },
      replaceOwner: () => {
        ownerCurrent = false;
      },
    };
  }

  it('holds missing or replaced owners before any vault read or child handoff', async () => {
    for (const selected of [undefined, true]) {
      const f = fixture(selected);
      if (selected) f.replaceOwner();
      try {
        expect((await f.connection.retryConnection()).mcp.status).toBe('error');
        expect(f.credentials.read).not.toHaveBeenCalled();
        expect(f.environments).toHaveLength(0);
      } finally {
        await f.connection.shutdown();
      }
    }
  });

  it('refuses an original Host owner replaced while its vault read is awaiting', async () => {
    const f = fixture(true),
      entered = deferred(),
      resume = deferred();
    f.credentials.read.mockImplementation(async () => {
      entered.resolve();
      await resume.promise;
      return 'r'.repeat(43);
    });
    try {
      const pending = f.connection.retryConnection();
      await entered.promise;
      f.replaceOwner();
      resume.resolve();
      expect((await pending).mcp.status).toBe('error');
      expect(f.environments).toHaveLength(0);
    } finally {
      resume.resolve();
      await f.connection.shutdown();
    }
  });

  it('switches context with disabled HTTP and unavailable credentials without admitting a private child', async () => {
    for (const selected of [false, true]) {
      const f = fixture(selected, false),
        applyContext = vi.fn();
      f.credentials.read.mockRejectedValue(new Error('Secure store locked'));
      f.credentials.rotate.mockRejectedValue(new Error('Secure store locked'));
      try {
        const before = await f.connection.getConnectionInfo();
        await f.connection.changeContext(applyContext);
        expect(applyContext).toHaveBeenCalledOnce();
        expect(f.credentials.read).not.toHaveBeenCalled();
        expect(f.credentials.rotate).not.toHaveBeenCalled();
        expect(f.environments).toHaveLength(0);
        const after = await f.connection.getConnectionInfo();
        expect(after.errorCode).toBe('MCP_HTTP_DISABLED');
        expect(after.mcp.url).toBeNull();
        expect(after.context.connectionGeneration).toBeGreaterThan(before.context.connectionGeneration);
        await expect(
          f.connection.withExpectedContext(before.context, async () => undefined)
        ).rejects.toThrow('APP_CONTEXT_MISMATCH');
      } finally {
        await f.connection.shutdown();
      }
    }
  });

  it('keeps enabled HTTP context changes held before the operation when rotation fails', async () => {
    for (const selected of [false, true]) {
      const f = fixture(selected),
        applyContext = vi.fn(),
        original = new Error('Secure store locked');
      f.credentials.rotate.mockRejectedValue(original);
      try {
        const before = await f.connection.getConnectionInfo();
        await expect(f.connection.changeContext(applyContext)).rejects.toBe(original);
        expect(applyContext).not.toHaveBeenCalled();
        expect(f.credentials.read).not.toHaveBeenCalled();
        expect(f.environments).toHaveLength(0);
        await expect(
          f.connection.withExpectedContext(before.context, async () => undefined)
        ).rejects.toThrow('APP_CONTEXT_MISMATCH');
      } finally {
        await f.connection.shutdown();
      }
    }
  });

  it('retains disabled-context rotation debt until a later Host admission completes secure rotation', async () => {
    const f = fixture(true, false);
    f.credentials.rotate.mockRejectedValue(new Error('Secure store locked'));
    f.credentials.read.mockRejectedValue(new Error('Must rotate before reading a registration'));
    try {
      await f.connection.changeContext(() => undefined);
      expect(f.credentials.rotate).not.toHaveBeenCalled();
      f.enableHttp();
      expect((await f.connection.retryConnection()).mcp.status).toBe('error');
      expect(f.credentials.rotate).toHaveBeenCalledTimes(1);
      expect(f.credentials.read).not.toHaveBeenCalled();
      expect(f.environments).toHaveLength(0);
      f.credentials.rotate.mockResolvedValue('s'.repeat(43));
      expect((await f.connection.retryConnection()).mcp.status).toBe('ready');
      expect(f.credentials.rotate).toHaveBeenCalledTimes(2);
      expect(f.credentials.read).not.toHaveBeenCalled();
      expect(f.environments).toEqual([expect.objectContaining({
        AGENT_TEAMS_MCP_BACKEND_OWNER: 'host',
        AGENT_TEAMS_MCP_REGISTRATION_TOKEN: 's'.repeat(43),
      })]);
    } finally {
      await f.connection.shutdown();
    }
  });

  it('starts explicit legacy without a Desktop grant, but holds a locked-vault root transition', async () => {
    const f = fixture(false),
      applyRoot = vi.fn();
    f.credentials.read.mockRejectedValue(new Error('Secure store locked'));
    f.credentials.rotate.mockRejectedValue(new Error('Secure store locked'));
    try {
      const info = await f.connection.retryConnection();
      expect(info.mcp.status).toBe('ready');
      expect(info.mcp.authentication).toBeUndefined();
      expect(f.environments).toEqual([{ AGENT_TEAMS_MCP_BACKEND_OWNER: 'legacy' }]);
      expect(f.credentials.read).not.toHaveBeenCalled();
      await expect(f.connection.getMcpRegistration!(info.context)).rejects.toThrow();
      await expect(f.connection.updateRoot(applyRoot)).rejects.toThrow('Secure store locked');
      expect(applyRoot).not.toHaveBeenCalled();
      expect((await f.connection.getConnectionInfo()).mcp.status).not.toBe('ready');
      await expect(
        f.connection.withExpectedContext(info.context, async () => undefined)
      ).rejects.toThrow('APP_CONTEXT_MISMATCH');
    } finally {
      await f.connection.shutdown();
    }
  });
});
