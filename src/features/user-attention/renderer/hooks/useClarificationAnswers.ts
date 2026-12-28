import { useRef, useState, useSyncExternalStore } from 'react';

import { api, isElectronMode } from '@renderer/api';
import { useStore } from '@renderer/store';
import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
  subscribeContextScopedRequestEpoch,
} from '@renderer/store/utils/contextScopedRequestEpoch';
import { getOpenClarificationQuestionSet, readClarificationQuestionSet } from '@shared/utils/clarificationQuestions';

import type { AttentionTaskCandidate } from '../../contracts';
import type { SaveClarificationAnswersRequest } from '@shared/types/clarification';

export type OpenClarificationTask = AttentionTaskCandidate & { priorDisagreements?: Record<string, string> };

function savedDisagreements(comments: NonNullable<import('@shared/types').TeamTask['comments']>, requestId: string): Record<string, string> {
  return Object.fromEntries(comments
    .filter((comment) => comment.author === 'user' && comment.clarificationDisagreement?.requestId === requestId)
    .map((comment) => [comment.clarificationDisagreement!.questionId, comment.text]));
}

export function useClarificationAnswers(refresh: () => void) {
  const contextId = useStore((state) => state.activeContextId);
  const epoch = useSyncExternalStore(
    subscribeContextScopedRequestEpoch,
    captureContextScopedRequestEpoch
  );
  const pendingOpen = useRef<{ epoch: number; key: string } | null>(null);
  const [openingEpoch, setOpeningEpoch] = useState<number | null>(null);
  const [errorEpoch, setErrorEpoch] = useState<number | null>(null);
  const isCurrent = () =>
    useStore.getState().activeContextId === contextId && isContextScopedRequestEpochCurrent(epoch);

  const open = async (
    task: AttentionTaskCandidate,
    activation?: number
  ): Promise<OpenClarificationTask | undefined> => {
    if (!isCurrent()) return undefined;
    const key = JSON.stringify([task.teamName, task.taskId, task.projectPath ?? null, task.questionSet?.requestId ?? null, activation ?? null]);
    if (pendingOpen.current?.epoch === epoch && pendingOpen.current.key === key) return undefined;
    const request = { epoch, key };
    pendingOpen.current = request;
    setOpeningEpoch(epoch);
    setErrorEpoch(null);
    const isRequestCurrent = () => isCurrent() && pendingOpen.current === request;
    try {
      // A row may predate a rejected save or a replacement made by another client.
      // Fetch before opening so recovery cannot reopen the same stale question set.
      const snapshot = await api.getUserAttentionSnapshot(task.teamName);
      if (!isRequestCurrent()) return undefined;
      if (snapshot.contextId !== contextId) throw new Error('The task workspace changed');
      const team = snapshot.teams.find((entry) => entry.teamName === task.teamName);
      const current = team?.tasks.find((entry) => entry.taskId === task.taskId);
      // A messages-only failure must not hide an authoritative task candidate.
      if (!current && (team?.error || (!team && !snapshot.complete))) {
        throw new Error('Task refresh unavailable');
      }
      // A resolved/plain request remains reachable through its normal task view.
      if (!current?.questionSet) return current ?? { ...task, questionSet: undefined };
      if (task.questionSet && current.questionSet.requestId !== task.questionSet.requestId)
        return { ...current, questionSet: undefined };
      const latest = await api.teams.getTask(task.teamName, task.taskId);
      if (!isRequestCurrent()) return undefined;
      if (!latest) throw new Error('The task is unavailable');
      const round = getOpenClarificationQuestionSet(latest);
      if (!round || round.requestId !== current.questionSet.requestId)
        return { ...current, questionSet: undefined };
      const priorDisagreements = savedDisagreements(latest.comments ?? [], round.requestId);
      return { ...current, questionSet: round, priorDisagreements };
    } catch {
      if (isRequestCurrent()) setErrorEpoch(epoch);
      return undefined;
    } finally {
      if (pendingOpen.current === request) {
        pendingOpen.current = null;
        setOpeningEpoch(null);
        if (isCurrent()) refresh();
      }
    }
  };

  const retry = (): void => {
    if (!isCurrent()) return;
    setErrorEpoch(null);
    refresh();
  };

  const save = async (
    task: AttentionTaskCandidate,
    request: Pick<SaveClarificationAnswersRequest, 'requestId' | 'revision' | 'answers'>
  ) => {
    if (!api.saveClarificationAnswers || !isCurrent()) {
      throw new Error('Clarification answers are unavailable');
    }
    try {
      return await api.saveClarificationAnswers({
        ...request,
        contextId,
        teamName: task.teamName,
        taskId: task.taskId,
      });
    } finally {
      // Conflicts and uncertain delivery need reconciliation just as successful saves do.
      if (isCurrent()) refresh();
    }
  };
  const reloadRoundDetails = async (task: AttentionTaskCandidate, requestId: string) => {
    if (!isCurrent()) throw new Error('The task workspace changed');
    const latest = await api.teams.getTask(task.teamName, task.taskId);
    if (!isCurrent() || !latest) throw new Error('The task is unavailable');
    const direct = readClarificationQuestionSet(latest.clarificationQuestionSet);
    let round = direct?.requestId === requestId ? direct : undefined;
    if (!round) {
      for (const comment of latest.comments ?? []) {
        const archived = readClarificationQuestionSet(comment.clarificationQuestionSet);
        if (archived?.requestId === requestId) {
          round = archived.resolvedAt ? archived : { ...archived, resolvedAt: comment.createdAt };
          break;
        }
      }
    }
    if (!round) throw new Error('Clarification round is unavailable');
    return { round, priorDisagreements: savedDisagreements(latest.comments ?? [], requestId) };
  };
  const reloadRound = async (task: AttentionTaskCandidate, requestId: string) =>
    (await reloadRoundDetails(task, requestId)).round;
  const disagree = async (
    task: AttentionTaskCandidate,
    requestId: string,
    questionId: string,
    text: string
  ) => {
    if (!api.disagreeClarification || !isCurrent())
      throw new Error('Clarification disagreement unavailable');
    try {
      return await api.disagreeClarification({
        contextId,
        teamName: task.teamName,
        taskId: task.taskId,
        requestId,
        questionId,
        text,
      });
    } catch (error) {
      if (isCurrent()) {
        const latest = await api.teams.getTask(task.teamName, task.taskId).catch(() => null);
        const existing = latest?.comments?.find((comment) =>
          comment.author === 'user' && comment.clarificationDisagreement?.requestId === requestId &&
          comment.clarificationDisagreement.questionId === questionId);
        if (isCurrent() && existing) return existing;
      }
      throw error;
    } finally {
      if (isCurrent()) refresh();
    }
  };
  return {
    epoch,
    canSave: isElectronMode() && typeof api.saveClarificationAnswers === 'function',
    open,
    retry,
    opening: openingEpoch === epoch,
    openError: errorEpoch === epoch ? 'Unable to load clarification questions' : null,
    save,
    disagree,
    reloadRound,
    reloadRoundDetails,
  };
}
