import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { OpenCodeV2ManagementHost } from '../dist/adapters/providers/OpenCodeV2ManagementHost.js';
import { retainOpenCodeV2CatalogResultGuard } from '../dist/adapters/providers/openCodeV2CatalogResultGuards.js';
import { OpenCodeV2CredentialScope, deriveCapturedOpenCodeV2Credential } from '../dist/adapters/providers/OpenCodeV2CredentialScope.js';
import { PreparedOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { CredentialCommandOwner } from '../dist/management/CredentialCommandOwner.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { ManagementCommandError } from '../dist/management/commandIdentity.js';
import { managementDigest } from '../dist/management/identity.js';
import { matchesOpenCodeV2AuthWitness } from '../dist/management/openCodeV2AuthWitness.js';
import { openCodeManagementProfileSchema } from '../dist/management/profile.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';
import { prepareOpenCodeProbeAccount } from '../dist/composition/openCodeProbeAccount.js';
import { testLegacyOpenCodeAuthDigest } from './fixtures/opencode-auth-material.ts';
import type { ProviderManagementCatalog } from '../dist/management/contracts.js';

/** The real Host binds owner and credential-proof checks to each catalog result it returns. */
function provenCatalog<T extends ProviderManagementCatalog>(result: T): T {
  retainOpenCodeV2CatalogResultGuard(result, () => {});
  return result;
}

function testProfile(root: string) {
  return openCodeManagementProfileSchema.parse({
    provider: 'opencode', nativeGeneration: 'v2', protocolRevision: '2.1.4',
    profileId: 'TEST-profile', configRevision: 'TEST-config', accountBinding: 'TEST-account',
    cwd: root, executable: { path: join(root, 'TEST-bun'), sha256: 'a'.repeat(64) },
    environment: Object.fromEntries(['HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME']
      .map(key => [key, root])),
    endpoint: 'http://127.0.0.1:19332', timeoutMs: 1000,
    nativeModel: { providerId: 'TEST-provider', modelId: 'TEST-model' },
    embedded: { version: '2.1.4', platform: process.platform, arch: process.arch,
      directory: join(root, 'engine'), manifestSha256: 'b'.repeat(64), externalDirectory: 'deny' },
  });
}

// Each independent fixture retains its 30-second test budget. The serial matrix may
// now take longer than 30 seconds in total; native and product deadlines stay unchanged.
for (const encoding of ['protected', 'legacy', 'wrapped-legacy'] as const)
for (const scenario of ['same-account', 'account-changed', 'home-changed', 'key-changed', 'later-success', 'unknown'] as const)
await test(`credential recovery preserves protected account evidence and original history [${encoding}/${scenario}]`, { concurrency: false, timeout: 30_000 }, async t => {
  const startedAt = Date.now(), phases: { encoding: string; scenario: string; phase: string; at: number }[] = [];
  let completed = false;
  t.after(() => {
    if (!completed) for (const phase of phases) {
      try { t.diagnostic(JSON.stringify({ startedAt, ...phase })); } catch { /* Observation only. */ }
    }
  });
  let admissions = 0;
  t.mock.method(OpenCodeV2ManagementHost.prototype, 'keyOperation', async () => {
    admissions++;
    throw new Error('TEST ends at original native admission; no native connection is simulated');
  });
  t.diagnostic('encoding=' + encoding + ' scenario=' + scenario);
  const mark = (phase: string) => { phases.push({ encoding, scenario, phase, at: Date.now() }); };
  mark('scenario-entered');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v2-key-revision-')));
  const assertCurrent = () => t.signal.throwIfAborted();
  let preparation: ProviderManagementCoordinator | undefined, owner: ProviderManagementCoordinator | undefined;
  try {
    assertCurrent();
    const profile = testProfile(root), store = new FileManagementCommandStore(root);
    const directories = Object.fromEntries(['HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'].map(key => {
      const path = profile.environment[key]!, stat = statSync(path);
      return [key, { path, dev: stat.dev, ino: stat.ino }];
    }));
    preparation = encoding === 'protected' ? new ProviderManagementCoordinator([profile], assertCurrent, root) : undefined;
    mark('target-preparation');
    const preparedTarget = await preparation?.prepareProfileTarget(profile, assertCurrent);
    mark('target-ready');
    const target = preparedTarget?.target ?? { profileId: profile.profileId, configRevision: profile.configRevision,
      selectionDigest: managementDigest({ profile, directories }), resourceId: managementDigest(directories.XDG_DATA_HOME) };
    let accepted = false, beforeDigest = '', afterDigest = '';
    // Controlled native progress goes through the real command owner, validator, private auth publication and journal.
    const originalOwner = new CredentialCommandOwner({ store, assertCurrent,
      select: () => target,
      async perform(command, _target, progress) {
        if (command.kind !== 'credential.set') throw new Error('TEST only sets its own key');
        const scope = new OpenCodeV2CredentialScope(profile, command.providerId, () => !t.signal.aborted);
        const publication = scope.prepare(command.key);
        beforeDigest = testLegacyOpenCodeAuthDigest(profile, command.providerId);
        mark('before-auth-kdf:' + command.commandId);
        const before = await deriveCapturedOpenCodeV2Credential(publication.before,
          preparedTarget ? { ...preparedTarget.fingerprintKdf } : undefined, assertCurrent);
        mark('before-auth-ready:' + command.commandId);
        const base = { integrationId: 'TEST-integration', nativeNamespace: managementDigest({ profile, commandId: command.commandId }),
          beforeAuthDigest: before.fingerprint, authWitnessKdf: before.fingerprintKdf,
          authWitnessVersion: 2 as const };
        progress({ ...base, phase: 'key-intent' });
        const connected = { ...base, credentialId: 'cred_TEST' };
        progress({ ...connected, phase: 'key-connected' });
        const publishedAuth = publication.publish();
        afterDigest = testLegacyOpenCodeAuthDigest(profile, command.providerId);
        mark('after-auth-kdf:' + command.commandId);
        const after = await deriveCapturedOpenCodeV2Credential(publishedAuth, before.fingerprintKdf, assertCurrent);
        mark('after-auth-ready:' + command.commandId);
        const published = { ...connected, authDigest: after.fingerprint };
        progress({ ...published, phase: 'key-published' });
        const verification = { commandId: 'TEST-verify-' + command.commandId, modelId: 'TEST-provider/TEST-model' };
        progress({ ...published, phase: 'probe-intent', verification });
        progress({ ...published, phase: 'probe-completed', verification: { ...verification, ok: accepted } });
        return { ok: accepted, settled: true, ...(!accepted && scenario !== 'unknown' ? { rejected: true } : {}) };
      },
    });
    const originalCommand = { profileId: profile.profileId, configRevision: profile.configRevision,
      providerId: 'TEST-provider', commandId: 'TEST-rejected', kind: 'credential.set' as const, key: 'TEST-rejected-key' };
    const executeOriginal = async (command: typeof originalCommand) => {
      const receipt = await originalOwner.execute(command);
      const record = store.read(command.commandId);
      assert.ok(record?.kind === 'credential.set' && record.openCodeV2?.phase === 'probe-completed');
      assert.equal(record.openCodeV2.authWitnessVersion, 2, 'only the current format may advance through the real owner');
      if (encoding !== 'protected') {
        // Independently author an exact historical original AFTER current publication has settled.
        // Its legacy target above is derived from the original full profile and actual directory identities.
        const { authWitnessVersion: _version, authWitnessKdf, ...progress } = record.openCodeV2;
        assert.ok(authWitnessKdf);
        mark('historical-before-kdf:' + command.commandId);
        assertCurrent();
        const before = encoding === 'legacy' ? beforeDigest
          : (await deriveSecretFingerprint({ kind: 'opencode-v2-auth-witness-v1', digest: beforeDigest }, authWitnessKdf)).fingerprint;
        mark('historical-before-ready:' + command.commandId);
        assertCurrent();
        const after = encoding === 'legacy' ? afterDigest
          : (await deriveSecretFingerprint({ kind: 'opencode-v2-auth-witness-v1', digest: afterDigest }, authWitnessKdf)).fingerprint;
        mark('historical-after-ready:' + command.commandId);
        assertCurrent();
        store.write({ ...record, openCodeV2: { ...progress, beforeAuthDigest: before, authDigest: after,
          ...(encoding === 'wrapped-legacy' ? { authWitnessKdf } : {}) } });
      }
      return receipt;
    };
    mark('original-execute');
    const originalReceipt = await executeOriginal(originalCommand);
    mark('original-settled');
    const originalRecord = store.read(originalCommand.commandId);
    assert.ok(originalRecord?.kind === 'credential.set');
    if (encoding !== 'protected') {
      assert.equal(originalRecord.selectionFingerprintKdf, undefined, 'historical target stays unchanged');
      assert.equal(Boolean(originalRecord.openCodeV2?.authWitnessKdf), encoding === 'wrapped-legacy');
      const auth = new OpenCodeV2CredentialScope(profile, originalCommand.providerId, () => !t.signal.aborted).capture();
      const sameOriginal = () => {
        assertCurrent();
        assert.deepEqual(store.read(originalCommand.commandId), originalRecord);
      };
      assert.equal(await matchesOpenCodeV2AuthWitness(auth, originalRecord, sameOriginal),
        encoding === 'wrapped-legacy' && scenario !== 'unknown',
        'only a settled actual protected historical witness authenticates the retained account');
      sameOriginal();
    }
    const selected = { ...profile, profileId: 'runtime-source:' + 'c'.repeat(64), configRevision: 'c'.repeat(64) };
    if (scenario === 'account-changed') selected.accountBinding = 'TEST-other-account';
    if (scenario === 'home-changed') {
      const home = join(root, 'TEST-other-home'); mkdirSync(home, { mode: 0o700 });
      selected.environment = { ...profile.environment, HOME: home };
    }
    if (scenario === 'key-changed') writeFileSync(join(root, 'opencode/auth.json'),
      JSON.stringify({ 'TEST-provider': { type: 'api', key: 'TEST-independent-key' } }), { mode: 0o600 });
    if (scenario === 'later-success') {
      accepted = true;
      mark('later-success-execute');
      assert.equal((await executeOriginal({ ...originalCommand, commandId: 'TEST-later-success' })).phase, 'completed');
      mark('later-success-settled');
    }
    const originalAuthBytes = readFileSync(join(root, 'opencode/auth.json'));
    // A cold Coordinator restores the original retained profile alongside the newly selected source profile.
    owner = new ProviderManagementCoordinator([profile, selected], assertCurrent, root);
    admissions = 0;
    const command = { ...originalCommand, profileId: selected.profileId, configRevision: selected.configRevision,
      commandId: 'TEST-new-explicit-connect', key: scenario === 'unknown' ? originalCommand.key : 'TEST-corrected-key' };
    mark('corrected-connect-execute');
    if (scenario === 'same-account' && encoding !== 'legacy') {
      assert.equal((await owner.credentials.execute(command)).phase, 'held', 'TEST stops before any native effect');
      assert.equal(admissions, 1, 'both validation and effect admission preserve original rejection authority');
    } else {
      await assert.rejects(owner.credentials.execute(command), { code: scenario === 'unknown' ? 'conflict' : 'held' });
      assert.equal(admissions, 0, scenario);
    }
    mark('corrected-connect-settled');
    mark('original-read');
    await owner.prepareCredentialRead({ profileId: profile.profileId, configRevision: profile.configRevision,
      commandId: originalCommand.commandId });
    mark('original-read-ready');
    assert.deepEqual(owner.credentials.lookup({ profileId: profile.profileId, configRevision: profile.configRevision,
      commandId: originalCommand.commandId }), originalReceipt);
    assert.deepEqual(store.read(originalCommand.commandId), originalRecord, 'new source never rewrites the original receipt');
    assert.deepEqual(readFileSync(join(root, 'opencode/auth.json')), originalAuthBytes,
      'history reads and refused native admission never rewrite original auth bytes');
    assert.equal(new OpenCodeV2CredentialScope(profile, originalCommand.providerId, () => true).capture().readKey(),
      scenario === 'key-changed' ? 'TEST-independent-key' : originalCommand.key);
  } finally {
    try { mark('owner-close'); await owner?.close(); }
    finally {
      try { mark('preparation-close'); await preparation?.close(); }
      finally { rmSync(root, { recursive: true, force: true }); }
    }
    mark('closed');
  }
  completed = true;
});

test('cold catalog restores the exact retained target before selection without extending its original deadline', async t => {
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  const calls: { deadline: number | undefined; providerId: string | undefined }[] = [];
  let catalog: { profileId: string; configRevision: string; configuredDefaultModelId: null; providers: [] };
  t.mock.method(OpenCodeV2ManagementHost.prototype, 'catalog', async function (
    this: OpenCodeV2ManagementHost, providerId?: string, _includeModels?: boolean, deadline?: number
  ) { calls.push({ deadline, providerId }); return provenCatalog(catalog); });
  t.mock.method(OpenCodeV2ManagementHost.prototype, 'close', async () => true);
  for (const scenario of ['restored', 'absent', 'expired', 'sealed'] as const) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-cold-catalog-target-')));
    let warm: ProviderManagementCoordinator | undefined, cold: ProviderManagementCoordinator | undefined;
    try {
      const seed = testProfile(root), id = 'runtime-source:' + 'c'.repeat(64);
      const selected = { ...seed, profileId: id, configRevision: id };
      selected.embedded!.providerConfiguration = { package: 'aisdk:@ai-sdk/openai-compatible',
        settings: { baseURL: 'http://127.0.0.1:19332/v1', apiKey: 'TEST-LOCALHOST-ONLY' } };
      const store = new FileManagementCommandStore(root);
      warm = new ProviderManagementCoordinator([selected], () => {}, root);
      const prepared = await warm.prepareProfileTarget(selected, () => {});
      const commandId = 'TEST-original-cold-catalog-probe';
      store.write({ ...prepared.target, schemaVersion: 1, kind: 'model.probe', commandId,
        fingerprint: 'd'.repeat(64), providerId: 'TEST-provider', modelId: 'TEST-provider/TEST-model',
        phase: 'completed', ok: true, resourceHeld: false, expiresAt: clock + 10000 });
      const original = store.read(commandId);
      assert.ok(original);
      await warm.close();
      warm = undefined;
      const request = { profileId: id, configRevision: id };
      let initialization: Promise<void> | undefined, restorations = 0, captures = 0;
      const owner = cold = new ProviderManagementCoordinator([seed], () => {}, root, {
        // Supply the trusted selection dependency; this case qualifies the coordinator lifecycle.
        captureProcessPreparation: (input, raw) => {
          const coordinates = structuredClone(input), rawOriginal = structuredClone(raw),
            selectedOriginal = structuredClone(selected);
          assert.deepEqual(coordinates, request);
          assert.equal(rawOriginal, undefined);
          assert.equal(restorations, 0, 'capture the original before asynchronous initialization');
          captures++;
          return {
            prepare: async (assertOperation, prepareTarget, parentDeadline) => {
              const cutoff = typeof parentDeadline === 'function' ? parentDeadline(selectedOriginal) : parentDeadline;
              const assertCurrent = () => {
                assertOperation();
                owner.assertTargetAvailable(coordinates);
                assert.deepEqual(input, coordinates);
                assert.deepEqual(raw, rawOriginal);
                assert.deepEqual(selected, selectedOriginal);
                if (cutoff !== undefined && Date.now() >= cutoff) throw new ManagementCommandError('held');
              };
              assertCurrent();
              const target = await prepareTarget(selectedOriginal, assertCurrent);
              assertCurrent();
              target.assertMatches(selectedOriginal);
              return { profile: selectedOriginal, createProcess: undefined,
                identity: managementDigest(null), assertCurrent };
            },
          };
        },
        initializeProfiles: () => initialization ??= Promise.resolve().then(() => {
          assert.equal(captures, 1, 'initialize only after capturing the exact original selection');
          restorations++;
          clock += scenario === 'expired' ? selected.timeoutMs : 17;
          if (scenario === 'sealed') owner.seal();
          else if (scenario !== 'absent') owner.admitRuntimeSourceProfile(selected);
        }),
      });
      assert.throws(() => owner.assertTargetAvailable(request), { code: 'held' });
      catalog = { ...request, configuredDefaultModelId: null, providers: [] };
      calls.length = 0;
      const admittedAt = clock;
      if (scenario === 'restored') {
        assert.deepEqual(await owner.catalog(request), catalog);
        assert.deepEqual(calls, [{ deadline: admittedAt + selected.timeoutMs, providerId: undefined }]);
      } else {
        await assert.rejects(owner.catalog(request), { code: scenario === 'sealed' ? 'unavailable' : 'held' });
        assert.equal(calls.length, 0, 'no native read for missing, expired or sealed original');
      }
      assert.equal(captures, 1, 'retain one original selection for the whole catalog read');
      assert.equal(restorations, 1, 'join the existing one-shot initialization');
      assert.deepEqual(store.read(commandId), original, 'cold catalog never changes the retained receipt');
      assert.deepEqual([...store.list()], [original]);
    } finally {
      await cold?.close();
      await warm?.close();
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('credential-absent catalog triplet keeps one owner and three fresh read results', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v2-catalog-absent-')));
  const profile = testProfile(root);
  profile.embedded!.providerConfiguration = { package: 'aisdk:@ai-sdk/openai-compatible',
    settings: { baseURL: 'http://127.0.0.1:19332/v1', apiKey: 'TEST-LOCALHOST-ONLY' } };
  const request = { profileId: profile.profileId, configRevision: profile.configRevision };
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const calls: { host: OpenCodeV2ManagementHost; providerId: string | undefined;
    includeModels: boolean | undefined; deadline: number | undefined; result: { profileId: string;
      configRevision: string; configuredDefaultModelId: string; providers: [] } }[] = [];
  const closed: OpenCodeV2ManagementHost[] = [];
  let clock = Date.now(); const admittedAt = clock;
  t.mock.method(Date, 'now', () => clock);
  t.mock.method(OpenCodeV2ManagementHost.prototype, 'catalog', async function (
    this: OpenCodeV2ManagementHost, providerId?: string, includeModels?: boolean, deadline?: number
  ) {
    const result = { ...request, configuredDefaultModelId: 'TEST-read-' + (calls.length + 1), providers: [] as [] };
    calls.push({ host: this, providerId, includeModels, deadline, result });
    if (calls.length === 1) { entered.resolve(); await release.promise; }
    return provenCatalog(result);
  });
  t.mock.method(OpenCodeV2ManagementHost.prototype, 'close', async function (this: OpenCodeV2ManagementHost) {
    closed.push(this); return true;
  });
  const owner = new ProviderManagementCoordinator([profile], () => {}, root);
  try {
    const status = owner.catalog({ ...request, includeModels: true });
    await entered.promise;
    clock += 11; const directory = owner.catalog(request);
    clock += 7; const explicit = owner.catalog({ ...request, providerId: profile.nativeModel!.providerId });
    await Promise.resolve(); assert.equal(calls.length, 1); assert.equal(closed.length, 0);
    release.resolve();
    const results = await Promise.all([status, directory, explicit]);
    assert.equal(calls.length, 3, 'each original request invokes catalog separately');
    assert.equal(new Set(results).size, 3, 'no result coalescing or cross-read cache');
    results.forEach((result, index) => assert.equal(result, calls[index]!.result,
      'a sole participant receives the read result without a copy'));
    assert.deepEqual(calls.map(call => [call.providerId, call.includeModels]),
      [[undefined, true], [undefined, undefined], [profile.nativeModel!.providerId, undefined]]);
    assert.deepEqual(calls.map(call => call.deadline), [0, 11, 18].map(offset => admittedAt + offset + profile.timeoutMs));
    assert.equal(new Set(calls.map(call => call.host)).size, 1, 'one original credential-absent default-provider owner');
    assert.equal(closed.length, 0, 'no unnecessary intermediate native owner retirement');
  } finally {
    release.resolve(); await owner.close().catch(() => {}); rmSync(root, { recursive: true, force: true });
  }
});

test('overlapping V2 status and directory reads preserve the active owner and original deadlines', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v2-catalog-overlap-')));
  const profile = testProfile(root);
  mkdirSync(join(root, 'opencode'), { mode: 0o700 });
  writeFileSync(join(root, 'opencode/auth.json'), JSON.stringify({ 'TEST-provider': { type: 'api', key: 'TEST-original-key' } }), { mode: 0o600 });
  const originalFailure = new Error('TEST original read failed');
  const catalog = { profileId: profile.profileId, configRevision: profile.configRevision,
    configuredDefaultModelId: null, providers: [] };
  const calls: { host: OpenCodeV2ManagementHost; deadline: number | undefined }[] = [];
  const closed = new Set<OpenCodeV2ManagementHost>();
  const observations: { requestIdHash: string; inputKind: string; phase: string }[] = [];
  const hashId = (id: string) => createHash('sha256').update(id, 'utf8').digest('hex');
  const queuedSignals = new Map(['TEST-directory', 'TEST-expired'].map(id => [hashId(id), Promise.withResolvers<void>()]));
  const waitForQueued = async (id: string, request: Promise<unknown>) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        queuedSignals.get(hashId(id))!.promise,
        request.then(() => { throw new Error('TEST catalog returned before queue admission'); }),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('TEST queue observation missing')), 5000); }),
      ]);
    } finally { clearTimeout(timer); }
  };
  t.mock.method(process.stderr, 'write', (chunk: unknown) => {
    const prefix = 'legacy-agent-host: opencode-catalog ';
    if (typeof chunk === 'string' && chunk.startsWith(prefix)) {
      const row: typeof observations[number] = JSON.parse(chunk.slice(prefix.length));
      observations.push(row);
      if (row.phase === 'queued') queuedSignals.get(row.requestIdHash)?.resolve();
      throw new Error('TEST diagnostic sink failure must not change catalog behavior');
    }
    return true;
  });
  const phasesFor = (id: string) => observations.filter(row =>
    row.requestIdHash === hashId(id)).map(row => row.phase);
  let clock = Date.now(), pending = Promise.withResolvers<void>(), entered = Promise.withResolvers<void>();
  let closing: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  const closeEntered = Promise.withResolvers<void>();
  let fail = false;
  t.mock.method(Date, 'now', () => clock);
  t.mock.method(OpenCodeV2ManagementHost.prototype, 'catalog', async function (
    this: OpenCodeV2ManagementHost, _providerId?: string, _includeModels?: boolean, deadline?: number
  ) {
    calls.push({ host: this, deadline });
    const gate = pending.promise, rejected = fail;
    entered.resolve();
    await gate;
    assert.equal(closed.has(this), false, 'a mode change cannot close a pending native read');
    if (rejected) throw originalFailure;
    return provenCatalog(catalog);
  });
  t.mock.method(OpenCodeV2ManagementHost.prototype, 'close', async function (this: OpenCodeV2ManagementHost) {
    closed.add(this);
    if (closing) { closeEntered.resolve(); await closing.promise; }
    return true;
  });
  const owner = new ProviderManagementCoordinator([profile], () => {}, root);
  const request = { profileId: profile.profileId, configRevision: profile.configRevision };
  try {
    const admittedAt = clock;
    const status = owner.catalog({ ...request, includeModels: true }, 'TEST-status');
    await entered.promise;
    const directory = owner.catalog(request, 'TEST-directory');
    await waitForQueued('TEST-directory', directory);
    assert.equal(calls.length, 1);
    assert.equal(closed.size, 0);
    assert.deepEqual(phasesFor('TEST-status'), ['queued', 'started']);
    assert.deepEqual(phasesFor('TEST-directory'), ['queued']);
    clock += 50;
    pending.resolve();
    assert.deepEqual(await Promise.all([status, directory]), [catalog, catalog]);
    assert.equal(calls.length, 2);
    assert.notEqual(calls[0]!.host, calls[1]!.host);
    assert.deepEqual(phasesFor('TEST-status'), ['queued', 'started', 'returned']);
    assert.deepEqual(phasesFor('TEST-directory'), ['queued', 'started', 'returned']);
    assert.deepEqual([...new Set(observations.map(row => row.inputKind))], ['include-models', 'directory']);
    assert.deepEqual(calls.map(call => call.deadline), [admittedAt + profile.timeoutMs, admittedAt + profile.timeoutMs],
      'queue wait does not reset the original native read budget');

    pending = Promise.withResolvers<void>(); entered = Promise.withResolvers<void>(); fail = true;
    const failing = owner.catalog(request, 'TEST-failure');
    const rejected = assert.rejects(failing, error => error === originalFailure);
    await entered.promise;
    const afterFailure = owner.catalog({ ...request, includeModels: true });
    fail = false;
    pending.resolve();
    await rejected;
    assert.deepEqual(phasesFor('TEST-failure'), ['queued', 'started']);
    assert.deepEqual(await afterFailure, catalog, 'a failed predecessor does not poison later reads');
    assert.notEqual(calls[2]!.host, calls[3]!.host);

    pending = Promise.withResolvers<void>(); entered = Promise.withResolvers<void>();
    const active = owner.catalog({ ...request, includeModels: true });
    await entered.promise;
    const expired = owner.catalog(request, 'TEST-expired');
    const expiry = assert.rejects(expired, /held/);
    await waitForQueued('TEST-expired', expired);
    clock += profile.timeoutMs;
    pending.resolve();
    await active; await expiry;
    assert.deepEqual(phasesFor('TEST-expired'), ['queued', 'started']);
    assert.equal(calls.length, 5, 'an expired queued request cannot allocate or read another owner');

    closing = Promise.withResolvers<void>();
    const revoking = owner.catalog(request);
    const revoked = assert.rejects(revoking, /unavailable/);
    await closeEntered.promise;
    const queued = owner.catalog({ ...request, includeModels: true }), sealed = assert.rejects(queued, /unavailable/);
    owner.seal();
    closing.resolve();
    await revoked; await sealed;
    assert.equal(calls.length, 5, 'seal during original cleanup prevents replacement and queued native reads');
  } finally {
    pending.resolve();
    closing?.resolve();
    await owner.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  }
});

