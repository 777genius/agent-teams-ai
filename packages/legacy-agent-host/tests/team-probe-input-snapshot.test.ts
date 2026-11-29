import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { OpenCodeManagementHost } from '../dist/adapters/providers/OpenCodeManagementHost.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { openCodeManagementProfileSchema } from '../dist/management/profile.js';
import type { ModelProbeInput } from '../dist/management/ModelProbeOwner.js';

for (const changed of ['modelId', 'providerId'] as const) {
  test('Team probe preparation retains its original ' + changed + ' across target preparation',
    { concurrency: false, timeout: 15_000 }, async t => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-probe-input-')));
      const storage = join(root, 'store'); mkdirSync(storage);
      const identity = new FileHostFingerprintIdentity(storage,
        { ownerId: 'TEST-owner', profileId: 'TEST-host' }, () => {}).createInitial(() => {});
      const profile = openCodeManagementProfileSchema.parse({
        provider: 'opencode', profileId: 'TEST-profile', configRevision: 'TEST-revision',
        accountBinding: 'TEST-account', cwd: root,
        executable: { path: process.execPath, sha256: 'a'.repeat(64) },
        environment: { HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root },
        endpoint: 'http://127.0.0.1:12345', timeoutMs: 1000,
      });
      const nativeInputs: Parameters<OpenCodeManagementHost['probeModel']>[0][] = [];
      t.mock.method(OpenCodeManagementHost.prototype, 'probeModel', async (
        input: Parameters<OpenCodeManagementHost['probeModel']>[0]
      ) => { nativeInputs.push(structuredClone(input)); return true; });
      const coordinator = new ProviderManagementCoordinator([profile], () => {}, storage, {
        captureFingerprintIdentity: () => identity,
        createProcess: (_profile, current) => {
          assert.equal(current(), true);
          return { launch: () => assert.fail('TEST never launches a native process'),
            seal() {}, isRunning: () => false, confirmStopped: async () => true };
        },
      });
      const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
      const prepareTarget = coordinator.prepareProfileTarget.bind(coordinator);
      let firstTarget = true;
      t.mock.method(coordinator, 'prepareProfileTarget', async (...[selected, current]: Parameters<typeof prepareTarget>) => {
        const target = await prepareTarget(selected, current);
        if (firstTarget) { firstTarget = false; entered.resolve(); await release.promise; }
        current();
        return target;
      });
      const input: ModelProbeInput = { profileId: profile.profileId, configRevision: profile.configRevision,
        commandId: 'TEST-original-command', providerId: 'TEST-provider', modelId: 'TEST-original-model',
        context: 'b'.repeat(64) };
      const original = structuredClone(input);
      const preparing = coordinator.prepareTeamProbeAdmission(profile, input, () => t.signal.throwIfAborted());
      void preparing.catch(() => {});
      t.after(async () => {
        release.resolve(); await preparing.catch(() => {}); await coordinator.close();
        rmSync(root, { recursive: true, force: true });
      });
      await Promise.race([entered.promise,
        preparing.then(() => assert.fail('TEST preparation must reach the original target barrier'))]);
      input[changed] = 'TEST-mutated-caller-value';
      release.resolve();
      const admission = await preparing;
      assert.throws(() => admission.prepare(input, () => true), { code: 'conflict' },
        'changed caller input cannot become the original durable request');
      const probe = admission.prepare(original, () => true);
      try {
        assert.equal(await probe.run(new AbortController().signal), true);
        assert.deepEqual(nativeInputs, [{ providerId: original.providerId,
          modelId: original.providerId + '/' + original.modelId }],
        'the controlled native boundary receives the same captured pair, never the later caller mutation');
        assert.deepEqual([...new FileManagementCommandStore(storage).list()], [],
          'this private preparation test allocates no durable model receipt');
      } finally { assert.equal(await probe.close(), true); }
    });
}
