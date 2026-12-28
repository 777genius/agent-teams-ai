import assert from 'node:assert/strict';
import test from 'node:test';
import { isConstrainedEffectBudget, isLowEffectBudget } from '../utils/effectBudget.ts';

test('moderate or privacy-clamped device hints reduce quality without disabling effects', () => {
  const device = { hardwareConcurrency: 4, deviceMemory: 4 } as Navigator & { deviceMemory: number };
  assert.equal(isLowEffectBudget(device), false);
  assert.equal(isConstrainedEffectBudget(device), true);
});

test('very limited devices and explicit data saving keep the lightweight fallback', () => {
  assert.equal(isLowEffectBudget({ hardwareConcurrency: 2 } as Navigator), true);
  assert.equal(isLowEffectBudget({ hardwareConcurrency: 8, connection: { saveData: true } } as Navigator & { connection: { saveData: boolean } }), true);
});
