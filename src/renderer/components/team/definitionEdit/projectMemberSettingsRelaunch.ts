import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import {
  assertMemberSettingsRelaunchRoster,
  isCanonicalSettingsLead,
} from '@features/team-provisioning/renderer';
import { api } from '@renderer/api';
import { stopHostResume } from '@renderer/store/team/pendingProvisioningRun';

import { loadDefinitionMembers } from './definitionMemberSettings';

import type { MemberSettingsRelaunchDraft } from '@features/team-provisioning/renderer';
import type { ReplaceMembersRequest, ResolvedTeamMember, TeamLaunchRequest } from '@shared/types';

export async function validateProjectMemberSettingsRelaunch(
  logicalTeamName: string,
  baseline: readonly ResolvedTeamMember[],
  draft: MemberSettingsRelaunchDraft
): Promise<void> {
  const current = await loadDefinitionMembers(
    logicalTeamName,
    draft.memberName,
    baseline.find(isCanonicalSettingsLead)?.name
  );
  if (!Array.isArray(current)) throw new Error('Team settings changed. Reopen member settings.');
  assertMemberSettingsRelaunchRoster(logicalTeamName, current, baseline, draft);
}

export async function validateTeamMemberSettingsRelaunch(
  logicalTeamName: string | undefined,
  visibleTeamName: string,
  baseline: readonly ResolvedTeamMember[],
  draft: MemberSettingsRelaunchDraft
): Promise<void> {
  if (logicalTeamName)
    return validateProjectMemberSettingsRelaunch(logicalTeamName, baseline, draft);
  const current = await api.teams.getData(visibleTeamName, { includeMemberBranches: false });
  assertMemberSettingsRelaunchRoster(current.teamName, current.members, baseline, draft);
}

/** The person confirmed a relaunch: stop, commit the guarded definition intent, then launch. */
export async function executeProjectMemberSettingsRelaunch(input: {
  logicalTeamName: string;
  baseline: readonly ResolvedTeamMember[];
  draft: MemberSettingsRelaunchDraft;
  intent: NonNullable<ReplaceMembersRequest['memberSettingsRelaunch']>;
  commandId: string;
  alreadyCommitted?: boolean;
  bindingsCommitted?: boolean;
  request: TeamLaunchRequest;
  onSettingsCommitted?: () => void;
  onMembersSaved?: (options?: { includeTeamLead?: boolean }) => void | Promise<void>;
  launch: (request: TeamLaunchRequest) => Promise<void>;
}): Promise<void> {
  const { logicalTeamName, baseline, draft, intent, commandId } = input;
  if (!input.alreadyCommitted)
    await validateProjectMemberSettingsRelaunch(logicalTeamName, baseline, draft);
  stopHostResume(logicalTeamName);
  if (await api.teams.processAlive(logicalTeamName)) await api.teams.stop(logicalTeamName);
  if (!input.alreadyCommitted) {
    const common = {
      commandId,
      idempotencyKey: commandId,
      teamName: logicalTeamName,
      memberName: draft.memberName,
      expectedFingerprint: draft.expectedFingerprint,
      relaunchGuard: {
        expectedTeamSettingsFingerprint: intent.expectedTeamSettingsFingerprint,
        baseline: intent.baseline,
      },
    };
    const result = await api.teams.updateMemberSettings(
      draft.targetKind === 'lead'
        ? {
            ...common,
            targetKind: 'lead',
            leadRuntime: { model: intent.model, effort: intent.effort },
          }
        : { ...common, targetKind: 'member', settings: draft.settings }
    );
    // recovery_required is an uncertain/partial write, not proof of a committed definition.
    // Keep launch blocked until the user reopens settings and reconciles the current state.
    if (
      result.outcome !== 'completed' ||
      !['no_changes', 'persisted_only'].includes(result.effect)
    ) {
      throw new Error('Could not safely save member settings. Reopen the editor before retrying.');
    }
    // Record the durable definition write before the independent renderer binding
    // acknowledgement. If that acknowledgement fails, retry only that step.
    input.onSettingsCommitted?.();
  }
  if (!input.bindingsCommitted) {
    await Promise.resolve(
      input.onMembersSaved?.({ includeTeamLead: intent.targetKind === 'lead' })
    );
  }
  await input.launch(
    isHostTeamSelectionKey(logicalTeamName)
      ? { ...input.request, savedRosterCommandId: commandId }
      : input.request
  );
}
