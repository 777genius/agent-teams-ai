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
