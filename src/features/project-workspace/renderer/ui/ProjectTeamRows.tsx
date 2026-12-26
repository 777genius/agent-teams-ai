import { useAppTranslation } from '@features/localization/renderer';
import { TeamStatusBadge } from '@renderer/components/team/TeamStatusBadge';
import { Button } from '@renderer/components/ui/button';
import { getProjectWorkspacePathKey } from '@renderer/utils/pathNormalize';
import { getBaseName } from '@renderer/utils/pathUtils';
import { resolveTeamStatus, resolveTeamStatusProjectPath } from '@renderer/utils/teamListStatus';

import { openProjectOverviewForPath, openTeamProfile } from '../workspaceNavigation';

import type { useWorkspaceData } from '../useWorkspaceData';
import type { ProjectTeamRow } from '../workspaceModel';

type RuntimeData = Pick<
  ReturnType<typeof useWorkspaceData>,
  'aliveNames' | 'progressForTeam' | 'openTeam' | 'leadActivityByTeam'
>;

export const ProjectTeamRows = ({
  rows,
  runtime,
  fromTeam = false,
}: {
  rows: ProjectTeamRow[];
  runtime: RuntimeData;
  fromTeam?: boolean;
}): React.JSX.Element => {
  const { t } = useAppTranslation('dashboard');
  const { openTeam } = runtime;
  if (!rows.length) {
    return <p className="text-sm text-text-secondary">{t('projectWorkspace.noTeamProjects')}</p>;
  }
  return (
    <ul className="divide-y divide-border">
      {rows.map(({ team, projectPath, executionTeamName }) => {
        const shared = team.projectContextMode !== 'per_project';
        const aliveNames = runtime.aliveNames;
        const progress = runtime.progressForTeam(team.teamName);
        const status = resolveTeamStatus(
          team,
          team.teamName,
          aliveNames ?? [],
          progress,
          runtime.leadActivityByTeam
        );
        const runtimePath = resolveTeamStatusProjectPath(team, status, aliveNames ?? [], progress);
        const here =
          runtimePath &&
          getProjectWorkspacePathKey(runtimePath) === getProjectWorkspacePathKey(projectPath);
        const away =
          !here &&
          runtimePath &&
          (status === 'idle' || status === 'active' || status === 'provisioning');
        return (
          <li
            key={JSON.stringify([team.teamName, projectPath])}
            className="flex flex-wrap items-center justify-between gap-3 py-3"
          >
            <div className="min-w-0 flex-1">
              <button
                type="button"
                className="text-left text-sm font-medium text-text hover:underline"
                onClick={() =>
                  fromTeam
                    ? openProjectOverviewForPath(projectPath)
                    : openTeamProfile(team.teamName)
                }
              >
                {fromTeam ? getBaseName(projectPath) || projectPath : team.displayName}
              </button>
              <p className="break-all font-mono text-xs text-text-muted">{projectPath}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!aliveNames && status !== 'provisioning' ? (
                <span className="text-xs text-text-muted">
                  {t('projectWorkspace.statusUnavailable')}
                </span>
              ) : shared && !here ? (
                <span className="text-xs text-text-muted">{t('projectWorkspace.sharedBoard')}</span>
              ) : !executionTeamName && !shared && !here ? (
                <span className="text-xs text-text-muted">{t('projectWorkspace.notLaunched')}</span>
              ) : (
                <TeamStatusBadge
                  status={here ? status : 'offline'}
                  teamName={team.teamName}
                  projectPath={projectPath}
                />
              )}
              {away && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openTeam(team.teamName, runtimePath)}
                >
                  {t(
                    status === 'provisioning'
                      ? 'projectWorkspace.startingElsewhere'
                      : 'projectWorkspace.runningElsewhere',
                    {
                      project: getBaseName(runtimePath) || runtimePath,
                    }
                  )}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => openTeam(team.teamName, shared ? undefined : projectPath)}
              >
                {t(shared ? 'projectWorkspace.openSharedBoard' : 'projectWorkspace.openTeamWork')}
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
};
