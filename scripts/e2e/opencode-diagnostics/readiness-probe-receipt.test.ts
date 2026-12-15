import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  projectLocalProviderOwnerReceipt,
  projectReadinessProbeReceipt,
  readLocalProviderOwnerReceipt,
  readLocalProviderOwnerTarget,
  readReadinessProbeReceipts,
} from './readiness-probe-receipt.ts';

const sourceKey = 'a'.repeat(64),
  nonce = 'b'.repeat(32),
  model = 'openrouter/TEST-model';
const binding = {
  teamId: `TEST-execution-probe-${nonce}`,
  runId: nonce,
  controllerInstanceId: '11111111-1111-4111-8111-111111111111',
  ownerId: '22222222-2222-4222-8222-222222222222',
};
const probe = {
  sourceKey,
  binding,
  sessionID: 'ses_TEST',
  submitted: true,
  retired: true,
  proof: null,
  failure: 'native_execution_failed',
  intent: { text: 'DO_NOT_COPY_SECRET' },
};
const state = {
  binding,
  state: 'stopped',
  members: [
    {
      memberId: 'probe',
      originalSessionId: 'ses_TEST',
      selectedModel: model,
      profileRoot: 'DO_NOT_COPY_SECRET',
    },
  ],
};
const stop = {
  binding,
  receipt: {
    state: 'stopped',
    members: [
      {
        memberId: 'probe',
        cleanup: {
          scopeClosed: true,
          processRetired: true,
          descendantsRetired: true,
          secret: 'DO_NOT_COPY_SECRET',
        },
      },
    ],
  },
};

test('original readiness failure remains distinct from team bootstrap and team cleanup', () => {
  const receipt = projectReadinessProbeReceipt(sourceKey, probe, state, stop, model)!;
  assert.equal(receipt.classification, 'readiness_native_terminal_failed');
  assert.equal(receipt.submitted, true);
  assert.equal(receipt.retired, true);
  assert.equal(receipt.authority, 'observation_only');
  assert.equal(receipt.providerFailure, 'not_preserved_in_probe_record');
  assert.deepEqual(receipt.cleanup, {
    scopeClosed: true,
    processRetired: true,
    descendantsRetired: true,
  });
  assert(!JSON.stringify(receipt).includes('DO_NOT_COPY_SECRET'));
  assert(!JSON.stringify(receipt).includes('ses_TEST'));
  assert.equal(receipt.ownerProviderWire, null);
});

test('foreign source, run, session, member, model or inconsistent submitted failure cannot qualify', () => {
  for (const changed of [
    { sourceKey: 'c'.repeat(64) },
    { submitted: false },
    { proof: { arbitrary: 'secret' } },
    { binding: { ...binding, teamId: 'test-user-team' } },
    { sessionID: 'ses_OTHER' },
    { failure: 'provider.auth SECRET' },
  ])
    assert.equal(
      projectReadinessProbeReceipt(sourceKey, { ...probe, ...changed }, state, stop, model),
      null
    );
  for (const changed of [
    { binding: { ...binding, ownerId: '33333333-3333-4333-8333-333333333333' } },
    { members: [{ ...state.members[0], selectedModel: 'other/model' }] },
    { members: [{ ...state.members[0], memberId: 'alice' }] },
  ])
    assert.equal(
      projectReadinessProbeReceipt(sourceKey, probe, { ...state, ...changed }, stop, model),
      null
    );
  const foreignStop = {
    ...stop,
    binding: { ...binding, ownerId: '33333333-3333-4333-8333-333333333333' },
  };
  const receipt = projectReadinessProbeReceipt(sourceKey, probe, state, foreignStop, model)!;
  assert.equal(receipt.stopState, null);
  assert.deepEqual(receipt.cleanup, {
    scopeClosed: false,
    processRetired: false,
    descendantsRetired: false,
  });
});

