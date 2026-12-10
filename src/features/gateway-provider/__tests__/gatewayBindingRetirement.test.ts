import { describe, expect, it } from 'vitest';

import {
  completePurgeRetirement,
  preparePurgeRetirement,
  retireGatewayBindings,
} from '../main/application/gatewayBindingRetirement';

import type { GatewayProviderStorePort } from '../core/application/ports';
import type { GatewayProviderState } from '../core/domain';

describe('Gateway purge retirement identity', () => {
  it('does not let a delayed completion for an old owner retire a reused command ID', async () => {
    const state: GatewayProviderState = {
      schemaVersion: 1,
      profiles: [],
      sources: [],
      bindings: [
        {
          teamName: 'team-b',
          memberName: 'alice',
          profileId: 'profile-b',
          apiKeyRef: 'key-b',
          gatewayUsageRef: 'usage-b',
          boundAt: '2026-12-09T00:00:00.000Z',
        },
      ],
    };
    const store = {
      mutate: async <T>(change: (current: GatewayProviderState) => T | Promise<T>) => change(state),
      read: async () => structuredClone(state),
    } as unknown as GatewayProviderStorePort;
    const clock = { now: () => new Date('2026-12-09T00:00:01.000Z') };
    const oldIntent = {
      commandId: 'reused-command',
      teamName: 'team-a',
      expectedRevision: 'a'.repeat(64),
      ownerResourceRef: 'owner-a',
      contextId: 'context-a',
      handleId: 'handle-a',
    };
    const newIntent = {
      commandId: 'reused-command',
      teamName: 'team-b',
      expectedRevision: 'b'.repeat(64),
      ownerResourceRef: 'owner-b',
      contextId: 'context-b',
      handleId: 'handle-b',
    };

    await preparePurgeRetirement(store, oldIntent);
    await completePurgeRetirement(store, clock, oldIntent);
    await preparePurgeRetirement(store, newIntent);

    expect(await completePurgeRetirement(store, clock, oldIntent)).toBe(0);
    expect(state.pendingTeamRetirements).toHaveLength(1);
    expect(state.pendingTeamRetirements?.[0]).toMatchObject(newIntent);
    expect(state.bindings).toHaveLength(1);
    expect(state.bindings[0]).toMatchObject({
      teamName: 'team-b',
      memberName: 'alice',
      gatewayUsageRef: 'usage-b',
    });
  });
});

describe('Gateway saved receipt under a replacement draft', () => {
  function fixture() {
    const previous = {
      profileId: 'TEST-profile-A',
      apiKeyRef: 'TEST-key-A',
      gatewayUsageRef: 'TEST-source-A',
      boundAt: '2026-12-09T00:00:00.000Z',
    };
    const candidate = {
      teamName: 'sandbox',
      memberName: 'alice',
      profileId: 'TEST-profile-B',
      apiKeyRef: 'TEST-key-B',
      gatewayUsageRef: 'TEST-source-B',
      boundAt: '2026-12-09T00:00:01.000Z',
      draftOwner: 'TEST-editor',
      draftChange: { kind: 'replacement' as const, previous },
    };
    const state: GatewayProviderState = {
      schemaVersion: 2,
      profiles: [],
      bindings: [candidate],
      sources: [previous, candidate].map((binding) => ({
        gatewayUsageRef: binding.gatewayUsageRef,
        canonicalEndpoint: 'https://gateway.test',
        allowPrivateNetwork: false,
        keyFingerprint: binding.apiKeyRef,
        secretStorageRef: binding.apiKeyRef,
        teamName: 'sandbox',
        memberName: 'alice',
        firstUsageDay: '2026-12-09',
        createdAt: binding.boundAt,
        lastBoundAt: binding.boundAt,
        hasActiveBinding: true,
        hasRuntimeArtifact: binding === previous,
      })),
    };
    const store: GatewayProviderStorePort = {
      read: async () => structuredClone(state),
      mutate: async (change, assertCurrent) => {
        assertCurrent?.();
        return change(state);
      },
    };
    const receipt = {
      memberName: 'alice',
      gatewayUsageRef: candidate.gatewayUsageRef,
      boundAt: candidate.boundAt,
      previous: { gatewayUsageRef: previous.gatewayUsageRef, boundAt: previous.boundAt },
    };
    const clock = { now: () => new Date('2026-12-09T00:00:02.000Z') };
    return { state, store, receipt, clock };
  }

  it('retires the exact candidate and previous saved source while retaining artifact custody', async () => {
    const f = fixture();
    await retireGatewayBindings(f.store, f.clock, 'sandbox', [f.receipt]);
    expect(f.state.bindings).toEqual([]);
    expect(f.state.sources.map((source) => source.hasActiveBinding)).toEqual([false, false]);
    expect(f.state.sources[0].hasRuntimeArtifact).toBe(true);
    expect(
      f.state.sources.every((source) => source.lastUnboundAt === f.clock.now().toISOString())
    ).toBe(true);
  });

  it.each(['candidate-ref', 'candidate-time', 'previous-ref', 'previous-time'] as const)(
    'preserves both sources if %s changed after the Host removal capture',
    async (changed) => {
      const f = fixture(),
        current = f.state.bindings[0];
      if (changed === 'candidate-ref') current.gatewayUsageRef = 'TEST-rebound-candidate';
      if (changed === 'candidate-time') current.boundAt = '2026-12-09T00:00:03.000Z';
      if (changed === 'previous-ref')
        current.draftChange!.previous!.gatewayUsageRef = 'TEST-rebound-previous';
      if (changed === 'previous-time')
        current.draftChange!.previous!.boundAt = '2026-12-09T00:00:03.000Z';
      const before = structuredClone(f.state);
      await retireGatewayBindings(f.store, f.clock, 'sandbox', [f.receipt]);
      expect(f.state).toEqual(before);
    }
  );

  it('keeps exact top-level retirement compatible without a previous receipt', async () => {
    const f = fixture();
    const { previous: _previous, ...receipt } = f.receipt;
    await retireGatewayBindings(f.store, f.clock, 'sandbox', [receipt]);
    expect(f.state.bindings).toEqual([]);
    expect(f.state.sources.every((source) => !source.hasActiveBinding)).toBe(true);
  });
});
