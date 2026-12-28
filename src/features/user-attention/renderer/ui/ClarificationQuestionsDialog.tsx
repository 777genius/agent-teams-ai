import { useLayoutEffect, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@renderer/components/ui/alert-dialog';
import { Button } from '@renderer/components/ui/button';
import { Checkbox } from '@renderer/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import { Label } from '@renderer/components/ui/label';
import { QuestionOptionContent } from '@renderer/components/ui/QuestionOptionContent';
import { Textarea } from '@renderer/components/ui/textarea';
import { getBaseName } from '@renderer/utils/pathUtils';
import { hasClarificationOutcome, MAX_CLARIFICATION_ANSWER_LENGTH } from '@shared/utils/clarificationQuestions';

import type { AttentionTaskCandidate } from '../../contracts';
import type {
  ClarificationQuestionSet,
  SaveClarificationAnswersRequest,
} from '@shared/types/clarification';

interface Props {
  task: AttentionTaskCandidate;
  visible?: boolean;
  returnFocus?: HTMLElement;
  questionSet: ClarificationQuestionSet;
  onDisagree?: (questionId: string, text: string) => Promise<unknown>;
  onReload?: (requestId: string) => Promise<ClarificationQuestionSet>;
  priorDisagreements?: Readonly<Record<string, string>>;
  onClose: () => void;
  onOpenTask: () => void;
  onSave: (
    request: Pick<SaveClarificationAnswersRequest, 'requestId' | 'revision' | 'answers'>
  ) => Promise<ClarificationQuestionSet>;
}

export const ClarificationQuestionsDialog = ({
  task,
  visible = true,
  returnFocus,
  questionSet,
  onDisagree,
  onReload,
  priorDisagreements,
  onClose,
  onOpenTask,
  onSave,
}: Readonly<Props>): React.JSX.Element => {
  const { t } = useAppTranslation('common');
  const [saved, setSaved] = useState(questionSet);
  const [draft, setDraft] = useState<Partial<Record<string, string>>>({});
  const [choiceDraft, setChoiceDraft] = useState<
    Partial<Record<string, { optionIds: string[]; customText: string }>>
  >({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [saveConfirmed, setSaveConfirmed] = useState(false);
  const [partiallyRecovered, setPartiallyRecovered] = useState(false);
  const [index, setIndex] = useState(0);
  const [exitAction, setExitAction] = useState<'close' | 'task' | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [disagreementId, setDisagreementId] = useState<string | null>(null);
  const [disagreementText, setDisagreementText] = useState('');
  const [disagreementError, setDisagreementError] = useState(false);
  const [unsentDisagreements, setUnsentDisagreements] = useState<Record<string, string>>({});
  const [submittedDisagreements, setSubmittedDisagreements] = useState<Record<string, string>>({
    ...priorDisagreements,
  });
  const savingRef = useRef(false);
  const questionLabelRef = useRef<HTMLLabelElement>(null);
  const previousIndex = useRef(index);
  useLayoutEffect(() => {
    if (previousIndex.current !== index && visible) questionLabelRef.current?.focus();
    previousIndex.current = index;
  }, [index, visible]);
  const edits: SaveClarificationAnswersRequest['answers'] = [];
  for (const question of saved.questions) {
    if (question.agentResolution) continue;
    if (question.mode) {
      const selection = choiceDraft[question.id];
      if (
        selection &&
        JSON.stringify(selection) !==
          JSON.stringify(question.selection ?? { optionIds: [], customText: '' })
      )
        edits.push({ questionId: question.id, selection });
    } else {
      const text = draft[question.id]?.trim();
      if (text !== undefined && text !== (question.answer ?? ''))
        edits.push({ questionId: question.id, text });
    }
  }
  const hasAnswer = (question: ClarificationQuestionSet['questions'][number]): boolean => {
    if (question.agentResolution) return true;
    if (!question.mode) return Boolean((draft[question.id] ?? question.answer ?? '').trim());
    const selection = choiceDraft[question.id] ?? question.selection;
    return Boolean(selection?.optionIds.length || selection?.customText.trim());
  };
  const count = saved.questions.filter(hasClarificationOutcome).length;
  const project = task.projectPath && (getBaseName(task.projectPath) || task.projectPath);
  const completed = Boolean(saved.resolvedAt);
  const hasConflictDraft = saved.questions.some((question) => {
    if (!question.agentResolution || submittedDisagreements[question.id]) return false;
    const selection = choiceDraft[question.id];
    return Boolean(draft[question.id]?.trim() || selection?.optionIds.length || selection?.customText.trim());
  });

  const requestExit = (action: 'close' | 'task'): void => {
    if (savingRef.current) return;
    if (edits.length || hasConflictDraft || Object.keys(unsentDisagreements).length) setExitAction(action);
    else if (action === 'close') onClose();
    else onOpenTask();
  };

  const submit = async (): Promise<void> => {
    if (savingRef.current || completed || !edits.length) return;
    savingRef.current = true;
    setSaving(true);
    setError(false);
    setSaveConfirmed(false);
    setPartiallyRecovered(false);
    try {
      const result = await onSave({
        requestId: saved.requestId,
        revision: saved.revision,
        answers: edits,
      });
      setSaved(result);
      setSaveConfirmed(true);
      const submittedIds = new Set(edits.map((edit) => edit.questionId));
      setDraft((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !submittedIds.has(id))));
      setChoiceDraft((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !submittedIds.has(id))));
    } catch {
      setError(true);
      if (onReload) {
        try {
          const refreshed = await onReload(saved.requestId);
          if (refreshed.requestId === saved.requestId) {
            setSaved(refreshed);
            const confirmedIds = new Set(edits.filter((edit) => {
              const question = refreshed.questions.find((entry) => entry.id === edit.questionId);
              if (!question || question.agentResolution) return false;
              if (edit.selection) {
                const stored = question.selection ?? { optionIds: [], customText: '' };
                return JSON.stringify(stored.optionIds) === JSON.stringify(edit.selection.optionIds) &&
                  stored.customText === edit.selection.customText.trim();
              }
              return (question.answer ?? '') === (edit.text ?? '').trim();
            }).map((edit) => edit.questionId));
            if (confirmedIds.size) {
              setDraft((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !confirmedIds.has(id))));
              setChoiceDraft((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !confirmedIds.has(id))));
              setPartiallyRecovered(confirmedIds.size < edits.length);
              if (confirmedIds.size === edits.length) {
                setError(false);
                setSaveConfirmed(true);
              }
            }
          }
        } catch {
          // Keep the draft for copying if the original round is no longer available.
        }
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={visible}
      onOpenChange={(open) => {
        if (!open) requestExit('close');
      }}
    >
      <DialogContent
        className="sm:max-w-2xl"
        closeDisabled={saving}
        onCloseAutoFocus={(event) => {
          if (returnFocus?.isConnected && returnFocus.getClientRects().length) {
            event.preventDefault();
            returnFocus.focus();
          }
        }}
      >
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
          {t(completed
            ? (saveConfirmed ? 'attention.questionSets.resolved' : 'attention.questionSets.closed')
            : 'attention.questionSets.progress', {
            answered: count,
            total: saved.questions.length,
          })}
        </p>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const allRequiredAnswered = saved.questions.every(
              (question) => !question.required || hasAnswer(question)
            );
            const unansweredOptional = saved.questions.some(
              (question) => !question.required && !hasAnswer(question)
            );
            if (allRequiredAnswered && unansweredOptional) setConfirmClose(true);
            else void submit();
          }}
        >
          {saved.questions.length > 1 && (
            <p role="status">
              {t('attention.questionSets.step', {
                current: index + 1,
                total: saved.questions.length,
              })}
            </p>
          )}
          {saved.questions.map(
            (
              {
                id,
                prompt,
                required,
                answer,
                blocksProgress,
                requiresHumanDecision,
                investigatingBy,
                agentResolution,
                mode,
                options,
                selection,
              },
              questionIndex
            ) => {
              if (index !== questionIndex) return null;
              const fieldId = `clarification-${saved.requestId}-${id}`;
              return (
                <div key={id} className="space-y-2">
                  <Label ref={questionLabelRef} tabIndex={-1} htmlFor={fieldId} className="block whitespace-pre-wrap break-words">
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
                  {blocksProgress && !hasClarificationOutcome(saved.questions[questionIndex]) && (
                    <p className="text-xs text-text-secondary">
                      {t('attention.questionSets.blocks')}
                    </p>
                  )}
                  {requiresHumanDecision !== false && !agentResolution && (
                    <p className="text-xs text-text-secondary">{t('attention.questionSets.humanDecision')}</p>
                  )}
                  {investigatingBy && !hasClarificationOutcome(saved.questions[questionIndex]) && (
                    <p className="text-xs text-text-secondary">
                      {t('attention.questionSets.investigating', { actor: investigatingBy })}
                    </p>
                  )}
                  {agentResolution && (
                    <div className="rounded-md bg-surface-raised p-3 text-sm">
                      <p>
                        {t('attention.questionSets.agentResolved', {
                          actor: agentResolution.actor,
                          time: new Date(agentResolution.resolvedAt).toLocaleString(),
                        })}
                      </p>
                      <p className="whitespace-pre-wrap">{agentResolution.text}</p>
                      {submittedDisagreements[id] ? (
                        <div className="mt-2">
                          <p className="whitespace-pre-wrap">{submittedDisagreements[id]}</p>
                          {unsentDisagreements[id] && (
                            <div className="mt-2">
                              <p role="alert">{t('attention.questionSets.disagreementAlreadySaved')}</p>
                              <Label htmlFor={`${fieldId}-unsent`}>{t('attention.questionSets.unsentDisagreement')}</Label>
                              <Textarea id={`${fieldId}-unsent`} readOnly value={unsentDisagreements[id]} />
                            </div>
                          )}
                        </div>
                      ) : (
                        onDisagree && (
                          <Button
                            type="button"
                            variant="outline"
                            className="mt-2"
                            onClick={() => {
                              setDisagreementId(id);
                              const choice = choiceDraft[id];
                              setDisagreementText(draft[id] ?? (choice ? [
                                ...choice.optionIds.map((optionId) => options?.find((option) => option.id === optionId)?.label ?? optionId),
                                choice.customText,
                              ].filter(Boolean).join(', ') : ''));
                              setDisagreementError(false);
                            }}
                          >
                            {t('attention.questionSets.disagree')}
                          </Button>
                        )
                      )}
                    </div>
                  )}
                  {!agentResolution && mode && options && (
                    <div
                      role={mode === 'single' ? 'radiogroup' : 'group'}
                      aria-label={prompt}
                      className="space-y-2"
                    >
                      {options.map((option, optionIndex) => {
                        const current = choiceDraft[id] ??
                          selection ?? { optionIds: [], customText: '' };
                        const checked = current.optionIds.includes(option.id);
                        return (
                          <label
                            htmlFor={`${fieldId}-option-${optionIndex}`}
                            key={option.id}
                            className="flex cursor-pointer items-start gap-2 rounded border border-border p-2"
                          >
                            {mode === 'single' ? (
                              <input
                                type="radio"
                                name={fieldId}
                                id={`${fieldId}-option-${optionIndex}`}
                                checked={checked}
                                disabled={saving || completed}
                                className="mt-0.5 accent-[var(--color-accent)]"
                                onChange={() => {
                                  setChoiceDraft((existing) => ({
                                    ...existing,
                                    [id]: { optionIds: [option.id], customText: '' },
                                  }));
                                  setError(false);
                                }}
                              />
                            ) : (
                              <Checkbox
                                id={`${fieldId}-option-${optionIndex}`}
                                checked={checked}
                                disabled={saving || completed}
                                onCheckedChange={(value) => {
                                  const optionIds =
                                    value === true
                                      ? [...current.optionIds, option.id]
                                      : current.optionIds.filter((item) => item !== option.id);
                                  setChoiceDraft((existing) => ({
                                    ...existing,
                                    [id]: { optionIds, customText: current.customText },
                                  }));
                                  setError(false);
                                }}
                              />
                            )}
                            <QuestionOptionContent
                              label={option.label}
                              description={option.description}
                              selected={checked}
                            />
                          </label>
                        );
                      })}
                      {((choiceDraft[id] ?? selection)?.optionIds.length ||
                        (choiceDraft[id] ?? selection)?.customText) && (
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={saving || completed}
                          onClick={() =>
                            setChoiceDraft((existing) => ({
                              ...existing,
                              [id]: { optionIds: [], customText: '' },
                            }))
                          }
                        >
                          {t('attention.questionSets.clearChoice')}
                        </Button>
                      )}
                      <Label htmlFor={`${fieldId}-custom`}>
                        {t('attention.questionSets.customAnswer')}
                      </Label>
                      <Textarea
                        id={`${fieldId}-custom`}
                        disabled={saving}
                        readOnly={completed}
                        maxLength={MAX_CLARIFICATION_ANSWER_LENGTH}
                        value={(choiceDraft[id] ?? selection)?.customText ?? ''}
                        onChange={(event) => {
                          const current = choiceDraft[id] ??
                            selection ?? { optionIds: [], customText: '' };
                          const customText = event.target.value;
                          setChoiceDraft((existing) => ({
                            ...existing,
                            [id]: {
                              optionIds: mode === 'single' && customText ? [] : current.optionIds,
                              customText,
                            },
                          }));
                          setError(false);
                        }}
                      />
                    </div>
                  )}
                  {!agentResolution && !mode && (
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
                  )}
                </div>
              );
            }
          )}
          {saved.questions.length > 1 && (
            <div className="flex justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={index === 0}
                onClick={() => setIndex(index - 1)}
              >
                {t('attention.questionSets.previous')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={index === saved.questions.length - 1}
                onClick={() => setIndex(index + 1)}
              >
                {t('attention.questionSets.next')}
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-500">
              {t(completed ? 'attention.questionSets.closedWithUnsavedDraft' : partiallyRecovered
                ? 'attention.questionSets.partialSaveRecovered' : 'attention.questionSets.saveFailed')}
            </p>
          )}
          <p role="status" aria-live="polite" className="text-sm text-text-secondary">
            {!completed && saveConfirmed && !edits.length && !saving
              ? t('attention.questionSets.saved')
              : ''}
          </p>
          {!completed && (
            <p className="text-xs text-text-secondary">{t('attention.questionSets.saveHint')}</p>
          )}
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => requestExit('task')}
            >
              {t('attention.questionSets.openTask')}
            </Button>
            {completed ? (
              <Button type="button" onClick={() => requestExit('close')}>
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
      <AlertDialog
        open={visible && exitAction !== null}
        onOpenChange={(open) => {
          if (!open) setExitAction(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('attention.questionSets.discardTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('attention.questionSets.discardText')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (exitAction === 'task') onOpenTask();
                else onClose();
              }}
            >
              {t('attention.questionSets.discard')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={visible && disagreementId !== null}
        onOpenChange={(open) => {
          if (!open && !savingRef.current) setDisagreementId(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('attention.questionSets.disagree')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('attention.questionSets.disagreeHint')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea
            aria-label={t('attention.questionSets.disagreeHint')}
            maxLength={MAX_CLARIFICATION_ANSWER_LENGTH}
            value={disagreementText}
            onChange={(event) => {
              setDisagreementText(event.target.value);
              setDisagreementError(false);
            }}
          />
          {disagreementError && (
            <p role="alert" className="text-xs text-red-500">
              {t('attention.questionSets.saveFailed')}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>{t('actions.cancel')}</AlertDialogCancel>
            <Button
              type="button"
              disabled={saving || !disagreementText.trim()}
              onClick={() => {
                if (!disagreementId || !onDisagree || savingRef.current) return;
                const questionId = disagreementId;
                const text = disagreementText.trim();
                savingRef.current = true;
                setSaving(true);
                void onDisagree(questionId, text)
                  .then((result) => {
                    const confirmed = result && typeof result === 'object' && 'text' in result && typeof result.text === 'string' ? result.text : text;
                    if (confirmed !== text) setUnsentDisagreements((current) => ({ ...current, [questionId]: text }));
                    setSubmittedDisagreements((current) => ({ ...current, [questionId]: confirmed }));
                    setDraft((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== questionId)));
                    setChoiceDraft((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== questionId)));
                    setDisagreementId(null);
                  })
                  .catch(() => setDisagreementError(true))
                  .finally(() => {
                    savingRef.current = false;
                    setSaving(false);
                  });
              }}
            >
              {t('attention.questionSets.sendDisagreement')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={visible && confirmClose} onOpenChange={setConfirmClose}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('attention.questionSets.optionalTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('attention.questionSets.optionalText')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                const next = saved.questions.findIndex(
                  (question) => !question.required && !hasAnswer(question)
                );
                if (next >= 0) setIndex(next);
              }}
            >
              {t('attention.questionSets.reviewOptional')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                void submit();
              }}
            >
              {t('attention.questionSets.closeRequest')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
};
