import { useAppTranslation } from '@features/localization/renderer';
import { useAttentionInbox } from '@features/user-attention/renderer';
import { TeamTaskStatusSummary } from '@renderer/components/team/TeamTaskStatusSummary';
import { ActivePulseIndicator } from '@renderer/components/ui/ActivePulseIndicator';
import { AlertCircle, FolderOpen, MessageCircle, UsersRound } from 'lucide-react';

import { useRunningTeamsSection } from '../hooks/useRunningTeamsSection';

import type { RunningTeamRowModel } from '../view-models/runningTeamsSectionViewModel';
import type React from 'react';

interface RunningTeamsSectionProps {
  searchQuery: string;
}

function getRowTitle(row: RunningTeamRowModel): string {
  return row.projectPath ? `${row.displayName} - ${row.projectPath}` : row.displayName;
}

export function RunningTeamsSection({
  searchQuery,
}: Readonly<RunningTeamsSectionProps>): React.JSX.Element | null {
  const { t } = useAppTranslation('team');
  const { t: commonT } = useAppTranslation('common');
  const { rows, hidden, openRunningTeam } = useRunningTeamsSection(searchQuery);
  const { model } = useAttentionInbox();

  if (hidden) {
    return null;
  }

  return (
    <section className="mb-12">
      <div className="mb-3 flex items-center">
        <h2 className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-text-muted">
          {t('runningTeams.title')}
          <span className="rounded-full border border-border bg-surface-overlay px-1.5 py-0.5 text-[10px] font-medium leading-none text-text-secondary">
            {rows.length}
          </span>
        </h2>
      </div>
      <div className="grid grid-cols-3 gap-3 xl:grid-cols-4">
        {rows.map((row) => {
          const attentionTeamName =
            row.attentionTeamName === undefined ? row.teamName : row.attentionTeamName;
          const taskCount =
            model?.tasks.filter((task) => task.teamName === attentionTeamName).length ?? 0;
          const chatCount =
            model?.chats.filter((chat) => chat.teamName === attentionTeamName).length ?? 0;
          return (
            <button
              key={row.id}
              type="button"
              disabled={!row.canOpen}
              onClick={() => openRunningTeam(row)}
              className="bg-surface/50 group relative flex min-w-0 items-start gap-2.5 overflow-hidden rounded-lg border border-border px-3 py-2.5 pr-8 text-left transition-all duration-200 hover:border-border-emphasis hover:bg-surface-raised"
              title={getRowTitle(row)}
            >
              <ActivePulseIndicator className="absolute right-3 top-3" />
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface-overlay transition-colors group-hover:border-border-emphasis">
                <UsersRound className="size-4 transition-colors" style={{ color: row.iconColor }} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-medium text-text">{row.displayName}</span>
                </span>
                <span className="mt-1 flex min-w-0 items-center gap-1 text-[10px] text-text-muted">
                  <FolderOpen className="size-3 shrink-0" />
                  <span className="truncate">
                    {row.statusLabel} · {row.projectLabel}
                  </span>
                </span>
                {taskCount > 0 || chatCount > 0 ? (
                  <span className="mt-1.5 block text-[10px] font-medium text-red-400">
                    {commonT('attention.teamAttention')}:{' '}
                    <span
                      className="inline-flex items-center gap-1"
                      aria-label={commonT('attention.tasks')}
                    >
                      <AlertCircle size={11} aria-hidden="true" />
                      {taskCount}
                    </span>
                    {' · '}
                    <span
                      className="inline-flex items-center gap-1"
                      aria-label={commonT('attention.chats')}
                    >
                      <MessageCircle size={11} aria-hidden="true" />
                      {chatCount}
                    </span>
                  </span>
                ) : null}
                <TeamTaskStatusSummary
                  counts={row.taskCounts}
                  showProgress={false}
                  iconSize={11}
                  className="mt-1.5"
                  countersClassName="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-text-muted"
                />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
