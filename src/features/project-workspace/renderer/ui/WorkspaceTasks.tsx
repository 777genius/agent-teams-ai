import { useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import { Input } from '@renderer/components/ui/input';
import { getBaseName } from '@renderer/utils/pathUtils';
import {
  getTeamTaskWorkflowColumn,
  isTeamTaskNeedsFixActionable,
} from '@shared/utils/teamTaskState';

import type { IndexedProjectTask } from '../workspaceModel';
import type { GlobalTask } from '@shared/types';

const PAGE_SIZE = 30;

function getStatusKey(task: GlobalTask) {
  const column = getTeamTaskWorkflowColumn(task);
  if (column === 'review') return 'projectWorkspace.review';
  if (column === 'approved') return 'projectWorkspace.approved';
  if (isTeamTaskNeedsFixActionable(task)) return 'projectWorkspace.needsFix';
  if (task.status === 'completed') return 'projectWorkspace.done';
  return task.status === 'in_progress' ? 'projectWorkspace.active' : 'projectWorkspace.pending';
}

export const WorkspaceTasks = ({
  rows,
  names,
  openTask,
  searchable = false,
}: {
  rows: IndexedProjectTask[];
  names: ReadonlyMap<string, string>;
  openTask: (teamName: string, taskId: string) => void;
  searchable?: boolean;
}): React.JSX.Element => {
  const { t } = useAppTranslation('dashboard');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const search = query.trim().toLocaleLowerCase();
  const matches = !search
    ? rows
    : rows.filter(({ task, teamName, projectPath }) =>
        [task.subject, task.id, names.get(teamName), task.owner, projectPath].some((value) =>
          value?.toLocaleLowerCase().includes(search)
        )
      );
  return (
    <div className="space-y-3">
      {searchable && (
        <Input
          type="search"
          value={query}
          className="max-w-sm"
          aria-label={t('projectWorkspace.searchTasks')}
          placeholder={t('projectWorkspace.searchTasks')}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(PAGE_SIZE);
          }}
        />
      )}
      {!matches.length ? (
        <p className="text-sm text-text-secondary">
          {t(search ? 'projectWorkspace.noMatchingTasks' : 'projectWorkspace.noTasks')}
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {matches.slice(0, limit).map(({ task, teamName, projectPath }) => (
            <li key={JSON.stringify([task.teamName, task.id])}>
              <button
                type="button"
                onClick={() => openTask(task.teamName, task.id)}
                className="flex w-full flex-wrap items-center justify-between gap-2 rounded-md p-2 text-left hover:bg-surface-overlay"
              >
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm font-medium text-text">
                    {task.subject}
                  </span>
                  <span className="block break-words text-xs text-text-secondary">
                    {names.get(teamName) ?? task.teamDisplayName}
                    {projectPath ? ` · ${getBaseName(projectPath) || projectPath}` : ''}
                    {task.owner ? ` · ${task.owner}` : ''}
                  </span>
                </span>
                <span className="rounded-full bg-surface-overlay px-2 py-1 text-xs text-text-secondary">
                  {t(getStatusKey(task))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {matches.length > limit && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => setLimit((current) => current + PAGE_SIZE)}
        >
          {t('projectWorkspace.showMore')}
        </Button>
      )}
    </div>
  );
};
