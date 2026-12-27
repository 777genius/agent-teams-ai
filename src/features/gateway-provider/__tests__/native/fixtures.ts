import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { withFileLock } from '@main/services/team/fileLock';
import { vi } from 'vitest';

import { GetTokConnectionController } from '../../main/application/GetTokConnectionController';
import { JsonGetTokConnectionStore } from '../../main/infrastructure/JsonGetTokConnectionStore';

import type { GetTokCredentialStore } from '../../main/infrastructure/getTokCredentialStore';
import type {
  createNativeClient,
  NativeAuthorizationResult,
  NativeAuthorizeInput,
  NativeExchangeInput,
  NativeModels,
  NativeRevocation,
  NativeStatus,
  NativeTokenResult,
} from '@get-tok/native-client';

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
export function status(accountId = '1', grantId = 'grant-1'): NativeStatus {
  return {
    contractVersion: 1,
    observedAt: '2026-12-06T00:00:00Z',
    accountId,
    grantId,
    fundingMode: 'subscription',
    available: true,
    reason: null,
    freshness: 'current',
    subscription: {
      id: '10',
      planId: '20',
      planName: 'Synthetic plan',
      status: 'active',
      startsAt: '2026-12-01T00:00:00Z',
      endsAt: '2027-01-01T00:00:00Z',
      renewalStatus: 'unknown',
      cancellationEffectiveAt: null,
    },
    windows: [
      {
        kind: 'paid_period',
        unit: 'USD',
        startsAt: '2026-12-01T00:00:00Z',
        endsAt: '2027-01-01T00:00:00Z',
        limit: '100',
        used: '25',
        remaining: '75',
        unlimited: false,
      },
    ],
  };
}
export async function fixture(
  options?: (() => Promise<void>) | { onRefresh?: () => Promise<void> }
) {
  const onRefresh = typeof options === 'function' ? options : options?.onRefresh;
  const directory = await mkdtemp(join(tmpdir(), 'gettok-native-test-'));
  const store = new JsonGetTokConnectionStore(join(directory, 'connection.json'));
  await store.mutate((local) => {
    local.resource = 'https://gettok.example';
  });
  const installationId = (await store.read()).installationId;
  const token = (accountId = '1', grantId = 'grant-1'): NativeTokenResult => ({
    contractVersion: 1,
    accessToken: `fixture-access-${grantId}`,
    refreshToken: `fixture-refresh-${grantId}`,
    expiresAt: '2100-01-01T00:00:00Z',
    connection: {
      contractVersion: 1,
      accountId,
      grantId,
      installationId,
      revision: 1,
      capabilities: ['subscription:read', 'models:read', 'usage:read', 'recipients:manage'],
    },
  });
  const secrets = new Map<string, NativeTokenResult>();
  const credentials: GetTokCredentialStore = {
    available: vi.fn(async () => true),
    read: vi.fn(async (id) => secrets.get(id) ?? null),
    save: vi.fn(async (value) => {
      secrets.set(value.connection.grantId, structuredClone(value));
    }),
    clear: vi.fn(async (id) => {
      secrets.delete(id);
    }),
    clearMany: vi.fn(async (ids) => {
      for (const id of ids) secrets.delete(id);
    }),
  };
  const client = {
    begin: vi.fn(
      async (
        _input: NativeAuthorizeInput,
        _signal?: AbortSignal
      ): Promise<NativeAuthorizationResult> => ({
        attemptId: 'attempt-fixture',
        authorizationUrl: 'https://gettok.example/native/authorize?request=fixture',
        expiresAt: '2100-01-01T00:00:00Z',
      })
    ),
    exchange: vi.fn(
      async (_input: NativeExchangeInput, _signal?: AbortSignal): Promise<NativeTokenResult> =>
        token()
    ),
    refresh: vi.fn(async (_refreshToken: string) => token()),
    connection: vi.fn(async () => token().connection),
    status: vi.fn(async (_accessToken: string) => status()),
    models: vi.fn(
      async (_accessToken: string): Promise<NativeModels> => ({
        contractVersion: 1,
        observedAt: '2026-12-06T00:00:00Z',
        models: [],
      })
    ),
    revoke: vi.fn(
      async (_accessToken: string): Promise<NativeRevocation> => ({
        revoked: true,
        cleanupPending: false,
      })
    ),
    ensureRecipient: vi.fn<ReturnType<typeof createNativeClient>['ensureRecipient']>(),
    revokeRecipient: vi.fn<ReturnType<typeof createNativeClient>['revokeRecipient']>(),
    usage: vi.fn<ReturnType<typeof createNativeClient>['usage']>(),
  };
  const callbacks: ReturnType<typeof deferred<string>>[] = [];
  const callback = vi.fn(async () => {
    const pending = deferred<string>();
    callbacks.push(pending);
    return {
      redirectUri: 'http://127.0.0.1:45678/gettok/callback',
      result: pending.promise,
      close: () => undefined,
    };
  });
  const publish = vi.fn();
  const withCredentialLock = <T>(work: () => Promise<T>) =>
    withFileLock(join(directory, 'credential-exchange'), work, {
      acquireTimeoutMs: 120_000,
      retryIntervalMs: 25,
      preventLiveOwnerTakeover: true,
    });
  const createController = (
    onEnrollmentLock?: () => void,
    onCredentialLock?: () => void,
    refreshHook?: () => Promise<void>
  ) =>
    new GetTokConnectionController({
      resource: 'https://gettok.example',
      client: client as unknown as ReturnType<typeof createNativeClient>,
      store,
      credentials,
      withCredentialLock: <T>(work: () => Promise<T>) => {
        const pending = withCredentialLock(work);
        onCredentialLock?.();
        return pending;
      },
      withEnrollmentLock: <T>(work: () => Promise<T>) => {
        const pending = withFileLock(join(directory, 'enrollment'), work, {
          acquireTimeoutMs: 120_000,
          retryIntervalMs: 25,
          preventLiveOwnerTakeover: true,
        });
        onEnrollmentLock?.();
        return pending;
      },
      callback,
      publish,
      ...(refreshHook ? { onRefresh: refreshHook } : {}),
      openExternal: vi.fn(async () => undefined),
      now: () => Date.parse('2026-12-06T00:00:00Z'),
    });
  const controller = createController(undefined, undefined, onRefresh);
  const connect = async (value = token()) => {
    secrets.set(value.connection.grantId, value);
    await store.mutate((state) => {
      state.currentGrantId = value.connection.grantId;
      state.connections[value.connection.grantId] = {
        accountId: value.connection.accountId,
        revision: 1,
      };
    });
    await controller.start();
  };
  return {
    directory,
    store,
    controller,
    createController,
    credentials,
    secrets,
    client,
    withCredentialLock,
    callback,
    callbacks,
    publish,
    token,
    connect,
    close: async () => {
      controller.stop();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
