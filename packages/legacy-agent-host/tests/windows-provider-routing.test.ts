import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCodexMemberProvider } from '../dist/adapters/providers/CodexMemberProvider.js';
import { createOpenCodeMemberProvider } from '../dist/adapters/providers/OpenCodeMemberProvider.js';
import { capturedWindowsProcessPort } from '../dist/adapters/providers/capturedNativeProcessFactory.js';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PreparedRuntimeTransport } from '../dist/management/runtimeTransport.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { qualifiedHostLauncher } from './fixtures/native-host.ts';

import type { CapturedProcessPort } from '../dist/adapters/providers/CapturedProcess.js';
import type { MemberProviderContext } from '../dist/adapters/providers/MemberProvider.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { WindowsServiceIntent } from '../dist/owned-process/retainedServiceContracts.js';

/** Public D factories are real; this boundary allocates no process and performs no HTTP request. */
async function context(provider: 'codex' | 'opencode', scoped: boolean, retained: boolean) {
  const common = {
    teamId: 'TEST-team',
    memberId: 'lead',
    principalId: 'TEST-member',
    sessionId: 'TEST-session',
    generation: 1,
    configRevision: 'TEST-config',
    cwd: '/TEST-workspace',
    model: 'TEST-model',
    accountBinding: 'TEST-account',
    executable: { path: '/TEST-provider', sha256: 'a'.repeat(64) },
    environment: {
      HOME: '/TEST-home',
      CODEX_HOME: '/TEST-codex',
      XDG_CONFIG_HOME: '/TEST-config',
      XDG_DATA_HOME: '/TEST-data',
      XDG_CACHE_HOME: '/TEST-cache',
    },
    limits: {
      queuedInputs: 2,
      inputBytes: 4096,
      outputBytes: 65536,
      outputEvents: 256,
      pendingInteractions: 4,
      timeoutMs: 1000,
    },
    windowsBroker: {
      path: 'C:\\TEST\\broker.exe',
      sha256: 'b'.repeat(64),
      arch: 'x64' as const,
      protocol: 1 as const,
      ...(scoped ? { capability: 'service-scopes-v1' as const } : {}),
    },
  };
  const profile: RuntimeMemberProfile =
    provider === 'codex'
      ? {
          ...common,
          provider,
          protocolRevision: '0.162.0',
          nativeOptions: { approvalPolicy: 'never', sandbox: 'read-only' },
        }
      : {
          ...common,
          provider,
          protocolRevision: '1.18.35',
          endpoint: 'http://127.0.0.1:14321',
          nativeOptions: { providerId: 'TEST-provider', agent: 'build' },
        };
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-provider-launcher-')));
  const original = structuredClone(profile),
    check = () => assert.deepEqual(profile, original);
  const header = new FileHostFingerprintIdentity(
    root,
    { ownerId: 'TEST-routing-owner', profileId: 'TEST-routing-host' },
    check
  );
  let launcher: Awaited<ReturnType<typeof qualifiedHostLauncher>> | undefined;
  try {
    if (retained)
      launcher = await qualifiedHostLauncher(root, header.createInitial(check), profile, check);
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  const value: MemberProviderContext = {
    profile,
    ...(launcher
      ? { retainedWindowsLaunch: launcher.bridge, preparedLauncher: launcher.prepared }
      : {}),
    request: {
      tenantId: 'TEST-tenant',
      projectId: 'TEST-project',
      sessionId: profile.sessionId,
      generation: 1,
      configRevision: profile.configRevision,
      requiredCapabilities: ['text', 'tools'],
    },
    endpoint: {
      url: 'http://127.0.0.1:14322/TEST',
      bearerToken: 'TEST-private',
      binding: {
        backendId: 'TEST-backend',
        teamId: profile.teamId,
        teamName: 'TEST-team',
        runId: 'TEST-run',
        memberId: profile.memberId,
        generation: '1',
      },
      revoke() {},
      async close() {},
    },
    connection: {
      execute() {
        throw new Error('TEST unexpected execute');
      },
      lookup: () => undefined,
      getTask() {
        throw new Error('TEST unexpected task');
      },
      listTasks: () => [],
    },
    instructions: 'TEST captured instructions',
    isCurrent: () => true,
    canAllocate: () => true,
    canCaptureRegisteredProcess: () => true,
    readCheckpoint: async () => undefined,
    onProgress() {},
  };
  return {
    value,
    close: async () => {
      try {
        await launcher?.close();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  };
}

for (const providerName of ['codex', 'opencode'] as const) {
  test(`${providerName} forwards only its scoped original Windows service intent`, async () => {
    for (const [scoped, retained, physicalCapture] of [
      [true, true, true],
      [false, true, true],
      [true, false, true],
      [true, true, false],
    ] as const) {
      const fixture = await context(providerName, scoped, retained);
      try {
        const selected = fixture.value;
        const registrar = {
          backendId: 'TEST-backend',
          teamId: 'TEST-team',
          runId: 'TEST-run',
          memberId: 'lead',
          generation: '1',
        };
        const intent: WindowsServiceIntent = {
          mainEpoch: 'TEST-main',
          providerCapability: 'TEST-original',
          providerGeneration: 'a3b8fd25-57af-42e8-a3c4-feb65c614257',
          root: { pid: 123, birth: '0000000000000001' },
          operationRef: 'TEST-capture',
          command: { operation: 'capture', pid: 456, registrar },
        };
        let captures = 0,
          cleanup = 0;
        const custody: CapturedProcessPort = {
          launch() {
            throw new Error('TEST no native launch permitted');
          },
          isRunning: () => false,
          seal() {},
          async confirmStopped() {
            cleanup++;
            return true;
          },
          ...(physicalCapture
            ? {
                prepareRegisteredWindowsProcess(pid: number, captured: typeof registrar) {
                  assert.equal(this, custody, 'The original custody object must remain bound');
                  assert.equal(pid, 456);
                  assert.equal(captured, registrar);
                  captures++;
                  return intent;
                },
              }
            : {}),
        };
        const createProcess = () => custody;
        const provider =
          providerName === 'codex'
            ? createCodexMemberProvider(selected, { createProcess })
            : createOpenCodeMemberProvider(selected, {
                createProcess,
                fetchImpl: async () => {
                  throw new Error('TEST no native HTTP permitted');
                },
              });
        if (scoped && retained && physicalCapture) {
          assert.equal(typeof provider.prepareRegisteredWindowsProcess, 'function');
          assert.equal(provider.prepareRegisteredWindowsProcess!(456, registrar), intent);
          assert.equal(captures, 1);
        } else {
          assert.equal(provider.prepareRegisteredWindowsProcess, undefined);
          assert.equal(captures, 0);
        }
        assert.equal(await provider.cleanup(), true);
        assert.equal(cleanup, 1);
      } finally {
        await fixture.close();
      }
    }
  });

  test(`${providerName} Main route requires its same completed bridge proof before allocation`, async () => {
    const first = await context(providerName, true, true);
    let second: Awaited<ReturnType<typeof context>> | undefined;
    try {
      second = await context(providerName, true, true);
      const original = first.value,
        foreign = second.value;
      assert.ok(original.retainedWindowsLaunch);
      assert.ok(original.preparedLauncher);
      assert.ok(foreign.preparedLauncher);
      const current = () => true;
      assert.throws(
        () => capturedWindowsProcessPort(original.retainedWindowsLaunch, original.profile, current),
        /Original Main custody unavailable/
      );
      assert.throws(
        () =>
          capturedWindowsProcessPort(
            original.retainedWindowsLaunch,
            original.profile,
            current,
            undefined,
            undefined,
            foreign.preparedLauncher
          ),
        /Original Main custody unavailable/
      );
      const port = capturedWindowsProcessPort(
        original.retainedWindowsLaunch,
        original.profile,
        current,
        undefined,
        undefined,
        original.preparedLauncher
      );
      assert.ok(port);
      assert.equal(port.registeredProcesses, original.retainedWindowsLaunch.registeredProcesses);
      assert.deepEqual(
        port.originalLauncher(original.profile).original,
        original.profile.executable
      );
      assert.equal(
        capturedWindowsProcessPort(undefined, original.profile, current),
        undefined,
        'Standalone custody does not acquire an unrelated Main qualification'
      );
    } finally {
      try {
        await second?.close();
      } finally {
        await first.close();
      }
    }
  });
}


for (const providerName of ['codex', 'opencode'] as const)
  test(`${providerName} member keeps its own protected network environment and existing provider transforms`, async () => {
    const f = await context(providerName, false, false);
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-member-network-')));
    let live = true, provider: ReturnType<typeof createCodexMemberProvider> | ReturnType<typeof createOpenCodeMemberProvider> | undefined;
    const captured: { profile: RuntimeMemberProfile; current: () => boolean }[] = [];
    const custody: CapturedProcessPort = { launch() { assert.fail('TEST no native launch'); },
      isRunning: () => false, seal() {}, confirmStopped: async () => true };
    const createProcess = (profile: RuntimeMemberProfile, current: () => boolean) => {
      captured.push({ profile, current }); return custody;
    };
    const create = (value: MemberProviderContext) => providerName === 'codex'
      ? createCodexMemberProvider(value, { createProcess })
      : createOpenCodeMemberProvider(value, { createProcess, fetchImpl: async () => assert.fail('TEST no native HTTP') });
    try {
      const identity = new FileHostFingerprintIdentity(root,
        { ownerId: 'TEST-network-owner', profileId: 'TEST-network-host' }, () => {}).createInitial(() => {});
      const transport = await PreparedRuntimeTransport.prepare({ version: 1, platform: process.platform,
        environment: { HTTPS_PROXY: 'http://TEST-user:TEST-member-private@127.0.0.1:9', HTTP_PROXY: '' } },
        { provider: providerName, profileId: 'TEST-original-management', configRevision: 'TEST-original-config' },
        identity, () => { if (!live) throw new Error('TEST network source lost'); });
      f.value.profile.runtimeTransport = transport.reference;
      f.value.profile.environment.HTTPS_PROXY = 'TEST-stale-network';
      const original = structuredClone(f.value.profile);
      assert.throws(() => create(f.value));
      assert.equal(captured.length, 0);
      provider = create({ ...f.value, runtimeTransport: transport });
      assert.equal(captured.length, 1);
      assert.equal(captured[0]!.profile.environment.HTTPS_PROXY, 'http://TEST-user:TEST-member-private@127.0.0.1:9');
      assert.equal(captured[0]!.profile.environment.HTTP_PROXY, '');
      if (providerName === 'opencode') {
        assert.equal(captured[0]!.profile.environment.OPENCODE_SERVER_USERNAME, 'opencode');
        assert.ok(captured[0]!.profile.environment.OPENCODE_CONFIG_CONTENT);
      } else assert.ok(Object.values(captured[0]!.profile.environment).includes(f.value.endpoint.bearerToken));
      assert.deepEqual(f.value.profile, original);
      assert.equal(JSON.stringify(f.value.profile).includes('TEST-member-private'), false);
      assert.equal(captured[0]!.current(), true);
      live = false; assert.equal(captured[0]!.current(), false);
      live = true; assert.equal(captured[0]!.current(), false);
    } finally {
      provider?.seal(); if (provider) assert.equal(await provider.cleanup(), true);
      await f.close(); rmSync(root, { recursive: true, force: true });
    }
  });
