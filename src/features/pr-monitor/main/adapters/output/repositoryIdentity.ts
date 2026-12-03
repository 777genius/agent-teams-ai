import { createRepositoryBoardReader } from '@pr-monitor/github';

import { monitorFailure } from '../../../contracts';

import type { MonitorResult } from '../../../contracts';
import type { RepositoryKey } from '@pr-monitor/core';
import type { GitHubTransport } from '@pr-monitor/github';

/** One existing inventory request proves identity under this account without loading CI or details. */
export async function readRepositoryIdentity(
  transport: GitHubTransport,
  repository: RepositoryKey,
  signal: AbortSignal
): Promise<MonitorResult<string>> {
  const result = await createRepositoryBoardReader({
    transport,
    maxBoardGraphQLCalls: 1,
    maxBoardPages: 1,
    maxBoardDetails: 1,
  }).read({ repository, windowStart: new Date().toISOString(), signal });
  if (!result.ok) return result;
  if (signal.aborted) return monitorFailure('aborted', 'Repository verification was cancelled.');
  const repositoryId = result.value.repositoryId;
  return repositoryId && repositoryId.length <= 256
    ? { ok: true, value: repositoryId }
    : monitorFailure('unknown', 'The GitHub repository identity could not be verified.');
}
