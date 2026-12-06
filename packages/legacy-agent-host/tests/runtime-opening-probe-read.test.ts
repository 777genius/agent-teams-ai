import assert from 'node:assert/strict';
import { test } from 'node:test';

import { hasRuntimeOpening, registerRuntimeOpening } from '../dist/composition/createRuntimeLifecyclePorts.js';

const never = () => new Promise<void>(() => {});

test('a polling model-probe read is not a competing runtime opening', () => {
  const opening = new Set<Promise<unknown>>();
  void registerRuntimeOpening(opening, never(), { teamId: 'team-1', operation: 'probe.read' });
  assert.equal(hasRuntimeOpening(opening, 'team-1'), false);
});

test('other work on the same team and unscoped work still block', () => {
  const sameTeam = new Set<Promise<unknown>>();
  void registerRuntimeOpening(sameTeam, never(), { teamId: 'team-1', operation: 'probe.start' });
  assert.equal(hasRuntimeOpening(sameTeam, 'team-1'), true);
  assert.equal(hasRuntimeOpening(sameTeam, 'team-2'), false);
  const unscoped = new Set<Promise<unknown>>([never()]);
  assert.equal(hasRuntimeOpening(unscoped, 'team-1'), true);
});
