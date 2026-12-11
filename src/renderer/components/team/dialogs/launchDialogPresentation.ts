import { getProviderLabel } from './launchTeamDialogHelpers';

import type { MemberDraft } from '@renderer/components/team/members/membersEditorTypes';
import type { TeamFastMode, TeamProviderId } from '@shared/types';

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
    summary.push(`${worktreeMemberCount} teammate worktree${worktreeMemberCount === 1 ? '' : 's'}`);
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
