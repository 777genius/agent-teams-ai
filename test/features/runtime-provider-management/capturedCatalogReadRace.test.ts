// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createCapturedRuntimeProviderManagementClient } from '../../../src/features/runtime-provider-management/main/adapters/output/CapturedRuntimeProviderManagementClient';

import type { CapturedProviderManagement } from '@features/agent-backend/main';

const binding = { profileId: 'TEST-profile', configRevision: 'TEST-rev' };
const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

/** A native fake whose catalog reads each snapshot the state when they start and wait on a gate. */
function fakeHost(initiallyConnected: boolean, targetId: string) {
  let connected = initiallyConnected;
  let reads = 0;
  const gates: (() => void)[] = [];
  let releaseWrite!: () => void;
  const writeGate = new Promise<void>((resolve) => (releaseWrite = resolve));
  let writeStarted!: () => void;
  const started = new Promise<void>((resolve) => (writeStarted = resolve));
  const target = {
    ...binding,
    targetId,
    isCurrent: () => true,
    async request(operation: string, payload: Record<string, unknown>) {
      if (operation === 'credential.pending')
        return { ok: true, value: { generation: 'v1', receipt: null } };
      if (operation === 'credential') {
        writeStarted();
        await writeGate;
        connected = payload.kind === 'credential.set';
        return {
          ok: true,
          value: {
            ...binding,
            commandId: payload.commandId,
            providerId: payload.providerId,
            kind: payload.kind,
            phase: 'completed',
          },
        };
      }
      reads += 1;
      const snapshot = connected;
      await new Promise<void>((resolve) => gates.push(resolve));
      return {
        ok: true,
        value: {
          ...binding,
          runtime: { generation: 'v1' },
          providers: [
            {
              providerId: 'x',
              displayName: 'X',
              source: 'api',
              connected: snapshot,
              configured: false,
              defaultModelId: 'm',
              modelCount: 1,
              authMethods: ['api'],
              models: [
                {
                  modelId: 'm',
                  displayName: 'M',
                  contextTokens: 8192,
                  outputTokens: 1024,
                  free: true,
                },
              ],
            },
          ],
        },
      };
    },
  } as unknown as CapturedProviderManagement;
  return {
    target,
    started,
    releaseWrite: () => releaseWrite(),
    releaseReads: () => gates.splice(0).forEach((open) => open()),
    reads: () => reads,
  };
}

const input = { runtimeId: 'opencode', providerId: 'x', projectPath: null } as never;

describe('catalog reads around a credential write', () => {
  it.each([
    ['connect', false],
    ['forget', true],
  ] as const)(
    '%s: a read started during the write cannot answer the refresh after it',
    async (kind, initial) => {
      const host = fakeHost(initial, `TEST-race-${kind}`.padEnd(64, '0'));
      const port = createCapturedRuntimeProviderManagementClient({
        capture: async () => host.target,
      } as never);
      const write =
        kind === 'connect'
          ? port.connectWithApiKey({ ...(input as object), apiKey: 'TEST-key' } as never)
          : port.forgetCredential(input);
      await host.started;
      const concurrentRead = port.loadModels(input);
      await tick();
      host.releaseWrite();
      await tick();
      host.releaseReads();
      const result = await write;
      await concurrentRead;
      expect(result.provider?.state === 'connected').toBe(kind === 'connect');
    }
  );

  it('cancelling one waiter leaves the shared read to the others', async () => {
    const host = fakeHost(true, 'TEST-cancel'.padEnd(64, '0'));
    const port = createCapturedRuntimeProviderManagementClient({
      capture: async () => host.target,
    } as never);
    const cancelled = port.loadModels({ ...(input as object), requestGroupId: 'TEST-g1' } as never);
    const kept = port.loadModels({ ...(input as object), requestGroupId: 'TEST-g2' } as never);
    await tick();
    await port.cancelModelLoad({ requestGroupId: 'TEST-g1' } as never);
    host.releaseReads();
    expect((await cancelled).error).toBeDefined();
    expect((await kept).models?.providerId).toBe('x');
    expect(host.reads()).toBe(1);
  });
});
