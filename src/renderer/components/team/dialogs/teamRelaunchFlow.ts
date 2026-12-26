import { stopHostResume, stopHostResumeRun } from '@renderer/store/team/pendingProvisioningRun';

import type { ReplaceMembersRequest, TeamCreateRequest, TeamLaunchRequest } from '@shared/types';

export interface TeamRelaunchContinuation {
  originalRunId: string | null | undefined;
  stopConfirmed: boolean;
  replaceAttempted: boolean;
  replaceConfirmed: boolean;
  bindingsCommitted?: boolean;
}

interface ExecuteTeamRelaunchOptions {
  teamName: string;
  isTeamAlive: boolean;
  request: TeamLaunchRequest;
  members: TeamCreateRequest['members'];
  /**
   * The roster belongs to a team definition that the team edit flow owns (a
   * per-project team). Required so no caller can forget it: such a relaunch
   * never saves the roster shown in the dialog.
   */
  rosterReadOnly: boolean;
  memberSettingsRelaunch?: ReplaceMembersRequest['memberSettingsRelaunch'];
  rosterMetadata?: Pick<ReplaceMembersRequest, 'command' | 'configuration'> & {
    relaunch?: TeamRelaunchContinuation;
  };
  validateBeforeReplace?: () => Promise<void>;
  stopTeam: (teamName: string) => Promise<void>;
  stopRun?: (runId: string) => Promise<void>;
  replaceMembers: (teamName: string, request: ReplaceMembersRequest) => Promise<void>;
  launchTeam: (request: TeamLaunchRequest) => Promise<unknown>;
  committedReplacement?: string;
  bindingsCommitted?: boolean;
  onMembersReplaced?: (fingerprint: string) => void;
  onBindingsCommitted?: () => void;
  onMembersSaved?: (options?: { includeTeamLead?: boolean }) => void | Promise<void>;
}

export async function executeTeamRelaunch({
  teamName,
  isTeamAlive,
  request,
  members,
  rosterReadOnly,
  memberSettingsRelaunch,
  rosterMetadata,
  validateBeforeReplace,
  stopTeam,
  stopRun,
  replaceMembers,
  launchTeam,
  committedReplacement,
  bindingsCommitted = false,
  onMembersReplaced,
  onBindingsCommitted,
  onMembersSaved,
}: ExecuteTeamRelaunchOptions): Promise<void> {
  const { relaunch, ...persistedMetadata } = rosterMetadata ?? {};
  const replacement = {
    members,
    ...persistedMetadata,
    ...(memberSettingsRelaunch ? { memberSettingsRelaunch } : {}),
  };
  const fingerprint = JSON.stringify(replacement);
  if (committedReplacement !== undefined && committedReplacement !== fingerprint)
    throw new Error(
      'Member settings changed after they were saved. Reopen the editor before retrying.'
    );
  const acknowledgeSavedMembers = async (): Promise<void> => {
    if (rosterReadOnly || bindingsCommitted || relaunch?.bindingsCommitted) return;
    await onMembersSaved?.({
      // A Host configuration write persists the lead settings together with the roster.
      includeTeamLead:
        persistedMetadata.configuration !== undefined ||
        memberSettingsRelaunch?.targetKind === 'lead',
    });
    if (relaunch) relaunch.bindingsCommitted = true;
    onBindingsCommitted?.();
  };
  if (relaunch && rosterReadOnly) {
    await validateBeforeReplace?.();
    if (!relaunch.stopConfirmed) {
      if (isTeamAlive) {
        if (!relaunch.originalRunId || !stopRun)
          throw new Error('Original team run unavailable. Close and reopen relaunch.');
        await stopRun(stopHostResumeRun(relaunch.originalRunId));
      }
      relaunch.stopConfirmed = true;
    }
    await validateBeforeReplace?.();
    await launchTeam(request);
    return;
  }
  if (relaunch) {
    if (!relaunch.replaceConfirmed && committedReplacement === undefined) {
      if (!relaunch.replaceAttempted) {
        await validateBeforeReplace?.();
        if (!relaunch.stopConfirmed) {
          if (isTeamAlive) {
            if (!relaunch.originalRunId || !stopRun)
              throw new Error('Original team run unavailable. Close and reopen relaunch.');
            await stopRun(stopHostResumeRun(relaunch.originalRunId));
          }
          relaunch.stopConfirmed = true;
        }
        await validateBeforeReplace?.();
      }
      relaunch.replaceAttempted = true;
      await replaceMembers(teamName, replacement);
      relaunch.replaceConfirmed = true;
      onMembersReplaced?.(fingerprint);
    }
    await acknowledgeSavedMembers();
    await launchTeam(request);
    return;
  }
  if (committedReplacement === undefined) {
    if (!rosterReadOnly) await validateBeforeReplace?.();
    if (isTeamAlive) {
      stopHostResume(teamName);
      await stopTeam(teamName);
      if (!rosterReadOnly) await validateBeforeReplace?.();
    }
    if (!rosterReadOnly) {
      await replaceMembers(teamName, replacement);
      onMembersReplaced?.(fingerprint);
    }
  }
  await acknowledgeSavedMembers();
  await launchTeam(request);
}
