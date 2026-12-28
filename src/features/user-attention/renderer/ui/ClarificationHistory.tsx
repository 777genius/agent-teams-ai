import { useEffect, useMemo, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import {
  getOpenClarificationQuestionSet,
  readClarificationQuestionSet,
} from '@shared/utils/clarificationQuestions';

import { useClarificationAnswers } from '../hooks/useClarificationAnswers';

import { ClarificationQuestionsDialog } from './ClarificationQuestionsDialog';

import type { AttentionTaskCandidate } from '../../contracts';
import type { TeamTask } from '@shared/types';
import type { ClarificationQuestionSet } from '@shared/types/clarification';

export const ClarificationHistory = ({
  task,
  teamName,
}: {
  task: TeamTask;
  teamName: string;
}): React.JSX.Element | null => {
  const { t } = useAppTranslation('common');
  const [selection, setSelection] = useState<{
    round: ClarificationQuestionSet; epoch: number; teamName: string; taskId: string; projectPath?: string;
    priorDisagreements?: Record<string, string>;
    returnFocus?: HTMLElement;
  } | null>(null);
  const { epoch, canSave, open, openError, save, disagree, reloadRound, reloadRoundDetails } = useClarificationAnswers(() => undefined);
  const [historyError, setHistoryError] = useState(false);
  const [loading, setLoading] = useState(false);
  const scope = useRef(0);
  useEffect(() => {
    scope.current += 1;
    setSelection(null);
    setHistoryError(false);
    setLoading(false);
  }, [epoch, teamName, task.id, task.projectPath]);
  const selected = selection?.epoch === epoch && selection.teamName === teamName &&
    selection.taskId === task.id && selection.projectPath === task.projectPath ? selection.round : null;
  const selectRound = (round: ClarificationQuestionSet, priorDisagreements?: Record<string, string>, returnFocus?: HTMLElement) =>
    setSelection({ round, epoch, teamName, taskId: task.id, projectPath: task.projectPath, priorDisagreements, returnFocus });
  const current = getOpenClarificationQuestionSet(task);
  const rounds = useMemo(() => {
    const found = new Map<string, ClarificationQuestionSet>();
    for (const comment of task.comments ?? []) {
      const set = readClarificationQuestionSet(comment.clarificationQuestionSet);
      if (set)
        found.set(set.requestId, set.resolvedAt ? set : { ...set, resolvedAt: comment.createdAt });
    }
    if (task.clarificationQuestionSet)
      found.set(task.clarificationQuestionSet.requestId, task.clarificationQuestionSet);
    return [...found.values()];
  }, [task.comments, task.clarificationQuestionSet]);
  if (!canSave || rounds.length === 0) return null;
  const candidate: AttentionTaskCandidate = {
    teamName,
    taskId: task.id,
    teamDisplayName: teamName,
    subject: task.subject,
    projectPath: task.projectPath,
    requestedAt: task.clarificationRequestedAt ?? null,
  };
  return (
    <div className="flex flex-wrap gap-2">
      {rounds.map((round, index) => (
        <Button
          key={round.requestId}
          type="button"
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={(event) => {
            const returnFocus = event.currentTarget;
            if (round.requestId === current?.requestId) {
              const openingScope = scope.current;
              setLoading(true);
              setHistoryError(false);
              void (async () => {
                try {
                  const fresh = await open({ ...candidate, questionSet: current }, openingScope);
                  if (!fresh || openingScope !== scope.current) return;
                  if (fresh.questionSet) selectRound(fresh.questionSet, fresh.priorDisagreements, returnFocus);
                  else {
                    const historical = await reloadRoundDetails(candidate, round.requestId);
                    if (openingScope === scope.current) selectRound(historical.round, historical.priorDisagreements, returnFocus);
                  }
                } catch {
                  if (openingScope === scope.current) setHistoryError(true);
                } finally {
                  if (openingScope === scope.current) setLoading(false);
                }
              })();
            } else
              selectRound(
                round.resolvedAt ? round : { ...round, resolvedAt: new Date(0).toISOString() }, undefined, returnFocus
              );
          }}
        >
          {round.requestId === current?.requestId
            ? t('attention.questionSets.viewQuestions')
            : t('attention.questionSets.historyRound', { count: index + 1 })}
        </Button>
      ))}
      {(openError || historyError) && <p role="alert" className="text-xs text-red-500">{t('attention.loadFailed')}</p>}
      {selected && (
        <ClarificationQuestionsDialog
          key={selected.requestId}
          task={candidate}
          returnFocus={selection?.returnFocus}
          questionSet={selected}
          priorDisagreements={{ ...Object.fromEntries(
            (task.comments ?? [])
              .filter(
                (comment) => comment.clarificationDisagreement?.requestId === selected.requestId
              )
              .map((comment) => [comment.clarificationDisagreement!.questionId, comment.text])
          ), ...selection?.priorDisagreements }}
          onClose={() => setSelection(null)}
          onOpenTask={() => setSelection(null)}
          onSave={(request) => save(candidate, request)}
          onReload={(requestId) => reloadRound(candidate, requestId)}
          onDisagree={(questionId, text) =>
            disagree(candidate, selected.requestId, questionId, text)
          }
        />
      )}
    </div>
  );
}
