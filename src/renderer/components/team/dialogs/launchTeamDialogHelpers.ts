import { normalizeProviderForMode } from '@renderer/components/team/members/MembersEditorSection';
import { normalizeCreateLaunchProviderForUi } from '@renderer/utils/geminiUiFreeze';
import { normalizeExplicitTeamModelForUi } from '@renderer/utils/teamModelAvailability';
import { getTeamProviderLabel as getCatalogTeamProviderLabel } from '@renderer/utils/teamModelCatalog';
import { normalizeOptionalTeamProviderId } from '@shared/utils/teamProvider';

import { formatTeamModelSummary } from './teamModelSummary';

import type { useAppTranslation } from '@features/localization/renderer';
import type { MemberDraft } from '@renderer/components/team/members/membersEditorTypes';
import type {
  EffortLevel,
  ResolvedTeamMember,
  TeamFastMode,
  TeamLaunchRequest,
  TeamProviderId,
} from '@shared/types';

export function getLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

export function getStoredTeamProvider(): TeamProviderId {
  const stored = localStorage.getItem('team:lastSelectedProvider');
  return normalizeCreateLaunchProviderForUi(normalizeOptionalTeamProviderId(stored), true);
}

export function normalizeOneShotProviderForMode(
  providerId: TeamProviderId | undefined,
  multimodelEnabled: boolean
): TeamProviderId {
  const normalizedProviderId = normalizeProviderForMode(providerId, multimodelEnabled);
  return normalizedProviderId === 'opencode' ? 'anthropic' : normalizedProviderId;
}

export function getStoredTeamModel(providerId: TeamProviderId): string {
  const stored = localStorage.getItem(`team:lastSelectedModel:${providerId}`);
  if (stored === null) return providerId === 'anthropic' ? 'opus' : '';
  return normalizeExplicitTeamModelForUi(providerId, stored === '__default__' ? '' : stored);
}

export function getStoredTeamFastMode(): TeamFastMode {
  const stored = localStorage.getItem('team:lastSelectedFastMode');
  return stored === 'on' || stored === 'off' || stored === 'inherit' ? stored : 'off';
}

export function getProviderLabel(providerId: TeamProviderId): string {
  return getCatalogTeamProviderLabel(providerId) ?? 'Anthropic';
}

export function getLaunchDialogActionLabels(
  requestedMode: 'launch' | 'relaunch' | 'schedule',
  editing: boolean,
  t: ReturnType<typeof useAppTranslation>['t'],
  relaunchWording = requestedMode === 'relaunch'
) {
  const mode = requestedMode === 'relaunch' && !relaunchWording ? 'launch' : requestedMode;
  return {
    dialogTitle:
      mode === 'relaunch'
        ? t('launch.title.relaunch')
        : mode === 'launch'
          ? t('launch.title.launch')
          : editing
            ? t('launch.title.editSchedule')
            : t('launch.title.createSchedule'),
    submitLabel:
      mode === 'relaunch'
        ? t('launch.actions.relaunchTeam')
        : mode === 'launch'
          ? t('launch.actions.launchTeam')
          : editing
            ? t('launch.actions.saveChanges')
            : t('launch.actions.createSchedule'),
    submittingLabel:
      mode === 'relaunch'
        ? t('launch.actions.relaunching')
        : mode === 'launch'
          ? t('launch.actions.launching')
          : editing
            ? t('launch.actions.saving')
            : t('launch.actions.creating'),
  };
}

export function resolveMemberDraftRuntime(
  member: Pick<MemberDraft, 'providerId' | 'model' | 'effort'>,
  inheritedProviderId: TeamProviderId,
  inheritedModel: string,
  inheritedEffort: EffortLevel | undefined
): {
  providerId: TeamProviderId;
  model: string;
  effort: EffortLevel | undefined;
} {
  return {
    providerId: member.providerId ?? inheritedProviderId,
    model: member.model?.trim() || inheritedModel,
    effort: member.effort ?? inheritedEffort,
  };
}

