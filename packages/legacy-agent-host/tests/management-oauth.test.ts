import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { CredentialCommandOwner } from '../dist/management/CredentialCommandOwner.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { OAuthOperationOwner } from '../dist/management/OAuthOperationOwner.js';
import { PreparedManagementTargets } from '../dist/management/PreparedManagementTargets.js';
import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { managementDigest } from '../dist/management/identity.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';

import type {
  ManagementCommandStore,
  ManagementTarget,
  StoredOAuthCommand,
} from '../src/management/commandRecords.ts';
import type { ProviderOAuthSnapshot } from '../src/management/contracts.ts';
import type { OAuthNativeConversation } from '../src/management/OAuthOperationOwner.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
async function until(
  check: () => boolean,
  message = 'the original operation reaches its expected durable state'
): Promise<void> {
  const deadline = performance.now() + 2000;
  while (!check() && performance.now() < deadline)
    await new Promise<void>((done) => setImmediate(done));
  assert.ok(check(), message);
}
async function bounded<T>(operation: Promise<T>, message: string): Promise<T> {
  const result: { outcome?: { ok: true; value: T } | { ok: false; error: unknown } } = {};
  void Promise.resolve(operation).then(
    (value) => {
      result.outcome = { ok: true, value };
    },
    (error) => {
      result.outcome = { ok: false, error };
    }
  );
  await until(() => result.outcome !== undefined, message);
  const outcome = result.outcome;
  assert.ok(outcome, message);
  if (outcome.ok) return outcome.value;
  throw outcome.error;
}
const initial = {
  operationId: 'TEST-oauth-one',
  profileId: 'TEST-profile',
  configRevision: 'TEST-config',
  providerId: 'TEST-provider',
  methodIndex: 0,
  fields: { 'TEST-client': 'TEST-private-field' },
};
const lookup = {
  operationId: initial.operationId,
  profileId: initial.profileId,
  configRevision: initial.configRevision,
};
const authorization = {
  authorizationUrl: 'https://TEST.invalid/login?state=TEST-private-state',
  instructions: 'TEST-private-instructions',
  completionMethod: 'code' as const,
};
type Authorization = Awaited<ReturnType<OAuthNativeConversation['authorize']>>;
function fixture(
  options: {
    timeoutMs?: number;
    closeFails?: boolean;
    blockClose?: boolean;
    confirmedRejection?: boolean;
    browser?: boolean;
    beforePrepare?(): void;
    onProgress?(event: ProviderOAuthSnapshot): void;
    store?: (base: ManagementCommandStore) => ManagementCommandStore;
  } = {}
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-management-oauth-')));
  const base = new FileManagementCommandStore(root);
  const store = options.store?.(base) ?? base;
  let target: ManagementTarget = {
    profileId: initial.profileId,
    configRevision: initial.configRevision,
    selectionDigest: 'a'.repeat(64),
    resourceId: 'b'.repeat(64),
  };
  let current = true,
    credentialWrites = 0;
  let originalIdentity: ManagementFingerprintIdentity | undefined;
  let assertTarget = () => {};
  const events: ProviderOAuthSnapshot[] = [];
  const conversations: {
    authorize: ReturnType<typeof deferred<Authorization>>;
    complete: ReturnType<typeof deferred<boolean>>;
    close: ReturnType<typeof deferred<boolean>>;
    browser: ReturnType<typeof deferred<boolean>>;
    authorizeCalls: number;
    completeCalls: number;
    closeCalls: number;
    code: string | undefined;
    fields: Record<string, string> | undefined;
  }[] = [];
  const fence = new ManagementResourceFence(store.list());
  const assertWriter = () => {
    if (!current) throw new Error('TEST writer revoked');
  };
  const select = (profileId: string, revision: string) => {
    assertTarget();
    assert.equal(profileId, target.profileId);
    assert.equal(revision, target.configRevision);
    return { ...target };
  };
  const prepare = (input: { operationId: string }) => {
    options.beforePrepare?.();
    const native: (typeof conversations)[number] = {
      authorize: deferred<Authorization>(),
      complete: deferred<boolean>(),
      close: deferred<boolean>(),
      browser: deferred<boolean>(),
      authorizeCalls: 0,
      completeCalls: 0,
      closeCalls: 0,
      code: undefined as string | undefined,
      fields: undefined,
    };
    conversations.push(native);
    return {
      timeoutMs: options.timeoutMs ?? 30_000,
      ...(options.confirmedRejection
        ? { nativeCompletion: Promise.resolve(false), nativeRejectionConfirmed: true }
        : options.browser
          ? { nativeCompletion: native.browser.promise }
          : {}),
      async authorize(fields: Record<string, string> | undefined) {
        native.authorizeCalls++;
        native.fields = structuredClone(fields);
        assert.equal(base.read(input.operationId)?.phase, 'authorizing');
        return native.authorize.promise;
      },
      async complete(code: string | undefined) {
        native.completeCalls++;
        assert.equal(base.read(input.operationId)?.phase, 'completing');
        native.code = code;
        return native.complete.promise;
      },
      async close() {
        native.closeCalls++;
        return options.blockClose ? native.close.promise : !options.closeFails;
      },
    };
  };
  const owner = new OAuthOperationOwner({
    store,
    fence,
    assertWriter,
    select,
    prepare,
    captureOriginal(saved) {
      assert.ok(
        originalIdentity,
        'a protected original requires its actual physical identity owner'
      );
      return originalIdentity.captureOriginal(saved);
    },
    onProgress: (event) => {
      events.push(structuredClone(event));
      options.onProgress?.(event);
    },
  });
  const credentials = new CredentialCommandOwner({
    store,
    fence,
    assertCurrent: assertWriter,
    select,
    perform: async () => {
      credentialWrites++;
      return { ok: true, settled: true };
    },
  });
  const extraOwners: OAuthOperationOwner[] = [];
  return {
    root,
    owner,
    credentials,
    base,
    store,
    fence,
    events,
    conversations,
    async protect() {
      originalIdentity = new ManagementFingerprintIdentity(
        root,
        { ownerId: 'TEST-oauth-owner', profileId: 'TEST-oauth-host' },
        assertWriter,
        store
      );
      const profile = {
        provider: 'opencode' as const,
        profileId: initial.profileId,
        configRevision: initial.configRevision,
        accountBinding: 'TEST-account',
        cwd: root,
        executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
        environment: {
          HOME: root,
          XDG_CONFIG_HOME: root,
          XDG_DATA_HOME: root,
          XDG_CACHE_HOME: root,
        },
        endpoint: 'http://127.0.0.1:12345',
        timeoutMs: 30_000,
      };
      const prepared = await new PreparedManagementTargets(() =>
        originalIdentity!.capture()
      ).prepare(
        profile,
        () => ({ resourceId: target.resourceId, directories: { root } }),
        assertWriter,
        assertWriter
      );
      target = prepared.target;
      assertTarget = () => prepared.assertMatches(profile);
      return originalIdentity;
    },
    originalVerifier(captureOriginal = true, identityRoot = root) {
      const identity = new ManagementFingerprintIdentity(
        identityRoot,
        { ownerId: 'TEST-oauth-owner', profileId: 'TEST-oauth-host' },
        assertWriter,
        store
      );
      const cold = new OAuthOperationOwner({
        store,
        fence: new ManagementResourceFence(store.list()),
        assertWriter,
        select: () => assert.fail('original verification must not select current material'),
        prepare: () => assert.fail('original verification must not construct native work'),
        prepareSelection: async () =>
          assert.fail('original verification must not prepare material'),
        ...(captureOriginal
          ? { captureOriginal: (saved: StoredOAuthCommand) => identity.captureOriginal(saved) }
          : {}),
      });
      extraOwners.push(cold);
      return cold;
    },
    countWrites: () => credentialWrites,
    revoke: () => {
      current = false;
    },
    restoreWriter: () => {
      current = true;
    },
    changeTarget: () => {
      target = { ...target, selectionDigest: 'c'.repeat(64), resourceId: 'd'.repeat(64) };
    },
    restart() {
      current = false; // Simulate loss of the old exclusive writer before cold recovery.
      const recovered = new OAuthOperationOwner({
        store,
        fence: new ManagementResourceFence(store.list()),
        assertWriter() {},
        select,
        prepare,
        onProgress: (event) => events.push(structuredClone(event)),
      });
      extraOwners.push(recovered);
      return recovered;
    },
    files: () =>
      readdirSync(join(root, 'management-commands')).map((name) =>
        join(root, 'management-commands', name)
      ),
    serialized: () =>
      readdirSync(join(root, 'management-commands'))
        .map((name) => readFileSync(join(root, 'management-commands', name), 'utf8'))
        .join('\n'),
    async cleanup() {
      for (const native of conversations) native.close.resolve(true);
      await Promise.allSettled([owner, ...extraOwners].map((entry) => entry.close()));
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function controlledFingerprints(t: TestContext) {
  const callbacks: ((error?: Error) => void)[] = [];
  let started = 0;
  t.mock.method(
    crypto,
    'scrypt',
    (...[input, salt, , , callback]: Parameters<typeof crypto.scrypt>) => {
      assert.ok(Buffer.isBuffer(input) && Buffer.isBuffer(salt));
      started++;
      callbacks.push((error) =>
        callback(error ?? null, crypto.createHash('sha256').update(input).update(salt).digest())
      );
    }
  );
  syncBuiltinESMExports();
  t.after(async () => {
    try {
      for (let count = 0; callbacks.length && count < 32; count++) {
        const next = callbacks.shift();
        assert.ok(next);
        next(new Error('TEST fingerprint barrier cleanup'));
        await new Promise<void>((done) => setImmediate(done));
      }
      assert.equal(callbacks.length, 0, 'all captured TEST crypto gates are released');
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
  return {
    started: () => started,
    finish(error?: Error) {
      const next = callbacks.shift();
      assert.ok(next);
      next(error);
    },
  };
}
async function waiting(
  f: ReturnType<typeof fixture>,
  controlled?: ReturnType<typeof controlledFingerprints>
) {
  const started = f.owner.start(initial);
  controlled?.finish();
  await bounded(started, 'original start settles after its fingerprint callback');
  const native = f.conversations[0]!;
  native.authorize.resolve(authorization);
  await until(() => f.owner.read(lookup)?.phase === 'waiting-for-code');
  return native;
}
function original(f: ReturnType<typeof fixture>): StoredOAuthCommand {
  const saved = f.base.read(initial.operationId);
  assert.ok(saved?.kind === 'oauth');
  return saved;
}

function changeReceipt(f: ReturnType<typeof fixture>, change: 'missing' | 'changed' | 'corrupt') {
  if (change === 'missing') unlinkSync(f.files()[0]!);
  else if (change === 'corrupt') writeFileSync(f.files()[0]!, 'TEST-invalid-json');
  else f.base.write({ ...original(f), selectionDigest: 'e'.repeat(64) });
  return f.serialized();
}

for (const phase of ['authorizing', 'completing'] as const) {
  for (const change of ['missing', 'changed', 'corrupt', 'expired'] as const) {
    test(`G1c ${phase} progress cannot admit native work after ${change}`, async (t) => {
      const controlled = controlledFingerprints(t);
      t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
      let bytes = '',
        changed = false;
      const f = fixture({
        onProgress(event) {
          if (event.phase !== phase || changed) return;
          changed = true;
          if (change === 'expired') t.mock.timers.setTime(event.expiresAt);
          else bytes = changeReceipt(f, change);
        },
      });
      t.after(() => f.cleanup());
      if (phase === 'authorizing') {
        const started = f.owner.start(initial);
        controlled.finish();
        await bounded(started, 'controlled start settles after its fingerprint callback');
      } else {
        await waiting(f, controlled);
        const submitted = f.owner.complete({
          ...lookup,
          commandId: 'TEST-progress',
          code: 'TEST-code',
        });
        controlled.finish();
        await submitted;
      }
      const native = f.conversations[0]!;
      assert.equal(changed, true);
      assert.equal(phase === 'authorizing' ? native.authorizeCalls : native.completeCalls, 0);
      await f.owner.close().catch(() => undefined);
      assert.equal(native.closeCalls, 1);
      if (change === 'expired') assert.equal(original(f).reason, 'expired');
      else assert.equal(f.serialized(), bytes);
    });
  }
}

for (const action of ['authorize', 'complete'] as const) {
  test(`G1c late ${action} result cannot publish after the original deadline`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const f = fixture();
    t.after(() => f.cleanup());
    if (action === 'authorize') await f.owner.start(initial);
    else {
      await waiting(f);
      await f.owner.complete({ ...lookup, commandId: 'TEST-late-result', code: 'TEST-code' });
    }
    const native = f.conversations[0]!;
    t.mock.timers.setTime(original(f).expiresAt);
    if (action === 'authorize') native.authorize.resolve(authorization);
    else native.complete.resolve(true);
    await new Promise<void>((done) => setImmediate(done));
    assert.equal(native.closeCalls, 1);
    assert.equal(original(f).reason, 'expired');
    assert.equal(original(f).phase, 'cancelled');
    assert.equal(
      f.events.some(
        (event) => event.phase === (action === 'authorize' ? 'waiting-for-code' : 'completed')
      ),
      false
    );
  });
}

for (const field of ['profileId', 'configRevision'] as const) {
  for (const action of ['cancel', 'complete', 'authorization'] as const) {
    test(`G1c ${action} refuses a foreign ${field} before touching the active conversation`, async (t) => {
      const f = fixture();
      t.after(() => f.cleanup());
      const native = await waiting(f);
      const selected = { ...lookup, [field]: 'TEST-foreign' };
      f.base.write({ ...original(f), [field]: selected[field] });
      const bytes = f.serialized();
      if (action === 'authorization')
        assert.throws(() => f.owner.authorization(selected), { code: 'conflict' });
      else if (action === 'cancel')
        await assert.rejects(f.owner.cancel(selected), { code: 'conflict' });
      else
        await assert.rejects(
          f.owner.complete({ ...selected, commandId: 'TEST-foreign-control', code: 'TEST-code' }),
          { code: 'conflict' }
        );
      await new Promise<void>((done) => setImmediate(done));
      assert.equal(native.closeCalls, 0);
      assert.equal(native.completeCalls, 0);
      assert.equal(f.serialized(), bytes);
      await assert.rejects(f.owner.close(), { code: 'held' });
      assert.equal(native.closeCalls, 1);
      assert.equal(f.serialized(), bytes);
    });
  }
}

for (const change of ['changed', 'expired'] as const) {
  test(`G1c private authorization read refuses ${change} original without native effects`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const f = fixture();
    t.after(() => f.cleanup());
    const native = await waiting(f);
    if (change === 'changed') changeReceipt(f, change);
    else t.mock.timers.setTime(original(f).expiresAt);
    const bytes = f.serialized();
    assert.throws(() => f.owner.authorization(lookup));
    await new Promise<void>((done) => setImmediate(done));
    assert.equal(native.closeCalls, 0);
    assert.equal(native.completeCalls, 0);
    assert.equal(f.serialized(), bytes);
    await f.owner.close().catch(() => undefined);
    assert.equal(native.closeCalls, 1);
    if (change === 'changed') assert.equal(f.serialized(), bytes);
  });
}

test('G1c a recovered writer cannot publish after the first stop admission failed', async (t) => {
  const f = fixture({ blockClose: true });
  t.after(() => f.cleanup());
  const native = await waiting(f);
  const bytes = f.serialized();
  f.revoke();
  const closing = assert.rejects(f.owner.close(), { code: 'held' });
  await until(() => native.closeCalls === 1);
  f.restoreWriter();
  native.close.resolve(true);
  await closing;
  assert.equal(f.serialized(), bytes);
  assert.equal(native.closeCalls, 1);
  await assert.rejects(
    f.credentials.execute({
      profileId: initial.profileId,
      configRevision: initial.configRevision,
      commandId: 'TEST-writer-recovered',
      providerId: initial.providerId,
      kind: 'credential.forget',
    }),
    { code: 'held' }
  );
  assert.equal(f.countWrites(), 0);
});

for (const action of ['timer', 'cancel', 'close', 'blocked-close'] as const) {
  test(`G1c ${action} keeps a corrupt original untouched and closes its capture once`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
    const f = fixture({ blockClose: action === 'blocked-close' });
    t.after(() => f.cleanup());
    const native = await waiting(f);
    const pending = action === 'blocked-close' ? f.owner.cancel(lookup) : undefined;
    if (pending) await until(() => native.closeCalls === 1);
    const bytes = changeReceipt(f, 'corrupt');
    if (action === 'timer') {
      t.mock.timers.tick(30_000);
      await until(() => native.closeCalls === 1);
    } else if (action === 'cancel') await assert.rejects(f.owner.cancel(lookup));
    else if (action === 'blocked-close') native.close.resolve(true);
    await assert.rejects(f.owner.close(), { code: 'held' });
    if (pending) assert.equal((await pending).phase, 'held');
    assert.equal(native.closeCalls, 1);
    assert.equal(native.completeCalls, 0);
    assert.equal(f.serialized(), bytes);
  });
}



for (const phase of ['waiting-for-code', 'completed', 'cancelling', 'cancelled'] as const) {
  for (const committed of [false, true]) {
    test(`G1c ${phase} write failure preserves actual bytes: committed=${committed}`, async (t) => {
      let injected = false,
        bytes = '';
      const f = fixture({
        store: (base) => ({
          read: (id) => base.read(id),
          list: () => base.list(),
          write(record) {
            if (record.phase !== phase || injected) {
              base.write(record);
              return;
            }
            injected = true;
            if (committed) base.write(record);
            bytes = f.serialized();
            throw new Error('TEST uncertain publication');
          },
        }),
      });
      t.after(() => f.cleanup());
      if (phase === 'waiting-for-code') {
        await f.owner.start(initial);
        f.conversations[0]!.authorize.resolve(authorization);
      } else {
        const native = await waiting(f);
        if (phase === 'completed') {
          await f.owner.complete({ ...lookup, commandId: 'TEST-write-outcome', code: 'TEST-code' });
          native.complete.resolve(true);
        } else await f.owner.cancel(lookup);
      }
      await until(() => injected && f.conversations[0]!.closeCalls === 1);
      await assert.rejects(f.owner.close(), { code: 'held' });
      assert.equal(f.serialized(), bytes, 'cleanup cannot replace a failed publication outcome');
      assert.equal(f.conversations[0]!.closeCalls, 1);
      assert.equal(f.conversations[0]!.completeCalls, phase === 'completed' ? 1 : 0);
      const held = original(f).resourceHeld,
        originalPath = f.files()[0]!;
      const cold = f.restart();
      if (held)
        await assert.rejects(cold.start({ ...initial, operationId: 'TEST-cold-after-write' }), {
          code: 'held',
        });
      else {
        assert.equal(cold.read(lookup)?.phase, phase);
        assert.equal(
          (await cold.start({ ...initial, operationId: 'TEST-cold-after-write' })).phase,
          'authorizing'
        );
      }
      assert.equal(
        readFileSync(originalPath, 'utf8'),
        bytes,
        'cold recovery keeps the original receipt'
      );
    });
  }
}

test('one-character OAuth code gets a private salted fingerprint and cold replay preserves bytes after expiry and target drift', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  const native = await waiting(f),
    input = { ...lookup, commandId: 'TEST-salted', code: ' x ' };
  await f.owner.complete(input);
  const saved = original(f);
  assert.equal(saved.completionFingerprintKdf?.version, 1);
  const canonical = { commandId: input.commandId, code: 'x' };
  assert.equal(
    saved.completionFingerprint,
    (await deriveSecretFingerprint(canonical, saved.completionFingerprintKdf)).fingerprint
  );
  assert.equal(f.serialized().includes(managementDigest(canonical)), false);
  assert.equal(native.code, 'x');
  native.complete.resolve(true);
  await until(() => f.owner.read(lookup)?.phase === 'completed');
  const bytes = f.serialized();
  f.changeTarget();
  const cold = f.restart();
  t.mock.timers.enable({ apis: ['Date'], now: saved.expiresAt + 1 });
  assert.equal((await cold.complete({ ...input, code: 'x' })).phase, 'completed');
  await assert.rejects(cold.complete({ ...input, code: 'y' }), { code: 'conflict' });
  await assert.rejects(cold.complete({ ...input, commandId: 'TEST-other' }), { code: 'conflict' });
  assert.equal(f.serialized(), bytes);
  assert.equal(native.completeCalls, 1);
  assert.equal(JSON.stringify(f.events).includes('completionFingerprint'), false);
});

test('legacy pasted-code material is held while the actual native null-code completion retains its public identity', async (t) => {
  for (const browser of [false, true]) {
    const f = fixture({ browser });
    t.after(() => f.cleanup());
    const native = await waiting(f);
    let commandId = 'TEST-legacy',
      code: string | undefined = 'TEST-old-code';
    if (browser) {
      native.browser.resolve(true);
      await until(() => native.completeCalls === 1);
      native.complete.resolve(true);
      await until(() => f.owner.read(lookup)?.phase === 'completed');
      commandId = original(f).completionCommandId!;
      code = undefined;
    } else
      f.base.write({
        ...original(f),
        phase: 'completed',
        resourceHeld: false,
        completionCommandId: commandId,
        completionFingerprint: managementDigest({ commandId, code }),
      });
    assert.equal(original(f).completionMethod, 'code');
    assert.equal(original(f).completionFingerprintKdf, undefined);
    const bytes = f.serialized(),
      cold = f.restart();
    const mocked = t.mock.method(crypto, 'scrypt', () => {
      assert.fail('marker-less replay must not derive');
    });
    syncBuiltinESMExports();
    try {
      const replay = cold.complete({ ...lookup, commandId, ...(code ? { code } : {}) });
      if (browser) assert.equal((await replay).phase, 'completed');
      else {
        await assert.rejects(replay, { code: 'held' });
        await assert.rejects(cold.complete({ ...lookup, commandId }), { code: 'held' });
      }
      await assert.rejects(cold.complete({ ...lookup, commandId, code: 'TEST-changed' }), {
        code: browser ? 'conflict' : 'held',
      });
      assert.equal(cold.read(lookup)?.phase, 'completed');
      assert.equal((await cold.cancel(lookup)).phase, 'completed', 'independent original control is retained');
      assert.equal(f.serialized(), bytes);
      assert.equal(native.completeCalls, browser ? 1 : 0);
    } finally {
      mocked.mock.restore();
      syncBuiltinESMExports();
    }
  }
});

test('identical in-flight code joins once and browser completion cannot replace its original claim', async (t) => {
  const controlled = controlledFingerprints(t),
    f = fixture({ browser: true });
  t.after(() => f.cleanup());
  const native = await waiting(f, controlled);
  const input = { ...lookup, commandId: 'TEST-code', code: 'TEST-paste' };
  const first = f.owner.complete(input),
    duplicate = f.owner.complete(input);
  assert.equal(first, duplicate);
  await assert.rejects(f.owner.complete({ ...input, code: 'TEST-changed' }), { code: 'conflict' });
  await assert.rejects(f.owner.complete({ ...input, commandId: 'TEST-other' }), {
    code: 'conflict',
  });
  native.browser.resolve(true);
  await Promise.resolve();
  assert.equal(native.completeCalls, 0);
  assert.equal(controlled.started(), 2);
  controlled.finish();
  assert.deepEqual(await first, await duplicate);
  assert.equal(original(f).completionCommandId, input.commandId);
  assert.equal(native.completeCalls, 1);
  native.complete.resolve(true);
  await until(() => f.owner.read(lookup)?.phase === 'completed');
});

test('failed A allows B before the browser observer continues and B retains the only native completion', async (t) => {
  const controlled = controlledFingerprints(t),
    f = fixture({ browser: true });
  t.after(() => f.cleanup());
  const native = await waiting(f, controlled);
  const first = f.owner.complete({ ...lookup, commandId: 'TEST-A', code: 'TEST-A-code' });
  let second: Promise<ProviderOAuthSnapshot> | undefined;
  const retry = first.catch((error) => {
    assert.equal(error.code, 'held');
    second = f.owner.complete({ ...lookup, commandId: 'TEST-B', code: 'TEST-B-code' });
  });
  native.browser.resolve(true);
  await Promise.resolve();
  controlled.finish(new Error('TEST failed A'));
  await retry;
  assert.ok(second);
  assert.equal(controlled.started(), 3);
  assert.equal(native.completeCalls, 0);
  controlled.finish();
  await second;
  assert.equal(original(f).completionCommandId, 'TEST-B');
  assert.equal(native.code, 'TEST-B-code');
  assert.equal(native.completeCalls, 1);
  native.complete.resolve(true);
  await until(() => f.owner.read(lookup)?.phase === 'completed');
});

test('busy or failed code preparation leaves the original browser outcome and namespace intact', async (t) => {
  const controlled = controlledFingerprints(t);
  for (const busy of [false, true])
    for (const ok of [false, true]) {
      const f = fixture({ browser: true });
      t.after(() => f.cleanup());
      const native = await waiting(f, controlled);
      const fillers = busy
        ? Array.from({ length: 9 }, (_, index) => deriveSecretFingerprint('TEST-fill-' + index))
        : [];
      const rejected = assert.rejects(
        f.owner.complete({ ...lookup, commandId: 'TEST-rejected-code', code: 'TEST-code' }),
        { code: busy ? 'busy' : 'held' }
      );
      await assert.rejects(
        f.credentials.execute({
          commandId: 'TEST-no-early-release',
          profileId: initial.profileId,
          configRevision: initial.configRevision,
          providerId: initial.providerId,
          kind: 'credential.forget',
        }),
        { code: 'busy' }
      );
      native.browser.resolve(ok);
      await Promise.resolve();
      if (!busy) controlled.finish(new Error('TEST code derivation failed'));
      await rejected;
      if (ok) {
        await until(() => native.completeCalls === 1);
        assert.match(original(f).completionCommandId!, /^native:/);
        assert.equal(original(f).completionFingerprintKdf, undefined);
        assert.equal(native.code, undefined);
        native.complete.resolve(true);
        await until(() => f.owner.read(lookup)?.phase === 'completed');
      } else {
        await until(() => native.closeCalls === 1);
        assert.equal(native.completeCalls, 0);
      }
      for (let index = 0; index < fillers.length; index++) controlled.finish();
      await Promise.all(fillers);
    }
});

test('cancel and close clean before crypto settles while seal immediately fences and aborts', async (t) => {
  const controlled = controlledFingerprints(t);
  for (const action of ['cancel', 'close', 'seal'] as const) {
    const f = fixture();
    t.after(() => f.cleanup());
    const native = await waiting(f, controlled);
    const rejected = assert.rejects(
      f.owner.complete({ ...lookup, commandId: 'TEST-late-code', code: 'TEST-code' }),
      { code: 'held' }
    );
    if (action === 'cancel') await f.owner.cancel(lookup);
    else {
      if (action === 'seal') {
        f.owner.seal();
        assert.equal(native.closeCalls, 0);
      }
      await f.owner.close();
    }
    assert.equal(native.closeCalls, 1);
    const path = f.files()[0]!,
      bytes = readFileSync(path);
    const successor =
      action === 'cancel'
        ? f.owner.start({ ...initial, operationId: 'TEST-next-flow' })
        : undefined;
    controlled.finish();
    await rejected;
    if (successor) {
      controlled.finish();
      await bounded(successor, 'successor settles after its fingerprint callback');
    }
    assert.deepEqual(readFileSync(path), bytes);
    assert.equal(native.completeCalls, 0);
    if (action === 'cancel') assert.equal(f.conversations[1]?.completeCalls, 0);
  }
});

test('original deadline, writer and target are rechecked after crypto even before the expiry timer runs', async (t) => {
  const controlled = controlledFingerprints(t);
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  for (const fault of ['expired', 'writer', 'target'] as const) {
    t.mock.timers.setTime(100_000);
    const f = fixture();
    t.after(() => f.cleanup());
    const native = await waiting(f, controlled);
    const rejected = assert.rejects(
      f.owner.complete({ ...lookup, commandId: 'TEST-stale-code', code: 'TEST-code' })
    );
    const bytes = f.serialized();
    if (fault === 'expired') t.mock.timers.setTime(original(f).expiresAt);
    if (fault === 'writer') f.revoke();
    if (fault === 'target') f.changeTarget();
    controlled.finish();
    await rejected;
    assert.equal(native.completeCalls, 0);
    if (fault === 'expired') {
      await until(() => native.closeCalls === 1);
      assert.equal(original(f).reason, 'expired');
    } else assert.equal(f.serialized(), bytes);
  }
});

test('initial explicit and browser completion preserve an already-changed receipt before expiry cleanup', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  for (const browser of [false, true])
    for (const missing of [false, true]) {
      t.mock.timers.setTime(100_000);
      const f = fixture({ browser });
      t.after(() => f.cleanup());
      const native = await waiting(f);
      const expiresAt = original(f).expiresAt;
      if (missing) unlinkSync(f.files()[0]!);
      else f.base.write({ ...original(f), providerId: 'TEST-replaced-provider' });
      const bytes = f.serialized();
      t.mock.timers.setTime(expiresAt);
      const error = browser
        ? undefined
        : await f.owner
            .complete({ ...lookup, commandId: 'TEST-expired-code', code: 'TEST-code' })
            .then(
              () => undefined,
              (failure) => failure
            );
      if (browser) native.browser.resolve(true);
      await until(() => native.closeCalls === 1);
      await f.owner.close().catch(() => undefined);
      assert.equal(
        f.serialized(),
        bytes,
        'deadline cleanup cannot overwrite or resurrect the original receipt'
      );
      assert.equal(native.completeCalls, 0);
      if (!browser) assert.equal(error?.code, 'conflict');
    }
});

test('a missing or replaced receipt after derivation stays untouched through original native cleanup', async (t) => {
  const controlled = controlledFingerprints(t);
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  for (const missing of [false, true])
    for (const expired of [false, true]) {
      t.mock.timers.setTime(100_000);
      const f = fixture();
      t.after(() => f.cleanup());
      const native = await waiting(f, controlled);
      const expiresAt = original(f).expiresAt;
      const rejected = assert.rejects(
        f.owner.complete({ ...lookup, commandId: 'TEST-stale-receipt', code: 'TEST-code' }),
        { code: 'conflict' }
      );
      if (missing) unlinkSync(f.files()[0]!);
      else f.base.write({ ...original(f), providerId: 'TEST-replaced-provider' });
      const bytes = f.serialized();
      if (expired) t.mock.timers.setTime(expiresAt);
      controlled.finish();
      await rejected;
      await until(() => native.closeCalls === 1);
      await assert.rejects(f.owner.close(), { code: 'held' });
      assert.equal(f.serialized(), bytes);
      assert.equal(native.completeCalls, 0);
      assert.equal(f.base.read(initial.operationId) === undefined, missing);
    }
});

test('retained replay returns advanced progress and fences changed receipts without itself performing cleanup', async (t) => {
  const controlled = controlledFingerprints(t);
  for (const change of ['progress', 'missing', 'salt'] as const) {
    const f = fixture();
    t.after(() => f.cleanup());
    const native = await waiting(f, controlled);
    const input = { ...lookup, commandId: 'TEST-replay', code: 'TEST-code' };
    const first = f.owner.complete(input);
    controlled.finish();
    await first;
    const replay = f.owner.complete(input);
    const rejected =
      change === 'progress' ? undefined : assert.rejects(replay, { code: 'conflict' });
    if (change === 'progress') {
      native.complete.resolve(true);
      await until(() => f.owner.read(lookup)?.phase === 'completed');
    } else if (change === 'missing') unlinkSync(f.files()[0]!);
    else
      f.base.write({
        ...original(f),
        completionFingerprintKdf: { version: 1, salt: 'f'.repeat(32) },
      });
    const bytes = f.serialized();
    controlled.finish();
    if (change === 'progress') assert.equal((await replay).phase, 'completed');
    else {
      await rejected;
      assert.equal(native.closeCalls, 0, 'retained replay performs no native cleanup');
      await assert.rejects(f.owner.close(), { code: 'held' });
      assert.equal(native.closeCalls, 1);
      native.complete.resolve(true);
      await Promise.resolve();
    }
    assert.equal(f.serialized(), bytes);
    assert.equal(native.completeCalls, 1, 'only the original published completion was dispatched');
  }
});

test('replay fences an already-replaced live receipt before a late native result can overwrite it', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  const native = await waiting(f);
  const input = { ...lookup, commandId: 'TEST-existing-drift', code: 'TEST-code' };
  await f.owner.complete(input);
  f.base.write({ ...original(f), selectionDigest: 'c'.repeat(64) });
  const bytes = f.serialized();
  const refused = await f.owner.complete(input).then(
    () => false,
    (error) => {
      assert.equal(error.code, 'conflict');
      return true;
    }
  );
  assert.equal(native.closeCalls, 0, 'replay itself cannot close the original native conversation');
  native.complete.resolve(true);
  await new Promise<void>((done) => setImmediate(done));
  await f.owner.close().catch(() => undefined);
  assert.equal(
    f.serialized(),
    bytes,
    'late finish and cleanup cannot overwrite the already-changed receipt'
  );
  assert.equal(refused, true);
  assert.equal(native.completeCalls, 1);
});

