import { promises as fs } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { GatewayRunMetadataStore, hostGatewayRunId } from './GatewayRunMetadataStore';
import { publishHostDispatch } from './HostGatewayPreparationCleanup';

import type { GatewayHostLaunchInput, GatewayHostRun } from './GatewayRunMetadataStore';

let directory: string;
afterEach(async () => {
  vi.restoreAllMocks();
  if (directory) await rm(directory, { recursive: true, force: true });
});

const intent = (overrides: Partial<GatewayHostLaunchInput> = {}): GatewayHostLaunchInput => ({
  teamName: 'sandbox',
  memberName: 'alice',
  providerId: 'opencode',
  gatewayUsageRef: 'source-original',
  fundingSource: 'gettok',
  host: {
    ownerResourceRef: 'owner-original',
    contextId: 'context-original',
    operation: 'launch',
    commandId: 'command-original',
    selectionFingerprint: 'original-model-and-roster',
  },
  ...overrides,
});

const runtime = (): GatewayHostRun => ({
  binding: {
    backendId: 'backend-original',
    teamId: 'team-original',
    runId: 'run-original',
    memberId: 'member-alice',
    generation: 'generation-original',
  },
  startedAt: '2026-12-06T12:00:00.000Z',
  running: true,
});

async function fixture() {
  directory = await mkdtemp(path.join(os.tmpdir(), 'gateway-host-runs-'));
  const file = path.join(directory, 'runs.json');
  return { file, store: new GatewayRunMetadataStore(file) };
}

