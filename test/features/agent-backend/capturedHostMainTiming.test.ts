import { performance } from 'node:perf_hooks';

import { timeMainCustodyPort } from '@features/agent-backend/main/infrastructure/capturedHostMainTiming';
import { addLogSink } from '@shared/utils/logger';
import { expect, it } from 'vitest';

it('keeps commit and prepare timings after a full 64-chunk staging transfer', async () => {
  const rows: (readonly unknown[])[] = [];
  const removeSink = addLogSink((row) => {
    if (row.namespace === 'Host:MainTiming') rows.push(row.args);
  });
  try {
    const port = timeMainCustodyPort({
      handle(call) {
        switch (call.operation) {
          case 'launch-chunk':
            return { operation: 'launch-chunk', offset: call.offset };
          case 'launch-commit':
            return { operation: 'launch-commit', state: 'committed' };
          case 'prepare':
            return { operation: 'prepare', root: { pid: 42, birth: '0000000000000001' } };
          default:
            throw new Error('Unexpected test operation');
        }
      },
      onReadable: () => () => {},
    });
    const receivedAt = performance.now();
    const admission = {
      deadline: receivedAt + 20_000,
      assertCurrent() {},
      transportTiming: { receivedAt, dispatchToReceiveMs: 0 },
    };
    const capability = 'test-staging';
    for (let offset = 0; offset < 64; offset++) {
      await port.handle({ operation: 'launch-chunk', capability, offset, bytes: 'AA==' }, admission);
    }
    await port.handle({ operation: 'launch-commit', capability }, admission);
    await port.handle({ operation: 'prepare', capability }, admission);

    const timingRow = (operation: string) => [
      'Main custody operation timing',
      expect.objectContaining({ operation, status: 'completed' }),
    ];
    expect(rows).toEqual([
      ...Array.from({ length: 12 }, () => timingRow('launch-chunk')),
      ['Main custody chunk timing truncated', { retainedSamples: 12 }],
      timingRow('launch-commit'),
      timingRow('prepare'),
    ]);
  } finally {
    removeSink();
  }
});
