import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';

import { consumeQuestionsViewRequest, useQuestionsViewRequest } from '../hooks/questionNavigation';
import { useAttentionInbox } from '../hooks/useAttentionInbox';
import { useAttentionInboxNavigation } from '../hooks/useAttentionInboxNavigation';
import { useClarificationAnswers } from '../hooks/useClarificationAnswers';

import { AttentionInboxPanel } from './AttentionInboxPanel';
import { ClarificationQuestionsDialog } from './ClarificationQuestionsDialog';

import type { OpenClarificationTask } from '../hooks/useClarificationAnswers';

export const AttentionInboxView = ({
  variant = 'full',
  tabId,
  isActive = true,
}: Readonly<{
  variant?: 'compact' | 'full';
  tabId?: string;
  isActive?: boolean;
}>): React.JSX.Element | null => {
  const { t } = useAppTranslation('common');
  const { model, loading, error, refresh, supported } = useAttentionInbox();
  const { onOpenTask, onOpenChat, onOpenFull } = useAttentionInboxNavigation();
  const { canSave, epoch, save, disagree, reloadRound, open, retry, opening, openError } =
    useClarificationAnswers(refresh);
  const [selection, setSelection] = useState<{
    task: OpenClarificationTask;
    epoch: number;
    returnFocus?: HTMLElement;
  } | null>(null);
  const active = selection?.epoch === epoch ? selection.task : null;
  const activation = useRef({ active: isActive, generation: 0 });
  useLayoutEffect(() => {
    const current = activation.current;
    current.active = isActive;
    return () => {
      current.active = false;
      current.generation += 1;
    };
  }, [isActive]);
  const openQuestion = useCallback((task: Parameters<typeof open>[0], returnFocus?: HTMLElement): void => {
    const generation = activation.current.generation;
    void open(task, generation).then((current) => {
      if (!activation.current.active || activation.current.generation !== generation) return;
      if (current?.questionSet) setSelection({ task: current, epoch, returnFocus });
      else if (current) onOpenTask(current);
    });
  }, [open, epoch, onOpenTask]);
  const { intent, contextId } = useQuestionsViewRequest();
  useEffect(() => {
    if (
      variant !== 'full' ||
      !isActive ||
      !intent.task ||
      intent.contextId !== contextId ||
      !canSave
    )
      return;
    if (!consumeQuestionsViewRequest(intent.version, 'open', tabId)) return;
    openQuestion(intent.task);
  }, [intent, contextId, variant, tabId, canSave, isActive, openQuestion]);

  if (!supported) return null;

  return (
    <div className={variant === 'compact' ? 'mb-6' : 'flex-1 overflow-auto bg-surface px-6 py-8'}>
      <div className={variant === 'compact' ? undefined : 'mx-auto max-w-5xl'}>
        <AttentionInboxPanel
          variant={variant}
          tabId={tabId}
          model={model}
          loading={loading || opening}
          error={error || openError}
          onRetry={retry}
          onOpenTask={(task, source) => {
            if (canSave && task.questionSet) {
              openQuestion(task, source);
            } else onOpenTask(task);
          }}
          onOpenChat={onOpenChat}
          onOpenFull={variant === 'compact' ? onOpenFull : undefined}
        />
        {opening && (
          <p role="status" className="mt-2 text-xs text-text-muted">
            {t('attention.loading')}
          </p>
        )}
        {active?.questionSet && (
          <ClarificationQuestionsDialog
            key={active.questionSet.requestId}
            task={active}
            visible={isActive}
            returnFocus={selection?.returnFocus}
            questionSet={active.questionSet}
            priorDisagreements={active.priorDisagreements}
            onClose={() => setSelection(null)}
            onOpenTask={() => {
              setSelection(null);
              onOpenTask(active);
            }}
            onSave={(request) => save(active, request)}
            onReload={(requestId) => reloadRound(active, requestId)}
            onDisagree={(questionId, text) =>
              disagree(active, active.questionSet!.requestId, questionId, text)
            }
          />
        )}
      </div>
    </div>
  );
}
