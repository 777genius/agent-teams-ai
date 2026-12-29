import { describe, expect, it } from 'vitest';

import {
  createUnexpectedHostHoldDecoder,
  decodeUnexpectedHostHold,
} from './decodeUnexpectedHostHold';

describe('decodeUnexpectedHostHold', () => {
  it('keeps the operation, error class and phrase of a Host hold line', () => {
    expect(
      decodeUnexpectedHostHold(
        'legacy-agent-host: unexpected-hold liveRoster.capture TypeError bad input\n'
      )
    ).toEqual({ operation: 'liveRoster.capture', error: 'TypeError', message: 'bad input' });
    expect(
      decodeUnexpectedHostHold(
        'legacy-agent-host: unexpected-hold runtimeSource.current.observe HostError'
      )
    ).toEqual({ operation: 'runtimeSource.current.observe', error: 'HostError', message: null });
  });

  it('discards a line that could carry a path, id or number', () => {
    for (const line of [
      'legacy-agent-host: unexpected-hold op Error C:\\Users\\name',
      'legacy-agent-host: unexpected-hold op Error id 42',
      'legacy-agent-host: unexpected-hold op/x Error',
      'legacy-agent-host: something-else op Error',
    ])
      expect(decodeUnexpectedHostHold(line)).toBeUndefined();
  });
});

describe('createUnexpectedHostHoldDecoder', () => {
  it('claims every hold line and hands only a valid record to retain', async () => {
    const retained: unknown[] = [];
    const decode = createUnexpectedHostHoldDecoder((value) => {
      retained.push(value);
    });
    expect(decode('legacy-agent-host: unexpected-hold catalog.lane HostError\n')).toBe(true);
    expect(decode('legacy-agent-host: unexpected-hold op Error id 42')).toBe(true);
    expect(decode('legacy-agent-host: preparation-timing {}')).toBe(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(retained).toEqual([{ operation: 'catalog.lane', error: 'HostError', message: null }]);
  });
});