test('owner initialization wire status is closed and never labeled as external inference', () => {
  const ownerProbe = {
    ...probe,
    submitted: false,
    failure: 'native_owner_retired',
    ownerFailure: {
      category: 'DO_NOT_COPY_SECRET',
      operation: {
        operation: 'model-read',
        stage: 'response',
        status: 403,
        body: 'DO_NOT_COPY_SECRET',
      },
    },
  };
  const receipt = projectReadinessProbeReceipt(sourceKey, ownerProbe, state, stop, model)!;
  assert.equal(receipt.classification, 'readiness_owner_not_submitted');
  assert.deepEqual(receipt.ownerProviderWire, {
    operation: 'model-read',
    stage: 'response',
    httpStatus: 403,
  });
  assert(!JSON.stringify(receipt).includes('DO_NOT_COPY_SECRET'));
  assert.equal(
    projectReadinessProbeReceipt(sourceKey, { ...ownerProbe, retired: false }, state, stop, model),
    null
  );
});

test('disk capture retains a closed no-start failure without inventing run or model evidence', async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'TEST-oc-no-start-')));
  const dataRoot = path.join(root, 'runtime-data');
  const probeDir = path.join(dataRoot, 'opencode/v2/execution-probes', sourceKey);
  const noStart = {
    ...probe,
    submitted: false,
    retired: true,
    failure: 'native_owner_not_started',
  };
  try {
    await mkdir(probeDir, { recursive: true });
    await writeFile(path.join(probeDir, 'probe.json'), JSON.stringify(noStart));
    const capture = await readReadinessProbeReceipts(root, dataRoot, model);
    assert.equal(capture.observation, 'read');
    assert.equal(capture.candidates, 1);
    assert.equal(capture.unmatchedOrUnavailable, 0);
    assert.equal(capture.receipts.length, 1);
    const receipt = capture.receipts[0];
    assert.equal(receipt.classification, 'readiness_owner_not_submitted');
    assert.equal(receipt.failure, 'native_owner_not_started');
    assert.equal(receipt.authority, 'observation_only');
    assert.equal(receipt.bindingMatched, false);
    assert.equal(receipt.selectedModelMatched, false);
    assert.equal(receipt.runState, null);
    assert.equal(receipt.stopState, null);
    assert.deepEqual(receipt.cleanup, {
      scopeClosed: false,
      processRetired: false,
      descendantsRetired: false,
    });
    assert.equal(
      projectReadinessProbeReceipt(sourceKey, { ...noStart, submitted: true }, null, null, model),
      null
    );
    assert.equal(projectReadinessProbeReceipt(sourceKey, probe, null, null, model), null);
    assert(!JSON.stringify(receipt).includes('DO_NOT_COPY_SECRET'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('disk capture reads the separate probe binding and refuses a symlinked namespace', async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'TEST-oc-probe-receipt-')));
  const dataRoot = path.join(root, 'runtime-data');
  const probeRoot = path.join(dataRoot, 'opencode/v2/execution-probes');
  const probeDir = path.join(probeRoot, sourceKey);
  const runKey = createHash('sha256')
    .update(JSON.stringify({ runId: binding.runId, teamId: binding.teamId }))
    .digest('hex')
    .slice(0, 32);
  const runDir = path.join(dataRoot, 'opencode/v2/runs', runKey);
  try {
    await mkdir(probeDir, { recursive: true });
    await mkdir(runDir, { recursive: true });
    await writeFile(path.join(probeDir, 'probe.json'), JSON.stringify(probe));
    await writeFile(path.join(runDir, 'state.json'), JSON.stringify(state));
    await writeFile(path.join(runDir, 'stop.json'), JSON.stringify(stop));
    const capture = await readReadinessProbeReceipts(root, dataRoot, model);
    assert.equal(capture.observation, 'read');
    assert.equal(capture.candidates, 1);
    assert.equal(capture.receipts[0]?.classification, 'readiness_native_terminal_failed');
    assert.equal(capture.unmatchedOrUnavailable, 0);
    const foreign = await readReadinessProbeReceipts(root, dataRoot, 'different/model');
    assert.equal(foreign.unmatchedOrUnavailable, 1);
    assert.deepEqual(foreign.receipts, []);
    await rm(probeRoot, { recursive: true });
    await symlink(path.join(dataRoot, 'opencode/v2/runs'), probeRoot, 'junction');
    assert.equal(
      (await readReadinessProbeReceipts(root, dataRoot, model)).observation,
      'unavailable'
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('local-provider capture requires the exact synthetic case root and its own runtime data', async () => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), 'TEST-oc-local-root-')));
  const root = path.join(parent, `opencode-local-provider-app-launch-${randomUUID()}`);
  const dataRoot = path.join(root, 'runtime-data');
  const probeDir = path.join(dataRoot, 'opencode/v2/execution-probes', sourceKey);
  try {
    await mkdir(probeDir, { recursive: true });
    await writeFile(
      path.join(probeDir, 'probe.json'),
      JSON.stringify({
        ...probe,
        submitted: false,
        retired: true,
        failure: 'native_owner_not_started',
      })
    );
    const captured = await readReadinessProbeReceipts(root, dataRoot, model);
    assert.equal(captured.receipts[0]?.failure, 'native_owner_not_started');
    assert.equal(captured.receipts[0]?.authority, 'observation_only');
    await assert.rejects(
      readReadinessProbeReceipts(root, path.join(parent, 'runtime-data'), model)
    );
    const otherRoot = path.join(parent, 'local-provider-project');
    await assert.rejects(
      readReadinessProbeReceipts(otherRoot, path.join(otherRoot, 'runtime-data'), model)
    );
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

const teamTarget = {
  teamId: 'opencode-local-provider-restart-1795955512320',
  runId: 'b1629a43-8c1c-4e03-83e7-e2bfa0a46c9c',
};
const teamBinding = {
  ...binding,
  ...teamTarget,
  controllerInstanceId: 'opencode:commandStatus:lease:TEST-fixture',
};
const teamMetadata = {
  control: {
    schema: 1,
    protocol: 1,
    binding: teamBinding,
    process: { pid: 1234, startTicks: '9876:2', executablePath: 'DO_NOT_COPY_SECRET' },
    challenge: 'DO_NOT_COPY_SECRET',
  },
  state: { binding: teamBinding, state: 'active', members: [{ prompt: 'DO_NOT_COPY_SECRET' }] },
  stop: {
    binding: teamBinding,
    receipt: {
      state: 'stopped',
      members: [
        {
          memberId: 'bob',
          cleanup: {
            scopeClosed: true,
            processRetired: true,
            descendantsRetired: true,
            token: 'DO_NOT_COPY_SECRET',
          },
        },
      ],
    },
  },
  tombstone: { binding: teamBinding, token: 'DO_NOT_COPY_SECRET' },
  failure: {
    binding: teamBinding,
    failure: { category: 'run_process_unknown', config: 'DO_NOT_COPY_SECRET' },
  },
};

test('team owner capture projects only closed fields and never turns metadata into stop authority', () => {
  const receipt = projectLocalProviderOwnerReceipt(
    { ...teamTarget, secret: 'DO_NOT_COPY_SECRET' } as typeof teamTarget,
    teamMetadata
  );
  assert.equal(receipt.observation, 'read');
  if (receipt.observation !== 'read') throw new Error('Expected owned observation');
  assert.equal(receipt.authority, 'observation_only');
  assert.deepEqual(receipt.target, teamTarget);
  assert.deepEqual(receipt.owner, { pid: 1234, startTicks: '9876:2' });
  assert.equal(receipt.runState, 'active');
  assert.equal(receipt.stopState, 'stopped');
  assert.equal(receipt.failureCategory, 'run_process_unknown');
  assert(!JSON.stringify(receipt).includes('DO_NOT_COPY_SECRET'));
  assert(!Object.hasOwn(receipt, 'stopped'));
  const unknown = projectLocalProviderOwnerReceipt(teamTarget, {
    ...teamMetadata,
    failure: { binding: teamBinding, failure: { category: 'DO_NOT_COPY_SECRET' } },
  });
  assert(!JSON.stringify(unknown).includes('DO_NOT_COPY_SECRET'));
});

test('team owner capture rejects a foreign run or owner in every metadata record', () => {
  for (const key of ['control', 'state', 'stop', 'tombstone', 'failure'] as const) {
    for (const foreign of [
      { ...teamBinding, runId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      { ...teamBinding, teamId: 'other-team' },
      { ...teamBinding, ownerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
    ]) {
      // The control record establishes the same-run owner; other records must agree with it.
      const changed = { ...teamMetadata, [key]: { ...teamMetadata[key], binding: foreign } };
      assert.equal(projectLocalProviderOwnerReceipt(teamTarget, changed).observation, 'foreign');
    }
  }
});

test('disk owner capture retains the original run across manifest removal and refuses unsafe metadata', async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'TEST-oc-team-owner-')));
  const dataRoot = path.join(root, 'runtime-data'),
    teams = path.join(root, 'teams');
  const primary = path.join(teams, teamTarget.teamId, '.opencode-runtime/lanes/primary');
  const key = createHash('sha256')
    .update(JSON.stringify({ runId: teamTarget.runId, teamId: teamTarget.teamId }))
    .digest('hex')
    .slice(0, 32);
  const directory = path.join(dataRoot, 'opencode/v2/runs', key);
  try {
    await mkdir(primary, { recursive: true });
    await mkdir(directory, { recursive: true });
    await writeFile(
      path.join(primary, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        data: { schemaVersion: 1, teamName: teamTarget.teamId, activeRunId: teamTarget.runId },
      })
    );
    for (const [name, value] of Object.entries({
      'control.json': teamMetadata.control,
      'state.json': teamMetadata.state,
      'stop.json': teamMetadata.stop,
      'tombstone.json': teamMetadata.tombstone,
      'owner-failure.json': teamMetadata.failure,
    }))
      await writeFile(path.join(directory, name), JSON.stringify(value));
    const pinned = await readLocalProviderOwnerTarget(teams, teamTarget.teamId);
    assert.deepEqual(pinned, teamTarget);
    const before = await readLocalProviderOwnerReceipt(dataRoot, pinned!);
    assert.equal(before.observation, 'read');
    await rm(primary, { recursive: true });
    await writeFile(
      path.join(directory, 'state.json'),
      JSON.stringify({ ...teamMetadata.state, state: 'stopped' })
    );
    assert.equal(await readLocalProviderOwnerTarget(teams, teamTarget.teamId), null);
    const after = await readLocalProviderOwnerReceipt(dataRoot, pinned!);
    assert.equal(after.observation, 'read');
    if (after.observation !== 'read') throw new Error('Expected retained original target');
    assert.equal(after.runState, 'stopped');
    assert.deepEqual(after.target, teamTarget);
    await writeFile(path.join(directory, 'control.json'), 'x'.repeat(512 * 1024 + 1));
    assert.equal(
      (await readLocalProviderOwnerReceipt(dataRoot, pinned!)).observation,
      'unavailable'
    );
    await rm(path.join(directory, 'control.json'));
    await symlink(path.join(directory, 'state.json'), path.join(directory, 'control.json'));
    assert.equal(
      (await readLocalProviderOwnerReceipt(dataRoot, pinned!)).observation,
      'unavailable'
    );
    const alias = path.join(root, 'runtime-alias');
    await symlink(dataRoot, alias, 'junction');
    assert.equal((await readLocalProviderOwnerReceipt(alias, pinned!)).observation, 'unavailable');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const failedPublication = {
  version: 2,
  teamName: teamTarget.teamId,
  publicationRunId: teamTarget.runId,
  launchPhase: 'finished',
  teamLaunchState: 'partial_failure',
  members: Object.fromEntries(
    ['team-lead', 'bob'].map((name) => [
      name,
      {
        name,
        providerId: 'opencode',
        laneId: 'primary',
        launchState: 'failed_to_start',
        hardFailure: true,
        diagnostic: 'DO_NOT_COPY_SECRET',
      },
    ])
  ),
};

test('failed publication captures the original run after lane retirement without overriding a manifest', async () => {
  const teams = await realpath(await mkdtemp(path.join(os.tmpdir(), 'TEST-oc-failed-launch-')));
  const team = path.join(teams, teamTarget.teamId);
  const primary = path.join(team, '.opencode-runtime/lanes/primary');
  const earlierRun = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  try {
    await mkdir(primary, { recursive: true });
    await writeFile(path.join(team, 'launch-state.json'), JSON.stringify(failedPublication));
    await writeFile(
      path.join(primary, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        data: { schemaVersion: 1, teamName: teamTarget.teamId, activeRunId: earlierRun },
      })
    );
    assert.deepEqual(await readLocalProviderOwnerTarget(teams, teamTarget.teamId), {
      teamId: teamTarget.teamId,
      runId: earlierRun,
    });
    await rm(primary, { recursive: true });
    const target = await readLocalProviderOwnerTarget(teams, teamTarget.teamId);
    assert.deepEqual(target, teamTarget);
    assert(!JSON.stringify(target).includes('DO_NOT_COPY_SECRET'));
    const receipt = projectLocalProviderOwnerReceipt(target!, teamMetadata);
    assert.equal(receipt.observation, 'read');
    if (receipt.observation !== 'read') throw new Error('Expected failed original owner');
    assert.equal(receipt.failureCategory, 'run_process_unknown');
    assert.equal(receipt.authority, 'observation_only');
  } finally {
    await rm(teams, { recursive: true, force: true });
  }
});

