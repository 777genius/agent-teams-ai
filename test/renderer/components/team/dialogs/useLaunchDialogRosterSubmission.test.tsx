import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { useLaunchDialogRosterSubmission } from '@renderer/components/team/dialogs/useLaunchDialogRosterSubmission';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LaunchTeamDialogProps } from '@renderer/components/team/dialogs/LaunchTeamDialog.types';
import type { TeamCreateRequest, TeamLaunchRequest } from '@shared/types';

vi.mock('@features/agent-backend/renderer', () => ({ useRetainedLegacyLaunch: () => null }));
vi.mock('@features/team-provisioning/renderer', () => ({
  buildMemberSettingsRelaunchIntent: () => undefined,
  filterMemberSettingsRelaunchInputs: (members: unknown) => members,
}));
vi.mock('@renderer/components/team/members/MembersEditorSection', () => ({
  createMemberDraftsFromInputs: () => [],
  filterEditableMemberInputs: (members: unknown) => members,
  normalizeMemberDraftForProviderMode: (member: unknown) => member,
}));
vi.mock('@renderer/store', () => ({ useStore: { getState: vi.fn() } }));

const teamName = 'host-team:TEST-funding-retry';
let root: Root;
let host: HTMLDivElement;
let submission: ReturnType<typeof useLaunchDialogRosterSubmission>;

function Harness() {
  submission = useLaunchDialogRosterSubmission(teamName, true, 'TEST-original-intent');
  return null;
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  root = createRoot(host);
  await act(async () => root.render(<Harness />));
  submission.captureSource({
    teamName,
    savedSettingsFingerprint: 'a'.repeat(64),
    cwd: '/TEST/project',
    providerId: 'opencode',
    model: 'ordinary/old',
    members: [],
  } as TeamCreateRequest);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('Host launch roster funding acknowledgement', () => {
  it.each([false, true])(
    'retries after a persisted roster without replaying it and refuses a changed intent (edit=%s)',
    async (edited) => {
      const request: TeamLaunchRequest = {
        teamName,
        cwd: '/TEST/project',
        providerId: 'opencode',
        model: 'gateway-team-lead-0123456789ab/selected',
      };
      const replaceMembers = vi.fn().mockResolvedValue(undefined);
      const onMembersSaved = vi
        .fn()
        .mockRejectedValueOnce(new Error('TEST funding ACK unavailable'))
        .mockResolvedValue(undefined);
      const onLaunch = vi
        .fn()
        .mockRejectedValueOnce(new Error('TEST launch ACK unavailable'))
        .mockResolvedValue(undefined);
      const validateMemberSettings = vi.fn().mockResolvedValue(undefined);
      const props: Extract<LaunchTeamDialogProps, { mode: 'launch' }> = {
        mode: 'launch',
        open: true,
        teamName,
        members: [],
        provisioningError: null,
        onClose: vi.fn(),
        onLaunch,
        validateMemberSettings,
      };
      const submit = (next = request) =>
        submission.submit(props, next, [], next.model!, replaceMembers, onMembersSaved);

      await expect(submit()).rejects.toThrow('TEST funding ACK unavailable');
      expect(onLaunch).not.toHaveBeenCalled();
      expect(replaceMembers).toHaveBeenCalledOnce();
      expect(onMembersSaved).toHaveBeenCalledExactlyOnceWith({ includeTeamLead: true });
      validateMemberSettings.mockRejectedValue(new Error('TEST old baseline changed'));

      if (edited) {
        await expect(submit({ ...request, model: 'ordinary/changed' })).rejects.toThrow(
          'previous launch intent changed'
        );
        expect(onMembersSaved).toHaveBeenCalledOnce();
        expect(onLaunch).not.toHaveBeenCalled();
      }
      await expect(submit()).rejects.toThrow('TEST launch ACK unavailable');
      await submit();
      expect(validateMemberSettings).toHaveBeenCalledOnce();
      expect(replaceMembers).toHaveBeenCalledOnce();
      expect(onMembersSaved.mock.calls).toEqual([
        [{ includeTeamLead: true }],
        [{ includeTeamLead: true }],
        [],
      ]);
      expect(onLaunch).toHaveBeenCalledTimes(2);
      expect(onLaunch.mock.calls[1]).toEqual(onLaunch.mock.calls[0]);
      expect(replaceMembers.mock.calls[0][1].configuration.expectedRevision).toBe('a'.repeat(64));
      expect(onLaunch.mock.calls[0][0].savedRosterCommandId).toBe(
        replaceMembers.mock.calls[0][1].command.commandId
      );
      // A per-project Launch verifies its roster replaced exactly the edited saved revision.
      expect(onLaunch.mock.calls[0][0].savedSettingsFingerprint).toBe('a'.repeat(64));
    }
  );
});
