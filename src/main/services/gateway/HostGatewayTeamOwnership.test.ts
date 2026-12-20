// @vitest-environment node
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { capturedHostTeamReadsFixture } from '../../../../test/features/agent-backend/fixtures/capturedHostTeamReadsFixture';

import {
  confirmedHostRosterRevision,
  createGatewayDraftMembershipReader,
  createGatewayManagedModelMembershipReader,
  createHostGatewayTeamOwnership,
} from './HostGatewayTeamOwnership';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

function fixture() {
  const host = capturedHostTeamReadsFixture();
  cleanup.push(host.dispose);
  const capture = vi.fn(host.capture);
  const legacyMemberSaved = vi.fn(async () => false);
  return {
    ...host,
    capture,
    legacyMemberSaved,
    gateway: createHostGatewayTeamOwnership(capture, legacyMemberSaved),
  };
}

describe('confirmed Host roster receipt', () => {
  const revision = 'a'.repeat(64);
  const commandId = 'TEST-roster';
  it('accepts only the original command and its valid revision', () => {
    expect(
      confirmedHostRosterRevision({ ok: true, value: { commandId, revision } }, commandId)
    ).toBe(revision);
  });
  it.each([
    null,
    { ok: false, code: 'hold', outcome: 'unknown' },
    { ok: true, value: null },
    { ok: true, value: { commandId: 'another-command', revision } },
    { ok: true, value: { commandId, revision: 'not-a-revision' } },
  ])('refuses non-receipts %j', (result) => {
    expect(confirmedHostRosterRevision(result, commandId)).toBeUndefined();
  });
});