test('completion write that commits then throws preserves its ID and descriptor through live and cold cleanup', async (t) => {
  const controlled = controlledFingerprints(t),
    failure = new Error('TEST completion fsync after rename');
  const f = fixture({
    blockClose: true,
    store: (base) => ({
      read: (id) => base.read(id),
      list: () => base.list(),
      write(record) {
        base.write(record);
        if (record.phase === 'completing') throw failure;
      },
    }),
  });
  t.after(() => f.cleanup());
  const native = await waiting(f, controlled);
  const input = { ...lookup, commandId: 'TEST-unknown-publication', code: 'TEST-code' };
  const rejected = assert.rejects(f.owner.complete(input), (error) => error === failure);
  controlled.finish();
  await rejected;
  await until(() => native.closeCalls === 1);
  const retained = f.owner.complete(input);
  controlled.finish();
  assert.equal(
    (await retained).phase,
    'held',
    'a retired uncertain publication still matches its committed original'
  );
  assert.equal(f.owner.read(lookup)?.phase, 'cancelling');
  native.close.resolve(true);
  await until(() => f.owner.read(lookup)?.phase === 'held');
  assert.equal(original(f).completionCommandId, input.commandId);
  assert.equal(original(f).completionFingerprintKdf?.version, 1);
  assert.equal(original(f).phase, 'completing');
  const bytes = f.serialized();
  await assert.rejects(f.owner.start({ ...initial, operationId: 'TEST-live-next' }), {
    code: 'held',
  });
  const cold = f.restart();
  await assert.rejects(cold.start({ ...initial, operationId: 'TEST-cold-next' }), { code: 'held' });
  const replay = cold.complete(input);
  controlled.finish();
  assert.equal((await replay).phase, 'held');
  assert.equal(f.serialized(), bytes);
  assert.equal(native.completeCalls, 0);
});

