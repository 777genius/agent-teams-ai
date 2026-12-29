import assert from 'node:assert/strict';
import test from 'node:test';
import { createDesktopProofCurrencyBudget } from './desktop-proof-currency-budget.ts';

test('proof currency checks reach the ownership check only once per interval, plus both ends', () => {
  let clock = 0, owned = 0;
  const budget = createDesktopProofCurrencyBudget(() => { owned++; }, { label: 'proof', budgetMs: 10_000, now: () => clock });
  assert.equal(owned, 1);
  for (let index = 0; index < 5000; index++) { clock += 1; budget.check(); }
  assert.equal(owned, 1 + 5, 'one ownership check per 1000ms of 5000 checks');
  assert.deepEqual(budget.finish(), { label: 'proof', elapsedMs: 5000, currencyChecks: 5000, ownershipChecks: 7 });
});

test('proof currency fails with closed facts once its budget is spent, even inside one synchronous loop', () => {
  let clock = 0;
  const budget = createDesktopProofCurrencyBudget(() => {}, { label: 'final source proof', budgetMs: 100, now: () => clock });
  assert.throws(() => { for (;;) { clock += 10; budget.check(); } },
    /final source proof exceeded its 100ms budget: .*"currencyChecks":11/u);
});

test('a lost renderer owner still fails the proof at the next interval and at the end', () => {
  let clock = 0, alive = true;
  const owner = () => { assert.ok(alive, 'owner lost'); };
  const budget = createDesktopProofCurrencyBudget(owner, { label: 'proof', budgetMs: 10_000, now: () => clock });
  alive = false;
  clock = 500; budget.check();
  clock = 1000; assert.throws(() => budget.check(), /owner lost/u);
  assert.throws(() => budget.finish(), /owner lost/u);
});
