import type { TeamLaunchDialogMode } from '../dialogs/LaunchTeamDialog';
import type { MemberSettingsRelaunchDraft } from '@features/team-provisioning/renderer';
import type { ResolvedTeamMember } from '@shared/types';

export interface ChangeRuntimeLaunchState {
  open: true;
  mode: TeamLaunchDialogMode;
  memberSettingsDraft?: MemberSettingsRelaunchDraft;
  baselineMembers: ResolvedTeamMember[];
  memberSettingsCommandId?: string;
  /** The guarded definition write has durably completed. */
  memberSettingsCommitted?: boolean;
  /** Exact roster and guarded intent accepted by the non-project persistence write. */
  memberSettingsReplacement?: string;
  /** The renderer's gateway-binding acknowledgement/reconciliation completed. */
  memberBindingsCommitted?: boolean;
}

export type TeamLaunchDialogState = Omit<Partial<ChangeRuntimeLaunchState>, 'open' | 'mode'> & {
  open: boolean;
  mode: TeamLaunchDialogMode;
};

/** Retain only this dialog command's accepted write and acknowledgement. */
export function memberSettingsRelaunchCheckpoint<
  State extends Partial<Omit<ChangeRuntimeLaunchState, 'open' | 'mode'>>,
>(state: State, setState: (update: (current: State) => State) => void, enabled: boolean) {
  const commandId = state.memberSettingsCommandId;
  if (!enabled || !commandId) return {};
  const update = (changes: Partial<ChangeRuntimeLaunchState>): void =>
    setState((current) =>
      current.memberSettingsCommandId === commandId ? { ...current, ...changes } : current
    );
  return {
    committedReplacement: state.memberSettingsReplacement,
    bindingsCommitted: state.memberBindingsCommitted,
    onMembersReplaced: (fingerprint: string) => update({ memberSettingsReplacement: fingerprint }),
    onBindingsCommitted: () => update({ memberBindingsCommitted: true }),
  };
}

/** Preserve a member-settings intent across a project team's confirmed relaunch. */
export function buildChangeRuntimeLaunchState(input: {
  logicalTeamName: string | undefined;
  isAlive: boolean;
  isProvisioning: boolean;
  memberSettingsDraft?: MemberSettingsRelaunchDraft;
  baselineMembers: ResolvedTeamMember[];
}): ChangeRuntimeLaunchState {
  const perProject = Boolean(input.logicalTeamName);
  return {
    open: true,
    mode: perProject || (input.isAlive && !input.isProvisioning) ? 'relaunch' : 'launch',
    memberSettingsDraft: input.memberSettingsDraft,
    baselineMembers: input.baselineMembers,
    ...(input.memberSettingsDraft ? { memberSettingsCommandId: crypto.randomUUID() } : {}),
  };
}