test('code OAuth admits once, persists before callback, publishes safe ordered progress and never journals auth material', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  assert.equal((await f.owner.start(initial)).phase, 'authorizing');
  const native = f.conversations[0]!;
  assert.equal(native.authorizeCalls, 1);
  assert.equal((await f.owner.start(initial)).phase, 'authorizing');
  assert.equal(f.conversations.length, 1);
  await assert.rejects(f.owner.start({ ...initial, fields: { 'TEST-client': 'TEST-different' } }), {
    code: 'conflict',
  });
  native.authorize.resolve(authorization);
  await until(() => f.owner.read(lookup)?.phase === 'waiting-for-code');
  assert.deepEqual(f.owner.authorization(lookup), {
    authorizationUrl: new URL(authorization.authorizationUrl).href,
    instructions: authorization.instructions,
  });
  const complete = { ...lookup, commandId: 'TEST-code-submit', code: 'TEST-private-code' };
  assert.equal((await f.owner.complete(complete)).phase, 'completing');
  assert.equal(native.code, complete.code);
  assert.equal((await f.owner.complete(complete)).phase, 'completing');
  assert.equal(native.completeCalls, 1);
  await assert.rejects(f.owner.complete({ ...complete, commandId: 'TEST-wrong-completion-id' }), {
    code: 'conflict',
  });
  await assert.rejects(f.owner.complete({ ...complete, code: 'TEST-different' }), {
    code: 'conflict',
  });
  native.complete.resolve(true);
  await until(() => f.owner.read(lookup)?.phase === 'completed');
  assert.equal((await f.owner.start(initial)).phase, 'completed');
  assert.equal(f.owner.authorization(lookup), null);
  assert.deepEqual(
    f.events.map((event) => event.phase),
    ['authorizing', 'waiting-for-code', 'completing', 'completed']
  );
  assert.deepEqual(
    f.events.map((event) => event.sequence),
    [1, 2, 3, 4]
  );
  const publicAndDurable = JSON.stringify(f.events) + f.serialized();
  for (const secret of [
    'TEST-private-code',
    'TEST-private-state',
    'TEST-private-field',
    'TEST-private-instructions',
    'authorizationUrl',
  ])
    assert.equal(publicAndDurable.includes(secret), false);
});

