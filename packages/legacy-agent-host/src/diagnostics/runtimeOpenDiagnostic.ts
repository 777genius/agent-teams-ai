import { channel } from 'node:diagnostics_channel';

import { runtimeDigest } from '../runtime/identity.js';
import { writeHostDiagnosticLine } from './writeHostDiagnosticLine.js';

export type RuntimeOpenSource = 'factory' | 'runtime';
export type RuntimeOpenPhase =
  | 'selection' | 'authority' | 'worktree' | 'model-readiness' | 'bindings'
  | 'endpoint' | 'provider-prepare' | 'provider-create' | 'interactions'
  | 'driver-open' | 'driver-wrap' | 'session-ref' | 'publish' | 'observe'
  | 'sealed-close' | 'readiness' | 'readiness-publish';
export type RuntimeOpenCategory =
  | 'invalid' | 'conflict' | 'forbidden' | 'held' | 'busy'
  | 'aborted' | 'deadline' | 'unknown';

const phases: Record<RuntimeOpenSource, ReadonlySet<RuntimeOpenPhase>> = {
  factory: new Set(['selection', 'authority', 'worktree', 'model-readiness', 'bindings',
    'endpoint', 'provider-prepare', 'provider-create', 'interactions', 'driver-open', 'driver-wrap']),
  runtime: new Set(['authority', 'driver-open', 'session-ref', 'publish', 'observe',
    'sealed-close', 'readiness', 'readiness-publish']),
};
const categories = new Map<string, RuntimeOpenCategory>([
  ['invalid', 'invalid'], ['conflict', 'conflict'], ['forbidden', 'forbidden'],
  ['hold', 'held'], ['held', 'held'], ['busy', 'busy'], ['ABORT_ERR', 'aborted'],
  ['deadline', 'deadline'], ['ETIMEDOUT', 'deadline'],
]);

// The model-readiness consumer already publishes its first refusal (phase and reason) on this channel.
// Only the closed phase/reason pair of a refusal seen just before a model-readiness open refusal is kept.
const readinessPhases = new Set(['initial-authority', 'read-consumer', 'identity', 'continuation',
  'requirements', 'cutoff', 'reference', 'equality', 'final-authority']);
let lastReadinessRefusal: { phase: string; reason: 'held' | 'threw'; atMs: number } | undefined;
// Subscribing turns on the consumer's timing observation, so only the TEST diagnostics opt-in does it.
if (process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS === '1') try {
  channel('agent-teams.legacy-host.first-refusal').subscribe((value) => {
    try {
      if (!value || typeof value !== 'object') return;
      const row = value as { kind?: unknown; phase?: unknown; reason?: unknown };
      if (row.kind === 'consumer' && typeof row.phase === 'string' && readinessPhases.has(row.phase) &&
          (row.reason === 'held' || row.reason === 'threw'))
        lastReadinessRefusal = { phase: row.phase, reason: row.reason, atMs: Date.now() };
    } catch { /* A diagnostic cannot alter the published refusal. */ }
  });
} catch { /* Diagnostics stay optional. */ }

function ownString(error: unknown, key: 'code' | 'name'): string | undefined {
  if ((!error || typeof error !== 'object') && typeof error !== 'function') return undefined;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(error, key);
    return descriptor && 'value' in descriptor && typeof descriptor.value === 'string'
      ? descriptor.value : undefined;
  } catch { return undefined; }
}
function category(error: unknown): RuntimeOpenCategory {
  const code = ownString(error, 'code');
  if (code !== undefined && categories.has(code)) return categories.get(code)!;
  const name = ownString(error, 'name');
  return name === 'AbortError' ? 'aborted' : name === 'TimeoutError' ? 'deadline' : 'unknown';
}

/** One private refusal observation. Hashing adds bounded work; it grants no execution authority. */
export function createRuntimeOpenDiagnostic(
  selected: { profileId: string; configuration: unknown; source: RuntimeOpenSource },
  write: (line: string) => unknown = writeHostDiagnosticLine,
  now: () => number = Date.now
): (phase: RuntimeOpenPhase, error: unknown) => void {
  let profileHash: string | undefined, configurationHash: string | undefined;
  const source = selected.source;
  try {
    profileHash = runtimeDigest(selected.profileId);
    configurationHash = runtimeDigest(selected.configuration);
  } catch { /* Missing original hashes cannot be replaced with a later configuration. */ }
  let observed = false;
  return (phase, error) => {
    if (observed) return;
    observed = true;
    try {
      if (!profileHash || !configurationHash ||
          !(source === 'factory' || source === 'runtime') || !phases[source].has(phase)) return;
      const observedAtMs = now();
      if (!Number.isSafeInteger(observedAtMs) || observedAtMs < 0) return;
      const readiness = phase === 'model-readiness' && lastReadinessRefusal &&
        observedAtMs - lastReadinessRefusal.atMs <= 5000 ? lastReadinessRefusal : undefined;
      const record = { profileHash, configurationHash, source, phase,
        category: category(error), observedAtMs,
        ...(readiness ? { readinessPhase: readiness.phase, readinessReason: readiness.reason } : {}) };
      const line = 'legacy-agent-host: runtime-open ' + JSON.stringify(record) + '\n';
      if (Buffer.byteLength(line, 'utf8') > 8192) return;
      void Promise.resolve(write(line)).catch(() => { /* A diagnostic cannot replace the refusal. */ });
    } catch { /* Preserve the original throw, held publication and cleanup result. */ }
  };
}
