import { useMemo, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@renderer/components/ui/collapsible';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@renderer/components/ui/tabs';
import { ArrowLeft, FolderOpen, GitBranch } from 'lucide-react';

import { useProjectFolderMissing, useWorkspaceData } from '../useWorkspaceData';
import { summarizeProjectScope, uniqueProjectPaths } from '../workspaceModel';

import { ProjectTeamRows } from './ProjectTeamRows';
import { WorkspaceTasks } from './WorkspaceTasks';

import type { ProjectOverviewTarget } from '@renderer/types/tabs';

export const ProjectOverview = ({
  project,
  isActive,
}: {
  project: ProjectOverviewTarget;
  isActive: boolean;
}): React.JSX.Element => {
  const { t } = useAppTranslation('dashboard');
  const data = useWorkspaceData(isActive);
  const [tab, setTab] = useState('overview');
  const folderMissing = useProjectFolderMissing(project.primaryPath, isActive);
  const paths = useMemo(
    () => uniqueProjectPaths([project.primaryPath, ...project.associatedPaths]),
    [project]
  );
  const model = useMemo(
    () => summarizeProjectScope(paths, data.index, data.teams),
    [paths, data.index, data.teams]
  );
  const names = useMemo(
    () => new Map(data.teams.map((team) => [team.teamName, team.displayName])),
    [data.teams]
  );
  const decisions = model.tasks.filter(({ task }) => task.needsClarification === 'user');

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-surface">
      <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-8">
        <header className="space-y-3">
          <Button size="sm" variant="ghost" className="-ml-2" onClick={data.openDashboard}>
            <ArrowLeft aria-hidden="true" size={14} /> {t('projectWorkspace.dashboard')}
          </Button>
          <h1 className="break-words text-2xl font-semibold text-text">{project.name}</h1>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary">
            <span className="inline-flex min-w-0 items-center gap-1.5 break-all font-mono">
              <FolderOpen aria-hidden="true" size={14} className="shrink-0" />
              {project.primaryPath}
            </span>
            {project.branch && (
              <span className="inline-flex items-center gap-1.5">
                <GitBranch aria-hidden="true" size={14} /> {project.branch}
              </span>
            )}
          </div>
          {paths.length > 1 && (
            <Collapsible className="text-xs text-text-secondary">
              <CollapsibleTrigger className="w-fit cursor-pointer">
                {t('projectWorkspace.relatedFolders', { count: paths.length })}
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ul className="mt-2 space-y-1 break-all font-mono">
                  {paths.map((path) => (
                    <li key={path}>{path}</li>
                  ))}
                </ul>
              </CollapsibleContent>
            </Collapsible>
          )}
          {folderMissing && (
            <p role="status" className="text-sm text-amber-500">
              {t('projectWorkspace.folderMissing')}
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
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList
            aria-label={project.name}
            className="h-auto max-w-full flex-wrap justify-start gap-y-1"
          >
            <TabsTrigger value="overview">{t('projectWorkspace.overview')}</TabsTrigger>
            <TabsTrigger value="tasks">{t('projectWorkspace.tasks')}</TabsTrigger>
            <TabsTrigger value="teams">{t('projectWorkspace.teams')}</TabsTrigger>
          </TabsList>
          <TabsContent value="overview" className="mt-5 space-y-6">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  ['projectWorkspace.active', model.counts.inProgress],
                  ['projectWorkspace.pending', model.counts.pending],
                  ['projectWorkspace.done', model.counts.completed],
                ] as const
              ).map(([label, count]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setTab('tasks')}
                  className="rounded-lg border border-border bg-surface-raised p-3 text-left hover:bg-surface-overlay"
                >
                  <span className="block text-lg font-semibold tabular-nums text-text">
                    {data.loading || data.error ? '—' : count}
                  </span>
                  <span className="text-sm text-text-secondary">{t(label)}</span>
                </button>
              ))}
            </div>
            {decisions.length > 0 && (
              <section className="space-y-2" aria-label={t('projectWorkspace.attention')}>
                <h2 className="text-sm font-semibold text-text">
                  {t('projectWorkspace.attention')}
                </h2>
                <WorkspaceTasks rows={decisions} names={names} openTask={data.openTask} />
              </section>
            )}
            <section className="space-y-2" aria-label={t('projectWorkspace.teams')}>
              <h2 className="text-sm font-semibold text-text">{t('projectWorkspace.teams')}</h2>
              <ProjectTeamRows rows={model.rows} runtime={data} />
            </section>
          </TabsContent>
          <TabsContent value="tasks" className="mt-5 space-y-6">
            {data.loading ? (
              <p role="status" className="text-sm text-text-secondary">
                {t('projectWorkspace.loading')}
              </p>
            ) : (
              !data.error && (
                <WorkspaceTasks
                  rows={model.tasks}
                  names={names}
                  openTask={data.openTask}
                  searchable
                />
              )
            )}
            {model.sharedTasks.length > 0 && (
              <Collapsible className="space-y-2 border-t border-border pt-3">
                <CollapsibleTrigger className="cursor-pointer text-sm font-medium text-text">
                  {t('projectWorkspace.sharedHistory')} ({model.sharedTasks.length})
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-2">
                  <p className="text-xs text-text-secondary">
                    {t('projectWorkspace.sharedHistoryDescription')}
                  </p>
                  <WorkspaceTasks rows={model.sharedTasks} names={names} openTask={data.openTask} />
                </CollapsibleContent>
              </Collapsible>
            )}
          </TabsContent>
          <TabsContent value="teams" className="mt-5">
            <ProjectTeamRows rows={model.rows} runtime={data} />
          </TabsContent>
        </Tabs>
      </div>
    </main>
  );
};
