import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import {
  LAUNCH_CAPTURE_BUDGET_MS,
  LAUNCH_EVIDENCE_MAX_MS,
  PURPOSE_PROBE_MAX_MS,
  launchEvidenceWindowMs,
} from '../dist/management/readinessEpoch.js';

import type {
  ModelReadinessProbeScope,
  NativeLocalReadinessEvidence,
  StoredModelProbe,
} from '../dist/management/commandRecords.js';

const target = {
  profileId: 'TEST-profile',
  configRevision: 'TEST-config',
  selectionDigest: 'a'.repeat(64),
  resourceId: 'b'.repeat(64),
};
const evidence: NativeLocalReadinessEvidence = {
  schemaVersion: 1,
  ordinary: 'confirmed',
  coordination: 'not-applicable',
  decision: 'allow',
  reasons: [],
  routeDigest: '1'.repeat(64),
  configurationDigest: '2'.repeat(64),
  accountDigest: '3'.repeat(64),
  metadata: {
    provider: 'custom',
    tools: true,
    modelListed: true,
    contextTokens: null,
    parameterCount: null,
    configuredContextTokens: null,
    trainedContextTokens: null,
    contextSource: 'unknown',
  },
};

function teamScope(
  workspace: string,
  cutoff: number,
  evidenceCutoff: number
): ModelReadinessProbeScope {
  return {
    schemaVersion: 1,
    kind: 'team',
    teamBindingDigest: '4'.repeat(64),
    actionDigest: '5'.repeat(64),
    selectionDigest: '6'.repeat(64),
    sourceRevision: 'TEST-source',
    rosterRevision: 'TEST-roster',
    mechanismDigest: '7'.repeat(64),
    workspace,
    cutoff,
    evidenceCutoff,
    destinationKeys: ['8'.repeat(64)],
  };
}

test('serialized Launch checks stay evidence for their capture epoch, never past it or across a revision', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-launch-evidence-')));
  const store = new FileManagementCommandStore(root);
  let release = (): void => assert.fail('No check is running');
  const owner = new ModelProbeOwner({
    store,
    fence: new ManagementResourceFence(store.list()),
    assertWriter: () => {},
    select: () => ({ ...target }),
    prepare: () => ({
      timeoutMs: PURPOSE_PROBE_MAX_MS,
      run: () =>
        new Promise<boolean>((resolve) => {
          release = () => resolve(true);
        }),
      readiness: () => structuredClone(evidence),
      close: async () => true,
    }),
  });
  t.after(async () => {
    await owner.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  });
  const inspect =
    (configRevision = target.configRevision) =>
    () => ({
      target: { ...target, configRevision },
      originCurrent: true,
      accountDigest: evidence.accountDigest,
    });
  const read = (commandId: string): StoredModelProbe => {
    const saved = store.read(commandId);
    assert.ok(saved?.kind === 'model.probe');
    return saved;
  };

  // Five participants checked one after another, 95 s each like the cold OpenCode stand checks:
  // 475 s in total, far past the single 170 s budget the first check was admitted with.
  const participants = 5;
  const window = launchEvidenceWindowMs(participants);
  assert.equal(window, 6 * LAUNCH_CAPTURE_BUDGET_MS);
  assert.equal(launchEvidenceWindowMs(1_000), LAUNCH_EVIDENCE_MAX_MS, 'the hard ceiling holds');
  const checks: { commandId: string; context: string; admittedAt: number }[] = [];
  for (let index = 0; index < participants; index++) {
    const admittedAt = Date.now();
    const check = {
      commandId: `TEST-launch-check-${index}`,
      context: `${index}`.repeat(64),
      admittedAt,
    };
    owner.startNativeReadiness(
      {
        commandId: check.commandId,
        context: check.context,
        profileId: target.profileId,
        configRevision: target.configRevision,
        providerId: 'TEST-provider',
        modelId: 'TEST-model',
      },
      () => true,
      teamScope(root, admittedAt + LAUNCH_CAPTURE_BUDGET_MS, admittedAt + window)
    );
    t.mock.timers.tick(95_000);
    release();
    await owner.awaitPrepared(check.commandId, check.context);
    assert.equal(read(check.commandId).phase, 'completed');
    checks.push(check);
  }

  // The first check's own run deadline passed long ago, so the old per-check rule refused it here.
  // That deadline (run, cleanup and fence custody) is unchanged; only its evidence lasts the epoch.
  const first = read(checks[0]!.commandId);
  assert.equal(first.expiresAt, checks[0]!.admittedAt + LAUNCH_CAPTURE_BUDGET_MS);
  assert.ok(Date.now() > first.expiresAt);
  const references = checks.map(({ commandId, context }) =>
    owner.captureReadinessReference(commandId, context, inspect())
  );
  references.forEach((reference, index) =>
    assert.equal(reference.expiresAt, checks[index]!.admittedAt + window)
  );
  // The Launch capture cutoff is the earliest group expiry: still open, so the submit is accepted.
  assert.ok(Math.min(...references.map((row) => row.expiresAt)) > Date.now());
  const shown = owner.readCurrent({
    commandId: checks[0]!.commandId,
    profileId: target.profileId,
    configRevision: target.configRevision,
  });
  assert.equal(shown?.ok, true, 'the Desktop sees the same evidence expiry it may launch with');
  assert.equal(shown?.expiresAt, references[0]!.expiresAt);

  // The same evidence never crosses a changed profile configuration revision.
  assert.throws(
    () =>
      owner.captureReadinessReference(
        checks[0]!.commandId,
        checks[0]!.context,
        inspect('TEST-config-2')
      ),
    { code: 'conflict' }
  );

  // Once the first check is older than its window it is refused, even though later checks still hold.
  t.mock.timers.tick(checks[0]!.admittedAt + window - Date.now());
  assert.throws(
    () => owner.captureReadinessReference(checks[0]!.commandId, checks[0]!.context, inspect()),
    { code: 'held' }
  );
  assert.ok(owner.captureReadinessReference(checks[4]!.commandId, checks[4]!.context, inspect()));
});
