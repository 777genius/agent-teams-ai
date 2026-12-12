import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import { CodexManagementHost } from '../dist/adapters/providers/CodexManagementHost.js';
import { CodexManagementCoordinator } from '../dist/composition/CodexManagementCoordinator.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { PreparedManagementTargets } from '../dist/management/PreparedManagementTargets.js';
import { fileHash } from './fixtures/native-host.ts';
import type { CodexManagementProfile } from '../dist/management/profile.js';
import type { CapturedProcessPort } from '../dist/adapters/providers/CapturedProcess.js';

for (const scenario of ['stale', 'wrong-home', 'quota']) {
  const wrongNamespace = scenario === 'wrong-home',
    quota = scenario === 'quota';
  test(`finite Codex metadata ${quota ? 'reads actual zero quota after physical closure' : wrongNamespace ? 'rejects a different native home before account reads' : 'waits for cleanup and rechecks namespace authority before publishing'}`, async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-codex-metadata-custody-')));
    for (const name of ['home', 'codex', 'workspace'])
      await mkdir(join(root, name), { mode: 0o700 });
    const profile: CodexManagementProfile = {
      provider: 'codex',
      protocolRevision: '0.162.0',
      profileId: 'TEST-profile',
      configRevision: 'TEST-config',
      accountBinding: 'TEST-none',
      cwd: join(root, 'workspace'),
      timeoutMs: 5000,
      environment: {
        HOME: join(root, 'home'),
        CODEX_HOME: join(root, 'codex'),
        ...(wrongNamespace ? { TEST_WRONG_NAMESPACE: '1' } : {}),
        ...(quota ? { TEST_CHATGPT: '1', OPENAI_API_KEY: 'TEST-private-key' } : {}),
      },
      executable: {
        path: await realpath(process.execPath),
        sha256: await fileHash(process.execPath),
      },
    };
    if (scenario === 'stale') {
      const unsupported = Object.assign({}, profile, { configProfile: 'TEST-named' });
      assert.throws(() => new CodexManagementHost(unsupported, () => true, () => {
        assert.fail('unsupported named native profile must reject before process allocation');
      }), { code: 'invalid' });
    }
    let current = true,
      child: ReturnType<typeof spawn> | undefined;
    let release!: () => void, closing!: () => void;
    const gate = new Promise<void>((done) => {
      release = done;
    });
    const stopped = new Promise<void>((done) => {
      closing = done;
    });
    const host = new CodexManagementHost(
      profile,
      () => current,
      (selected, canAllocate): CapturedProcessPort => ({
        launch(request) {
          assert.equal(canAllocate(), true);
          assert.equal(request.command, profile.executable.path);
          assert.deepEqual(request.args, ['app-server', '--listen', 'stdio://']);
          child = spawn(
            selected.executable.path,
            [resolve(import.meta.dirname, 'fixtures/codex-metadata-peer.ts')],
            {
              env: selected.environment,
              cwd: selected.cwd,
              stdio: ['pipe', 'pipe', 'pipe'],
            }
          );
          return child as ReturnType<CapturedProcessPort['launch']>;
        },
        seal() {},
        isRunning: () => child?.exitCode === null,
        async confirmStopped() {
          assert.ok(child);
          if (child.exitCode === null && child.signalCode === null) await once(child, 'close');
          closing();
          await gate;
          return true;
        },
      })
    );
    t.after(async () => {
      release();
      if (child && child.exitCode === null && child.signalCode === null) {
        const closed = once(child, 'close');
        child.kill('SIGTERM');
        await closed;
      }
      await rm(root, { recursive: true, force: true });
    });
    let settled = false;
    const pending = host.read(true, quota).then(
      (value) => {
        settled = true;
        return value;
      },
      (error: unknown) => {
        settled = true;
        throw error;
      }
    );
    void pending.catch(() => {});
    await stopped;
    assert.equal(settled, false, 'no result escapes while physical closure is unconfirmed');
    if (scenario === 'stale') current = false;
    release();
    if (quota) {
      const value = await pending;
      assert.equal(value.rateLimits?.state, 'ready');
      assert.equal(value.rateLimits?.snapshot?.primary?.usedPercent, 0);
      assert.equal(value.account?.type, 'chatgpt');
      assert.deepEqual(value.apiKey, {
        available: true, source: 'environment', sourceLabel: 'Detected from OPENAI_API_KEY',
      });
      assert.equal(JSON.stringify(value).includes('TEST-private-key'), false);
    } else
      await assert.rejects(
        pending,
        (error: unknown) =>
          error instanceof Error && error.message === 'Provider management command held'
      );
    const wire = (await readFile(join(root, 'home/TEST-wire.ndjson'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { method: string; params?: Record<string, unknown> });
    assert.deepEqual(
      wire.map((row) => row.method),
      wrongNamespace
        ? ['initialize', 'initialized']
        : [
            'initialize',
            'initialized',
            'account/read',
            ...(quota ? ['account/rateLimits/read'] : []),
            'config/read',
            'model/list',
          ]
    );
    if (!wrongNamespace)
      assert.deepEqual(wire.find((row) => row.method === 'account/read')?.params, {
        refreshToken: false,
      });
  });
}

test('queued identical Codex metadata reads share only a not-yet-started original, preserving logout order and requested fields', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-codex-metadata-queue-')));
  const home = join(root, 'home'), config = join(root, 'codex'), cwd = join(root, 'workspace');
  for (const name of [home, config, cwd]) await mkdir(name, { mode: 0o700 });
  await writeFile(join(config, 'TEST-login-account.json'), 'true', { mode: 0o600 });
  const executable = await realpath(process.execPath);
  const profile: CodexManagementProfile = {
    provider: 'codex', protocolRevision: '0.162.0', profileId: 'TEST-profile',
    configRevision: 'TEST-config', accountBinding: 'TEST-none', cwd,
    timeoutMs: 5000, environment: { HOME: home, CODEX_HOME: config, PATH: '/TEST/no-ambient-bin', TEST_LOGIN: 'queue' },
    executable: { path: executable, sha256: await fileHash(executable) },
  };
  const assertWriter = () => t.signal.throwIfAborted();
  const identity = new FileHostFingerprintIdentity(root,
    { ownerId: 'TEST-owner', profileId: 'TEST-profile' }, assertWriter).createInitial(assertWriter);
  const release = Promise.withResolvers<void>(), firstStopped = Promise.withResolvers<void>();
  const children: ReturnType<typeof spawn>[] = [];
  const pending: Promise<unknown>[] = [];
  const track = <T>(work: Promise<T>): Promise<T> => {
    pending.push(work);
    void work.catch(() => {});
    return work;
  };
  const owner = new CodexManagementCoordinator([profile], assertWriter,
    new PreparedManagementTargets(() => identity), (selected, canAllocate): CapturedProcessPort => {
      let child: ReturnType<typeof spawn> | undefined, first = false;
      return {
        launch(request) {
          assert.equal(canAllocate(), true);
          assert.equal(request.command, executable);
          assert.deepEqual(request.args, ['app-server', '--listen', 'stdio://']);
          child = spawn(executable, [resolve(import.meta.dirname, 'fixtures/codex-metadata-peer.ts')], {
            env: selected.environment, cwd: selected.cwd, stdio: ['pipe', 'pipe', 'pipe'],
          });
          children.push(child);
          first = children.length === 1;
          return child as ReturnType<CapturedProcessPort['launch']>;
        },
        seal() {},
        isRunning: () => child?.exitCode === null,
        async confirmStopped() {
          if (child && child.exitCode === null && child.signalCode === null) await once(child, 'close');
          if (first) {
            firstStopped.resolve();
            await release.promise;
          }
          return true;
        },
      };
    });
  t.after(async () => {
    release.resolve();
    await Promise.allSettled(pending);
    await owner.close();
    await rm(root, { recursive: true, force: true });
  });
  const target = (await owner.prepareTarget(profile, assertWriter)).target;
  const read = (includeModels: boolean, includeRateLimits = false) => track(owner.read({
    profileId: profile.profileId, configRevision: profile.configRevision, includeModels, includeRateLimits,
  }));
  const drainAdmissions = () => new Promise<void>(done => setImmediate(done));
  const first = read(false);
  await firstStopped.promise;
  const beforeA = read(true), beforeB = read(true);
  await drainAdmissions();
  const logout = track(owner.mutate({ profileId: profile.profileId, configRevision: profile.configRevision,
    kind: 'credential.forget' }, target));
  const afterA = read(true), afterB = read(true);
  await drainAdmissions();
  const quota = read(true, true);
  await drainAdmissions();
  assert.equal(children.length, 1, 'all later operations must wait for the original physical closure');
  release.resolve();
  const [initial, previous, duplicate, forgotten, current, same, withQuota] =
    await Promise.all([first, beforeA, beforeB, logout, afterA, afterB, quota]);
  assert.deepEqual(forgotten, { ok: true, settled: true });
  for (const value of [initial, previous, duplicate]) assert.equal(value.account?.type, 'chatgpt');
  for (const value of [current, same, withQuota]) assert.equal(value.account, null);
  assert.deepEqual(previous, duplicate);
  assert.notEqual(previous, duplicate, 'each caller owns its result image');
  assert.deepEqual(current, same);
  assert.notEqual(current, same);
  assert.equal(current.rateLimits?.state, 'not-requested');
  assert.equal(withQuota.rateLimits?.state, 'not-authenticated');
  assert.equal(children.length, 5, 'one initial read, two paired reads, one logout and one different-field read');
  assert.ok(children.every(child => child.exitCode !== null || child.signalCode !== null));
  const wire = (await readFile(join(home, 'TEST-wire.ndjson'), 'utf8')).trim().split('\n')
    .map(line => JSON.parse(line) as { method: string });
  assert.equal(wire.filter(row => row.method === 'initialize').length, 5);
  assert.equal(wire.filter(row => row.method === 'model/list').length, 3);
  assert.equal(wire.filter(row => row.method === 'account/logout').length, 1);
});