test('failed publication cannot select a foreign, incomplete or nonfailed runtime', async () => {
  const teams = await realpath(await mkdtemp(path.join(os.tmpdir(), 'TEST-oc-failed-target-')));
  const team = path.join(teams, teamTarget.teamId);
  try {
    await mkdir(team);
    const invalid = [
      { ...failedPublication, version: 1 },
      { ...failedPublication, teamName: 'foreign-team' },
      { ...failedPublication, publicationRunId: '../foreign' },
      { ...failedPublication, publicationRunId: null },
      { ...failedPublication, launchPhase: 'spawning' },
      { ...failedPublication, teamLaunchState: 'ready' },
      { ...failedPublication, members: {} },
      ...[
        { name: 'foreign' },
        { providerId: 'claude' },
        { laneId: 'other' },
        { launchState: 'confirmed_alive' },
        { hardFailure: false },
      ].map((change) => ({
        ...failedPublication,
        members: {
          ...failedPublication.members,
          bob: { ...failedPublication.members.bob, ...change },
        },
      })),
    ];
    for (const publication of invalid) {
      await writeFile(path.join(team, 'launch-state.json'), JSON.stringify(publication));
      assert.equal(await readLocalProviderOwnerTarget(teams, teamTarget.teamId), null);
    }
    await writeFile(path.join(team, 'launch-state.json'), JSON.stringify(failedPublication));
    await symlink(path.join(team, 'absent'), path.join(team, '.opencode-runtime'));
    assert.equal(await readLocalProviderOwnerTarget(teams, teamTarget.teamId), null);
    await rm(path.join(team, '.opencode-runtime'));
    const primary = path.join(team, '.opencode-runtime/lanes/primary');
    await mkdir(primary, { recursive: true });
    await writeFile(path.join(primary, 'manifest.json'), '{}');
    assert.equal(await readLocalProviderOwnerTarget(teams, teamTarget.teamId), null);
    await rm(primary, { recursive: true });
    await rm(path.join(team, 'launch-state.json'));
    await symlink(path.join(team, 'absent'), path.join(team, 'launch-state.json'));
    assert.equal(await readLocalProviderOwnerTarget(teams, teamTarget.teamId), null);
  } finally {
    await rm(teams, { recursive: true, force: true });
  }
});
