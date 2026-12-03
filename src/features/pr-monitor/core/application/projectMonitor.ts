import { monitorFailure, summarizeProductionTarget } from '../../contracts';

import type {
  MonitorError,
  MonitorResult,
  ObservedBoardSnapshot,
  ProductionTargetConfig,
  ProjectionObservation,
  ProjectRequest,
  RepositoryStatus,
} from '../../contracts';
import type { AccuracyAccess, AccuracySession } from './observedAccuracy';
import type {
  InflightAccuracy,
  PullRequestPage,
  PullRequestReaderWithBoard,
  PullRequestSnapshot,
  RepositoryBoardLocalProcessObservation,
  RepositoryBoardProductionObservation,
  RepositoryBoardSessionActivity,
  RepositoryBoardSnapshot,
  RepositoryBoardWorktreeObservation,
  RepositoryKey,
} from '@pr-monitor/core';

export interface ProjectRepositorySource {
  resolve(
    request: ProjectRequest
  ): Promise<MonitorResult<{ repository: RepositoryKey; scope: object }>>;
  currentScope(): object;
  observeSessions?(
    request: ProjectRequest,
    localWorktrees: readonly RepositoryBoardWorktreeObservation[],
    signal: AbortSignal
  ): Promise<{
    sessions: readonly RepositoryBoardSessionActivity[];
    processes: readonly RepositoryBoardLocalProcessObservation[];
    sessionCoverage: 'complete' | 'partial' | 'unavailable';
    processCoverage: 'complete' | 'partial' | 'unavailable';
  }>;
  observeWorktrees?(
    request: ProjectRequest,
    repository: RepositoryKey,
    signal: AbortSignal,
    defaultBranch?: string | null,
    expectedBases?: readonly { branch: string; sha: string }[]
  ): Promise<{
    worktrees: readonly RepositoryBoardWorktreeObservation[];
    coverage: 'complete' | 'partial' | 'unavailable';
  }>;
  observeWorktree?(
    request: ProjectRequest,
    repository: RepositoryKey,
    signal: AbortSignal,
    defaultBranch?: string | null,
    expectedBases?: readonly { branch: string; sha: string }[]
  ): Promise<RepositoryBoardWorktreeObservation | null>;
}
export interface MonitorAccount {
  readonly kind: 'cli' | 'device';
  readonly accountId?: string;
  readRepositoryIdentity(
    repository: RepositoryKey,
    signal: AbortSignal
  ): Promise<MonitorResult<string>>;
  createReader(
    repository: RepositoryKey,
    expectedRepositoryId: string,
    history?: BoardHistoryReader
  ): PullRequestReaderWithBoard | Promise<PullRequestReaderWithBoard>;
  isCurrent(signal: AbortSignal): Promise<boolean>;
}
export interface BoardHistoryScope {
  readonly repositoryId: string;
  readonly policyKey: string;
}
export interface BoardHistoryReader {
  load(scope: BoardHistoryScope, signal?: AbortSignal): Promise<unknown | null>;
  stage(scope: BoardHistoryScope, checkpoint: unknown, signal?: AbortSignal): Promise<void>;
}
export interface BoardHistorySession {
  readonly reader: BoardHistoryReader;
  commit(access: AccuracyAccess): Promise<boolean>;
  invalidate(): void;
  forget(): Promise<void>;
}
export interface ProjectMonitorDependencies {
  readonly projects: ProjectRepositorySource;
  readonly connectAccount: (signal: AbortSignal) => Promise<MonitorResult<MonitorAccount>>;
  readonly login?: RepositoryStatus['login'];
  readonly createAccuracy?: (request: ProjectRequest, account: MonitorAccount) => AccuracySession;
  readonly createHistory?: (
    request: ProjectRequest,
    account: MonitorAccount,
    repositoryId: string,
    access: AccuracyAccess
  ) => BoardHistorySession;
  readonly observeProduction?: (
    config: ProductionTargetConfig,
    board: RepositoryBoardSnapshot,
    signal: AbortSignal
  ) => Promise<RepositoryBoardProductionObservation | null>;
}

