import type {
  ObservedBoardSnapshot,
  ProjectionObservation,
} from '../../../src/features/pr-monitor/contracts';
import type { RepositoryBoardSnapshot, WorkflowRun } from '@pr-monitor/core';

export const accuracyTime = Date.parse('2026-12-01T12:00:00.000Z');
export const accuracyRequest = { contextId: 'local', projectId: 'TEST-accuracy' };
const repository = { provider: 'github' as const, owner: 'TEST', repo: 'accuracy' };
const at = (offset: number) => new Date(accuracyTime + offset).toISOString();

export function accuracyBoard(offset = 0, complete = false): RepositoryBoardSnapshot {
  const run: WorkflowRun = {
    id: 1,
    workflowId: 1,
    name: 'Tests',
    headSha: 'a'.repeat(40),
    attempt: 1,
    status: complete ? 'completed' : 'in_progress',
    conclusion: complete ? 'success' : null,
    createdAt: at(-60_000),
    startedAt: at(-60_000),
    updatedAt: at(offset),
    url: 'https://github.com/TEST/accuracy/actions/runs/1/attempts/1',
    jobsCoverage: 'complete',
    jobs: [
      {
        id: 1,
        name: 'Tests',
        status: complete ? 'completed' : 'in_progress',
        conclusion: complete ? 'success' : null,
        createdAt: at(-60_000),
        startedAt: at(-60_000),
        completedAt: complete ? at(offset) : null,
        url: null,
      },
    ],
  };
  return {
    repository,
    repositoryId: 'TEST-repository',
    defaultBranch: 'main',
    generatedAt: at(offset),
    githubObservedAt: at(offset),
    windowStart: at(-3_600_000),
    pullRequests: [
      {
        repository,
        number: 7,
        nodeId: 'TEST-node',
        title: 'TEST accuracy fixture',
        url: 'https://github.com/TEST/accuracy/pull/7',
        author: 'TEST',
        headSha: run.headSha,
        headBranch: 'topic',
        headRepositoryId: 'TEST-repository',
        headRepositoryFullName: 'TEST/accuracy',
        baseBranch: 'main',
        baseSha: 'b'.repeat(40),
        state: 'open',
        draft: false,
        createdAt: at(-3_600_000),
        updatedAt: at(offset),
        closedAt: null,
        mergedAt: null,
        mergeCommitSha: null,
        additions: 1,
        deletions: 0,
        changedFiles: 1,
        mergeable: true,
        mergeState: 'CLEAN',
        queue: null,
        reviewThreads: [],
        reviewThreadCount: 0,
        reviewThreadsComplete: true,
        timeline: [],
        timelineComplete: true,
        ci: { runs: [run], coverage: 'complete', observedAt: at(offset) },
      },
    ],
    coverage: {
      openPullRequests: 'complete',
      historyPullRequests: 'complete',
      metadata: 'complete',
      reviewThreads: 'complete',
      timeline: 'complete',
    },
    issues: [],
  };
}

export function accuracyWitness(board: ObservedBoardSnapshot): ProjectionObservation {
  if (!board.projection) throw new Error('Fixture board generation missing.');
  return {
    ...accuracyRequest,
    generation: board.projection.generation,
    effectiveAt: board.projection.effectiveAt,
    algorithm: board.projection.algorithm,
    displayedAt: board.projection.effectiveAt,
    prs: [7],
  };
}
