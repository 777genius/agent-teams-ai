import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { isDeepStrictEqual } from 'node:util';
import { runInNewContext } from 'node:vm';
import { readDesktopOpenCodeCheckpointSession, record, rows } from './desktop-resume-records.ts';

const require = createRequire(import.meta.url);
const writerPath = require.resolve('../../agent-teams-controller/src/internal/atomicFile.js');
const writer = require(writerPath) as { writeJsonFileSync(path: string, value: unknown): void };

test('published receipt reads survive the real controller writer before its atomic rename', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-resume-records-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = { commandId: 'TEST-first', phase: 'completed' };
  const second = { commandId: 'TEST-second', phase: 'completed' };
  writer.writeJsonFileSync(join(root, 'first.json'), first);
  const control = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(`
    const {parentPort,workerData}=require('node:worker_threads');
    const fs=require('node:fs'), original=fs.renameSync, control=new Int32Array(workerData.control);
    fs.renameSync=(from,to)=>{
      parentPort.postMessage({from,to});
      if(Atomics.wait(control,0,0,5000)==='timed-out')throw new Error('TEST original rename deadline');
      return original(from,to);
    };
    require(workerData.writer).writeJsonFileSync(workerData.target,workerData.value);
  `, { eval: true, workerData: { control: control.buffer, writer: writerPath,
    target: join(root, 'second.json'), value: second } });
  const exit = new Promise<number>(resolve => worker.once('exit', resolve));
  let error: Error | undefined;
  worker.once('error', value => { error = value; });
  try {
    const [stage] = await once(worker, 'message', { signal: AbortSignal.timeout(5000) }) as
      [{ from: string; to: string }];
    assert.equal(stage.to, join(root, 'second.json'));
    assert.match(basename(stage.from), /^\.tmp\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.deepEqual(await rows(root), [first], 'an unrenamed file is not a published receipt');
  } finally {
    Atomics.store(control, 0, 1); Atomics.notify(control, 0);
    assert.equal(await exit, 0); assert.equal(error, undefined);
  }
  assert.deepEqual((await rows(root)).sort((left, right) => String(left.commandId).localeCompare(String(right.commandId))), [first, second]);
  assert.deepEqual((await readdir(root)).sort(), ['first.json', 'second.json']);
});

test('receipt reads reject foreign staging names, directories and symbolic links', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-resume-records-refusal-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cases = ['unknown', 'malformed', 'directory', 'staging-link', 'receipt-link'] as const;
  for (const kind of cases) {
    const directory = join(root, kind); await mkdir(directory);
    const name = kind === 'unknown' ? 'foreign.txt' : kind === 'malformed' ? '.tmp.not-a-uuid'
      : kind === 'receipt-link' ? 'receipt.json' : '.tmp.' + randomUUID();
    const path = join(directory, name);
    if (kind === 'directory') await mkdir(path);
    else if (kind === 'staging-link' || kind === 'receipt-link') {
      const target = join(root, kind + '-target.json'); await writeFile(target, '{}');
      await symlink(target, path);
    } else await writeFile(path, '{}');
    await assert.rejects(rows(directory), assert.AssertionError, kind);
  }
});

const nativeSessionId = 'ses_' + 'a'.repeat(40);
const native = { engine: 'opencode-v2', version: 1, nativeSessionId, compatibility: 'b'.repeat(64) };
const credential = { digest: 'c'.repeat(64), fingerprintKdf: { version: 1, salt: 'd'.repeat(32) } };
const selectionBinding = { version: 1, fingerprint: 'e'.repeat(64), fingerprintKdf: { version: 1, salt: 'f'.repeat(32) } };
const original = { kind: 'opencode-v2-credential-checkpoint', version: 1, checkpoint: native, credential, selectionBinding };
test('fresh protected checkpoint retains original native identity without mutation', () => {
  const before = JSON.stringify(original);
  assert.equal(readDesktopOpenCodeCheckpointSession(original), nativeSessionId);
  assert.equal(JSON.stringify(original), before);
});
for (const [name, value] of Object.entries({
  markerless: native,
  wrongKind: { ...original, kind: 'opencode-v2-file-checkpoint' },
  wrongVersion: { ...original, version: 2 },
  extraWrapper: { ...original, extra: true },
  missingCredential: { ...original, credential: undefined },
  wrongDigest: { ...original, credential: { ...credential, digest: 'bad' } },
  extraCredential: { ...original, credential: { ...credential, extra: true } },
  wrongKdf: { ...original, credential: { ...credential, fingerprintKdf: { version: 2, salt: 'd'.repeat(32) } } },
  wrongSalt: { ...original, credential: { ...credential, fingerprintKdf: { version: 1, salt: 'bad' } } },
  extraKdf: { ...original, credential: { ...credential, fingerprintKdf: { ...credential.fingerprintKdf, extra: true } } },
  wrongEngine: { ...original, checkpoint: { ...native, engine: 'foreign' } },
  wrongNativeVersion: { ...original, checkpoint: { ...native, version: 2 } },
  wrongNativeSession: { ...original, checkpoint: { ...native, nativeSessionId: 'ses_foreign' } },
  wrongCompatibility: { ...original, checkpoint: { ...native, compatibility: 'bad' } },
  extraNative: { ...original, checkpoint: { ...native, extra: true } },
  missingSelectionBinding: { ...original, selectionBinding: undefined },
  wrongSelectionVersion: { ...original, selectionBinding: { ...selectionBinding, version: 2 } },
  wrongSelectionFingerprint: { ...original, selectionBinding: { ...selectionBinding, fingerprint: 'bad' } },
  wrongSelectionKdf: { ...original, selectionBinding: { ...selectionBinding, fingerprintKdf: { version: 1, salt: 'bad' } } },
  extraSelection: { ...original, selectionBinding: { ...selectionBinding, extra: true } },
})) test('fresh protected checkpoint refuses ' + name, () => assert.throws(() => readDesktopOpenCodeCheckpointSession(value)));