export function resolveResolvedMemberRuntime(
  member: Pick<ResolvedTeamMember, 'providerId' | 'model' | 'effort'>,
  inheritedProviderId: TeamProviderId,
  inheritedModel: string,
  inheritedEffort: EffortLevel | undefined
): {
  providerId: TeamProviderId;
  model: string;
  effort: EffortLevel | undefined;
} {
  return {
    providerId: normalizeOptionalTeamProviderId(member.providerId) ?? inheritedProviderId,
    model: member.model?.trim() || inheritedModel,
    effort: member.effort ?? inheritedEffort,
  };
}

export function deriveTeammateWorktreeDefault(
  members: readonly {
    name: string;
    isolation?: 'worktree';
    removedAt?: number | string | null;
  }[]
): boolean {
  const activeTeammates = members.filter(
    (member) => !member.removedAt && member.name.trim().toLowerCase() !== 'team-lead'
  );
  return (
    activeTeammates.length > 0 && activeTeammates.every((member) => member.isolation === 'worktree')
  );
}

export function buildWorktreePathByMemberName(
  members: readonly {
    name: string;
    isolation?: 'worktree';
    cwd?: string;
    removedAt?: number | string | null;
  }[]
): Record<string, string> {
  const paths: Record<string, string> = {};
  for (const member of members) {
    const name = member.name.trim().toLowerCase();
    const cwd = member.cwd?.trim();
    if (!name || member.removedAt || member.isolation !== 'worktree' || !cwd) continue;
    paths[name] = cwd;
  }
  return paths;
}

export function getLaunchDialogLabelKeys(
  isLaunchMode: boolean,
  isRelaunch: boolean,
  isEditing: boolean
) {
  return {
    title: isLaunchMode
      ? isRelaunch
        ? 'launch.title.relaunch'
        : 'launch.title.launch'
      : isEditing
        ? 'launch.title.editSchedule'
        : 'launch.title.createSchedule',
    submit: isLaunchMode
      ? isRelaunch
        ? 'launch.actions.relaunchTeam'
        : 'launch.actions.launchTeam'
      : isEditing
        ? 'launch.actions.saveChanges'
        : 'launch.actions.createSchedule',
    submitting: isLaunchMode
      ? isRelaunch
        ? 'launch.actions.relaunching'
        : 'launch.actions.launching'
      : isEditing
        ? 'launch.actions.saving'
        : 'launch.actions.creating',
  } as const;
}

interface LaunchRuntimeWarningsInput {
  isLaunchMode: boolean;
  previousLaunchParams?: Pick<TeamLaunchRequest, 'model' | 'effort'>;
  previousProviderId: TeamProviderId | null;
  selectedProviderId: TeamProviderId;
  selectedModel: string;
  effectiveLeadRuntimeModel: string;
  selectedEffortForCurrentSelection: string;
  members: readonly ResolvedTeamMember[];
  effectiveMemberDrafts: readonly MemberDraft[];
  providerChangeForcesFreshLeadContext: boolean;
  compatibilityWarnings: Readonly<Record<string, string>>;
}

export function getLaunchRuntimeWarnings(input: LaunchRuntimeWarningsInput) {
  const { previousProviderId, selectedProviderId, effectiveMemberDrafts } = input;
  const runtimeChangeNoteByKey = new Map(
    getLaunchRuntimeChangeNotes(input).map((note) => [note.key, note.message] as const)
  );
  const leadParts: string[] = [];
  if (input.providerChangeForcesFreshLeadContext && previousProviderId) {
    leadParts.push(
      `Provider changed from ${getProviderLabel(previousProviderId)} to ${getProviderLabel(selectedProviderId)}. The previous lead session will not be resumed and lead will start with a fresh context.`
    );
  }
  const leadChange = runtimeChangeNoteByKey.get('lead');
  if (leadChange) leadParts.push(`Next launch will use ${leadChange}.`);
  const warnings: Record<string, string> = {};
  for (const member of effectiveMemberDrafts) {
    const name = member.name.trim();
    if (!name || member.removedAt) continue;
    const note = runtimeChangeNoteByKey.get(`member:${name.toLowerCase()}`);
    if (note) warnings[member.id] = `Next launch will use ${note}.`;
  }
  for (const [memberId, warning] of Object.entries(input.compatibilityWarnings)) {
    warnings[memberId] = warnings[memberId] ? `${warnings[memberId]} ${warning}` : warning;
  }
  return {
    leadRuntimeWarningText: leadParts.length > 0 ? leadParts.join(' ') : null,
    combinedMemberRuntimeWarningById: warnings,
  };
}

