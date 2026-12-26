import type { ResolvedTeamMember, TeamCreateRequest, TeamMemberSnapshot } from '@shared/types';

export function resolveLaunchDialogMembers(
  members: readonly TeamMemberSnapshot[]
): ResolvedTeamMember[] {
  return members.map((member) => {
    return {
      ...member,
      status: member.currentTaskId ? 'active' : 'idle',
      messageCount: 0,
      lastActiveAt: null,
    };
  });
}

export function resolveSavedLaunchDialogMembers(
  members: TeamCreateRequest['members']
): ResolvedTeamMember[] {
  return members.map((member) => ({
    ...member,
    joinedAt: 0,
    currentTaskId: null,
    taskCount: 0,
    messageCount: 0,
    lastActiveAt: null,
    status: 'idle' as const,
  }));
}
