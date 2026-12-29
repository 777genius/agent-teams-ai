import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  legacyTeamMemberSettingsHoldMessage,
  legacyTeamRunningHoldMessage,
  loadExistingTeamLaunchDialog,
  stoppedImportHoldMessage,
  StoppedTeamLaunchHold,
  stoppedTeamLaunchSelection,
} from '../../../../../src/renderer/components/team/dialogs/stoppedTeamLaunch';
import { useStoppedTeamLaunchDialog } from '../../../../../src/renderer/components/team/dialogs/useStoppedTeamLaunchDialog';
import { resetContextScopedRequestEpochForTests } from '../../../../../src/renderer/store/utils/contextScopedRequestEpoch';

import type { MemberSettingsRelaunchDraft } from '../../../../../src/features/team-provisioning/renderer/utils/memberSettingsRelaunch';

const f = vi.hoisted(() => ({
  getData: vi.fn(),
  getSavedRequest: vi.fn(),
  getConnections: vi.fn(),
  stoppedImport: vi.fn(),
  getProvisioningStatus: vi.fn(),
  cancelProvisioning: vi.fn(),
  launchTeam: vi.fn(),
  confirm: vi.fn(),
  selected: { teamName: 'TEST-legacy', isAlive: true as boolean },
}));
const agentBackend = vi.hoisted(() => ({
  getConnections: f.getConnections,
  stoppedImport: f.stoppedImport,
}));
vi.mock('@renderer/api', () => ({
  api: {
    agentBackend,
    teams: {
      getData: f.getData,
      getSavedRequest: f.getSavedRequest,
      getProvisioningStatus: f.getProvisioningStatus,
      cancelProvisioning: f.cancelProvisioning,
      launchTeam: f.launchTeam,
    },
  },
}));
vi.mock('@renderer/components/common/ConfirmDialog', () => ({ confirm: f.confirm }));
vi.mock('@renderer/store', () => ({
  useStore: {
    getState: () => ({
      teamByName: {},
      selectedTeamData: f.selected,
      selectedTeamName: 'TEST-legacy',
      selectedTeamError: null,
      fetchTeams: vi.fn(),
      openTeamTab: vi.fn(),
      getAllPaneTabs: () => [],
      closeTab: vi.fn(),
    }),
  },
}));

const data = (isAlive: boolean) => ({
  teamName: 'TEST-legacy',
  isAlive,
  members: [],
  config: { projectPath: '/TEST/legacy-project' },
});
const draft = { teamName: 'TEST-legacy' } as MemberSettingsRelaunchDraft;

function expectNoLegacyLaunch(): void {
  expect(f.getProvisioningStatus).not.toHaveBeenCalled();
  expect(f.cancelProvisioning).not.toHaveBeenCalled();
  expect(f.launchTeam).not.toHaveBeenCalled();
  // The legacy-runtime choice no longer exists on the Host bridge.
  expect(agentBackend).not.toHaveProperty('retainedLegacyLaunch');
}

beforeEach(() => {
  vi.clearAllMocks();
  resetContextScopedRequestEpochForTests();
  f.selected = { teamName: 'TEST-legacy', isAlive: true };
  f.getConnections.mockResolvedValue({ state: 'ready', bindings: [] });
  f.getData.mockResolvedValue(data(true));
  f.getSavedRequest.mockResolvedValue(null);
  f.confirm.mockResolvedValue(true);
  f.stoppedImport.mockResolvedValue({
    ok: false,
    reason: 'native-custody-unverified',
    outcome: 'not-dispatched',
  });
});

describe('Host-mode Launch of a legacy team', () => {
  it.each(['launch', 'relaunch'] as const)(
    'holds a team still running in the legacy runtime (%s)',
    async (mode) => {
      const selection = stoppedTeamLaunchSelection('TEST-legacy', true, undefined, { mode });
      await expect(selection).rejects.toBeInstanceOf(StoppedTeamLaunchHold);
      await expect(selection).rejects.toThrow(legacyTeamRunningHoldMessage());
      expect(f.stoppedImport).not.toHaveBeenCalled();
      expect(f.confirm).not.toHaveBeenCalled();
      expectNoLegacyLaunch();
    }
  );

  it('holds member settings of a stopped legacy team instead of importing it', async () => {
    await expect(
      stoppedTeamLaunchSelection('TEST-legacy', false, undefined, { memberSettingsDraft: draft })
    ).rejects.toThrow(legacyTeamMemberSettingsHoldMessage());
    expect(f.stoppedImport).not.toHaveBeenCalled();
    expectNoLegacyLaunch();
  });

  it('holds a native-custody import refusal without a retry or a legacy launch', async () => {
    await expect(stoppedTeamLaunchSelection('TEST-legacy', false)).rejects.toThrow(
      stoppedImportHoldMessage('native-custody-unverified')
    );
    expect(f.stoppedImport).toHaveBeenCalledExactlyOnceWith({
      teamName: 'TEST-legacy',
      action: 'prepare',
    });
    expect(f.confirm).not.toHaveBeenCalled();
    expectNoLegacyLaunch();
  });

  it.each([
    [true, legacyTeamRunningHoldMessage()],
    [false, stoppedImportHoldMessage('native-custody-unverified')],
  ] as const)(
    'shows the hold from the team list Launch (alive=%s) and opens no dialog',
    async (alive, message) => {
      f.getData.mockResolvedValue(data(alive));
      await expect(
        loadExistingTeamLaunchDialog('TEST-legacy', '/TEST/legacy-project', 'launch')
      ).resolves.toBeNull();
      expect(f.confirm).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ title: 'Team Launch unavailable', message })
      );
      expectNoLegacyLaunch();
    }
  );

  it('shows the hold from the team detail Launch and keeps the dialog closed', async () => {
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
      expect(f.confirm).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          title: 'Team Launch unavailable',
          message: legacyTeamRunningHoldMessage(),
        })
      );
      expect(hook!.launchDialogState.open).toBe(false);
      expect(f.stoppedImport).not.toHaveBeenCalled();
      expectNoLegacyLaunch();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('explains every import hold in plain language without internal codes', async () => {
    const reasons = [
      'unsupported',
      'invalid',
      'source-changed',
      'owner-active',
      'command-unknown',
      'native-custody-unverified',
      'source-unreadable',
      'delivery-unknown',
      'held',
      'unknown',
    ] as const;
    const texts = reasons.map((reason) => stoppedImportHoldMessage(reason));
    // Pending notifications and a paused move share one text.
    expect(new Set(texts).size).toBe(reasons.length - 1);
    expect(stoppedImportHoldMessage('delivery-unknown')).toBe(stoppedImportHoldMessage('held'));
    for (const [index, text] of texts.entries()) {
      expect(text).not.toContain(reasons[index]);
      expect(text).not.toMatch(/stoppedImport\.|Stop the team|import held/i);
    }
    for (const reason of reasons) {
      f.stoppedImport.mockResolvedValueOnce({ ok: false, reason, outcome: 'unknown' });
      await expect(stoppedTeamLaunchSelection('TEST-legacy', false)).rejects.toThrow(
        stoppedImportHoldMessage(reason)
      );
    }
  });
});