test('automatic OAuth has the same bound callback identity and rejects an injected authorization code', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  await f.owner.start(initial);
  const native = f.conversations[0]!;
  native.authorize.resolve({ ...authorization, completionMethod: 'auto' });
  await until(() => f.owner.read(lookup)?.phase === 'waiting-for-browser');
  await assert.rejects(
    f.owner.complete({ ...lookup, commandId: 'TEST-auto', code: 'TEST-unexpected' }),
    { code: 'invalid' }
  );
  assert.equal(native.completeCalls, 0);
  await f.owner.complete({ ...lookup, commandId: 'TEST-auto' });
  assert.equal(native.code, undefined);
  native.complete.resolve(true);
  await until(() => f.owner.read(lookup)?.phase === 'completed');
});

test('cancel fences before cleanup, retains the namespace until confirmed stop and ignores late authorization after reconnect', async (t) => {
  const f = fixture({ blockClose: true });
  t.after(() => f.cleanup());
  await f.owner.start(initial);
  const old = f.conversations[0]!;
  const cancelled = f.owner.cancel(lookup);
  assert.equal(f.owner.read(lookup)?.phase, 'cancelling');
  await assert.rejects(f.owner.start({ ...initial, operationId: 'TEST-replacement' }), {
    code: 'busy',
  });
  await until(() => old.closeCalls === 1);
  old.close.resolve(true);
  assert.equal((await cancelled).phase, 'cancelled');
  const replacement = { ...initial, operationId: 'TEST-replacement' };
  await f.owner.start(replacement);
  old.authorize.resolve(authorization);
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(f.owner.authorization(lookup), null);
  assert.equal(
    f.owner.read({ ...lookup, operationId: replacement.operationId })?.phase,
    'authorizing'
  );
  assert.equal(
    f.events.filter((event) => event.operationId === initial.operationId).at(-1)?.phase,
    'cancelled'
  );
  await assert.rejects(
    f.credentials.execute({
      commandId: 'TEST-forget',
      profileId: initial.profileId,
      configRevision: initial.configRevision,
      providerId: initial.providerId,
      kind: 'credential.forget',
    }),
    { code: 'busy' }
  );
  f.conversations[1]!.close.resolve(true);
});

test('cancel during callback closes the original target and a late success cannot complete the next account flow', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  await f.owner.start(initial);
  const old = f.conversations[0]!;
  old.authorize.resolve(authorization);
  await until(() => f.owner.read(lookup)?.phase === 'waiting-for-code');
  await f.owner.complete({ ...lookup, commandId: 'TEST-code', code: 'TEST-code' });
  f.changeTarget();
  assert.equal((await f.owner.cancel(lookup)).phase, 'cancelled');
  assert.equal(old.closeCalls, 1);
  const next = { ...initial, operationId: 'TEST-other-account' };
  await f.owner.start(next);
  old.complete.resolve(true);
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(f.owner.read(lookup)?.phase, 'cancelled');
  assert.equal(f.owner.read({ ...lookup, operationId: next.operationId })?.phase, 'authorizing');
  assert.equal(
    f.events.some(
      (event) => event.operationId === initial.operationId && event.phase === 'completed'
    ),
    false
  );
});

