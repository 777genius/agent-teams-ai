import { useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';

import { useAttentionInbox } from '../hooks/useAttentionInbox';
import { useAttentionInboxNavigation } from '../hooks/useAttentionInboxNavigation';
import { useClarificationAnswers } from '../hooks/useClarificationAnswers';

import { AttentionInboxPanel } from './AttentionInboxPanel';
import { ClarificationQuestionsDialog } from './ClarificationQuestionsDialog';

import type { AttentionTaskCandidate } from '../../contracts';

export function AttentionInboxView({
  variant = 'full',
}: Readonly<{
  variant?: 'compact' | 'full';
}>): React.JSX.Element | null {
  const { t } = useAppTranslation('common');
  const { model, loading, error, refresh, supported } = useAttentionInbox();
  const { onOpenTask, onOpenChat, onOpenFull } = useAttentionInboxNavigation();
  const { canSave, epoch, save, open, retry, opening, openError } =
    useClarificationAnswers(refresh);
  const [selection, setSelection] = useState<{
    task: AttentionTaskCandidate;
    epoch: number;
  } | null>(null);
  const active = selection?.epoch === epoch ? selection.task : null;
  if (!supported) return null;

  return (
    <div className={variant === 'compact' ? 'mb-6' : 'flex-1 overflow-auto bg-surface px-6 py-8'}>
      <div className={variant === 'compact' ? undefined : 'mx-auto max-w-5xl'}>
        <AttentionInboxPanel
          variant={variant}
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
            onClose={() => setSelection(null)}
            onOpenTask={() => {
              setSelection(null);
              onOpenTask(active);
            }}
            onSave={(request) => save(active, request)}
          />
        )}
      </div>
    </div>
  );
}
