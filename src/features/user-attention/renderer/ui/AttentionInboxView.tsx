import { useEffect, useState } from 'react';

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
}: Readonly<{
  variant?: 'compact' | 'full';
  tabId?: string;
}>): React.JSX.Element | null => {
  const { t } = useAppTranslation('common');
  const { model, loading, error, refresh, supported } = useAttentionInbox();
  const { onOpenTask, onOpenChat, onOpenFull } = useAttentionInboxNavigation();
  const { canSave, epoch, save, disagree, reloadRound, open, retry, opening, openError } =
    useClarificationAnswers(refresh);
  const [selection, setSelection] = useState<{
    task: OpenClarificationTask;
    epoch: number;
  } | null>(null);
  const active = selection?.epoch === epoch ? selection.task : null;
  const { intent, contextId } = useQuestionsViewRequest();
  useEffect(() => {
    if (
      variant !== 'full' ||
      !intent.task ||
      intent.contextId !== contextId ||
      !canSave
    )
      return;
    if (!consumeQuestionsViewRequest(intent.version, 'open', tabId)) return;
    void open(intent.task).then((current) => {
      if (current?.questionSet) setSelection({ task: current, epoch });
      else if (current) onOpenTask(current);
    });
  }, [intent, contextId, variant, tabId, canSave, epoch, open, onOpenTask]);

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
          onOpenTask={(task) => {
            if (canSave && task.questionSet) {
              void open(task).then((current) => {
                if (current?.questionSet) setSelection({ task: current, epoch });
                else if (current) onOpenTask(current);
              });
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
