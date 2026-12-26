import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasOtherLiveGroupMembers } from './group-members.mts';

test('ignores zombies, the supervisor, its probe and unrelated groups', () => {
  const listing = `
    100 100 S
    101 100 Z+
    102 100 R
    103 200 S
  `;
  assert.equal(hasOtherLiveGroupMembers(listing, 100, new Set([100, 102])), false);
  assert.equal(hasOtherLiveGroupMembers(`${listing}\n104 100 S`, 100, new Set([100, 102])), true);
  assert.equal(hasOtherLiveGroupMembers(listing, 200, new Set()), true);
});
