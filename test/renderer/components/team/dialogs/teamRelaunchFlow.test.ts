import { executeTeamRelaunch } from '@renderer/components/team/dialogs/teamRelaunchFlow';
import { describe, expect, it, vi } from 'vitest';

describe('executeTeamRelaunch', () => {
  it.each([false, true])(
    'refuses a stale target before any side effect (alive=%s)',
    async (isTeamAlive) => {
      const stopTeam = vi.fn();
      const replaceMembers = vi.fn();
      const launchTeam = vi.fn();
      await expect(
        executeTeamRelaunch({
          rosterReadOnly: false,
          teamName: 'test-team',
          isTeamAlive,
          request: { teamName: 'test-team', cwd: '/tmp/test-project' },
          members: [],
          validateBeforeReplace: async () => {
            throw new Error('stale target');
          },
          stopTeam,
          replaceMembers,
          launchTeam,
        })
      ).rejects.toThrow('stale target');
      expect(stopTeam).not.toHaveBeenCalled();
      expect(replaceMembers).not.toHaveBeenCalled();
      expect(launchTeam).not.toHaveBeenCalled();
    }
  );

  it('checks again after stop and refuses a target changed during the stop', async () => {
    const validateBeforeReplace = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('stale target'));
    const replaceMembers = vi.fn();
    const launchTeam = vi.fn();
    await expect(
      executeTeamRelaunch({
        rosterReadOnly: false,
        teamName: 'test-team',
        isTeamAlive: true,
        request: { teamName: 'test-team', cwd: '/tmp/test-project' },
        members: [],
        validateBeforeReplace,
        stopTeam: vi.fn(),
        replaceMembers,
        launchTeam,
      })
    ).rejects.toThrow('stale target');
    expect(validateBeforeReplace).toHaveBeenCalledTimes(2);
    expect(replaceMembers).not.toHaveBeenCalled();
    expect(launchTeam).not.toHaveBeenCalled();
  });

  it('runs stop, replaceMembers, then launch when the team is alive', async () => {
    const calls: string[] = [];
    const stopTeam = vi.fn(async () => {
      calls.push('stop');
    });
    const replaceMembers = vi.fn(async () => {
      calls.push('replace');
    });
    const launchTeam = vi.fn(async () => {
      calls.push('launch');
    });

    await executeTeamRelaunch({
      rosterReadOnly: false,
      teamName: 'team-alpha',
      isTeamAlive: true,
      request: {
        teamName: 'team-alpha',
        cwd: '/tmp/project',
      },
      members: [{ name: 'alice', role: 'Reviewer' }],
      stopTeam,
      replaceMembers,
      launchTeam,
    });

    expect(calls).toEqual(['stop', 'replace', 'launch']);
    expect(stopTeam).toHaveBeenCalledWith('team-alpha');
    expect(replaceMembers).toHaveBeenCalledWith('team-alpha', {
      members: [{ name: 'alice', role: 'Reviewer' }],
    });
  });

  it('skips stop when the team is already offline', async () => {
    const calls: string[] = [];
    const stopTeam = vi.fn(async () => {
      calls.push('stop');
    });
    const replaceMembers = vi.fn(async () => {
      calls.push('replace');
    });
    const launchTeam = vi.fn(async () => {
      calls.push('launch');
    });

    await executeTeamRelaunch({
      rosterReadOnly: false,
      teamName: 'team-alpha',
      isTeamAlive: false,
      request: {
        teamName: 'team-alpha',
        cwd: '/tmp/project',
      },
      members: [{ name: 'alice', role: 'Reviewer' }],
      stopTeam,
      replaceMembers,
      launchTeam,
    });

    expect(calls).toEqual(['replace', 'launch']);
    expect(stopTeam).not.toHaveBeenCalled();
  });

  it('keeps changed relaunch provider and model in the replacement and launch payloads', async () => {
    const calls: string[] = [];
    const stopTeam = vi.fn(async () => {
      calls.push('stop');
    });
    const replaceMembers = vi.fn(async () => {
      calls.push('replace');
    });
    const launchTeam = vi.fn(async () => {
      calls.push('launch');
    });
    const request = {
      teamName: 'team-alpha',
      cwd: '/tmp/project',
      providerId: 'anthropic' as const,
      model: 'sonnet',
      effort: 'low' as const,
    };
    const members = [
      { name: 'alice', role: 'Reviewer' },
      { name: 'jack', role: 'Builder', providerId: 'anthropic' as const, model: 'sonnet' },
    ];

    await executeTeamRelaunch({
      rosterReadOnly: false,
      teamName: 'team-alpha',
      isTeamAlive: true,
      request,
      members,
      stopTeam,
      replaceMembers,
      launchTeam,
    });

    expect(calls).toEqual(['stop', 'replace', 'launch']);
    expect(replaceMembers).toHaveBeenCalledWith('team-alpha', { members });
    expect(launchTeam).toHaveBeenCalledWith(request);
  });
});