describe('Host source association in the existing gateway run metadata', () => {
  it.each(['file', 'directory'] as const)(
    'rejects pre-dispatch receipts when %s synchronization fails',
    async (stage) => {
      const { store } = await fixture();
      const request = intent();
      const failure = Object.assign(new Error('synthetic receipt synchronization failure'), {
        code: 'EIO',
      });
      const originalOpen = fs.open.bind(fs);
      const failSync = () =>
        vi.spyOn(fs, 'open').mockImplementation(async (filename, flags, mode) => {
          const target = String(filename);
          if (stage === 'directory' && target === directory) throw failure;
          const handle = await originalOpen(filename, flags, mode);
          if (stage === 'file' && target.startsWith(path.join(directory, '.tmp.')))
            vi.spyOn(handle, 'sync').mockRejectedValue(failure);
          return handle;
        });

      let open = failSync();
      await expect(store.snapshotHostLaunch(request)).rejects.toBe(failure);
      open.mockRestore();

      const id = await store.snapshotHostLaunch(request);
      open = failSync();
      await expect(store.markHostDispatched([id])).rejects.toBe(failure);
      open.mockRestore();

      await store.markHostDispatched([id]);
      expect(await store.readPendingHostLaunches()).toEqual([
        expect.objectContaining({ id, hostDispatched: true, gatewayUsageRef: 'source-original' }),
      ]);
    }
  );

  it('uses the same exact binding metadata for ordinary runs without inventing paid usage', async () => {
    const { store, file } = await fixture();
    const request = intent({ gatewayUsageRef: undefined, fundingSource: 'other' });
    const id = await store.snapshotHostLaunch(request);
    expect(await store.reconcileRuns([])).toEqual([]);
    await store.markHostDispatched([id]);
    await store.recordHostRuns(id, [runtime()]);
    const [run] = await store.reconcileRuns([]);
    expect(run).toMatchObject({
      appRunId: hostGatewayRunId(runtime().binding),
      fundingSource: 'other',
      sources: [expect.objectContaining({ sourceType: 'runtime_trace' })],
    });
    expect(run.gatewayUsageRef).toBeUndefined();
    expect(run.sources[0].nativeSessionId).toBeUndefined();
    const reloaded = new GatewayRunMetadataStore(file);
    expect(await reloaded.snapshotHostLaunch(request)).toBe(id);
    await reloaded.confirmHostRunsStopped(id, [runtime().binding]);
    const reconciled = await reloaded.reconcileRuns([run]);
    expect(reconciled).toHaveLength(1);
    expect(reconciled[0]).toMatchObject({ fundingSource: 'other', terminationConfirmed: true });
    expect(await reloaded.hasSourceHistory('source-original')).toBe(false);
  });

  it('persists one original source before dispatch and recovers it after a lost response/restart', async () => {
    const { store, file } = await fixture();
    const ids = await Promise.all([
      store.snapshotHostLaunch(intent()),
      store.snapshotHostLaunch(intent()),
    ]);
    expect(ids[0]).toBe(ids[1]);
    expect(await store.hasUnfinishedRuns('source-original')).toBe(true);
    const reloaded = new GatewayRunMetadataStore(file);
    expect(await reloaded.snapshotHostLaunch(intent())).toBe(ids[0]);
    expect(await reloaded.readPendingHostLaunches()).toHaveLength(1);
    await reloaded.recordHostRuns(ids[0], [runtime()]);
    await reloaded.recordHostRuns(ids[0], [runtime()]);
    const runs = await reloaded.reconcileRuns([]);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      appRunId: hostGatewayRunId(runtime().binding),
      agentId: 'member-alice',
      gatewayUsageRef: 'source-original',
      fundingSource: 'gettok',
      commandId: 'command-original',
    });
  });

  it('rejects a changed source, model or team under the same original command', async () => {
    const { store } = await fixture();
    await store.snapshotHostLaunch(intent());
    for (const changed of [
      intent({ gatewayUsageRef: 'source-rebound' }),
      intent({ host: { ...intent().host, selectionFingerprint: 'changed-model' } }),
      intent({ teamName: 'another-team' }),
    ])
      await expect(store.snapshotHostLaunch(changed)).rejects.toThrow('different gateway source');
    expect(await store.readPendingHostLaunches()).toHaveLength(1);
  });

  it('keeps open retries on the original destination without adopting a restart source generation', async () => {
    const { store } = await fixture();
    const host = {
      ...intent().host,
      expectedBinding: runtime().binding,
      original: {
        ownerResourceRef: 'owner-original',
        contextId: 'context-original',
        commandId: 'command-original',
        method: 'team.launch.start',
        payload: {},
      },
    };
    const id = await store.snapshotHostLaunch(intent({ host }));
    await store.markHostDispatched([id]);
    const lookup = (binding = runtime().binding) =>
      store.readHostBindingOwners('owner-original', 'context-original', [binding]);
    expect((await lookup()).map((row) => row.id)).toEqual([id]);
    expect(
      await store.readHostBindingOwners('another-owner', 'context-original', [runtime().binding])
    ).toEqual([]);
    await store.abortUnspawnedLaunch(
      id,
      'not-dispatched',
      (await store.readPendingHostLaunches()).find((row) => row.id === id)?.hostDispatchId
    );
    expect(await lookup()).toEqual([]);
    const restarted = await store.snapshotHostLaunch(
      intent({
        host: {
          ...host,
          commandId: 'command-restart',
          original: {
            ...host.original,
            commandId: 'command-restart',
            method: 'team.member.action.execute',
          },
        },
      })
    );
    await store.markHostDispatched([restarted]);
    expect(await lookup()).toEqual([]);
    const next = { ...runtime(), binding: { ...runtime().binding, generation: 'generation-next' } };
    await store.recordHostRuns(restarted, [next]);
    await store.confirmHostRunsStopped(restarted, [next.binding]);
    expect((await lookup(next.binding)).map((row) => row.id)).toEqual([restarted]);
    expect(await lookup()).toEqual([]);
  });

  it('retains a no-allocation source and fences stale results after a same-binding retry', async () => {
    const { store } = await fixture();
    const host = {
      ...intent().host,
      expectedBinding: runtime().binding,
      original: {
        ownerResourceRef: 'owner-original',
        contextId: 'context-original',
        commandId: 'command-original',
        method: 'team.launch.start',
        payload: {},
      },
    };
    const request = intent({ host });
    const id = await store.snapshotHostLaunch(request);
    await store.markHostDispatched([id]);
    const [first] = await store.readPendingHostLaunches();
    expect(first.hostDispatchId).toEqual(expect.any(String));

    await store.abortUnspawnedLaunch(id, 'no-allocation', first.hostDispatchId);
    const [settled] = await store.readHostOperation(
      'owner-original',
      'context-original',
      'launch',
      'command-original'
    );
    expect(settled.hostNoAllocation).toBe(true);
    expect(
      await store.readHostBindingOwners('owner-original', 'context-original', [runtime().binding])
    ).toEqual([expect.objectContaining({ id, gatewayUsageRef: 'source-original' })]);

    expect(await store.snapshotHostLaunch(request)).toBe(id);
    await store.markHostDispatched([id]);
    const [retry] = await store.readPendingHostLaunches();
    expect(retry.endedAt).toBeUndefined();
    expect(retry.hostNoAllocation).toBeUndefined();
    expect(retry.hostDispatchId).not.toBe(first.hostDispatchId);

    await store.abortUnspawnedLaunch(id, 'no-allocation', first.hostDispatchId);
    expect((await store.readPendingHostLaunches())[0].hostDispatchId).toBe(retry.hostDispatchId);
    await store.abortUnspawnedLaunch(id, 'no-allocation', retry.hostDispatchId);
    expect(await store.readPendingHostLaunches()).toEqual([]);
  });

  it('cleans only markers introduced by a failed publication and preserves pre-existing unknown work', async () => {
    const { store } = await fixture();
    const first = await store.snapshotHostLaunch(intent());
    const [original] = await store.markHostDispatched([first]);
    const second = await store.snapshotHostLaunch(intent({ memberName: 'bob' }));
    const prior = await store.readPendingHostLaunches();
    const originalOpen = fs.open.bind(fs);
    let injected = false;
    const open = vi.spyOn(fs, 'open').mockImplementation(async (file, flags, mode) => {
      if (String(file) === directory && !injected) {
        injected = true;
        throw Object.assign(new Error('TEST post-rename EIO'), { code: 'EIO' });
      }
      return originalOpen(file, flags, mode);
    });
    try {
      await expect(
        publishHostDispatch(store, [first, second], [first, second], prior)
      ).rejects.toThrow('post-rename EIO');
    } finally {
      open.mockRestore();
    }
    expect(await store.readPendingHostLaunches()).toEqual([
      expect.objectContaining({ id: first, hostDispatchId: original.dispatchId }),
    ]);
  });

  it('does not release a newer dispatch on a stale definitive no-dispatch receipt', async () => {
    const { store } = await fixture();
    const request = intent(),
      id = await store.snapshotHostLaunch(request);
    const [first] = await store.markHostDispatched([id]);
    await store.abortUnspawnedLaunch(id, 'not-dispatched');
    expect(await store.readPendingHostLaunches()).toHaveLength(1);
    await store.abortUnspawnedLaunch(id, 'not-dispatched', first.dispatchId);
    await store.snapshotHostLaunch(request);
    const [second] = await store.markHostDispatched([id]);
    expect(second.dispatchId).not.toBe(first.dispatchId);
    await store.abortUnspawnedLaunch(id, 'not-dispatched', first.dispatchId);
    expect(await store.readPendingHostLaunches()).toEqual([
      expect.objectContaining({ id, hostDispatchId: second.dispatchId }),
    ]);
    await store.abortUnspawnedLaunch(id, 'not-dispatched', second.dispatchId);
    expect(await store.readPendingHostLaunches()).toEqual([]);
  });

  it('keeps each project child binding in its original roster source across restart', async () => {
    const { store, file } = await fixture();
    const request = intent();
    request.host.original = {
      ownerResourceRef: request.host.ownerResourceRef,
      contextId: request.host.contextId,
      commandId: request.host.commandId,
      method: 'team.roster.replace',
      payload: {},
      handle: { handleId: 'logical-handle' },
    };
    const id = await store.snapshotHostLaunch(request);
    await store.markHostDispatched([id]);
    const first = runtime().binding;
    const second = { ...first, teamId: 'child-two', memberId: 'child-two-alice' };
    await store.recordHostCapture(id, first, 'child-one-handle');
    await store.recordHostCapture(id, second, 'child-two-handle');
    const reloaded = new GatewayRunMetadataStore(file);
    await reloaded.recordHostCapture(id, second, 'child-two-handle');
    const rows = await reloaded.readPendingHostLaunches();
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.hostCapturedBinding)).toEqual([first, second]);
    expect(rows.every((row) => row.gatewayUsageRef === request.gatewayUsageRef)).toBe(true);
    expect(
      rows.every((row) => row.host.selectionFingerprint === request.host.selectionFingerprint)
    ).toBe(true);
    await expect(
      reloaded.recordHostCapture(id, { ...second, generation: 'later' }, 'child-two-handle')
    ).rejects.toThrow('capture changed');
    for (const row of rows)
      await reloaded.recordHostRuns(
        row.id,
        [{ ...runtime(), binding: row.hostCapturedBinding! }],
        row.hostHandleId
      );
    await reloaded.confirmHostRunsStopped(rows[0].id, [first]);
    expect(await reloaded.hasUnfinishedRuns('source-original')).toBe(true);
    const [owner] = await reloaded.readHostBindingOwners(
      request.host.ownerResourceRef,
      request.host.contextId,
      [second]
    );
    expect(owner.id).toBe(rows[1].id);
    await reloaded.confirmHostRunsStopped(rows[1].id, [second]);
    expect(await reloaded.hasUnfinishedRuns('source-original')).toBe(false);
  });

  it('does not let another store recover a live original preparation', async () => {
    const { store, file } = await fixture();
    const recovery = new GatewayRunMetadataStore(file);
    const host = {
      ...intent().host,
      original: {
        ownerResourceRef: 'owner-original',
        contextId: 'context-original',
        commandId: 'command-original',
        method: 'team.launch.start',
        payload: {},
      } as const,
    };
    const request = intent({ host });
    await store.withHostPreparation('original-command', async () => {
      const id = await store.snapshotHostLaunch(request);
      await expect(recovery.recoverHostOperation('original-command', host)).rejects.toThrow(
        'File lock timeout'
      );
      expect(await recovery.hasUnfinishedRuns('source-original')).toBe(true);
      await store.markHostDispatched([id]);
    });
    await recovery.recoverHostOperation('original-command', host);
    expect(await store.hasUnfinishedRuns('source-original')).toBe(true);

    const abandoned = {
      ...host,
      commandId: 'abandoned-command',
      original: { ...host.original, commandId: 'abandoned-command' },
    };
    await store.withHostPreparation('abandoned-command', async () => {
      await store.snapshotHostLaunch(intent({ host: abandoned, gatewayUsageRef: 'abandoned' }));
    });
    await recovery.recoverHostOperation('abandoned-command', abandoned);
    expect(await recovery.hasUnfinishedRuns('abandoned')).toBe(false);
    expect(await recovery.hasUnfinishedRuns('source-original')).toBe(true);
  });

  it('finds the exact stopped capture owner before recording a runtime, including after restart', async () => {
    const { store, file } = await fixture();
    const id = await store.snapshotHostLaunch(intent());
    await store.markHostDispatched([id]);
    await store.recordHostCapture(id, runtime().binding, 'TEST-handle');
    await store.confirmHostRunsStopped(id, [runtime().binding]);
    const reloaded = new GatewayRunMetadataStore(file);
    const lookup = (binding = runtime().binding) =>
      reloaded.readHostBindingOwners('owner-original', 'context-original', [binding]);
    expect(await lookup()).toEqual([
      expect.objectContaining({
        id,
        gatewayUsageRef: 'source-original',
        hostCapturedStopped: true,
        runs: [],
        endedAt: expect.any(String),
      }),
    ]);
    expect(await lookup({ ...runtime().binding, generation: 'other-generation' })).toEqual([]);
    expect(await reloaded.hasUnfinishedRuns('source-original')).toBe(false);
    await reloaded.recordHostRuns(id, [runtime()], 'TEST-handle');
    expect((await lookup()).map((row) => row.id)).toEqual([id]);
    expect((await reloaded.reconcileRuns([]))[0]).toMatchObject({
      gatewayUsageRef: 'source-original',
      terminationConfirmed: true,
    });
  });

  it('keeps lead, teammate, preparation and launch receipts independent', async () => {
    const { store } = await fixture();
    const requests = [
      intent(),
      intent({ memberName: 'team-lead', gatewayUsageRef: 'source-lead' }),
      intent({ host: { ...intent().host, operation: 'creation-probe' } }),
      intent({ host: { ...intent().host, contextId: 'context-other' } }),
      intent({ host: { ...intent().host, ownerResourceRef: 'owner-other' } }),
    ];
    const ids = await Promise.all(requests.map((request) => store.snapshotHostLaunch(request)));
    expect(new Set(ids).size).toBe(requests.length);
    await store.confirmLaunchStopped(ids[2]);
    expect(await store.hasUnfinishedRuns('source-original')).toBe(true);
    expect(await store.hasUnfinishedRuns('source-lead')).toBe(true);
  });

  it('holds an unknown Host consumer through a legacy stop and releases only the exact receipt', async () => {
    const { store } = await fixture();
    const id = await store.snapshotHostLaunch(intent());
    await store.recordHostRuns(id, [{ ...runtime(), running: false }]);
    await store.confirmOpenCodeStopped('sandbox', [{ memberName: 'alice', stopped: true }]);
    await store.abortUnspawnedLaunch(id);
    const unknown = await store.reconcileRuns([]);
    expect(unknown[0]).toMatchObject({ status: 'unknown' });
    expect(unknown[0].terminationConfirmed).toBeUndefined();
    expect(await store.hasUnfinishedRuns('source-original')).toBe(true);
    let retired = false;
    await store.runWhenStopped('source-original', async () => {
      retired = true;
    });
    expect(retired).toBe(false);
    await store.confirmLaunchStopped(id);
    await store.runWhenStopped('source-original', async () => {
      retired = true;
    });
    expect(retired).toBe(true);
    expect(await store.readPendingHostLaunches()).toHaveLength(0);
    expect(await store.hasSourceHistory('source-original')).toBe(true);
  });

  it('never reattributes a retained Host runtime to a later binding or revives a stopped run', async () => {
    const { store, file } = await fixture();
    const old = await store.snapshotHostLaunch(intent());
    await store.recordHostRuns(old, [runtime()]);
    await store.confirmLaunchStopped(old);
    const next = await store.snapshotHostLaunch(
      intent({
        gatewayUsageRef: 'source-rebound',
        host: { ...intent().host, commandId: 'command-next' },
      })
    );
    await expect(store.recordHostRuns(next, [runtime()])).rejects.toThrow(
      'original gateway launch'
    );
    const reloaded = new GatewayRunMetadataStore(file);
    const completed = (await reloaded.reconcileRuns([])).find(
      (run) => run.gatewayUsageRef === 'source-original'
    );
    expect(completed?.endedAt).toBeDefined();
    await reloaded.recordHostRuns(old, [runtime()]);
    await reloaded.recordHostRuns(old, [{ ...runtime(), running: false }]);
    expect(
      (await reloaded.reconcileRuns([])).find((run) => run.gatewayUsageRef === 'source-original')
    ).toMatchObject({
      status: 'completed',
      terminationConfirmed: true,
      endedAt: completed?.endedAt,
      startedAt: runtime().startedAt,
    });
    await expect(
      reloaded.recordHostRuns(old, [{ ...runtime(), startedAt: '2026-12-07T00:00:00.000Z' }])
    ).rejects.toThrow('start changed');
    expect(await reloaded.hasUnfinishedRuns('source-original')).toBe(false);
    await expect(
      reloaded.recordHostRuns(old, [
        {
          ...runtime(),
          binding: { ...runtime().binding, generation: 'new-generation' },
        },
      ])
    ).rejects.toThrow('completed Host gateway launch');
  });

  it('preserves exact start and member identity and writes no extra credential-shaped input', async () => {
    const { store, file } = await fixture();
    const request = {
      ...intent(),
      apiKey: 'synthetic-secret',
      host: { ...intent().host, token: 'synthetic-token' },
    };
    const id = await store.snapshotHostLaunch(request);
    const run = {
      ...runtime(),
      binding: { ...runtime().binding, apiKey: 'synthetic-runtime-secret' },
    };
    await store.recordHostRuns(id, [run]);
    await expect(
      store.recordHostRuns(id, [{ ...runtime(), startedAt: '2026-12-07T00:00:00.000Z' }])
    ).rejects.toThrow('start changed');
    await expect(
      store.recordHostRuns(id, [
        { ...runtime(), binding: { ...runtime().binding, memberId: 'another-member' } },
      ])
    ).rejects.toThrow('owner changed');
    expect(await readFile(file, 'utf8')).not.toContain('synthetic-');
  });

  it('keeps a pre-allocation capture separate from runtime evidence across restart', async () => {
    const { store, file } = await fixture();
    const id = await store.snapshotHostLaunch(intent());
    await store.abortUnspawnedLaunch(id);
    await expect(store.markHostDispatched([id])).rejects.toThrow('preparation has ended');
    expect(await store.snapshotHostLaunch(intent())).toBe(id);
    await store.markHostDispatched([id]);
    await store.recordHostCapture(id, runtime().binding, 'TEST-handle');
    const reloaded = new GatewayRunMetadataStore(file);
    const [row] = await reloaded.readPendingHostLaunches();
    expect(row).toMatchObject({
      hostDispatched: true,
      hostCapturedBinding: runtime().binding,
      hostHandleId: 'TEST-handle',
      runs: [],
    });
    await expect(
      reloaded.recordHostCapture(id, { ...runtime().binding, generation: 'another' }, 'TEST-handle')
    ).rejects.toThrow('capture changed');
    await reloaded.recordHostRuns(id, [runtime()], 'TEST-handle');
    await reloaded.confirmHostRunsStopped(id, [{ ...runtime().binding, generation: 'another' }]);
    expect(await reloaded.hasUnfinishedRuns('source-original')).toBe(true);
    await reloaded.confirmHostRunsStopped(id, [runtime().binding]);
    expect(await reloaded.hasUnfinishedRuns('source-original')).toBe(false);
  });

  it('does not let legacy discovery or native stop adopt a Host consumer', async () => {
    const { store } = await fixture();
    const id = await store.snapshotHostLaunch(intent({ providerId: 'codex' }));
    await store.recordHostRuns(id, [runtime()]);
    await store.confirmNativeTeamStopped('sandbox');
    const [legacy] = await store.reconcileRuns([
      {
        appRunId: 'legacy-run',
        teamName: 'sandbox',
        agentName: 'alice',
        providerId: 'codex',
        runtimeKind: 'codex',
        startedAt: '2099-01-01T00:00:00.000Z',
        status: 'running',
        source: 'team_launch_state',
        sources: [],
      },
    ]);
    expect(legacy.gatewayUsageRef).toBeUndefined();
    expect(await store.hasUnfinishedRuns('source-original')).toBe(true);
  });
});
