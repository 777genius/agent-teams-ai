import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bracketedCheck,
  verificationBarrier,
  withCheckBracket,
} from '../dist/adapters/fs/verificationPass.js';

function counted() {
  let calls = 0, current = true;
  const owner = {};
  const check = () => bracketedCheck(owner, () => {
    calls++;
    if (!current) throw new Error('TEST-lost');
  });
  return { check, calls: () => calls, lose: () => { current = false; } };
}

test('outside a bracket every check runs; inside one a repeat is skipped and closed in full', () => {
  const g = counted();
  g.check();
  g.check();
  assert.equal(g.calls(), 2);
  withCheckBracket(() => {
    g.check();
    g.check();
    g.check();
    assert.equal(g.calls(), 3, 'the first check of the bracket runs, its repeats do not');
  });
  assert.equal(g.calls(), 4, 'the closing check runs once more after the bracketed work');
});

test('a loss after the opening check is refused by the closing check of the same call', () => {
  const g = counted();
  assert.throws(() => withCheckBracket(() => {
    g.check();
    g.lose();
    g.check();
  }), /TEST-lost/);
  assert.throws(() => g.check(), /TEST-lost/, 'a refusal is never kept as a success');
});

test('an effect inside a bracket makes the next check run again; async work is refused', async () => {
  const g = counted();
  withCheckBracket(() => {
    g.check();
    verificationBarrier();
    g.check();
  });
  assert.equal(g.calls(), 3);
  assert.throws(() => withCheckBracket(async () => { g.check(); }), /must run synchronously/);
});
