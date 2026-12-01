import { gitIdentityResolver } from '@main/services/parsing/GitIdentityResolver';
import { parseGitHubRemote } from '@pr-monitor/github';

import { monitorFailure } from '../../../contracts';

import { observeLocalProcesses } from './localProcesses';
import { observeRegisteredSessions } from './sessionActivity';
import { observeRegisteredWorktree } from './worktreeObservation';

import type { ProjectRepositorySource } from '../../../core/application/projectMonitor';
import type { LocalProcessSource } from '../../infrastructure/localProcessTypes';
import type { ReadOnlyMonitorRuntime } from './localProcesses';
import type { RepositoryGroup, Session } from '@main/types';
import type { RepositoryBoardSessionActivity } from '@pr-monitor/core';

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
      options?: {
        metadataLevel?: 'light' | 'deep';
        includeTotalCount?: boolean;
        prefilterAll?: boolean;
      }
    ): Promise<{
      sessions: Pick<
        Session,
        'id' | 'isOngoing' | 'model' | 'firstMessage' | 'contextConsumption'
      >[];
      hasMore?: boolean;
      nextCursor?: string | null;
    }>;
  };
}

export function projectRepositories(
  getContext: () => ProjectContext,
  options: { runtime?: ReadOnlyMonitorRuntime; processSource?: LocalProcessSource } = {}
): ProjectRepositorySource {
  return {
    currentScope: () => getContext().getDetailReadSource(),
    async observeWorktrees(request, repository, signal, defaultBranch, expectedBases) {
      const context = getContext();
      const scope = context.getDetailReadSource();
      const unavailable = { worktrees: [], coverage: 'unavailable' as const };
      const current = () => !signal.aborted && getContext().getDetailReadSource() === scope;
      if (request.contextId !== context.id || context.type !== 'local' || !current())
        return unavailable;
      const groups = await context.projectScanner.scanWithWorktreeGrouping();
      if (!current()) return unavailable;
      const groupMatches = groups.filter((group) =>
        group.worktrees.some((item) => item.id === request.projectId)
      );
      if (groupMatches.length !== 1) return unavailable;
      const group = groupMatches[0]!;
      const candidates = [...group.worktrees]
        .sort((left, right) =>
          left.id === request.projectId ? -1 : right.id === request.projectId ? 1 : 0
        )
        .slice(0, 20);
      const observations = await Promise.all(
        candidates.map(async (item) => {
          try {
            return await observeRegisteredWorktree(
              item,
              repository,
              signal,
              defaultBranch,
              expectedBases
            );
          } catch {
            return null;
          }
        })
      );
      if (!current()) return unavailable;
      return {
        worktrees: observations.filter((item): item is NonNullable<typeof item> => item !== null),
        coverage:
          group.worktrees.length > candidates.length || observations.some((item) => item === null)
            ? ('partial' as const)
            : ('complete' as const),
      };
    },
    async observeWorktree(request, repository, signal, defaultBranch, expectedBases) {
      const context = getContext();
      const scope = context.getDetailReadSource();
      const current = () => !signal.aborted && getContext().getDetailReadSource() === scope;
      if (request.contextId !== context.id || context.type !== 'local' || !current()) return null;
      const groups = await context.projectScanner.scanWithWorktreeGrouping();
      if (!current()) return null;
      const worktrees = groups
        .flatMap((group) => group.worktrees)
        .filter((item) => item.id === request.projectId);
      if (worktrees.length !== 1) return null;
      const observation = await observeRegisteredWorktree(
        worktrees[0]!,
        repository,
        signal,
        defaultBranch,
        expectedBases
      );
      return current() ? observation : null;
    },
    async observeSessions(request, localWorktrees, signal) {
      const context = getContext();
      const scope = context.getDetailReadSource();
      const unavailable = {
        sessions: [],
        processes: [],
        sessionCoverage: 'unavailable' as const,
        processCoverage: 'unavailable' as const,
      };
      const current = () => !signal.aborted && getContext().getDetailReadSource() === scope;
      const resolve = context.projectScanner.resolveSessionPath?.bind(context.projectScanner);
      if (request.contextId !== context.id || context.type !== 'local' || !current())
        return unavailable;
      const groups = await context.projectScanner.scanWithWorktreeGrouping();
      if (!current()) return unavailable;
      const matchingGroups = groups.filter((group) =>
        group.worktrees.some((item) => item.id === request.projectId)
      );
      if (matchingGroups.length !== 1) return unavailable;
      const discovered = matchingGroups[0]!.worktrees;
      const output: RepositoryBoardSessionActivity[] = [];
      let completeSources = 0;
      let unavailableSources = 0;
      let partialSources = localWorktrees.length > 12 ? 1 : 0;
      // Keep the read bounded across the whole repository, not just per worktree.
      for (const local of localWorktrees.slice(0, 12)) {
        if (!resolve) {
          unavailableSources++;
          continue;
        }
        if (output.length >= 12 || signal.aborted) {
          partialSources++;
          break;
        }
        const matches = discovered.filter((item) => item.id === local.worktreeId);
        if (matches.length !== 1) {
          partialSources++;
          continue;
        }
        const limit = Math.min(4, 12 - output.length);
        let page:
          | Awaited<
              ReturnType<NonNullable<ProjectContext['projectScanner']['listSessionsPaginated']>>
            >
          | undefined;
        try {
          page = await context.projectScanner.listSessionsPaginated?.(
            local.worktreeId,
            null,
            limit,
            { metadataLevel: 'deep', includeTotalCount: false, prefilterAll: false }
          );
        } catch {
          page = undefined;
        }
        if (!current()) return unavailable;
        if (!page || page.hasMore || page.nextCursor) partialSources++;
        const sessionMetadata:
          | Pick<Session, 'id' | 'isOngoing' | 'model' | 'firstMessage' | 'contextConsumption'>[]
          | undefined = page?.sessions.map(
          ({ id, isOngoing, model, firstMessage, contextConsumption }) => ({
            id,
            isOngoing,
            model,
            firstMessage,
            contextConsumption,
          })
        );
        let result: Awaited<ReturnType<typeof observeRegisteredSessions>> = {
          sessions: [],
          coverage: 'unavailable',
        };
        try {
          result = await observeRegisteredSessions({
            worktree: matches[0]!,
            branch: local.branch,
            resolveSessionPath: resolve,
            ...(sessionMetadata !== undefined ? { sessionMetadata } : {}),
            signal,
          });
        } catch {
          partialSources++;
        }
        if (!current()) return unavailable;
        const remaining = 12 - output.length;
        if (result.coverage === 'partial' || result.sessions.length > remaining) partialSources++;
        else if (result.coverage === 'complete') completeSources++;
        else unavailableSources++;
        output.push(...result.sessions.slice(0, remaining));
      }
      const coverage =
        partialSources > 0 || (completeSources > 0 && unavailableSources > 0)
          ? 'partial'
          : completeSources > 0
            ? 'complete'
            : 'unavailable';
      const processes = await observeLocalProcesses({
        worktrees: localWorktrees.flatMap((local) => {
          const matches = discovered.filter((item) => item.id === local.worktreeId);
          return matches.length === 1
            ? [{ id: local.worktreeId, path: matches[0]!.path, branch: local.branch }]
            : [];
        }),
        signal,
        ...(options.runtime ? { runtime: options.runtime } : {}),
        ...(options.processSource ? { source: options.processSource } : {}),
      });
      return current()
        ? {
            sessions: output,
            processes: processes.processes,
            sessionCoverage: coverage,
            processCoverage: processes.coverage,
          }
        : unavailable;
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
      const identity =
        matches.length === 1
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
