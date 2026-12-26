import { useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import { Label } from '@renderer/components/ui/label';
import { Textarea } from '@renderer/components/ui/textarea';
import { getBaseName } from '@renderer/utils/pathUtils';
import { MAX_CLARIFICATION_ANSWER_LENGTH } from '@shared/utils/clarificationQuestions';

import type { AttentionTaskCandidate } from '../../contracts';
import type {
  ClarificationQuestionSet,
  SaveClarificationAnswersRequest,
} from '@shared/types/clarification';

interface Props {
  task: AttentionTaskCandidate;
  questionSet: ClarificationQuestionSet;
  onClose: () => void;
  onOpenTask: () => void;
  onSave: (
    request: Pick<SaveClarificationAnswersRequest, 'requestId' | 'revision' | 'answers'>
  ) => Promise<ClarificationQuestionSet>;
}

export const ClarificationQuestionsDialog = ({
  task,
  questionSet,
  onClose,
  onOpenTask,
  onSave,
}: Readonly<Props>): React.JSX.Element => {
  const { t } = useAppTranslation('common');
  const [saved, setSaved] = useState(questionSet);
  const [draft, setDraft] = useState<Partial<Record<string, string>>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const savingRef = useRef(false);
  const edits = saved.questions.flatMap(({ id, answer }) => {
    const text = draft[id]?.trim();
    return text === undefined || text === (answer ?? '') ? [] : [{ questionId: id, text }];
  });
  const count = saved.questions.filter(({ answer }) => answer).length;
  const project = task.projectPath && (getBaseName(task.projectPath) || task.projectPath);
  const completed = Boolean(saved.resolvedAt);

  const submit = async (): Promise<void> => {
    if (savingRef.current || completed || !edits.length) return;
    savingRef.current = true;
    setSaving(true);
    setError(false);
    try {
      const result = await onSave({
        requestId: saved.requestId,
        revision: saved.revision,
        answers: edits,
      });
      setSaved(result);
      setDraft({});
    } catch {
      setError(true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !savingRef.current) onClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl" closeDisabled={saving}>
        <DialogHeader className="pr-8 text-left">
          <DialogTitle className="break-words">{task.subject}</DialogTitle>
          <DialogDescription className="break-words">
            {[project, task.teamDisplayName, saved.requestedBy].filter(Boolean).join(' · ')}
          </DialogDescription>
          {saved.purpose && (
            <p className="whitespace-pre-wrap break-words text-sm text-text-secondary">
              {saved.purpose}
            </p>
          )}
        </DialogHeader>
        <p role="status" className="text-sm text-text-secondary">
          {t(completed ? 'attention.questionSets.resolved' : 'attention.questionSets.progress', {
            answered: count,
            total: saved.questions.length,
          })}
        </p>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {saved.questions.map(({ id, prompt, required, answer }) => {
            const fieldId = `clarification-${saved.requestId}-${id}`;
            return (
              <div key={id} className="space-y-2">
                <Label htmlFor={fieldId} className="block whitespace-pre-wrap break-words">
                  {prompt}{' '}
                  <span className="text-xs font-normal text-text-secondary">
                    (
                    {t(
                      required
                        ? 'attention.questionSets.required'
                        : 'attention.questionSets.optional'
                    )}
                    )
                  </span>
                </Label>
                <Textarea
                  id={fieldId}
                  value={draft[id] ?? answer ?? ''}
                  readOnly={completed}
                  disabled={saving}
                  maxLength={MAX_CLARIFICATION_ANSWER_LENGTH}
                  onChange={(event) => {
                    setError(false);
                    setDraft((current) => ({ ...current, [id]: event.target.value }));
                  }}
                />
              </div>
            );
          })}
          {error && (
            <p role="alert" className="text-sm text-red-500">
              {t('attention.questionSets.saveFailed')}
            </p>
          )}
          {!completed && (
            <p className="text-xs text-text-secondary">{t('attention.questionSets.saveHint')}</p>
          )}
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button type="button" variant="outline" disabled={saving} onClick={onOpenTask}>
              {t('attention.questionSets.openTask')}
            </Button>
            {completed ? (
              <Button type="button" onClick={onClose}>
                {t('actions.close')}
              </Button>
            ) : (
              <Button type="submit" disabled={saving || !edits.length}>
                {t(saving ? 'attention.questionSets.saving' : 'attention.questionSets.save')}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
