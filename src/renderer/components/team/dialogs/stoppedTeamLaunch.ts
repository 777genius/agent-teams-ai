import {
  isHostTeamSelectionKey,
  parseHostTeamSelectionKey,
} from '@features/agent-backend/contracts';
import { getAppTranslator } from '@features/localization/renderer';
import { api } from '@renderer/api';
import { confirm } from '@renderer/components/common/ConfirmDialog';
import { useStore } from '@renderer/store';
import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
} from '@renderer/store/utils/contextScopedRequestEpoch';
import { SAVED_TEAM_SETTINGS_UNAVAILABLE_MESSAGE } from '@renderer/utils/memberLaunchFailureReasonText';

import {
  resolveTeamLaunchDefaultProjectPath,
  resolveTeamListProjectPermissionAlias,
} from '../teamProjectSelection';

import type { TeamLaunchDialogMode } from './LaunchTeamDialog.types';
import type { StoppedTeamImportResult } from '@features/agent-backend/contracts';
import type { MemberSettingsRelaunchDraft } from '@features/team-provisioning/renderer';
import type { ResolvedTeamMember, TeamMemberSnapshot } from '@shared/types';

interface StoppedTeamLaunchOptions {
  mode?: TeamLaunchDialogMode;
  memberSettingsDraft?: MemberSettingsRelaunchDraft;
}

/** Host mode never launches a legacy team with the legacy runtime; these holds explain the way out. */
export const LEGACY_TEAM_RUNNING_HOLD_MESSAGE =
  'This team is still running in the legacy runtime. Stop it, then launch it again to move it to Host, or restart the app with AGENT_TEAMS_BACKEND=legacy to keep using the legacy runtime.';
export const LEGACY_TEAM_MEMBER_SETTINGS_HOLD_MESSAGE =
  "Member settings of a legacy team can't be changed before it is moved to Host. Launch the team once to move it to Host, then change its settings again, or restart the app with AGENT_TEAMS_BACKEND=legacy to keep using the legacy runtime.";

type StoppedImportHoldReason = Extract<StoppedTeamImportResult, { ok: false }>['reason'];
const HELD_MESSAGE_KEYS = {
  unsupported: 'stoppedImport.held.unsupported',
  invalid: 'stoppedImport.held.invalid',
  'source-changed': 'stoppedImport.held.sourceChanged',
  'owner-active': 'stoppedImport.held.ownerActive',
  'command-unknown': 'stoppedImport.held.commandUnknown',
  // One text for a running team process, another app window, or an unreadable process table.
  'native-custody-unverified': 'stoppedImport.liveProcess',
  'source-unreadable': 'stoppedImport.held.sourceUnreadable',
  // Pending comment notifications settle on their own; the move is retried later.
  'delivery-unknown': 'stoppedImport.held.paused',
  held: 'stoppedImport.held.paused',
  unknown: 'stoppedImport.held.unknown',
} as const satisfies Record<StoppedImportHoldReason, string>;

/** Plain-language reason a legacy team was not moved to Host; internal codes stay in diagnostics. */
export function stoppedImportHoldMessage(reason: StoppedImportHoldReason): string {
  return getAppTranslator('team')(HELD_MESSAGE_KEYS[reason] ?? HELD_MESSAGE_KEYS.unknown);
}

export function resolveLaunchDialogMembers(
  members: readonly TeamMemberSnapshot[]
): ResolvedTeamMember[] {
  return members.map((member) => ({
    ...member,
    status: member.currentTaskId ? 'active' : 'idle',
    messageCount: 0,
    lastActiveAt: null,
  }));
}

export class StoppedTeamLaunchHold extends Error {}

