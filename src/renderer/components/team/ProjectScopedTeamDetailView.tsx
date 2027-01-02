import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { api } from '@renderer/api';
import { confirm } from '@renderer/components/common/ConfirmDialog';
import { Button } from '@renderer/components/ui/button';
import { useStore } from '@renderer/store';
import { isTeamProvisioningActive } from '@renderer/store/slices/teamSlice';
import { isPendingProvisioningRunId } from '@renderer/store/team/pendingProvisioningRun';
import { redirectProjectAliasTaskNavigation } from '@renderer/store/team/projectAliasTaskNavigation';
import { retryHostReadCrossing } from '@renderer/store/team/retryHostReadCrossing';
import {
  registerFocusedProjectTeam,
  registerVisiblePhysicalTeam,
} from '@renderer/store/team/teamViewVisibility';
import { describeMemberLaunchFailureReason } from '@renderer/utils/memberLaunchFailureReasonText';
import { resolveTeamDisplayName } from '@renderer/utils/teamDisplayName';
import { useShallow } from 'zustand/react/shallow';

import { TeamDefinitionEditDialog } from './definitionEdit/TeamDefinitionEditDialog';
import { TeamDeleteButton } from './TeamDeleteButton';
import { showTeamDeleteError } from './teamDeleteErrorDialog';
import { runTeamDeleteOnce } from './teamDeleteProgress';
import { TeamDetailView } from './TeamDetailView';
import {
  findTeamProjectSelectionTarget,
  resolveTeamProjectSelection,
} from './teamProjectSelection';
import { TeamProvisioningBanner } from './TeamProvisioningBanner';

import type { TeamProjectContextView } from '@features/team-project-context/contracts';
import type { TeamLaunchRequest } from '@shared/types';

interface Props {
  teamName: string;
  isActive?: boolean;
  isPaneFocused?: boolean;
}

interface ViewResult {
  key: string;
  context?: TeamProjectContextView;
  error?: string;
}

const POLL_INTERVAL_MS = 2_500;
const LaunchTeamDialog = lazy(() =>
  import('./dialogs/LaunchTeamDialog').then((mod) => ({ default: mod.LaunchTeamDialog }))
);

/**
 * One visible logical-team tab. A ready, owner-verified native alias is passed
 * to the existing Tasks/Messages screen; nothing is copied or filtered by time.
 */
