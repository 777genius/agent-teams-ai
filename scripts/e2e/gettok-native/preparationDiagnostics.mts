import {
  createHostPreparationTimingDecoder,
  type HostPreparationTiming,
} from '../../../src/features/agent-backend/main/infrastructure/decodeHostPreparationTiming.ts';

type PreparationEvent = HostPreparationTiming & { processOrdinal: number };

/** Closed projection of existing Main logs; process ordinals are local to this observation. */
export function createHostPreparationTail() {
  const processes = new Map<number, number>();
  const events: PreparationEvent[] = [];
  let truncated = false;
  return {
    accept(row: unknown): void {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return;
      const entry = row as Record<string, unknown>;
      const prefix = 'Host preparation timing ';
      if (
        entry.v !== 1 ||
        entry.process !== 'main' ||
        entry.level !== 'diagnostic' ||
        entry.namespace !== 'Host:Preparation' ||
        typeof entry.message !== 'string' ||
        !entry.message.startsWith(prefix) ||
        Buffer.byteLength(entry.message) > 512
      )
        return;
      try {
        const value: unknown = JSON.parse(entry.message.slice(prefix.length));
        if (!value || typeof value !== 'object' || Array.isArray(value)) return;
        const { hostPid, ...timing } = value as Record<string, unknown>;
        if (typeof hostPid !== 'number' || !Number.isSafeInteger(hostPid) || hostPid < 2) return;
        let validated: HostPreparationTiming | undefined;
        // Each durable row is validated independently; this observer retains the last 256,
        // while the live Main decoder's own per-process budget remains unchanged.
        createHostPreparationTimingDecoder((record) => {
          validated = record;
        })('legacy-agent-host: preparation-timing ' + JSON.stringify(timing));
        if (!validated) return;
        let processOrdinal = processes.get(hostPid);
        if (processOrdinal === undefined) {
          if (processes.size >= 8) {
            truncated = true;
            return;
          }
          processOrdinal = processes.size + 1;
          processes.set(hostPid, processOrdinal);
        }
        events.push(Object.freeze({ ...validated, processOrdinal }));
        if (validated.stage === 'truncated') truncated = true;
        if (events.length > 256) {
          events.shift();
          truncated = true;
        }
      } catch {
        /* Unrecognized or malformed records provide no observation. */
      }
    },
    snapshot: () => ({ events: [...events], truncated }),
    clear: () => {
      if (events.length > 0) truncated = true;
      events.length = 0;
    },
  };
}