test('cold recovery holds the original pending OAuth request and cannot repeat authorization or create a second writer', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  await f.owner.start(initial);
  const recovered = f.restart();
  assert.equal(recovered.read(lookup)?.phase, 'held');
  assert.equal((await recovered.start(initial)).phase, 'held');
  assert.equal(recovered.authorization(lookup), null);
  await assert.rejects(recovered.start({ ...initial, operationId: 'TEST-new-id' }), {
    code: 'held',
  });
  assert.equal(f.conversations.length, 1);
});

test('unconfirmed OAuth writer cleanup remains held for credential mutations and shutdown', async (t) => {
  const f = fixture({ closeFails: true });
  t.after(() => f.cleanup());
  await f.owner.start(initial);
  assert.equal((await f.owner.cancel(lookup)).phase, 'held');
  assert.equal(f.base.read(initial.operationId)?.resourceHeld, true);
  await assert.rejects(
    f.credentials.execute({
      commandId: 'TEST-forget',
      profileId: initial.profileId,
      configRevision: initial.configRevision,
      providerId: initial.providerId,
      kind: 'credential.forget',
    }),
    { code: 'held' }
  );
  assert.equal(f.countWrites(), 0);
  await assert.rejects(f.owner.close(), { code: 'held' });
});

for (const clean of [true, false]) {
  test(`confirmed native rejection requires original cleanup before retry: cleanup=${clean}`, async (t) => {
    const f = fixture({ confirmedRejection: true, blockClose: true });
    t.after(() => f.cleanup());
    await f.owner.start(initial);
    const native = f.conversations[0]!;
    native.authorize.resolve({ ...authorization, completionMethod: 'auto' });
    await until(() => native.closeCalls === 1);
    assert.equal(f.owner.read(lookup)?.phase, 'cancelling');
    const next = { ...initial, operationId: 'TEST-explicit-retry' };
    await assert.rejects(f.owner.start(next), { code: 'busy' });
    native.close.resolve(clean);
    await until(() => f.owner.read(lookup)?.phase === (clean ? 'failed' : 'held'));
    assert.equal(f.owner.read(lookup)?.reason, 'native-rejected');
    assert.equal(f.base.read(initial.operationId)?.resourceHeld, !clean);
    assert.equal(f.owner.authorization(lookup), null);
    assert.equal(native.completeCalls, 0, 'rejection cannot become successful completion');
    if (clean) {
      assert.equal((await f.owner.start(next)).phase, 'authorizing');
      f.conversations[1]!.close.resolve(true);
    } else await assert.rejects(f.owner.start(next), { code: 'held' });
  });
}

test('completion admission loss stops the original flow without submitting a code', async (t) => {
  const f = fixture({
    store: (base) => ({
      read: (id) => base.read(id),
      list: () => base.list(),
      write(record) {
        if (record.phase === 'completing') throw new Error('TEST journal failure');
        base.write(record);
      },
    }),
  });
  t.after(() => f.cleanup());
  await f.owner.start(initial);
  const native = f.conversations[0]!;
  native.authorize.resolve(authorization);
  await until(() => f.owner.read(lookup)?.phase === 'waiting-for-code');
  await assert.rejects(
    f.owner.complete({ ...lookup, commandId: 'TEST-code', code: 'TEST-sensitive-code' })
  );
  await until(() => f.owner.read(lookup)?.phase === 'held');
  assert.equal(native.completeCalls, 0);
  assert.equal(native.closeCalls, 1);
  assert.equal(f.serialized().includes('TEST-sensitive-code'), false);
});

test('expiration cancels the captured flow and later authorization cannot restore it', async (t) => {
  const controlled = controlledFingerprints(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const f = fixture({ timeoutMs: 25 });
  t.after(() => f.cleanup());
  const started = f.owner.start(initial);
  controlled.finish();
  await bounded(started, 'controlled start settles after its fingerprint callback');
  t.mock.timers.tick(25);
  await until(() => f.owner.read(lookup)?.phase === 'cancelled');
  assert.equal(f.owner.read(lookup)?.reason, 'expired');
  f.conversations[0]!.authorize.resolve(authorization);
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(f.owner.authorization(lookup), null);
  assert.equal(f.conversations[0]!.closeCalls, 1);
});

test('revoked writer cannot publish late OAuth progress or overwrite its original claim', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  await f.owner.start(initial);
  f.revoke();
  f.conversations[0]!.authorize.resolve(authorization);
  await until(() => f.conversations[0]!.closeCalls === 1);
  await new Promise<void>((done) => setImmediate(done));
  assert.deepEqual(
    f.events.map((event) => event.phase),
    ['authorizing']
  );
  assert.equal(f.base.read(initial.operationId)?.phase, 'authorizing');
});

test('initial OAuth write that commits then throws keeps live and cold custody without authorizing or rewriting', async (t) => {
  const failure = new Error('TEST initial fsync failure after rename');
  const f = fixture({
    store: (base) => ({
      read: (id) => base.read(id),
      list: () => base.list(),
      write(record) {
        base.write(record);
        throw failure;
      },
    }),
  });
  t.after(() => f.cleanup());
  await assert.rejects(f.owner.start(initial), (error) => error === failure);
  const bytes = f.serialized();
  assert.equal(f.base.read(initial.operationId)?.phase, 'authorizing');
  assert.equal(f.base.read(initial.operationId)?.resourceHeld, true);
  assert.equal(f.conversations[0]?.authorizeCalls, 0);
  assert.equal(f.conversations[0]?.closeCalls, 1);
  await assert.rejects(f.owner.start({ ...initial, operationId: 'TEST-live-next' }), {
    code: 'held',
  });
  const cold = f.restart();
  await assert.rejects(cold.start({ ...initial, operationId: 'TEST-cold-next' }), { code: 'held' });
  assert.equal(f.serialized(), bytes);
  assert.equal(f.conversations.length, 1);
});

test('attempted initial publication failure retains custody even without a visible receipt', async (t) => {
  const f = fixture({
    store: (base) => ({
      read: (id) => base.read(id),
      list: () => base.list(),
      write(record) {
        if (record.kind === 'oauth') throw new Error('TEST initial journal failure');
        base.write(record);
      },
    }),
  });
  t.after(() => f.cleanup());
  await assert.rejects(f.owner.start(initial));
  assert.equal(f.conversations[0]?.authorizeCalls, 0);
  assert.equal(f.conversations[0]?.closeCalls, 1);
  assert.equal(f.base.read(initial.operationId), undefined);
  await assert.rejects(
    f.credentials.execute({
      commandId: 'TEST-set',
      profileId: initial.profileId,
      configRevision: initial.configRevision,
      providerId: initial.providerId,
      kind: 'credential.set',
      key: 'TEST-key',
    }),
    { code: 'held' }
  );
  assert.equal(f.countWrites(), 0);
});

test('construction failure before an initial write keeps the same live namespace retryable', async (t) => {
  let fail = true;
  const f = fixture({
    beforePrepare() {
      if (fail) throw new Error('TEST prepare before claim');
    },
  });
  t.after(() => f.cleanup());
  await assert.rejects(f.owner.start(initial), /prepare before claim/);
  assert.equal(f.base.read(initial.operationId), undefined);
  assert.equal(f.conversations.length, 0);
  fail = false;
  assert.equal(
    (await f.owner.start({ ...initial, operationId: 'TEST-after-prepare' })).phase,
    'authorizing'
  );
  assert.equal(f.conversations[0]?.authorizeCalls, 1);
});

test('unsafe authorization URLs never leave the captured flow and cause confirmed cleanup', async (t) => {
  for (const url of ['file:///TEST-private', 'https://TEST-user:TEST-password@TEST.invalid/']) {
    const f = fixture();
    t.after(() => f.cleanup());
    await f.owner.start(initial);
    f.conversations[0]!.authorize.resolve({ ...authorization, authorizationUrl: url });
    await until(() => f.owner.read(lookup)?.phase === 'held');
    assert.equal(f.owner.authorization(lookup), null);
    assert.equal(f.conversations[0]!.closeCalls, 1);
    assert.equal(JSON.stringify(f.events).includes(url), false);
  }
});

test('orderly shutdown cancels the owned pending flow durably and cold recovery permits a separate new intent', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  await f.owner.start(initial);
  await f.owner.close();
  assert.equal(f.base.read(initial.operationId)?.phase, 'cancelled');
  assert.equal(f.base.read(initial.operationId)?.resourceHeld, false);
  const recovered = f.restart();
  assert.equal((await recovered.start(initial)).phase, 'cancelled');
  assert.equal(f.conversations.length, 1);
  assert.equal(
    (await recovered.start({ ...initial, operationId: 'TEST-new-after-shutdown' })).phase,
    'authorizing'
  );
  f.conversations[0]!.authorize.resolve(authorization);
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(recovered.read(lookup)?.phase, 'cancelled');
  assert.equal(f.conversations[0]!.closeCalls, 1);
});

type StartInput = Omit<typeof initial, 'fields'> & { fields?: Record<string, string> };
function legacyStartPreimage(input: StartInput): string {
  return JSON.stringify({
    configRevision: input.configRevision,
    ...(input.fields === undefined
      ? {}
      : {
          fields: Object.fromEntries(
            Object.entries(input.fields).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          ),
        }),
    methodIndex: input.methodIndex,
    operationId: input.operationId,
    profileId: input.profileId,
    providerId: input.providerId,
  });
}
function retainedStart(
  input: StartInput = initial,
  patch: Partial<StoredOAuthCommand> = {}
): StoredOAuthCommand {
  return {
    schemaVersion: 1,
    kind: 'oauth',
    commandId: input.operationId,
    profileId: input.profileId,
    configRevision: input.configRevision,
    providerId: input.providerId,
    selectionDigest: 'a'.repeat(64),
    resourceId: 'b'.repeat(64),
    methodIndex: input.methodIndex,
    fingerprint: crypto.createHash('sha256').update(legacyStartPreimage(input)).digest('hex'),
    phase: 'held',
    completionMethod: null,
    resourceHeld: true,
    sequence: 1,
    expiresAt: Date.now() + 30_000,
    ...patch,
  };
}

