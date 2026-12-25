import { useMemo } from 'react';

import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';

import {
  buildEditTeamMemberRosterSnapshot,
  getLiveRosterIdentityChanges,
  getMembersRequiringRuntimeRestart,
  getUnsupportedLiveMixedPrimaryMutationNames,
} from './editTeamRuntimeChanges';

import type { MemberDraft } from '@renderer/components/team/members/membersEditorTypes';
import type { ResolvedTeamMember, TeamProvisioningMemberInput } from '@shared/types';

/** What a Save would change in the roster of an open Edit Team dialog, and what that means for a live team. */
export function useEditTeamLiveChanges(params: {
  teamName: string;
  isTeamAlive: boolean;
  leadProviderId?: string;
  currentMembers: ResolvedTeamMember[];
  builtMembers: TeamProvisioningMemberInput[];
  members: MemberDraft[];
  memberRestartWarning: string;
}) {
  const { isTeamAlive, currentMembers, builtMembers, members } = params;
  const membersToRestart = useMemo(
    () =>
      isTeamAlive
        ? getMembersRequiringRuntimeRestart({
            previousMembers: currentMembers,
            nextMembers: builtMembers,
          })
        : [],
    [builtMembers, currentMembers, isTeamAlive]
  );
  const builtMembersByName = useMemo(
    () =>
      new Map(builtMembers.map((member) => [member.name.trim().toLowerCase(), member] as const)),
    [builtMembers]
  );
  const currentMemberRosterSnapshot = useMemo(
    () => buildEditTeamMemberRosterSnapshot(currentMembers),
    [currentMembers]
  );
  const nextMemberRosterSnapshot = useMemo(
    () => buildEditTeamMemberRosterSnapshot(builtMembers),
    [builtMembers]
  );
  const hasMemberRosterChanges = currentMemberRosterSnapshot !== nextMemberRosterSnapshot;
  const currentMembersByName = useMemo(
    () =>
      new Map(currentMembers.map((member) => [member.name.trim().toLowerCase(), member] as const)),
    [currentMembers]
  );
  const isLiveMixedOpenCodeSideLaneTeam = useMemo(
    () =>
      isTeamAlive &&
      params.leadProviderId !== 'opencode' &&
      currentMembers.some((member) => !member.removedAt && member.providerId === 'opencode'),
    [currentMembers, isTeamAlive, params.leadProviderId]
  );
  const liveRuntimeRefreshMemberNames = useMemo(
    () =>
      Array.from(new Set(membersToRestart.map((memberName) => memberName.trim()).filter(Boolean))),
    [membersToRestart]
  );
  const liveIdentityChanges = useMemo(
    () =>
      isTeamAlive
        ? getLiveRosterIdentityChanges({
            previousMembers: currentMembers,
            nextDrafts: members,
          })
        : { renamed: [], removed: [] },
    [currentMembers, isTeamAlive, members]
  );
  const hasBlockedLiveIdentityChanges = liveIdentityChanges.renamed.length > 0;
  const liveRemovedExistingMembers = useMemo(
    () => (isTeamAlive ? liveIdentityChanges.removed : []),
    [isTeamAlive, liveIdentityChanges.removed]
  );
  const unsupportedLiveMixedPrimaryMutationNames = useMemo(
    () =>
      isLiveMixedOpenCodeSideLaneTeam
        ? getUnsupportedLiveMixedPrimaryMutationNames({
            membersToRestart,
            liveRemovedExistingMembers,
            builtMembersByName,
            currentMembersByName,
          })
        : [],
    [
      builtMembersByName,
      currentMembersByName,
      isLiveMixedOpenCodeSideLaneTeam,
      liveRemovedExistingMembers,
      membersToRestart,
    ]
  );
  const hasNewLiveTeammates = useMemo(
    () =>
      isTeamAlive && members.some((member) => !member.removedAt && !member.originalName?.trim()),
    [isTeamAlive, members]
  );
  const memberWarningById = useMemo(() => {
    const restartNames = new Set(
      liveRuntimeRefreshMemberNames.map((memberName) => memberName.trim().toLowerCase())
    );
    if (restartNames.size === 0) {
      return undefined;
    }
    return Object.fromEntries(
      members.map((member) => [
        member.id,
        restartNames.has(member.name.trim().toLowerCase()) ? params.memberRestartWarning : null,
      ])
    );
  }, [liveRuntimeRefreshMemberNames, members, params.memberRestartWarning]);

  const liveHostCompound =
    isHostTeamSelectionKey(params.teamName) &&
    isTeamAlive &&
    (liveRuntimeRefreshMemberNames.length > 0 || liveRemovedExistingMembers.length > 0);
  return {
    hasMemberRosterChanges,
    liveRuntimeRefreshMemberNames,
    liveIdentityChanges,
    hasBlockedLiveIdentityChanges,
    liveRemovedExistingMembers,
    unsupportedLiveMixedPrimaryMutationNames,
    hasNewLiveTeammates,
    memberWarningById,
    liveHostCompound,
  };
}
