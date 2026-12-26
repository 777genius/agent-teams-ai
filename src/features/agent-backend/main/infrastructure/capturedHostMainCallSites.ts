import { readStackFunctionNames } from '../../../../shared/utils/stackFunctionNames';

/**
 * Observation-only call-site samples for hot Main guard phases. One call in SAMPLE_EVERY records
 * the function names of its callers (readStackFunctionNames: plain names only, anonymous frames
 * skipped), so a stall row can name the path that issued thousands of physical checks without
 * carrying paths, arguments or values. Samples are kept per stall-sampling window only.
 */
const SAMPLE_EVERY = 64;
const MAX_SITES = 24;
const FRAMES = 12;
const MAX_REPORTED = 3;
const OTHER = '<other>';

const calls = new Map<string, number>();
/** `${phase}\n${frames joined by \n}` -> samples. */
const sites = new Map<string, number>();

function callerNames(): string[] {
  const limit = Error.stackTraceLimit;
  let error: Error;
  try {
    Error.stackTraceLimit = FRAMES + 3;
    error = new Error();
  } finally {
    Error.stackTraceLimit = limit;
  }
  return readStackFunctionNames(error, FRAMES + 3)
    .filter((name) => name !== 'callerNames' && name !== 'sampleMainCallSite')
    .slice(0, FRAMES);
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

/** The most sampled call sites since the previous take; the window starts empty again. */
export function takeCallSites(): { phase: string; frames: string[]; samples: number }[] {
  const rows = [...sites].map(([key, samples]) => {
    const [phase = '', ...frames] = key.split('\n');
    return { phase, frames, samples };
  });
  sites.clear();
  return rows.sort((a, b) => b.samples - a.samples).slice(0, MAX_REPORTED);
}
