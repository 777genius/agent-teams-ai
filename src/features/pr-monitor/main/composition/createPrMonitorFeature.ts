import {
  isLoginRequest,
  isMonitorRequest,
  isProjectRequest,
  monitorFailure,
  parseProductionTarget,
} from '../../contracts';
import { createProjectMonitor } from '../../core/application/projectMonitor';
import { observeProductionTarget } from '../adapters/output/productionTarget';
import { projectRepositories } from '../adapters/output/projectRepositories';
import { githubCredentialStore } from '../infrastructure/githubCredentialStore';
import { githubLoginConfiguration } from '../infrastructure/githubLoginConfiguration';

import { createGitHubAccounts } from './githubAccounts';
import { createGitHubReaders } from './githubReaders';

import type { MonitorResponse, MonitorResult, RepositoryStatus } from '../../contracts';
import type { ReadOnlyMonitorRuntime } from '../adapters/output/localProcesses';
import type { ProjectContext } from '../adapters/output/projectRepositories';

export interface PrMonitorFeature {
  read(request: unknown, callerSignal?: AbortSignal): Promise<MonitorResponse>;
  login(request: unknown): Promise<import('../../contracts').LoginResponse>;
  configureProduction(request: unknown): Promise<MonitorResult<RepositoryStatus>>;
  consent(request: unknown, enabled: boolean): Promise<MonitorResult<RepositoryStatus>>;
  reset(): void;
  dispose(): void;
}

export function createPrMonitorFeature(
  getContext: () => ProjectContext,
  options: {
    vault: Parameters<typeof githubCredentialStore>[0];
    runtime?: ReadOnlyMonitorRuntime;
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
  const feature = createProjectMonitor({
    projects,
    observeProduction: observeProductionTarget,
    connectAccount: accounts.connect,
    login: {
      available: accounts.flow.configured,
      permissionNotice: accounts.flow.permissionNotice,
      installationUrl: accounts.flow.installationUrl,
    },
  });
  let loginOwner: { scope: object; projectId: string; attemptId: string } | null = null;
  let loginGeneration: object = {};
  const reset = () => {
    loginGeneration = {};
    loginOwner = null;
    accounts.flow.cancel();
    feature.reset();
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
      const result = await projects.resolve(request);
      if (!result.ok) return result;
      const scope = result.value.scope;
      if (projects.currentScope() !== scope)
        return monitorFailure('aborted', 'The project context changed.');
      try {
        if (request.operation === 'sign-out') {
          reset();
          await accounts.signOut();
          return { ok: true, value: null };
        }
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
        if (
          !loginOwner ||
          loginOwner.scope !== scope ||
          loginOwner.projectId !== request.projectId ||
          loginOwner.attemptId !== request.attemptId
        )
          return monitorFailure('aborted', 'This GitHub sign-in is no longer active.');
        if (request.operation === 'cancel') {
          reset();
          return { ok: true, value: null };
        }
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
