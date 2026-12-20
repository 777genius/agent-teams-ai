import { performance } from 'node:perf_hooks';
import { teamAuthorityCounters } from './teamAuthorityCounters.js';
import { writeHostDiagnosticLine } from './writeHostDiagnosticLine.js';

type Stage =
  | 'entry'
  | 'initial-readiness'
  | 'profile'
  | 'target'
  | 'account'
  | 'file-key'
  | 'prepared'
  | 'management-start'
  | 'management-poll'
  | 'launcher-source'
  | 'launcher-qualify';
type Edge = 'enter' | 'return';
// Stable tuple order: profile pairs, provider authority, launch readiness/preparation.
type AuthorityPart = 0 | 1 | 2;
const prefix = 'legacy-agent-host: preparation-timing ';
const maximumTime = 86_400_000;

/** Process-local numbers only. No identity, source, error, or owner callback enters this recorder. */
export function createPreparationTimingRecorder(options: {
  enabled: boolean;
  now?: () => number;
  write?: (line: string) => void;
}) {
  const now = options.now ?? (() => performance.now());
  const write = options.write ?? writeHostDiagnosticLine;
  let ordinal = 0,
    records = 0,
    stopped = false;
  const emit = (record: object) => {
    try {
      const line = prefix + JSON.stringify(record) + '\n';
      if (Buffer.byteLength(line) > 256) {
        stopped = true;
        return;
      }
      write(line);
      records++;
    } catch {
      stopped = true;
    }
  };
  const truncate = (reason: 'capacity' | 'clock') => {
    if (stopped) return;
    stopped = true;
    emit({ stage: 'truncated', reason });
  };
  const clock = (): number | undefined => {
    if (stopped) return undefined;
    try {
      const value = now();
      if (Number.isFinite(value) && value >= 0 && value <= maximumTime) return value;
    } catch {
      /* Only observation is disabled. */
    }
    truncate('clock');
    return undefined;
  };
  return {
    begin() {
      if (!options.enabled || stopped) return undefined;
      if (ordinal >= 32 || records >= 255) {
        truncate('capacity');
        return undefined;
      }
      const started = clock();
      if (started === undefined) return undefined;
      const original = ++ordinal;
      let depth = 0,
        authorityCount = 0,
        authorityTotalMs = 0,
        authorityMaxMs = 0,
        // Team authority lock acquisitions inside this preparation's (synchronous) authority checks.
        teamLocks = 0;
      const partDepth = [0, 0, 0];
      const partsMs = [0, 0, 0];
      let measuredParts = false;
      let last = started;
      const read = () => {
        const value = clock();
        if (value === undefined) return undefined;
        if (value < last) {
          truncate('clock');
          return undefined;
        }
        last = value;
        return value;
      };
      return {
        mark(stage: Stage, edge: Edge) {
          if (stopped) return;
          if (records >= 255) {
            truncate('capacity');
            return;
          }
          const at = read();
          if (at === undefined) return;
          emit({
            ordinal: original,
            stage,
            edge,
            atMs: Math.round(at),
            elapsedMs: Math.round(at - started),
            authorityCount,
            authorityTotalMs: Math.round(authorityTotalMs),
            authorityMaxMs: Math.round(authorityMaxMs),
            ...(measuredParts ? { partsMs: partsMs.map(Math.round) } : {}),
            ...(teamLocks ? { teamLocks } : {}),
          });
        },
        /** Inclusive numeric sub-spans within the existing authority measurement; no source data. */
        beginAuthorityPart(part: AuthorityPart) {
          if (stopped || depth === 0 || (part !== 0 && part !== 1 && part !== 2)) return undefined;
          measuredParts = true;
          const outer = partDepth[part] === 0;
          partDepth[part] = partDepth[part]! + 1;
          const entered = outer ? read() : undefined;
          let finished = false;
          return () => {
            if (finished) return;
            finished = true;
            partDepth[part] = partDepth[part]! - 1;
            if (!outer || entered === undefined || stopped) return;
            const ended = read();
            if (ended === undefined) return;
            const total = partsMs[part]! + ended - entered;
            if (total > maximumTime) {
              truncate('capacity');
              return;
            }
            partsMs[part] = total;
          };
        },
        /** Call the returned closure in finally; nested synchronous checks count once. */
        beginAuthority() {
          if (stopped) return undefined;
          const outer = depth++ === 0;
          const entered = outer ? read() : undefined;
          const locksBefore = outer ? teamAuthorityCounters().locks : 0;
          let finished = false;
          return () => {
            if (finished) return;
            finished = true;
            depth--;
            if (!outer || entered === undefined || stopped) return;
            const ended = read();
            if (ended === undefined) return;
            const elapsed = ended - entered;
            const locks = teamAuthorityCounters().locks - locksBefore;
            if (
              authorityCount >= 1_000_000 ||
              authorityTotalMs + elapsed > maximumTime ||
              teamLocks + locks > 1_000_000
            ) {
              truncate('capacity');
              return;
            }
            teamLocks += locks;
            authorityCount++;
            authorityTotalMs += elapsed;
            authorityMaxMs = Math.max(authorityMaxMs, elapsed);
          };
        },
      };
    },
  };
}

const recorder = createPreparationTimingRecorder({
  enabled: process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS === '1',
});
export const createHostPreparationTiming = () => recorder.begin();
