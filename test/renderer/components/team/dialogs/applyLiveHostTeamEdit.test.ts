import {
  applyLiveHostTeamEdit,
  getLiveRelaunchOnlyMemberNames,
  LiveHostTeamEditError,
} from '@renderer/components/team/dialogs/applyLiveHostTeamEdit';
import { describe, expect, it, vi } from 'vitest';

import type { ResolvedTeamMember, TeamProvisioningMemberInput } from '@shared/types';

type Teams = Parameters<typeof applyLiveHostTeamEdit>[0]['teams'];

const TEAM = 'TEST-live-team';
const resolved = (name: string, model = 'model-a'): ResolvedTeamMember =>
  ({ name, model, providerId: 'anthropic' }) as unknown as ResolvedTeamMember;
const input = (name: string, model = 'model-a'): TeamProvisioningMemberInput => ({
  name,
  model,
  providerId: 'anthropic',
});

function fixture(options?: {
  effect?: string;
  outcome?: string;
  isCurrent?: () => boolean;
  savedMembers?: () => TeamProvisioningMemberInput[];
}) {
  let members: TeamProvisioningMemberInput[] = [input('alice'), input('bob'), input('carol')];
  let displayName = 'Team';
  const calls: string[] = [];
  const teams = {
    getSavedRequest: vi.fn(async () => ({
      teamName: TEAM,
      displayName,
      description: 'd',
      color: 'blue',
      members: options?.savedMembers ? options.savedMembers() : members,
    })),
    getMemberSettingsTarget: vi.fn(async ({ memberName }: { memberName: string }) => ({
      name: memberName,
      configuredSettingsFingerprint: 'f'.repeat(64),
    })),
    updateConfig: vi.fn(async (_team: string, updates: { name?: string }) => {
      calls.push('config');
      displayName = updates.name ?? displayName;
    }),
    removeMember: vi.fn(async (_team: string, name: string) => {
      calls.push(`remove:${name}`);
      members = members.filter((member) => member.name !== name);
    }),
    updateMemberSettings: vi.fn(
      async (request: { memberName: string; settings: { model: string } }) => {
        calls.push(`update:${request.memberName}`);
        members = members.map((member) =>
          member.name === request.memberName ? { ...member, model: request.settings.model } : member
        );
        return {
          outcome: options?.outcome ?? 'completed',
          effect: options?.effect ?? 'member_restart_started',
        };
      }
    ),
    processSend: vi.fn(async () => undefined),
  };
  const run = (overrides?: { next?: TeamProvisioningMemberInput[] }) =>
    applyLiveHostTeamEdit({
      teams: teams as unknown as Teams,
      teamName: TEAM,
      baseline: {
        name: 'Team',
        description: 'd',
        color: 'blue',
        members: [resolved('alice'), resolved('bob'), resolved('carol')],
      },
      next: {
        name: 'Renamed',
        description: 'd',
        color: 'blue',
        members: overrides?.next ?? [input('alice', 'model-b')],
      },
      removed: ['bob', 'carol'],
      changed: ['alice'],
      isCurrent: options?.isCurrent ?? (() => true),
    });
  return { teams, calls, run };
}

describe('applyLiveHostTeamEdit', () => {
  it('saves team fields, then each removal, then each changed teammate, and tells the lead once', async () => {
    const f = fixture();
    await f.run();
    expect(f.calls).toEqual(['config', 'remove:bob', 'remove:carol', 'update:alice']);
    expect(f.teams.processSend).toHaveBeenCalledTimes(1);
    expect(f.teams.processSend).toHaveBeenCalledWith(
      TEAM,
      expect.stringContaining('"bob", "carol"')
    );
  });

  it('never writes over a team that changed since the dialog was opened', async () => {
    const f = fixture({
      savedMembers: () => [input('alice'), input('bob', 'edited-elsewhere'), input('carol')],
    });
    await expect(f.run()).rejects.toMatchObject({ failure: { kind: 'changed-elsewhere' } });
    expect(f.calls).toEqual([]);
    expect(f.teams.processSend).not.toHaveBeenCalled();
  });

  it('stops at the first refused step, keeps finished steps and still tells the lead about finished removals', async () => {
    const f = fixture({ effect: 'team_relaunch_required' });
    const error = await f.run().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LiveHostTeamEditError);
    expect((error as LiveHostTeamEditError).failure).toEqual({
      kind: 'relaunch-required',
      memberName: 'alice',
    });
    expect(f.calls).toEqual(['config', 'remove:bob', 'remove:carol', 'update:alice']);
    expect(f.teams.processSend).toHaveBeenCalledTimes(1);
  });
});

describe('applyLiveHostTeamEdit races and interruptions', () => {
  it('reads the member fingerprint before it compares the saved team', async () => {
    const f = fixture();
    const order: string[] = [];
    f.teams.getMemberSettingsTarget.mockImplementation(async ({ memberName }) => {
      order.push('target');
      return { name: memberName, configuredSettingsFingerprint: 'f'.repeat(64) };
    });
    const saved = f.teams.getSavedRequest.getMockImplementation()!;
    f.teams.getSavedRequest.mockImplementation(async (team: string) => {
      order.push('saved');
      return saved(team);
    });
    await f.run();
    const update = order.lastIndexOf('target');
    expect(order[update + 1]).toBe('saved');
  });

  it('stops on a target conflict and keeps the finished steps', async () => {
    const f = fixture({ outcome: 'target_conflict' });
    await expect(f.run()).rejects.toMatchObject({ failure: { kind: 'changed-elsewhere' } });
    expect(f.calls).toEqual(['config', 'remove:bob', 'remove:carol', 'update:alice']);
  });

  it('still tells the lead about finished removals when the dialog was closed meanwhile', async () => {
    let open = true;
    const f = fixture({ isCurrent: () => open });
    f.teams.removeMember.mockImplementationOnce(async () => {
      open = false;
    });
    await expect(f.run()).rejects.toThrow('Team context changed');
    expect(f.teams.processSend).toHaveBeenCalledTimes(1);
  });

  it('does not fail the edit when the lead notice is refused', async () => {
    const f = fixture();
    f.teams.processSend.mockRejectedValue(new Error('offline'));
    await expect(f.run()).resolves.toBeUndefined();
  });
});

describe('getLiveRelaunchOnlyMemberNames', () => {
  it('flags an opencode switch and any change under an opencode lead', () => {
    const previous = [
      resolved('alice'),
      { ...resolved('bob'), providerId: 'opencode' } as ResolvedTeamMember,
    ];
    const next = [{ ...input('alice'), providerId: 'opencode' as const }, input('bob')];
    expect(
      getLiveRelaunchOnlyMemberNames({
        previousMembers: previous,
        nextMembers: next,
        changedNames: ['alice', 'bob'],
        leadProviderId: 'anthropic',
      })
    ).toEqual(['alice', 'bob']);
    expect(
      getLiveRelaunchOnlyMemberNames({
        previousMembers: [resolved('alice')],
        nextMembers: [input('alice', 'model-b')],
        changedNames: ['alice'],
        leadProviderId: 'anthropic',
      })
    ).toEqual([]);
  });
});
