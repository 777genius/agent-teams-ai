import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateWindowsCredentialAcls } from '../dist/adapters/providers/OpenCodeV1WindowsCredentialAcl.js';

const user = 'S-1-5-21-1-2-3-1001', other = 'S-1-5-21-1-2-3-1002';
const paths = ['C:\\TEST\\credentials', 'C:\\TEST', 'C:\\', 'C:\\TEST\\credentials\\model.key'];
const rule = (sid: string, rights: number, type = 'Allow', inheritOnly = false) => ({ sid, rights, type, inheritOnly });
const privateRules = [rule(user, 0x1f01ff), rule('S-1-5-18', 0x1f01ff)];
const rows = () => paths.map((path, index) => ({ path, userSid: user, ownerSid: user,
  rules: index === 1 || index === 2 ? [...privateRules, rule('S-1-1-0', 1 | 128 | 131072)] : [...privateRules] }));

test('Windows credential ACLs bind the private leaf and directory to the same current user', () => {
  assert.doesNotThrow(() => validateWindowsCredentialAcls(paths, rows()));
  const mutations: Array<(values: ReturnType<typeof rows>) => void> = [
    value => { value[0]!.rules.push(rule('S-1-1-0', 1)); },
    value => { value[3]!.rules.push(rule('S-1-1-0', 1)); },
    value => { value[1]!.rules.push(rule('S-1-1-0', 2)); },
    value => { value[2]!.rules.push(rule('S-1-1-0', 64)); },
    value => { value[0]!.ownerSid = other; },
    value => { value[3]!.userSid = other; },
    value => { value[3]!.path = paths[0]!; },
    value => { value[3]!.rules = []; },
    value => { value[1]!.rules.push(rule('not-a-sid', 1)); },
  ];
  for (const mutate of mutations) { const value = rows(); mutate(value); assert.throws(() => validateWindowsCredentialAcls(paths, value)); }
  assert.throws(() => validateWindowsCredentialAcls(paths, rows().slice(0, 3)));
  assert.throws(() => validateWindowsCredentialAcls(paths, null));
});
