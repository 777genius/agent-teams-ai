import { describe, expect, it } from 'vitest';

import { decodeClaudeCloseDiagnostics } from './decodeClaudeCloseDiagnostics';
import {
  createWindowsLaunchRefusalDecoder,
  decodeWindowsLaunchRefusal,
  decodeWindowsPreallocationTiming,
} from './decodeWindowsLaunchRefusal';

// decodeWindowsLaunchRefusal.test.ts protects the private native diagnostic
// boundary. Only closed launch observations survive framing; arbitrary fields,
// identities and free-form provider messages cannot become retained evidence.
const prefix = 'legacy-agent-host: windows-launch-refusal ';
const row = {
  phase: 'prepare',
  reason: 'preparation-failed',
  dispatched: true,
  staged: true,
  rootCaptured: false,
  deadlineExpired: null,
  checkSite: 'after-reply',
};

describe('Windows launch refusal observations', () => {
  // A retained native launch refuses before root capture. The decoder preserves
  // its closed observations without interpreting them as cleanup or success.
  it('frames the original closed refusal and keeps unrelated bytes out', () => {
    const retained: unknown[] = [];
    const decode = decodeClaudeCloseDiagnostics(
      () => {},
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      (value) => retained.push(value)
    );
    const line = prefix + JSON.stringify(row) + '\n';
    decode(Buffer.from(line.slice(0, 20)));
    decode(Buffer.from(line.slice(20)));
    expect(retained).toEqual([row]);
    expect(decodeWindowsLaunchRefusal(prefix + JSON.stringify(row))).toEqual(row);
  });

  it('retains only ordered budgets for a resume request-builder cutoff', () => {
    const timed = { ...row, phase: 'resume', reason: 'launch-deadline',
      rootCaptured: true, deadlineExpired: true, checkSite: 'request-builder',
      resumeBudgetMs: [20, 8, -3] };
    expect(decodeWindowsLaunchRefusal(prefix + JSON.stringify(timed))).toEqual(timed);
    for (const invalid of [
      { ...timed, phase: 'prepare' },
      { ...timed, checkSite: 'after-owner' },
      { ...timed, resumeBudgetMs: [8, 20, -3] },
      { ...timed, resumeBudgetMs: [20, 8, 1] },
      { ...timed, resumeBudgetMs: [20, 8, -3, 'private'] },
    ]) expect(decodeWindowsLaunchRefusal(prefix + JSON.stringify(invalid))).toBeUndefined();
  });

  // Untrusted stderr can contain extra fields or invalid enums. Every such row
  // is discarded so native observations never carry private identities.
  it('rejects extra data, malformed values, unknown enums and oversized rows', () => {
    for (const value of [
      { ...row, capability: 'private' },
      { ...row, phase: 'other' },
      { ...row, reason: 'raw error' },
      { ...row, dispatched: 1 },
      { ...row, checkSite: 'private/path' },
      { ...row, deadlineExpired: false },
    ]) {
      expect(decodeWindowsLaunchRefusal(prefix + JSON.stringify(value))).toBeUndefined();
    }
    expect(decodeWindowsLaunchRefusal(prefix + '{')).toBeUndefined();
    expect(decodeWindowsLaunchRefusal(prefix + 'x'.repeat(513))).toBeUndefined();
  });
});

// A slow synchronous verification leaves its last completed phase observable.
// Invalid timing values never become native launch or cleanup evidence.
it('validates bounded preallocation phase timings without identities', () => {
  const prefix = 'legacy-agent-host: windows-preallocation ';
  expect(
    decodeWindowsPreallocationTiming(
      prefix + JSON.stringify({ phase: 'broker-verified', elapsedMs: 25 })
    )
  ).toEqual({ phase: 'broker-verified', elapsedMs: 25 });
  for (const row of [
    { phase: 'other', elapsedMs: 1 },
    { phase: 'admitted', elapsedMs: -1 },
    { phase: 'admitted', elapsedMs: Infinity },
    { phase: 'admitted', elapsedMs: 1, path: 'private' },
  ])
    expect(decodeWindowsPreallocationTiming(prefix + JSON.stringify(row))).toBeUndefined();
});

it('only forwards closed chunk write observations', () => {
  const retained: unknown[] = [];
  const decode = createWindowsLaunchRefusalDecoder((value) => retained.push(value));
  const prefix = 'legacy-agent-host: windows-chunk-write ';
  const sample = { chunkRef: 'f'.repeat(24), outputQueueMs: 9954 };
  expect(decode(prefix + JSON.stringify(sample))).toBe(true);
  expect(decode(prefix + JSON.stringify({ ...sample, requestId: 'private' }))).toBe(false);
  expect(decode(prefix + JSON.stringify({ ...sample, outputQueueMs: -1 }))).toBe(false);
  expect(retained).toEqual([sample]);
});
