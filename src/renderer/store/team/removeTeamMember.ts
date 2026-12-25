import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { api } from '@renderer/api';
import { unwrapIpc } from '@renderer/utils/unwrapIpc';
import { buildTeammateRemovedNotice } from '@shared/utils/teammateRemovedNotice';

import type { TeamSlice } from '../slices/teamSlice';

/** Remove one teammate. Main tells a running lead itself; a Host team's lead is told here once removal is confirmed. */
export async function removeTeamMember(
  get: () => TeamSlice,
  teamName: string,
  memberName: string
): Promise<void> {
  const wasAlive = get().teamDataCacheByName[teamName]?.isAlive === true;
  await unwrapIpc('team:removeMember', () => api.teams.removeMember(teamName, memberName));
  // A refused notice never undoes the removal.
  if (wasAlive && isHostTeamSelectionKey(teamName))
    await api.teams
      .processSend(teamName, buildTeammateRemovedNotice([memberName]))
      .catch(() => undefined);
  await get().refreshTeamData(teamName);
}
