import { useMemo, useState } from 'react';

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
  const [selected, setSelected] = useState<ClarificationQuestionSet | null>(null);
  const { canSave, open, openError, save, disagree, reloadRound } = useClarificationAnswers(() => undefined);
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
          onClick={() => {
            if (round.requestId === current?.requestId) {
              void open({ ...candidate, questionSet: current }).then((fresh) => {
                if (fresh?.questionSet) setSelected(fresh.questionSet);
              });
            } else
              setSelected(
                round.resolvedAt ? round : { ...round, resolvedAt: new Date(0).toISOString() }
              );
          }}
        >
          {round.requestId === current?.requestId
            ? t('attention.questionSets.viewQuestions')
            : t('attention.questionSets.historyRound', { count: index + 1 })}
        </Button>
      ))}
      {openError && <p role="alert" className="text-xs text-red-500">{t('attention.loadFailed')}</p>}
      {selected && (
        <ClarificationQuestionsDialog
          key={selected.requestId}
          task={candidate}
          questionSet={selected}
          priorDisagreements={Object.fromEntries(
            (task.comments ?? [])
              .filter(
                (comment) => comment.clarificationDisagreement?.requestId === selected.requestId
              )
              .map((comment) => [comment.clarificationDisagreement!.questionId, comment.text])
          )}
          onClose={() => setSelected(null)}
          onOpenTask={() => setSelected(null)}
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
