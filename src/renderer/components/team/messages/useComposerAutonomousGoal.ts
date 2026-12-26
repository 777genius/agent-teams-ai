import { isAutonomousGoalOptions, isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { useAppTranslation } from '@features/localization/renderer';
import { useStore } from '@renderer/store';

import { goalLimitBounds } from './autonomousGoalView';
import { restoredAutonomousGoalRequest } from './composerSendUtils';

import type { UseComposerDraftResult } from '@renderer/hooks/useComposerDraft';

/** Advisory UI gate. Intake and every automatic claim are independently authorized by the Host. */
export function useComposerAutonomousGoal(
  teamName: string,
  draft: Pick<
    UseComposerDraftResult,
    'address' | 'revisionContext' | 'actionMode' | 'autonomousGoal' | 'snapshot'
  >,
  context: {
    isLeadRecipient: boolean;
    isCrossTeam: boolean;
    isTeamAlive?: boolean;
    nativeCommand: boolean;
  }
) {
  const { t, resolvedLanguage } = useAppTranslation('team');
  const goalAvailable = useStore(
    (state) =>
      state.selectedTeamName === teamName &&
      state.selectedTeamData?.autonomousGoalAvailable === true
  );
  const goalStatus = useStore((state) => {
    const goal =
      state.selectedTeamName === teamName ? state.selectedTeamData?.autonomousGoal : undefined;
    // A closed goal is history; the Host omits it, this only guards a stale control result.
    return goal?.closed ? undefined : goal;
  });
  const content = draft.snapshot();
  const original = restoredAutonomousGoalRequest(
    content,
    teamName,
    draft.address.target.kind === 'direct' ? draft.address.target.participant : ''
  );
  const goalEligible =
    isHostTeamSelectionKey(teamName) &&
    (goalAvailable || !!original) &&
    context.isLeadRecipient &&
    !context.isCrossTeam &&
    !!context.isTeamAlive &&
    draft.address.target.kind === 'direct' &&
    draft.revisionContext === null &&
    !context.nativeCommand &&
    draft.actionMode !== 'ask';
  let goalOptionsValid = !draft.autonomousGoal || isAutonomousGoalOptions(draft.autonomousGoal);
  if (content.restoredOrigin?.autonomousGoalRequest && !original) goalOptionsValid = false;
  const goalRestrictionReason = !goalOptionsValid
    ? content.restoredOrigin?.autonomousGoalRequest
      ? t('autonomousGoal.restriction.restoreOriginal')
      : t('autonomousGoal.limitsInvalid', goalLimitBounds(resolvedLanguage))
    : !draft.autonomousGoal
      ? null
      : !goalEligible
        ? draft.actionMode === 'ask'
          ? t('autonomousGoal.restriction.chooseMode')
          : goalStatus && !goalAvailable
            ? t('autonomousGoal.restriction.objectiveExists')
            : t('autonomousGoal.restriction.needsLead')
        : null;
  return { goalAvailable, goalStatus, goalEligible, goalOptionsValid, goalRestrictionReason };
}