export const ProjectScopedTeamDetailView = ({
  teamName,
  isActive = true,
  isPaneFocused = true,
}: Readonly<Props>): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  const { t: translateCommon } = useAppTranslation('common');
  const {
    repositoryGroups,
    projects,
    selectedRepositoryId,
    selectedWorktreeId,
    selectedProjectId,
    activeProjectId,
    logicalDisplayName,
  } = useStore(
    useShallow((state) => ({
      repositoryGroups: state.repositoryGroups,
      projects: state.projects,
      selectedRepositoryId: state.selectedRepositoryId,
      selectedWorktreeId: state.selectedWorktreeId,
      selectedProjectId: state.selectedProjectId,
      activeProjectId: state.activeProjectId,
      logicalDisplayName: resolveTeamDisplayName(
        teamName,
        state.teamByName[teamName]?.displayName,
        state.teamByName[teamName]?.budgetTeamName
      ),
    }))
  );
  // A launch can start in Create Team or Team List, before this view owns a launchRef.
  const provisioningActive = useStore((s) => isTeamProvisioningActive(s, teamName));
  const provisioningError = useStore((s) => s.provisioningErrorByTeam[teamName] ?? null);
  const provisioningRunId = useStore((s) => s.currentProvisioningRunIdByTeam[teamName] ?? null);
  const selectedTeamName = useStore((s) => s.selectedTeamName);
  const selectedProjectPath = useMemo(
    () =>
      resolveTeamProjectSelection({
        repositoryGroups,
        projects,
        selectedRepositoryId,
        selectedWorktreeId,
        selectedProjectId,
        activeProjectId,
      }).projectPath,
    [
      repositoryGroups,
      projects,
      selectedRepositoryId,
      selectedWorktreeId,
      selectedProjectId,
      activeProjectId,
    ]
  );
  const key = `${teamName}\u0000${selectedProjectPath ?? ''}`;
  const [result, setResult] = useState<ViewResult | null>(null);
  const [launchDialogOpen, setLaunchDialogOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [launchingKey, setLaunchingKey] = useState<string | null>(null);
  const [awaitingReadyKey, setAwaitingReadyKey] = useState<string | null>(null);
  const activeKeyRef = useRef(key);
  activeKeyRef.current = key;
  const launchRef = useRef<{ key: string; runId: string | null } | null>(null);
  const launching = launchingKey === key;

  const latestViewRequest = useRef(0);
  const refresh = useCallback(
    async (isCurrent: () => boolean): Promise<void> => {
      const requestId = ++latestViewRequest.current;
      try {
        const context = await retryHostReadCrossing(() =>
          api.teams.getProjectContextView(teamName, selectedProjectPath)
        );
        if (
          isCurrent() &&
          activeKeyRef.current === key &&
          requestId === latestViewRequest.current
        ) {
          setResult({ key, context });
          if (
            context.state === 'ready' ||
            (context.state === 'pending' && context.reason !== 'launching')
          ) {
            setAwaitingReadyKey((current) => (current === key ? null : current));
          }
        }
      } catch (error) {
        if (
          isCurrent() &&
          activeKeyRef.current === key &&
          requestId === latestViewRequest.current
        ) {
          setResult({ key, error: error instanceof Error ? error.message : String(error) });
        }
      }
    },
    [key, selectedProjectPath, teamName]
  );

  useEffect(
    () =>
      api.teams.onProvisioningProgress((_event, progress) => {
        const launch = launchRef.current;
        if (!launch || launch.key !== activeKeyRef.current) return;
        if (progress.teamName !== teamName) return;
        if (launch.runId && launch.runId !== progress.runId) return;
        if (
          progress.state === 'failed' ||
          progress.state === 'cancelled' ||
          progress.state === 'disconnected'
        ) {
          setAwaitingReadyKey((current) => (current === launch.key ? null : current));
          setResult({
            key: launch.key,
            error: progress.error || progress.message || 'Team provisioning failed',
          });
          launchRef.current = null;
        }
        if (progress.state === 'ready') {
          void refresh(() => activeKeyRef.current === launch.key);
        }
      }),
    [teamName, refresh]
  );

  const state = result?.key === key ? result.context?.state : undefined;
  useEffect(() => {
    let alive = true;
    // Wait for each read before scheduling another, so slow responses are not
    // perpetually superseded. Explicit refreshes still use the request-ID fence.
    const shouldPoll = isActive && (state === 'pending' || awaitingReadyKey === key);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async (): Promise<void> => {
      await refresh(() => alive);
      if (alive && shouldPoll)
        timer = setTimeout(() => {
          void poll();
        }, POLL_INTERVAL_MS);
    };
    void poll();
    return () => {
      alive = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, [isActive, state, awaitingReadyKey, key, refresh]);

  const context = result?.key === key ? result.context : undefined;
  const error = result?.key === key ? result.error : undefined;
  const redirectTeam = context?.state === 'redirect' ? context.logicalTeamName : null;
  const redirectProject = context?.state === 'redirect' ? context.projectPath : null;
  // Deep links can outlive a deleted worktree. Never route their physical
  // task identity to whichever unrelated project the sidebar currently shows.
  const redirectProjectListed = useMemo(
    () =>
      redirectProject
        ? findTeamProjectSelectionTarget(repositoryGroups, projects, redirectProject) !== null
        : false,
    [redirectProject, repositoryGroups, projects]
  );
  useEffect(() => {
    if (!isActive || !isPaneFocused || !redirectTeam || !redirectProject || !redirectProjectListed)
      return;
    // A deep link may still use the physical alias. Navigate through its
    // verified owner; never mount the alias as an independent team editor.
    redirectProjectAliasTaskNavigation(
      () => useStore.getState(),
      teamName,
      redirectTeam,
      redirectProject
    );
  }, [isActive, isPaneFocused, redirectTeam, redirectProject, redirectProjectListed, teamName]);

  const visiblePhysicalTeam =
    !isActive || context?.mode !== 'per_project'
      ? null
      : context.state === 'ready'
        ? context.executionTeamName
        : context.state === 'redirect' && !redirectProjectListed
          ? teamName
          : null;
  useEffect(
    () => (visiblePhysicalTeam ? registerVisiblePhysicalTeam(visiblePhysicalTeam) : undefined),
    [visiblePhysicalTeam]
  );

  // Register only the focused ready project; background tabs do not
  // constitute the viewed native notification owner.
  const focusedProjectTeamName =
    isActive && isPaneFocused && context?.mode === 'per_project' && context.state === 'ready'
      ? context.executionTeamName
      : null;
  useEffect(
    () =>
      focusedProjectTeamName
        ? registerFocusedProjectTeam(teamName, focusedProjectTeamName)
        : undefined,
    [focusedProjectTeamName, teamName]
  );

  // Activating an already-open logical tab can reselect the logical team.
  // Restore the verified physical runtime whenever that occurs while focused.
  const readyExecutionTeamName =
    context?.mode === 'per_project' && context.state === 'ready' ? context.executionTeamName : null;
  useEffect(() => {
    if (!isActive || !isPaneFocused || !readyExecutionTeamName || selectedTeamName !== teamName)
      return;
    void useStore.getState().selectTeam(readyExecutionTeamName);
  }, [isActive, isPaneFocused, readyExecutionTeamName, selectedTeamName, teamName]);

  // With no project selected, open the team's newest project once per mount.
  // needs_project is only returned while nothing is selected, so an explicit
  // user choice is never replaced, and the one-shot ref prevents tab-switch loops.
  const lastProjectPath =
    context?.state === 'needs_project' ? (context.lastProjectPath ?? null) : null;
  const autoOpenedTeamRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isActive || !isPaneFocused || !lastProjectPath || selectedProjectPath) return;
    if (autoOpenedTeamRef.current === teamName) return;
    autoOpenedTeamRef.current = teamName;
    useStore.getState().openTeamTab(teamName, lastProjectPath, { registryVerified: true });
  }, [isActive, isPaneFocused, lastProjectPath, selectedProjectPath, teamName]);

  const otherProjectPath = context?.state === 'empty' ? (context.otherProjectPath ?? null) : null;
  const handleDeleteTeam = useCallback((): void => {
    void (async () => {
      const confirmed = await confirm({
        title: t('list.moveToTrash.title'),
        message: t('list.moveToTrash.message', { teamName: logicalDisplayName }),
        confirmLabel: t('list.moveToTrash.confirmLabel'),
        cancelLabel: t('list.moveToTrash.cancelLabel'),
        variant: 'danger',
      });
      if (!confirmed) return;
      try {
        const { deleteTeam, openTeamsTab } = useStore.getState();
        if (await runTeamDeleteOnce(teamName, () => deleteTeam(teamName))) openTeamsTab();
      } catch (deleteError) {
        showTeamDeleteError(t, deleteError);
      }
    })();
  }, [logicalDisplayName, t, teamName]);

  const start = useCallback(
    async (request: TeamLaunchRequest): Promise<void> => {
      const cwd = request.cwd.trim();
      if (!cwd || launchingKey !== null) throw new Error('Choose a project before launch');
      const targetKey = `${teamName}\u0000${cwd}`;
      setLaunchingKey(targetKey);
      setAwaitingReadyKey(targetKey);
      launchRef.current = { key: targetKey, runId: null };
      try {
        // The store owns successor-run adoption, optimistic status and polling.
        // Direct IPC would leave the previous project's logical run pinned.
        const runId = await useStore.getState().launchTeam({ ...request, teamName, cwd });
        if (launchRef.current?.key === targetKey) launchRef.current.runId = runId;
        if (activeKeyRef.current === targetKey) {
          await refresh(() => activeKeyRef.current === targetKey);
        }
      } catch (reason) {
        if (activeKeyRef.current === targetKey) {
          setAwaitingReadyKey((current) => (current === targetKey ? null : current));
          setResult({
            key: targetKey,
            error: reason instanceof Error ? reason.message : String(reason),
          });
        }
        if (launchRef.current?.key === targetKey) launchRef.current = null;
        throw reason;
      } finally {
        setLaunchingKey((current) => (current === targetKey ? null : current));
      }
    },
    [launchingKey, refresh, teamName]
  );

  if (context?.state === 'redirect' && !redirectProjectListed) {
    // The verified physical alias remains readable even when the worktree
    // disappeared from project discovery. Do not dispatch new work to a
    // missing/unknown project or discard pending physical task navigation.
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <p role="status" className="border-b border-border px-4 py-2 text-xs text-text-muted">
          {t('projectContextView.projectMissing')}
        </p>
        <div className="flex min-h-0 min-w-0 flex-1" data-team-name={teamName}>
          <TeamDetailView
            teamName={teamName}
            logicalTeamName={context.logicalTeamName}
            teamDisplayName={logicalDisplayName}
            retainedHistory
            isActive={isActive}
            isPaneFocused={isPaneFocused}
          />
        </div>
      </div>
    );
  }

  if (context?.state === 'ready') {
    // The history mode is fixed when the team is created, so a ready team shows
    // its normal screen with no mode control; the project is in the team header.
    if (context.mode === 'shared') {
      return (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 min-w-0 flex-1">
            <TeamDetailView teamName={teamName} isActive={isActive} isPaneFocused={isPaneFocused} />
          </div>
        </div>
      );
    }
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-team-name={teamName}>
        <div className="flex min-h-0 min-w-0 flex-1" data-team-name={context.executionTeamName}>
          <TeamDetailView
            key={context.workContextId}
            teamName={context.executionTeamName}
            logicalTeamName={teamName}
            teamDisplayName={logicalDisplayName}
            isActive={isActive}
            isPaneFocused={isPaneFocused}
          />
        </div>
      </div>
    );
  }

  const showPendingBanner =
    // The launch just clicked has no run of its own yet.
    (provisioningRunId !== null && isPendingProvisioningRunId(provisioningRunId)) ||
    (context?.state === 'pending' && context.runId !== null && context.runId === provisioningRunId);
  const incomplete = context?.state === 'pending' && context.reason === 'incomplete';
  const unresolved = context?.state === 'pending' && context.reason === 'unknown';

  // Do not mount the logical draft while a physical execution identity is unresolved.

  const canStart =
    Boolean(selectedProjectPath) &&
    launchingKey === null &&
    awaitingReadyKey !== key &&
    !provisioningActive &&
    !error &&
    (context?.state === 'empty' || incomplete);
  // Only invite to Launch when the button is really there, and say "in this
  // project": the team may already be running in another one.
  const showEmptyPrompt = canStart && context?.state === 'empty';
  // The editor checks the logical team runtime, including a copy running in another project.
  const canEditHere =
    !error &&
    !provisioningActive &&
    launchingKey === null &&
    awaitingReadyKey !== key &&
    (context?.state === 'empty' || context?.state === 'needs_project');

  let message = t('projectContextView.loading');
  if (error) message = describeMemberLaunchFailureReason(error, t) ?? error;
  else if (context?.state === 'needs_project') {
    message = t(
      lastProjectPath ? 'projectContextView.selectProject' : 'projectContextView.neverLaunched'
    );
  } else if (context?.state === 'empty') {
    message = showEmptyPrompt
      ? t('projectContextView.empty', { team: logicalDisplayName })
      : t('projectContextView.pending');
  } else if (context?.state === 'pending') {
    message = t(
      incomplete
        ? 'projectContextView.incomplete'
        : unresolved
          ? 'projectContextView.unknown'
          : 'projectContextView.pending',
      { project: context.projectPath ?? selectedProjectPath ?? '' }
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {showPendingBanner && (
        <div className="px-4 pt-3">
          <TeamProvisioningBanner teamName={teamName} />
        </div>
      )}
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <h2
          className={showEmptyPrompt ? 'text-sm font-medium text-text' : 'text-base font-semibold'}
        >
          {showEmptyPrompt ? t('projectContextView.emptyTitle') : logicalDisplayName}
        </h2>
        {(!(showPendingBanner && provisioningError) || incomplete || unresolved) && (
          <p className="max-w-md text-xs text-text-secondary" role={error ? 'alert' : 'status'}>
            {message}
          </p>
        )}
        {canStart && (
          <button
            type="button"
            className="mt-1 rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
            onClick={() => setLaunchDialogOpen(true)}
            disabled={launching}
          >
            {t(incomplete ? 'projectContextView.retryLaunch' : 'detail.actions.launch')}
          </button>
        )}
        {(error || unresolved) && (
          <Button
            variant="outline"
            onClick={() => {
              void refresh(() => activeKeyRef.current === key);
            }}
          >
            {unresolved ? translateCommon('actions.refresh') : t('projectContextView.retry')}
          </Button>
        )}
        {context?.state === 'needs_project' && !error && (
          <Button size="sm" onClick={() => useStore.getState().openCommandPalette()}>
            {t('projectContextView.chooseProject')}
          </Button>
        )}
        {otherProjectPath && (
          <div className="flex items-center gap-2 text-xs text-text-secondary">
            <span role="status">
              {t('projectContextView.runningElsewhere', {
                project: otherProjectPath.split(/[\\/]/).filter(Boolean).pop() ?? otherProjectPath,
              })}
            </span>
            <Button
              size="sm"
              onClick={() =>
                useStore
                  .getState()
                  .openTeamTab(teamName, otherProjectPath, { registryVerified: true })
              }
            >
              {t('projectContextView.openProject')}
            </Button>
          </div>
        )}
        {canEditHere && (
          // A team without a history in this project is still one team: it stays editable.
          <Button variant="ghost" size="sm" onClick={() => setEditOpen(true)}>
            {t('detail.tooltips.editTeam')}
          </Button>
        )}
        {canEditHere && (
          <TeamDeleteButton
            teamName={teamName}
            placement="header"
            label={t('list.moveToTrash.title')}
            onClick={handleDeleteTeam}
          />
        )}
      </div>
      {editOpen && (
        <TeamDefinitionEditDialog
          logicalTeamName={teamName}
          projectPath={selectedProjectPath}
          onClose={() => setEditOpen(false)}
          onChangeLeadRuntime={() => {
            setEditOpen(false);
            if (selectedProjectPath) setLaunchDialogOpen(true);
          }}
          onSaved={() => useStore.getState().fetchTeams()}
        />
      )}
      {launchDialogOpen && selectedProjectPath && (
        <Suspense fallback={null}>
          <LaunchTeamDialog
            mode="launch"
            open
            teamName={teamName}
            members={[]}
            projectPermissionTeamName={null}
            rosterReadOnly
            defaultProjectPath={selectedProjectPath}
            provisioningError={error ?? null}
            onClose={() => setLaunchDialogOpen(false)}
            onLaunch={start}
          />
        </Suspense>
      )}
    </div>
  );
};
