import { useEffect, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { api } from '@renderer/api';
import { MarkdownViewer } from '@renderer/components/chat/viewers/MarkdownViewer';
import { Button } from '@renderer/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip';
import { useStore } from '@renderer/store';
import { formatCompactRelativeTime } from '@renderer/utils/formatters';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Filter,
  FilterX,
  Loader2,
  Monitor,
  RefreshCw,
  Users,
} from 'lucide-react';

import { HostMemberActivityLog } from './members/HostMemberActivityLog';
import { PartialHistoryStatus } from './HostPartialHistoryStatus';
import { teamSessionLabel } from './teamSessionHistory';

import type {
  BackendTeamSessionPage,
  HostTeamSessionStream,
  HostTeamSessionSummary,
} from '@features/agent-backend/contracts';

/** Host session history shows the conversation stream, like desktop session transcripts. */
const SESSION_STREAM: HostTeamSessionStream = 'conversation';

const SessionDetails = ({ teamName, sessionId }: { teamName: string; sessionId: string }) => {
  const { t } = useAppTranslation('team');
  const { t: tCommon } = useAppTranslation('common');
  const contextId = useStore((state) => state.activeContextId);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [index, setIndex] = useState(0);
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState(true);
  const scope = JSON.stringify([contextId, teamName, sessionId, cursors[index], reload]);
  const [state, setState] = useState<{
    scope: string;
    page?: BackendTeamSessionPage;
    error?: string;
    /** The history moved under the reader; only a refresh may continue. */
    changed?: boolean;
  }>({ scope: '' });
  const revision = useRef<{ source: string; value: string } | null>(null);
  const source = JSON.stringify([contextId, teamName, sessionId]);
  const cursor = cursors[index];
  useEffect(() => {
    let cancelled = false;
    setState({ scope });
    setExpanded(true);
    void (async () => {
      try {
        if (!api.teams.getHostTeamSessionPage)
          throw new Error('Team session history is unavailable.');
        const page = await api.teams.getHostTeamSessionPage(
          teamName,
          sessionId,
          SESSION_STREAM,
          cursor
        );
        if (cancelled) return;
        if (
          page.kind !== 'team-session-page' ||
          page.sessionId !== sessionId ||
          page.stream !== SESSION_STREAM ||
          (revision.current?.source === source && revision.current.value !== page.revision)
        ) {
          setState({ scope, changed: true });
          return;
        }
        revision.current = { source, value: page.revision };
        setState({ scope, page });
      } catch (error) {
        if (!cancelled)
          setState({
            scope,
            error: error instanceof Error ? error.message : 'Session history is unavailable.',
          });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [scope, source, teamName, sessionId, cursor]);
  const visible = state.scope === scope ? state : null;
  const page = visible?.page;
  const refresh = () => {
    revision.current = null;
    setCursors([undefined]);
    setIndex(0);
    setReload((value) => value + 1);
  };
  return (
    <div className="space-y-2 border-t border-[var(--color-border)] p-2.5 text-xs">
      <div className="flex justify-end">
        <Button size="sm" variant="ghost" onClick={refresh}>
          <RefreshCw size={12} />
          {tCommon('actions.refresh')}
        </Button>
      </div>
      {!visible?.error && !visible?.changed && !page && (
        <div className="flex items-center gap-2 text-[var(--color-text-muted)]" role="status">
          <Loader2 size={12} className="animate-spin" />
          {tCommon('states.loading')}
        </div>
      )}
      {(visible?.error || visible?.changed) && (
        <p role="alert" className="text-amber-500">
          {visible.changed ? t('hostActivity.changed') : visible.error}
        </p>
      )}
      {page && (
        <>
          {page.gaps.length > 0 && <PartialHistoryStatus gaps={page.gaps} />}
          {page.log && (
            <HostMemberActivityLog
              log={page.log}
              expanded={expanded}
              onToggle={() => setExpanded((value) => !value)}
            />
          )}
          {page.messages.map((message) => (
            <section
              key={message.messageId + ':' + message.part}
              className="space-y-1.5 rounded-md border border-[var(--color-border)] p-2.5"
            >
              <p className="text-[10px] text-[var(--color-text-muted)]">
                {message.memberName}
                {message.observedAt !== null && (
                  <>
                    {' · '}
                    <time dateTime={message.observedAt}>
                      {new Date(message.observedAt).toLocaleString()}
                    </time>
                  </>
                )}
              </p>
              <MarkdownViewer
                content={message.text}
                copyable
                maxHeight="max-h-96"
                itemId={message.messageId + ':' + message.part}
              />
            </section>
          ))}
          {!page.log && page.messages.length === 0 && (
            <p className="text-[var(--color-text-muted)]">{t('claudeLogs.noLogsYet')}</p>
          )}
        </>
      )}
      {(index > 0 || page?.nextCursor) && (
        <div className="flex items-center justify-between gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={index === 0}
            onClick={() => setIndex((value) => value - 1)}
          >
            {t('sessions.previous')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!page?.nextCursor}
            onClick={() => {
              const next = page?.nextCursor;
              if (!next) return;
              // A repeated continuation would loop; treat it like a changed history.
              if (cursors.slice(0, index + 1).includes(next)) {
                setState({ scope, changed: true });
                return;
              }
              setCursors((previous) => [...previous.slice(0, index + 1), next]);
              setIndex((value) => value + 1);
            }}
          >
            {t('sessions.next')}
          </Button>
        </div>
      )}
    </div>
  );
};

/** Host team sessions in the desktop session-list layout; history opens inline (no project index). */
export const HostTeamSessionsSection = ({
  teamName,
  sessions,
  sessionsLoading,
  sessionsError,
  selectedSessionId,
  onSelectSession,
  onRefresh,
}: {
  teamName: string;
  sessions: HostTeamSessionSummary[];
  sessionsLoading: boolean;
  sessionsError: string | null;
  selectedSessionId: string | null;
  onSelectSession(id: string | null): void;
  onRefresh?(): void;
}) => {
  const { t } = useAppTranslation('team');
  const { t: tCommon } = useAppTranslation('common');
  const contextId = useStore((state) => state.activeContextId);
  const [opened, setOpened] = useState<string | null>(null);
  useEffect(() => setOpened(null), [contextId, teamName]);

  if (sessionsLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-6 text-xs text-[var(--color-text-muted)]">
        <Loader2 size={14} className="animate-spin" />
        {t('sessions.loading')}
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        {selectedSessionId !== null ? (
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-blue-600 transition-colors hover:bg-blue-500/10 dark:text-blue-400"
            onClick={() => onSelectSession(null)}
          >
            <FilterX size={12} />
            {t('sessions.showAllSessions')}
          </button>
        ) : (
          <span />
        )}
        {onRefresh && (
          <Button size="sm" variant="ghost" onClick={onRefresh}>
            <RefreshCw size={12} />
            {tCommon('actions.refresh')}
          </Button>
        )}
      </div>
      {sessionsError && (
        <div className="flex items-center justify-center gap-2 py-6 text-xs text-red-400">
          <AlertCircle size={14} />
          {sessionsError}
        </div>
      )}
      {!sessionsError && sessions.length === 0 && (
        <div className="py-6 text-center text-xs text-[var(--color-text-muted)]">
          <Monitor size={20} className="mx-auto mb-2 opacity-40" />
          {t('sessions.empty')}
        </div>
      )}
      {sessions.map((session) => {
        const isOpen = opened === session.id;
        const isSelected = selectedSessionId === session.id;
        const canFilter = session.clock === 'qualified' && session.window !== null;
        const toggleOpen = () => setOpened((value) => (value === session.id ? null : session.id));
        return (
          <div
            key={session.id}
            className={`rounded-md ${isSelected ? 'bg-blue-500/10 ring-1 ring-blue-400/50' : ''}`}
          >
            <div className="group flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors hover:bg-[var(--color-surface-raised)]">
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                aria-expanded={isOpen}
                onClick={toggleOpen}
              >
                <div className="flex items-center gap-1.5">
                  {isOpen ? (
                    <ChevronDown size={12} className="shrink-0 text-[var(--color-text-muted)]" />
                  ) : (
                    <ChevronRight size={12} className="shrink-0 text-[var(--color-text-muted)]" />
                  )}
                  {session.isOngoing === true && (
                    <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-green-400" />
                  )}
                  <span className="truncate text-[var(--color-text)]">
                    {teamSessionLabel(session)}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 pl-[18px] text-[10px] text-[var(--color-text-muted)]">
                  <span className="flex items-center gap-0.5">
                    <Users size={9} />
                    {session.members}
                  </span>
                  {session.startedAt !== null && (
                    <>
                      <span style={{ opacity: 0.5 }}>·</span>
                      <span className="tabular-nums">
                        {formatCompactRelativeTime(new Date(session.startedAt))}
                      </span>
                    </>
                  )}
                </div>
              </button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={
                      isSelected ? t('sessions.removeFilter') : t('sessions.filterBySession')
                    }
                    disabled={!canFilter}
                    className={`rounded p-0.5 text-[var(--color-text-muted)] transition-opacity hover:text-blue-400 disabled:cursor-not-allowed disabled:opacity-30 ${
                      isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                    onClick={() => onSelectSession(isSelected ? null : session.id)}
                  >
                    {isSelected ? <FilterX size={12} /> : <Filter size={12} />}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="left">
                  {isSelected ? t('sessions.removeFilter') : t('sessions.filterBySession')}
                </TooltipContent>
              </Tooltip>
            </div>
            {isOpen && (
              <SessionDetails
                key={JSON.stringify([contextId, teamName, session.id])}
                teamName={teamName}
                sessionId={session.id}
              />
            )}
          </div>
        );
      })}
    </div>
  );
};
