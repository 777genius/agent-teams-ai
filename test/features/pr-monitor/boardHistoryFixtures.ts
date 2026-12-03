import type { MonitorAccount } from '../../../src/features/pr-monitor/core/application/projectMonitor';
import type { GitHubHistoryCheckpoint } from '@pr-monitor/github';

export const historyTime = Date.parse('2026-12-01T12:00:00.000Z');
export const historyRequest = { contextId: 'local', projectId: 'TEST-accuracy' };
export const historyScope = { repositoryId: 'TEST-repository', policyKey: 'TEST-history-policy' };
const at = (offset: number) => new Date(historyTime + offset).toISOString();

export const historyAccount: MonitorAccount = {
  kind: 'cli',
  accountId: 'TEST-account',
  readRepositoryIdentity: async () => ({ ok: true, value: historyScope.repositoryId }),
  createReader: () => {
    throw new Error('The storage fixture never constructs a provider reader.');
  },
  isCurrent: async () => true,
};

export function historyCheckpoint(id = 90, offset = 0): GitHubHistoryCheckpoint {
  return {
    version: 1,
    ...historyScope,
    savedAt: at(offset),
    terminal: [
      {
        pullRequestNodeId: 'TEST-node',
        pullRequestNumber: 7,
        headRepositoryId: historyScope.repositoryId,
        targetSha: 'a'.repeat(40),
        kind: 'checks',
        observedAt: at(offset),
        run: {
          id,
          workflowId: 1,
          attempt: 2,
          repositoryId: historyScope.repositoryId,
          headRepositoryId: historyScope.repositoryId,
          headSha: 'a'.repeat(40),
          event: 'pull_request',
          headBranch: 'topic',
          createdAt: at(-120_000),
          startedAt: at(-60_000),
          updatedAt: at(-1_000),
          conclusion: 'success',
          jobs: [
            {
              id: id * 100,
              name: 'Tests',
              conclusion: 'success',
              createdAt: at(-120_000),
              startedAt: at(-60_000),
              completedAt: at(-1_000),
            },
          ],
        },
      },
    ],
    pending: [],
  };
}
