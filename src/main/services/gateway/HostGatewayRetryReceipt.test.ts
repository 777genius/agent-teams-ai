// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { GatewayRunMetadataStore } from './GatewayRunMetadataStore';
import { createHostLaunchObserver } from './HostGatewayOperationReceipt';
import { publishHostDispatch } from './HostGatewayPreparationCleanup';

import type { GatewayHostCorrelation, GatewayHostRunBinding } from './GatewayRunMetadataStore';
import type { HostTeamOperation } from '@features/agent-backend/main';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'TEST-gateway-retry-'));
  roots.push(root);
  const file = join(root, 'runs.json');
  const store = new GatewayRunMetadataStore(file);
  const binding: GatewayHostRunBinding = {
    backendId: 'TEST-backend',
    teamId: 'TEST-team',
    runId: 'TEST-launch',
    memberId: 'alice',
    generation: 'TEST-generation',
  };
  const original: HostTeamOperation = {
    ownerResourceRef: 'TEST-owner',
    contextId: 'TEST-context',
    commandId: 'TEST-start',
    method: 'team.launch.start',
    handle: { handleId: 'TEST-handle' },
    payload: { launchId: binding.runId, rosterRevision: 'a'.repeat(64) },
  };
  const retry: HostTeamOperation = {
    ...original,
    commandId: 'TEST-retry-command',
    method: 'team.launch.retry',
    payload: {
      launchId: binding.runId,
      rosterRevision: 'a'.repeat(64),
      attemptId: 'TEST-attempt-B',
      memberIds: ['alice'],
    },
  };
  const host: GatewayHostCorrelation = {
    ownerResourceRef: original.ownerResourceRef,
    contextId: original.contextId,
    commandId: original.commandId,
    operation: 'launch',
    selectionFingerprint: 'TEST-original-source',
    original,
    memberId: 'alice',
    expectedBinding: binding,
  };
  const id = await store.snapshotHostLaunch({
    teamName: 'sandbox',
    memberName: 'alice',
    providerId: 'opencode',
    gatewayUsageRef: 'TEST-original-source',
    fundingSource: 'gettok',
    host,
  });
  const [initial] = await store.markHostDispatched([id]);
  const rows = () =>
    store.readHostOperation(host.ownerResourceRef, host.contextId, 'launch', host.commandId);
  const observe = createHostLaunchObserver(
    store,
    vi.fn(async () => null),
    vi.fn(async () => {})
  );
  const launch = (attemptId: string, status: 'failed' | 'ready') => ({
    ok: true,
    value: {
      launchId: binding.runId,
      rosterRevision: 'a'.repeat(64),
      startedAtMs: 1000,
      observedAtMs: 1100,
      status,
      ready: status === 'ready' ? 1 : 0,
      expected: 1,
      retryCapability: 'same-binding-no-allocation-only',
      admission: {
        commandId: original.commandId,
        sourceRosterRevision: 'a'.repeat(64),
        members: [
          { memberId: 'alice', configuration: { name: 'alice', role: 'member', settings: {} } },
        ],
      },
      members: [
        {
          memberId: 'alice',
          binding,
          attempt: {
            attemptId,
            hostIncarnation: 'TEST-host',
            startedAtMs: 1000,
            deadlineMs: 91000,
            status,
            reason: status === 'ready' ? 'context-applied' : 'model-unavailable',
            claimed: status === 'ready',
            nativeReady: status === 'ready',
            contextApplied: status === 'ready',
            everReady: status === 'ready',
            usable: status === 'ready',
            controlAvailable: status === 'ready',
            noAllocation: status === 'failed',
          },
        },
      ],
    },
  });
  return { file, store, id, host, original, retry, initial: initial!, rows, observe, launch };
}