function getLaunchRuntimeChangeNotes({
  isLaunchMode,
  previousLaunchParams,
  previousProviderId,
  selectedProviderId,
  selectedModel,
  effectiveLeadRuntimeModel,
  selectedEffortForCurrentSelection,
  members,
  effectiveMemberDrafts,
}: LaunchRuntimeWarningsInput) {
  if (!isLaunchMode) {
    return [] as { key: string; memberName: string; message: string }[];
  }
  const notes: { key: string; memberName: string; message: string }[] = [];
  const previousLeadModel = previousLaunchParams?.model?.trim() || '';
  const previousLeadEffort = previousLaunchParams?.effort;
  const currentLeadDisplayModel = selectedModel.trim() || effectiveLeadRuntimeModel;
  if (
    previousProviderId &&
    (previousProviderId !== selectedProviderId ||
      previousLeadModel !== currentLeadDisplayModel ||
      (previousLeadEffort ?? '') !==
        ((selectedEffortForCurrentSelection as EffortLevel | '') || ''))
  ) {
    notes.push({
      key: 'lead',
      memberName: 'lead',
      message: `${formatTeamModelSummary(
        selectedProviderId,
        currentLeadDisplayModel,
        (selectedEffortForCurrentSelection as EffortLevel) || undefined
      )} instead of ${formatTeamModelSummary(
        previousProviderId,
        previousLeadModel,
        previousLeadEffort
      )}`,
    });
  }
  const previousMembersByName = new Map(
    members.map((member) => [member.name.trim().toLowerCase(), member] as const)
  );
  for (const member of effectiveMemberDrafts) {
    if (member.removedAt) {
      continue;
    }
    const name = member.name.trim();
    if (!name) {
      continue;
    }
    const previousMember = previousMembersByName.get(name.toLowerCase());
    if (!previousMember) {
      continue;
    }
    const {
      providerId: currentProviderId,
      model: currentModel,
      effort: currentEffort,
    } = resolveMemberDraftRuntime(
      member,
      selectedProviderId,
      currentLeadDisplayModel,
      (selectedEffortForCurrentSelection as EffortLevel) || undefined
    );
    const {
      providerId: previousProvider,
      model: previousModel,
      effort: previousEffort,
    } = resolveResolvedMemberRuntime(
      previousMember,
      previousProviderId ?? 'anthropic',
      previousLeadModel,
      previousLeadEffort
    );
    if (
      previousProvider === currentProviderId &&
      previousModel === currentModel &&
      (previousEffort ?? '') === (currentEffort ?? '') &&
      (previousMember.isolation ?? '') === (member.isolation ?? '')
    ) {
      continue;
    }
    const runtimeMessage =
      previousProvider !== currentProviderId ||
      previousModel !== currentModel ||
      (previousEffort ?? '') !== (currentEffort ?? '')
        ? `${formatTeamModelSummary(
            currentProviderId,
            currentModel,
            currentEffort
          )} instead of ${formatTeamModelSummary(previousProvider, previousModel, previousEffort)}`
        : null;
    const isolationMessage =
      previousMember.isolation !== member.isolation
        ? `${member.isolation === 'worktree' ? 'separate worktree' : 'shared workspace'} instead of ${
            previousMember.isolation === 'worktree' ? 'separate worktree' : 'shared workspace'
          }`
        : null;
    notes.push({
      key: `member:${name.toLowerCase()}`,
      memberName: name,
      message: [runtimeMessage, isolationMessage]
        .filter((part): part is string => Boolean(part))
        .join('; '),
    });
  }
  return notes;
}
