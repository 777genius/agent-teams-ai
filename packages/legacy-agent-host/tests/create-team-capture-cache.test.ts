import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CreateTeamCaptureCache } from '../dist/composition/createTeamCaptureCache.js';

const capture = () => ({ assertCurrent() {} });

test('the capture is served only for the identical input and templates', () => {
  const cache = new CreateTeamCaptureCache();
  const held = capture();
  cache.put('prep', { draft: { name: 'a' } }, [{ provider: 'claude' }], held);
  assert.equal(cache.peek('prep', { draft: { name: 'a' } }, [{ provider: 'claude' }]), held);
  assert.equal(cache.peek('prep', { draft: { name: 'b' } }, [{ provider: 'claude' }]), undefined);
  assert.equal(cache.peek('prep', { draft: { name: 'a' } }, [{ provider: 'codex' }]), undefined);
  // A mismatch retires the entry: the original value is not served afterwards either.
  assert.equal(cache.peek('prep', { draft: { name: 'a' } }, [{ provider: 'claude' }]), undefined);
  assert.equal(cache.peek('other', {}, []), undefined);
});

test('an expired, replaced or deleted capture is never served', () => {
  let now = 1000;
  const cache = new CreateTeamCaptureCache({ maxAgeMs: 100, now: () => now });
  cache.put('prep', {}, [], capture());
  now += 101;
  assert.equal(cache.peek('prep', {}, []), undefined);
  const replacement = capture();
  cache.put('prep', {}, [], capture());
  cache.put('prep', {}, [], replacement);
  assert.equal(cache.peek('prep', {}, []), replacement);
  cache.delete('prep');
  assert.equal(cache.peek('prep', {}, []), undefined);
});

test('the cache keeps only the most recent preparations', () => {
  const cache = new CreateTeamCaptureCache({ limit: 2 });
  for (const id of ['a', 'b', 'c']) cache.put(id, {}, [], capture());
  assert.equal(cache.peek('a', {}, []), undefined);
  assert.ok(cache.peek('b', {}, []));
  assert.ok(cache.peek('c', {}, []));
});
