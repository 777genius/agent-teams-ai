import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

import { prepareTeamModelReadiness } from '../dist/composition/prepareOwnedTeamModelReadiness.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { storedManagementCommandSchema } from '../dist/management/commandRecords.js';
import type { ManagementCommandStore, StoredManagementCommand } from '../dist/management/commandRecords.js';
import type { CapturedHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import type { TeamProbeManagement } from '../dist/composition/captureTeamProbePreparation.js';
import type { ReadinessManagement } from '../dist/composition/PreparedModelReadinessSource.js';
import type { OpenCodeMemberProfile } from '../dist/composition/runtimeProfile.js';

const noop = () => {};
const descriptor = { version: 1 as const, salt: '61'.repeat(16) };
const root = resolve(tmpdir(), 'TEST-team-readiness-preparation');
const profile = (): OpenCodeMemberProfile => ({
  provider: 'opencode', protocolRevision: '1.19.4',
  teamId: 'TEST-team', memberId: 'TEST-member', principalId: 'TEST-principal',
  sessionId: 'TEST-session', generation: 0, configRevision: 'TEST-revision',
  cwd: root, accountBinding: 'TEST-account', model: 'TEST-provider/model',
  executable: { path: resolve(root, 'TEST-opencode'), sha256: '1'.repeat(64) },
  environment: { HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root },
  endpoint: 'http://127.0.0.1:12456',
  limits: { queuedInputs: 1, inputBytes: 1024, outputBytes: 4096, outputEvents: 32,
    pendingInteractions: 1, timeoutMs: 1000 },
  nativeOptions: { providerId: 'TEST-provider', agent: 'build' },
});

function fixture() {
  const rows = new Map<string, StoredManagementCommand>(), writes: StoredManagementCommand[] = [];
  const store: ManagementCommandStore = {
    list: () => [...rows.values()].map(row => structuredClone(row)),
    read: id => structuredClone(rows.get(id)),
    write: raw => {
      const row = storedManagementCommandSchema.parse(raw);
      rows.set(row.commandId, row); writes.push(structuredClone(row));
    },
  };
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let admissions = 0, factories = 0;
  const probes = new ModelProbeOwner({
    store, fence: new ManagementResourceFence([]), assertWriter: noop,
    select: () => { throw new Error('TEST-unexpected-journal-admission'); },
    prepare: () => { factories++; throw new Error('TEST-unexpected-native-factory'); },
  });
  const header: CapturedHostFingerprintIdentity = {
    value: { schemaVersion: 1, ownerId: 'TEST-owner', profileId: 'TEST-host', fingerprintKdf: descriptor },
    assertCurrent: noop,
  };
  const management: TeamProbeManagement & ReadinessManagement = {
    probes, captureFingerprintIdentity: () => header,
    admitTeamProbeProfile: noop, prepareSelection: async () => {},
    readinessTarget: () => { throw new Error('TEST-unexpected-readiness-read'); },
    readinessMechanismDigest: () => { throw new Error('TEST-unexpected-mechanism-read'); },
    prepareProfileTarget: async selected => {
      const target = await PreparedManagementTarget.create(selected,
        { resourceId: '2'.repeat(64), directories: {} }, descriptor, noop);
      entered.resolve();
      await release.promise;
      return target;
    },
    prepareTeamProbeAdmission: async () => {
      admissions++;
      throw new Error('TEST-admission-boundary');
    },
  };
  const cutoff = Date.now() + 100000;
  const options: Parameters<typeof prepareTeamModelReadiness>[0] = {
    management, profile: profile(), commandId: 'TEST-readiness', context: '3'.repeat(64), cutoff,
    scope: { schemaVersion: 1, kind: 'team', teamBindingDigest: '4'.repeat(64),
      actionDigest: '5'.repeat(64), selectionDigest: '6'.repeat(64),
      sourceRevision: 'TEST-source', rosterRevision: 'TEST-roster', workspace: root,
      cutoff, destinationKeys: ['TEST-member'] },
    processOrigin: { sourceId: '7'.repeat(64), revision: '8'.repeat(64),
      origin: { kind: 'management', profileId: 'TEST-source-profile', configRevision: 'TEST-source-revision' } },
    isCurrent: () => true,
  };
  const waitEntered = (pending: Promise<unknown>) => Promise.race([
    entered.promise,
    pending.then(() => { throw new Error('TEST-preparation-finished-before-barrier'); }),
  ]);
  return { options, probes, entered, release, writes, waitEntered,
    counts: () => ({ admissions, factories }) };
}

test('a changed process origin cannot cross the owned readiness preparation await', async t => {
  const f = fixture();
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const pending = prepareTeamModelReadiness(f.options);
  await f.waitEntered(pending);
  assert.ok(f.options.processOrigin);
  f.options.processOrigin.revision = '9'.repeat(64);
  const refused = assert.rejects(pending, { code: 'held' });
  f.release.resolve();
  await refused;
  assert.deepEqual(f.counts(), { admissions: 0, factories: 0 });
  assert.equal(f.writes.length, 0);
});

test('replacing the command cutoff cannot extend an already captured readiness operation', async t => {
  const f = fixture();
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const pending = prepareTeamModelReadiness(f.options);
  await f.waitEntered(pending);
  f.options.cutoff += 100000;
  const refused = assert.rejects(pending, { code: 'held' });
  f.release.resolve();
  await refused;
  assert.deepEqual(f.counts(), { admissions: 0, factories: 0 });
  assert.equal(f.writes.length, 0);
});

test('cancellation reaches the readiness owner while its target preparation is awaiting', async t => {
  const f = fixture();
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const pending = prepareTeamModelReadiness(f.options);
  await f.waitEntered(pending);
  await assert.rejects(f.probes.cancelContextual(f.options.commandId, f.options.context), { code: 'conflict' });
  const refused = assert.rejects(pending, { code: 'held' });
  f.release.resolve();
  await refused;
  assert.deepEqual(f.counts(), { admissions: 0, factories: 0 });
  assert.equal(f.writes.length, 0);
});

test('an unchanged original reaches account admission after the same preparation boundary', async t => {
  const f = fixture();
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const pending = prepareTeamModelReadiness(f.options);
  await f.waitEntered(pending);
  const atAdmission = assert.rejects(pending, /TEST-admission-boundary/u);
  f.release.resolve();
  await atAdmission;
  assert.deepEqual(f.counts(), { admissions: 1, factories: 0 });
  assert.equal(f.writes.length, 0);
});
