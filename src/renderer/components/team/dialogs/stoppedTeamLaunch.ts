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

/**
 * Host mode never launches a legacy team with the legacy runtime; these holds explain the way out.
 * Texts are read at throw time so they follow the current app language.
 */
const LAUNCH_HOLD = {
  title: () => getAppTranslator('team')('stoppedImport.launchHold.title'),
  close: () => getAppTranslator('team')('stoppedImport.launchHold.close'),
  legacyRunning: () => getAppTranslator('team')('stoppedImport.launchHold.legacyRunning'),
  legacyMemberSettings: () =>
    getAppTranslator('team')('stoppedImport.launchHold.legacyMemberSettings'),
  configurationUnavailable: () =>
    getAppTranslator('team')('stoppedImport.launchHold.configurationUnavailable'),
  contextChangedLaunch: () =>
    getAppTranslator('team')('stoppedImport.launchHold.contextChangedLaunch'),
  contextChangedSchedule: () =>
    getAppTranslator('team')('stoppedImport.launchHold.contextChangedSchedule'),
  contextChangedRecover: () =>
    getAppTranslator('team')('stoppedImport.launchHold.contextChangedRecover'),
  hostContextUnavailable: () =>
    getAppTranslator('team')('stoppedImport.launchHold.hostContextUnavailable'),
  importUnavailableHere: () =>
    getAppTranslator('team')('stoppedImport.launchHold.importUnavailableHere'),
  selectionUnavailable: () =>
    getAppTranslator('team')('stoppedImport.launchHold.selectionUnavailable'),
  importUnavailable: () => getAppTranslator('team')('stoppedImport.launchHold.importUnavailable'),
  scheduleStateUnavailable: () =>
    getAppTranslator('team')('stoppedImport.launchHold.scheduleStateUnavailable'),
} as const;
const launchHoldText = (key: keyof typeof LAUNCH_HOLD): string => LAUNCH_HOLD[key]();
export const legacyTeamRunningHoldMessage = (): string => launchHoldText('legacyRunning');
export const legacyTeamMemberSettingsHoldMessage = (): string =>
  launchHoldText('legacyMemberSettings');

type StoppedImportHoldReason = Extract<StoppedTeamImportResult, { ok: false }>['reason'];
const HELD_MESSAGE_KEYS = {
  unsupported: 'stoppedImport.held.unsupported',
  invalid: 'stoppedImport.held.invalid',
  'source-changed': 'stoppedImport.held.sourceChanged',
  'owner-active': 'stoppedImport.held.ownerActive',
  'command-unknown': 'stoppedImport.held.commandUnknown',
  // The specific text by detail is chosen in stoppedImportHoldMessage; this is the generic one.
  'native-custody-unverified': 'stoppedImport.liveProcess.generic',
  'source-unreadable': 'stoppedImport.held.sourceUnreadable',
  // Pending comment notifications settle on their own; the move is retried later.
  'delivery-unknown': 'stoppedImport.held.paused',
  held: 'stoppedImport.held.paused',
  unknown: 'stoppedImport.held.unknown',
} as const satisfies Record<StoppedImportHoldReason, string>;

const LIVE_PROCESS_KEYS = {
  'team-process': 'stoppedImport.liveProcess.teamProcess',
  'app-instance': 'stoppedImport.liveProcess.appInstance',
  'process-table': 'stoppedImport.liveProcess.processTable',
} as const;
/** Refusals that retrying cannot fix; the team can only be created again with the same settings. */
const PERMANENT_HOLD_REASONS: ReadonlySet<StoppedImportHoldReason> = new Set([
  'invalid',
  'source-unreadable',
]);

