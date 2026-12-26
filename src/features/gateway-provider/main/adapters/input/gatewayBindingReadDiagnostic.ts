import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import { createLogger } from '@shared/utils/logger';

// gatewayBindingReadDiagnostic.ts records bounded phases of one IPC read.
// A fresh observation identifier joins phases without retaining team names,
// credential references, source identities, provider messages or return values.
export type GatewayBindingReadStage =
  | 'admitted'
  | 'ownership-started'
  | 'ownership-returned'
  | 'bindings-started'
  | 'bindings-returned'
  | 'failed';

/** Measure one original read without affecting its selected source or result. */
export function createGatewayBindingReadDiagnostic(
  retain: (row: { readId: string; stage: GatewayBindingReadStage; elapsedMs: number }) => void = (
    row
  ) => createLogger('Feature:GatewayProvider:IPC').diagnostic('Gateway binding read stage', row),
  now: () => number = () => performance.now()
) {
  let readId: string, start: number;
  try {
    // The durable log scrubs UUIDs; a digest preserves this diagnostic-only
    // join without exempting identifiers from the existing privacy policy.
    readId = createHash('sha256').update(randomUUID()).digest('hex');
    start = now();
  } catch {
    return (_stage: GatewayBindingReadStage): void => {};
  }
  let count = 0;
  return (stage: GatewayBindingReadStage): void => {
    try {
      if (count++ >= 8) return;
      const elapsedMs = Math.round(now() - start);
      if (!Number.isSafeInteger(elapsedMs) || elapsedMs < 0 || elapsedMs > 86_400_000) return;
      retain({ readId, stage, elapsedMs });
    } catch {
      /* Observation cannot change the original IPC result or refusal. */
    }
  };
}
