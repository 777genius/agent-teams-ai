import { useSyncExternalStore } from 'react';

import { api, isElectronMode } from '@renderer/api';
import { useStore } from '@renderer/store';
import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
  subscribeContextScopedRequestEpoch,
} from '@renderer/store/utils/contextScopedRequestEpoch';

import type { AttentionTaskCandidate } from '../../contracts';
import type { SaveClarificationAnswersRequest } from '@shared/types/clarification';

export function useClarificationAnswers(refresh: () => void) {
  const contextId = useStore((state) => state.activeContextId);
  const epoch = useSyncExternalStore(subscribeContextScopedRequestEpoch, captureContextScopedRequestEpoch);
  const save = async (
    task: AttentionTaskCandidate,
    request: Pick<SaveClarificationAnswersRequest, 'requestId' | 'revision' | 'answers'>
  ) => {
    if (!api.saveClarificationAnswers || useStore.getState().activeContextId !== contextId ||
        !isContextScopedRequestEpochCurrent(epoch)) {
      throw new Error('Clarification answers are unavailable');
    }
    const updated = await api.saveClarificationAnswers({ ...request, contextId, teamName: task.teamName, taskId: task.taskId });
    if (isContextScopedRequestEpochCurrent(epoch)) refresh();
    return updated;
  };
  return { epoch, canSave: isElectronMode() && typeof api.saveClarificationAnswers === 'function', save };
}
