import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { api } from '@renderer/api';
import { useStore } from '@renderer/store';
import {
  captureContextScopedRequestEpoch,
  subscribeContextScopedRequestEpoch,
} from '@renderer/store/utils/contextScopedRequestEpoch';

import {
  capturePrMonitorAuthorityEpoch,
  invalidatePrMonitorAuthority,
  subscribePrMonitorAuthorityEpoch,
} from './authorityEpoch';
import {
  initial,
  newBoardRequestId,
  nextPollDelay,
  repoKey,
  safeError,
} from './projectPullRequestState';

import type { ViewState } from './projectPullRequestState';
export { nextPollDelay } from './projectPullRequestState';

import type { MonitorError, ProductionTargetConfig } from '../../contracts';
import type {
  InflightDisplayedProjection,
  InflightRefreshState,
  InflightRefreshTrigger,
  PullRequestSummary,
} from '@pr-monitor/core';

export function useProjectPullRequests(
  projectId: string,
  active: boolean,
  contextIdOverride?: string
) {
  const activeContextId = useStore((state) => state.activeContextId);
  const contextId = contextIdOverride ?? activeContextId;
  const epoch = useSyncExternalStore(
    subscribeContextScopedRequestEpoch,
    captureContextScopedRequestEpoch,
    captureContextScopedRequestEpoch
  );
  const authorityEpoch = useSyncExternalStore(
    subscribePrMonitorAuthorityEpoch,
    capturePrMonitorAuthorityEpoch,
    capturePrMonitorAuthorityEpoch
  );
  const currentEpoch = useCallback(
    () =>
      captureContextScopedRequestEpoch() === epoch &&
      capturePrMonitorAuthorityEpoch() === authorityEpoch,
    [epoch, authorityEpoch]
  );
  const scope = `${contextId}\0${projectId}\0${epoch}\0${authorityEpoch}`;
  const [state, setState] = useState(() => initial(scope));
  const [selectedNumber, setSelectedNumber] = useState<number | undefined>();
  const control = useRef({
    scope,
    generation: 0,
    detail: 0,
    loadedPages: 1,
    repositoryKey: null as string | null,
    includeDeployments: false,
    includeLocalSessions: false,
    consentBusy: false,
    selected: undefined as number | undefined,
    error: null as MonitorError | null,
  });
  const cancelBoardRef = useRef<() => void>(() => undefined);
  const refreshRef = useRef<(trigger?: InflightRefreshTrigger) => Promise<void>>(() =>
    Promise.resolve()
  );
  const current = state.scope === scope ? state : initial(scope);
  const request = { contextId, projectId };
  const invalidateAuthority = useCallback(
    (error: MonitorError): boolean => {
      if (
        ![
          'sign_in_required',
          'consent_required',
          'invalid_request',
          'unsupported',
          'unauthorized',
          'forbidden',
        ].includes(error.kind)
      )
        return false;
      const controller = control.current;
      if (controller.scope !== scope) return true;
      controller.generation++;
      cancelBoardRef.current();
      controller.detail++;
      controller.loadedPages = 1;
      controller.repositoryKey = null;
      controller.includeDeployments = false;
      controller.includeLocalSessions = false;
      controller.selected = undefined;
      controller.error = { ...error, retryAt: null };
      setSelectedNumber(undefined);
      setState((value) => ({
        ...initial(scope),
        repository:
          error.kind !== 'invalid_request' &&
          error.kind !== 'unsupported' &&
          value.scope === scope &&
          value.repository
            ? { ...value.repository, connected: false, accountKind: undefined }
            : null,
        error: controller.error,
      }));
      return true;
    },
    [scope]
  );

  // A late acknowledgement cannot invalidate a successor view or authority epoch.
  const observeProjection = useCallback(
    (observation: InflightDisplayedProjection): void => {
      if (
        !active ||
        document.hidden ||
        !currentEpoch() ||
        current.board?.projection?.generation !== observation.generation
      )
        return;
      const owned = control.current;
      const generation = owned.generation;
      void api.prMonitor
        .observeProjection?.({ contextId, projectId, ...observation })
        .then((result) => {
          if (
            control.current !== owned ||
            owned.scope !== scope ||
            owned.generation !== generation ||
            !currentEpoch()
          )
            return;
          if (!result.ok) invalidateAuthority(result.error);
        })
        .catch(() => undefined);
    },
    [active, current.board, currentEpoch, contextId, projectId, scope, invalidateAuthority]
  );

  // An unsuccessful read does not prove that old private data is still authorized.
  // Keep the connection intent for transient failures, not the payload.
  const withhold = useCallback(
    (error: MonitorError) => {
      const controller = control.current;
      if (controller.scope !== scope || !currentEpoch()) return;
      if (invalidateAuthority(error)) return;
      controller.detail++;
      controller.error = error;
      setState((value) =>
        value.scope === scope
          ? {
              ...value,
              board: null,
              items: [],
              snapshot: null,
              nextPage: null,
              loading: false,
              loadingDetail: false,
              error,
            }
          : value
      );
    },
    [currentEpoch, invalidateAuthority, scope]
  );

  useEffect(() => {
    const controller =
      control.current.scope === scope
        ? control.current
        : {
            scope,
            generation: 0,
            detail: 0,
            loadedPages: 1,
            repositoryKey: null as string | null,
            includeDeployments: false,
            includeLocalSessions: false,
            consentBusy: false,
            selected: undefined as number | undefined,
            error: null as MonitorError | null,
          };
    if (control.current !== controller) {
      control.current = controller;
      setState(initial(scope));
      setSelectedNumber(undefined);
    }
    if (!active) {
      setState((value) =>
        value.scope === scope ? { ...value, loading: false, refreshProgress: null } : value
      );
      return;
    }
    let stopped = false;
    let pendingRefresh: Promise<void> | null = null;
    let pendingBoard: string | null = null;
    const cancelBoard = () => {
      const requestId = pendingBoard;
      pendingBoard = null;
      if (requestId)
        void api.prMonitor
          .cancelBoardRead?.({ contextId, projectId, requestId })
          .catch(() => undefined);
    };
    cancelBoardRef.current = cancelBoard;
    let refreshGeneration = -1;
    let refreshAgain = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const valid = () => !stopped && control.current === controller && currentEpoch();
    const update = (patch: Partial<ViewState>) => {
      if (valid())
        setState((value) => ({ ...(value.scope === scope ? value : initial(scope)), ...patch }));
    };
    function refresh(trigger: InflightRefreshTrigger = 'poll'): Promise<void> {
      if (!valid() || document.hidden || controller.consentBusy) return Promise.resolve();
      if (pendingRefresh) {
        // A changed consent generation needs a new read; ordinary clicks share the current read.
        if (refreshGeneration !== controller.generation) refreshAgain = true;
        return pendingRefresh;
      }
      const pending = performRefresh(trigger);
      pendingRefresh = pending;
      void pending.finally(() => {
        if (pendingRefresh === pending) pendingRefresh = null;
      });
      return pending;
    }
    async function performRefresh(trigger: InflightRefreshTrigger) {
      clearTimeout(timer);
      if (controller.error?.retryAt && Date.parse(controller.error.retryAt) > Date.now()) {
        timer = setTimeout(
          () => void refresh(),
          Math.min(2_147_483_647, Date.parse(controller.error.retryAt) - Date.now())
        );
        return;
      }
      const generation = ++controller.generation;
      refreshGeneration = generation;
      let ownedDetail = controller.detail;
      const currentRefresh = () => valid() && controller.generation === generation;
      const patch = (value: Partial<ViewState>) => {
        if (currentRefresh()) update(value);
      };
      const startedAt = new Date().toISOString();
      let progress: InflightRefreshState = {
        trigger,
        startedAt,
        endedAt: null,
        error: null,
        steps: [],
      };
      const publish = () => patch({ refreshProgress: { ...progress, steps: [...progress.steps] } });
      const beginStep = (name: string) => {
        progress = {
          ...progress,
          steps: [
            ...progress.steps,
            {
              name,
              detail: null,
              start: new Date().toISOString(),
              end: null,
              cached: false,
              failed: false,
            },
          ],
        };
        publish();
      };
      const finishStep = (detail: string | null, failed = false) => {
        const last = progress.steps.at(-1);
        if (!last || last.end !== null) return;
        progress = {
          ...progress,
          steps: [
            ...progress.steps.slice(0, -1),
            { ...last, end: new Date().toISOString(), detail, failed },
          ],
        };
        publish();
      };
      patch({ loading: true });
      beginStep('Resolve repository and access');
      let error: MonitorError | null = null;
      try {
        const description = await api.prMonitor.describe({ contextId, projectId });
        if (!currentRefresh()) return;
        if (!description.ok) {
          error = description.error;
          finishStep(null, true);
          withhold(error);
          ownedDetail = controller.detail;
          return;
        }
        // Retire old detail requests as well as visible data when the origin changes.
        const nextRepositoryKey = repoKey(description.value.repository);
        const repositoryChanged =
          controller.repositoryKey !== null && controller.repositoryKey !== nextRepositoryKey;
        controller.repositoryKey = nextRepositoryKey;
        if (repositoryChanged || !description.value.connected) {
          controller.includeDeployments = false;
          controller.includeLocalSessions = false;
          controller.selected = undefined;
          controller.loadedPages = 1;
          controller.detail++;
          ownedDetail = controller.detail;
          setSelectedNumber(undefined);
          patch({
            items: [],
            board: null,
            nextPage: null,
            snapshot: null,
            loadingDetail: false,
            includeDeployments: false,
            includeLocalSessions: false,
          });
        }
        patch({ repository: description.value });
        finishStep(description.value.connected ? 'Connected' : 'Connection required');
        if (!description.value.connected) return;
        beginStep('Read repository board');
        const requestId = newBoardRequestId();
        pendingBoard = requestId;
        const boardResult = api.prMonitor.board
          ? await api.prMonitor
              .board({
                contextId,
                projectId,
                requestId,
                windowStart: new Date(Date.now() - 30 * 60 * 60_000).toISOString(),
                ...(controller.includeDeployments ? { includeDeployments: true } : {}),
                ...(controller.includeLocalSessions ? { includeLocalSessions: true } : {}),
              })
              .finally(() => {
                if (pendingBoard === requestId) pendingBoard = null;
              })
          : {
              ok: false as const,
              error: {
                kind: 'unsupported' as const,
                message: 'Repository board reads are unavailable.',
                retryAt: null,
              },
            };
        if (pendingBoard === requestId) pendingBoard = null;
        if (!currentRefresh()) return;
        if (boardResult.ok) {
          if (
            repoKey(boardResult.value.repository) !== nextRepositoryKey ||
            boardResult.value.pullRequests.some(
              (item) => repoKey(item.repository) !== nextRepositoryKey
            )
          ) {
            error = {
              kind: 'invalid_request',
              message: 'The repository changed during the read.',
              retryAt: null,
            };
            invalidateAuthority(error);
            return;
          }
          finishStep(`${boardResult.value.pullRequests.length} PRs observed`);
          controller.loadedPages = 0;
          patch({
            board: boardResult.value,
            items: boardResult.value.pullRequests,
            nextPage: null,
          });
        } else if (boardResult.error.kind !== 'unsupported') {
          error = boardResult.error;
          finishStep(null, true);
          withhold(error);
          ownedDetail = controller.detail;
          return;
        } else {
          finishStep('Board unavailable; using list');
          beginStep('Read pull request list');
          const items: PullRequestSummary[] = [];
          let nextPage: number | null = 1;
          let refreshedPages = 0;
          // Compatibility fallback for older packed readers without repository-level GraphQL.
          controller.loadedPages = Math.max(1, controller.loadedPages);
          for (let page = 1; page <= controller.loadedPages && nextPage !== null; page++) {
            const result = await api.prMonitor.list({
              contextId,
              projectId,
              ...(page === 1 ? {} : { page }),
            });
            if (!currentRefresh()) return;
            if (!result.ok) {
              error = result.error;
              finishStep(null, true);
              withhold(error);
              ownedDetail = controller.detail;
              return;
            }
            if (result.value.items.some((item) => repoKey(item.repository) !== nextRepositoryKey)) {
              invalidateAuthority({
                kind: 'invalid_request',
                message: 'The repository changed during the read.',
                retryAt: null,
              });
              return;
            }
            items.push(...result.value.items);
            nextPage = result.value.nextPage;
            refreshedPages = page;
          }
          finishStep(`${items.length} PRs observed`);
          controller.loadedPages = refreshedPages;
          patch({
            board: null,
            items: [...new Map(items.map((item) => [item.number, item])).values()],
            nextPage,
          });
        }
        if (controller.selected !== undefined) {
          beginStep('Read selected PR details');
          const detail = ++controller.detail;
          ownedDetail = detail;
          const snapshot = await api.prMonitor.get({
            contextId,
            projectId,
            number: controller.selected,
          });
          if (currentRefresh())
            finishStep(
              detail !== controller.detail ? 'Selection changed' : null,
              detail === controller.detail && !snapshot.ok
            );
          if (currentRefresh() && detail === controller.detail) {
            if (!snapshot.ok) {
              error = snapshot.error;
              withhold(error);
              ownedDetail = controller.detail;
              return;
            }
            if (
              repoKey(snapshot.value.pullRequest.repository) !== nextRepositoryKey ||
              snapshot.value.pullRequest.number !== controller.selected
            ) {
              invalidateAuthority({
                kind: 'invalid_request',
                message: 'The repository or selected pull request changed during the read.',
                retryAt: null,
              });
              return;
            }
            patch({ loadingDetail: false, snapshot: snapshot.value });
          }
        }
      } catch {
        error = safeError;
        if (currentRefresh()) {
          withhold(error);
          ownedDetail = controller.detail;
        }
      } finally {
        if (valid() && !document.hidden) {
          if (currentRefresh()) {
            finishStep(null, error !== null);
            progress = {
              ...progress,
              endedAt: new Date().toISOString(),
              error: error?.message ?? null,
            };
            publish();
            failures = error ? failures + 1 : 0;
            if (ownedDetail === controller.detail) controller.error = error;
            update({
              loading: false,
              ...(ownedDetail === controller.detail ? { error, loadingDetail: false } : {}),
            });
          }
          timer = setTimeout(
            () => void refresh(),
            refreshAgain ? 0 : nextPollDelay(controller.error, failures, Date.now())
          );
          refreshAgain = false;
        }
      }
    }
    refreshRef.current = refresh;
    const visibility = () => {
      clearTimeout(timer);
      if (document.hidden) {
        controller.generation++;
        controller.detail++;
        cancelBoard();
        update({ loading: false, loadingDetail: false, refreshProgress: null });
      } else void refresh();
    };
    document.addEventListener('visibilitychange', visibility);
    void refresh('startup');
    return () => {
      stopped = true;
      controller.generation++;
      controller.detail++;
      cancelBoard();
      cancelBoardRef.current = () => undefined;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
      refreshRef.current = () => Promise.resolve();
    };
  }, [active, contextId, currentEpoch, invalidateAuthority, projectId, scope, withhold]);

  const select = useCallback(
    async (pullRequest: PullRequestSummary) => {
      const controller = control.current;
      if (
        controller.scope !== scope ||
        !active ||
        controller.consentBusy ||
        controller.repositoryKey !== repoKey(pullRequest.repository) ||
        (controller.error?.retryAt && Date.parse(controller.error.retryAt) > Date.now())
      )
        return;
      controller.selected = pullRequest.number;
      const detail = ++controller.detail;
      setSelectedNumber(pullRequest.number);
      setState((value) => ({ ...value, snapshot: null, loadingDetail: true, error: null }));
      try {
        const result = await api.prMonitor.get({
          contextId,
          projectId,
          number: pullRequest.number,
        });
        if (control.current !== controller || detail !== controller.detail || !currentEpoch())
          return;
        if (!result.ok) {
          withhold(result.error);
          return;
        }
        if (
          repoKey(result.value.pullRequest.repository) !== controller.repositoryKey ||
          result.value.pullRequest.number !== pullRequest.number
        ) {
          invalidateAuthority({
            kind: 'invalid_request',
            message: 'The repository changed during the read.',
            retryAt: null,
          });
          return;
        }
        controller.error = null;
        setState((value) => ({
          ...value,
          loadingDetail: false,
          snapshot: result.value,
          error: null,
        }));
      } catch {
        if (control.current === controller && detail === controller.detail && currentEpoch())
          withhold(safeError);
      }
    },
    [active, contextId, currentEpoch, invalidateAuthority, projectId, scope, withhold]
  );

  async function consent(enabled: boolean) {
    const controller = control.current;
    if (controller.scope !== scope || controller.consentBusy) return;
    controller.consentBusy = true;
    controller.includeDeployments = false;
    controller.includeLocalSessions = false;
    controller.generation++;
    cancelBoardRef.current();
    controller.detail++;
    controller.loadedPages = 1;
    setState((value) => ({
      ...value,
      loading: true,
      loadingDetail: false,
      includeDeployments: false,
      includeLocalSessions: false,
      refreshProgress: null,
      board: null,
      items: [],
      nextPage: null,
      snapshot: null,
    }));
    try {
      const result = await api.prMonitor[enabled ? 'connect' : 'disconnect'](request);
      if (control.current !== controller || !currentEpoch()) return;
      controller.consentBusy = false;
      controller.repositoryKey =
        result.ok && result.value.connected ? repoKey(result.value.repository) : null;
      setState((value) => ({
        ...value,
        loading: false,
        repository: result.ok ? result.value : value.repository,
        items: [],
        board: null,
        nextPage: null,
        snapshot: null,
        error: result.ok ? null : result.error,
      }));
      controller.selected = undefined;
      controller.detail++;
      controller.error = result.ok ? null : result.error;
      setSelectedNumber(undefined);
      if (result.ok && enabled) void refreshRef.current();
    } catch {
      controller.consentBusy = false;
      if (control.current === controller && currentEpoch())
        setState((value) => ({ ...value, loading: false, error: safeError }));
    }
  }

  function setIncludeDeployments(enabled: boolean) {
    const controller = control.current;
    if (
      !active ||
      !currentEpoch() ||
      controller.scope !== scope ||
      controller.consentBusy ||
      !current.repository?.connected ||
      controller.repositoryKey !== repoKey(current.repository.repository) ||
      controller.includeDeployments === enabled
    )
      return;
    controller.includeDeployments = enabled;
    // Invalidate an in-flight board response before changing the admitted source set.
    controller.generation++;
    cancelBoardRef.current();
    setState((value) => ({
      ...value,
      includeDeployments: enabled,
      board: null,
      loading: false,
      refreshProgress: null,
    }));
    void refreshRef.current();
  }

  function setIncludeLocalSessions(enabled: boolean) {
    const controller = control.current;
    if (
      !active ||
      !currentEpoch() ||
      controller.scope !== scope ||
      controller.consentBusy ||
      !current.repository?.connected ||
      controller.repositoryKey !== repoKey(current.repository.repository) ||
      controller.includeLocalSessions === enabled
    )
      return;
    controller.includeLocalSessions = enabled;
    controller.generation++;
    cancelBoardRef.current();
    setState((value) => ({
      ...value,
      includeLocalSessions: enabled,
      board: null,
      loading: false,
      refreshProgress: null,
    }));
    void refreshRef.current();
  }

  async function configureProduction(configuration: ProductionTargetConfig | null) {
    const controller = control.current;
    if (
      !active ||
      !currentEpoch() ||
      controller.scope !== scope ||
      controller.consentBusy ||
      !current.repository?.connected ||
      controller.repositoryKey !== repoKey(current.repository.repository)
    )
      return;
    controller.consentBusy = true;
    controller.generation++;
    cancelBoardRef.current();
    controller.detail++;
    setState((value) => ({
      ...value,
      board: null,
      loading: true,
      loadingDetail: false,
      refreshProgress: null,
    }));
    try {
      const result = await api.prMonitor.configureProduction({ ...request, configuration });
      if (control.current !== controller || !currentEpoch()) return;
      if (result.ok) {
        setState((value) => ({ ...value, repository: result.value, error: null }));
      } else if (!invalidateAuthority(result.error)) {
        setState((value) => ({ ...value, error: result.error }));
      }
    } catch {
      if (control.current === controller && currentEpoch())
        setState((value) => ({ ...value, error: safeError }));
    } finally {
      controller.consentBusy = false;
      if (control.current === controller && currentEpoch()) {
        setState((value) => ({ ...value, loading: false }));
        void refreshRef.current();
      }
    }
  }

  async function loadMore() {
    if (
      !active ||
      !current.nextPage ||
      current.loading ||
      (control.current.error?.retryAt && Date.parse(control.current.error.retryAt) > Date.now())
    )
      return;
    const controller = control.current;
    const generation = controller.generation;
    const page = current.nextPage;
    setState((value) => ({ ...value, loading: true }));
    try {
      const result = await api.prMonitor.list({ ...request, page });
      if (control.current !== controller || generation !== controller.generation || !currentEpoch())
        return;
      if (!result.ok) {
        withhold(result.error);
        return;
      }
      if (
        result.value.items.some((item) => repoKey(item.repository) !== controller.repositoryKey)
      ) {
        invalidateAuthority({
          kind: 'invalid_request',
          message: 'The repository changed during the read.',
          retryAt: null,
        });
        return;
      }
      controller.loadedPages = page;
      controller.error = null;
      setState((value) => ({
        ...value,
        loading: false,
        error: null,
        nextPage: result.value.nextPage,
        items: [
          ...new Map(
            [...value.items, ...result.value.items].map((item) => [item.number, item])
          ).values(),
        ],
      }));
    } catch {
      if (control.current === controller && generation === controller.generation && currentEpoch())
        withhold(safeError);
    }
  }

  return {
    ...current,
    selectedNumber: state.scope === scope ? selectedNumber : undefined,
    select,
    setIncludeDeployments,
    setIncludeLocalSessions,
    configureProduction,
    observeProjection,
    loadMore,
    connect: () => consent(true),
    disconnect: () => consent(false),
    refresh: () => refreshRef.current('button'),
    connectionChanged: invalidatePrMonitorAuthority,
  };
}
