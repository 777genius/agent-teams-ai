import type { ReplaceMembersRequest, TeamCreateRequest, TeamLaunchRequest } from '@shared/types';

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
  validateBeforeReplace?: () => Promise<void>;
  stopTeam: (teamName: string) => Promise<void>;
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
  validateBeforeReplace,
  stopTeam,
  replaceMembers,
  launchTeam,
  committedReplacement,
  bindingsCommitted = false,
  onMembersReplaced,
  onBindingsCommitted,
  onMembersSaved,
}: ExecuteTeamRelaunchOptions): Promise<void> {
  const replacement = { members, ...(memberSettingsRelaunch ? { memberSettingsRelaunch } : {}) };
  const fingerprint = JSON.stringify(replacement);
  if (committedReplacement !== undefined && committedReplacement !== fingerprint)
    throw new Error(
      'Member settings changed after they were saved. Reopen the editor before retrying.'
    );
  if (committedReplacement === undefined) {
    if (!rosterReadOnly) await validateBeforeReplace?.();
    if (isTeamAlive) {
      await stopTeam(teamName);
      if (!rosterReadOnly) await validateBeforeReplace?.();
    }
    if (!rosterReadOnly) {
      await replaceMembers(teamName, replacement);
      onMembersReplaced?.(fingerprint);
    }
  }
  if (!rosterReadOnly && !bindingsCommitted) {
    await Promise.resolve(
      onMembersSaved?.({ includeTeamLead: memberSettingsRelaunch?.targetKind === 'lead' })
    );
    onBindingsCommitted?.();
  }
  await launchTeam(request);
}
