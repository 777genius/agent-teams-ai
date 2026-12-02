import { repositoryBoardProductionCommit } from '@pr-monitor/core';

import { parseProductionTarget } from '../../../contracts';

import { readGhcrImage, type RegistryImageEvidence } from './ghcrRegistry';
import { createPinnedMetadataReader, type MetadataRead } from './publicMetadata';

import type { ProductionTargetConfig } from '../../../contracts';
import type {
  RepositoryBoardProductionObservation,
  RepositoryBoardSnapshot,
} from '@pr-monitor/core';

type Health = NonNullable<RepositoryBoardProductionObservation['health']>;
const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;

async function readHealth(
  config: NonNullable<ProductionTargetConfig['health']>,
  signal: AbortSignal,
  network: MetadataRead
): Promise<Health> {
  try {
    const result = await network({ url: new URL(config.url), accept: 'application/json', signal });
    if (
      result.status !== 200 ||
      !result.body ||
      typeof result.body !== 'object' ||
      Array.isArray(result.body)
    )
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

function unavailableImage(image: string, commit: string): RegistryImageEvidence {
  return {
    image,
    commit,
    tag: null,
    candidate: null,
    latest: null,
    commitMatch: 'unknown',
    relation: 'unknown',
    coverage: 'unavailable',
  };
}

async function readImages(
  registry: NonNullable<ProductionTargetConfig['registry']>,
  commit: string,
  signal: AbortSignal,
  network: MetadataRead
): Promise<RegistryImageEvidence[]> {
  const images = [registry.image, ...(registry.additionalImages ?? [])];
  const observations = images.map((image) => unavailableImage(image, commit));
  let next = 0;
  const readNext = async () => {
    while (next < images.length && !signal.aborted) {
      const index = next++;
      try {
        const result = await readGhcrImage({
          image: images[index]!,
          tagMode: registry.tagMode,
          commit,
          signal,
          network,
        });
        if (result) observations[index] = result;
      } catch {
        // Keep this image explicitly unavailable without retiring another image's evidence.
      }
    }
  };
  await Promise.all([readNext(), readNext()]);
  return observations;
}

/** One configured target per grant. Up to four bounded images, at most two concurrently, plus health.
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
  const commit = repositoryBoardProductionCommit(board, config.environment);
  const [health, images] = await Promise.all([
    config.health ? readHealth(config.health, signal, network) : Promise.resolve(null),
    config.registry && commit
      ? readImages(config.registry, commit, signal, network)
      : Promise.resolve([]),
  ]);
  if (parent.aborted) return null;
  return {
    environment: config.environment,
    observedAt: new Date().toISOString(),
    health,
    registry: images[0] ?? null,
    ...(images.length > 1 ? { registries: images.slice(1) } : {}),
  };
}