test('G1d one-character and empty starts retain only salted private fingerprints with exact canonical bytes', async (t) => {
  const cases: Record<string, string>[] = [{ z: 'x', a: 'TEST-private' }, {}];
  for (const fields of cases) {
    const f = fixture();
    t.after(() => f.cleanup());
    const input: StartInput = { ...initial, fields };
    await f.owner.start(input);
    const saved = original(f),
      descriptor = saved.fingerprintKdf;
    assert.ok(descriptor);
    assert.equal(descriptor.version, 1);
    const expected = await new Promise<Buffer>((resolve, reject) =>
      crypto.scrypt(
        legacyStartPreimage(input),
        Buffer.from(descriptor.salt, 'hex'),
        32,
        { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
        (error, derived) => (error ? reject(error) : resolve(derived))
      )
    );
    assert.equal(saved.fingerprint, expected.toString('hex'));
    expected.fill(0);
    assert.equal(f.serialized().includes(retainedStart(input).fingerprint), false);
    assert.equal(f.serialized().includes('TEST-private'), false);
    assert.equal('fields' in saved, false);
    assert.equal(JSON.stringify(f.conversations[0]!.fields), JSON.stringify(fields));
    assert.equal(JSON.stringify(f.events).includes('fingerprint'), false);
    assert.equal(f.conversations[0]!.authorizeCalls, 1);
  }
});

test('G1d pending identical starts join once, reject changed identity, and capture mutable fields before crypto', async (t) => {
  const controlled = controlledFingerprints(t),
    f = fixture();
  t.after(() => f.cleanup());
  const input = structuredClone(initial),
    first = f.owner.start(input);
  const duplicate = f.owner.start(structuredClone(initial));
  assert.equal(first, duplicate);
  assert.equal(controlled.started(), 1);
  assert.equal(f.conversations.length, 1);
  assert.equal(f.conversations[0]!.authorizeCalls, 0);
  assert.deepEqual(f.files(), []);
  input.fields['TEST-client'] = 'TEST-mutated-after-call';
  await assert.rejects(f.owner.start(input), { code: 'conflict' });
  await assert.rejects(f.owner.start({ ...initial, profileId: 'TEST-another-resource' }), {
    code: 'conflict',
  });
  await assert.rejects(f.owner.start({ ...initial, operationId: 'TEST-same-namespace' }), {
    code: 'busy',
  });
  assert.equal(f.owner.start(structuredClone(initial)), first);
  controlled.finish();
  assert.deepEqual(
    await bounded(first, 'the joined start settles after one fingerprint callback'),
    await duplicate
  );
  assert.deepEqual(f.conversations[0]!.fields, initial.fields);
  assert.equal(controlled.started(), 1);
  assert.equal(f.conversations[0]!.authorizeCalls, 1);
  assert.equal(original(f).fingerprintKdf?.version, 1);
});

for (const action of ['cancel', 'expired', 'seal', 'close'] as const)
  test(
    'G1d preclaim ' +
      action +
      (action === 'seal' || action === 'close'
        ? ' retires native custody promptly but drains the actual crypto before owner close'
        : ' closes without awaiting crypto and cannot release a successor'),
    async (t) => {
      const controlled = controlledFingerprints(t);
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
      const f = fixture();
      t.after(() => f.cleanup());
      const started = f.owner.start(initial),
        rejected = assert.rejects(started, { code: 'held' });
      const native = f.conversations[0]!;
      assert.equal(native.authorizeCalls, 0);
      assert.deepEqual(f.files(), []);
      if (action === 'cancel')
        assert.equal(
          (
            await bounded(
              f.owner.cancel(lookup),
              'original cancellation settles without waiting for crypto'
            )
          ).phase,
          'cancelled'
        );
      else if (action === 'expired') t.mock.timers.tick(30_000);
      else if (action === 'seal') f.owner.seal();
      const closing = action === 'seal' || action === 'close' ? f.owner.close() : undefined;
      let closeSettled = false;
      if (closing)
        void closing.then(
          () => {
            closeSettled = true;
          },
          () => {
            closeSettled = true;
          }
        );
      await until(() => native.closeCalls === 1);
      assert.deepEqual(f.files(), []);
      assert.equal(native.authorizeCalls, 0);
      assert.doesNotThrow(() => f.fence.assertAvailable('b'.repeat(64)));
      if (action === 'cancel' || action === 'expired') {
        assert.equal(
          f.owner.start(initial),
          started,
          'the original token remains until its crypto callback'
        );
        const successor = f.owner.start({ ...initial, operationId: 'TEST-successor' });
        assert.throws(() => f.fence.assertAvailable('b'.repeat(64)), { code: 'busy' });
        controlled.finish();
        await bounded(rejected, 'original rejection settles after its fingerprint callback');
        assert.throws(() => f.fence.assertAvailable('b'.repeat(64)), { code: 'busy' });
        controlled.finish();
        await bounded(successor, 'successor start settles after its fingerprint callback');
        assert.equal(f.conversations[1]!.authorizeCalls, 1);
        assert.equal(f.conversations[1]!.closeCalls, 0);
      } else {
        assert.ok(closing);
        // C02: public/native retirement and actual owner settlement are distinct.
        // The original crypto callback must settle before close can release the owner.
        await new Promise<void>((done) => setImmediate(done));
        assert.equal(
          closeSettled,
          false,
          'owner drain cannot finish while original crypto is pending'
        );
        await assert.rejects(f.owner.start({ ...initial, operationId: 'TEST-after-seal' }), {
          code: 'held',
        });
        assert.equal(controlled.started(), 1);
        assert.equal(f.conversations.length, 1);
        controlled.finish();
        await bounded(rejected, 'original rejection settles after its fingerprint callback');
        await bounded(closing, 'sealed owner drain settles after the original crypto callback');
        assert.equal(closeSettled, true);
      }
      assert.equal(native.closeCalls, 1);
      assert.equal(native.authorizeCalls, 0);
      assert.equal(f.base.read(initial.operationId), undefined);
    }
  );

for (const fault of ['expired', 'writer', 'target'] as const)
  test('G1d preclaim rechecks original ' + fault + ' after crypto before any claim', async (t) => {
    const controlled = controlledFingerprints(t);
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const f = fixture();
    t.after(() => f.cleanup());
    const rejected = assert.rejects(f.owner.start(initial));
    if (fault === 'expired') t.mock.timers.setTime(130_000);
    if (fault === 'writer') f.revoke();
    if (fault === 'target') f.changeTarget();
    assert.equal(f.conversations[0]!.closeCalls, 0, 'the actual expiry callback has not fired');
    controlled.finish();
    await bounded(rejected, 'original rejection settles after its fingerprint callback');
    assert.equal(f.conversations[0]!.authorizeCalls, 0);
    assert.equal(f.conversations[0]!.closeCalls, 1);
    assert.deepEqual(f.files(), []);
    assert.doesNotThrow(() => f.fence.assertAvailable('b'.repeat(64)));
  });

test('G1d crypto wait consumes the original deadline and active custody receives only its remaining time', async (t) => {
  const controlled = controlledFingerprints(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const f = fixture();
  t.after(() => f.cleanup());
  const started = f.owner.start(initial);
  t.mock.timers.setTime(110_000);
  controlled.finish();
  assert.equal(
    (await bounded(started, 'the admitted start settles before checking its original deadline'))
      .expiresAt,
    130_000
  );
  assert.equal(original(f).expiresAt, 130_000);
  t.mock.timers.tick(19_999);
  assert.equal(f.owner.read(lookup)?.phase, 'authorizing');
  assert.equal(f.conversations[0]!.closeCalls, 0);
  t.mock.timers.tick(1);
  await until(() => f.owner.read(lookup)?.phase === 'cancelled');
  assert.equal(f.owner.read(lookup)?.reason, 'expired');
  assert.equal(f.conversations[0]!.closeCalls, 1);
});

for (const fault of ['busy', 'failed'] as const)
  test(
    'G1d ' + fault + ' fingerprint leaves a clean unclaimed ID and namespace retryable',
    async (t) => {
      const controlled = controlledFingerprints(t),
        f = fixture();
      t.after(() => f.cleanup());
      const fillers =
        fault === 'busy'
          ? Array.from({ length: 9 }, (_, index) =>
              deriveSecretFingerprint('TEST-start-queue-' + index)
            )
          : [];
      const rejected = assert.rejects(f.owner.start(initial), {
        code: fault === 'busy' ? 'busy' : 'held',
      });
      if (fault === 'failed') controlled.finish(new Error('TEST derivation unavailable'));
      await bounded(rejected, 'original rejection settles after its fingerprint callback');
      assert.deepEqual(f.files(), []);
      assert.equal(f.conversations[0]!.authorizeCalls, 0);
      assert.equal(f.conversations[0]!.closeCalls, 1);
      assert.doesNotThrow(() => f.fence.assertAvailable('b'.repeat(64)));
      for (let index = 0; index < fillers.length; index++) controlled.finish();
      await Promise.all(fillers);
      const retry = f.owner.start(initial);
      controlled.finish();
      await bounded(retry, 'explicit retry settles after its fingerprint callback');
      assert.equal(f.conversations.length, 2);
      assert.equal(f.conversations[1]!.authorizeCalls, 1);
    }
  );

for (const close of ['false', 'throw'] as const)
  test(
    'G1d unconfirmed preclaim close=' +
      close +
      ' keeps original custody without a fabricated receipt',
    async (t) => {
      const controlled = controlledFingerprints(t);
      const f = fixture({ closeFails: close === 'false', blockClose: close === 'throw' });
      t.after(() => f.cleanup());
      const rejected = assert.rejects(f.owner.start(initial), { code: 'held' });
      const cancelled = f.owner.cancel(lookup),
        native = f.conversations[0]!;
      await until(() => native.closeCalls === 1);
      if (close === 'throw') native.close.reject(new Error('TEST constructed close unknown'));
      assert.equal(
        (await bounded(cancelled, 'original construction cleanup settles')).phase,
        'held'
      );
      assert.deepEqual(f.files(), []);
      assert.equal(native.authorizeCalls, 0);
      controlled.finish();
      await bounded(rejected, 'original rejection settles after its fingerprint callback');
      await assert.rejects(f.owner.start(initial), { code: 'held' });
      await assert.rejects(f.owner.start({ ...initial, operationId: 'TEST-next-after-close' }), {
        code: 'held',
      });
      await assert.rejects(f.owner.close(), { code: 'held' });
      assert.equal(native.closeCalls, 1);
      assert.equal(f.conversations.length, 1);
    }
  );

for (const stage of [
  'before-claim',
  'other-resource',
  'during-close',
  'deleted-after-conflict',
  'corrupt-during-close',
] as const)
  test(
    'G1d ' + stage + ' original appearance cannot release held native custody or replace its bytes',
    async (t) => {
      const controlled = controlledFingerprints(t),
        f = fixture({ blockClose: true });
      t.after(() => f.cleanup());
      const started = f.owner.start(initial);
      const rejected = assert.rejects(started, {
        code: ['before-claim', 'other-resource', 'deleted-after-conflict'].includes(stage)
          ? 'conflict'
          : 'held',
      });
      let cancelled: ReturnType<OAuthOperationOwner['cancel']> | undefined;
      if (stage === 'during-close' || stage === 'corrupt-during-close') {
        cancelled = f.owner.cancel(lookup);
        await until(() => f.conversations[0]!.closeCalls === 1);
      }
      f.base.write(
        retainedStart(initial, {
          fingerprint: 'e'.repeat(64),
          ...(stage === 'other-resource'
            ? { resourceId: 'd'.repeat(64), selectionDigest: 'c'.repeat(64) }
            : {}),
        })
      );
      if (stage === 'corrupt-during-close') writeFileSync(f.files()[0]!, 'TEST-corrupt-original');
      if (!cancelled) {
        controlled.finish();
        await until(() => f.conversations[0]!.closeCalls === 1);
        if (stage === 'deleted-after-conflict') unlinkSync(f.files()[0]!);
      }
      const bytes = f.serialized();
      f.conversations[0]!.close.resolve(true);
      if (cancelled) {
        assert.equal(
          (await bounded(cancelled, 'original construction cleanup settles')).phase,
          'held'
        );
        controlled.finish();
      }
      await bounded(rejected, 'original rejection settles after its fingerprint callback');
      assert.throws(() => f.fence.assertAvailable('b'.repeat(64)), { code: 'held' });
      await assert.rejects(
        f.owner.start({ ...initial, operationId: 'TEST-custody-not-forgotten' }),
        { code: 'held' }
      );
      assert.equal(f.serialized(), bytes);
      assert.equal(f.conversations[0]!.authorizeCalls, 0);
      assert.equal(f.conversations[0]!.closeCalls, 1);
    }
  );

test('G1d cancel during retained start replay closes the actual original, not the replay token', async (t) => {
  const controlled = controlledFingerprints(t),
    f = fixture();
  t.after(() => f.cleanup());
  const native = await waiting(f, controlled),
    replay = f.owner.start(initial);
  assert.equal(controlled.started(), 2);
  const cancelled = await bounded(
    f.owner.cancel(lookup),
    'retained replay cannot intercept original cancellation'
  );
  assert.equal(cancelled.phase, 'cancelled');
  assert.equal(cancelled.sequence, 4);
  assert.equal(original(f).phase, 'cancelled');
  assert.equal(original(f).resourceHeld, false);
  assert.equal(native.closeCalls, 1);
  const bytes = f.serialized();
  controlled.finish();
  assert.equal(
    (await bounded(replay, 'read-only start replay settles after its fingerprint callback')).phase,
    'cancelled'
  );
  assert.equal(f.serialized(), bytes);
  assert.equal(f.conversations.length, 1);
  assert.equal(native.authorizeCalls, 1);
});

test('G1d retained start replay permits completion to advance and returns the latest durable projection', async (t) => {
  const controlled = controlledFingerprints(t),
    f = fixture({ browser: true });
  t.after(() => f.cleanup());
  const native = await waiting(f, controlled),
    replay = f.owner.start(initial);
  native.browser.resolve(true);
  await until(() => native.completeCalls === 1);
  native.complete.resolve(true);
  await until(() => f.owner.read(lookup)?.phase === 'completed');
  const bytes = f.serialized();
  controlled.finish();
  assert.equal(
    (await bounded(replay, 'read-only start replay settles after its fingerprint callback')).phase,
    'completed'
  );
  assert.equal(f.serialized(), bytes);
  assert.equal(native.authorizeCalls, 1);
  assert.equal(native.completeCalls, 1);
  assert.equal(native.closeCalls, 0);
  assert.equal(f.conversations.length, 1);
});

for (const change of ['missing', 'descriptor', 'corrupt', 'wrong-fields'] as const)
  test(
    'G1d retained start replay with ' +
      change +
      ' never reauthorizes or itself closes the native original',
    async (t) => {
      const controlled = controlledFingerprints(t),
        f = fixture();
      t.after(() => f.cleanup());
      const native = await waiting(f, controlled);
      const input =
        change === 'wrong-fields'
          ? { ...initial, fields: { 'TEST-client': 'TEST-wrong' } }
          : initial;
      const rejected = assert.rejects(f.owner.start(input), {
        code: change === 'corrupt' ? 'held' : 'conflict',
      });
      if (change === 'missing') unlinkSync(f.files()[0]!);
      else if (change === 'descriptor')
        f.base.write({ ...original(f), fingerprintKdf: { version: 1, salt: 'f'.repeat(32) } });
      else if (change === 'corrupt') writeFileSync(f.files()[0]!, 'TEST-corrupt-start');
      const bytes = f.serialized();
      controlled.finish();
      await bounded(rejected, 'original rejection settles after its fingerprint callback');
      assert.equal(native.closeCalls, 0);
      assert.equal(native.authorizeCalls, 1);
      assert.equal(f.conversations.length, 1);
      assert.equal(f.serialized(), bytes);
      if (change === 'wrong-fields') {
        assert.equal(f.owner.authorization(lookup)?.instructions, authorization.instructions);
        assert.equal(
          (
            await bounded(
              f.owner.cancel(lookup),
              'original cancellation settles without waiting for crypto'
            )
          ).phase,
          'cancelled'
        );
      } else {
        await assert.rejects(f.owner.close(), { code: 'held' });
        assert.equal(f.serialized(), bytes);
      }
    }
  );

test('G1d salted cold start replay keeps its descriptor and original route after expiry and selection drift', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  await f.owner.start(initial);
  await f.owner.cancel(lookup);
  const saved = original(f),
    bytes = f.serialized();
  assert.ok(saved.fingerprintKdf);
  f.changeTarget();
  const cold = f.restart();
  t.mock.timers.enable({ apis: ['Date'], now: saved.expiresAt + 1 });
  assert.equal((await cold.start(initial)).phase, 'cancelled');
  await assert.rejects(cold.start({ ...initial, fields: { 'TEST-client': 'TEST-wrong' } }), {
    code: 'conflict',
  });
  assert.equal(f.serialized(), bytes);
  assert.equal(f.conversations.length, 1);
  assert.equal(f.conversations[0]!.authorizeCalls, 1);
});

test('released cancelled original recovery stays distinct from completed verification', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  await f.owner.start(initial);
  assert.throws(() => f.owner.assertCancelledOriginal(original(f)), { code: 'held' });
  assert.equal((await f.owner.cancel(lookup)).phase, 'cancelled');
  const saved = original(f),
    bytes = f.serialized();
  assert.equal(saved.resourceHeld, false);
  assert.equal(saved.completionMethod, null, 'cancel before authorization needs no completion');
  assert.throws(() => f.owner.assertCompletedOriginal(saved), { code: 'held' });

  f.changeTarget();
  const cold = f.restart();
  const replay = cold.start(initial);
  assert.throws(() => cold.assertCancelledOriginal(saved), { code: 'held' });
  assert.equal((await replay).phase, 'cancelled');
  assert.doesNotThrow(() => cold.assertCancelledOriginal(saved));
  assert.throws(() => cold.assertCompletedOriginal(saved), { code: 'held' });
  assert.equal((await cold.cancel(lookup)).phase, 'cancelled');
  assert.equal(f.serialized(), bytes);
  assert.equal(f.conversations.length, 1);
  assert.equal(f.conversations[0]!.authorizeCalls, 1);
  assert.equal(f.conversations[0]!.completeCalls, 0);

  f.base.write({ ...saved, selectionDigest: 'f'.repeat(64) });
  const changed = f.serialized();
  assert.throws(() => cold.assertCancelledOriginal(saved), { code: 'held' });
  assert.equal(f.serialized(), changed);
  cold.seal();
  assert.throws(() => cold.assertCancelledOriginal(original(f)), { code: 'held' });
});

