import assert from 'node:assert/strict';
import test from 'node:test';

import { captureWindowsNativeActor, nativeIdentityCommand,
  sameWindowsExecutable } from './windows-product-native-identity.mjs';

const nonce = 'a0000000-0000-4000-8000-000000000001';
const selection = {
  native: { path: 'C:\\TEST\\sdk\\claude.exe' },
  broker: { path: 'C:\\TEST\\broker\\owned-process-broker.exe' },
};
function fixture() {
  const ancestors = [
    { pid: 50, parent: 40, executable: 'C:\\Windows\\powershell.exe' },
    { pid: 40, parent: 30, executable: 'C:\\Git\\bash.exe' },
    { pid: 30, parent: 20, executable: selection.native.path },
    { pid: 20, parent: 10, executable: selection.broker.path },
    { pid: 10, parent: 1, executable: 'C:\\TEST\\electron.exe' },
  ].map(row => ({ ...row, creation: new Date(1_800_000_000_000 + row.pid).toISOString() }));
  const live = new Map(ancestors.map(row => [row.pid, { ...row }]));
  return { evidence: { nonce, ancestors }, main: { ...ancestors.at(-1) }, live,
    read: async pid => live.get(pid) ?? null };
}

test('captures the original SDK and Job broker only beneath the exact owned Main birth', async () => {
  const f = fixture();
  const found = await captureWindowsNativeActor(f.evidence, nonce, selection, f.main, f.read);
  assert.equal(found.member.pid, 30);
  assert.equal(found.launcher.pid, 20);
  assert.deepEqual(found.lineage.map(row => row.pid), [30, 20, 10]);
});

test('PID reuse cannot qualify the original native actor', async () => {
  const f = fixture();
  f.live.get(30).creation = new Date(1_900_000_000_000).toISOString();
  await assert.rejects(captureWindowsNativeActor(f.evidence, nonce, selection, f.main, f.read),
    /Original Windows actor changed/);
});

test('an unrelated Main, foreign broker and broken ancestry each fail closed', async () => {
  for (const change of [
    f => { f.main.creation = new Date(1_900_000_000_000).toISOString(); },
    f => { f.evidence.ancestors[3].executable = 'C:\\foreign\\owned-process-broker.exe'; },
    f => { f.evidence.ancestors[1].parent = 31; },
  ]) {
    const f = fixture(); change(f);
    await assert.rejects(captureWindowsNativeActor(f.evidence, nonce, selection, f.main, f.read));
  }
});

test('a disappeared or reparented actor is not accepted as ready', async () => {
  for (const change of [
    f => { f.live.delete(30); },
    f => { f.live.get(20).parent = 11; },
    f => { f.live.get(30).executable = ''; },
  ]) {
    const f = fixture(); change(f);
    await assert.rejects(captureWindowsNativeActor(f.evidence, nonce, selection, f.main, f.read),
      /Original Windows actor changed/);
  }
});

test('a marker from another input cannot qualify this addressed member', async () => {
  const f = fixture();
  await assert.rejects(captureWindowsNativeActor(f.evidence, nonce.replace(/^a/, 'b'),
    selection, f.main, f.read));
});

test('native identity evidence avoids command lines and uses a finite real Windows ancestry query', () => {
  const command = nativeIdentityCommand("C:\\TEST\\owner's-root\\identity.json", nonce, 'WIN_IDENTITY_' + nonce);
  const source = Buffer.from(command.split(' -EncodedCommand ')[1], 'base64').toString('utf16le');
  assert(source.includes("owner''s-root"));
  assert(source.includes('Get-CimInstance Win32_Process'));
  assert(source.includes('$i -lt 16'));
  assert(!source.includes('CommandLine'), 'Model/MCP credentials must never enter the native marker');
  assert(sameWindowsExecutable('c:/test/SDK/claude.exe', selection.native.path));
  assert.equal(sameWindowsExecutable('', ''), false);
});
