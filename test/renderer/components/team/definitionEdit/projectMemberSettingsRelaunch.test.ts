import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  load: vi.fn(), validate: vi.fn(), processAlive: vi.fn(), stop: vi.fn(), update: vi.fn(),
}));
vi.mock('@renderer/api', () => ({ api: { teams: {
  processAlive: mocks.processAlive, stop: mocks.stop, updateMemberSettings: mocks.update,
} } }));
vi.mock('@renderer/components/team/definitionEdit/definitionMemberSettings', () => ({ loadDefinitionMembers: mocks.load }));
vi.mock('@features/team-provisioning/renderer', () => ({ assertMemberSettingsRelaunchRoster: mocks.validate, isCanonicalSettingsLead: () => false }));

import type { ReplaceMembersRequest } from '@shared/types';

import { executeProjectMemberSettingsRelaunch } from '@renderer/components/team/definitionEdit/projectMemberSettingsRelaunch';

const draft = { teamName: 'builders', memberName: 'alice', targetKind: 'member',
  expectedFingerprint: 'member-fingerprint', expectedTeamSettingsFingerprint: 'team-fingerprint',
  settings: { role: 'developer', workflow: null, isolation: null, providerId: null,
    providerBackendId: null, model: 'new', effort: null, fastMode: null, mcpPolicy: null } } as const;
const intent: NonNullable<ReplaceMembersRequest['memberSettingsRelaunch']> = { memberName: 'alice', targetKind: 'member', expectedFingerprint: 'member-fingerprint',
  expectedTeamSettingsFingerprint: 'team-fingerprint', baseline: [
    { memberName: 'alice', expectedFingerprint: 'member-fingerprint' },
  ], model: 'new', effort: null };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.validate.mockReset();
  mocks.load.mockResolvedValue([{ name: 'alice' }]);
  mocks.processAlive.mockResolvedValue(true);
  mocks.stop.mockResolvedValue(undefined);
  mocks.update.mockResolvedValue({ outcome: 'completed', effect: 'persisted_only' });
});