describe('gateway ownership through the existing captured Host readers', () => {
  it('forwards the original Host selection through the production draft-membership adapter', async () => {
    const isMemberSaved = vi.fn(async () => true);
    const legacy = vi.fn(async () => false);
    const read = createGatewayDraftMembershipReader({ isMemberSaved }, legacy);
    expect(await read('authored-team', 'alice', 'host-team:original-handle')).toBe(true);
    expect(isMemberSaved).toHaveBeenCalledExactlyOnceWith(
      'authored-team',
      'alice',
      'host-team:original-handle'
    );
    expect(legacy).not.toHaveBeenCalled();
  });

  it('recovers a stopped Host draft only with its original logical owner and exact saved model', async () => {
    const f = fixture();
    const route = 'gateway-sandbox-team-lead-0123456789ab/gpt-5.1';
    const team = f.addTeam({
      name: 'sandbox',
      savedSettings: { cwd: f.root, providerId: 'opencode', model: route },
    });
    const legacy = vi.fn(async () => false);
    const read = createGatewayManagedModelMembershipReader(f.gateway, legacy);
    await expect(read('sandbox', 'team-lead', route)).rejects.toThrow('ownership is ambiguous');
    await expect(read('sandbox', 'team-lead', route, team.key)).resolves.toBe(true);
    expect(legacy).not.toHaveBeenCalled();
    await expect(read('sandbox', 'team-lead', 'other/model', team.key)).resolves.toBe(false);
    await expect(read('sandbox', 'team-lead', route, 'legacy-name')).resolves.toBe(false);
    await expect(read('sandbox', 'team-lead', route, team.key)).resolves.toBe(true);
    f.revokeContext();
    await expect(read('sandbox', 'team-lead', route)).rejects.toThrow('context changed');
  });

  it('retains old selectionless drafts when legacy and Host authored names collide', async () => {
    const f = fixture();
    const team = f.addTeam({
      name: 'sandbox',
      members: [{ memberId: 'lead', name: 'team-lead', role: 'lead' }],
    });
    f.legacyMemberSaved.mockResolvedValue(true);
    await expect(f.gateway.isMemberSaved('sandbox', 'alice')).rejects.toThrow(
      'ownership is ambiguous'
    );
    await expect(f.gateway.getMemberModel('sandbox', 'alice')).rejects.toThrow(
      'ownership is ambiguous'
    );
    expect(f.legacyMemberSaved).not.toHaveBeenCalled();
    await expect(f.gateway.isMemberSaved('sandbox', 'alice', 'sandbox')).resolves.toBe(true);
    await expect(f.gateway.isMemberSaved('sandbox', 'alice', team.key)).resolves.toBe(false);
  });

  it('keeps a new draft name and its original context without inventing a handle or runtime', async () => {
    const f = fixture();
    const selected = await f.gateway.resolveTeamName('sandbox-draft');
    expect(selected.teamName).toBe('sandbox-draft');
    expect(f.capture).not.toHaveBeenCalled();
    expect(f.router.request).not.toHaveBeenCalled();
    f.revokeContext();
    expect(() => selected.assertCurrent()).not.toThrow();
  });

  it('preserves legacy names and saved membership only when the Host is unconfigured', async () => {
    const legacyMemberSaved = vi.fn(
      async (team: string, member: string) => team === 'legacy-team' && member === 'alice'
    );
    const gateway = createHostGatewayTeamOwnership(async () => undefined, legacyMemberSaved);
    const selected = await gateway.resolveTeamName('legacy-team');
    expect(selected.teamName).toBe('legacy-team');
    expect(() => selected.assertCurrent()).not.toThrow();
    expect(await gateway.isMemberSaved('legacy-team', 'alice')).toBe(true);
    expect(await gateway.isMemberSaved('legacy-team', 'bob')).toBe(false);
    expect(legacyMemberSaved.mock.calls).toEqual([
      ['legacy-team', 'alice'],
      ['legacy-team', 'bob'],
    ]);
    await expect(gateway.resolveTeamName('host-team:unknown')).rejects.toThrow(
      'ownership is unavailable'
    );
    await expect(gateway.isMemberSaved('host-team:unknown', 'alice')).rejects.toThrow(
      'ownership is unavailable'
    );
    expect(legacyMemberSaved).toHaveBeenCalledTimes(2);
  });

  it('fails closed when saved membership is requested without a legacy authority', async () => {
    const gateway = createHostGatewayTeamOwnership(async () => undefined);
    await expect(gateway.isMemberSaved('legacy-team', 'alice')).rejects.toThrow(
      'ownership is unavailable'
    );
  });

  it('keeps plain Gateway names usable with a partial Host catalog', async () => {
    const f = fixture();
    f.addTeam({ name: 'unrelated-host-team' });
    const complete = f.snapshot();
    f.setSnapshot({
      ...complete,
      unavailableOwners: [
        {
          kind: 'owner',
          ownerResourceRef: 'TEST-unavailable',
          code: 'unavailable',
          outcome: 'unknown',
        },
      ],
    });
    const selected = await f.gateway.resolveTeamName('ordinary-gateway-team');
    expect(selected).toMatchObject({
      teamName: 'ordinary-gateway-team',
      selection: 'ordinary-gateway-team',
    });
    expect(
      await f.gateway.isMemberSaved('ordinary-gateway-team', 'alice', selected.selection)
    ).toBe(false);
    expect(f.legacyMemberSaved).toHaveBeenCalledWith('ordinary-gateway-team', 'alice');
  });

  it('keeps explicit legacy ownership independent of a failing Host capture', async () => {
    const legacyMemberSaved = vi.fn(async () => true);
    const capture = vi.fn(async () => {
      throw new Error('Host source context changed');
    });
    const gateway = createHostGatewayTeamOwnership(capture, legacyMemberSaved);
    const selected = await gateway.resolveTeamName('legacy-team');
    await expect(
      gateway.isMemberSaved('legacy-team', 'alice', selected.ownershipSelection)
    ).resolves.toBe(true);
    expect(capture).not.toHaveBeenCalled();
    expect(legacyMemberSaved).toHaveBeenCalledExactlyOnceWith('legacy-team', 'alice');
    await expect(gateway.isMemberSaved('legacy-team', 'alice')).rejects.toThrow('context changed');
    await expect(
      gateway.isMemberSaved('legacy-team', 'alice', 'host-team:unknown')
    ).rejects.toThrow('context changed');
    await expect(gateway.resolveTeamName('host-team:unknown')).rejects.toThrow('context changed');
    expect(legacyMemberSaved).toHaveBeenCalledTimes(1);
  });

  it('resolves the authored name independently of a displayed label', async () => {
    const f = fixture();
    const team = f.addTeam({ name: 'sandbox-authored' });
    team.connection.label = 'A different display name';
    expect(await f.gateway.resolveTeamName(team.key)).toMatchObject({
      teamName: 'sandbox-authored',
    });
    expect(await f.gateway.isMemberSaved('sandbox-authored', 'team-lead', team.key)).toBe(true);
    expect(await f.gateway.isMemberSaved('sandbox-authored', 'alice', team.key)).toBe(true);
  });

  it('uses the current saved roster after add/remove instead of immutable catalog members', async () => {
    const f = fixture();
    const team = f.addTeam({ name: 'sandbox' });
    team.human.replaceRoster({
      commandId: 'TEST-replace-roster',
      expectedRevision: team.human.readRoster().revision,
      members: [{ name: 'bob' }],
    });
    expect(team.connection.members.some((row) => row.label === 'alice')).toBe(true);
    expect(await f.gateway.isMemberSaved('sandbox', 'alice', team.key)).toBe(false);
    expect(await f.gateway.isMemberSaved('sandbox', 'bob', team.key)).toBe(true);
    expect(await f.gateway.isMemberSaved('not-saved', 'bob')).toBe(false);
  });

  it('maps a verified project execution handle to the original logical owner', async () => {
    const f = fixture();
    const logical = f.addTeam({ name: 'logical', projectContextMode: 'per_project' });
    const execution = f.addTeam({
      name: 'execution',
      projectContext: {
        logicalHandleId: logical.connection.handle.handleId,
        projectPath: join(f.root, 'TEST-project'),
        workContextId: 'TEST-project-context',
      },
    });
    expect(await f.gateway.resolveTeamName(execution.key)).toMatchObject({
      teamName: 'logical',
      selection: execution.key,
      ownershipSelection: logical.key,
    });
  });

  it('retains the original context check after resolving an authored name', async () => {
    const f = fixture();
    const team = f.addTeam({ name: 'sandbox' });
    const selected = await f.gateway.resolveTeamName(team.key);
    expect(selected.teamName).toBe('sandbox');
    selected.assertCurrent();
    f.revokeContext();
    expect(() => selected.assertCurrent()).toThrow('context changed');
  });

  it('refuses a foreign project parent and unknown handles without treating them as draft names', async () => {
    const f = fixture();
    const logical = f.addTeam({ name: 'logical' });
    const execution = f.addTeam({
      name: 'execution',
      ownerResourceRef: 'foreign-owner',
      projectContext: {
        logicalHandleId: logical.connection.handle.handleId,
        projectPath: f.root,
        workContextId: 'TEST-project-context',
      },
    });
    await expect(f.gateway.resolveTeamName(execution.key)).rejects.toThrow('project owner changed');
    await expect(f.gateway.resolveTeamName('host-team:unknown')).rejects.toThrow(
      'owner unavailable'
    );
  });

  it('projects Usage aliases to logical selections while preserving authored history names', async () => {
    const f = fixture();
    const logical = f.addTeam({ name: 'authored-team', projectContextMode: 'per_project' });
    logical.connection.label = 'Display label';
    f.addTeam({
      name: 'execution',
      projectContext: {
        logicalHandleId: logical.connection.handle.handleId,
        projectPath: f.root,
        workContextId: 'TEST-project-context',
      },
    });
    expect(await f.gateway.readUsageAliases()).toEqual(new Map([['authored-team', logical.key]]));
    expect(
      await createHostGatewayTeamOwnership(
        async () => undefined,
        f.legacyMemberSaved
      ).readUsageAliases()
    ).toEqual(new Map());
    f.revokeContext();
    await expect(f.gateway.readUsageAliases()).rejects.toThrow('context changed');
  });

  it('refuses ambiguous authored Usage aliases rather than choosing one owner', async () => {
    const f = fixture();
    f.addTeam({ name: 'same-name', handleId: 'TEST-first', ownerResourceRef: 'TEST-owner-first' });
    f.addTeam({
      name: 'same-name',
      handleId: 'TEST-second',
      ownerResourceRef: 'TEST-owner-second',
    });
    await expect(f.gateway.readUsageAliases()).rejects.toThrow('ownership is ambiguous');
  });

  it('does not turn a partial catalog or revoked context into missing saved membership', async () => {
    const f = fixture();
    const team = f.addTeam({ name: 'sandbox' });
    const complete = f.snapshot();
    f.setSnapshot({
      ...complete,
      unavailableOwners: [
        {
          kind: 'owner',
          ownerResourceRef: 'TEST-unavailable',
          code: 'unavailable',
          outcome: 'unknown',
        },
      ],
    });
    await expect(f.gateway.isMemberSaved('sandbox', 'alice')).rejects.toThrow(
      'ownership is unavailable'
    );
    await expect(f.gateway.readUsageAliases()).rejects.toThrow('ownership is unavailable');
    expect(await f.gateway.resolveTeamName('sandbox')).toMatchObject({
      teamName: 'sandbox',
      selection: 'sandbox',
    });
    f.setSnapshot(complete);
    f.afterRead((method) => {
      if (method === 'team.roster.read') f.revokeContext();
    });
    await expect(f.gateway.isMemberSaved('sandbox', 'alice', team.key)).rejects.toThrow(
      'context changed'
    );
    expect(f.legacyMemberSaved).not.toHaveBeenCalled();
  });
});

// Concurrent Gateway reads each retain their original catalog and owner checks.
// Name uniqueness still spans every logical Team, while no unrelated full product history is reconstructed.
it('resolves concurrent original owners through complete identity enumeration without product snapshots', async () => {
  const f = fixture();
  const selected = f.addTeam({ name: 'TEST-selected-team' });
  f.addTeam({ name: 'TEST-other-team' });
  const results = await Promise.all(
    Array.from({ length: 5 }, () => f.gateway.resolveTeamName(selected.key))
  );
  expect(results.every((result) => result.teamName === selected.binding.teamName)).toBe(true);
  expect(f.capture).toHaveBeenCalledTimes(5);
  const requests = f.router.request.mock.calls.map(([, request]) => request.method);
  expect(requests).toHaveLength(10);
  expect(requests.every((method) => method === 'team.identity.read')).toBe(true);
  for (const result of results) result.assertCurrent();
  f.revokeContext();
  for (const result of results) expect(() => result.assertCurrent()).toThrow();
});
