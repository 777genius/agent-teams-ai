import { useEffect, useMemo, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { ChatListRow } from '@features/team-direct-chats/renderer';
import { ParticipantAvatar } from '@renderer/components/team/ParticipantAvatar';
import { Input } from '@renderer/components/ui/input';
import { agentAvatarUrl, displayMemberName } from '@renderer/utils/memberHelpers';
import { getBaseName } from '@renderer/utils/pathUtils';
import { hasClarificationOutcome } from '@shared/utils/clarificationQuestions';
import { AlertCircle, Inbox, MessageCircle, RefreshCw } from 'lucide-react';

import { consumeQuestionsViewRequest, taskHasOpenQuestions, useQuestionsViewRequest } from '../hooks/questionNavigation';
import {
  attentionFilterCount,
  type AttentionFilters,
  attentionTeamOptions,
  DEFAULT_ATTENTION_FILTERS,
  filterAttentionEntries,
} from '../view-models/filterAttentionEntries';
import { relativeAttentionAge, toAttentionChatRow } from '../view-models/toAttentionChatRow';

import { AttentionFiltersDialog } from './AttentionFiltersDialog';

import type { AttentionTaskCandidate } from '../../contracts';
import type { AttentionChat, AttentionModel } from '../../core/domain/buildAttention';
import type { ConversationScope } from '@features/team-direct-chats/renderer';

const COMPACT_CHAT_BATCH_SIZE = 4;

export interface AttentionInboxPanelProps {
  variant: 'compact' | 'full';
  tabId?: string;
  model: AttentionModel | null;
  loading: boolean;
  error: string | null;
  onRetry(): void;
  onOpenTask(task: AttentionTaskCandidate, source?: HTMLButtonElement): void;
  onOpenChat(chat: AttentionChat, scope: ConversationScope): void;
  onOpenFull?(): void;
}

export const AttentionInboxPanel = ({
  variant,
  tabId,
  model,
  loading,
  error,
  onRetry,
  onOpenTask,
  onOpenChat,
  onOpenFull,
}: Readonly<AttentionInboxPanelProps>): React.JSX.Element => {
  const { t, resolvedLanguage } = useAppTranslation('common');
  const [now, setNow] = useState(() => Date.now());
  const [taskLimit, setTaskLimit] = useState(variant === 'compact' ? 8 : 50);
  const [chatLimit, setChatLimit] = useState(variant === 'compact' ? COMPACT_CHAT_BATCH_SIZE : 50);
  const [searchQuery, setSearchQuery] = useState('');
  const [questionsOnly, setQuestionsOnly] = useState(false);
  const { intent: questionIntent, contextId } = useQuestionsViewRequest();
  const [filters, setFilters] = useState<AttentionFilters>({ ...DEFAULT_ATTENTION_FILTERS });

  const previousContext = useRef(contextId);
  useEffect(() => {
    if (previousContext.current !== contextId) {
      previousContext.current = contextId;
      setQuestionsOnly(false);
    }
  }, [contextId]);

  useEffect(() => {
    if (
      variant === 'full' &&
      questionIntent.version > 0 &&
      questionIntent.contextId === contextId &&
      consumeQuestionsViewRequest(questionIntent.version, 'filter', tabId)
    ) {
      setSearchQuery('');
      setFilters({ ...DEFAULT_ATTENTION_FILTERS });
      setQuestionsOnly(true);
      setTaskLimit(50);
    }
  }, [questionIntent, contextId, variant, tabId]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  // One shared pure policy combines search and the full-page filters.
  // The compact Dashboard always shows the original unfiltered priority order.
  const applied = variant === 'full' ? filters : DEFAULT_ATTENTION_FILTERS;
  const filtered = useMemo(
    () => filterAttentionEntries(model, applied, variant === 'full' ? searchQuery : '', now),
    [model, applied, searchQuery, variant, now]
  );
  const tasks =
    questionsOnly && variant === 'full'
      ? filtered.tasks.filter(taskHasOpenQuestions)
      : filtered.tasks;
  const chats = questionsOnly && variant === 'full' ? [] : filtered.chats;
  const teams = useMemo(() => attentionTeamOptions(model), [model]);
  const filteredEmpty =
    variant === 'full' &&
    model?.complete &&
    (questionsOnly || searchQuery.trim().length > 0 || attentionFilterCount(filters) > 0) &&
    tasks.length === 0 &&
    chats.length === 0;

  const shownTasks = tasks.slice(0, taskLimit);
  const shownChats = chats.slice(0, chatLimit);
  const empty =
    !loading && !error && model?.complete && model.tasks.length === 0 && model.chats.length === 0;
  const compactEmpty = Boolean(empty && variant === 'compact');

  return (
    <section
      aria-label={t('attention.title')}
      className={
        'bg-surface-raised/50 rounded-xl border border-border ' +
        (compactEmpty ? 'px-3 py-2' : 'p-4')
      }
      data-testid="user-attention-inbox"
    >
      <header
        className={
          (compactEmpty ? '' : 'mb-3 ') +
          'flex flex-wrap items-center justify-between gap-x-3 gap-y-1'
        }
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <Inbox size={17} className="shrink-0 text-text-secondary" aria-hidden="true" />
          <h2 className="shrink-0 text-sm font-semibold text-text">{t('attention.title')}</h2>
          {compactEmpty && (
            <span className="text-xs leading-5 text-text-secondary">{t('attention.nothing')}</span>
          )}
          {model && (model.taskCount > 0 || model.chatCount > 0) ? (
            <span
              data-testid="attention-counts"
              className="inline-flex flex-wrap items-center gap-1 text-xs font-medium tabular-nums text-red-400"
            >
              {model.taskCount > 0 && (
                <span
                  data-testid="attention-task-count"
                  className="inline-flex items-center gap-0.5"
                >
                  <AlertCircle size={13} aria-hidden="true" />
                  <span className="sr-only">{t('attention.tasks')}: </span>
                  {model.taskCount}
                </span>
              )}
              {model.chatCount > 0 && (
                <span
                  data-testid="attention-chat-count"
                  className="inline-flex items-center gap-0.5"
                >
                  <MessageCircle size={13} aria-hidden="true" />
                  <span className="sr-only">{t('attention.chats')}: </span>
                  {model.chatCount}
                </span>
              )}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {variant === 'compact' && onOpenFull && (
            <button
              type="button"
              onClick={onOpenFull}
              className="text-xs text-text-secondary hover:text-text"
            >
              {t('attention.viewAll')}
            </button>
          )}
          <button
            type="button"
            onClick={onRetry}
            disabled={loading}
            aria-label={t('attention.refresh')}
            className="rounded-md p-1.5 text-text-secondary hover:bg-surface-overlay hover:text-text disabled:opacity-50"
          >
            <RefreshCw size={15} aria-hidden="true" />
          </button>
        </div>
      </header>

      {variant === 'full' && questionsOnly && (
        <button
          type="button"
          onClick={() => setQuestionsOnly(false)}
          className="mb-3 text-xs text-text-secondary underline"
        >
          {t('attention.questionSets.allAttention')}
        </button>
      )}
      {variant === 'full' && (
        <div className="mb-4 flex min-w-0 items-center gap-2">
          <Input
            type="search"
            aria-label={t('search.placeholder')}
            placeholder={t('search.placeholder')}
            value={searchQuery}
            onChange={(event) => {
              setSearchQuery(event.target.value);
              setTaskLimit(50);
              setChatLimit(50);
            }}
            className="min-w-0 flex-1"
          />
          <AttentionFiltersDialog
            filters={filters}
            teams={teams}
            onApply={(next) => {
              setFilters(next);
              setTaskLimit(50);
              setChatLimit(50);
            }}
          />
        </div>
      )}

      {loading && !model && (
        <p role="status" className="py-4 text-xs text-text-muted">
          {t('attention.loading')}
        </p>
      )}
      {error && (
        <p role="alert" className="mb-3 text-xs text-red-400">
          {t('attention.loadFailed')}{' '}
          <button type="button" onClick={onRetry} className="underline">
            {t('attention.retry')}
          </button>
        </p>
      )}
      {model && !model.complete && (
        <p role="status" className="mb-3 text-xs text-amber-500">
          {t('attention.partial')}
        </p>
      )}
      {empty && variant === 'full' && (
        <p className="py-2 text-sm text-text-secondary">{t('attention.nothing')}</p>
      )}
      {!empty && filteredEmpty && (
        <p className="py-4 text-xs text-text-secondary">{t('search.noResults')}</p>
      )}

      <div
        data-testid="attention-sections"
        className={
          tasks.length > 0 && chats.length > 0
            ? 'grid grid-cols-1 gap-5 xl:grid-cols-2 xl:gap-6'
            : 'flex flex-col gap-5'
        }
      >
        {tasks.length > 0 && (
          <div className="min-w-0">
            <h3 className="mb-2 flex items-center gap-2 text-xs font-medium text-text-secondary">
              <AlertCircle size={14} aria-hidden="true" />
              {t('attention.tasks')} · {tasks.length}
            </h3>
            <div className="flex flex-col gap-1">
              {shownTasks.map((task) => {
                const age = relativeAttentionAge(task.requestedAt, now, resolvedLanguage, '');
                const questions = task.questionSet;
                const project =
                  task.projectPath && (getBaseName(task.projectPath) || task.projectPath);
                const teamContext = project
                  ? `${task.teamDisplayName} · ${project}`
                  : task.teamDisplayName;
                return (
                  <button
                    type="button"
                    key={['task', task.teamName, task.taskId].join(':')}
                    onClick={(event) => onOpenTask(task, event.currentTarget)}
                    className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-surface-overlay focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border-emphasis"
                    aria-label={
                      t(questions ? 'attention.questionSets.open' : 'attention.openTask', {
                        subject: task.subject,
                        team: teamContext,
                      }) + (task.owner ? ` · ${displayMemberName(task.owner)}` : '')
                    }
                  >
                    <AlertCircle size={16} className="shrink-0 text-red-400" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-text">
                        {task.subject}
                      </span>
                      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-text-secondary">
                        <span className="truncate">
                          {teamContext}
                          {age ? ' · ' + age : ''}
                        </span>
                        {task.owner && (
                          <span className="inline-flex min-w-0 items-center gap-1">
                            <span aria-hidden="true">·</span>
                            <ParticipantAvatar
                              src={agentAvatarUrl(task.owner)}
                              alt=""
                              className="size-4 rounded-full"
                            />
                            <span className="truncate">{displayMemberName(task.owner)}</span>
                          </span>
                        )}
                      </span>
                      <span className="mt-1 block text-xs text-text-secondary">
                        {questions
                          ? t('attention.questionSets.progress', {
                              answered: questions.questions.filter(hasClarificationOutcome).length,
                              total: questions.questions.length,
                            })
                          : t('attention.questionSets.missing')}
                      </span>
                      {questions && (
                        <span className="mt-1 block truncate text-xs text-text-muted">
                          {questions.purpose || questions.questions.find((question) => !hasClarificationOutcome(question))?.prompt || questions.questions[0]?.prompt}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
            {tasks.length > shownTasks.length && (
              <button
                type="button"
                data-testid="attention-tasks-more"
                onClick={() => setTaskLimit((limit) => limit + (variant === 'compact' ? 8 : 50))}
                className="mt-2 w-full rounded-md py-2 text-center text-sm text-text-secondary hover:bg-surface-overlay hover:text-text"
              >
                {t('actions.showMore')} (+
                {Math.min(variant === 'compact' ? 8 : 50, tasks.length - shownTasks.length)})
              </button>
            )}
          </div>
        )}

        {chats.length > 0 && (
          <div className="min-w-0">
            <h3 className="mb-2 flex items-center gap-2 text-xs font-medium text-text-secondary">
              <MessageCircle size={14} aria-hidden="true" />
              {t('attention.chats')} · {chats.length}
            </h3>
            <div className="flex flex-col gap-2">
              {shownChats.map((chat) => {
                const item = toAttentionChatRow(chat);
                const age = relativeAttentionAge(
                  chat.latestUnread.timestamp,
                  now,
                  resolvedLanguage,
                  ''
                );
                const scopeKey =
                  item.scope.kind === 'group'
                    ? item.scope.groupChatId
                    : item.scope.kind === 'direct'
                      ? item.scope.participant
                      : 'team-feed';
                return (
                  <div key={['chat', chat.teamName, item.scope.kind, scopeKey].join(':')}>
                    <div className="px-2 text-xs text-text-secondary">
                      {chat.teamDisplayName}
                      {chat.projectPath
                        ? ` · ${getBaseName(chat.projectPath) || chat.projectPath}`
                        : ''}
                      {age ? ' · ' + age : ''}
                    </div>
                    <ChatListRow
                      item={item}
                      teamName={chat.teamName}
                      onOpen={(scope) => onOpenChat(chat, scope)}
                    />
                  </div>
                );
              })}
            </div>
            {chats.length > shownChats.length && (
              <button
                type="button"
                data-testid="attention-chats-more"
                onClick={() =>
                  setChatLimit(
                    (limit) => limit + (variant === 'compact' ? COMPACT_CHAT_BATCH_SIZE : 50)
                  )
                }
                className="mt-2 w-full rounded-md py-2 text-center text-sm text-text-secondary hover:bg-surface-overlay hover:text-text"
              >
                {t('actions.showMore')} (+
                {Math.min(
                  variant === 'compact' ? COMPACT_CHAT_BATCH_SIZE : 50,
                  chats.length - shownChats.length
                )}
                )
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
