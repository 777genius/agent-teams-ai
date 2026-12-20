import { formatPersistentLogMessage } from '@main/utils/persistentAppLog';
import { expect, it } from 'vitest';

import { createGatewayBindingReadDiagnostic } from './gatewayBindingReadDiagnostic';

// One read stalls after ownership resolution. Its finite phase measurements
// retain only a generated observation key, and logging failures stay passive.
it('bounds phases and omits selected names, values and errors', () => {
  const rows: unknown[] = [];
  let clock = 100;
  const observe = createGatewayBindingReadDiagnostic(
    (row) => rows.push(row),
    () => clock
  );
  observe('admitted');
  clock = 125;
  observe('ownership-returned');
  expect(rows).toEqual([
    { readId: expect.any(String), stage: 'admitted', elapsedMs: 0 },
    { readId: expect.any(String), stage: 'ownership-returned', elapsedMs: 25 },
  ]);
  expect((rows[0] as { readId: string }).readId).toBe((rows[1] as { readId: string }).readId);
  for (let i = 0; i < 20; i++) observe('failed');
  expect(rows).toHaveLength(8);
  const broken = createGatewayBindingReadDiagnostic(() => {
    throw new Error('private');
  });
  expect(() => broken('failed')).not.toThrow();
});

// Privacy scrubbing removes raw UUIDs from durable logs. Hashing the fresh
// diagnostic nonce preserves only this request's phase join through that sink.
it('preserves its opaque phase join through the real persistent log formatter', () => {
  const rows: { readId: string; stage: string; elapsedMs: number }[] = [];
  const observe = createGatewayBindingReadDiagnostic((row) => rows.push(row));
  observe('admitted');
  observe('bindings-returned');
  const roundtrip = rows.map((row) => JSON.parse(formatPersistentLogMessage([row])));
  expect(roundtrip).toEqual(rows);
  expect(roundtrip[0].readId).toMatch(/^[a-f0-9]{64}$/);
  expect(roundtrip[0].readId).toBe(roundtrip[1].readId);
});