async function loadImportedDialog(teamName: string, projectPath: string) {
  try {
    const data = await api.teams.getData(teamName, { includeMemberBranches: false });
    return {
      teamName,
      mode: 'launch' as const,
      members: resolveLaunchDialogMembers(data.members ?? []),
      projectPath: data.config.projectPath ?? projectPath,
    };
  } catch {
    throw new StoppedTeamLaunchHold(
      'Imported Team configuration is unavailable. Reopen Launch to query the original import.'
    );
  }
}
/** Original list dialog hydration, including its draft fallback, with import refusal kept visible. */
export async function loadExistingTeamLaunchDialog(
  teamName: string,
  projectPath: string,
  mode: TeamLaunchDialogMode,
  signal?: AbortSignal
) {
  const epoch = captureContextScopedRequestEpoch();
  const current = () => !signal?.aborted && isContextScopedRequestEpochCurrent(epoch);
  const check = () => {
    if (!current()) throw new StoppedTeamLaunchHold('Team context changed. Reopen Launch.');
  };
  const qualify = async (target: {
    teamName: string;
    mode: TeamLaunchDialogMode;
    members: ResolvedTeamMember[];
    projectPath: string;
  }) => {
    check();
    const hintedMode = useStore.getState().teamByName[target.teamName]?.projectContextMode;
    let saved;
    try {
      saved = await api.teams.getSavedRequest(target.teamName);
    } catch (error) {
      if (hintedMode === 'per_project' || isHostTeamSelectionKey(target.teamName)) throw error;
    }
    check();
    const mode = saved?.projectContextMode ?? hintedMode;
    let projectPermissionTeamName: string | null | undefined;
    if (mode === 'per_project') {
      if (!saved || saved.teamName !== target.teamName)
        throw new StoppedTeamLaunchHold(SAVED_TEAM_SETTINGS_UNAVAILABLE_MESSAGE);
      target.members = saved.members.map((member) => ({
        ...member,
        joinedAt: 0,
        currentTaskId: null,
        taskCount: 0,
        messageCount: 0,
        lastActiveAt: null,
        status: 'idle' as const,
      }));
      try {
        const view = await api.teams.getProjectContextView(target.teamName, projectPath);
        check();
        projectPermissionTeamName = resolveTeamListProjectPermissionAlias(
          target.teamName,
          projectPath,
          view
        );
      } catch {
        check();
        projectPermissionTeamName = null;
      }
    }
    return {
      ...target,
      projectPath: resolveTeamLaunchDefaultProjectPath(mode, projectPath, target.projectPath),
      projectPermissionTeamName,
    };
  };
  try {
    let data;
    try {
      data = await api.teams.getData(teamName, { includeMemberBranches: false });
      check();
    } catch (error) {
      if (!(error instanceof Error && error.message.includes('TEAM_DRAFT'))) throw error;
      check();
      const target = await stoppedTeamLaunchSelection(teamName, false, signal, { mode });
      check();
      if (target !== teamName) return await qualify(await loadImportedDialog(target, projectPath));
      return await qualify({
        teamName,
        mode,
        members: [] as ResolvedTeamMember[],
        projectPath,
      });
    }
    const target = await stoppedTeamLaunchSelection(teamName, data.isAlive, signal, { mode });
    check();
    if (target !== teamName) return await qualify(await loadImportedDialog(target, projectPath));
    return await qualify({
      teamName,
      mode,
      members: resolveLaunchDialogMembers(data.members ?? []),
      projectPath: data.config.projectPath ?? projectPath,
    });
  } catch (error) {
    if (!signal?.aborted) showStoppedTeamLaunchHold(error);
    return null;
  }
}
/** Original stopped action hands off to saved Host configuration; never dispatches Launch. */
export async function stoppedTeamLaunchSelection(
  teamName: string,
  isAlive: boolean | undefined,
  signal?: AbortSignal,
  options: StoppedTeamLaunchOptions = {}
): Promise<string> {
  if (isHostTeamSelectionKey(teamName) || isAlive === undefined || !api.agentBackend)
    return teamName;
  const epoch = captureContextScopedRequestEpoch();
  const current = () => !signal?.aborted && isContextScopedRequestEpochCurrent(epoch);
  let state;
  try {
    state = await api.agentBackend.getConnections();
  } catch {
    throw new StoppedTeamLaunchHold(
      'Captured Host context is unavailable. Reopen Launch to query the original import.'
    );
  }
  if (!current()) throw new StoppedTeamLaunchHold('Team context changed. Reopen Launch.');
  if (state.state === 'unconfigured') return teamName;
  // Host mode: only a stopped legacy team can move to Host. The legacy runtime is never started.
  if (isAlive) throw new StoppedTeamLaunchHold(LEGACY_TEAM_RUNNING_HOLD_MESSAGE);
  if (options.memberSettingsDraft)
    throw new StoppedTeamLaunchHold(LEGACY_TEAM_MEMBER_SETTINGS_HOLD_MESSAGE);
  if (!api.agentBackend.stoppedImport)
    throw new StoppedTeamLaunchHold('Stopped Team import is unavailable in this context.');
  let result;
  try {
    result = await api.agentBackend.stoppedImport({ teamName, action: 'prepare' });
    if (
      !result.ok &&
      result.reason === 'held' &&
      result.outcome === 'not-dispatched' &&
      current()
    ) {
      const t = getAppTranslator('team');
      const retry = await confirm({
        title: t('stoppedImport.retryTitle'),
        message: t('stoppedImport.retryMessage'),
        confirmLabel: t('stoppedImport.retryConfirm'),
        cancelLabel: t('stoppedImport.retryCancel'),
      });
      if (retry && current())
        result = await api.agentBackend.stoppedImport({ teamName, action: 'retry' });
    }
  } catch {
    throw new StoppedTeamLaunchHold(getAppTranslator('team')('stoppedImport.outcomeUnknown'));
  }
  if (!current())
    throw new StoppedTeamLaunchHold(
      'Team context changed. Reopen Launch to recover the original import.'
    );
  if (!result.ok) throw new StoppedTeamLaunchHold(stoppedImportHoldMessage(result.reason));
  try {
    parseHostTeamSelectionKey(result.selection);
  } catch {
    throw new StoppedTeamLaunchHold('Imported Team selection is unavailable.');
  }
  return result.selection;
}
export function showStoppedTeamLaunchHold(error: unknown): void {
  void confirm({
    title: 'Team Launch unavailable',
    message: error instanceof Error ? error.message : 'Stopped Team import is unavailable.',
    confirmLabel: 'Close',
    variant: 'danger',
  });
}

