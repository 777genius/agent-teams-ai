import {
  isLoginRequest,
  isMonitorRequest,
  isProjectionObservation,
  isProjectRequest,
  monitorFailure,
  parseProductionTarget,
} from '../../contracts';
import { createProjectMonitor } from '../../core/application/projectMonitor';
import { observeProductionTarget } from '../adapters/output/productionTarget';
import { projectRepositories } from '../adapters/output/projectRepositories';
import { createBoardHistoryFactory } from '../infrastructure/boardHistoryStore';
import { githubCredentialStore } from '../infrastructure/githubCredentialStore';
import { githubLoginConfiguration } from '../infrastructure/githubLoginConfiguration';

import { createGitHubAccounts } from './githubAccounts';
import { createGitHubReaders } from './githubReaders';
import { createAccuracyFactory } from './observedAccuracy';

import type { MonitorResponse, MonitorResult, RepositoryStatus } from '../../contracts';
import type { ReadOnlyMonitorRuntime } from '../adapters/output/localProcesses';
import type { ProjectContext } from '../adapters/output/projectRepositories';

export interface PrMonitorFeature {
  read(request: unknown, callerSignal?: AbortSignal): Promise<MonitorResponse>;
  login(request: unknown): Promise<import('../../contracts').LoginResponse>;
  configureProduction(request: unknown): Promise<MonitorResult<RepositoryStatus>>;
  observeProjection(
    request: unknown
  ): Promise<MonitorResult<import('@pr-monitor/core').InflightAccuracy | null>>;
  consent(request: unknown, enabled: boolean): Promise<MonitorResult<RepositoryStatus>>;
  reset(): void;
  dispose(): void;
}