/** Plain-language reason a legacy team was not moved to Host; internal codes stay in diagnostics. */
export function stoppedImportHoldMessage(
  reason: StoppedImportHoldReason,
  detail?: keyof typeof LIVE_PROCESS_KEYS
): string {
  const key =
    reason === 'native-custody-unverified' && detail
      ? LIVE_PROCESS_KEYS[detail]
      : (HELD_MESSAGE_KEYS[reason] ?? HELD_MESSAGE_KEYS.unknown);
  return getAppTranslator('team')(key);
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

export class StoppedTeamLaunchHold extends Error {
  constructor(
    message: string,
    /** Retrying cannot help; the team can be created again with the same settings. */
    readonly recreatable = false
  ) {
    super(message);
  }
}

/** A short race with a timer or a file change settles on its own; ask again before bothering the user. */
const QUIET_RETRY_REASONS: ReadonlySet<StoppedImportHoldReason> = new Set([
  'source-changed',
  'owner-active',
]);
const QUIET_RETRY_ATTEMPTS = 5;
const QUIET_RETRY_DELAY_MS = 2000;

/**
 * Prepare, repeating a full new prepare (all checks again) while the refusal is a nothing-sent race.
 * An unknown outcome is never repeated: the original operation has to be read first.
 */
async function prepareStoppedImport(teamName: string, current: () => boolean) {
  const prepare = () => api.agentBackend!.stoppedImport!({ teamName, action: 'prepare' });
  let result = await prepare();
  for (
    let attempt = 0;
    attempt < QUIET_RETRY_ATTEMPTS &&
    !result.ok &&
    result.outcome === 'not-dispatched' &&
    QUIET_RETRY_REASONS.has(result.reason) &&
    current();
    attempt++
  ) {
    await new Promise((resolve) => setTimeout(resolve, QUIET_RETRY_DELAY_MS));
    if (!current()) break;
    result = await prepare();
  }
  return result;
}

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
    throw new StoppedTeamLaunchHold(launchHoldText('configurationUnavailable'));
  }
}
/** Original list dialog hydration, including its draft fallback, with import refusal kept visible. */
export async function loadExistingTeamLaunchDialog(
  teamName: string,
  projectPath: string,
  mode: TeamLaunchDialogMode,
  signal?: AbortSignal,
  recreate?: () => void
) {
  const epoch = captureContextScopedRequestEpoch();
  const current = () => !signal?.aborted && isContextScopedRequestEpochCurrent(epoch);
  const check = () => {
    if (!current()) throw new StoppedTeamLaunchHold(launchHoldText('contextChangedLaunch'));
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
    if (!signal?.aborted) showStoppedTeamLaunchHold(error, recreate);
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
    throw new StoppedTeamLaunchHold(launchHoldText('hostContextUnavailable'));
  }
  if (!current()) throw new StoppedTeamLaunchHold(launchHoldText('contextChangedLaunch'));
  if (state.state === 'unconfigured') return teamName;
  // Host mode: only a stopped legacy team can move to Host. The legacy runtime is never started.
  if (isAlive) throw new StoppedTeamLaunchHold(legacyTeamRunningHoldMessage());
  if (options.memberSettingsDraft)
    throw new StoppedTeamLaunchHold(legacyTeamMemberSettingsHoldMessage());
  if (!api.agentBackend.stoppedImport)
    throw new StoppedTeamLaunchHold(launchHoldText('importUnavailableHere'));
  let result;
  try {
    result = await prepareStoppedImport(teamName, current);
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
  if (!current()) throw new StoppedTeamLaunchHold(launchHoldText('contextChangedRecover'));
  if (!result.ok)
    throw new StoppedTeamLaunchHold(
      stoppedImportHoldMessage(result.reason, result.detail),
      result.outcome === 'not-dispatched' && PERMANENT_HOLD_REASONS.has(result.reason)
    );
  try {
    parseHostTeamSelectionKey(result.selection);
  } catch {
    throw new StoppedTeamLaunchHold(launchHoldText('selectionUnavailable'));
  }
  return result.selection;
}
/**
 * Explains why the team was not moved. With `recreate` a permanent refusal also offers to create the
 * team again with the same settings (tasks and messages stay in the old team).
 */
export function showStoppedTeamLaunchHold(error: unknown, recreate?: () => void): void {
  const message = error instanceof Error ? error.message : launchHoldText('importUnavailable');
  if (error instanceof StoppedTeamLaunchHold && error.recreatable && recreate) {
    const t = getAppTranslator('team');
    void confirm({
      title: launchHoldText('title'),
      message: `${message} ${t('stoppedImport.recreateNote')}`,
      confirmLabel: t('stoppedImport.recreateConfirm'),
      cancelLabel: launchHoldText('close'),
      variant: 'danger',
    }).then((accepted) => {
      if (accepted) recreate();
    });
    return;
  }
  void confirm({
    title: launchHoldText('title'),
    message,
    confirmLabel: launchHoldText('close'),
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
    if (!current()) throw new StoppedTeamLaunchHold(launchHoldText('contextChangedSchedule'));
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
      throw new StoppedTeamLaunchHold(launchHoldText('scheduleStateUnavailable'));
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
