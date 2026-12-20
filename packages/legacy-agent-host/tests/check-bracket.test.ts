import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bracketedCheck,
  verificationBarrier,
  verificationFence,
  verificationInterval,
  verificationLockFence,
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

test('a check under a file lock is not skipped and repeats after the lock is released', () => {
  const g = counted();
  withCheckBracket(() => {
    g.check();
    verificationLockFence(() => {
      g.check();
      g.check();
    });
    verificationFence(() => g.check());
    g.check();
  });
  assert.equal(g.calls(), 3, 'opening, once under the lock, closing after the lock');
  withCheckBracket(() => {
    g.check();
    verificationLockFence(() => verificationBarrier());
    g.check();
  });
  assert.equal(g.calls(), 6, 'an effect under the lock makes the check after it run again');
});

test('an interval inside a bracket makes the next check run again', () => {
  const g = counted();
  withCheckBracket(() => {
    g.check();
    verificationInterval();
    g.check();
  });
  assert.equal(g.calls(), 3);
});

test('a nested asynchronous bracket is refused', () => {
  const g = counted();
  assert.throws(() => withCheckBracket(() => {
    g.check();
    withCheckBracket(async () => { g.check(); });
  }), /must run synchronously/);
});

test('a throw in the bracketed work or in its closing check leaves no bracket open', () => {
  const g = counted();
  assert.throws(() => withCheckBracket(() => {
    g.check();
    throw new Error('TEST-run');
  }), /TEST-run/);
  const before = g.calls();
  g.check();
  g.check();
  assert.equal(g.calls(), before + 2, 'outside a bracket every check runs again');
  let lose = false;
  const closing = counted();
  const owner = {};
  assert.throws(() => withCheckBracket(() => {
    bracketedCheck(owner, () => { if (lose) throw new Error('TEST-closing'); });
    lose = true;
  }), /TEST-closing/);
  closing.check();
  closing.check();
  assert.equal(closing.calls(), 2, 'no bracket survives a refused closing check');
});

test('a refusal under a file lock is not kept: the check after the lock runs again and refuses', () => {
  const g = counted();
  assert.throws(() => withCheckBracket(() => {
    g.check();
    g.lose();
    try {
      verificationLockFence(() => g.check());
    } catch {
      // The caller ignores the refusal under the lock; the next check must not be skipped.
    }
    g.check();
  }), /TEST-lost/);
  assert.equal(g.calls(), 3, 'opening, refused under the lock, refused again after it');
});

test('a reset inside a nested lock fence also resets every outer bracket level', () => {
  const g = counted();
  withCheckBracket(() => {
    g.check();
    verificationLockFence(() => {
      g.check();
      verificationLockFence(() => verificationBarrier());
      g.check();
    });
    g.check();
  });
  assert.equal(g.calls(), 5, 'opening, under the outer lock, after the inner reset, after the locks, closing');
});

test('a refusal caught inside a bracket makes every other owner run again', () => {
  const kept = counted();
  const lost = counted();
  lost.lose();
  withCheckBracket(() => {
    kept.check();
    assert.throws(() => lost.check(), /TEST-lost/);
    kept.check();
  });
  assert.equal(kept.calls(), 3, 'opening, after the caught refusal, closing');
});

test('an interval around Host-owned reads keeps the bracket, and its closing check still refuses a loss', () => {
  const g = counted();
  withCheckBracket(() => {
    g.check();
    verificationInterval('host-read');
    g.check();
  });
  assert.equal(g.calls(), 2, 'opening and closing only');
  assert.throws(() => withCheckBracket(() => {
    g.check();
    verificationInterval('host-read');
    g.lose();
    g.check();
  }), /TEST-lost/);
});