describe('Gateway receipts for the exact Host retry attempt', () => {
  it.each(['failed', 'ready'] as const)(
    'ignores old-attempt %s and accepts the requested new attempt',
    async (status) => {
      const f = await fixture();
      await f.observe(f.retry, f.launch('TEST-attempt-A', status), await f.rows(), true);
      expect((await f.rows())[0]).toMatchObject({ runs: [] });
      expect((await f.rows())[0].endedAt).toBeUndefined();
      await f.observe(f.retry, f.launch('TEST-attempt-B', status), await f.rows(), true);
      const [row] = await f.rows();
      if (status === 'failed') {
        expect(row.endedAt).toBeTruthy();
        expect(row.hostNoAllocation).toBe(true);
      } else {
        expect(row.runs).toHaveLength(1);
        expect(row.runs[0].gatewayUsageRef).toBe('TEST-original-source');
        expect(row.runs[0].commandId).toBe(f.original.commandId);
      }
    }
  );

  it('retains the new attempt across reload without replacing the original source or replay identity', async () => {
    const f = await fixture();
    await publishHostDispatch(f.store, [f.id], [], await f.rows(), undefined, f.retry);
    const cold = new GatewayRunMetadataStore(f.file);
    const [row] = await cold.readPendingHostLaunches();
    expect(row.hostRetryAttemptId).toBe('TEST-attempt-B');
    expect(row.hostDispatchId).not.toBe(f.initial.dispatchId);
    expect(row.host.original).toEqual(f.original);
    await f.observe(f.original, f.launch('TEST-attempt-A', 'failed'), [row], true);
    expect(await cold.hasUnfinishedRuns('TEST-original-source')).toBe(true);
    await publishHostDispatch(cold, [f.id], [], [row], undefined, f.retry);
    expect((await f.rows())[0].hostDispatchId).toBe(row.hostDispatchId);
    await f.observe(f.original, f.launch('TEST-attempt-B', 'failed'), await f.rows(), true);
    expect(await cold.hasUnfinishedRuns('TEST-original-source')).toBe(false);
  });

  it('rejects a delayed old no-allocation release after an open receipt is retained by a fresh retry', async () => {
    const f = await fixture();
    const observed = await f.rows();
    await publishHostDispatch(f.store, [f.id], [], observed, undefined, f.retry);
    await f.observe(f.original, f.launch('TEST-attempt-A', 'failed'), observed, true);
    expect(await f.store.hasUnfinishedRuns('TEST-original-source')).toBe(true);
    expect((await f.rows())[0].endedAt).toBeUndefined();
    await f.observe(f.retry, f.launch('TEST-attempt-B', 'ready'), await f.rows(), true);
    expect((await f.rows())[0].runs).toHaveLength(1);
  });

  it('keeps the existing preparation lock through the recovery observation and settlement', async () => {
    const f = await fixture();
    const other = new GatewayRunMetadataStore(f.file),
      competing = vi.fn(async () => {});
    await f.store.recoverHostOperation('TEST-original-key', f.host, async (rows) => {
      await expect(other.withHostPreparation('TEST-original-key', competing, 0)).rejects.toThrow(
        'File lock timeout'
      );
      expect(competing).not.toHaveBeenCalled();
      await f.observe(f.original, f.launch('TEST-attempt-A', 'failed'), rows, true);
    });
    await other.withHostPreparation('TEST-original-key', competing, 0);
    expect(competing).toHaveBeenCalledOnce();
    expect(await other.hasUnfinishedRuns('TEST-original-source')).toBe(false);
  });

  it.each([null, 0, '', ' trailing ', 'x'.repeat(257)])(
    'refuses malformed persisted retry identity %j',
    async (value) => {
      const f = await fixture();
      const saved = JSON.parse(await readFile(f.file, 'utf8')) as {
        snapshots: { hostRetryAttemptId?: unknown }[];
      };
      saved.snapshots[0].hostRetryAttemptId = value;
      await writeFile(f.file, JSON.stringify(saved));
      await expect(new GatewayRunMetadataStore(f.file).readPendingHostLaunches()).rejects.toThrow(
        'Invalid Host retry attempt identity'
      );
    }
  );
});
