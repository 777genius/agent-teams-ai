// @vitest-environment node
import { resolve } from 'node:path';

import { DEFAULT_HOST_LIMITS } from '@agent-teams/legacy-agent-host/contracts';
import { describe, expect, it, vi } from 'vitest';

import { readOriginalHostTeamOperation } from '../../../src/features/agent-backend/main/infrastructure/readOriginalHostTeamOperation';

import type { HostTeamOperation } from '../../../src/features/agent-backend/main';
import type { BackendOwnerRouter } from '../../../src/features/agent-backend/main/application/BackendOwnerRouter';
import type { CapturedTeamRegistry } from '../../../src/features/agent-backend/main/infrastructure/CapturedTeamRegistry';

function fixture() {
  const owner = { ownerId: 'TEST-owner', revision: 'TEST-revision' };
  const scope = {
    projectId: 'TEST-project',
    workspaceId: 'TEST-workspace',
    teamId: 'TEST-team',
    runId: 'TEST-run',
    memberId: 'TEST-member',
    generation: 'TEST-generation',
  };
  const router = {
    ownerDisplayRef: vi.fn(() => 'TEST-original-owner'),
    startOwner: vi.fn<BackendOwnerRouter['startOwner']>(async () => ({
      protocolVersion: 1,
      buildId: 'TEST-build',
      hostIncarnation: 'TEST-incarnation',
      capabilities: [],
      limits: DEFAULT_HOST_LIMITS,
    })),
    request: vi.fn<BackendOwnerRouter['request']>(async () => ({ ok: true, value: null })),
  };
  const registry = {
    lookup: vi.fn<CapturedTeamRegistry['lookup']>(async () => null),
    lookupCreation: vi.fn<CapturedTeamRegistry['lookupCreation']>(async () => null),
    prepareCreation: vi.fn<CapturedTeamRegistry['prepareCreation']>(async (action, input) => ({
      preparationId: input.preparationId,
      draftDigest: 'a'.repeat(64),
      ready: false,
      probes: [
        {
          memberName: 'team-lead',
          commandId: 'TEST-probe',
          model: 'TEST/model',
          phase: action === 'probe.cancel' ? 'cancelled' : 'running',
          ok: false,
          expiresAt: 100,
        },
      ],
    })),
  };
  const options = {
    router,
    definitions: [
      {
        handleId: 'TEST-handle',
        owner,
        contextId: 'TEST-context',
        scope,
        label: 'TEST-label',
        members: [],
      },
    ],
    registry: vi.fn(async () => ({ client: registry, owner })),
    authorize: vi.fn(() => true),
  };
  const operation: HostTeamOperation = {
    ownerResourceRef: 'TEST-original-owner',
    contextId: 'TEST-context',
    handle: { handleId: 'TEST-handle' },
    commandId: 'TEST-original-command',
    method: 'runtime.open',
    payload: { memberId: 'TEST-member', expectedGeneration: 'TEST-generation' },
  };
  return { router, registry, options, operation };
}

describe('Host gateway original-operation reads', () => {
  it.each<[string, HostTeamOperation['payload'], string]>([
    [
      'runtime.open',
      { memberId: 'TEST-member', expectedGeneration: 'TEST-generation' },
      'runtime.read',
    ],
    [
      'runtime.dispatch',
      { memberId: 'TEST-member', expectedGeneration: 'TEST-generation' },
      'runtime.read',
    ],
    [
      'team.launch.start',
      { launchId: 'TEST-launch', rosterRevision: 'TEST-roster' },
      'team.launch.read',
    ],
    [
      'team.launch.retry',
      { launchId: 'TEST-launch', rosterRevision: 'TEST-roster' },
      'team.launch.read',
    ],
    [
      'team.member.action.execute',
      { launchId: 'TEST-launch', memberId: 'TEST-member' },
      'team.member.action.lookup',
    ],
    [
      'team.roster.replace',
      { expectedRevision: 'a'.repeat(64), members: [{ name: 'alice' }] },
      'team.roster.lookup',
    ],
    [
      'team.launch.configuration.read',
      { launchId: 'TEST-launch' },
      'team.launch.configuration.read',
    ],
  ])(
    'reads %s through an explicit control method without invoking work',
    async (method, payload, readMethod) => {
      const f = fixture();
      await readOriginalHostTeamOperation(
        { ...f.operation, method, payload },
        undefined,
        f.options
      );
      expect(f.router.request).toHaveBeenCalledExactlyOnceWith(
        f.operation.handle,
        expect.objectContaining({
          method: readMethod,
          control: true,
          commandId: f.operation.commandId,
        })
      );
      const request = f.router.request.mock.calls[0][1];
      if (method === 'team.member.action.execute')
        expect(request.payload).toEqual({
          launchId: 'TEST-launch',
          memberId: 'TEST-member',
          originalCommandId: f.operation.commandId,
        });
      if (method === 'team.roster.replace') expect(request.liveRoster).toEqual({ phase: 'read' });
    }
  );

  it('does not replace a missing original runtime generation with the current generation', async () => {
    const f = fixture();
    await expect(
      readOriginalHostTeamOperation(
        { ...f.operation, payload: { memberId: 'TEST-member' } },
        undefined,
        f.options
      )
    ).rejects.toMatchObject({ code: 'hold', outcome: 'unknown' });
    expect(f.router.request).not.toHaveBeenCalled();
  });

  it.each(['owner', 'context', 'handle', 'guard'] as const)(
    'refuses a changed original %s before a control request',
    async (changed) => {
      const f = fixture();
      if (changed === 'owner') f.router.ownerDisplayRef.mockReturnValue('TEST-replacement-owner');
      if (changed === 'context') f.operation.contextId = 'TEST-other-context';
      if (changed === 'handle') f.options.authorize.mockReturnValue(false);
      await expect(
        readOriginalHostTeamOperation(
          f.operation,
          { isCurrent: () => changed !== 'guard' },
          f.options
        )
      ).rejects.toMatchObject({ code: 'forbidden' });
      expect(f.router.request).not.toHaveBeenCalled();
    }
  );

  it('retains exact creation input for lost-ACK lookup and exact preparation for probe polling', async () => {
    const f = fixture();
    const { handle: _handle, ...owner } = f.operation;
    const payload = {
      preparationId: 'TEST-preparation',
      draft: {
        contextId: owner.contextId,
        teamName: 'TEST-authored',
        members: [],
        savedSettings: { cwd: resolve('TEST-workspace'), providerId: 'opencode', model: 'TEST/model' },
      },
    };
    const original = { ...owner, method: 'team.creation.submit', payload };
    await readOriginalHostTeamOperation(original, undefined, f.options);
    expect(f.registry.lookupCreation).toHaveBeenCalledExactlyOnceWith(
      original.commandId,
      payload,
      undefined
    );
    await readOriginalHostTeamOperation(
      { ...original, method: 'team.creation.prepare', commandId: payload.preparationId },
      undefined,
      f.options
    );
    expect(f.registry.prepareCreation).toHaveBeenCalledExactlyOnceWith(
      'probe.read',
      payload,
      undefined
    );
    expect(f.router.request).not.toHaveBeenCalled();
  });

  it('refuses cleanup or unknown work methods instead of guessing a lookup protocol', async () => {
    const f = fixture();
    await expect(
      readOriginalHostTeamOperation(
        { ...f.operation, method: 'runtime.stop' },
        undefined,
        f.options
      )
    ).rejects.toMatchObject({ code: 'invalid-binding' });
    expect(f.router.request).not.toHaveBeenCalled();
  });
});
