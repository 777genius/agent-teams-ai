import {
  getProviderLabel,
  resolveMemberDraftRuntime,
  resolveResolvedMemberRuntime,
} from './launchTeamDialogHelpers';
import { formatTeamModelSummary } from './teamModelSummary';

import type { MemberDraft } from '@renderer/components/team/members/membersEditorTypes';
import type { EffortLevel, ResolvedTeamMember, TeamFastMode, TeamProviderId } from '@shared/types';

export function buildLaunchRuntimeChangeNotes({
  isLaunchMode,
  previousLaunchParams,
  previousProviderId,
  selectedProviderId,
  selectedModel,
  effectiveLeadRuntimeModel,
  selectedEffortForCurrentSelection,
  members,
  effectiveMemberDrafts,
}: {
  isLaunchMode: boolean;
  previousLaunchParams?: { model?: string | null; effort?: EffortLevel };
  previousProviderId: TeamProviderId | null;
  selectedProviderId: TeamProviderId;
  selectedModel: string;
  effectiveLeadRuntimeModel: string;
  selectedEffortForCurrentSelection: string;
  members: readonly ResolvedTeamMember[];
  effectiveMemberDrafts: readonly MemberDraft[];
}) {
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

export function buildLaunchDialogOptionalSummary({
  isLaunchMode,
  effectiveMemberDrafts,
  promptValue,
  selectedModel,
  selectedProviderId,
  selectedEffortForCurrentSelection,
  selectedFastMode,
  anthropicProviderFastModeDefault,
  effectiveAnthropicRuntimeLimitContext,
  skipPermissions,
  worktreeEnabled,
  worktreeName,
  customArgs,
}: {
  isLaunchMode: boolean;
  effectiveMemberDrafts: readonly MemberDraft[];
  promptValue: string;
  selectedModel: string;
  selectedProviderId: TeamProviderId;
  selectedEffortForCurrentSelection: string;
  selectedFastMode: TeamFastMode;
  anthropicProviderFastModeDefault: boolean;
  effectiveAnthropicRuntimeLimitContext: boolean;
  skipPermissions: boolean;
  worktreeEnabled: boolean;
  worktreeName: string;
  customArgs: string;
}): string[] {
  if (!isLaunchMode) return [];
  const summary: string[] = [];
  if (promptValue.trim()) summary.push('Lead prompt');
  const worktreeMemberCount = effectiveMemberDrafts.filter(
    (member) => !member.removedAt && member.isolation === 'worktree'
  ).length;
  if (worktreeMemberCount > 0) {
    summary.push(
      `${worktreeMemberCount} teammate worktree${worktreeMemberCount === 1 ? '' : 's'}`
    );
  }
  summary.push(`Provider: ${getProviderLabel(selectedProviderId)}`);
  if (selectedModel) summary.push(`Model: ${selectedModel}`);
  if (selectedEffortForCurrentSelection) {
    summary.push(`Effort: ${selectedEffortForCurrentSelection}`);
  }
  if (selectedProviderId === 'anthropic' || selectedProviderId === 'codex') {
    if (selectedFastMode === 'on') summary.push('Fast mode');
    else if (selectedFastMode === 'off') summary.push('Fast disabled');
    else if (selectedProviderId === 'anthropic' && anthropicProviderFastModeDefault) {
      summary.push('Fast default');
    }
  }
  if (effectiveAnthropicRuntimeLimitContext) {
    summary.push('Anthropic limited to 200K context');
  }
  if (skipPermissions) summary.push('Auto-approve tools');
  summary.push('Fresh lead session');
  if (worktreeEnabled && worktreeName.trim()) summary.push(`Worktree: ${worktreeName.trim()}`);
  if (customArgs.trim()) summary.push('Custom CLI args');
  return summary;
}
