/**
 * Observation-only call-site samples for hot Main guard phases. One call in SAMPLE_EVERY records
 * the function names of its callers (code identifiers only: a frame without a plain name, such as
 * an anonymous function shown by its file path, becomes `<anon>`), so a stall row can name the
 * path that issued thousands of physical checks without carrying paths, arguments or values.
 */
const SAMPLE_EVERY = 64;
const MAX_SITES = 24;
const FRAMES = 12;
const MAX_REPORTED = 3;
const FRAME_NAME = /^[A-Za-z_$][\w$.<>]{0,79}$/;
const OTHER = '<other>';

const calls = new Map<string, number>();
/** `${phase}\n${frames joined by \n}` -> samples. */
const sites = new Map<string, number>();

function callerNames(): string[] {
  const limit = Error.stackTraceLimit;
  let stack = '';
  try {
    Error.stackTraceLimit = FRAMES + 3;
    stack = new Error().stack ?? '';
  } finally {
    Error.stackTraceLimit = limit;
  }
  return stack
    .split('\n')
    .slice(3, 3 + FRAMES)
    .map((line) => {
      const name = /^\s*at (?:async )?(\S+)/.exec(line)?.[1] ?? '';
      return FRAME_NAME.test(name) ? name : '<anon>';
    });
}

/** Count one call of `phase`; every SAMPLE_EVERY-th call also records its callers. */
export function sampleMainCallSite(phase: string): void {
  const count = (calls.get(phase) ?? 0) + 1;
  calls.set(phase, count);
  if (count % SAMPLE_EVERY !== 1) return;
  try {
    let key = `${phase}\n${callerNames().join('\n')}`;
    if (!sites.has(key) && sites.size >= MAX_SITES) key = `${phase}\n${OTHER}`;
    sites.set(key, (sites.get(key) ?? 0) + 1);
  } catch {
    /* Diagnostics never determine guard verdicts. */
  }
}

export function callSiteSnapshot(): Map<string, number> {
  return new Map(sites);
}

/** The most sampled call sites since `before`. */
export function callSiteDelta(
  before: Map<string, number>
): { phase: string; frames: string[]; samples: number }[] {
  const rows: { phase: string; frames: string[]; samples: number }[] = [];
  for (const [key, total] of sites) {
    const samples = total - (before.get(key) ?? 0);
    if (samples <= 0) continue;
    const [phase = '', ...frames] = key.split('\n');
    rows.push({ phase, frames, samples });
  }
  return rows.sort((a, b) => b.samples - a.samples).slice(0, MAX_REPORTED);
}
