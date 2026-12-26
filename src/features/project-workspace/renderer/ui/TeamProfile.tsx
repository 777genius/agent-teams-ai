import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import { ArrowLeft } from 'lucide-react';

import { useWorkspaceData } from '../useWorkspaceData';
import { listTeamProjects } from '../workspaceModel';

import { ProjectTeamRows } from './ProjectTeamRows';
import { WorkspaceTasks } from './WorkspaceTasks';

export const TeamProfile = ({
  teamName,
  isActive,
}: {
  teamName: string;
  isActive: boolean;
}): React.JSX.Element => {
  const { t } = useAppTranslation('dashboard');
  const data = useWorkspaceData(isActive);
  const team = data.teams.find((item) => item.teamName === teamName);
  const tasks = data.index.filter((task) => task.teamName === teamName);
  const shared = tasks.filter((task) => !task.projectPath);
  const rows = team
    ? listTeamProjects(
        team,
        tasks.flatMap(({ projectPath }) => (projectPath ? [projectPath] : []))
      )
    : [];
  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-surface">
      <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-8">
        <header className="space-y-3">
          <Button size="sm" variant="ghost" className="-ml-2" onClick={data.openDashboard}>
            <ArrowLeft aria-hidden="true" size={14} /> {t('projectWorkspace.dashboard')}
          </Button>
          <h1 className="break-words text-2xl font-semibold text-text">
            {team?.displayName ?? teamName}
          </h1>
          {team?.description && (
            <p className="break-words text-sm text-text-secondary">{team.description}</p>
          )}
          {data.loading && (
            <p role="status" className="text-sm text-text-secondary">
              {t('projectWorkspace.loading')}
            </p>
          )}
          {data.error && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 text-sm text-text-secondary"
            >
              {t('projectWorkspace.tasksUnavailable')}
              <Button
                size="sm"
                variant="outline"
                disabled={data.loading}
                onClick={() => void data.refreshTasks()}
              >
                {t('projectWorkspace.retry')}
              </Button>
            </div>
          )}
        </header>
        {!team ? (
          <p role="status" className="text-sm text-text-secondary">
            {t('projectWorkspace.teamUnavailable')}
          </p>
        ) : (
          <>
            <section className="space-y-2" aria-label={t('projectWorkspace.roster')}>
              <h2 className="text-sm font-semibold text-text">{t('projectWorkspace.roster')}</h2>
              {Boolean(team.members?.length) && (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {team.members?.map((member) => (
                    <li key={member.name} className="rounded-lg border border-border p-3">
                      <p className="break-words text-sm font-medium text-text">{member.name}</p>
                      {member.role && (
                        <p className="break-words text-xs text-text-secondary">{member.role}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="space-y-2" aria-label={t('projectWorkspace.teamProjects')}>
              <h2 className="text-sm font-semibold text-text">
                {t('projectWorkspace.teamProjects')}
              </h2>
              <ProjectTeamRows rows={rows} runtime={data} fromTeam />
            </section>
            {shared.length > 0 && (
              <section className="space-y-2" aria-label={t('projectWorkspace.sharedHistory')}>
                <h2 className="text-sm font-semibold text-text">
                  {t('projectWorkspace.sharedHistory')}
                </h2>
                <p className="text-xs text-text-secondary">
                  {t('projectWorkspace.sharedHistoryDescription')}
                </p>
                <WorkspaceTasks
                  rows={shared}
                  names={new Map([[teamName, team.displayName]])}
                  openTask={data.openTask}
                />
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
};
