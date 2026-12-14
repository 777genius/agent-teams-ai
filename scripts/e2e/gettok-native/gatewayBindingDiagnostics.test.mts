import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readGatewayBindingDiagnostics } from './gatewayBindingDiagnostics.mts';

// A failed original TEST launch retains phase timings from its own log only.
// Untrusted rows and unrelated profile roots cannot expose private log contents.
test('projects and bounds the original gateway read timings', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'gettok-native-desktop-'));
  const userData = path.join(root, 'user-data');
  try {
    await mkdir(path.join(userData, 'logs'), { recursive: true });
    const value = {
      readId: '12345678-1234-1234-1234-123456789012',
      stage: 'ownership-started',
      elapsedMs: 12,
    };
    const record = (v: unknown) =>
      JSON.stringify({
        v: 1,
        process: 'main',
        level: 'diagnostic',
        namespace: 'Feature:GatewayProvider:IPC',
        message: 'Gateway binding read stage ' + JSON.stringify(v),
      });
    await writeFile(
      path.join(userData, 'logs', 'app-errors.ndjson'),
      [record({ ...value, secret: 'excluded' }), ...Array(65).fill(record(value))].join('\n')
    );
    const result = await readGatewayBindingDiagnostics(userData);
    assert.equal(result.stages.length, 64);
    assert.equal(result.truncated, true);
    assert.ok(result.stages.every((row) => JSON.stringify(row) === JSON.stringify(value)));
    assert.equal(JSON.stringify(result).includes('excluded'), false);
    assert.equal((await readGatewayBindingDiagnostics(tmpdir())).stages.length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