/** Schedule is an explicit stopped-product handoff to Host. */
export async function stoppedTeamScheduleSelection(
  teamName: string,
  action: 'prepare' | 'lookup' = 'prepare',
  signal?: AbortSignal
): Promise<string | undefined> {
  if (isHostTeamSelectionKey(teamName) || !api.agentBackend) return teamName;
  const epoch = captureContextScopedRequestEpoch();
  const current = () => !signal?.aborted && isContextScopedRequestEpochCurrent(epoch);
  const check = () => {
    if (!current()) throw new StoppedTeamLaunchHold('Team context changed. Reopen Schedule.');
  };
  if (action === 'lookup') {
    const result = await api.agentBackend.stoppedImport?.({ teamName, action });
    check();
    if (!result?.ok) return undefined;
    parseHostTeamSelectionKey(result.selection);
    return result.selection;
  }
  let alive: boolean;
  try {
    const data = await api.teams.getData(teamName, { includeMemberBranches: false });
    if (typeof data.isAlive !== 'boolean')
      throw new StoppedTeamLaunchHold('Stopped team state is unavailable. Reopen Schedule.');
    alive = data.isAlive;
  } catch (error) {
    if (!(error instanceof Error && error.message.includes('TEAM_DRAFT'))) throw error;
    alive = false;
  }
  check();
  const selected = await stoppedTeamLaunchSelection(teamName, alive, signal);
  check();
  if (selected !== teamName) {
    await useStore.getState().fetchTeams();
    check();
  }
  return selected;
}