describe('confirmed project member settings relaunch', () => {
  it('stops the logical team, commits the guarded intent, then launches', async () => {
    const order: string[] = [];
    mocks.stop.mockImplementation(async () => { order.push('stop'); });
    mocks.update.mockImplementation(async () => { order.push('save'); return { outcome: 'completed', effect: 'persisted_only' }; });
    const launch = vi.fn(async () => { order.push('launch'); });
    const onMembersSaved = vi.fn();
    await executeProjectMemberSettingsRelaunch({ logicalTeamName: 'builders', baseline: [{ name: 'alice' }] as never,
      draft, intent, commandId: 'stable-command', request: { teamName: 'builders' } as never, launch, onMembersSaved });
    expect(onMembersSaved).toHaveBeenCalledExactlyOnceWith({ includeTeamLead: false });
    expect(order).toEqual(['stop', 'save', 'launch']);
    expect(mocks.stop).toHaveBeenCalledWith('builders');
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      commandId: 'stable-command', idempotencyKey: 'stable-command', teamName: 'builders',
      relaunchGuard: { expectedTeamSettingsFingerprint: 'team-fingerprint', baseline: intent.baseline },
    }));
  });

  it('does not resubmit a committed command when the user changes the retry launch settings', async () => {
    const launch = vi.fn().mockRejectedValueOnce(new Error('launch failed')).mockResolvedValueOnce(undefined);
    const leadDraft = { ...draft, targetKind: 'lead' as const };
    const leadIntent = { ...intent, targetKind: 'lead' as const };
    const onMembersSaved = vi.fn();
    const state = { persisted: false, bindings: false };
    const input = {
      logicalTeamName: 'builders',
      baseline: [{ name: 'alice' }] as never,
      draft: leadDraft,
      intent: leadIntent,
      commandId: 'stable-command',
      request: { teamName: 'builders' } as never,
      launch,
      onSettingsCommitted: () => { state.persisted = true; },
      onMembersSaved: async (options?: { includeTeamLead?: boolean }) => {
        state.bindings = true;
        onMembersSaved(options);
      },
    };
    await expect(executeProjectMemberSettingsRelaunch(input)).rejects.toThrow('launch failed');
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ targetKind: 'lead', leadRuntime: { model: 'new', effort: null } }));
    mocks.validate.mockImplementationOnce(() => { throw new Error('stale after save'); });
    const changedRequest = { teamName: 'builders', model: 'changed' } as never;
    const changedIntent = { ...leadIntent, model: 'changed' };
    await expect(executeProjectMemberSettingsRelaunch({
      ...input,
      alreadyCommitted: state.persisted,
      bindingsCommitted: state.bindings,
      intent: changedIntent,
      request: changedRequest,
    })).resolves.toBeUndefined();
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(launch).toHaveBeenLastCalledWith(changedRequest);
    expect(onMembersSaved).toHaveBeenCalledExactlyOnceWith({ includeTeamLead: true });
  });

  it('does not mark an uncertain recovery result committed or launch on retry', async () => {
    const launch = vi.fn(async () => undefined);
    const onMembersSaved = vi.fn();
    mocks.update.mockResolvedValue({ outcome: 'completed', effect: 'recovery_required' });
    const input = { logicalTeamName: 'builders', baseline: [{ name: 'alice' }] as never,
      draft, intent, commandId: 'stable-command', request: { teamName: 'builders' } as never, launch, onMembersSaved };
    await expect(executeProjectMemberSettingsRelaunch(input)).rejects.toThrow(/Reopen the editor/);
    expect(onMembersSaved).not.toHaveBeenCalled();
    mocks.validate.mockImplementationOnce(() => { throw new Error('stale after uncertain save'); });
    await expect(executeProjectMemberSettingsRelaunch(input)).rejects.toThrow('stale after uncertain save');
    expect(launch).not.toHaveBeenCalled();
  });

  it('never launches when the definition changed or the guarded save is refused', async () => {
    const launch = vi.fn(async () => undefined);
    mocks.validate.mockImplementationOnce(() => { throw new Error('roster changed'); });
    const input = { logicalTeamName: 'builders', baseline: [{ name: 'alice' }] as never,
      draft, intent, commandId: 'stable-command', request: { teamName: 'builders' } as never, launch };
    await expect(executeProjectMemberSettingsRelaunch(input)).rejects.toThrow('roster changed');
    expect(mocks.stop).not.toHaveBeenCalled();
    mocks.update.mockResolvedValueOnce({ outcome: 'refused', reason: 'project_running' });
    await expect(executeProjectMemberSettingsRelaunch(input)).rejects.toThrow(/Could not safely save/);
    expect(launch).not.toHaveBeenCalled();
  });

  it('retries binding acknowledgement after persisted_only without replaying the definition write', async () => {
    const state = { persisted: false, bindings: false };
    let bindingAttempts = 0;
    const launch = vi.fn(async () => undefined);
    const onMembersSaved = vi.fn(async () => {
      bindingAttempts += 1;
      if (bindingAttempts === 1) throw new Error('binding reconciliation unavailable');
      state.bindings = true;
    });
    const input = {
      logicalTeamName: 'builders',
      baseline: [{ name: 'alice' }] as never,
      draft,
      intent,
      commandId: 'stable-command',
      request: { teamName: 'builders' } as never,
      launch,
      onSettingsCommitted: () => {
        state.persisted = true;
      },
      onMembersSaved,
    };

    await expect(executeProjectMemberSettingsRelaunch(input)).rejects.toThrow(
      'binding reconciliation unavailable'
    );
    expect(state).toEqual({ persisted: true, bindings: false });
    expect(mocks.update).toHaveBeenCalledOnce();
    expect(onMembersSaved).toHaveBeenCalledOnce();
    expect(launch).not.toHaveBeenCalled();

    await executeProjectMemberSettingsRelaunch({
      ...input,
      alreadyCommitted: state.persisted,
      bindingsCommitted: state.bindings,
    });

    expect(mocks.validate).toHaveBeenCalledOnce();
    expect(mocks.update).toHaveBeenCalledOnce();
    expect(onMembersSaved).toHaveBeenCalledTimes(2);
    expect(launch).toHaveBeenCalledOnce();
  });

});
