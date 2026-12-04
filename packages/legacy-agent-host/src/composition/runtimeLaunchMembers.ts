import type { HostedTeam, MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';
/** Saved original members plus explicitly joined same-run native additions. No current mutable-roster adoption. */
export function runtimeLaunchMembers(team: HostedTeam, entries: readonly (MemberEntry | RuntimeMemberObservation)[]) {
  const members = [...team.definition.members];
  for (const entry of entries) {
    if (
      entry.team.owner !== team.owner ||
      entry.binding.runId !== (team.launchId ?? team.definition.scope.runId)
    )
      continue;
    const member = entry.team.definition.members.find(
      (row) => row.memberId === entry.binding.memberId
    );
    if (member) {
      const index = members.findIndex(row => row.memberId === member.memberId);
      if (index < 0) members.push(member);
      else if ('liveRosterCapture' in entry && entry.liveRosterCapture) members[index] = member;
    }
  }
  return members;
}