test('G1d markerless completed start and verification hold without derivation, migration or selection', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  const input = { ...initial, fields: { z: 'TEST-last', a: 'TEST-first' } };
  const saved = retainedStart(input, {
    phase: 'completed',
    resourceHeld: false,
    sequence: 4,
    completionMethod: 'code',
    completionCommandId: 'TEST-legacy-completed',
    completionFingerprint: 'e'.repeat(64),
    expiresAt: 1,
  });
  assert.equal(saved.fingerprint, managementDigest(input));
  f.base.write(saved);
  const bytes = f.serialized();
  f.changeTarget();
  const cold = f.restart();
  t.mock.method(crypto, 'scrypt', () => {
    assert.fail('legacy start replay cannot derive');
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  await assert.rejects(cold.start({ ...input, fields: { a: 'TEST-first', z: 'TEST-last' } }), {
    code: 'held',
  });
  await assert.rejects(cold.start({ ...input, fields: { z: 'TEST-changed', a: 'TEST-first' } }), {
    code: 'held',
  });
  await assert.rejects(cold.verifyOriginal(input), { code: 'held' });
  assert.equal(cold.read(lookup)?.phase, 'completed');
  assert.equal((await cold.cancel(lookup)).phase, 'completed');
  assert.equal(f.serialized(), bytes);
  assert.equal(original(f).fingerprintKdf, undefined);
  assert.equal(f.conversations.length, 0);
  assert.deepEqual(f.events, []);
});

test('G1d malformed retained start descriptor is held without selecting a fresh native operation', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  f.base.write(retainedStart());
  const malformed = { ...original(f), fingerprintKdf: { version: 2, salt: 'a'.repeat(32) } };
  writeFileSync(
    f.files()[0]!,
    JSON.stringify({ ...malformed, digest: managementDigest(malformed) })
  );
  const bytes = f.serialized();
  await assert.rejects(f.owner.start(initial), { code: 'held' });
  assert.equal(f.serialized(), bytes);
  assert.equal(f.conversations.length, 0);
  assert.deepEqual(f.events, []);
});