it('passes the target guard into persistence and does not launch after a write conflict', async () => {
  const intent = {
    memberName: 'worker',
    targetKind: 'member' as const,
    expectedFingerprint: 'original',
    expectedTeamSettingsFingerprint: 'editor-team-baseline',
    baseline: [{ memberName: 'worker', expectedFingerprint: 'original' }],
    model: 'glm-5.3-flash',
    effort: null,
  };
  const replaceMembers = vi.fn().mockRejectedValue(new Error('target conflict'));
  const launchTeam = vi.fn();
  await expect(
    executeTeamRelaunch({
      rosterReadOnly: false,
      teamName: 'test-team',
      isTeamAlive: true,
      request: { teamName: 'test-team', cwd: '/tmp/test-only' },
      members: [{ name: 'worker', model: intent.model }],
      memberSettingsRelaunch: intent,
      stopTeam: vi.fn(),
      replaceMembers,
      launchTeam,
    })
  ).rejects.toThrow('target conflict');
  expect(replaceMembers).toHaveBeenCalledWith('test-team', {
    members: [{ name: 'worker', model: intent.model }],
    memberSettingsRelaunch: intent,
  });
  expect(launchTeam).not.toHaveBeenCalled();
});

it('reconciles the lead only when the relaunch intent persisted it', async () => {
  const onMembersSaved = vi.fn();
  const intent = {
    memberName: 'team-lead',
    targetKind: 'lead' as const,
    expectedFingerprint: 'original',
    expectedTeamSettingsFingerprint: 'editor-team-baseline',
    baseline: [{ memberName: 'team-lead', expectedFingerprint: 'original' }],
    model: 'gateway-team-lead-0123456789ab/fixture-model',
    effort: null,
  };
  await executeTeamRelaunch({
    rosterReadOnly: false,
    teamName: 'test-only',
    isTeamAlive: false,
    request: { teamName: 'test-only', cwd: '/tmp/test-only' },
    members: [],
    memberSettingsRelaunch: intent,
    stopTeam: vi.fn(),
    replaceMembers: vi.fn(),
    onMembersSaved,
    launchTeam: vi.fn(),
  });
  expect(onMembersSaved).toHaveBeenCalledExactlyOnceWith({ includeTeamLead: true });
});

it.each([true, false])(
  'acknowledges saved members before a subsequent launch failure (saved=%s)',
  async (saved) => {
    const onMembersSaved = vi.fn();
    const launchTeam = vi.fn(async () => {
      expect(onMembersSaved).toHaveBeenCalledOnce();
      expect(onMembersSaved).toHaveBeenCalledWith({ includeTeamLead: false });
      throw new Error('launch failed');
    });
    await expect(
      executeTeamRelaunch({
        rosterReadOnly: false,
        teamName: 'test-only',
        isTeamAlive: false,
        request: { teamName: 'test-only', cwd: '/tmp/test-only' },
        members: [],
        stopTeam: vi.fn(),
        replaceMembers: async () => {
          if (!saved) throw new Error('save failed');
        },
        onMembersSaved,
        launchTeam,
      })
    ).rejects.toThrow(saved ? 'launch failed' : 'save failed');
    expect(onMembersSaved).toHaveBeenCalledTimes(saved ? 1 : 0);
    expect(launchTeam).toHaveBeenCalledTimes(saved ? 1 : 0);
  }
);

