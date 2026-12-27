import { GetAttentionSnapshot } from '../../core/application/GetAttentionSnapshot';
import { TeamDataAttentionSource } from '../adapters/output/TeamDataAttentionSource';

import type { UserAttentionApi } from '../../contracts';
import type { TeamDataService } from '@main/services/team/TeamDataService';

export type UserAttentionFeatureFacade = UserAttentionApi;

/** Main composition root; no domain policy or transport-specific behavior. */
export function createUserAttentionFeature(deps: {
  getContextId(): string;
  listGroupNames?: (teamName: string) => Promise<Record<string, string>>;
  getTeamDataService(): Pick<
    TeamDataService,
    'listTeams' | 'getUserAttentionTasks' | 'getMessageFeed'
  > &
    Partial<Pick<TeamDataService, 'saveTaskClarificationAnswers' | 'disagreeTaskClarification'>>;
}): UserAttentionFeatureFacade {
  const source = new TeamDataAttentionSource(deps);
  const snapshot = new GetAttentionSnapshot(source);
  return {
    disagreeClarification: (request) => {
      const isCurrent = () => deps.getContextId() === request.contextId;
      if (!isCurrent()) throw new Error('The task workspace changed');
      const data = deps.getTeamDataService();
      if (!data.disagreeTaskClarification)
        throw new Error('Clarification disagreement unavailable');
      return data.disagreeTaskClarification(request, isCurrent);
    },
    getUserAttentionSnapshot: (teamName) => snapshot.getUserAttentionSnapshot(teamName),
    saveClarificationAnswers: (request) => {
      const isCurrent = () => deps.getContextId() === request.contextId;
      if (!isCurrent()) throw new Error('The task workspace changed');
      const data = deps.getTeamDataService();
      if (!data.saveTaskClarificationAnswers) throw new Error('Question sets are unavailable');
      return data.saveTaskClarificationAnswers(request, isCurrent);
    },
  };
}
