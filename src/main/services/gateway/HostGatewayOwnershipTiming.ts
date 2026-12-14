import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import { createLogger } from '@shared/utils/logger';

// HostGatewayOwnershipTiming.ts measures one qualified ownership read. Its
// generated hash joins only diagnostic phases, preserving the existing source,
// owner-identity, uniqueness and currentness checks without exposing team data.
export type OwnershipReadStage =
  | 'capture-started'
  | 'capture-returned'
  | 'binding-returned'
  | 'identity-started'
  | 'identity-returned'
  | 'product-started'
  | 'product-returned'
  | 'uniqueness-started'
  | 'uniqueness-returned';
/** Observe the original read without publishing identifiers or changing its outcome. */
export function createHostGatewayOwnershipTiming(
  retain: (row: { readId: string; stage: OwnershipReadStage; elapsedMs: number }) => void = (row) =>
    createLogger('Service:HostGatewayOwnership').diagnostic('Host gateway ownership stage', row),
  now: () => number = () => performance.now()
) {
  let id: string, start: number;
  try {
    id = createHash('sha256').update(randomUUID()).digest('hex');
    start = now();
  } catch {
    return (_stage: OwnershipReadStage): void => {};
  }
  let count = 0;
  return (stage: OwnershipReadStage): void => {
    try {
      if (count++ >= 8) return;
      const elapsedMs = Math.round(now() - start);
      if (!Number.isSafeInteger(elapsedMs) || elapsedMs < 0 || elapsedMs > 86_400_000) return;
      retain({ readId: id, stage, elapsedMs });
    } catch {
      /* Observation cannot replace the original ownership result or refusal. */
    }
  };
}
