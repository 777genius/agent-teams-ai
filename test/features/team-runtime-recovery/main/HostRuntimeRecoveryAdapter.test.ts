// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DispatchDueRecoveries, ObserveRecoveryOutcome, ObserveRuntimeFailure } from '@features/team-runtime-recovery/core/application';
import { HostRuntimeRecoveryAdapter, JsonTeamRuntimeRecoveryRepository, TeamRuntimeRecoveryStorePaths } from '@features/team-runtime-recovery/main';
import { afterEach, describe, expect, it } from 'vitest';

import type { CapturedHostReadScope } from '@features/agent-backend/main';
import type { RuntimeRecoveryJob } from '@features/team-runtime-recovery/core/application';

describe('Host recovery through the existing job budget', () => {
  const roots: string[] = [];
  afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

  it('uses one job for a 503 then output limit, and observes the original completed recovery', async () => {
    const root = await mkdtemp(join(tmpdir(), 'TEST-host-recovery-')); roots.push(root);
    const repository = new JsonTeamRuntimeRecoveryRepository(new TeamRuntimeRecoveryStorePaths(root));
    const config = { transientErrorsEnabled: true, rateLimitsEnabled: true, initialDelaySeconds: 15, maxAttempts: 2 };
    let now = Date.parse('2027-01-01T00:00:00.000Z');
    const clock = { now: () => new Date(now) };
    const hash = { sha256Hex: (value: string) => createHash('sha256').update(value).digest('hex') };
    const binding = { handle: { handleId: 'TEST-handle' }, label: 'TEST-team',
      ownerResourceRef: 'TEST-owner', teamResourceRef: 'TEST-team-ref',
      members: [{ memberId: 'TEST-member', label: 'alice' }] };
    const snapshot = { state: 'ready' as const, bindings: [binding] };
    const inputs: { inputId: string; phase: string; terminal?: 'failed' | 'succeeded'; terminalCode?: 'unavailable' | 'output-limit' }[] = [
      { inputId: 'TEST-original-input', phase: 'terminal', terminal: 'failed', terminalCode: 'unavailable' },
    ];
    const sources = new Map([['TEST-original-input', 'TEST-original-message']]);
    const receipts = new Map<string, { inputId: string; text: string }>();
    let current = true;
    const feature = {
      initialize: async () => {}, discoverBindings: async () => snapshot, listBindings: () => snapshot,
      authorizeHandle: () => current,
      originalTeamOperations: { matchesNativeTeam: () => true },
      facade: { invoke: async (request: { operation: string; commandId: string; payload: Record<string, string> }) => {
        if (!current) return { ok: false, code: 'forbidden', outcome: 'not-dispatched' };
        if (request.operation === 'team.identity.read') return { ok: true, value: { kind: 'team_identity', teamName: 'TEST-team' } };
        if (request.operation === 'team.roster.read') return { ok: true, value: { members: [{ memberId: 'TEST-member', name: 'alice', role: 'member', settings: {} }] } };
        if (request.operation === 'runtime.read') {
          const inputId = request.payload.recoveryInputId;
          return { ok: true, value: { memberId: 'TEST-member', generation: '1', phase: 'allocated', sealed: false,
            custody: 'owned', nativeReady: true, attached: true, inputs: structuredClone(inputs), interactions: [],
            ...(inputId ? { recoveryEffects: 'none', recoverySourceMessageId: sources.get(inputId) } : {}) } };
        }
        if (request.operation === 'runtime.recovery.send') {
          let receipt = receipts.get(request.commandId);
          if (!receipt) {
            receipt = { inputId: `delivery-${request.commandId}`, text: request.payload.text! };
            receipts.set(request.commandId, receipt);
            sources.set(receipt.inputId, request.commandId);
            inputs.push({ inputId: receipt.inputId, phase: 'consumed' });
          }
          return { ok: true, value: { operation: 'message.send', commandId: request.commandId,
            phase: 'completed', messageId: request.commandId, deliveryId: receipt.inputId } };
        }
        if (request.operation === 'command.lookup') {
          const receipt = receipts.get(request.commandId);
          return { ok: true, value: receipt ? { operation: 'message.send', commandId: request.commandId,
            phase: 'completed', messageId: request.commandId, deliveryId: receipt.inputId,
            messageDelivery: { memberId: 'TEST-member', generation: '1', inputId: receipt.inputId } } : null };
        }
        throw new Error(`Unexpected ${request.operation}`);
      } },
    };
    const scope = { selected: true, contextId: 'local', isCurrent: () => current, feature } as unknown as CapturedHostReadScope & { selected: boolean };
    const host = new HostRuntimeRecoveryAdapter({ captureScope: () => scope, repository, getConfig: () => config, now: clock.now });
    const observe = new ObserveRuntimeFailure({ clock, hash, config: { getConfig: () => config }, repository });
    const outcomes = new ObserveRecoveryOutcome({ clock, repository });
    const dispatch = new DispatchDueRecoveries({ clock, hash, config: { getConfig: () => config }, repository, target: host, delivery: host });
    const scan = async () => {
      const result = await host.scan();
      for (const signal of result.signals) await observe.execute(signal);
      for (const row of result.completed) await outcomes.markCompleted({ teamName: row.teamName, recoveryMessageId: row.messageId });
    };
    await scan();
    let state = await repository.read('TEST-team');
    expect(state.jobs).toHaveLength(1);
    const id = state.jobs[0]!.id;
    now += 20_000;
    await dispatch.execute({ teamNames: ['TEST-team'], claimedBy: 'TEST-desktop' });
    state = await repository.read('TEST-team');
    expect(state.jobs[0]).toMatchObject({ id, status: 'awaiting_outcome', attempt: 1 });
    const first = inputs.at(-1)!; first.phase = 'terminal'; first.terminal = 'failed'; first.terminalCode = 'output-limit';
    await scan();
    state = await repository.read('TEST-team');
    expect(state.jobs).toHaveLength(1);
    expect(state.jobs[0]).toMatchObject({ id, status: 'pending', attempt: 1, signal: { providerCode: 'output-limit' } });
    now += 60_000;
    await dispatch.execute({ teamNames: ['TEST-team'], claimedBy: 'TEST-desktop' });
    state = await repository.read('TEST-team');
    expect(state.jobs[0]).toMatchObject({ id, status: 'awaiting_outcome', attempt: 2 });
    expect(receipts.size).toBe(2);
    expect([...receipts.values()].at(-1)!.text).toMatch(/smaller/i);
    const second = inputs.at(-1)!; second.phase = 'terminal'; second.terminal = 'succeeded';
    await scan(); await scan();
    state = await repository.read('TEST-team');
    expect(state.jobs).toHaveLength(1);
    expect(state.jobs[0]).toMatchObject({ id, status: 'completed', attempt: 2 });
    expect(receipts.size).toBe(2);
    current = false;
    expect((await host.scan()).signals).toEqual([]);
  });
});

