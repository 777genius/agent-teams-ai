import { TeamOwnerStore } from '../../packages/legacy-agent-host/dist/adapters/team/TeamOwnerStore.js';
import { createEmulatedSourceEpoch } from './nativeCapturedScenario';
import type { Job } from './nativeCapturedScenario';
import { createEmulatedSourceLaunch } from './nativeEmulatedProfile';
import {
  createEmulatedSourceJobObservations,
  observeEmulatedSourceFailure,
} from './nativeEmulatedSourceDiagnostics';
/** TEST original Main source admission through Host/D and separately retained Windows Jobs. */
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { readScheduledRunCapture } from '../../packages/legacy-agent-host/dist/composition/scheduledRunCapture.js';
import { runtimeCaptureSourceSchema } from '../../packages/legacy-agent-host/dist/composition/runtimeCaptureSource.js';
import { resolveRuntimeRecipe } from '../../packages/legacy-agent-host/dist/composition/runtimeRecipe.js';
import { runtimeDigest } from '../../packages/legacy-agent-host/dist/runtime/identity.js';
import { prepareMainWindowsRuntimeSource } from '../../src/features/agent-backend/main/infrastructure/capturedWindowsRuntimeSourceOwners';
import { capturedRuntimeSourceGrant } from '../../src/features/agent-backend/main/infrastructure/capturedRuntimeSourceGrant';
import { loadRetainedDesktopBackendDescriptor } from '../../src/features/agent-backend/main/infrastructure/loadDesktopBackendDescriptor';
import { createNativeGateEvents } from './nativeGateEvents';
import { fileHash } from './nativeEmulatedProfile';
import { finiteSourceProbe, prepareEmulatedSourceProfile } from './nativeEmulatedSourceProfile';
import { nativeEmulatedSourceCold } from './nativeEmulatedSourceCold';
import { sourcePublicationFailure } from './nativeSourcePublicationDiagnostic';
import {
  readEmulatedSourceActionProbe,
  observeEmulatedSourcePeerReadiness,
  joinEmulatedSourceRefusalObservations,
  captureEmulatedSourceReadinessObservation,
  pollEmulatedSource as poll,
  readEmulatedCodexReadinessObservation,
  readEmulatedSourceJournal as journal,
  validateEmulatedSourceRefusal,
  unwrapEmulatedSourceResult as unwrap,
} from './nativeEmulatedSourceReadiness';

import type {
  RuntimeSourcePublishIntent,
  RuntimeSourceSummary,
} from '@agent-teams/legacy-agent-host/runtime-sources';
import type { JsonValue } from '../../packages/legacy-agent-host/dist/contracts.js';
import type { ScheduledRunInput } from '../../packages/legacy-agent-host/dist/composition/scheduledRunContracts.js';
import type { EmulatedSourceProvider } from './nativeEmulatedSourceProfile';

const object = (raw: unknown): Record<string, unknown> => {
  assert.ok(raw && typeof raw === 'object' && !Array.isArray(raw));
  return raw as Record<string, unknown>;
};
const json = (raw: unknown): JsonValue => JSON.parse(JSON.stringify(raw)) as JsonValue;
const text = (raw: unknown): string => {
  assert.equal(typeof raw, 'string');
  return raw as string;
};
const rows = (raw: unknown): Record<string, unknown>[] => {
  assert.ok(Array.isArray(raw));
  return raw.map(object);
};
function validateSourceRefusal(value: Record<string, unknown>, persisted: boolean) {
  validateEmulatedSourceRefusal(value, persisted);
}

export type { Job } from './nativeCapturedScenario';

