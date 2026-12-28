import { useAppTranslation } from '@features/localization/renderer';
import { getBaseName } from '@renderer/utils/pathUtils';

import { useTeamStartupCopy } from './useTeamStartupCopy';

import type { TeamStatus } from '@renderer/utils/teamListStatus';

export const TeamStatusBadge = ({
  status,
  teamName,
  projectPath,
}: {
  status: TeamStatus;
  teamName: string;
  projectPath?: string;
}): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  const startupCopy = useTeamStartupCopy(teamName);
  const project = projectPath && (getBaseName(projectPath) || projectPath);
  const projectSuffix = project ? <span className="min-w-0 truncate">· {project}</span> : null;
  switch (status) {
    case 'active':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
          <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" />
          {t('list.status.active')}
          {projectSuffix}
        </span>
      );
    case 'idle':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
          <span className="size-1.5 rounded-full bg-emerald-400" />
          {t('list.status.running')}
          {projectSuffix}
        </span>
      );
    case 'provisioning':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-400">
          <span className="size-1.5 animate-pulse rounded-full bg-amber-400" />
          {startupCopy.statusLabel}
          {projectSuffix}
        </span>
      );
    case 'offline':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-zinc-500/15 px-2 py-0.5 text-[10px] font-medium text-zinc-500">
          <span className="size-1.5 rounded-full bg-zinc-500" />
          {t('list.status.offline')}
          {projectSuffix}
        </span>
      );
    case 'partial_failure':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-400">
          <span className="size-1.5 rounded-full bg-amber-400" />
          {t('list.status.partialFailure')}
          {projectSuffix}
        </span>
      );
    case 'partial_skipped':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-300">
          <span className="size-1.5 rounded-full bg-sky-300" />
          {t('list.status.partialSkipped')}
          {projectSuffix}
        </span>
      );
    case 'partial_pending':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
          <span className="size-1.5 rounded-full bg-amber-300" />
          {t('list.status.partialPending')}
          {projectSuffix}
        </span>
      );
  }
};
