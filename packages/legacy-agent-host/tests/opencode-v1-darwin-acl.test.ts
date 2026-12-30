import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateDarwinCredentialAclListing } from '../dist/adapters/providers/OpenCodeV1DarwinCredentialAcl.js';

const targets = [{ path: '/private ancestor', privateObject: false }, { path: '/private ancestor/key', privateObject: true }];
const header = (path: string, directory = false) => `${directory ? 'd' : '-'}rwx------  1 owner group 1 Jan 1 00:00 ${path}`;
const ancestor = header(targets[0]!.path, true), key = header(targets[1]!.path);
const check = (lines: string[]) => validateDarwinCredentialAclListing(lines.join('\n') + '\n', targets, 'owner');

test('macOS ACL listing binds every object in exact input order', () => {
  assert.doesNotThrow(() => check([ancestor, ' 0: group:everyone allow read,search', key, ' 0: user:owner allow read,write']));
  for (const malformed of [[key, ancestor], [ancestor], [ancestor, key, key], [ancestor, 'garbage', key],
    [ancestor.replace('/private ancestor', '/different'), key], [ancestor, ' 0: group:everyone allow write', key],
    [ancestor, key, ' 0: group:everyone allow read']]) {
    assert.throws(() => check(malformed));
  }
});
