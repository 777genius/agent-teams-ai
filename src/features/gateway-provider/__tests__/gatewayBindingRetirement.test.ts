import { describe, expect, it } from 'vitest';

import {
  completePurgeRetirement,
  preparePurgeRetirement,
} from '../main/application/gatewayBindingRetirement';

import type { GatewayProviderStorePort } from '../main/core/application/ports';
import type { GatewayProviderState } from '../main/core/domain';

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
      mutate: async <T>(change: (current: GatewayProviderState) => T | Promise<T>) =>
        change(state),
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