/** Exercise the actual original cold-boundary receipt checks without spawning a second app. */
async function originalColdBoundarySessions(member: Record<string, unknown>, extra: Record<string, unknown>[] = []) {
  const source = { binding: { teamId: 'TEST-team', memberId: 'alice-id', runId: 'TEST-launched', generation: 'TEST-1' },
    inputs: [{ terminal: 'succeeded' }], phase: 'closed', custody: 'released' };
  const script = stripTypeScriptTypes(
    await readFile(new URL('./desktop-emulated-lifecycle-boundary.ts', import.meta.url), 'utf8'));
  const start = script.indexOf('  const afterQuit = await readDesktopNativeStopSessions(fixture.root);');
  const end = script.indexOf('  assert.deepEqual(await readEmulatedLifecycleProduct(fixture), product);', start);
  assert.ok(start >= 0 && end > start, 'original cold-boundary receipt checks required');
  return runInNewContext(`(async () => {
    const source = JSON.parse(sourceJson);
    const readDesktopNativeStopSessions = async () => JSON.parse(sessionsJson);
    const json = async () => JSON.parse(profileJson);
    ${script.slice(start, end)}
  })()`, {
    assert, isDeepStrictEqual, record, lifecycleRows: (rows: unknown[]) => rows.map(record),
    fixture: { root: '/TEST-cold-boundary', profilePath: '/TEST-cold-boundary/profile.json' },
    sourceJson: JSON.stringify(source), sessionsJson: JSON.stringify([source, ...extra]),
    profileJson: JSON.stringify({ teams: [{ members: [member] }] }),
  }) as Promise<void>;
}

const staticBinding = { teamId: 'TEST-team', memberId: 'alice-id', runId: 'TEST-static', generation: 'TEST-0' };
const staticTombstone = { binding: staticBinding, inputs: [], config: null, phase: 'closed', custody: 'released',
  openFingerprint: null, nativeReady: false, sealed: true };
const shortMember = { memberId: 'alice-id', name: 'alice', role: 'lead' };
test('cold boundary retains the exact launched source when the original saved member has no static delivery', async () => {
  await originalColdBoundarySessions(shortMember);
  await assert.rejects(originalColdBoundarySessions({ ...shortMember, memberId: 'TEST-missing' }), assert.AssertionError);
});
test('cold boundary refuses any unexplained predecessor when no static delivery was captured', async () => {
  await assert.rejects(originalColdBoundarySessions(shortMember, [staticTombstone]), assert.AssertionError);
});
test('cold boundary admits only the exact empty released static predecessor and keeps every original refusal', async () => {
  const member = { ...shortMember, delivery: { ...staticBinding, teamName: 'TEST-team-name' } };
  await originalColdBoundarySessions(member, [staticTombstone]);
  for (const changed of [
    { binding: { ...staticBinding, runId: 'TEST-foreign' } }, { inputs: [{ terminal: 'succeeded' }] },
    { config: {} }, { phase: 'open' }, { custody: 'held' }, { openFingerprint: 'TEST-open' },
    { nativeReady: true }, { sealed: false },
  ]) await assert.rejects(originalColdBoundarySessions(member, [{ ...staticTombstone, ...changed }]), assert.AssertionError);
  await assert.rejects(originalColdBoundarySessions(member, [staticTombstone, staticTombstone]), assert.AssertionError);
});
