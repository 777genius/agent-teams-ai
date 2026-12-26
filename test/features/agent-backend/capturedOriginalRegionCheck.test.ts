// @vitest-environment node
import { expect, it } from 'vitest';

import { createOriginalRegionCheck } from '../../../src/features/agent-backend/main/infrastructure/capturedOriginalRegionCheck';

class Refused extends Error {}
const refuse = (): never => {
  throw new Refused('TEST refused');
};

function physicalOriginal() {
  const state = { reads: 0, substituted: false };
  const check = () => {
    state.reads++;
    if (state.substituted) throw new Error('TEST substituted profile');
  };
  return { state, check };
}

it('a pass reads the original once at its first check and once more when it closes', async () => {
  const { state, check } = physicalOriginal();
  const original = createOriginalRegionCheck(check, refuse, true);
  await original.pass(async () => {
    for (let index = 0; index < 100; index++) {
      original.current();
      await Promise.resolve();
    }
  });
  expect(state.reads).toBe(2);
  original.current();
  expect(state.reads).toBe(3);
});

it('a substitution after the first check of a pass is refused by the pass itself, without a caller check', async () => {
  const { state, check } = physicalOriginal();
  const original = createOriginalRegionCheck(check, refuse, true);
  let finished = false;
  await expect(
    original.pass(async () => {
      original.current();
      state.substituted = true;
      await Promise.resolve();
      original.current();
      finished = true;
      return 'TEST prepared';
    })
  ).rejects.toThrow('TEST substituted profile');
  // The work itself completed: only the pass's own closing check stood between it and its caller.
  expect(finished).toBe(true);
  expect(() => original.current()).toThrow(Refused);
});

it('a synchronous region refuses a substitution between its first and closing checks', () => {
  const { state, check } = physicalOriginal();
  const original = createOriginalRegionCheck(check, refuse);
  expect(() =>
    original.region(() => {
      original.current();
      state.substituted = true;
      original.current();
    })
  ).toThrow('TEST substituted profile');
  expect(state.reads).toBe(2);
  // Without lostIsFinal a later physical check runs again and observes the current state.
  state.substituted = false;
  original.current();
  expect(state.reads).toBe(3);
});

it('a keyed check is shared inside a pass and refused by the closing check after a change', async () => {
  const { check } = physicalOriginal();
  const original = createOriginalRegionCheck(check, refuse);
  const grant = { reads: 0, changed: false };
  const grantCheck = () => {
    grant.reads++;
    if (grant.changed) throw new Error('TEST changed grant');
  };
  await original.pass(async () => {
    for (let index = 0; index < 10; index++) {
      original.guard('TEST-grant', grantCheck);
      await Promise.resolve();
    }
  });
  // Once inside the pass and once more by its closing check.
  expect(grant.reads).toBe(2);
  original.guard('TEST-grant', grantCheck);
  expect(grant.reads).toBe(3);
  await expect(
    original.pass(async () => {
      original.guard('TEST-grant', grantCheck);
      grant.changed = true;
      await Promise.resolve();
      original.guard('TEST-grant', grantCheck);
    })
  ).rejects.toThrow('TEST changed grant');
});
