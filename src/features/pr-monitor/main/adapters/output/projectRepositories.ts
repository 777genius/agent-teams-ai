import { gitIdentityResolver } from '@main/services/parsing/GitIdentityResolver';
import { parseGitHubRemote } from '@pr-monitor/github';

import { monitorFailure } from '../../../contracts';

import { observeRegisteredWorktree } from './worktreeObservation';
import { observeRegisteredSessions } from './sessionActivity';

import type { ProjectRepositorySource } from '../../../core/application/projectMonitor';
import type {
  PaginatedSessionsResult,
  RepositoryGroup,
  Session,
  SessionsPaginationOptions,
} from '@main/types';

export interface ProjectContext {
  readonly id: string;
  readonly type: 'local' | 'ssh';
  getDetailReadSource(): object;
  readonly projectScanner: {
    scanWithWorktreeGrouping(): Promise<RepositoryGroup[]>;
    resolveSessionPath?(projectId: string, sessionId: string): Promise<string | null>;
    listSessionsPaginated?(
      projectId: string,
      cursor: string | null,
      limit?: number,
      options?: SessionsPaginationOptions,
    ): Promise<PaginatedSessionsResult>;
  };
}

export function projectRepositories(getContext: () => ProjectContext): ProjectRepositorySource {
  return {
    currentScope: () => getContext().getDetailReadSource(),
    async observeWorktree(request, repository, signal, defaultBranch, expectedBases) {
      const context = getContext();
      const scope = context.getDetailReadSource();
      const current = () => !signal.aborted && getContext().getDetailReadSource() === scope;
      if (request.contextId !== context.id || context.type !== 'local' || !current()) return null;
      const groups = await context.projectScanner.scanWithWorktreeGrouping();
      if (!current()) return null;
      const worktrees = groups.flatMap((group) => group.worktrees).filter((item) => item.id === request.projectId);
      if (worktrees.length !== 1) return null;
      const observation = await observeRegisteredWorktree(worktrees[0]!, repository, signal, defaultBranch, expectedBases);
      return current() ? observation : null;
    },
    async observeSessions(request, local, signal) {
      const context = getContext();
      const scope = context.getDetailReadSource();
      const current = () => !signal.aborted && getContext().getDetailReadSource() === scope;
      const resolve = context.projectScanner.resolveSessionPath?.bind(context.projectScanner);
      if (!resolve || request.contextId !== context.id || context.type !== 'local' ||
          request.projectId !== local.worktreeId || !current()) return [];
      const groups = await context.projectScanner.scanWithWorktreeGrouping();
      if (!current()) return [];
      const matches = groups.flatMap((group) => group.worktrees).filter((item) => item.id === request.projectId);
      if (matches.length !== 1) return [];
      // Use the scanner's bounded, newest-first page and its freshness-aware isOngoing
      // metadata instead of treating an old unfinished transcript as a live process.
      const page = await context.projectScanner.listSessionsPaginated?.(
        request.projectId,
        null,
        4,
        { metadataLevel: 'deep', includeTotalCount: false, prefilterAll: false },
      );
      if (!current()) return [];
      const sessionMetadata: Pick<Session, 'id' | 'isOngoing' | 'model' | 'firstMessage' | 'contextConsumption'>[] | undefined =
        page?.sessions.map(({ id, isOngoing, model, firstMessage, contextConsumption }) => ({
          id, isOngoing, model, firstMessage, contextConsumption,
        }));
      const result = await observeRegisteredSessions({
        worktree: matches[0]!,
        branch: local.branch,
        resolveSessionPath: resolve,
        ...(sessionMetadata !== undefined ? { sessionMetadata } : {}),
        signal,
      });
      return current() ? result : [];
    },
    async resolve(request) {
      const context = getContext();
      const scope = context.getDetailReadSource();
      const current = () => getContext().getDetailReadSource() === scope;
      if (request.contextId !== context.id)
        return monitorFailure('invalid_request', 'The project context changed.');
      if (context.type !== 'local')
        return monitorFailure(
          'unsupported',
          'Pull Requests uses the local GitHub account. Select a local project.'
        );
      const groups = await context.projectScanner.scanWithWorktreeGrouping();
      if (!current()) return monitorFailure('invalid_request', 'The project context changed.');
      const matches = groups
        .flatMap((group) => group.worktrees)
        .filter((item) => item.id === request.projectId);
      // Authorization decisions must not reuse the discovery cache after origin changes.
      const identity = matches.length === 1
        ? await gitIdentityResolver.resolveIdentity(matches[0]!.path, { forceRefresh: true })
        : null;
      if (!current()) return monitorFailure('invalid_request', 'The project context changed.');
      const repository = identity?.remoteUrl ? parseGitHubRemote(identity.remoteUrl) : null;
      if (!repository)
        return monitorFailure('unsupported', 'Select a project with a github.com remote.');
      return { ok: true, value: { repository, scope } };
    },
  };
}
