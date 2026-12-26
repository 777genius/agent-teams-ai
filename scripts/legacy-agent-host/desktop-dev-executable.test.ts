import assert from 'node:assert/strict';
import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import { test } from 'node:test';
import { matchesDarwinExecutablePaths } from './desktop-dev-custody.ts';

const successful = (stderr: string): SpawnSyncReturns<string> => ({
  pid: 1, output: [null, '', stderr], stdout: '', stderr, status: 0, signal: null,
});
test('codesign accepts only two complete exact canonical executable records', () => {
  const node = realpathSync(process.execPath);
  const record = `Executable=${node}\n`, result = successful(record + record);
  assert.equal(matchesDarwinExecutablePaths(result, node), true);
  assert.equal(matchesDarwinExecutablePaths(successful(record), node), false);
  assert.equal(matchesDarwinExecutablePaths(successful(record + record + record), node), false);
  assert.equal(matchesDarwinExecutablePaths(successful(record + 'Executable=relative\n'), node), false);
  assert.equal(matchesDarwinExecutablePaths(successful(record + 'Executable=/bin/cat\n'), node), false);
  assert.equal(matchesDarwinExecutablePaths(successful(record + record.trimEnd()), node), false);
  assert.equal(matchesDarwinExecutablePaths({ ...result, status: 1 }, node), false);
  assert.equal(matchesDarwinExecutablePaths({ ...result, signal: 'SIGTERM' }, node), false);
  assert.equal(matchesDarwinExecutablePaths({ ...result, stdout: 'unexpected' }, node), false);
  assert.equal(matchesDarwinExecutablePaths({ ...result, error: Object.assign(new Error('private'), { code: 'ETIMEDOUT' }) }, node), false);
});

test('system PID lookup rejects spoofed argv and a vanished owned child', {
  skip: process.platform !== 'darwin', timeout: 20000,
}, async () => {
  const node = realpathSync(process.execPath);
  const env = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
  const actors = [
    spawn(node, ['-e', 'process.stdin.resume()'], { argv0: '/TEST/spoof', env, stdio: ['pipe', 'ignore', 'ignore'] }),
    spawn(node, ['-e', 'process.stdin.resume()'], { argv0: '/TEST/other', env, stdio: ['pipe', 'ignore', 'ignore'] }),
    spawn('/bin/cat', [], { argv0: node, env, stdio: ['pipe', 'ignore', 'ignore'] }),
  ];
  const exits = actors.map(child => once(child, 'exit'));
  const lookup = (first: number, second: number) => spawnSync('/usr/bin/codesign', ['-d', String(first), String(second)], {
    encoding: 'utf8', cwd: '/private/tmp', env, timeout: 3000, maxBuffer: 16384,
  });
  try {
    for (const child of actors) assert.ok(child.pid);
    const [first, second, foreign] = actors.map(child => child.pid!);
    assert.equal(matchesDarwinExecutablePaths(lookup(first!, second!), node), true);
    assert.equal(matchesDarwinExecutablePaths(lookup(first!, foreign!), node), false);
    actors[2]!.stdin!.end(); await exits[2];
    assert.equal(matchesDarwinExecutablePaths(lookup(first!, foreign!), node), false);
  } finally {
    for (const child of actors) if (!child.stdin!.writableEnded) child.stdin!.end();
    await Promise.all(exits);
  }
});