/** Host policy only: project membership and explicit use of a native GitHub account. */
export function createProjectMonitor(deps: ProjectMonitorDependencies) {
  interface Lease {
    readonly abort: AbortController;
    readonly account: MonitorAccount;
    readonly projectKey: string;
    readonly repositoryId: string;
    identityCooldown?: MonitorError;
    reader?: Promise<PullRequestReaderWithBoard>;
    production: ProductionTargetConfig | null;
    sourceAbort: AbortController;
    productionIntent?: object;
    accuracy?: AccuracySession;
    history?: BoardHistorySession;
  }
  const grants = new Map<string, Lease>();
  const pendingConnections = new Map<string, AbortController>();
  let grantedScope: object | undefined;
  const reset = (forgetAccuracy = false) => {
    for (const connection of pendingConnections.values()) connection.abort();
    pendingConnections.clear();
    for (const lease of grants.values()) {
      lease.abort.abort();
      lease.accuracy?.invalidate();
      lease.history?.invalidate();
      if (forgetAccuracy) void lease.accuracy?.forget(lease.repositoryId).catch(() => undefined);
      if (forgetAccuracy) void lease.history?.forget().catch(() => undefined);
    }
    grants.clear();
    grantedScope = undefined;
  };
  const projectKey = (request: ProjectRequest) =>
    JSON.stringify([request.contextId, request.projectId]);
  const key = (request: ProjectRequest, repository: RepositoryKey): string =>
    JSON.stringify([
      request.contextId,
      request.projectId,
      repository.owner.toLowerCase(),
      repository.repo.toLowerCase(),
    ]);
  const activeGrant = (request: ProjectRequest) =>
    [...grants.values()].find((lease) => lease.projectKey === projectKey(request));
  const retireProject = (request: ProjectRequest, keep?: string, forgetAccuracy = false) => {
    for (const [existingKey, lease] of grants) {
      if (lease.projectKey === projectKey(request) && existingKey !== keep) {
        lease.abort.abort();
        lease.accuracy?.invalidate();
        lease.history?.invalidate();
        if (forgetAccuracy) void lease.accuracy?.forget(lease.repositoryId).catch(() => undefined);
        if (forgetAccuracy) void lease.history?.forget().catch(() => undefined);
        grants.delete(existingKey);
      }
    }
  };
  const changed = () =>
    monitorFailure('invalid_request', 'The project context changed. Open Pull Requests again.');
  const retireLease = (repoKey: string, lease: Lease, forgetAccuracy = false) => {
    if (grants.get(repoKey) !== lease) return;
    lease.abort.abort();
    lease.accuracy?.invalidate();
    lease.history?.invalidate();
    if (forgetAccuracy) void lease.accuracy?.forget(lease.repositoryId).catch(() => undefined);
    if (forgetAccuracy) void lease.history?.forget().catch(() => undefined);
    grants.delete(repoKey);
  };
  const retireAccess = (repoKey: string, lease: Lease) => {
    retireLease(repoKey, lease);
    void lease.history?.forget().catch(() => undefined);
  };
  const repositoryChanged = (repoKey: string, lease: Lease) => {
    retireLease(repoKey, lease, true);
    return monitorFailure(
      'invalid_request',
      'The GitHub repository identity changed. Connect GitHub again.'
    );
  };

  function currentScope() {
    const scope = deps.projects.currentScope();
    if (grantedScope !== scope) {
      reset();
      grantedScope = scope;
    }
    return scope;
  }

  async function repository(request: ProjectRequest) {
    const scope = currentScope();
    const originalGrant = activeGrant(request);
    const result = await deps.projects.resolve(request);
    // A resolution from an obsolete grant must not retire or authorize its replacement.
    if (
      deps.projects.currentScope() !== scope ||
      activeGrant(request) !== originalGrant ||
      (result.ok && result.value.scope !== scope)
    )
      return changed();
    if (result.ok) retireProject(request, key(request, result.value.repository));
    else if (result.error.kind === 'unsupported' || result.error.kind === 'invalid_request')
      retireProject(request);
    return result;
  }

  function status(
    request: ProjectRequest,
    repository: RepositoryKey
  ): MonitorResult<RepositoryStatus> {
    const lease = grants.get(key(request, repository));
    return {
      ok: true,
      value: {
        repository,
        connected: lease !== undefined,
        accountKind: lease?.account.kind,
        login: deps.login,
        ...(lease?.production
          ? { productionTarget: summarizeProductionTarget(lease.production) }
          : {}),
      },
    };
  }

  async function describe(request: ProjectRequest): Promise<MonitorResult<RepositoryStatus>> {
    const result = await repository(request);
    return result.ok ? status(request, result.value.repository) : result;
  }

  async function consent(
    request: ProjectRequest,
    enabled: boolean
  ): Promise<MonitorResult<RepositoryStatus>> {
    const scope = currentScope();
    const intentKey = JSON.stringify([request.contextId, request.projectId]);
    const connection = new AbortController();
    pendingConnections.get(intentKey)?.abort();
    pendingConnections.set(intentKey, connection);
    // Revocation must not depend on a working filesystem or a still-resolvable origin.
    if (!enabled) retireProject(request, undefined, true);
    const connectSignal = AbortSignal.any([connection.signal, AbortSignal.timeout(30_000)]);
    const current = () =>
      deps.projects.currentScope() === scope &&
      grantedScope === scope &&
      pendingConnections.get(intentKey) === connection &&
      !connectSignal.aborted;
    try {
      const result = await repository(request);
      if (!current()) return changed();
      if (!result.ok) return result;
      const repoKey = key(request, result.value.repository);
      const previous = grants.get(repoKey);
      if (previous) retireLease(repoKey, previous);
      if (enabled) {
        const connected = await deps.connectAccount(connectSignal);
        if (!current()) return changed();
        if (!connected.ok) return connected;
        const identity = await connected.value.readRepositoryIdentity(
          result.value.repository,
          connectSignal
        );
        if (!current()) return changed();
        if (!identity.ok) return identity;
        if (!identity.value || identity.value.length > 256)
          return monitorFailure('unknown', 'The GitHub repository identity could not be verified.');
        if (previous && previous.repositoryId !== identity.value) {
          void previous.accuracy?.forget(previous.repositoryId).catch(() => undefined);
          void previous.history?.forget().catch(() => undefined);
        }
        const verified = await repository(request);
        if (!current() || !verified.ok || key(request, verified.value.repository) !== repoKey)
          return changed();
        const lease: Lease = {
          abort: new AbortController(),
          account: connected.value,
          projectKey: projectKey(request),
          repositoryId: identity.value,
          production: null,
          sourceAbort: new AbortController(),
          ...(deps.createAccuracy && connected.value.accountId
            ? { accuracy: deps.createAccuracy(request, connected.value) }
            : {}),
        };
        if (deps.createHistory && connected.value.accountId)
          lease.history = deps.createHistory(request, connected.value, identity.value, {
            signal: lease.abort.signal,
            current: () => deps.projects.currentScope() === scope && grants.get(repoKey) === lease,
          });
        grants.set(repoKey, lease);
      }
      return status(request, result.value.repository);
    } finally {
      connection.abort();
      if (pendingConnections.get(intentKey) === connection) pendingConnections.delete(intentKey);
    }
  }

  async function configureProduction(
    request: ProjectRequest,
    configuration: ProductionTargetConfig | null
  ): Promise<MonitorResult<RepositoryStatus>> {
    const scope = currentScope();
    const active = [...grants].find(([, lease]) => lease.projectKey === projectKey(request));
    if (!active)
      return monitorFailure(
        'consent_required',
        'Connect GitHub before configuring production evidence.'
      );
    const [repoKey, lease] = active;
    const intent = {};
    lease.productionIntent = intent;
    // Retire previous sources before filesystem revalidation.
    lease.sourceAbort.abort();
    lease.accuracy?.invalidate();
    lease.history?.invalidate();
    lease.sourceAbort = new AbortController();
    lease.production = null;
    const result = await read<RepositoryKey>(
      request,
      AbortSignal.timeout(30_000),
      async (_reader, repository, _signal, currentLease) =>
        currentLease === lease ? { ok: true, value: repository } : changed()
    );
    if (
      deps.projects.currentScope() !== scope ||
      grants.get(repoKey) !== lease ||
      lease.productionIntent !== intent ||
      lease.abort.signal.aborted
    )
      return changed();
    if (!result.ok) return result;
    lease.sourceAbort.abort();
    lease.sourceAbort = new AbortController();
    lease.production = configuration;
    return status(request, result.value);
  }

  function accessLost(response: MonitorResult<unknown>): boolean {
    if (!response.ok)
      return ['unauthorized', 'forbidden', 'not_found'].includes(response.error.kind);
    const value = response.value;
    return Boolean(
      value &&
      typeof value === 'object' &&
      'issues' in value &&
      Array.isArray(value.issues) &&
      value.issues.some(
        (issue: { code?: string }) => issue.code === 'unauthorized' || issue.code === 'forbidden'
      )
    );
  }

  async function read<T>(
    request: ProjectRequest,
    signal: AbortSignal | undefined,
    operation: (
      reader: PullRequestReaderWithBoard,
      repo: RepositoryKey,
      signal: AbortSignal,
      lease: Lease
    ) => Promise<MonitorResult<T>>,
    finalize?: (value: T, lease: Lease, current: () => boolean, signal: AbortSignal) => Promise<T>
  ): Promise<MonitorResult<T>> {
    currentScope();
    const originalGrant = activeGrant(request);
    const originalSource = originalGrant?.sourceAbort;
    const result = await repository(request);
    if (!result.ok) return result;
    const { scope, repository: repo } = result.value;
    const repoKey = key(request, repo);
    const lease = grants.get(repoKey);
    if (!lease)
      return monitorFailure(
        'consent_required',
        'Choose Connect GitHub to read pull requests for this repository.'
      );
    if (lease !== originalGrant) return changed();
    if (lease.sourceAbort !== originalSource)
      return monitorFailure('aborted', 'The board source configuration changed.');
    const combined = AbortSignal.any([
      lease.abort.signal,
      lease.sourceAbort.signal,
      ...(signal ? [signal] : []),
    ]);
    const scopeCurrent = () =>
      deps.projects.currentScope() === scope && grants.get(repoKey) === lease;
    const current = () => scopeCurrent() && !combined.aborted;
    const cancelled = () =>
      scopeCurrent()
        ? monitorFailure(
            'aborted',
            'The pull request read was cancelled or exceeded its time budget.'
          )
        : changed();
    const cooldown = () => {
      const error = lease.identityCooldown;
      return error?.retryAt && Date.parse(error.retryAt) > Date.now()
        ? { ok: false as const, error }
        : null;
    };
    if (!current()) return cancelled();
    const initialCooldown = cooldown();
    if (initialCooldown) return initialCooldown;
    const initialAccount = await lease.account.isCurrent(combined).catch((error: unknown) => {
      if (combined.aborted) return false;
      throw error;
    });
    if (!current()) return cancelled();
    if (!initialAccount) {
      retireAccess(repoKey, lease);
      return monitorFailure(
        'sign_in_required',
        'The GitHub account changed or expired. Connect GitHub again.'
      );
    }
    lease.reader ??= Promise.resolve(
      lease.history
        ? lease.account.createReader(repo, lease.repositoryId, lease.history.reader)
        : lease.account.createReader(repo, lease.repositoryId)
    );
    const reader = await lease.reader;
    if (!current()) return cancelled();
    const beforeOperation = cooldown();
    if (beforeOperation) return beforeOperation;
    let response: MonitorResult<T>;
    try {
      response = await operation(reader, repo, combined, lease);
    } catch (error) {
      if (!current()) return cancelled();
      throw error;
    }
    if (!current()) return cancelled();
    if (!response.ok && response.error.kind === 'invalid_request')
      return repositoryChanged(repoKey, lease);
    if (response.ok && !accessLost(response)) {
      const beforeIdentity = cooldown();
      if (beforeIdentity) return beforeIdentity;
      const identity = await lease.account.readRepositoryIdentity(repo, combined);
      // Late probes cannot retire a new consent attempt, even for the same slug.
      if (!current()) return cancelled();
      if (!identity.ok) {
        if (identity.error.kind === 'invalid_request') return repositoryChanged(repoKey, lease);
        if (accessLost(identity)) {
          retireAccess(repoKey, lease);
          return monitorFailure('sign_in_required', 'GitHub access changed. Connect GitHub again.');
        }
        if (identity.error.kind === 'rate_limited') {
          const previousDeadline = Date.parse(lease.identityCooldown?.retryAt ?? '');
          const nextDeadline = Date.parse(identity.error.retryAt ?? '');
          if (!Number.isFinite(previousDeadline) || nextDeadline > previousDeadline)
            lease.identityCooldown = identity.error;
        }
        return cooldown() ?? identity;
      }
      if (identity.value !== lease.repositoryId) return repositoryChanged(repoKey, lease);
      // A successful older probe cannot erase a concurrent provider cooldown.
      const afterIdentity = cooldown();
      if (afterIdentity) return afterIdentity;
      lease.identityCooldown = undefined;
    }
    const finalAccount = accessLost(response)
      ? false
      : await lease.account.isCurrent(combined).catch((error: unknown) => {
          if (combined.aborted) return false;
          throw error;
        });
    if (!current()) return cancelled();
    if (!finalAccount) {
      retireAccess(repoKey, lease);
      return monitorFailure(
        'sign_in_required',
        'GitHub access changed or expired. Check repository access, then connect GitHub again.'
      );
    }
    // Both immutable provider identity and the local project mapping must still be current.
    const verified = await repository(request);
    if (!current()) return cancelled();
    if (!verified.ok || key(request, verified.value.repository) !== repoKey) return changed();
    const beforePublication = cooldown();
    if (beforePublication) return beforePublication;
    if (response.ok && finalize) {
      const value = await finalize(response.value, lease, current, combined);
      if (!current()) return cancelled();
      return { ok: true, value };
    }
    return response;
  }

  return {
    describe,
    configureProduction,
    observeProjection: (
      request: ProjectionObservation,
      signal?: AbortSignal
    ): Promise<MonitorResult<InflightAccuracy | null>> =>
      read<InflightAccuracy | null>(
        request,
        signal,
        async () => ({ ok: true, value: null }),
        async (_value, lease, current, signal) =>
          lease.accuracy?.observe(request, { current, signal }) ?? null
      ),
    connect: (request: ProjectRequest) => consent(request, true),
    disconnect: (request: ProjectRequest) => consent(request, false),
    list: (
      request: ProjectRequest & { page?: number },
      signal?: AbortSignal
    ): Promise<MonitorResult<PullRequestPage>> =>
      read(request, signal, async (reader, repo, combined, lease) => {
        const result = await reader.list({
          repository: repo,
          page: request.page,
          signal: combined,
        });
        if (
          result.ok &&
          result.value.items.some((item) => item.repositoryId !== lease.repositoryId)
        )
          return monitorFailure('invalid_request', 'The GitHub repository identity changed.');
        return result;
      }),
    get: (
      request: ProjectRequest & { number: number },
      signal?: AbortSignal
    ): Promise<MonitorResult<PullRequestSnapshot>> =>
      read(request, signal, async (reader, repo, combined, lease) => {
        const result = await reader.get({
          pullRequest: { repository: repo, number: request.number },
          signal: combined,
        });
        if (
          result.ok &&
          !accessLost(result) &&
          result.value.pullRequest.repositoryId !== lease.repositoryId
        )
          return monitorFailure('invalid_request', 'The GitHub repository identity changed.');
        return result;
      }),
    board: (
      request: ProjectRequest & {
        windowStart: string;
        includeDeployments?: boolean;
        includeLocalSessions?: boolean;
      },
      signal?: AbortSignal
    ): Promise<MonitorResult<ObservedBoardSnapshot>> =>
      read<ObservedBoardSnapshot>(
        request,
        signal,
        async (reader, repo, combined, lease) => {
          if (!reader.repositoryBoard)
            return monitorFailure(
              'unsupported',
              'Repository-level GitHub board reads are not available in this host.'
            );
          const result = await reader.repositoryBoard({
            repository: repo,
            windowStart: request.windowStart,
            stageHistory: lease.production?.deployment
              ? { deployment: lease.production.deployment }
              : {},
            ...(request.includeDeployments === true || lease.production !== null
              ? { includeDeployments: true }
              : {}),
            signal: combined,
          });
          if (!result.ok || accessLost(result) || combined.aborted) return result;
          if (
            result.value.repositoryId !== lease.repositoryId ||
            key(request, result.value.repository) !== key(request, repo)
          )
            return monitorFailure('invalid_request', 'The GitHub repository identity changed.');
          const config = lease.production;
          const production =
            config && deps.observeProduction
              ? deps.observeProduction(config, result.value, combined).catch(() => null)
              : Promise.resolve(null);
          // Local evidence is admitted only under the same active grant and final account fence.
          const expectedBases = result.value.pullRequests.flatMap((pr) =>
            pr.state === 'open' &&
            pr.headRepositoryId === result.value.repositoryId &&
            pr.baseBranch === result.value.defaultBranch &&
            pr.baseSha
              ? [{ branch: pr.headBranch, sha: pr.baseSha }]
              : []
          );
          const localWorktreeResult = deps.projects.observeWorktrees
            ? await deps.projects
                .observeWorktrees(
                  request,
                  repo,
                  combined,
                  result.value.defaultBranch,
                  expectedBases
                )
                .catch(() => ({ worktrees: [], coverage: 'unavailable' as const }))
            : null;
          const fallbackLocalWorktree =
            !localWorktreeResult && deps.projects.observeWorktree
              ? await deps.projects
                  .observeWorktree(
                    request,
                    repo,
                    combined,
                    result.value.defaultBranch,
                    expectedBases
                  )
                  .catch(() => null)
              : null;
          const localWorktrees =
            localWorktreeResult?.worktrees ??
            (fallbackLocalWorktree ? [fallbackLocalWorktree] : []);
          const localWorktreesCoverage =
            localWorktreeResult?.coverage ??
            (fallbackLocalWorktree ? ('partial' as const) : ('unavailable' as const));
          const localWorktree =
            localWorktrees.find((item) => item.worktreeId === request.projectId) ??
            localWorktrees[0] ??
            null;
          const expectedHeads = result.value.pullRequests.flatMap((pr) =>
            pr.state === 'open' && pr.headRepositoryId === result.value.repositoryId
              ? [{ branch: pr.headBranch, sha: pr.headSha }]
              : []
          );
          const sessionWorktrees = localWorktrees.filter(
            (local) =>
              local.upstream !== null &&
              expectedHeads.some(
                (head) =>
                  head.branch === local.branch &&
                  local.upstream!.ref === `origin/${head.branch}` &&
                  local.upstream!.sha.toLowerCase() === head.sha.toLowerCase()
              )
          );
          let localSessionsResult:
            | {
                sessions: readonly RepositoryBoardSessionActivity[];
                processes: readonly RepositoryBoardLocalProcessObservation[];
                sessionCoverage: 'complete' | 'partial' | 'unavailable';
                processCoverage: 'complete' | 'partial' | 'unavailable';
              }
            | undefined;
          if (
            request.includeLocalSessions === true &&
            deps.projects.observeSessions &&
            sessionWorktrees.length > 0
          ) {
            localSessionsResult = await deps.projects
              .observeSessions(request, sessionWorktrees, combined)
              .catch(() => ({
                sessions: [],
                processes: [],
                sessionCoverage: 'unavailable' as const,
                processCoverage: 'unavailable' as const,
              }));
          }
          const observedProduction = await production;
          if (combined.aborted)
            return monitorFailure('aborted', 'The board source configuration changed.');
          return {
            ok: true,
            value: {
              ...result.value,
              githubObservedAt: result.value.githubObservedAt ?? result.value.generatedAt,
              generatedAt: new Date().toISOString(),
              coverage: {
                ...result.value.coverage,
                localWorktrees: localWorktreesCoverage,
                localSessions: localSessionsResult?.sessionCoverage ?? 'unavailable',
                localProcesses: localSessionsResult?.processCoverage ?? 'unavailable',
              },
              ...(localWorktree ? { localWorktree } : {}),
              ...(localWorktrees.length ? { localWorktrees } : {}),
              ...(localSessionsResult
                ? {
                    localSessions: localSessionsResult.sessions,
                    localProcesses: localSessionsResult.processes,
                  }
                : {}),
              ...(observedProduction ? { production: observedProduction } : {}),
            },
          };
        },
        async (board, lease, current, signal) => {
          const saved = await lease.history?.commit({ current, signal });
          if (!current() || signal.aborted) return board;
          const admitted =
            saved === false
              ? {
                  ...board,
                  issues: [
                    ...board.issues,
                    {
                      section: 'workflows' as const,
                      code: 'unknown' as const,
                      message: 'Historical continuity could not be saved.',
                      retryAt: null,
                    },
                  ],
                }
              : board;
          return (
            lease.accuracy?.publish(admitted, lease.production, { current, signal }) ?? admitted
          );
        }
      ),
    reset,
    dispose: reset,
  };
}
