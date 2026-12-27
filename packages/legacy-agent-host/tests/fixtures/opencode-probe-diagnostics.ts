/** TEST-only retention of existing Host probe timings; never a readiness or authority oracle. */
const prefix = 'legacy-agent-host: opencode-probe ';
const phases = new Set([
  'run',
  'native-ready',
  'identity-start',
  'credential',
  'credential-returned',
  'attestation',
  'attestation-returned',
  'session-create',
  'session-current-returned',
  'session-create-returned',
  'driver-open',
  'driver-open-returned',
  'first-submit',
  'first-submit-current-returned',
  'first-submit-returned',
  'observe-first-event',
  'observe-text',
  'observe-result',
  ...['session', 'permissions', 'plugins', 'mcp'].flatMap((name) =>
    ['start', 'settled'].map((stage) => `driver-readiness-${name}-${stage}`)
  ),
]);
const summaries = new Set(
  [
    'identity',
    'catalog-1',
    'catalog-2',
    'catalog-3',
    'credential-catalog',
    'credential-directory',
    'credential-connect',
    'driver-readiness',
  ].map((name) => `${name}-currentness-summary`)
);
const integer = (value: unknown, max: number): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= max;
const hash = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export interface NativeProbeDiagnostic {
  readonly epoch: number;
  readonly profileHash: string;
  readonly commandHash: string;
  readonly probeDigest: string;
  readonly phase: string;
  readonly sequence: number;
  readonly elapsedMs: number;
  readonly currentCalls?: number;
  readonly currentElapsedMs?: number;
}

export function captureNativeProbeDiagnostics(epoch: number) {
  const entries: NativeProbeDiagnostic[] = [];
  let line = '',
    discarded = false;
  const acceptLine = () => {
    if (!line.startsWith(prefix) || entries.length >= 256) return;
    try {
      const value: unknown = JSON.parse(line.slice(prefix.length));
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const row = value as Record<string, unknown>;
      if (
        !hash(row.profileHash) ||
        !hash(row.commandHash) ||
        !hash(row.probeDigest) ||
        typeof row.phase !== 'string' ||
        (!phases.has(row.phase) && !summaries.has(row.phase)) ||
        !integer(row.sequence, 128) ||
        row.sequence === 0 ||
        !integer(row.elapsedMs, 3_600_000)
      )
        return;
      const summary = summaries.has(row.phase);
      if (
        summary &&
        (!integer(row.currentCalls, 1_000_000) || !integer(row.currentElapsedMs, 3_600_000))
      )
        return;
      entries.push(
        Object.freeze({
          epoch,
          profileHash: row.profileHash,
          commandHash: row.commandHash,
          probeDigest: row.probeDigest,
          phase: row.phase,
          sequence: row.sequence,
          elapsedMs: row.elapsedMs,
          ...(summary
            ? {
                currentCalls: row.currentCalls as number,
                currentElapsedMs: row.currentElapsedMs as number,
              }
            : {}),
        })
      );
    } catch {
      /* Malformed or unrelated stderr cannot change the original operation. */
    }
  };
  return Object.freeze({
    get entries(): readonly NativeProbeDiagnostic[] {
      return entries.slice();
    },
    accept(chunk: Buffer): void {
      if (entries.length >= 256) return;
      for (const byte of chunk) {
        if (byte === 10) {
          if (!discarded) acceptLine();
          line = '';
          discarded = false;
        } else if (!discarded) {
          line += String.fromCharCode(byte);
          if (line.length > 2048 || (line.length >= prefix.length && !line.startsWith(prefix))) {
            line = '';
            discarded = true;
          }
        }
      }
    },
  });
}
