import assert from 'node:assert/strict';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { readFixtureAudit } from './audit-log.ts';

test('a concurrent partial audit append waits for its complete record', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-audit-TEST-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'audit.ndjson');
  await writeFile(file, '{"event":"started"}\n{"event":"com');
  let settled = false;
  const reading = readFixtureAudit(file, { timeoutMs: 10000, pollMs: 10 }).finally(() => {
    settled = true;
  });
  await delay(40);
  assert.equal(settled, false, 'An incomplete event must not be silently ignored');
  await appendFile(file, 'pleted"}\n');
  assert.deepEqual(await reading, [{ event: 'started' }, { event: 'completed' }]);
});

test('a persistently incomplete or complete malformed audit record fails closed', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-audit-TEST-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'audit.ndjson');
  await writeFile(file, '{"event":');
  await assert.rejects(
    readFixtureAudit(file, { timeoutMs: 30, pollMs: 5 }),
    /Incomplete fixture audit/
  );
  await writeFile(file, '{"event":}\n');
  await assert.rejects(readFixtureAudit(file), SyntaxError);
  await writeFile(file, '');
  assert.deepEqual(await readFixtureAudit(file), []);
});
