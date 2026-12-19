import assert from 'node:assert/strict';
import { test } from 'node:test';

import { hasRuntimeOpening, registerRuntimeOpening } from '../dist/composition/createRuntimeLifecyclePorts.js';

const never = () => new Promise<void>(() => {});

test('a polling model-probe read or waiting status is not a competing runtime opening', () => {
  for (const operation of ['probe.read', 'probe.status']) {
    const opening = new Set<Promise<unknown>>();
    void registerRuntimeOpening(opening, never(), { teamId: 'team-1', operation });
    assert.equal(hasRuntimeOpening(opening, 'team-1'), false, operation);
  }
});

test('other work on the same team and unscoped work still block', () => {
  const sameTeam = new Set<Promise<unknown>>();
  void registerRuntimeOpening(sameTeam, never(), { teamId: 'team-1', operation: 'probe.start' });
  assert.equal(hasRuntimeOpening(sameTeam, 'team-1'), true);
  const cleanup = new Set<Promise<unknown>>();
  void registerRuntimeOpening(cleanup, never(), { teamId: 'team-1', operation: 'probe.cancel' });
  assert.equal(hasRuntimeOpening(cleanup, 'team-1'), true);
  assert.equal(hasRuntimeOpening(sameTeam, 'team-2'), false);
  const unscoped = new Set<Promise<unknown>>([never()]);
  assert.equal(hasRuntimeOpening(unscoped, 'team-1'), true);
});
