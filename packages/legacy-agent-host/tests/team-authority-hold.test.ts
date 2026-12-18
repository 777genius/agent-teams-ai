import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import {
  passObservation,
  verificationEpoch,
  verificationFrameDepth,
  withVerificationPass,
} from '../dist/adapters/fs/verificationPass.js';
import { teamAuthorityCounters } from '../dist/diagnostics/teamAuthorityCounters.js';

import type { TestContext } from 'node:test';

function stores(t: TestContext, name: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), name)));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const first = new TeamOwnerStore(root, 'test-hold');
  const second = new TeamOwnerStore(root, 'test-hold', { createNamespace: false });
  return { root, first, second, lock: join(first.directory, 'authority.lock') };
}

const counted = <T>(run: () => T) => {
  const before = teamAuthorityCounters();
  const value = run();
  const after = teamAuthorityCounters();
  return { value, locks: after.locks - before.locks, scans: after.scans - before.scans };
};

test('one authority hold acquires the Team lock once for every fence of its namespace', (t) => {
  const { first, second, lock } = stores(t, 'TEST-team-hold-once-');
  const separate = counted(() => {
    for (let index = 0; index < 4; index++) first.fenced(() => second.read('state.json'));
  });
  assert.equal(separate.locks, 4, 'without a hold every fence acquires the lock');
  const epochs: number[] = [];
  const held = counted(() =>
    first.holdAuthority(() => {
      assert.equal(existsSync(lock), true, 'the hold publishes the original lock');
      assert.equal(verificationFrameDepth(), 0, 'the hold itself opens no verification frame');
      for (const store of [first, second, first, second]) {
        epochs.push(verificationEpoch());
        store.fenced(() => {
          assert.equal(verificationFrameDepth(), 1, 'each joined fence opens its own frame');
          store.fenced(() => assert.equal(verificationFrameDepth(), 2));
        });
      }
      epochs.push(verificationEpoch());
      return true;
    })
  );
  assert.equal(held.value, true);
  assert.equal(held.locks, 1, 'four fences through two stores share the one held lock');
  // The hold's own preflight census and its locked owner rescan; joined fences compare identities.
  assert.equal(held.scans, 2, 'an unchanged namespace is not enumerated again by joined fences');
  assert.ok(
    epochs.every((epoch, index) => index === 0 || epoch > epochs[index - 1]!),
    'every joined fence is a verification boundary'
  );
  assert.equal(existsSync(lock), false, 'the lock is released when the hold returns');
  assert.equal(counted(() => second.fenced(() => true)).locks, 1, 'nothing is held afterwards');
});

test('a joined fence body never shares observations with the pass around it', (t) => {
  const { first } = stores(t, 'TEST-team-hold-boundary-');
  const owner = {};
  let observed = 0;
  const observe = () => passObservation(owner, 'TEST', () => ++observed);
  first.holdAuthority(() =>
    withVerificationPass(() => {
      assert.equal(observe(), 1);
      assert.equal(observe(), 1, 'one pass shares one observation');
      first.fenced(() => {
        assert.equal(observe(), 2, 'a fence body starts without the outer pass');
        assert.equal(observe(), 3, 'and opens none of its own');
      });
      assert.equal(observe(), 4, 'after the fence the outer pass observes again');
    })
  );
});

test('a namespace change during a hold is refused by the next joined fence', (t) => {
  const { root, first, second, lock } = stores(t, 'TEST-team-hold-change-');
  const team = join(root, 'teams', 'test-hold');
  const ambient = join(root, 'TEST-ambient');
  mkdirSync(ambient);
  // Coarse directory clocks: keep the late insertion observable (see team-owner-store-fence).
  const past = new Date(Date.now() - 60_000);
  utimesSync(team, past, past);
  let entered = false;
  assert.throws(
    () =>
      first.holdAuthority(() => {
        first.fenced(() => true);
        symlinkSync(ambient, join(team, 'TEST-foreign'), process.platform === 'win32' ? 'junction' : 'dir');
        second.fenced(() => {
          entered = true;
        });
      }),
    { code: 'hold' }
  );
  assert.equal(entered, false, 'the changed namespace is checked before the body runs');
  assert.equal(existsSync(lock), false, 'a refused hold releases the lock');
});

test('a hold refuses an asynchronous check and leaves nothing held', async (t) => {
  const { first, second, lock } = stores(t, 'TEST-team-hold-async-');
  let settled = false;
  assert.throws(
    () =>
      first.holdAuthority(() =>
        Promise.resolve().then(() => {
          settled = true;
        })
      ),
    { code: 'hold' }
  );
  assert.equal(existsSync(lock), false);
  await Promise.resolve();
  assert.equal(settled, true);
  assert.throws(() => first.holdAuthority(() => { throw new Error('TEST failure'); }), /TEST failure/);
  assert.equal(existsSync(lock), false, 'a failing check releases the lock');
  assert.equal(counted(() => second.fenced(() => true)).locks, 1, 'a later fence acquires its own lock');
});

test('a hold inside a fence body or another hold acquires nothing', (t) => {
  const { first } = stores(t, 'TEST-team-hold-nested-');
  const inside = counted(() =>
    first.fenced(() => first.holdAuthority(() => first.holdAuthority(() => first.fenced(() => 1))))
  );
  assert.equal(inside.value, 1);
  assert.equal(inside.locks, 1, 'only the outer fence acquires the lock');
});

test('a joined fence refused by its namespace check ends the verdicts of the pass around it', (t) => {
  const { root, first, second, lock } = stores(t, 'TEST-team-hold-refusal-');
  const team = join(root, 'teams', 'test-hold');
  const ambient = join(root, 'TEST-ambient');
  mkdirSync(ambient);
  const past = new Date(Date.now() - 60_000);
  utimesSync(team, past, past);
  const owner = {};
  let observed = 0;
  const observe = () => passObservation(owner, 'TEST', () => ++observed);
  first.holdAuthority(() =>
    withVerificationPass(() => {
      assert.equal(observe(), 1);
      assert.equal(observe(), 1);
      symlinkSync(ambient, join(team, 'TEST-foreign'), process.platform === 'win32' ? 'junction' : 'dir');
      const epoch = verificationEpoch();
      assert.throws(() => second.fenced(() => assert.fail('the body never runs')), { code: 'hold' });
      assert.ok(verificationEpoch() > epoch, 'the refusal before the fence boundary moves the epoch');
      assert.equal(observe(), 2, 'nothing observed before the refusal is reused after it');
    })
  );
  assert.equal(existsSync(lock), false);
});

test('a hold inside another store fence body joins nothing: that store fence is refused', (t) => {
  const { first, second } = stores(t, 'TEST-team-hold-foreign-body-');
  let entered = false;
  const nested = counted(() =>
    first.fenced(() => {
      assert.throws(() =>
        second.holdAuthority(() =>
          second.fenced(() => {
            entered = true;
          })
        )
      );
      return true;
    })
  );
  assert.equal(nested.value, true);
  assert.equal(nested.locks, 1, 'the hold acquires nothing inside the other store body');
  assert.equal(entered, false, 'the non-reentrant lock of the other store is never shared');
  assert.equal(counted(() => second.fenced(() => true)).locks, 1, 'the outer lock was released');
});
