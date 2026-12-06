import assert from 'node:assert/strict';
import { Hash } from 'node:crypto';
import { test } from 'node:test';
import { readProviderAuthMethods } from '../dist/adapters/providers/readProviderAuthMethods.js';
import { ClaudeAuthenticationCoordinator } from '../dist/composition/ClaudeAuthenticationCoordinator.js';
import { claudeManagementProfileSchema } from '../dist/management/profile.js';

test('native auth method indices stay original while public form metadata omits unknown extensions', () => {
  const result = readProviderAuthMethods([{ type: 'future-type', secretExtension: 'TEST-secret' }, {
    type: 'oauth', label: 'TEST browser', secretExtension: 'TEST-secret', prompts: [{
      type: 'select', key: 'plan', message: 'TEST plan', options: [{ label: 'TEST work', value: 'work', secretExtension: 'TEST-secret' }],
      when: { key: 'account', op: 'eq', value: 'TEST-team' }, secretExtension: 'TEST-secret',
    }],
  }]);
  assert.equal(result[0]?.methodIndex, 1);
  assert.equal(result[0]?.supported, true);
  assert.equal(result[0]?.prompts[0]?.when?.op, 'eq');
  assert.equal(JSON.stringify(result).includes('TEST-secret'), false);
});

test('unknown prompt or conditional semantics disable that auth method instead of omitting required fields', () => {
  const result = readProviderAuthMethods([
    { type: 'api', label: 'TEST supported' },
    { type: 'oauth', prompts: [{ type: 'future-widget', key: 'TEST-required' }] },
    { type: 'oauth', prompts: [{ type: 'text', key: 'TEST-field', when: { key: 'a', op: 'future-operator', value: 'b' } }] },
  ]);
  assert.deepEqual(result.map((method) => [method.methodIndex, method.supported]), [[0, true], [1, false], [2, false]]);
});

test('bounded native auth metadata refuses oversized arrays', () => {
  assert.throws(() => readProviderAuthMethods(Array(129).fill({ type: 'api' })));
});

test('empty optional placeholder and option hint are valid native form metadata', () => {
  const result = readProviderAuthMethods([{ type: 'api', prompts: [{ type: 'text', key: 'TEST-key', placeholder: '' },
    { type: 'select', key: 'TEST-plan', options: [{ label: 'TEST work', value: 'work', hint: '' }] }] }]);
  assert.equal(result[0]?.supported, true);
  assert.equal(result[0]?.prompts[0]?.placeholder, '');
  assert.equal(result[0]?.prompts[1]?.options[0]?.hint, '');
});

test('Claude private profile admission keeps canonical equality and refuses changes without raw-profile SHA', t => {
  const secret = 'PRIVATE-Claude-auth-environment-token', update = Hash.prototype.update;
  let rawProfileHashes = 0;
  const hashes = t.mock.method(Hash.prototype, 'update', function (
    this: import('node:crypto').Hash, ...args: Parameters<typeof update>
  ) {
    const data: unknown = args[0];
    const input = typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8') : '';
    if (input.includes(secret)) rawProfileHashes++;
    return Reflect.apply(update, this, args);
  });
  const profile = claudeManagementProfileSchema.parse({
    provider: 'claude', sdkRevision: '0.3.305', profileId: 'TEST-auth-profile',
    accountBinding: 'TEST-auth-account', configRevision: 'TEST-auth-config',
    configNamespace: 'native-default', timeoutMs: 1000, cwd: process.cwd(),
    environment: { HOME: process.cwd(), PATH: 'TEST-no-native-launch', ANTHROPIC_API_KEY: secret },
    executable: { path: process.execPath, sha256: 'a'.repeat(64) },
  });
  let current = true, writerChecks = 0;
  const coordinator = new ClaudeAuthenticationCoordinator([], () =>
    assert.fail('profile admission does not select an OAuth target'), () => {
    writerChecks++;
    if (!current) throw new Error('TEST writer revoked');
  }, () => assert.fail('profile admission never allocates a native process'));
  const original = structuredClone(profile);
  coordinator.admitProfile(profile);
  coordinator.admitProfile({
    ...original, settingSources: undefined,
    environment: Object.fromEntries(Object.entries(original.environment).reverse()),
  });
  profile.environment.ANTHROPIC_API_KEY = secret + '-changed';
  assert.throws(() => coordinator.admitProfile(profile), { code: 'conflict' });
  assert.throws(() => coordinator.admitProfile({ ...original, configRevision: 'TEST-other-config' }),
    { code: 'conflict' });
  coordinator.admitProfile(original);
  current = false;
  assert.throws(() => coordinator.admitProfile(original), /TEST writer revoked/u);
  current = true;
  coordinator.seal();
  assert.throws(() => coordinator.admitProfile(original), { code: 'held' });
  assert.equal(writerChecks, 7, 'every admission rechecks the actual writer');
  assert.equal(rawProfileHashes, 0, 'private auth profile equality creates no raw-profile fingerprint');
  hashes.mock.restore();
});
