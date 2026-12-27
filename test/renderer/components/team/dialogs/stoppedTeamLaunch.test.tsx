import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  loadExistingTeamLaunchDialog,
  showStoppedTeamLaunchHold,
  StoppedTeamLaunchHold,
  stoppedImportHoldMessage,
  stoppedTeamLaunchSelection,
  stoppedTeamScheduleSelection,
} from '../../../../../src/renderer/components/team/dialogs/stoppedTeamLaunch';
import { useStoppedTeamLaunchDialog } from '../../../../../src/renderer/components/team/dialogs/useStoppedTeamLaunchDialog';
import {
  invalidateContextScopedRequestEpoch,
  resetContextScopedRequestEpochForTests,
} from '../../../../../src/renderer/store/utils/contextScopedRequestEpoch';

import type { TeamsAPI } from '../../../../../src/shared/types/api';

const f = vi.hoisted(() => ({
  getData: vi.fn(),
  getSavedRequest: vi.fn<TeamsAPI['getSavedRequest']>(),
  getConnections: vi.fn(),
  stoppedImport: vi.fn(),
  confirm: vi.fn(),
  fetchTeams: vi.fn(),
  selected: { teamName: 'TEST-legacy', isAlive: false } as {
    teamName: string;
    isAlive: boolean;
  } | null,
  selectedTeamName: 'TEST-legacy',
  selectedTeamError: null as string | null,
}));
vi.mock('@renderer/api', () => ({
  api: {
    agentBackend: { getConnections: f.getConnections, stoppedImport: f.stoppedImport },
    teams: { getData: f.getData, getSavedRequest: f.getSavedRequest },
  },
}));
vi.mock('@renderer/components/common/ConfirmDialog', () => ({ confirm: f.confirm }));
vi.mock('@renderer/store', () => ({
  useStore: {
    getState: () => ({
      teamByName: {},
      selectedTeamData: f.selected,
      selectedTeamName: f.selectedTeamName,
      selectedTeamError: f.selectedTeamError,
      fetchTeams: f.fetchTeams,
      getAllPaneTabs: () => [],
      closeTab: vi.fn(),
    }),
  },
}));
beforeEach(() => {
  vi.clearAllMocks();
  resetContextScopedRequestEpochForTests();
  f.confirm.mockResolvedValue(false);
  f.selected = { teamName: 'TEST-legacy', isAlive: false };
  f.selectedTeamName = 'TEST-legacy';
  f.selectedTeamError = null;
  f.getConnections.mockResolvedValue({ state: 'ready', bindings: [] });
  f.stoppedImport.mockResolvedValue({ ok: true, selection: 'host-team:TEST-import' });
  f.getSavedRequest.mockResolvedValue(null);
  f.getData.mockImplementation(async (teamName: string) => ({
    teamName,
    isAlive: false,
    members: [],
    config: { projectPath: '/TEST/workspace' },
  }));
});
describe('existing stopped Team Launch dialog handoff', () => {
  it('Schedule uses the stopped import without ever offering an original-runtime choice', async () => {
    expect(await stoppedTeamScheduleSelection('TEST-legacy')).toBe('host-team:TEST-import');
    expect(f.fetchTeams).toHaveBeenCalledOnce();
    expect(f.stoppedImport).toHaveBeenCalledExactlyOnceWith({
      teamName: 'TEST-legacy',
      action: 'prepare',
    });
    expect(f.confirm).not.toHaveBeenCalled();
    f.stoppedImport.mockResolvedValueOnce({
      ok: false,
      reason: 'native-custody-unverified',
      outcome: 'not-dispatched',
    });
    await expect(stoppedTeamScheduleSelection('TEST-legacy')).rejects.toThrow(
      stoppedImportHoldMessage('native-custody-unverified')
    );
    expect(f.confirm).not.toHaveBeenCalled();
  });

  it('Schedule reopening only looks up the original import and never hydrates or migrates a new source', async () => {
    expect(await stoppedTeamScheduleSelection('TEST-legacy', 'lookup')).toBe(
      'host-team:TEST-import'
    );
    expect(f.stoppedImport).toHaveBeenCalledExactlyOnceWith({
      teamName: 'TEST-legacy',
      action: 'lookup',
    });
    expect(f.getData).not.toHaveBeenCalled();
    expect(f.fetchTeams).not.toHaveBeenCalled();
  });

  it('Schedule refuses stale UI capture after the original import has already completed', async () => {
    f.fetchTeams.mockImplementationOnce(async () => invalidateContextScopedRequestEpoch());
    await expect(stoppedTeamScheduleSelection('TEST-legacy')).rejects.toThrow('context changed');
    expect(f.stoppedImport).toHaveBeenCalledOnce();
    expect(f.confirm).not.toHaveBeenCalled();
  });
  it('actual metadata-only draft imports before list fallback and keeps source HOLD visible', async () => {
    const importedData = {
      teamName: 'host-team:TEST-import',
      members: [],
      config: { projectPath: '/TEST/imported' },
    };
    f.getData.mockImplementation(async (name: string) => {
      if (name === 'TEST-legacy') throw new Error('TEAM_DRAFT');
      return importedData;
    });
    expect(await loadExistingTeamLaunchDialog('TEST-legacy', '/TEST/source', 'launch')).toEqual({
      teamName: 'host-team:TEST-import',
      mode: 'launch',
      members: [],
      projectPath: '/TEST/imported',
    });
    expect(f.getSavedRequest).toHaveBeenCalledExactlyOnceWith('host-team:TEST-import');
    expect(f.stoppedImport).toHaveBeenCalledExactlyOnceWith({
      teamName: 'TEST-legacy',
      action: 'prepare',
    });
    f.stoppedImport.mockResolvedValueOnce({
      ok: false,
      reason: 'native-custody-unverified',
      outcome: 'not-dispatched',
    });
    expect(await loadExistingTeamLaunchDialog('TEST-legacy', '/TEST/source', 'launch')).toBeNull();
    expect(f.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ message: stoppedImportHoldMessage('native-custody-unverified') })
    );
  });
  it('verified metadata-only Detail draft binds imported dialog and never opens a held legacy fallback', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    f.selected = null;
    f.selectedTeamError = 'TEAM_DRAFT';
    let hook: ReturnType<typeof useStoppedTeamLaunchDialog> | undefined;
    function Probe() {
      hook = useStoppedTeamLaunchDialog('TEST-legacy');
      return null;
    }
    const root = createRoot(document.createElement('div'));
    try {
      act(() => root.render(<Probe />));
      await act(async () => {
        hook!.openLaunchDialog('launch');
      });
      expect(f.stoppedImport).toHaveBeenCalledExactlyOnceWith({
        teamName: 'TEST-legacy',
        action: 'prepare',
      });
      expect(hook!.launchTarget?.teamName).toBe('host-team:TEST-import');
      act(() => hook!.closeLaunchDialog());
      f.stoppedImport.mockResolvedValueOnce({
        ok: false,
        reason: 'native-custody-unverified',
        outcome: 'not-dispatched',
      });
      await act(async () => {
        hook!.openLaunchDialog('launch');
      });
      expect(hook!.launchDialogState.open).toBe(false);
    } finally {
      act(() => root.unmount());
    }
  });
  it('metadata-only draft keeps old empty-roster fallback only when Host is unconfigured', async () => {
    f.getData.mockRejectedValue(new Error('TEAM_DRAFT'));
    f.getConnections.mockResolvedValue({ state: 'unconfigured', bindings: [] });
    expect(await loadExistingTeamLaunchDialog('TEST-legacy', '/TEST/source', 'launch')).toEqual({
      teamName: 'TEST-legacy',
      mode: 'launch',
      members: [],
      projectPath: '/TEST/source',
    });
    expect(f.getSavedRequest).toHaveBeenCalledExactlyOnceWith('TEST-legacy');
    expect(f.stoppedImport).not.toHaveBeenCalled();
  });
  it('hydrates original list dialog from the canonical imported Host configuration with no automatic Launch', async () => {
    expect(await loadExistingTeamLaunchDialog('TEST-legacy', '/TEST/source', 'relaunch')).toEqual({
      teamName: 'host-team:TEST-import',
      mode: 'launch',
      members: [],
      projectPath: '/TEST/workspace',
    });
    expect(f.getSavedRequest).toHaveBeenCalledExactlyOnceWith('host-team:TEST-import');
    expect(f.getData.mock.calls.map((call) => call[0])).toEqual([
      'TEST-legacy',
      'host-team:TEST-import',
    ]);
    expect(f.stoppedImport).toHaveBeenCalledExactlyOnceWith({
      teamName: 'TEST-legacy',
      action: 'prepare',
    });
  });
  it('detail hook opens the same Launch dialog with imported selection rather than invoking relaunch', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    let hook: ReturnType<typeof useStoppedTeamLaunchDialog> | undefined;
    function Probe() {
      hook = useStoppedTeamLaunchDialog('TEST-legacy');
      return null;
    }
    const root = createRoot(document.createElement('div'));
    try {
      act(() => root.render(<Probe />));
      await act(async () => {
        hook!.openLaunchDialog('relaunch');
      });
      expect(hook!.launchDialogState.open).toBe(true);
      expect(hook!.launchDialogState.mode).toBe('launch');
      expect(hook!.launchTarget?.teamName).toBe('host-team:TEST-import');
      expect(f.fetchTeams).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
    }
  });
  it('native custody HOLD and uncertain transport cannot fall back to legacy dialog or dispatch retry', async () => {
    f.stoppedImport.mockResolvedValueOnce({
      ok: false,
      reason: 'native-custody-unverified',
      outcome: 'not-dispatched',
    });
    expect(await loadExistingTeamLaunchDialog('TEST-legacy', '/TEST/source', 'launch')).toBeNull();
    expect(f.getData).toHaveBeenCalledTimes(1);
    expect(f.confirm).toHaveBeenCalled();
    f.stoppedImport.mockRejectedValueOnce(new Error('TEST-lost-ACK'));
    expect(await loadExistingTeamLaunchDialog('TEST-legacy', '/TEST/source', 'launch')).toBeNull();
    expect(f.stoppedImport.mock.calls.every((call) => call[0].action === 'prepare')).toBe(true);
  });
  it('known held original retries only after explicit confirmation; epoch change revokes reply', async () => {
    f.stoppedImport.mockResolvedValueOnce({ ok: false, reason: 'held', outcome: 'not-dispatched' });
    f.confirm.mockResolvedValueOnce(true);
    expect(await stoppedTeamLaunchSelection('TEST-legacy', false)).toBe('host-team:TEST-import');
    expect(f.stoppedImport.mock.calls.map((call) => call[0].action)).toEqual(['prepare', 'retry']);
    f.stoppedImport.mockImplementationOnce(async () => {
      invalidateContextScopedRequestEpoch();
      return { ok: true, selection: 'host-team:TEST-import' };
    });
    await expect(stoppedTeamLaunchSelection('TEST-legacy', false)).rejects.toThrow(
      'context changed'
    );
  });
  it('quietly repeats prepare for a not-dispatched race and never repeats an unknown outcome', async () => {
    vi.useFakeTimers();
    try {
      f.stoppedImport
        .mockResolvedValueOnce({ ok: false, reason: 'source-changed', outcome: 'not-dispatched' })
        .mockResolvedValueOnce({ ok: false, reason: 'owner-active', outcome: 'not-dispatched' });
      const selection = stoppedTeamLaunchSelection('TEST-legacy', false);
      await vi.advanceTimersByTimeAsync(4000);
      expect(await selection).toBe('host-team:TEST-import');
      expect(f.stoppedImport.mock.calls.map((call) => call[0].action)).toEqual([
        'prepare',
        'prepare',
        'prepare',
      ]);
      expect(f.confirm).not.toHaveBeenCalled();

      f.stoppedImport.mockClear();
      f.stoppedImport.mockResolvedValue({ ok: false, reason: 'source-changed', outcome: 'unknown' });
      await expect(stoppedTeamLaunchSelection('TEST-legacy', false)).rejects.toThrow();
      expect(f.stoppedImport).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
  it('stops after five quiet retries and when the launch is cancelled during the pause', async () => {
    vi.useFakeTimers();
    try {
      f.stoppedImport.mockResolvedValue({
        ok: false,
        reason: 'owner-active',
        outcome: 'not-dispatched',
      });
      const exhausted = stoppedTeamLaunchSelection('TEST-legacy', false).catch((error) => error);
      await vi.advanceTimersByTimeAsync(20_000);
      const error = await exhausted;
      expect(f.stoppedImport).toHaveBeenCalledTimes(6);
      expect(error.message).toBe(stoppedImportHoldMessage('owner-active'));
      expect(error.recreatable).toBe(false);

      f.stoppedImport.mockClear();
      const controller = new AbortController();
      const cancelled = stoppedTeamLaunchSelection('TEST-legacy', false, controller.signal).catch(
        (caught) => caught
      );
      await vi.advanceTimersByTimeAsync(500);
      controller.abort();
      await vi.advanceTimersByTimeAsync(5_000);
      await cancelled;
      expect(f.stoppedImport).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
  it('offers to recreate only a permanent refusal that sent nothing', async () => {
    const refuse = async (reason: string, outcome: string) => {
      f.stoppedImport.mockResolvedValueOnce({ ok: false, reason, outcome });
      return stoppedTeamLaunchSelection('TEST-legacy', false).catch((error) => error);
    };
    expect((await refuse('source-unreadable', 'not-dispatched')).recreatable).toBe(true);
    expect((await refuse('invalid', 'not-dispatched')).recreatable).toBe(true);
    expect((await refuse('unsupported', 'not-dispatched')).recreatable).toBe(false);
    expect((await refuse('source-unreadable', 'unknown')).recreatable).toBe(false);
  });
  it('explains a live-process refusal by its cause and offers to recreate only permanent refusals', async () => {
    f.stoppedImport.mockResolvedValueOnce({
      ok: false,
      reason: 'native-custody-unverified',
      outcome: 'not-dispatched',
      detail: 'app-instance',
    });
    const live = await stoppedTeamLaunchSelection('TEST-legacy', false).catch((error) => error);
    expect(live.message).toBe(stoppedImportHoldMessage('native-custody-unverified', 'app-instance'));
    expect(live.message).not.toBe(stoppedImportHoldMessage('native-custody-unverified'));
    expect(live.recreatable).toBe(false);

    f.stoppedImport.mockResolvedValueOnce({ ok: false, reason: 'invalid', outcome: 'not-dispatched' });
    const damaged = await stoppedTeamLaunchSelection('TEST-legacy', false).catch((error) => error);
    expect(damaged).toBeInstanceOf(StoppedTeamLaunchHold);
    expect(damaged.recreatable).toBe(true);

    const recreate = vi.fn();
    f.confirm.mockResolvedValueOnce(true);
    showStoppedTeamLaunchHold(damaged, recreate);
    await vi.waitFor(() => expect(recreate).toHaveBeenCalledOnce());
    f.confirm.mockResolvedValueOnce(true);
    showStoppedTeamLaunchHold(live, recreate);
    await Promise.resolve();
    expect(recreate).toHaveBeenCalledOnce();
  });
  it('unconfigured legacy and already Host selections keep their existing dialog flow', async () => {
    f.getConnections.mockResolvedValueOnce({ state: 'unconfigured', bindings: [] });
    expect(await stoppedTeamLaunchSelection('TEST-legacy', false)).toBe('TEST-legacy');
    expect(await stoppedTeamLaunchSelection('host-team:TEST-import', false)).toBe(
      'host-team:TEST-import'
    );
    expect(f.stoppedImport).not.toHaveBeenCalled();
  });
});