test('G1d an already-replaced live START identity is fenced before derivation without read-only native cleanup', async (t) => {
  const controlled = controlledFingerprints(t),
    f = fixture({ browser: true });
  t.after(() => f.cleanup());
  const native = await waiting(f, controlled);
  f.base.write({ ...original(f), selectionDigest: 'c'.repeat(64) });
  const bytes = f.serialized(),
    count = controlled.started();
  await assert.rejects(f.owner.start(initial), { code: 'conflict' });
  assert.equal(controlled.started(), count);
  assert.equal(native.closeCalls, 0);
  native.browser.resolve(true);
  await until(() => native.closeCalls === 1);
  await assert.rejects(f.owner.close(), { code: 'held' });
  assert.equal(f.serialized(), bytes);
  assert.equal(native.completeCalls, 0);
  assert.equal(f.conversations.length, 1);
});

for (const boundary of ['read', 'write'] as const) {
  for (const fault of ['writer', 'target', 'seal', 'expired'] as const) {
    test(`G1d initial claim ${boundary} rechecks ${fault} before native handoff`, async (t) => {
      const controlled = controlledFingerprints(t);
      t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
      let invalidate: (() => void) | undefined;
      let writes = 0;
      const crossBoundary = () => {
        const action = invalidate;
        invalidate = undefined;
        action?.();
      };
      const f = fixture({
        store: (base) => ({
          list: () => base.list(),
          read(id) {
            const record = base.read(id);
            if (boundary === 'read') crossBoundary();
            return record;
          },
          write(record) {
            base.write(record);
            writes++;
            if (boundary === 'write') crossBoundary();
          },
        }),
      });
      t.after(() => f.cleanup());
      const started = f.owner.start(initial);
      const rejected = assert.rejects(started);
      assert.equal(controlled.started(), 1);
      invalidate =
        fault === 'writer'
          ? f.revoke
          : fault === 'target'
            ? f.changeTarget
            : fault === 'seal'
              ? () => f.owner.seal()
              : () => t.mock.timers.setTime(130_000);
      controlled.finish();
      await bounded(rejected, 'the original claim rejects after its admission changed');
      assert.equal(f.conversations[0]!.authorizeCalls, 0);
      assert.equal(f.conversations[0]!.closeCalls, 1);
      assert.deepEqual(f.events, []);
      if (boundary === 'read') {
        assert.equal(writes, 0);
        assert.equal(f.base.read(initial.operationId), undefined);
        assert.doesNotThrow(() => f.fence.assertAvailable('b'.repeat(64)));
      } else {
        assert.equal(writes, 1, 'cleanup does not rewrite the uncertain original claim');
        assert.equal(f.base.read(initial.operationId)?.phase, 'authorizing');
        assert.equal(f.base.read(initial.operationId)?.resourceHeld, true);
        assert.throws(() => f.fence.assertAvailable('b'.repeat(64)), { code: 'held' });
      }
    });
  }
}

async function completedOriginal(f: ReturnType<typeof fixture>) {
  await f.owner.start(initial);
  const native = f.conversations[0]!;
  native.authorize.resolve({ ...authorization, completionMethod: 'auto' });
  await until(() => f.owner.read(lookup)?.phase === 'waiting-for-browser');
  await f.owner.complete({ ...lookup, commandId: 'TEST-original-completion' });
  native.complete.resolve(true);
  await until(() => f.owner.read(lookup)?.phase === 'completed');
  return native;
}

for (const protectedTarget of [false, true]) {
  test(`completed-original verifier follows the actual ${protectedTarget ? 'protected' : 'markerless'} producer after native expiry`, async (t) => {
    const f = fixture();
    t.after(() => f.cleanup());
    if (protectedTarget) await f.protect();
    const native = await completedOriginal(f),
      saved = original(f);
    const bytes = f.serialized(),
      events = f.events.length;
    const header = protectedTarget
      ? readFileSync(join(f.root, '.host-fingerprint-identity.json'))
      : undefined;
    const verifier = f.originalVerifier(protectedTarget);
    t.mock.method(Date, 'now', () => saved.expiresAt + 1);
    const first = verifier.verifyOriginal(initial),
      same = verifier.verifyOriginal(structuredClone(initial));
    assert.equal(first, same, 'same-mode duplicates retain the exact public verification promise');
    await assert.rejects(verifier.start(initial), { code: 'conflict' });
    await assert.rejects(
      verifier.verifyOriginal({ ...initial, fields: { changed: 'TEST-different' } }),
      { code: 'conflict' }
    );
    const result = await first;
    assert.doesNotThrow(() => verifier.assertCompletedOriginal(saved));
    assert.throws(() => verifier.assertCancelledOriginal(saved), { code: 'held' });
    assert.deepEqual(result, {
      operationId: initial.operationId,
      profileId: initial.profileId,
      configRevision: initial.configRevision,
      providerId: initial.providerId,
      methodIndex: initial.methodIndex,
      phase: 'completed',
      completionMethod: 'auto',
      sequence: saved.sequence,
      expiresAt: saved.expiresAt,
    });
    assert.equal(f.serialized(), bytes);
    assert.equal(f.events.length, events);
    assert.equal(f.conversations.length, 1);
    assert.equal(native.authorizeCalls, 1);
    assert.equal(native.completeCalls, 1);
    assert.equal(native.closeCalls, 0);
    if (header)
      assert.deepEqual(readFileSync(join(f.root, '.host-fingerprint-identity.json')), header);
  });
}

test('completed-original verification rejects mismatched submitted fields without changing the real completion', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  await f.protect();
  await completedOriginal(f);
  const bytes = f.serialized(),
    verifier = f.originalVerifier();
  await assert.rejects(
    verifier.verifyOriginal({ ...initial, fields: { 'TEST-client': 'TEST-foreign-field' } }),
    { code: 'conflict' }
  );
  for (const change of [
    { providerId: 'TEST-other' },
    { methodIndex: 1 },
    { operationId: 'TEST-missing' },
    { profileId: 'TEST-other' },
    { configRevision: 'TEST-other' },
    { unexpected: true },
  ])
    await assert.rejects(verifier.verifyOriginal({ ...initial, ...change }));
  assert.equal(f.serialized(), bytes);
  assert.equal((await verifier.verifyOriginal(initial)).phase, 'completed');
});

for (const change of ['missing', 'changed', 'corrupt'] as const) {
  test(`completed-original verification retains observed ${change} receipt loss across the field KDF`, async (t) => {
    const f = fixture();
    t.after(() => f.cleanup());
    await f.protect();
    await completedOriginal(f);
    const bytes = f.files().map((path) => [path, readFileSync(path)] as const);
    const verifier = f.originalVerifier(),
      cryptoGate = controlledFingerprints(t);
    const pending = verifier.verifyOriginal(initial),
      rejected = assert.rejects(pending);
    assert.equal(cryptoGate.started(), 1);
    changeReceipt(f, change);
    try {
      verifier.read(lookup);
    } catch {
      /* This observes the same actual receipt failure. */
    }
    for (const [path, value] of bytes) writeFileSync(path, value, { mode: 0o600 });
    cryptoGate.finish();
    await rejected;
    await verifier.settlePreparations();
    assert.equal(f.conversations.length, 1);
  });
}

for (const change of ['missing', 'foreign', 'unpaired'] as const) {
  test(`completed protected original refuses a ${change} Header without fresh identity work`, async (t) => {
    const f = fixture();
    t.after(() => f.cleanup());
    await f.protect();
    await completedOriginal(f);
    const file = join(f.root, '.host-fingerprint-identity.json'),
      bytes = readFileSync(file),
      receipt = f.serialized();
    let verifier: OAuthOperationOwner;
    if (change === 'missing') {
      unlinkSync(file);
      verifier = f.originalVerifier();
    } else if (change === 'unpaired') verifier = f.originalVerifier(false);
    else {
      const foreign = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-foreign-oauth-owner-')));
      t.after(() => rmSync(foreign, { recursive: true, force: true }));
      const identity = new ManagementFingerprintIdentity(
        foreign,
        { ownerId: 'TEST-oauth-owner', profileId: 'TEST-oauth-host' },
        () => {},
        new FileManagementCommandStore(foreign)
      );
      identity.capture();
      verifier = f.originalVerifier(true, foreign);
    }
    const gate = controlledFingerprints(t);
    await assert.rejects(verifier.verifyOriginal(initial));
    assert.equal(gate.started(), 0, 'Header refusal precedes any original-field KDF');
    assert.equal(f.serialized(), receipt);
    if (change === 'missing') {
      assert.equal(readdirSync(f.root).includes('.host-fingerprint-identity.json'), false);
      writeFileSync(file, bytes, { mode: 0o600 });
      await assert.rejects(
        verifier.verifyOriginal(initial),
        'the observed physical loss remains sticky'
      );
    } else assert.deepEqual(readFileSync(file), bytes);
  });
}

for (const control of ['cancel', 'seal'] as const) {
  test(`completed-original ${control} retires its reply while close retains the actual verification settlement`, async (t) => {
    const f = fixture();
    t.after(() => f.cleanup());
    await f.protect();
    const native = await completedOriginal(f),
      bytes = f.serialized();
    const verifier = f.originalVerifier(),
      gate = controlledFingerprints(t);
    const pending = verifier.verifyOriginal(initial),
      rejected = assert.rejects(pending, { code: 'held' });
    assert.equal(gate.started(), 1);
    if (control === 'cancel') assert.equal((await verifier.cancel(lookup)).phase, 'completed');
    else verifier.sealPreparations();
    await rejected;
    let closed = false;
    const closing = verifier.close().then(() => {
      closed = true;
    });
    await new Promise<void>((done) => setImmediate(done));
    assert.equal(closed, false);
    assert.equal(native.closeCalls, 0);
    gate.finish();
    await closing;
    assert.equal(f.serialized(), bytes);
    assert.equal(f.conversations.length, 1);
  });
}