test('catalog compatibility preserves original credential, configuration and owner boundaries', async t => {
  for (const mode of ['stored-key', 'config-key', 'file-key', 'nondefault', 'configured-other',
    'retained', 'directory', 'key-appeared', 'revoked', 'source-changed'] as const) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v2-catalog-boundary-')));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const profile = testProfile(root), providerId = profile.nativeModel!.providerId;
    const key = () => {
      mkdirSync(join(root, 'opencode'), { recursive: true, mode: 0o700 });
      writeFileSync(join(root, 'opencode/auth.json'), JSON.stringify({ [providerId]: { type: 'api', key: 'TEST-key' } }), { mode: 0o600 });
    };
    if (mode === 'stored-key') key();
    const configuration = join(root, 'opencode.json');
    if (mode === 'config-key' || mode === 'file-key' || mode === 'source-changed') {
      writeFileSync(configuration, JSON.stringify({ provider: { [providerId]: {
        npm: '@ai-sdk/openai-compatible', options: { baseURL: 'http://127.0.0.1:19332/v1',
          ...(mode === 'source-changed' ? {} : { apiKey: mode === 'file-key' ? '{file:original.key}' : 'TEST-config-key' }) },
      } } }), { mode: 0o600 });
      if (mode === 'file-key') writeFileSync(join(root, 'original.key'), 'TEST-manual-key', { mode: 0o600 });
      const preparation = new ProviderManagementCoordinator([profile], () => {}, root);
      try {
        const identity = preparation.captureFingerprintIdentity();
        profile.embedded!.configurationSource = (await PreparedOpenCodeConfigurationSource.fresh(
          profile, identity.value.fingerprintKdf, () => true, () => identity.assertCurrent()
        )).reference;
      } finally { await preparation.close(); }
    }
    let current = true;
    const management = new ProviderManagementCoordinator([profile], () => {}, root);
    const target = await management.prepareProfileTarget(profile, () => {});
    const selectedProvider = mode === 'nondefault' || mode === 'configured-other' ? 'TEST-other' : providerId;
    const account = await prepareOpenCodeProbeAccount({ profile, target,
      input: { providerId: selectedProvider, modelId: profile.nativeModel!.modelId },
      configurationPurpose: 'catalog', isCurrent: () => current, assertOperationOriginal: () => {} });
    const create = () => new OpenCodeV2ManagementHost(profile, () => current, undefined, {
      target, account,
      ...(mode === 'directory' ? {} : { catalogProviderId: mode === 'nondefault' ? 'TEST-other' : providerId }),
      ...(mode === 'retained' ? { retainedCommandId: 'TEST-retained' } : {}),
      ...(mode === 'configured-other' ? { configurationProviderId: 'TEST-other' } : {}),
    });
    if (mode === 'configured-other') {
      assert.throws(create, { code: 'held' }, 'a foreign prepared account cannot become the catalog credential');
      await management.close();
      continue;
    }
    const host = create();
    if (mode === 'key-appeared') key();
    if (mode === 'revoked') current = false;
    if (mode === 'source-changed') writeFileSync(configuration, '{}');
    assert.equal(host.matchesCatalog(mode === 'directory' ? providerId : undefined), false, mode);
    if (mode === 'revoked') assert.equal(host.matchesCatalog(providerId), true,
      'exact-mode matching keeps its existing behavior; original reads still enforce currentness');
    await host.close();
    await management.close();
  }
});