/** This receipt is populated before work, so an incomplete original stage remains visible on failure. */
export async function nativeEmulatedSourceScenario(
  sandbox: string,
  broker: string,
  actor: string,
  provider: EmulatedSourceProvider,
  sentinel: ChildProcess,
  evidence: Record<string, unknown>
): Promise<void> {
  Object.assign(evidence, {
    provider,
    status: 'INCOMPLETE',
    stage: 'capture',
    cleanup: false,
    realProviderExecuted: false,
    desktopQualified: false,
    releaseQualified: false,
  });
  const fixture = await prepareEmulatedSourceProfile(sandbox, broker, provider);
  if (provider === 'opencode') {
    const configuration = text(
      fixture.profile.runtime!.members[0]!.environment?.OPENCODE_CONFIG_CONTENT
    );
    const path = join(fixture.workspace, 'opencode.json');
    writeFileSync(path, configuration, { mode: 0o600, flag: 'wx' });
    fixture.pins.push({ path, sha256: fileHash(path) });
  }
  // Fresh OpenCode source authority requires the retained descriptor as its issuer, as in Main.
  const retained = await loadRetainedDesktopBackendDescriptor(fixture.descriptorSelection);
  const descriptor = retained.descriptor;
  const selected = descriptor.management![0]!,
    grant = capturedRuntimeSourceGrant(descriptor, selected, retained);
  const events = createNativeGateEvents(),
    observedChildren: ChildProcess[] = [];
  const track = (child: ChildProcess) => observedChildren.push(child);
  const entries = () => journal(fixture.entries);
  const effects = () => {
    const values = journal(fixture.effects);
    assert.equal(
      values.some((value) => value.event === 'failure'),
      false
    );
    return values;
  };
  const inputs = () => effects().filter((value) => value.event === 'input');
  const sourceRef = (value: Pick<RuntimeSourceSummary, 'sourceId' | 'revision'>) => ({
    sourceId: value.sourceId,
    revision: value.revision,
  });
  const stage = (value: string) => {
    evidence.stage = value;
    console.log(JSON.stringify({ kind: 'TEST_SOURCE_STAGE', provider, stage: value }));
  };
  evidence.pins = fixture.pins;
  evidence.versions = fixture.versions;
  const diagnosticLaunches: {
    actionDigest: string;
    bindingDigests: string[];
    launchId: string;
    source: ReturnType<typeof sourceRef>;
  }[] = [];
  const open = createEmulatedSourceEpoch({
    fixture,
    descriptor,
    ...(provider === 'opencode' ? { issuer: retained } : {}),
    selected,
    grant,
    provider,
    actor,
    track,
    events,
    entries,
    sourceRef,
    object,
    json,
    unwrap,
    readFailure: () => failure,
  });
  const epochs: ReturnType<typeof open>[] = [];
  const { jobEntry, noTeamConnection, quiescent } = createEmulatedSourceJobObservations({
    entries,
    effects,
    evidence,
  });
  const assertSourceJobs = (
    jobs: Job[],
    source: RuntimeSourceSummary,
    image: 'A' | 'B',
    kind: 'management' | 'runtime',
    teamId?: string
  ) => {
    assert.ok(jobs.length > 0);
    for (const job of jobs) {
      assert.ok(job.origin);
      assert.deepEqual(sourceRef(job.origin), sourceRef(source));
      assert.equal(job.origin.origin.kind, kind);
      if (kind === 'runtime') {
        assert.equal(job.origin.origin.kind, 'runtime');
        if (job.origin.origin.kind === 'runtime') {
          assert.equal(job.origin.origin.teamId, teamId);
          assert.equal(job.origin.origin.scope.teamId, teamId);
          assert.equal(job.origin.origin.projectPath, fixture.workspace);
        }
      } else if (job.origin.origin.kind === 'management') {
        // Physical custody retains the original management namespace; the outer reference selects A/B.
        assert.equal(job.origin.origin.profileId, selected.profileId);
        assert.equal(job.origin.origin.configRevision, selected.configRevision);
      }
      assert.equal(jobEntry(job, 'peer').source, image);
    }
  };
  let failure: unknown,
    complete = false,
    lastRuntimeViewDigest: string | undefined;
  try {
    const first = open();
    epochs.push(first);
    await first.client.start();
    const captured = await first.sources.current();
    assert.equal(captured.sourceKind, 'captured');
    const publish = async (image: 'A' | 'B', previous: RuntimeSourceSummary) => {
      const input: RuntimeSourcePublishIntent = {
        commandId: `TEST-publish-${image}`,
        expectedRevision: previous.revision,
        nativeSelection: {
          sourceKind: 'app-managed',
          nativeCli: {
            executable: { path: fixture.images[image].path, sha256: fixture.images[image].sha256 },
            version: fixture.versions[image],
            ...(provider === 'opencode' ? { generation: 'v1' as const } : {}),
          },
        },
      };
      const before = first.jobs.length,
        beforeEntries = entries().length,
        pending = { ...first.pending };
      const result = await first.sources.publish(input);
      const failure = sourcePublicationFailure(image, result);
      if (failure) evidence.publicationFailure = failure;
      assert.equal(result.phase, 'published');
      assert.ok(result.selection);
      const jobs = first.jobs.slice(before),
        expected = image === 'B' && provider === 'claude' ? ['A', 'B'] : [image];
      assert.equal(jobs.length, expected.length);
      assert.ok(quiescent(jobs));
      assert.deepEqual(
        entries()
          .slice(beforeEntries)
          .map((value) => [value.event, value.source]),
        expected.map((value) => ['version', value])
      );
      for (const [index, job] of jobs.entries()) {
        assert.equal(job.origin, undefined);
        assert.equal(jobEntry(job, 'version').source, expected[index]);
        assert.equal(await job.witness!.wait(), 0);
        job.handleAbsent = true;
      }
      assert.deepEqual(first.pending, {
        admitted: pending.admitted + 1,
        revoked: pending.revoked + 1,
      });
      return { input, result, source: result.selection };
    };
    stage('publish-A');
    const a = await publish('A', captured);
    const launch = createEmulatedSourceLaunch({
      fixture,
      descriptor,
      provider,
      // Windows custody stages each launch for about 30 s before the native member is ready.
      ...(process.platform === 'win32' ? { readinessBudgetMs: 90_000 } : {}),
      diagnosticLaunches,
      evidence,
      sourceRef,
      object,
      text,
      rows,
      inputs,
      effects,
      assertSourceJobs,
      noTeamConnection,
      quiescent,
      jobEntry,
      captureEmulatedSourceReadinessObservation,
      readEmulatedSourceActionProbe,
      poll,
      unwrap,
      get lastRuntimeViewDigest() {
        return lastRuntimeViewDigest;
      },
      set lastRuntimeViewDigest(value) {
        lastRuntimeViewDigest = value;
      },
    });
    const boot = async (
      epoch: ReturnType<typeof open>,
      team: number,
      commandId: string,
      generation: string
    ) => {
      const sent = await epoch.rpc(team, 'team.execute', commandId, {
        operation: 'message.send',
        payload: { to: 'alice', text: 'TEST_UI_BOOT', messageId: commandId, actionMode: 'do' },
      });
      const inputId = text(object(sent.effects).deliveryId);
      await poll(async () => {
        const view = await epoch.rpc(team, 'runtime.read', `${commandId}-read`, {
          memberId: 'alice-id',
          expectedGeneration: generation,
        });
        const input = rows(view.inputs).find((row) => row.inputId === inputId);
        if (input?.phase !== 'terminal') return false;
        assert.equal(input.terminal, 'succeeded');
        return true;
      }, 'Original source input terminal');
      return inputId;
    };
    stage('Team-A');
    const teamA = await launch(first, 0, a.source, 'A', 'A');
    const inputA = await boot(first, 0, 'TEST-boot-A', teamA.generation);
    const originalAInputs = inputs().filter((value) => value.pid === teamA.entry.pid);
    assert.equal(originalAInputs.length, 1);
    assert.equal(originalAInputs[0]!.marker, 'TEST_UI_BOOT');
    assert.equal(await teamA.job.witness!.observe(), 'alive');
    stage('publish-B');
    const b = await publish('B', a.source);
    assert.notEqual(a.source.revision, b.source.revision);
    assert.deepEqual(await first.sources.current(), b.source);
    assert.equal(
      (await first.sources.retained()).filter((value) => value.revision === a.source.revision)
        .length,
      1
    );
    assert.equal(await teamA.job.witness!.observe(), 'alive');
    assert.deepEqual(
      inputs().filter((value) => value.pid === teamA.entry.pid),
      originalAInputs
    );
    assert.equal(
      runtimeDigest(
        runtimeCaptureSourceSchema.parse(
          object(object(JSON.parse(readFileSync(teamA.capturePath, 'utf8'))).definition).capture
        )
      ),
      teamA.captureDigest
    );
    const beforeDenied = first.jobs.length;
    assert.throws(() =>
      prepareMainWindowsRuntimeSource(
        first.physical,
        { ...grant, teamScopes: [{ ...grant.teamScopes[0]!, teamId: 'TEST-foreign-team' }] },
        b.input,
        () => true
      )
    );
    assert.equal(first.jobs.length, beforeDenied);
    evidence.foreignScopeGrantRefusedBeforeAllocation = true;
    stage('B-management');
    const management = first.management(b.source),
      metadataBefore = first.jobs.length;
    const metadata = unwrap(
      await management.request(
        provider === 'codex'
          ? 'codex.metadata'
          : provider === 'claude'
            ? 'claude.metadata'
            : 'catalog',
        provider !== 'claude' ? { includeModels: true } : {}
      )
    );
    assert.equal(metadata.profileId, b.source.profileId);
    assert.equal(metadata.configRevision, b.source.configRevision);
    if (provider === 'codex')
      assert.ok(rows(metadata.models).some((value) => value.id === 'TEST-model'));
    else if (provider === 'claude')
      assert.ok(
        rows(metadata.models).some(
          (value) => value.modelId === 'sonnet' && value.resolvedModel === 'TEST-claude-sonnet'
        )
      );
    else
      assert.ok(
        rows(metadata.providers).some(
          (value) =>
            value.providerId === 'test-provider' &&
            rows(value.models).some((model) => model.modelId === 'TEST-model')
        )
      );
    const metadataJobs = first.jobs.slice(metadataBefore);
    assertSourceJobs(metadataJobs, b.source, 'B', 'management');
    noTeamConnection(metadataJobs);
    if (provider === 'opencode') {
      assert.equal(metadataJobs.length, 1);
      assert.equal(metadataJobs[0]!.released, false);
      assert.equal(await metadataJobs[0]!.witness!.observe(), 'alive');
    } else assert.ok(quiescent(metadataJobs));
    stage('B-probe');
    const probeBefore = first.jobs.length;
    const probeInputBefore = inputs().length;
    const probe = {
      commandId: 'TEST-source-probe-B',
      providerId: provider === 'opencode' ? 'test-provider' : fixture.providerId,
      modelId: fixture.model,
      ...(provider === 'claude' ? { effort: 'low' } : {}),
    };
    unwrap(await management.request('probe.start', probe));
    await poll(
      async () => {
        const value = unwrap(
          await management.request('probe.read', { commandId: probe.commandId })
        );
        if (value.phase !== 'completed') return false;
        assert.equal(value.ok, true);
        assert.equal(value.profileId, b.source.profileId);
        return true;
      },
      'Original B model probe',
      30000
    );
    // Original V1 catalog retains its same management Host; probe retirement releases that Job.
    const probeJobs = [
      ...(provider === 'opencode' ? metadataJobs : []),
      ...first.jobs.slice(probeBefore),
    ];
    assertSourceJobs(probeJobs, b.source, 'B', 'management');
    noTeamConnection(probeJobs);
    assert.ok(quiescent(probeJobs));
    const actualProbeInputs = inputs().slice(probeInputBefore);
    assert.equal(actualProbeInputs.length, 1);
    assert.equal(actualProbeInputs[0]!.marker, 'TEST_MODEL_PROBE');
    assert.ok(probeJobs.some((job) => jobEntry(job, 'peer').pid === actualProbeInputs[0]!.pid));
    const probeInputs = inputs().length,
      probePhysical = first.jobs.length;
    assert.equal(unwrap(await management.request('probe.start', probe)).phase, 'completed');
    assert.equal(first.jobs.length, probePhysical);
    assert.equal(inputs().length, probeInputs);
    evidence.management = {
      source: sourceRef(b.source),
      metadataRead: true,
      modelProbeCompleted: true,
      modelProbeReplayAllocated: false,
      modelProbeInputs: 1,
      metadataHostRetained: provider === 'opencode',
    };
    stage('Team-B');
    const teamB = await launch(first, 1, b.source, 'B', 'B');
    const inputB = await boot(first, 1, 'TEST-boot-B', teamB.generation);
    assert.equal(await teamA.job.witness!.observe(), 'alive');
    assert.deepEqual(
      inputs().filter((value) => value.pid === teamA.entry.pid),
      originalAInputs
    );
    let scheduled: ScheduledRunInput | undefined;
    if (provider !== 'opencode') {
      stage('B-standalone');
      const roster = await first.rpc(1, 'team.roster.read', 'TEST-schedule-roster', {});
      scheduled = {
        runId: 'TEST-source-standalone-B',
        scheduleId: 'TEST-source-schedule-B',
        expectedRosterRevision: text(roster.revision),
        config: {
          cwd: fixture.workspace,
          prompt: provider === 'claude' ? 'TEST_UI_STANDALONE_DONE' : finiteSourceProbe,
          providerId: provider === 'claude' ? 'anthropic' : 'codex',
          model: fixture.model,
          skipPermissions: true,
          ...(provider === 'claude' ? { effort: 'low', resolvedFastMode: false } : {}),
        },
        ...(provider === 'claude' ? { maxTurns: 6, maxBudgetUsd: 0.25 } : {}),
      };
      const before = first.jobs.length;
      await first.rpc(1, 'schedule.run.start', scheduled.runId, scheduled);
      const standaloneStarted = performance.now();
      let standaloneDeadline: number | undefined;
      if (provider === 'codex') {
        const budgetCapture = readScheduledRunCapture(
          new TeamOwnerStore(
            fixture.profile.owner.storageRoot,
            fixture.profile.teams[1]!.binding.teamName
          ),
          scheduled.runId
        );
        assert.ok(budgetCapture);
        assert.deepEqual(budgetCapture.input, scheduled);
        assert.deepEqual(budgetCapture.source, sourceRef(b.source));
        assert.equal(budgetCapture.memberId, 'alice-id');
        assert.equal(budgetCapture.teamScope, runtimeDigest(fixture.profile.teams[1]!.scope));
        const recipe = resolveRuntimeRecipe(
          fixture.profile.runtime,
          fixture.profile.teams[1]!.binding.teamId,
          budgetCapture.memberId,
          scheduled.config.providerId
        );
        // A capture with a recipe identity holds a Host-keyed fingerprint (salt plus private profile material),
        // which the Host itself verifies; only an unkeyed legacy capture is a plain runtime digest.
        if (budgetCapture.recipeIdentity) {
          assert.match(budgetCapture.recipeDigest, /^[a-f0-9]{64}$/);
          assert.notEqual(budgetCapture.recipeDigest, runtimeDigest(recipe));
        } else assert.equal(runtimeDigest(recipe), budgetCapture.recipeDigest);
        // Functional observation uses the captured recipe ceiling, not a product latency requirement.
        standaloneDeadline = standaloneStarted + recipe.limits.timeoutMs;
      }
      let completed: Record<string, unknown> = {};
      const completion = {
        source: sourceRef(b.source),
        runId: scheduled.runId,
        scheduleId: scheduled.scheduleId,
        ...(standaloneDeadline === undefined
          ? {}
          : {
              observation: {
                policy: 'captured-recipe-ceiling-v1',
                anchor: 'post-start-ack',
                ceilingMs: standaloneDeadline - standaloneStarted,
                startedAtMs: standaloneStarted,
                deadlineMs: standaloneDeadline,
              },
            }),
        readCount: 0,
        elapsedMs: 0,
        lastRunRead: null as Record<string, unknown> | null,
      };
      evidence.lastStandaloneCompletion = completion;
      const completionStarted = performance.now();
      try {
        await poll(
          async () => {
            completed = await first.rpc(1, 'schedule.run.read', 'TEST-schedule-read', {
              runId: scheduled!.runId,
              scheduleId: scheduled!.scheduleId,
            });
            const result = completed.result;
            Object.assign(completion, {
              readCount: completion.readCount + 1,
              elapsedMs: performance.now() - completionStarted,
              lastRunRead: {
                phase: completed.phase,
                cleanup: completed.cleanup,
                ...(result && typeof result === 'object' && !Array.isArray(result)
                  ? { exitCode: (result as Record<string, unknown>).exitCode }
                  : {}),
              },
            });
            return completed.phase === 'completed';
          },
          'Original standalone completion',
          // Without a captured Codex recipe ceiling a Windows standalone run includes custody staging
          // and outlives the generic 15 s budget; elsewhere the original relative default stays.
          process.platform === 'win32' ? 90_000 : undefined,
          standaloneDeadline
        );
      } finally {
        console.log(JSON.stringify({ kind: 'TEST_SOURCE_STANDALONE', provider, ...completion }));
      }
      assert.equal(completed.cleanup, 'confirmed');
      assert.equal(object(completed.result).exitCode, 0);
      assert.ok(
        text(object(completed.result).stdout).includes(
          provider === 'claude' ? 'TEST standalone complete' : 'OK'
        )
      );
      if (standaloneDeadline !== undefined)
        assert.ok(performance.now() < standaloneDeadline, 'Original standalone completion');
      const capture = readScheduledRunCapture(
        new TeamOwnerStore(
          fixture.profile.owner.storageRoot,
          fixture.profile.teams[1]!.binding.teamName
        ),
        scheduled.runId
      );
      assert.ok(capture);
      assert.deepEqual(capture.input, scheduled);
      assert.deepEqual(capture.source, sourceRef(b.source));
      if (standaloneDeadline !== undefined)
        assert.ok(performance.now() < standaloneDeadline, 'Original standalone completion');
      const jobs = first.jobs.slice(before);
      assertSourceJobs(jobs, b.source, 'B', 'runtime', fixture.profile.teams[1]!.binding.teamId);
      noTeamConnection(jobs);
      assert.ok(quiescent(jobs));
      if (provider === 'codex')
        assert.deepEqual(
          jobs.flatMap((job) => job.threadEphemeral),
          [true]
        );
      const inputCount = inputs().length,
        jobCount = first.jobs.length;
      assert.equal(
        (await first.rpc(1, 'schedule.run.start', scheduled.runId, scheduled)).phase,
        'completed'
      );
      assert.equal(inputs().length, inputCount);
      assert.equal(first.jobs.length, jobCount);
      evidence.standalone = {
        phase: 'completed',
        source: capture.source,
        inputDigest: runtimeDigest(capture.input),
        limits: provider === 'claude' ? { maxTurns: 6, maxBudgetUsd: 0.25 } : null,
        ephemeral: true,
        replayAllocated: false,
      };
    } else
      evidence.standalone = {
        supported: false,
        reason: 'Original scheduledRunProfile rejects OpenCode',
      };
    let checkpoint: Record<string, unknown> | undefined;
    if (provider === 'claude') {
      stage('checkpoint-A');
      checkpoint = await first.rpc(0, 'runtime.checkpoint', 'TEST-checkpoint-A', {
        memberId: 'alice-id',
        expectedGeneration: teamA.generation,
        checkpointId: 'TEST-source-A-checkpoint',
      });
      assert.equal(checkpoint.status, 'published');
      text(checkpoint.reference);
    }
    stage('retained-cleanup');
    first.revokeForeground();
    await assert.rejects(first.sources.current());
    assert.ok(
      (await first.sources.retained()).some((value) => value.revision === a.source.revision)
    );
    for (const [index, team] of [teamA, teamB].entries()) {
      const stopped = await first.rpc(index, 'runtime.stop', `TEST-stop-${index}`, {
        memberId: 'alice-id',
        expectedGeneration: team.generation,
      });
      assert.equal(stopped.phase, 'closed');
      assert.equal(stopped.custody, 'released');
    }
    let stoppedCheckpoint: Record<string, unknown> | undefined;
    if (checkpoint) {
      const available = await first.rpc(
        0,
        'runtime.checkpoints.read',
        'TEST-stopped-A-checkpoint-read',
        {
          memberId: 'alice-id',
          expectedGeneration: teamA.generation,
        }
      );
      assert.equal(available.memberId, 'alice-id');
      assert.equal(available.sourceGeneration, teamA.generation);
      assert.equal(available.status, 'owner-eligible');
      assert.equal(available.reason, 'native-backing-unverified');
      assert.equal(available.nativeBacking, 'unverified');
      const matching = rows(available.checkpoints).filter(
        (value) =>
          value.checkpointId === checkpoint!.checkpointId &&
          value.reference === checkpoint!.reference
      );
      assert.equal(matching.length, 1);
      assert.equal(matching[0]!.status, 'owner-eligible');
      assert.equal(matching[0]!.reason, 'native-backing-unverified');
      stoppedCheckpoint = {
        checkpointId: checkpoint.checkpointId,
        reference: checkpoint.reference,
        sourceGeneration: available.sourceGeneration,
        status: available.status,
        reason: available.reason,
        nativeBacking: available.nativeBacking,
      };
    }
    await first.close();
    assert.equal(sentinel.exitCode, null);
    const beforeColdInputs = inputs(),
      beforeColdEntries = entries();
    stage('cold-read-and-replay');
    const cold = open();
    epochs.push(cold);
    await cold.client.start();
    assert.deepEqual(await cold.sources.current(), b.source);
    assert.ok(
      (await cold.sources.retained()).some((value) => value.revision === a.source.revision)
    );
    assert.deepEqual(await cold.sources.lookup(b.input.commandId), b.result);
    assert.deepEqual(cold.pending, { admitted: 0, revoked: 0 });
    assert.equal(cold.jobs.length, 0);
    assert.deepEqual(await cold.sources.publish(b.input), b.result);
    assert.deepEqual(cold.pending, { admitted: 1, revoked: 1 });
    assert.equal(cold.jobs.length, 0);
    const coldManagement = cold.management(b.source);
    assert.equal(unwrap(await coldManagement.request('probe.start', probe)).phase, 'completed');
    if (scheduled) {
      assert.equal(
        (
          await cold.rpc(1, 'schedule.run.read', 'TEST-cold-schedule-read', {
            runId: scheduled.runId,
            scheduleId: scheduled.scheduleId,
          })
        ).phase,
        'completed'
      );
      assert.equal(
        (await cold.rpc(1, 'schedule.run.start', scheduled.runId, scheduled)).phase,
        'completed'
      );
    }
    assert.equal(cold.jobs.length, 0);
    assert.deepEqual(inputs(), beforeColdInputs);
    assert.deepEqual(entries(), beforeColdEntries);
    evidence.cold = {
      currentB: true,
      retainedA: true,
      lookup: true,
      physicalReplayAllocations: 0,
      sourcePublishPendingAdmission: { ...cold.pending },
      originalInputsReplayed: false,
      sdkPeerCheckpointRestored: false,
    };
    if (checkpoint)
      await nativeEmulatedSourceCold({
        cold: {
          rpc: cold.rpc,
          jobs: cold.jobs,
          sources: { current: () => cold.sources.current() },
        },
        teamA,
        sourceA: a.source,
        sourceB: b.source,
        teamId: fixture.profile.teams[0]!.binding.teamId,
        checkpoint,
        stoppedCheckpoint: stoppedCheckpoint!,
        beforeColdInputs,
        inputA,
        entries,
        effects,
        inputs,
        jobEntry,
        assertSourceJobs,
        boot: (commandId, generation) => boot(cold, 0, commandId, generation),
        launchFresh: () => launch(cold, 0, b.source, 'B', 'B-fresh'),
        stage,
        evidence: object(evidence.cold),
      });
    await cold.close();
    evidence.selections = { A: a.source, B: b.source };
    evidence.teams = [
      {
        launchId: teamA.launchId,
        generation: teamA.generation,
        inputId: inputA,
        captureDigest: teamA.captureDigest,
        source: sourceRef(a.source),
      },
      {
        launchId: teamB.launchId,
        generation: teamB.generation,
        inputId: inputB,
        captureDigest: teamB.captureDigest,
        source: sourceRef(b.source),
      },
    ];
    assert.equal(sentinel.exitCode, null);
    complete = true;
  } catch (error) {
    failure = error;
  } finally {
    const errors: unknown[] = [];
    for (const epoch of epochs)
      try {
        await epoch.close();
      } catch (error) {
        errors.push(error);
      }
    try {
      observeEmulatedSourcePeerReadiness(evidence, effects(), provider);
      for (const pin of fixture.pins) assert.equal(fileHash(pin.path), pin.sha256);
    } catch (error) {
      errors.push(error);
    }
    evidence.epochs = epochs.map((epoch) => ({
      mainEpoch: epoch.physical.mainEpoch,
      pending: epoch.pending,
      serviceOperations: epoch.counts.service,
      firstCloseEntryMs: epoch.firstCloseEntryMs,
      jobs: epoch.jobs.map((job) => ({
        capability: job.capability,
        stagingTimings: job.stagingTimings,
        origin: job.origin ?? null,
        root: job.root ?? null,
        resumed: job.resumed,
        stopped: job.stopped,
        drained: job.drained,
        released: job.released,
        originalHandleAbsent: job.handleAbsent,
        entryStart: job.entryStart ?? null,
        entryEnd: job.entryEnd ?? null,
        threadEphemeral: job.threadEphemeral,
        ...(job.cleanupEvidence ? { cleanupEvidence: job.cleanupEvidence } : {}),
      })),
    }));
    evidence.cleanup = errors.length === 0;
    // Original Job/HANDLE cleanup above is mandatory; these are only gate-owned observer children.
    for (const child of observedChildren)
      if (child.exitCode === null && child.signalCode === null) child.kill();
    if (errors.length)
      failure = new AggregateError(
        [...(failure ? [failure] : []), ...errors],
        'TEST source scenario cleanup incomplete'
      );
    observeEmulatedSourceFailure({
      fixture,
      provider,
      epochs,
      evidence,
      diagnosticLaunches,
      object,
      text,
      validateSourceRefusal,
      joinEmulatedSourceRefusalObservations,
      readEmulatedCodexReadinessObservation,
      get failure() {
        return failure;
      },
      get lastRuntimeViewDigest() {
        return lastRuntimeViewDigest;
      },
    });
  }
  if (failure) throw failure;
  assert.ok(complete && evidence.cleanup === true);
  evidence.status = 'PASS';
  evidence.stage = 'complete';
}
