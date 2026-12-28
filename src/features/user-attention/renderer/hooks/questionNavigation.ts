import { useSyncExternalStore } from 'react';

import { useStore } from '@renderer/store';
import { hasClarificationOutcome } from '@shared/utils/clarificationQuestions';

import type { AttentionTaskCandidate } from '../../contracts';
import type { AttentionModel } from '../../core/domain/buildAttention';

let intent: { version: number; contextId: string | null; tabId: string | null; task?: AttentionTaskCandidate } = {
  version: 0,
  contextId: null,
  tabId: null,
};
const listeners = new Set<() => void>();
const consumed: Record<'filter' | 'open', number> = { filter: 0, open: 0 };

/** Each mounted consumer handles a navigation request at most once, including after remount. */
export function consumeQuestionsViewRequest(version: number, consumer: 'filter' | 'open', tabId: string | undefined): boolean {
  if (!tabId || version !== intent.version || tabId !== intent.tabId || version <= consumed[consumer]) return false;
  consumed[consumer] = version;
  return true;
}

export function requestQuestionsView(
  contextId: string | null,
  tabId: string,
  task?: AttentionTaskCandidate
): number {
  intent = { version: intent.version + 1, contextId, tabId, task };
  listeners.forEach((listener) => listener());
  return intent.version;
}

export function useQuestionsViewRequest(): { intent: typeof intent; contextId: string | null } {
  const contextId = useStore((state) => state.activeContextId);
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => intent,
    () => intent
  );
  return { intent: current, contextId };
}

export function taskHasOpenQuestions(task: AttentionTaskCandidate): boolean {
  return (task.questionSet?.questions ?? []).some((question) => !hasClarificationOutcome(question));
}

export function countOpenQuestions(model: AttentionModel | null): number {
  if (!model?.complete) return 0;
  const unique = new Set<string>();
  for (const task of model.tasks) {
    for (const question of task.questionSet?.questions ?? []) {
      if (!hasClarificationOutcome(question)) {
        unique.add(JSON.stringify([task.teamName, task.taskId, question.id]));
      }
    }
  }
  return unique.size;
}