for (const cleanup of ['confirmed', 'unknown', 'rejected'] as const) {
  test(`a failed V2 catalog retires only after ${cleanup} original cleanup`, async t => {
    // This cleanup lifecycle fixture owns logical time while real account preparation runs.
    let clock = Date.now();
    t.mock.method(Date, 'now', () => clock);
    const deadlines: number[] = [];
    const phases: string[] = [];
    let completed = false;
    const observe = (phase: string, detail?: unknown) => {
      try { phases.push(JSON.stringify({ cleanup, phase, at: Date.now(), detail: inspect(detail, { depth: 4 }) })); }
      catch { /* An observation cannot replace the original failure. */ }
    };
    t.after(() => {
      if (!completed) for (const phase of phases) {
        try { t.diagnostic(phase); } catch { /* Observation only. */ }
      }
    });
    const originalMatches = PreparedManagementTarget.prototype.assertMatches;
    t.mock.method(PreparedManagementTarget.prototype, 'assertMatches', function (this: PreparedManagementTarget,
      ...args: Parameters<PreparedManagementTarget['assertMatches']>) {
      try { return originalMatches.apply(this, args); }
      catch (error) { observe('actual-target-refusal', error); throw error; }
    });
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v2-catalog-recovery-')));
    const profile = testProfile(root);
    const seen: OpenCodeV2ManagementHost[] = [], sealed = new Set<OpenCodeV2ManagementHost>();
    const originalFailure = new Error('TEST original catalog deadline');
    const catalog = { profileId: profile.profileId, configRevision: profile.configRevision,
      configuredDefaultModelId: null, providers: [] };
    t.mock.method(OpenCodeV2ManagementHost.prototype, 'catalog', async function (this: OpenCodeV2ManagementHost,
      ...args: Parameters<OpenCodeV2ManagementHost['catalog']>) {
      observe('native-catalog-entered', { deadline: args[2], priorCalls: seen.length });
      assert.equal(args[2], deadlines[seen.length], 'preserve the original catalog deadline across preparation');
      seen.push(this);
      if (seen.length === 1) { sealed.add(this); throw originalFailure; }
      if (sealed.has(this)) throw new Error('TEST retained owner is sealed');
      return provenCatalog(catalog);
    });
    t.mock.method(OpenCodeV2ManagementHost.prototype, 'close', async function (this: OpenCodeV2ManagementHost) {
      observe('native-close-entered', { priorCatalogCalls: seen.length, alreadySealed: sealed.has(this) });
      sealed.add(this);
      if (cleanup === 'rejected') throw new Error('TEST cleanup unavailable');
      return cleanup === 'confirmed';
    });
    const owner = new ProviderManagementCoordinator([profile], () => {}, root);
    try {
      await owner.prepareProfileTarget(profile, () => {});
      assert.equal(seen.length, 0, 'target setup does not enter the native catalog');
      const request = { profileId: profile.profileId, configRevision: profile.configRevision };
      const readCatalog = () => {
        deadlines.push(clock + profile.timeoutMs);
        const pending = owner.catalog(request);
        clock += 17;
        return pending;
      };
      observe('catalog-requested');
      await assert.rejects(readCatalog(), error => {
        observe('catalog-rejected', { isOriginal: error === originalFailure, error });
        return error === originalFailure;
      }, 'cleanup failure never replaces the original catalog error');
      if (cleanup === 'confirmed') {
        assert.deepEqual(await readCatalog(), catalog);
        assert.notEqual(seen[1], seen[0], 'a later request obtains a fresh owner after confirmed retirement');
        assert.deepEqual(await readCatalog(), catalog);
        assert.equal(seen[2], seen[1], 'a successful owner remains shared');
      } else {
        await assert.rejects(readCatalog(), /retained owner is sealed/);
        assert.equal(seen[1], seen[0], 'unknown cleanup never allocates a replacement owner');
      }
      completed = true;
    } finally {
      observe('owner-close');
      await owner.close().catch(() => {});
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test('cold retained credential controls restore only the original derived source before readback', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-cold-credential-read-')));
  const seed = testProfile(root), id = 'runtime-source:' + 'e'.repeat(64);
  const selected = { ...seed, profileId: id, configRevision: id };
  const store = new FileManagementCommandStore(root);
  const warm = new ProviderManagementCoordinator([selected], () => {}, root);
  try {
    const prepared = await warm.prepareProfileTarget(selected, () => {});
    const command = { kind: 'credential.set' as const, commandId: 'TEST-cold-original',
      profileId: id, configRevision: id, providerId: 'TEST-provider', key: 'TEST-original-key' };
    const originalOwner = new CredentialCommandOwner({ store, assertCurrent() {},
      select: () => prepared.target, async perform() { return { ok: true, settled: true }; } });
    const receipt = await originalOwner.execute(command);
    await originalOwner.close();
    const original = store.read(command.commandId);
    assert.ok(original);
    assert.equal(receipt.phase, 'completed');
    const lookup = { profileId: id, configRevision: id, commandId: command.commandId };
    for (const scenario of ['resume', 'replay', 'lookup', 'missing', 'sealed', 'changed-row', 'absent-command'] as const) {
      let initialization: Promise<void> | undefined, restorations = 0;
      const cold = new ProviderManagementCoordinator([seed], () => {}, root, {
        initializeProfiles: () => initialization ??= Promise.resolve().then(() => {
          restorations++;
          if (scenario === 'sealed') cold.seal();
          else if (scenario !== 'missing') cold.admitRuntimeSourceProfile(selected);
          if (scenario === 'changed-row') {
            assert.equal(original.kind, 'credential.set');
            if (original.kind !== 'credential.set') throw new Error('TEST original credential required');
            store.write({ ...original, finishedAtMs: (original.finishedAtMs ?? 0) + 1 });
          }
        }),
        createProcess: () => { throw new Error('TEST readback must not allocate a native process'); },
      });
      try {
        assert.throws(() => cold.assertTargetAvailable(lookup), { code: 'held' });
        if (scenario === 'resume') assert.deepEqual(await cold.credentials.resume(command), receipt);
        else if (scenario === 'replay') assert.deepEqual(await cold.credentials.execute(command), receipt);
        else if (scenario === 'lookup') {
          const assertOriginal = await cold.prepareCredentialRead(lookup);
          assertOriginal();
          assert.deepEqual(cold.credentials.lookup(lookup), receipt);
        } else if (scenario === 'absent-command') {
          await assert.rejects(cold.credentials.resume({ ...command, commandId: 'TEST-absent' }), { code: 'conflict' });
        } else {
          await assert.rejects(cold.credentials.resume(command));
        }
        assert.equal(restorations, scenario === 'absent-command' ? 0 : 1);
        if (scenario === 'changed-row') {
          assert.equal(original.kind, 'credential.set');
          if (original.kind !== 'credential.set') throw new Error('TEST original credential required');
          assert.deepEqual(store.read(command.commandId), { ...original, finishedAtMs: (original.finishedAtMs ?? 0) + 1 });
          store.write(original);
        }
        assert.deepEqual([...store.list()], [original], 'retained controls never claim or rewrite a command');
      } finally { await cold.close(); }
    }
  } finally { await warm.close(); rmSync(root, { recursive: true, force: true }); }
});

for (const scenario of ['absent', 'present', 'before-capture', 'after-connected',
  'after-dispose', 'source-drift', 'proof-revoked'] as const) {
  test('V2 catalog projection keeps original source and reply fences: ' + scenario, async t => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v2-catalog-projection-')));
    const profile = testProfile(root), sourceId = 'TEST-source';
    const authPath = join(root, 'opencode', 'auth.json');
    const writeKey = (key: string) => writeFileSync(authPath,
      JSON.stringify({ [sourceId]: { type: 'api', key } }), { mode: 0o600 });
    if (scenario !== 'absent') {
      mkdirSync(join(root, 'opencode'), { mode: 0o700 });
      writeKey('TEST-original-key');
    }
    let current = true, proofCurrent = true, checks = 0, captures = 0, connections = 0, disposals = 0;
    let ids = scenario === 'absent' ? ['TEST-absent-0'] : ['TEST-absent-0', sourceId, 'TEST-absent-1'];
    const events: string[] = [], proofFailure = new Error('TEST original connection proof revoked');
    const management = new ProviderManagementCoordinator([profile], () => {}, root);
    let host: OpenCodeV2ManagementHost | undefined;
    try {
      const target = await management.prepareProfileTarget(profile, () => {});
      const account = await prepareOpenCodeProbeAccount({ profile, target,
        input: { providerId: profile.nativeModel!.providerId, modelId: profile.nativeModel!.modelId },
        configurationPurpose: 'catalog', isCurrent: () => current, assertOperationOriginal: () => {} });
      host = new OpenCodeV2ManagementHost(profile, () => current, undefined, { target, account,
        connected: async (providerId, source) => {
          connections++; events.push('connected');
          assert.equal(providerId, sourceId);
          assert.equal(source.readKey(), 'TEST-original-key');
          await Promise.resolve();
          if (scenario === 'after-connected') current = false;
          events.push('connected-return');
          return { connected: true, assertCurrent() {
            events.push('proof');
            if (!proofCurrent) throw proofFailure;
          } };
        },
      });
      // Substitute only transport; actual catalog, target/account, credential capture and guards run.
      const client = {
        identity: async () => ({ pid: process.pid, version: '2.1.4' as const }),
        builtinPluginsOnly: async () => true, savedPermissionsEmpty: async () => true,
        readMcp: async () => [],
        readDirectory: async () => ({ providers: ids.map(id => ({ id, name: id })),
          integrations: [], models: [], defaultModel: null }),
        dispose: async () => {
          disposals++; events.push('dispose');
          await Promise.resolve();
          if (scenario === 'after-dispose') current = false;
          if (scenario === 'source-drift') writeKey('TEST-changed-key');
          if (scenario === 'proof-revoked') proofCurrent = false;
        },
      };
      const boundary = host as unknown as {
        assertCurrent(signal: AbortSignal, deadline?: number): void;
        nativeClient(signal: AbortSignal, deadline: number): Promise<{
          ready: { pid: number }; config: Record<string, never>; client: typeof client;
        }>;
      };
      const originalGuard = boundary.assertCurrent;
      t.mock.method(boundary, 'assertCurrent', function (signal: AbortSignal, deadline?: number) {
        checks++; events.push('current');
        return originalGuard.call(host, signal, deadline);
      });
      t.mock.method(boundary, 'nativeClient', async (signal: AbortSignal, deadline: number) => {
        boundary.assertCurrent(signal, deadline);
        return { ready: { pid: process.pid }, config: {}, client };
      });
      const originalIds = OpenCodeV2CredentialScope.prototype.providerIds;
      t.mock.method(OpenCodeV2CredentialScope.prototype, 'providerIds', function (this: OpenCodeV2CredentialScope) {
        const result = originalIds.call(this);
        events.push('inventory');
        if (scenario === 'before-capture') current = false;
        return result;
      });
      const originalCapture = OpenCodeV2CredentialScope.prototype.capture;
      t.mock.method(OpenCodeV2CredentialScope.prototype, 'capture', function (this: OpenCodeV2CredentialScope) {
        assert.equal(events.at(-1), 'current', 'fresh original guard must precede each actual source capture');
        captures++; events.push('capture');
        return originalCapture.call(this);
      });
      if (scenario === 'absent' || scenario === 'present') {
        const first = await host.catalog();
        assert.deepEqual(first.providers.map(row => row.providerId), ids);
        assert.deepEqual(first.runtime, { generation: 'v2', version: '2.1.4' });
        assert.equal(first.configuredDefaultModelId, null);
        const absent = first.providers[0]!;
        assert.equal(absent.source, null); assert.equal(absent.connected, false);
        assert.equal(absent.configured, false); assert.equal(absent.modelCount, 0);
        assert.deepEqual(absent.models, []); assert.deepEqual(absent.authMethods, []);
        if (scenario === 'absent') {
          const originalChecks = checks;
          checks = 0; events.length = 0;
          ids = Array.from({ length: 33 }, (_, index) => 'TEST-absent-' + index);
          const expanded = await host.catalog();
          assert.equal(checks, originalChecks, 'pure absent rows cannot amplify original custody checks');
          assert.deepEqual(expanded.providers.map(row => row.providerId), ids);
          assert.deepEqual(expanded.providers[0], absent);
          assert.ok(expanded.providers.every(row => row.source === null && !row.connected && !row.configured));
          assert.deepEqual(events, ['current', 'current', 'inventory', 'dispose', 'current', 'current']);
          assert.equal(captures, 0); assert.equal(connections, 0); assert.equal(disposals, 2);
        } else {
          const selected = first.providers.find(row => row.providerId === sourceId)!;
          assert.equal(selected.source, 'api'); assert.equal(selected.configured, true);
          assert.equal(selected.connected, true);
          assert.equal(captures, 1); assert.equal(connections, 1); assert.equal(disposals, 1);
          assert.deepEqual(events.slice(events.indexOf('connected-return') + 1),
            ['current', 'proof', 'dispose', 'current', 'proof', 'current']);
        }
      } else {
        const pending = host.catalog();
        if (scenario === 'proof-revoked') await assert.rejects(pending, error => error === proofFailure);
        else await assert.rejects(pending, { code: 'held' });
        assert.equal(disposals, 1, 'original client is retired on every refusal');
        assert.equal(captures, scenario === 'before-capture' ? 0 : 1);
        assert.equal(connections, scenario === 'before-capture' ? 0 : 1);
        if (scenario === 'before-capture' || scenario === 'after-connected')
          assert.equal(events.includes('proof'), false, 'revoked owner cannot accept a connection proof');
        else assert.ok(events.lastIndexOf('current') > events.indexOf('dispose'),
          'the original final owner check remains after disposal');
        if (scenario === 'source-drift') assert.equal(events.filter(event => event === 'proof').length, 1,
          'retained source currentness refuses before accepting the final connection proof');
      }
      assert.equal(await host.close(), true);
    } finally {
      try { await host?.close(); }
      finally { await management.close(); rmSync(root, { recursive: true, force: true }); }
    }
  });
}