describe('Host recovery refusals and repeated sweeps', () => {
  const job = {
    id: 'TEST-job',
    attempt: 1,
    signal: {
      contextId: 'local',
      teamName: 'TEST-team',
      memberName: 'alice',
      targetKind: 'member',
      providerCode: 'unavailable',
      failedMessageId: 'TEST-original-message',
      host: {
        handleId: 'TEST-handle',
        ownerResourceRef: 'TEST-owner',
        teamResourceRef: 'TEST-team-ref',
        memberId: 'TEST-member',
        generation: '1',
        inputId: 'TEST-original-input',
      },
    },
  } as unknown as RuntimeRecoveryJob;
  const config = { transientErrorsEnabled: true, rateLimitsEnabled: true, initialDelaySeconds: 15, maxAttempts: 2 };
  const binding = { handle: { handleId: 'TEST-handle' }, label: 'TEST-team',
    ownerResourceRef: 'TEST-owner', teamResourceRef: 'TEST-team-ref',
    members: [{ memberId: 'TEST-member', label: 'alice' }] };
  const feature = (reply: unknown, teamName = 'TEST-team') => {
    const snapshot = { state: 'ready' as const, bindings: [binding] };
    return { initialize: async () => {}, discoverBindings: async () => snapshot, listBindings: () => snapshot,
      authorizeHandle: () => true, originalTeamOperations: { matchesNativeTeam: () => true },
      facade: { invoke: async (request: { operation: string }) =>
        request.operation === 'team.identity.read'
          ? { ok: true, value: { kind: 'team_identity', teamName } }
          : reply } };
  };

  it('stops retrying when the original Team identity moved', async () => {
    const root = await mkdtemp(join(tmpdir(), 'TEST-host-recovery-')); 
    try {
      const repository = new JsonTeamRuntimeRecoveryRepository(new TeamRuntimeRecoveryStorePaths(root));
      const scope = { selected: true, contextId: 'local', isCurrent: () => true,
        feature: feature(null, 'TEST-other-team') } as unknown as CapturedHostReadScope & { selected: boolean };
      const host = new HostRuntimeRecoveryAdapter({ captureScope: () => scope, repository, getConfig: () => config, now: () => new Date() });
      expect(await host.preflight(job)).toEqual({ ok: false, retryable: false, reason: 'host_source_changed' });
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('stops retrying when the Host refuses the recovery command', async () => {
    const root = await mkdtemp(join(tmpdir(), 'TEST-host-recovery-'));
    try {
      const repository = new JsonTeamRuntimeRecoveryRepository(new TeamRuntimeRecoveryStorePaths(root));
      const scope = { selected: true, contextId: 'local', isCurrent: () => true,
        feature: feature({ ok: false, code: 'forbidden', outcome: 'not-dispatched' }) } as unknown as CapturedHostReadScope & { selected: boolean };
      const host = new HostRuntimeRecoveryAdapter({ captureScope: () => scope, repository, getConfig: () => config, now: () => new Date() });
      expect(await host.deliver({ job, text: 'TEST continue' } as unknown as Parameters<typeof host.deliver>[0]))
        .toEqual({ ok: false, retryable: false, reason: 'host_rejected' });
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
