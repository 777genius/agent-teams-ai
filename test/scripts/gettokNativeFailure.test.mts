import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

await test('actual native harness startup failure does not print private fixture or callback data', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gettok-harness-failure-'));
  try {
    const fixture = path.join(directory, 'private.json');
    const secret = 'SYNTHETIC_GETTOK_FAILURE_SENTINEL';
    await writeFile(
      fixture,
      `{"password":"${secret}","callback":"http://127.0.0.1/gettok/callback?code=${secret}&state=${secret}",BROKEN}`,
      { mode: 0o600 }
    );
    const result = spawnSync(process.execPath, ['scripts/e2e/gettok-native-desktop.mts'], {
      cwd: repository,
      env: { ...process.env, GETTOK_NATIVE_E2E_FIXTURE: fixture },
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 64 * 1024,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    const output = result.stdout + result.stderr;
    assert.match(output, /Native GetTok joined scenario setup or cleanup failed/);
    assert(!output.includes(secret));
    assert(!output.includes('gettok/callback?'));
    assert(!output.includes('SyntaxError'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
