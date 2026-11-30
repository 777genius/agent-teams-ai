import { createPinnedMetadataReader, type MetadataRead } from './publicMetadata';
import { readGhcrImage } from './ghcrRegistry';
import { parseProductionTarget } from '../../../contracts';

import type { ProductionTargetConfig } from '../../../contracts';
import type { RepositoryBoardProductionObservation, RepositoryBoardSnapshot } from '@pr-monitor/core';

type Health = NonNullable<RepositoryBoardProductionObservation['health']>;
const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;

async function readHealth(config: NonNullable<ProductionTargetConfig['health']>, signal: AbortSignal, network: MetadataRead): Promise<Health> {
  try {
    const result = await network({ url: new URL(config.url), accept: 'application/json', signal });
    if (result.status !== 200 || !result.body || typeof result.body !== 'object' || Array.isArray(result.body))
      throw new Error('Health unavailable');
    const body = result.body as Record<string, unknown>;
    const commit = Object.hasOwn(body, config.commitField) ? body[config.commitField] : null;
    const healthy = Object.hasOwn(body, config.healthyField) ? body[config.healthyField] : null;
    return {
      commit: typeof commit === 'string' && SHA.test(commit) ? commit.toLowerCase() : null,
      healthy: typeof healthy === 'boolean' ? healthy : null,
      observedAt: new Date().toISOString(),
    };
  } catch {
    return { commit: null, healthy: null, observedAt: new Date().toISOString() };
  }
}

function latestMerge(board: RepositoryBoardSnapshot): string | null {
  const candidates = board.pullRequests.filter((pr) => pr.state === 'merged' && pr.mergedAt &&
    pr.baseBranch === board.defaultBranch && pr.mergeCommitSha && SHA.test(pr.mergeCommitSha));
  candidates.sort((a,b) => Date.parse(b.mergedAt!) - Date.parse(a.mergedAt!) || b.number - a.number);
  return candidates[0]?.mergeCommitSha?.toLowerCase() ?? null;
}

/** One configured target per grant. One bounded registry candidate per slice, plus health.
 * Network errors are evidence gaps, not a reason to discard the independent PR inventory.
 */
export async function observeProductionTarget(
  config: ProductionTargetConfig,
  board: RepositoryBoardSnapshot,
  parent: AbortSignal,
  network: MetadataRead = createPinnedMetadataReader()
): Promise<RepositoryBoardProductionObservation | null> {
  const validated = parseProductionTarget(config);
  if (!validated) return null;
  config = validated;
  const signal = AbortSignal.any([parent, AbortSignal.timeout(12_000)]);
  if (signal.aborted) return null;
  const commit = latestMerge(board);
  const [health, registry] = await Promise.all([
    config.health ? readHealth(config.health, signal, network) : Promise.resolve(null),
    config.registry && commit ? readGhcrImage({ ...config.registry, commit, signal, network }) : Promise.resolve(null),
  ]);
  if (parent.aborted) return null;
  return { environment: config.environment, observedAt: new Date().toISOString(), health, registry };
}