export function createPrMonitorFeature(
  getContext: () => ProjectContext,
  options: {
    vault: Parameters<typeof githubCredentialStore>[0];
    runtime?: ReadOnlyMonitorRuntime;
    accuracyPath?: string;
    historyPath?: string;
    configuration?:
      | import('../../core/application/deviceAuthorization').GitHubLoginConfiguration
      | null;
    issuer?: import('../../core/application/deviceAuthorization').DeviceIssuer;
  }
): PrMonitorFeature {
  const readers = createGitHubReaders();
  const projects = projectRepositories(getContext, { runtime: options.runtime });
  const accounts = createGitHubAccounts({
    readers,
    store: githubCredentialStore(options.vault),
    configuration:
      options.configuration === undefined ? githubLoginConfiguration() : options.configuration,
    issuer: options.issuer,
  });
  const history = options.historyPath ? createBoardHistoryFactory(options.historyPath) : undefined;
  const feature = createProjectMonitor({
    projects,
    observeProduction: observeProductionTarget,
    connectAccount: accounts.connect,
    ...(options.accuracyPath
      ? { createAccuracy: createAccuracyFactory(options.accuracyPath) }
      : {}),
    ...(history ? { createHistory: history } : {}),
    login: {
      available: accounts.flow.configured,
      permissionNotice: accounts.flow.permissionNotice,
      installationUrl: accounts.flow.installationUrl,
    },
  });
  let loginOwner: { scope: object; projectId: string; attemptId: string } | null = null;
  let loginGeneration: object = {};
  const reset = (forgetAccuracy = false) => {
    loginGeneration = {};
    loginOwner = null;
    accounts.flow.cancel();
    feature.reset(forgetAccuracy);
  };
  const unavailable = () => monitorFailure('unknown', 'Could not load pull requests. Try again.');
  return {
    async read(request, callerSignal) {
      if (!isMonitorRequest(request))
        return monitorFailure('invalid_request', 'Invalid pull request selection.');
      try {
        if (request.operation === 'describe') return await feature.describe(request);
        const deadline = AbortSignal.timeout(request.operation === 'board' ? 30_000 : 45_000);
        const signal = callerSignal ? AbortSignal.any([callerSignal, deadline]) : deadline;
        if (request.operation === 'list') return await feature.list(request, signal);
        if (request.operation === 'get') return await feature.get(request, signal);
        return await feature.board(request, signal);
      } catch {
        return callerSignal?.aborted
          ? monitorFailure('aborted', 'Board refresh cancelled.')
          : unavailable();
      }
    },
    async login(request) {
      if (!isLoginRequest(request))
        return monitorFailure('invalid_request', 'Invalid GitHub sign-in request.');
      try {
        const scope = projects.currentScope();
        const ownsAttempt = (attemptId: string) =>
          loginOwner?.scope === scope &&
          loginOwner.projectId === request.projectId &&
          loginOwner.attemptId === attemptId;
        if (request.operation === 'sign-out' || request.operation === 'cancel') {
          const context = getContext();
          if (request.contextId !== context.id || context.getDetailReadSource() !== scope)
            return monitorFailure('aborted', 'The project context changed.');
          if (context.type !== 'local')
            return monitorFailure(
              'unsupported',
              'Pull Requests uses the local GitHub account. Select a local project.'
            );
          // Revocation depends on native ownership, not a reachable worktree or origin.
          if (request.operation === 'sign-out') {
            reset(true);
            const revocations = await Promise.allSettled([
              history?.forgetAll(),
              accounts.signOut(),
            ]);
            if (revocations.some((result) => result.status === 'rejected')) return unavailable();
          } else {
            if (!ownsAttempt(request.attemptId))
              return monitorFailure('aborted', 'This GitHub sign-in is no longer active.');
            reset();
          }
          return { ok: true, value: null };
        }
        const resolvingGeneration = loginGeneration;
        const resolution = await projects.resolve(request);
        if (loginGeneration !== resolvingGeneration || projects.currentScope() !== scope)
          return monitorFailure('aborted', 'The project context changed.');
        if (!resolution.ok) return resolution;
        if (resolution.value.scope !== scope)
          return monitorFailure('aborted', 'The project context changed.');
        if (request.operation === 'begin') {
          reset();
          const generation = loginGeneration;
          const result = await accounts.beginLogin();
          if (loginGeneration !== generation || projects.currentScope() !== scope) {
            if (loginGeneration === generation) reset();
            return monitorFailure('aborted', 'The project context changed.');
          }
          if (result.ok)
            loginOwner = { scope, projectId: request.projectId, attemptId: result.value.attemptId };
          return result;
        }
        if (!ownsAttempt(request.attemptId))
          return monitorFailure('aborted', 'This GitHub sign-in is no longer active.');
        const owner = loginOwner;
        const result = await accounts.flow.poll(request.attemptId);
        if (loginOwner !== owner || projects.currentScope() !== scope)
          return monitorFailure('aborted', 'This GitHub sign-in view is no longer active.');
        if (result.ok && result.value.status === 'connected') {
          loginOwner = null;
          const connection = await feature.connect(request);
          if (!connection.ok) return connection;
        }
        return result;
      } catch {
        return unavailable();
      }
    },
    async observeProjection(request) {
      if (!isProjectRequest(request) || !isProjectionObservation(request))
        return monitorFailure('invalid_request', 'Invalid displayed board generation.');
      try {
        return await feature.observeProjection(request, AbortSignal.timeout(15_000));
      } catch {
        return unavailable();
      }
    },
    async configureProduction(request) {
      if (!isProjectRequest(request))
        return monitorFailure('invalid_request', 'Invalid project selection.');
      const configuration = parseProductionTarget(
        (request as unknown as Record<string, unknown>).configuration
      );
      if (configuration === undefined)
        return monitorFailure('invalid_request', 'Invalid production target settings.');
      try {
        return await feature.configureProduction(request, configuration);
      } catch {
        return unavailable();
      }
    },
    async consent(request, enabled) {
      if (!isProjectRequest(request))
        return monitorFailure('invalid_request', 'Invalid project selection.');
      try {
        return enabled ? await feature.connect(request) : await feature.disconnect(request);
      } catch {
        return unavailable();
      }
    },
    reset,
    dispose() {
      reset();
      accounts.dispose();
      readers.dispose();
    },
  };
}
