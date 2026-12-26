const prefix = 'legacy-agent-host: runtime-source-timing/v1 ';
const phases = [
  'preparation',
  'predecessor',
  'publication-preparation',
  'candidate-identity',
  'qualification',
  'final-publication',
  'candidate-verification',
  'publication-recheck',
] as const;
const edges = ['entered', 'completed', 'failed'] as const;
// The Host emitter keeps each line within 512 bytes and at most 255 records plus one truncation.
const maximumLineBytes = 512;
const maximumRecords = 256;

export type RuntimeSourceTimingFrame =
  | Readonly<{
      ordinal: number;
      phase: (typeof phases)[number];
      edge: (typeof edges)[number];
      /** Inclusive milliseconds since the Host began this runtime-source operation span. */
      elapsedMs: number;
    }>
  | Readonly<{ ordinal: 0; phase: 'truncated' }>;

const decode = (text: string): RuntimeSourceTimingFrame | undefined => {
  if (!text.startsWith(prefix)) return undefined;
  const value: unknown = JSON.parse(text.slice(prefix.length));
  if (!Array.isArray(value)) return undefined;
  if (value.length === 2 && value[0] === 0 && value[1] === 'truncated')
    return Object.freeze({ ordinal: 0, phase: 'truncated' });
  const [ordinal, phase, edge, elapsedMs] = value as unknown[];
  const selectedPhase = phases.find((entry) => entry === phase);
  const selectedEdge = edges.find((entry) => entry === edge);
  if (
    value.length !== 4 ||
    typeof ordinal !== 'number' ||
    !Number.isSafeInteger(ordinal) ||
    ordinal < 1 ||
    ordinal > 32 ||
    !selectedPhase ||
    !selectedEdge ||
    typeof elapsedMs !== 'number' ||
    !Number.isSafeInteger(elapsedMs) ||
    elapsedMs < 0 ||
    elapsedMs > 86_400_000
  )
    return undefined;
  return Object.freeze({ ordinal, phase: selectedPhase, edge: selectedEdge, elapsedMs });
};

/**
 * TEST opt-in Host stderr frames. This private framing is independent of every other decoder:
 * it only reads the fixed closed tuple shape and never changes transport or Host outcomes.
 */
export function createRuntimeSourceTimingObserver(
  retain: (frame: RuntimeSourceTimingFrame) => void | Promise<void>
): (chunk: Buffer) => void {
  let pending = Buffer.alloc(0);
  let discard = false;
  let records = 0;
  const emit = (line: Buffer): void => {
    if (records >= maximumRecords || line.length > maximumLineBytes) return;
    const frame = decode(new TextDecoder('utf-8', { fatal: true }).decode(line));
    if (!frame) return;
    records++;
    void Promise.resolve(retain(frame)).catch(() => {
      /* Diagnostic loss cannot settle an original runtime-source operation. */
    });
  };
  return (chunk) => {
    try {
      if (records >= maximumRecords) return;
      let data = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      pending = Buffer.alloc(0);
      for (let newline = data.indexOf(0x0a); newline >= 0; newline = data.indexOf(0x0a)) {
        const line = data.subarray(0, newline);
        data = data.subarray(newline + 1);
        if (discard) discard = false;
        else {
          try {
            emit(line);
          } catch {
            /* Malformed or foreign stderr lines are ignored. */
          }
        }
      }
      if (discard) return;
      if (data.length > maximumLineBytes) discard = true;
      else pending = Buffer.from(data);
    } catch {
      /* Passive observation never rejects the Host stderr stream. */
    }
  };
}
