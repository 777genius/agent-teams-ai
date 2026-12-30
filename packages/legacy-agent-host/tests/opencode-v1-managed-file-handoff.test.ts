import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { captureOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { isCapturedV1ManagedFile, OpenCodeV2CredentialScope } from '../dist/adapters/providers/OpenCodeV2CredentialScope.js';

function fixture(base = tmpdir()) {
  const root = realpathSync(mkdtempSync(join(base, 'TEST-v1-file-handoff-')));
  const home = join(root, 'home'), data = join(root, 'data'), cwd = join(root, 'project');
  for (const dir of [home, data, cwd]) mkdirSync(dir, { mode: 0o700 });
  const directory = join(home, '.config', 'opencode', 'agent-teams-credentials');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const config = join(cwd, 'opencode.json'), provider = 'test-local';
  const keyPath = join(directory, `${provider}-${createHash('sha256').update(config).digest('hex').slice(0, 16)}.key`);
  const reference = `{file:${keyPath}}`;
  const profile = { cwd, accountBinding: 'TEST-account', environment: {
    HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: data,
  } };
  const writeConfig = (key: string) => writeFileSync(config, JSON.stringify({ provider: { [provider]: {
    npm: '@ai-sdk/openai-compatible', options: { baseURL: 'http://127.0.0.1:1234/v1', apiKey: key },
  } } }), { mode: 0o600 });
  writeFileSync(keyPath, 'TEST-first-key', { mode: 0o600 }); writeConfig(reference);
  return { root, home, data, cwd, keyPath, reference, profile, provider, writeConfig,
    cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('V1 selected managed file is bound to the original source and key bytes', { skip: process.platform === 'win32' }, t => {
  const f = fixture(); t.after(f.cleanup);
  const current = true;
  const source = captureOpenCodeConfigurationSource(f.profile, undefined, () => current);
  const scope = new OpenCodeV2CredentialScope(f.profile, f.provider, source.isCurrent);
  if (!['linux', 'darwin'].includes(process.platform)) {
    assert.throws(() => scope.captureV1ConfigurationFile(source), 'unqualified ACL platform fails closed');
    return;
  }
  const key = scope.captureV1ConfigurationFile(source);
  assert.equal(key.readKey(), 'TEST-first-key');
  assert.equal(isCapturedV1ManagedFile(key, f.reference), true);
  assert.equal(isCapturedV1ManagedFile(key, f.reference + 'x'), false);
  assert.equal(isCapturedV1ManagedFile({ ...key }, f.reference), false);
  mkdirSync(join(f.data, 'opencode'), { mode: 0o700 });
  writeFileSync(join(f.data, 'opencode', 'auth.json'), JSON.stringify({ [f.provider]: { type: 'api', key: 'TEST-other' } }), { mode: 0o600 });
  assert.equal(key.readKey(), 'TEST-first-key', 'unrelated native auth must not replace the configured V1 key');
  writeFileSync(f.keyPath, 'TEST-next-key', { mode: 0o600 });
  assert.equal(key.isCurrent(), false);
  assert.throws(() => key.readKey());
  assert.equal(isCapturedV1ManagedFile(key, f.reference), false);
  writeFileSync(f.keyPath, 'TEST-first-key', { mode: 0o600 });
  assert.equal(key.isCurrent(), false, 'the original captured authority cannot be revived after revocation');
});

test('V1 file handoff refuses arbitrary files and an owner revocation', t => {
  const f = fixture(); t.after(f.cleanup);
  const outside = join(f.cwd, 'outside.key'); writeFileSync(outside, 'TEST-outside', { mode: 0o600 });
  f.writeConfig(`{file:${outside}}`);
  const source = captureOpenCodeConfigurationSource(f.profile);
  assert.throws(() => new OpenCodeV2CredentialScope(f.profile, f.provider, source.isCurrent).captureV1ConfigurationFile(source));
  f.writeConfig(f.reference);
  let current = true;
  const selected = captureOpenCodeConfigurationSource(f.profile, undefined, () => current);
  const managedScope = new OpenCodeV2CredentialScope(f.profile, f.provider, selected.isCurrent);
  if (!['linux', 'darwin'].includes(process.platform)) {
    assert.throws(() => managedScope.captureV1ConfigurationFile(selected));
    return;
  }
  const captured = managedScope.captureV1ConfigurationFile(selected);
  current = false;
  assert.equal(captured.isCurrent(), false);
  assert.throws(() => captured.readKey());
});


test('V1 file handoff rejects broadened permissions and a replacement symlink', { skip: !['linux', 'darwin'].includes(process.platform) }, t => {
  const f = fixture(); t.after(f.cleanup);
  const source = captureOpenCodeConfigurationSource(f.profile);
  const scope = new OpenCodeV2CredentialScope(f.profile, f.provider, source.isCurrent);
  const captured = scope.captureV1ConfigurationFile(source);
  chmodSync(f.keyPath, 0o644);
  assert.equal(captured.isCurrent(), false);
  assert.throws(() => scope.captureV1ConfigurationFile(source));
  chmodSync(f.keyPath, 0o600);
  const replacement = join(f.root, 'replacement.key');
  writeFileSync(replacement, 'TEST-replacement', { mode: 0o600 });
  rmSync(f.keyPath); symlinkSync(replacement, f.keyPath);
  assert.equal(captured.isCurrent(), false);
  assert.throws(() => scope.captureV1ConfigurationFile(source));
});


test('V1 managed key refuses an unprotected writable ancestor', { skip: process.platform !== 'linux' || !existsSync('/dev/shm') }, t => {
  const f = fixture('/dev/shm'); t.after(f.cleanup);
  const source = captureOpenCodeConfigurationSource(f.profile);
  const scope = new OpenCodeV2CredentialScope(f.profile, f.provider, source.isCurrent);
  const captured = scope.captureV1ConfigurationFile(source);
  chmodSync(f.root, 0o777); chmodSync(f.home, 0o777);
  assert.equal(captured.isCurrent(), false);
  assert.throws(() => scope.captureV1ConfigurationFile(source));
});


test('unqualified Windows and simulated macOS ACL paths refuse managed V1 material', { skip: process.platform !== 'linux' }, t => {
  const f = fixture(); t.after(f.cleanup);
  const source = captureOpenCodeConfigurationSource(f.profile);
  const scope = new OpenCodeV2CredentialScope(f.profile, f.provider, source.isCurrent);
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  assert.ok(original);
  try {
    for (const platform of ['win32', 'darwin']) {
      Object.defineProperty(process, 'platform', { configurable: true, value: platform });
      assert.throws(() => scope.captureV1ConfigurationFile(source));
    }
  } finally { Object.defineProperty(process, 'platform', original); }
});


test('macOS named ACLs cannot expose a V1 key or a private ancestor', { skip: process.platform !== 'darwin' }, t => {
  const leaf = fixture(); t.after(leaf.cleanup);
  let source = captureOpenCodeConfigurationSource(leaf.profile);
  let scope = new OpenCodeV2CredentialScope(leaf.profile, leaf.provider, source.isCurrent);
  let captured = scope.captureV1ConfigurationFile(source);
  execFileSync('/bin/chmod', ['+a', 'everyone allow read', leaf.keyPath]);
  assert.equal(captured.isCurrent(), false);
  assert.throws(() => scope.captureV1ConfigurationFile(source));
  execFileSync('/bin/chmod', ['-N', leaf.keyPath]);
  assert.equal(captured.isCurrent(), false, 'revocation cannot be undone by restoring ACLs');

  const parent = fixture(); t.after(parent.cleanup);
  source = captureOpenCodeConfigurationSource(parent.profile);
  scope = new OpenCodeV2CredentialScope(parent.profile, parent.provider, source.isCurrent);
  captured = scope.captureV1ConfigurationFile(source);
  execFileSync('/bin/chmod', ['+a', 'everyone allow search', join(parent.home, '.config')]);
  assert.equal(captured.isCurrent(), false);
  assert.throws(() => scope.captureV1ConfigurationFile(source));
});


test('macOS V1 file handoff rejects an unprotected writable ancestor', { skip: process.platform !== 'darwin' }, t => {
  const f = fixture('/private/tmp'); t.after(f.cleanup);
  const source = captureOpenCodeConfigurationSource(f.profile);
  const scope = new OpenCodeV2CredentialScope(f.profile, f.provider, source.isCurrent);
  const captured = scope.captureV1ConfigurationFile(source);
  chmodSync(f.root, 0o777); chmodSync(f.home, 0o777);
  assert.equal(captured.isCurrent(), false);
  assert.throws(() => scope.captureV1ConfigurationFile(source));
});


test('V1 legacy home reference uses the selected managed key', { skip: !['linux', 'darwin'].includes(process.platform) }, t => {
  const f = fixture(); t.after(f.cleanup);
  const name = f.keyPath.split(/[\\/]/u).at(-1)!;
  f.writeConfig(`{file:~/.config/opencode/agent-teams-credentials/${name}}`);
  const source = captureOpenCodeConfigurationSource(f.profile);
  const scope = new OpenCodeV2CredentialScope(f.profile, f.provider, source.isCurrent);
  const captured = scope.captureV1ConfigurationFile(source);
  assert.equal(captured.readKey(), 'TEST-first-key');
  assert.equal(isCapturedV1ManagedFile(captured, `{file:~/.config/opencode/agent-teams-credentials/${name}}`), true);
  writeFileSync(f.keyPath, 'TEST-rotated-key', { mode: 0o600 });
  assert.equal(captured.isCurrent(), false);
});
