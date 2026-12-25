import assert from 'node:assert/strict';
import test from 'node:test';

import {
  classifyCredentialFailure,
  settleCredentialFailure,
} from '../dist/adapters/providers/openCodeV2CredentialFailure.js';

const base = {
  failure: 'provider-error' as const,
  published: true,
  nativeConnected: true,
  earlierKey: false,
};
function cleanup(overrides: Partial<{ discard: boolean; removed: boolean; present: boolean | undefined }> = {}) {
  const calls: string[] = [];
  return {
    calls,
    discardNativeCopy: async () => { calls.push('discard'); return overrides.discard ?? true; },
    removeOwnKey: () => { calls.push('remove'); return overrides.removed ?? true; },
    fileHasKey: () => overrides.present,
  };
}

test('a published first key is final only after the native copy and the file key are both gone', async () => {
  const ok = cleanup();
  assert.deepEqual(await settleCredentialFailure({ ...base, ...ok }), { failure: 'provider-error', previousKey: 'none' });
  assert.deepEqual(ok.calls, ['remove', 'discard']);
  const copyStays = cleanup({ discard: false });
  assert.equal(await settleCredentialFailure({ ...base, ...copyStays }), undefined);
  assert.deepEqual(copyStays.calls, ['remove', 'discard'], 'the active file key is removed first');
  const notRemoved = cleanup({ removed: false });
  assert.equal(await settleCredentialFailure({ ...base, ...notRemoved }), undefined);
  assert.deepEqual(notRemoved.calls, ['remove'], 'a copy is not discarded while the file key stays');
});

test('a published key next to an earlier one is never final: nothing is restored', async () => {
  const kept = cleanup();
  assert.equal(await settleCredentialFailure({ ...base, earlierKey: true, ...kept }), undefined);
  assert.deepEqual(kept.calls, [], 'the retained record of an unfinished intent is never discarded');
});

test('an unpublished failure reports the earlier key only as observed in the file', async () => {
  const unpublished = { ...base, published: false };
  assert.deepEqual(
    await settleCredentialFailure({ ...unpublished, earlierKey: true, ...cleanup({ present: true }) }),
    { failure: 'provider-error', previousKey: 'kept' }
  );
  assert.deepEqual(await settleCredentialFailure({ ...unpublished, ...cleanup({ present: false }) }),
    { failure: 'provider-error', previousKey: 'none' });
  // An outside writer placed a key meanwhile: the "no key at all" claim would be false.
  assert.equal(await settleCredentialFailure({ ...unpublished, ...cleanup({ present: true }) }), undefined);
  assert.equal(await settleCredentialFailure({ ...unpublished, ...cleanup({ present: undefined }) }), undefined);
  assert.equal(await settleCredentialFailure({ ...unpublished, earlierKey: true, ...cleanup({ present: false }) }), undefined);
});

test('no native copy means nothing to discard', async () => {
  const none = cleanup({ present: false });
  assert.deepEqual(
    await settleCredentialFailure({ ...base, published: false, nativeConnected: false, ...none }),
    { failure: 'provider-error', previousKey: 'none' }
  );
  assert.deepEqual(none.calls, []);
});

test('causes follow what was observed, and probe time excludes cleanup', () => {
  const at = { hostStarted: true, readingCatalog: false, probeStartedAt: 0, probeEndedAt: 0, probeTimeoutMs: 90_000 };
  assert.equal(classifyCredentialFailure({ ...at, hostStarted: false }), 'runtime-unavailable');
  assert.equal(classifyCredentialFailure(at), 'provider-error');
  assert.equal(classifyCredentialFailure({ ...at, readingCatalog: true }), 'no-usable-model');
  assert.equal(classifyCredentialFailure({ ...at, probeStartedAt: 1_000, probeEndedAt: 91_000 }), 'verification-timeout');
  assert.equal(classifyCredentialFailure({ ...at, probeStartedAt: 1_000, probeEndedAt: 5_000 }), 'provider-error');
});