it.each([false, true])(
  'never saves the roster of a read-only (per-project) team, but still stops and relaunches (alive=%s)',
  async (isTeamAlive) => {
    const calls: string[] = [];
    const onMembersSaved = vi.fn();
    const replaceMembers = vi.fn(async () => {
      calls.push('replace');
    });
    await executeTeamRelaunch({
      teamName: 'builders',
      isTeamAlive,
      rosterReadOnly: true,
      request: { teamName: 'builders', cwd: '/tmp/test-project' },
      members: [{ name: 'mangled' }],
      stopTeam: async () => {
        calls.push('stop');
      },
      replaceMembers,
      launchTeam: async () => {
        calls.push('launch');
      },
      onMembersSaved,
    });
    expect(replaceMembers).not.toHaveBeenCalled();
    expect(onMembersSaved).not.toHaveBeenCalled();
    expect(calls).toEqual(isTeamAlive ? ['stop', 'launch'] : ['launch']);
  }
);

it('retries binding acknowledgement after the roster write without replaying that write', async () => {
  const state = { replaced: undefined as string | undefined, bindings: false };
  const validateBeforeReplace = vi.fn();
  const stopTeam = vi.fn();
  const replaceMembers = vi.fn();
  const launchTeam = vi.fn();
  let acknowledgementAttempts = 0;
  const onMembersSaved = vi.fn(async () => {
    acknowledgementAttempts += 1;
    if (acknowledgementAttempts === 1) throw new Error('binding refresh unavailable');
  });
  const input = {
    rosterReadOnly: false,
    teamName: 'test-team',
    isTeamAlive: true,
    request: { teamName: 'test-team', cwd: '/tmp/test-project' },
    members: [{ name: 'alice', model: 'new-model' }],
    memberSettingsRelaunch: {
      memberName: 'alice',
      targetKind: 'member' as const,
      expectedFingerprint: 'before',
      expectedTeamSettingsFingerprint: 'team-before',
      baseline: [{ memberName: 'alice', expectedFingerprint: 'before' }],
      model: 'new-model',
      effort: null,
    },
    validateBeforeReplace,
    stopTeam,
    replaceMembers,
    launchTeam,
    onMembersSaved,
    onMembersReplaced: (fingerprint: string) => {
      state.replaced = fingerprint;
    },
    onBindingsCommitted: () => {
      state.bindings = true;
    },
  };

  await expect(executeTeamRelaunch(input)).rejects.toThrow('binding refresh unavailable');
  expect(state).toEqual({ replaced: expect.any(String), bindings: false });
  expect(validateBeforeReplace).toHaveBeenCalledTimes(2);
  expect(stopTeam).toHaveBeenCalledOnce();
  expect(replaceMembers).toHaveBeenCalledOnce();
  expect(launchTeam).not.toHaveBeenCalled();

  await executeTeamRelaunch({
    ...input,
    committedReplacement: state.replaced,
    bindingsCommitted: state.bindings,
  });

  expect(validateBeforeReplace).toHaveBeenCalledTimes(2);
  expect(stopTeam).toHaveBeenCalledOnce();
  expect(replaceMembers).toHaveBeenCalledOnce();
  expect(onMembersSaved).toHaveBeenCalledTimes(2);
  expect(state.bindings).toBe(true);
  expect(launchTeam).toHaveBeenCalledOnce();
});

it('rejects edited retries after the roster was saved but acknowledgement failed', async () => {
  let committedReplacement: string | undefined;
  const replaceMembers = vi.fn();
  const launchTeam = vi.fn();
  const acknowledge = vi.fn().mockRejectedValue(new Error('funding read failed'));
  const input = {
    rosterReadOnly: false,
    teamName: 'test-team',
    isTeamAlive: false,
    request: { teamName: 'test-team', cwd: '/tmp/test-project' },
    members: [{ name: 'alice', model: 'model-a' }],
    stopTeam: vi.fn(),
    replaceMembers,
    launchTeam,
    onMembersSaved: acknowledge,
    onMembersReplaced: (fingerprint: string) => {
      committedReplacement = fingerprint;
    },
  };
  await expect(executeTeamRelaunch(input)).rejects.toThrow('funding read failed');
  acknowledge.mockResolvedValue(undefined);
  await expect(
    executeTeamRelaunch({
      ...input,
      committedReplacement,
      members: [{ name: 'alice', model: 'model-b' }],
    })
  ).rejects.toThrow(/settings changed after they were saved/);
  expect(replaceMembers).toHaveBeenCalledOnce();
  expect(acknowledge).toHaveBeenCalledOnce();
  expect(launchTeam).not.toHaveBeenCalled();
});
