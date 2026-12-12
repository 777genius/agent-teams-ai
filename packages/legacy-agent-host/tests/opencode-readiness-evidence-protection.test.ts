import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { captureOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { createOpenCodeLocalModelReadiness } from '../dist/adapters/providers/OpenCodeLocalModelReadiness.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { managementDigest } from '../dist/management/identity.js';
import { prepareOpenCodeTestAccount } from './fixtures/prepared-opencode-account.ts';
import { observeReadinessCrypto, readinessOriginFixture } from './fixtures/readiness-origin.ts';
import type { TestContext } from 'node:test';

const domain = 'agent-teams/opencode-readiness-configuration/v2';
async function fixture(t: TestContext) {
  const f = readinessOriginFixture(); t.after(f.close);
  const globalPath = join(f.home, '.config', 'opencode', 'opencode.json');
  const globalBytes = Buffer.from(JSON.stringify({ provider: { 'test-unselected': {
    options: { apiKey: 'TEST-unselected-file-key' } } } }));
  writeFileSync(globalPath, globalBytes, { mode: 0o600 });
  const inline = ' \n' + JSON.stringify({ provider: { 'test-inline-unselected': {
    options: { apiKey: 'TEST-inline-unselected-key' } } } }) + '\n ';
  f.profile.environment.OPENCODE_CONFIG_CONTENT = inline;
  const input = { ...f.input, providerId: 'ollama' };
  const prepared = await prepareOpenCodeTestAccount(f.profile, input);
  const source = captureOpenCodeConfigurationSource(f.profile);
  const oldFormula = managementDigest({ source: source.digest, effective: null });
  const store = new FileManagementCommandStore(f.root);
  let current = true, ordinaryRuns = 0, coordinationRuns = 0, factories = 0, closes = 0;
  const owner = new ModelProbeOwner({ store, fence: new ManagementResourceFence([]), assertWriter() {},
    select: () => prepared.target.target,
    prepare: () => {
      factories++;
      const native = createOpenCodeLocalModelReadiness(f.profile, input, () => current, {
        ordinary: () => ({ timeoutMs: 60000, run: async () => { ordinaryRuns++; return false; }, close: async () => true }),
        coordination: () => { coordinationRuns++; throw Error('TEST missing provider cannot allocate coordination'); },
        fetchImpl: () => { throw Error('TEST missing provider cannot fetch'); },
      }, undefined, prepared);
      return { ...native, close: async (deadline?: number) => { closes++; return native.close(deadline); } };
    },
  });
  t.after(() => owner.close());
  const crypto = observeReadinessCrypto(domain); t.after(crypto.restore);
  const start = () => {
    owner.startNativeReadiness(input, () => current);
    return owner.awaitPrepared(input.commandId, input.context);
  };
  const recordBytes = () => readdirSync(join(f.root, 'management-commands')).map(name =>
    readFileSync(join(f.root, 'management-commands', name), 'utf8'));
  return { ...f, input, prepared, source, globalPath, globalBytes, inline, oldFormula, store, owner, crypto,
    start, recordBytes, revoke: () => { current = false; },
    counts: () => ({ factories, ordinaryRuns, coordinationRuns, closes }) };
}

test('missing-provider evidence protects complete original configuration before actual negative receipt publication', async t => {
  const f = await fixture(t);
  await f.start();
  const saved = f.store.read(f.input.commandId);
  assert.ok(saved?.kind === 'model.probe' && saved.readiness);
  assert.equal(saved.phase, 'completed'); assert.equal(saved.ok, false); assert.equal(saved.resourceHeld, false);
  assert.equal(saved.readiness.evidence.ordinary, 'unconfirmed');
  assert.equal(saved.readiness.evidence.decision, 'block');
  assert.equal(f.crypto.materials.length, 1, 'small negative evidence always executes one actual KDF');
  assert.equal(saved.readiness.evidence.configurationDigest, f.crypto.fingerprints[0]);
  assert.notEqual(saved.readiness.evidence.configurationDigest, f.oldFormula);
  const material = f.crypto.materials[0]!;
  assert.equal(material.effective, null);
  const configuration = material.configuration as ReturnType<typeof f.source.readMaterial>;
  assert.equal(configuration.inline, f.inline, 'inline bytes retain their surrounding whitespace');
  for (const [path, bytes] of [[f.globalPath, f.globalBytes], [f.path, f.bytes]] as const) {
    const file = configuration.files.find(row => row.path === path);
    assert.ok(file?.bytes); assert.deepEqual(Buffer.from(file.bytes, 'base64'), bytes);
    assert.ok(file.identity);
  }
  assert.ok(!JSON.stringify(saved).includes('TEST-unselected-file-key'));
  assert.ok(!JSON.stringify(saved).includes(f.source.digest));
  assert.deepEqual(f.counts(), { factories: 1, ordinaryRuns: 0, coordinationRuns: 0, closes: 1 });
  const copy = f.source.readMaterial();
  copy.inline = 'TEST-mutated-clone';
  assert.equal(f.source.readMaterial().inline, f.inline, 'the fixed reader clones private original material');

  // Seed the old opaque field as an actual retained receipt; reads/replay never finalize it again.
  const historical = { ...saved, readiness: { ...saved.readiness, evidence: {
    ...saved.readiness.evidence, configurationDigest: f.oldFormula } } };
  f.store.write(historical);
  const before = f.recordBytes(), derivations = f.crypto.materials.length;
  assert.equal(f.owner.readCurrent({ commandId: f.input.commandId, profileId: f.input.profileId,
    configRevision: f.input.configRevision })?.ok, false);
  assert.equal(f.owner.startNativeReadiness(f.input, () => true).phase, 'completed');
  assert.deepEqual(f.store.read(f.input.commandId), historical);
  assert.deepEqual(f.recordBytes(), before); assert.equal(f.crypto.materials.length, derivations);
  assert.deepEqual(f.counts(), { factories: 1, ordinaryRuns: 0, coordinationRuns: 0, closes: 1 });
});

for (const change of ['file', 'inline', 'owner', 'deadline'] as const)
  test(`actual evidence KDF refuses ${change} drift and publishes no readiness witness`, async t => {
    const f = await fixture(t);
    if (change === 'deadline') t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const entered = f.crypto.holdNext(), pending = f.start();
    const resume = await Promise.race([entered, pending.then(() => assert.fail('TEST evidence finished before the actual KDF barrier'))]);
    const initial = f.store.read(f.input.commandId); assert.ok(initial?.kind === 'model.probe');
    assert.equal(initial.phase, 'running'); assert.equal(initial.readiness, undefined);
    if (change === 'file') writeFileSync(f.globalPath, f.globalBytes.toString().replace('TEST-unselected', 'TEST-replaced'));
    else if (change === 'inline') f.profile.environment.OPENCODE_CONFIG_CONTENT = f.inline + ' ';
    else if (change === 'owner') f.revoke();
    else t.mock.timers.setTime(initial.expiresAt);
    resume(); await pending;
    const saved = f.store.read(f.input.commandId); assert.ok(saved?.kind === 'model.probe');
    assert.notEqual(saved.phase, 'completed'); assert.equal(saved.ok, false); assert.equal(saved.readiness, undefined);
    assert.equal(f.crypto.materials.length, 1);
    assert.deepEqual(f.counts(), { factories: 1, ordinaryRuns: 0, coordinationRuns: 0, closes: 1 });
  });
