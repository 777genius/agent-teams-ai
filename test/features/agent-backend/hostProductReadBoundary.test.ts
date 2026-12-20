import { describe, expect, it, vi } from 'vitest';

import { createHostBackendRenderer } from '../../../src/features/agent-backend/renderer/createHostBackendRenderer';
import { hostTeamSelectionKey } from '../../../src/features/agent-backend/renderer/hostTeamRouting';

import type {
  AgentBackendApi,
  BackendOperationRequest,
} from '../../../src/features/agent-backend/contracts/operations';
import type { BackendTeamSnapshot } from '../../../src/features/agent-backend/contracts/teamSnapshot';
import type { TeamsAPI } from '@shared/types/api';
function deferred<T>() {
  let resolve!: (value: T) => void;
  return {
    promise: new Promise<T>((done) => {
      resolve = done;
    }),
    resolve,
  };
}
const handle = { handleId: 'TEST-original-owner' },
  key = hostTeamSelectionKey(handle.handleId),
  revision = 'a'.repeat(64);
/** A genuine effect the fixture holds in flight until `effect` resolves. */
const GATED_EFFECT = 'TEST-gated-effect';
const settings = {
  autoAllowAll: false,
  autoAllowFileEdits: false,
  autoAllowSafeBash: false,
  timeoutAction: 'wait' as const,
  timeoutSeconds: 30,
};
function fixture() {
  const policy = deferred<void>(),
    policyStarted = deferred<void>(),
    reading = deferred<void>(),
    releaseRead = deferred<void>(),
    effect = deferred<void>(),
    effectStarted = deferred<void>();
  const snapshot: BackendTeamSnapshot = {
    teamName: 'TEST-team',
    revision,
    feed: { streamId: 'TEST-stream', sequence: 0, cursor: 'TEST-cursor' },
    members: [{ name: 'lead', role: 'lead' }],
    tasks: [],
    messages: [],
    kanbanState: { teamName: 'TEST-team', tasks: {}, reviewers: [] },
  };
  let current = true;
  let discoveryGate: Promise<void> | undefined;
  const source: AgentBackendApi = {
    getConnections: vi.fn<AgentBackendApi['getConnections']>(async () => {
      await discoveryGate;
      return { state: 'ready', bindings: [{ handle, label: 'TEST-team', members: [] }] };
    }),
    invoke: vi.fn<AgentBackendApi['invoke']>(async (request) => {
      if (request.commandId === GATED_EFFECT) {
        effectStarted.resolve();
        await effect.promise;
        return { ok: false, code: 'hold', outcome: 'unknown' };
      }
      if (request.operation === 'runtime.approval.settings.update') {
        policyStarted.resolve();
        await policy.promise;
        return { ok: true, value: { settings: request.payload.settings } };
      }
      if (request.operation === 'team.snapshot')
        return { ok: true, value: structuredClone(snapshot) };
      // Launch history without a current launch stays unknown: the Host refuses its released proof.
      if (request.operation === 'team.launch.read' && request.payload.requireReleased)
        return { ok: false, code: 'hold', outcome: 'unknown' };
      if (request.operation === 'team.launch.read') {
        reading.resolve();
        await releaseRead.promise;
        return { ok: true, value: null };
      }
      if (request.operation === 'process.list') return { ok: true, value: [] };
      if (request.operation === 'team.roster.read')
        return {
          ok: true,
          value: {
            revision,
            members: [
              {
                memberId: 'TEST-lead',
                name: 'lead',
                role: 'lead',
                settings: {},
                settingsFingerprint: revision,
              },
            ],
            removedMembers: [],
          },
        };
      if (request.operation === 'team.launch.model.configuration.read')
        return {
          ok: true,
          value: { source: { sourceId: 'TEST-source', rosterRevision: revision }, members: [] },
        };
      return { ok: false, code: 'hold', outcome: 'unknown' };
    }),
  };
  const legacy = { getData: vi.fn(), updateToolApprovalSettings: vi.fn() } as unknown as TeamsAPI;
  const api = createHostBackendRenderer(legacy, source, () => () => current);
  return {
    api,
    source,
    legacy,
    policy,
    policyStarted,
    reading,
    releaseRead,
    effect,
    effectStarted,
    revoke: () => {
      current = false;
    },
    /** Holds every connection discovery started from now on until the returned release. */
    holdDiscovery: () => {
      const gate = deferred<void>();
      discoveryGate = gate.promise;
      return () => {
        discoveryGate = undefined;
        gate.resolve();
      };
    },
  };
}
describe('original Team selection while approval settings synchronize', () => {
  it('keeps product reads valid when the automatic policy ACK arrives between snapshot and runtime/roster reads', async () => {
    const f = fixture();
    const update = f.api.teams.updateToolApprovalSettings(key, settings);
    await f.policyStarted.promise;
    const pending = f.api.teams.getData(key);
    await f.reading.promise;
    f.policy.resolve();
    await update;
    f.releaseRead.resolve();
    await expect(pending).resolves.toMatchObject({ teamName: key, tasks: [], processes: [] });
    // One read each, plus the released proof for the absent launch; nothing is retried.
    expect(f.source.invoke).toHaveBeenCalledTimes(6);
    expect(f.legacy.getData).not.toHaveBeenCalled();
    expect(f.legacy.updateToolApprovalSettings).not.toHaveBeenCalled();
  });
  it.each<BackendOperationRequest>([
    // SDK-free saved-model configuration read.
    {
      handle,
      commandId: 'TEST-model-read',
      operation: 'team.launch.model.configuration.read',
      payload: {},
    },
    // A review WAL recovery changes review state only.
    {
      handle,
      commandId: 'TEST-review-recovery',
      operation: 'review.recovery.read',
      payload: { scope: {} as never },
    },
    // Team reads call the roster read inside their own read fence.
    { handle, commandId: 'TEST-roster-read', operation: 'team.roster.read', payload: {} },
  ])(
    'keeps a pending product read valid but ends open discovery across the Team-read-preserving $operation',
    async (request) => {
      const f = fixture(),
        pending = f.api.teams.getData(key);
      await f.reading.promise;
      const release = f.holdDiscovery();
      const discoveries = vi.mocked(f.source.getConnections).mock.calls.length;
      const open = f.api.backend.observeConnections!();
      await f.api.backend.invoke(request);
      // The effect may change bindings, so a later observer never joins the open discovery.
      const after = f.api.backend.observeConnections!();
      expect(f.source.getConnections).toHaveBeenCalledTimes(discoveries + 2);
      release();
      await Promise.all([open, after]);
      f.releaseRead.resolve();
      await expect(pending).resolves.toMatchObject({ teamName: key, tasks: [] });
    }
  );
  it.each<BackendOperationRequest>([
    {
      handle,
      commandId: 'TEST-start',
      operation: 'team.launch.start',
      payload: { launchId: 'TEST-launch', rosterRevision: revision },
    },
    {
      handle,
      commandId: 'TEST-task',
      operation: 'task.assign',
      payload: { taskId: 'TEST-task', owner: 'lead' },
    },
    // Named like a read, but observing an absent process completes a requested terminate.
    {
      handle,
      commandId: 'TEST-process-lookup',
      operation: 'process.lookup',
      payload: { originalCommandId: 'TEST-terminate' },
    },
    {
      handle,
      commandId: 'TEST-interaction',
      operation: 'runtime.interaction',
      payload: {
        memberId: 'TEST-lead',
        expectedGeneration: '1',
        inputId: 'TEST-input',
        interactionRef: 'TEST-ref',
        reply: { kind: 'permission', decision: 'deny' },
      },
    },
  ])('still refuses a stale product read across genuine $operation control', async (request) => {
    const f = fixture(),
      pending = f.api.teams.getData(key);
    const rejected = expect(pending).rejects.toThrow('mutation boundary');
    await f.reading.promise;
    await f.api.backend.invoke(request);
    f.releaseRead.resolve();
    await rejected;
  });
  it('ends discovery and refuses a product read that began while a genuine effect was in flight', async () => {
    const f = fixture(),
      effect = f.api.backend.invoke({
        handle,
        commandId: GATED_EFFECT,
        operation: 'task.assign',
        payload: { taskId: 'TEST-task', owner: 'lead' },
      });
    await f.effectStarted.promise;
    const pending = f.api.teams.getData(key),
      rejected = expect(pending).rejects.toThrow('mutation boundary');
    await f.reading.promise;
    const release = f.holdDiscovery();
    const discoveries = vi.mocked(f.source.getConnections).mock.calls.length;
    const during = f.api.backend.observeConnections!();
    f.effect.resolve();
    await effect;
    // Both reads began after the effect was dispatched, so only its completion can end them.
    const after = f.api.backend.observeConnections!();
    expect(f.source.getConnections).toHaveBeenCalledTimes(discoveries + 2);
    release();
    await Promise.all([during, after]);
    f.releaseRead.resolve();
    await rejected;
  });
  it('keeps original scope refusal even when only a policy update is in flight', async () => {
    const f = fixture(),
      update = f.api.teams.updateToolApprovalSettings(key, settings);
    await f.policyStarted.promise;
    const pending = f.api.teams.getData(key),
      rejected = expect(pending).rejects.toThrow(/Team context changed|forbidden/);
    await f.reading.promise;
    f.revoke();
    f.policy.resolve();
    await expect(update).rejects.toThrow();
    f.releaseRead.resolve();
    await rejected;
  });
});
