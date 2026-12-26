import assert from 'node:assert/strict';

import { afterEach, it as test, vi } from 'vitest';

import {
  beginRuntimeSourceTiming,
  completeRuntimeSourceTiming,
  markRuntimeSourceTiming,
} from '../../../packages/legacy-agent-host/src/diagnostics/runtimeSourceTiming';
import { createCapturedHostDiagnostics } from '../../../src/features/agent-backend/main/infrastructure/createCapturedHostDiagnostics';
import { createRuntimeSourceTimingObserver } from '../../../src/features/agent-backend/main/infrastructure/decodeRuntimeSourceTiming';
import { addLogSink } from '../../../src/shared/utils/logger';

import type { RuntimeSourceTimingFrame } from '../../../src/features/agent-backend/main/infrastructure/decodeRuntimeSourceTiming';
import type { LogSinkEntry } from '../../../src/shared/utils/logger';

const prefix = 'legacy-agent-host: runtime-source-timing/v1 ';
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test('Main retains the actual Host runtime-source frames only under the TEST opt-in', async () => {
  vi.stubEnv('LEGACY_DESKTOP_STARTUP_DIAGNOSTICS', '1');
  const written: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  });
  const owner = {};
  const finish = beginRuntimeSourceTiming(owner)!;
  markRuntimeSourceTiming(owner, 'qualification', 'entered');
  await completeRuntimeSourceTiming(owner, 'qualification', Promise.resolve());
  await Promise.resolve();
  finish();
  vi.mocked(process.stderr.write).mockRestore();
  const bytes = Buffer.from(written.join(''));
  assert.equal(written.length, 2);

  const entries: LogSinkEntry[] = [];
  const remove = addLogSink((entry) => {
    if (entry.namespace === 'Host:RuntimeSourceTiming') entries.push(entry);
  });
  try {
    const decode = createCapturedHostDiagnostics(() => 731);
    // Split inside the first frame: framing is retained across stderr chunks.
    decode(bytes.subarray(0, 20));
    decode(bytes.subarray(20));
    await Promise.resolve();
    const rows = entries.map((entry) => {
      assert.equal(entry.args[0], 'Runtime source timing');
      return entry.args[1] as { ordinal: number; elapsedMs: number };
    });
    assert.equal(rows.length, 2);
    const [entered, completed] = rows as [(typeof rows)[0], (typeof rows)[0]];
    assert.ok(Number.isSafeInteger(entered.ordinal) && entered.ordinal >= 1);
    assert.ok(completed.elapsedMs >= entered.elapsedMs);
    assert.deepEqual(rows, [
      {
        ordinal: entered.ordinal,
        phase: 'qualification',
        edge: 'entered',
        elapsedMs: entered.elapsedMs,
        hostPid: 731,
      },
      {
        ordinal: entered.ordinal,
        phase: 'qualification',
        edge: 'completed',
        elapsedMs: completed.elapsedMs,
        hostPid: 731,
      },
    ]);
    vi.stubEnv('LEGACY_DESKTOP_STARTUP_DIAGNOSTICS', '');
    createCapturedHostDiagnostics(() => 731)(bytes);
    await Promise.resolve();
    assert.equal(entries.length, 2);
  } finally {
    remove();
  }
});

test('untrusted stderr keeps only the closed tuple shape and bounded lines', () => {
  const frames: RuntimeSourceTimingFrame[] = [];
  const observe = createRuntimeSourceTimingObserver((frame) => {
    frames.push(frame);
  });
  const line = (value: unknown) => prefix + JSON.stringify(value) + '\n';
  observe(
    Buffer.from(
      [
        prefix + '{not json}\n',
        line([1, 'unknown-phase', 'entered', 1]),
        line([1, 'qualification', 'entered', 1, 'extra']),
        line([33, 'qualification', 'entered', 1]),
        line([1, 'qualification', 'entered', -1]),
        line({ ordinal: 1, phase: 'qualification', edge: 'entered', elapsedMs: 1 }),
        'unrelated Host stderr line\n',
      ].join('')
    )
  );
  // An overlong unterminated line is discarded through its newline across chunks.
  observe(
    Buffer.from(prefix + JSON.stringify([1, 'qualification', 'entered', 1]) + 'x'.repeat(600))
  );
  observe(
    Buffer.from(
      'tail\n' + line([2, 'candidate-verification', 'completed', 25]) + line([0, 'truncated'])
    )
  );
  assert.deepEqual(frames, [
    { ordinal: 2, phase: 'candidate-verification', edge: 'completed', elapsedMs: 25 },
    { ordinal: 0, phase: 'truncated' },
  ]);
  for (let index = 0; index < 300; index++)
    observe(Buffer.from(line([1, 'predecessor', 'entered', index])));
  assert.equal(frames.length, 256);
});
