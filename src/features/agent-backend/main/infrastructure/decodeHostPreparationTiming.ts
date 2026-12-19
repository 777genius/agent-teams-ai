const prefix = 'legacy-agent-host: preparation-timing ';
const stages = [
  'entry',
  'initial-readiness',
  'profile',
  'target',
  'account',
  'file-key',
  'prepared',
  'management-start',
  'management-poll',
  'launcher-source',
  'launcher-qualify',
] as const;
const numbers = ['atMs', 'elapsedMs', 'authorityTotalMs', 'authorityMaxMs'] as const;
export type HostPreparationTiming =
  | Readonly<{
      ordinal: number;
      stage: (typeof stages)[number];
      edge: 'enter' | 'return';
      atMs: number;
      elapsedMs: number;
      authorityCount: number;
      authorityTotalMs: number;
      authorityMaxMs: number;
      /** Inclusive milliseconds: profile pairs, provider authority, launch readiness/preparation. */
      partsMs?: readonly [number, number, number];
      /** Team authority lock acquisitions inside these authority checks; absent when none. */
      teamLocks?: number;
    }>
  | Readonly<{ stage: 'truncated'; reason: 'capacity' | 'clock' }>;
const integer = (value: unknown, minimum: number, maximum: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;

/** A separate record budget keeps preparation evidence independent of existing stderr diagnostics. */
export function createHostPreparationTimingDecoder(
  retain?: (value: HostPreparationTiming) => void | Promise<void>
): (text: string) => boolean {
  let records = 0;
  return (text) => {
    if (!text.startsWith(prefix)) return false;
    if (!retain || records >= 256 || Buffer.byteLength(text) + 1 > 256) return true;
    try {
      const value: unknown = JSON.parse(text.slice(prefix.length));
      if (!value || typeof value !== 'object' || Array.isArray(value)) return true;
      const row = value as Record<string, unknown>;
      let record: HostPreparationTiming;
      if (row.stage === 'truncated') {
        if (Object.keys(row).length !== 2 || (row.reason !== 'capacity' && row.reason !== 'clock'))
          return true;
        record = Object.freeze({ stage: 'truncated', reason: row.reason });
      } else {
        const keys = ['ordinal', 'stage', 'edge', 'authorityCount', ...numbers];
        if (Object.hasOwn(row, 'partsMs')) keys.push('partsMs');
        if (Object.hasOwn(row, 'teamLocks')) keys.push('teamLocks');
        const stage = stages.find((stage) => stage === row.stage);
        if (
          Object.keys(row).length !== keys.length ||
          !keys.every((key) => Object.hasOwn(row, key)) ||
          !integer(row.ordinal, 1, 32) ||
          !stage ||
          (row.edge !== 'enter' && row.edge !== 'return') ||
          !integer(row.authorityCount, 0, 1_000_000) ||
          (Object.hasOwn(row, 'teamLocks') && !integer(row.teamLocks, 1, 1_000_000)) ||
          !numbers.every((key) => integer(row[key], 0, 86_400_000))
        )
          return true;
        const atMs = row.atMs as number,
          elapsedMs = row.elapsedMs as number,
          authorityTotalMs = row.authorityTotalMs as number,
          authorityMaxMs = row.authorityMaxMs as number;
        if (
          elapsedMs > atMs ||
          authorityMaxMs > authorityTotalMs ||
          authorityTotalMs > elapsedMs ||
          (row.authorityCount === 0 && (authorityTotalMs !== 0 || Object.hasOwn(row, 'teamLocks')))
        )
          return true;
        const parts = row.partsMs;
        if (
          Object.hasOwn(row, 'partsMs') &&
          (!Array.isArray(parts) ||
            parts.length !== 3 ||
            !parts.every((part) => integer(part, 0, authorityTotalMs)))
        )
          return true;
        const partsMs =
          parts === undefined
            ? undefined
            : Object.freeze([
                (parts as [number, number, number])[0],
                (parts as [number, number, number])[1],
                (parts as [number, number, number])[2],
              ] as const);
        record = Object.freeze({
          ordinal: row.ordinal,
          stage,
          edge: row.edge,
          atMs,
          elapsedMs,
          authorityCount: row.authorityCount,
          authorityTotalMs,
          authorityMaxMs,
          ...(partsMs === undefined ? {} : { partsMs }),
          ...(row.teamLocks === undefined ? {} : { teamLocks: row.teamLocks as number }),
        });
      }
      records++;
      void Promise.resolve(retain(record)).catch(() => {});
    } catch {
      /* Malformed bytes and logger failures do not change Host outcomes. */
    }
    return true;
  };
}
