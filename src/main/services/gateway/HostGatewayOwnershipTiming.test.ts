import { formatPersistentLogMessage } from '@main/utils/persistentAppLog';
import { expect, it } from 'vitest';

import { createHostGatewayOwnershipTiming } from './HostGatewayOwnershipTiming';

// A slow complete product read remains distinct from capture and uniqueness.
// The real persistent formatter preserves only the fresh diagnostic phase join.
it('retains bounded phase duration through the existing privacy sink', () => {
  const rows: unknown[] = [];
  let time = 10;
  const observe = createHostGatewayOwnershipTiming(
    (v) => rows.push(v),
    () => time
  );
  observe('capture-started');
  time = 25;
  observe('capture-returned');
  time = 23550;
  observe('product-returned');
  const retained = rows.map((v) => JSON.parse(formatPersistentLogMessage([v])));
  expect(retained).toEqual(rows);
  expect(retained[2]).toMatchObject({ stage: 'product-returned', elapsedMs: 23540 });
  expect(retained[0].readId).toMatch(/^[a-f0-9]{64}$/);
  for (let i = 0; i < 10; i++) observe('uniqueness-returned');
  expect(rows).toHaveLength(8);
  expect(() =>
    createHostGatewayOwnershipTiming(() => {
      throw new Error('private');
    })('capture-started')
  ).not.toThrow();
});
