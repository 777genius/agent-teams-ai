import { mkdir } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { TeamOwnerStore } from '../../packages/legacy-agent-host/dist/adapters/team/TeamOwnerStore.js';
import { runtimeCaptureSourceSchema } from '../../packages/legacy-agent-host/dist/composition/runtimeCaptureSource.js';
import { runtimeDigest } from '../../packages/legacy-agent-host/dist/runtime/identity.js';
import { managementDigest } from '../../packages/legacy-agent-host/dist/management/identity.js';
import { BackendOwnerRouter } from '../../src/features/agent-backend/main/application/BackendOwnerRouter';
import {
  captureLocalModelReadinessOrigin,
  captureRequestReadinessBudget,
  createReadinessPreparation,
  readCapturedLaunchReadiness,
} from '../../src/features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';
import { FileHandleBindingStore } from '../../src/features/agent-backend/main/infrastructure/FileHandleBindingStore';
import { JsonLocalProviderPrivateNetworkApprovalStore } from '../../src/features/runtime-provider-management/main/readiness';
import { parseOpenCodeQualifiedModelRef } from '../../src/shared/utils/opencodeModelRef';
import type { RuntimeSourceSummary } from '@agent-teams/legacy-agent-host/runtime-sources';
import type { loadDesktopBackendDescriptor } from '../../src/features/agent-backend/main/infrastructure/loadDesktopBackendDescriptor';
import type {
  prepareEmulatedSourceProfile,
  EmulatedSourceProvider,
} from './nativeEmulatedSourceProfile';
import type { Job, EmulatedSourceEpoch } from './nativeCapturedScenario';
import type {
  captureEmulatedSourceReadinessObservation as CaptureEmulatedSourceReadinessObservation,
  readEmulatedSourceActionProbe as ReadEmulatedSourceActionProbe,
  pollEmulatedSource as PollEmulatedSource,
  unwrapEmulatedSourceResult,
} from './nativeEmulatedSourceReadiness';

import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { captureInitialRuntimeModelAdmission } from '../../packages/legacy-agent-host/dist/composition/initialRuntimeModelAdmission.js';

import type { SelectedHostProfile } from '../../src/features/agent-backend/main/infrastructure/selectedHostProfile';
import type { TeamHostProfile } from '../../packages/legacy-agent-host/dist/composition/TeamHost.js';
import type { RuntimeMemberProfile } from '../../packages/legacy-agent-host/dist/composition/runtimeProfile.js';

/** The product Host profile's request timeout (src/main/composition/buildHostProfile.ts). */
const PRODUCT_HOST_REQUEST_TIMEOUT_MS = 180_000;

export const fileHash = (path: string) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

export type EmulatedOwnerLossMode = 'owner-loss-before-resume' | 'owner-loss-after-effect';

interface PackagedEmulatedHost {
  nodeExecutable: string;
  nodeVersion: string;
  hostEntry: string;
}

async function reservePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
  return address.port;
}

/** Every executable is this checkout's Node or C++ actor; no runtime installation/discovery. */
export async function prepareEmulatedProfile(
  sandbox: string,
  broker: string,
  actor: string,
  provider: 'codex' | 'opencode',
  packaged?: PackagedEmulatedHost,
  loss?: EmulatedOwnerLossMode
) {
  if (loss !== undefined) {
    assert.ok(loss === 'owner-loss-before-resume' || loss === 'owner-loss-after-effect');
    assert.equal(provider, 'codex');
    assert.equal(packaged, undefined);
  }
  if (packaged) {
    assert.deepEqual(Object.keys(packaged).sort(), ['hostEntry', 'nodeExecutable', 'nodeVersion']);
    assert.equal(provider, 'codex');
    assert.equal(packaged.nodeVersion, 'v24.21.0');
    for (const path of [packaged.nodeExecutable, packaged.hostEntry])
      assert.equal(realpathSync.native(path), path);
  }
  const selectedRoot = join(sandbox, `TEST ${provider} Я`);
  mkdirSync(selectedRoot);
  const root = realpathSync.native(selectedRoot);
  const storage = packaged ? 'hoststore' : 'storage';
  for (const name of ['home', 'tmp', 'config', 'data', 'cache', 'workspace', storage])
    mkdirSync(join(root, name));
  const node = realpathSync.native(packaged?.nodeExecutable ?? process.execPath),
    systemRoot = process.env.SystemRoot;
  assert.ok(systemRoot && /^[A-Za-z]:\\/.test(systemRoot));
  const peer = realpathSync(fileURLToPath(new URL('./fixtures/providerPeer.mjs', import.meta.url)));
  const wrapper = join(root, `TEST ${provider}.cmd`),
    effects = join(root, 'effects.ndjson');
  // Exercise both the known npm direct recipe and the existing opaque %* cmd recipe.
  writeFileSync(
    wrapper,
    provider === 'codex'
      ? `@echo off\r\nset "_prog=node"\r\n"%_prog%" "${peer}" %*\r\n`
      : `@echo off\r\n"${node}" "${peer}" %*\r\n`,
    { flag: 'wx' }
  );
  const environment = {
    HOME: join(root, 'home'),
    USERPROFILE: join(root, 'home'),
    CODEX_HOME: join(root, 'config'),
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_DATA_HOME: join(root, 'data'),
    XDG_CACHE_HOME: join(root, 'cache'),
    TEMP: join(root, 'tmp'),
    TMP: join(root, 'tmp'),
    SystemRoot: systemRoot,
    PATH: [dirname(node), join(systemRoot, 'System32')].join(';'),
    TEST_EMULATED_WINDOWS_PROVIDER: '1',
    TEST_PEER_PROVIDER: provider,
    TEST_PROCESS_FIXTURE: actor,
    TEST_PROCESS_FIXTURE_SHA256: fileHash(actor),
    TEST_PEER_EFFECTS: effects,
  };
  assert.ok(process.arch === 'x64' || process.arch === 'arm64');
  const nonce = randomUUID(),
    profileId = 'TEST-emulated-' + nonce;
  const binding = {
    backendId: 'TEST-owner-' + nonce,
    teamId: 'TEST-team',
    teamName: 'test-emulated-processes',
  };
  const common = {
    teamId: binding.teamId,
    memberId: 'alice-id',
    principalId: 'alice-session',
    sessionId: 'TEST-session-' + nonce,
    generation: 1,
    configRevision: 'TEST-native-1',
    cwd: join(root, 'workspace'),
    model: 'TEST-model',
    accountBinding: 'TEST-no-vendor-account',
    environment,
    executable: { path: realpathSync(wrapper), sha256: fileHash(wrapper) },
    windowsBroker: {
      path: broker,
      sha256: fileHash(broker),
      arch: process.arch,
      protocol: 1 as const,
      capability: 'service-scopes-v1' as const,
    },
    limits: {
      queuedInputs: 2,
      inputBytes: 65536,
      outputEvents: 1000,
      outputBytes: 1_000_000,
      pendingInteractions: 2,
      timeoutMs: 15000,
    },
  };
  const member: RuntimeMemberProfile =
    provider === 'codex'
      ? {
          ...common,
          provider,
          protocolRevision: '0.162.0',
          nativeOptions: { approvalPolicy: 'never', sandbox: 'read-only' },
        }
      : {
          ...common,
          provider,
          protocolRevision: '1.18.35',
          endpoint: `http://127.0.0.1:${await reservePort()}`,
          nativeOptions: { providerId: 'TEST-provider', agent: 'build' },
        };
  const cli = packaged
    ? realpathSync.native(packaged.hostEntry)
    : realpathSync(
        fileURLToPath(new URL('../../packages/legacy-agent-host/dist/cli.js', import.meta.url))
      );
  const hostEntry = join(root, 'TEST-host.mjs');
  const crash = packaged || loss ? join(root, 'TEST-crash-original-host') : undefined;
  const hostBirths = packaged || loss ? join(root, 'TEST-host-births.ndjson') : undefined;
  if (hostBirths) writeFileSync(hostBirths, '', { flag: 'wx' });
  const barrier =
    crash && hostBirths
      ? "import { appendFileSync, existsSync } from 'node:fs';\n" +
        `appendFileSync(${JSON.stringify(hostBirths)}, JSON.stringify({ pid: process.pid, parentPid: process.ppid }) + '\\n');\n` +
        `setInterval(() => { if (existsSync(${JSON.stringify(crash)})) process.exit(91); }, 25);\n`
      : '';
  writeFileSync(
    hostEntry,
    barrier + `await import(${JSON.stringify(pathToFileURL(cli).href)});\n`,
    { flag: 'wx' }
  );
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    owner: {
      ownerId: binding.backendId,
      revision: 'TEST-1',
      storageRoot: join(root, storage),
      profileId,
      protocolVersion: 1,
      buildId: 'TEST-emulated-processes',
      nodeSha256: fileHash(node),
      hostEntrySha256: fileHash(hostEntry),
    },
    principalId: 'human',
    processCustody: { kind: 'main-windows-v1' },
    teams: [
      {
        binding,
        scope: {
          projectId: 'TEST-project',
          workspaceId: 'TEST-workspace',
          teamId: binding.teamId,
          runId: 'TEST-run',
          memberId: 'human',
          generation: '1',
        },
        members: [
          {
            memberId: 'alice-id',
            name: 'alice',
            role: packaged ? 'lead' : 'member',
            delivery: { ...binding, runId: 'TEST-run', memberId: 'alice-id', generation: '1' },
          },
        ],
        grants: [
          {
            principalId: 'human',
            memberName: 'user',
            permissions: ['read', 'task.write', 'message.write', 'admin'],
          },
          {
            principalId: 'alice-session',
            memberName: 'alice',
            permissions: ['read', 'task.write', 'message.write', 'process.write'],
          },
        ],
      },
    ],
    runtime: { members: [member] },
  };
  if (provider === 'opencode')
    profile.runtime!.initialModelAdmissions = [
      await captureInitialRuntimeModelAdmission(profile, {
        method: 'runtime.open',
        teamId: binding.teamId,
        commandId: 'TEST-open',
        payload: { memberId: 'alice-id' },
      }),
    ];
  const source = join(root, 'TEST-profile.json');
  writeFileSync(source, JSON.stringify(profile), { flag: 'wx' });
  const host: SelectedHostProfile = {
    profileId,
    nodeExecutable: node,
    nodeVersion: packaged?.nodeVersion ?? process.version,
    nodeSha256: profile.owner.nodeSha256,
    hostEntry: realpathSync.native(hostEntry),
    hostEntrySha256: profile.owner.hostEntrySha256,
    expectedBuildId: profile.owner.buildId,
    cwd: root,
    env: {
      ...environment,
      // The in-process gate Host emits closed preparation timings for a failed gate report.
      ...(packaged ? {} : { LEGACY_DESKTOP_STARTUP_DIAGNOSTICS: '1' }),
      LEGACY_AGENT_HOST_PROFILE_PATH: source,
      LEGACY_AGENT_HOST_PROFILE_SHA256: fileHash(source),
    },
    startupTimeoutMs: 10000,
    // OpenCode runtime.open prepares, launches and opens one native member inside this single request; on
    // hosted Windows runners it takes 13-16 s, so 15 s alone times out. Match the OpenCode source profile
    // budget (emulatedSourceOpenCodeRequestTimeoutMs in nativeEmulatedSourceReadiness.ts).
    requestTimeoutMs: provider === 'opencode' ? 60_000 : 15000,
    writeTimeoutMs: 5000,
    shutdownTimeoutMs: 1000,
  };
  return {
    root,
    profile,
    host,
    effects,
    source,
    crash,
    hostBirths,
    pins: {
      node: fileHash(node),
      peer: fileHash(peer),
      wrapper: fileHash(wrapper),
      cli: fileHash(cli),
      source: fileHash(source),
    },
    pathPins: [node, peer, wrapper, cli, source, hostEntry].map((path) => ({
      path,
      sha256: fileHash(path),
    })),
  };
}

/** Original Start/readiness sequence with the same caller-owned observations and deadlines. */
export function createEmulatedSourceLaunch(options: {
  fixture: Awaited<ReturnType<typeof prepareEmulatedSourceProfile>>;
  descriptor: Awaited<ReturnType<typeof loadDesktopBackendDescriptor>>;
  provider: EmulatedSourceProvider;
  diagnosticLaunches: {
    actionDigest: string;
    bindingDigests: string[];
    launchId: string;
    source: { sourceId: string; revision: string };
  }[];
  evidence: Record<string, unknown>;
  lastRuntimeViewDigest: string | undefined;
  /** Team readiness poll budget; the default when absent. */
  readinessBudgetMs?: number;
  sourceRef(value: Pick<RuntimeSourceSummary, 'sourceId' | 'revision'>): {
    sourceId: string;
    revision: string;
  };
  object(raw: unknown): Record<string, unknown>;
  text(raw: unknown): string;
  rows(raw: unknown): Record<string, unknown>[];
  inputs(): Record<string, unknown>[];
  effects(): Record<string, unknown>[];
  assertSourceJobs(
    jobs: Job[],
    source: RuntimeSourceSummary,
    image: 'A' | 'B',
    kind: 'management' | 'runtime',
    teamId?: string
  ): void;
  noTeamConnection(jobs: Job[]): void;
  quiescent(jobs: Job[]): boolean;
  jobEntry(job: Job, event: 'peer' | 'version'): Record<string, unknown>;
  captureEmulatedSourceReadinessObservation: typeof CaptureEmulatedSourceReadinessObservation;
  readEmulatedSourceActionProbe: typeof ReadEmulatedSourceActionProbe;
  poll: typeof PollEmulatedSource;
  unwrap: typeof unwrapEmulatedSourceResult;
}) {
  const {
    fixture,
    descriptor,
    provider,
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
  } = options;
  const launch = async (
    epoch: EmulatedSourceEpoch,
    team: number,
    source: RuntimeSourceSummary,
    image: 'A' | 'B',
    action: 'A' | 'B' | 'B-fresh'
  ) => {
    const roster = await epoch.rpc(team, 'team.roster.read', `TEST-roster-${action}`, {});
    await epoch.rpc(team, 'team.roster.replace', `TEST-save-${action}`, {
      expectedRevision: roster.revision,
      members: [],
      savedSettings: fixture.profile.teams[team]!.savedSettings,
    });
    const capturedLaunch = await epoch.rpc(team, 'team.launch.capture', `TEST-capture-${action}`, {
      rosterCommandId: `TEST-save-${action}`,
    });
    const selectedLaunch = object(capturedLaunch.launch),
      launchId = text(selectedLaunch.launchId);
    const store = new TeamOwnerStore(
      fixture.profile.owner.storageRoot,
      fixture.profile.teams[team]!.binding.teamName
    );
    const capturePath = join(store.directory, `launches/${runtimeDigest(launchId)}.json`);
    const record = object(JSON.parse(readFileSync(capturePath, 'utf8')));
    const capturedDefinition = object(record.definition);
    const canonical = runtimeCaptureSourceSchema.parse(capturedDefinition.capture);
    assert.deepEqual(canonical.recipeSources, [{ memberId: 'alice-id', ...sourceRef(source) }]);
    const before = epoch.jobs.length,
      inputsBefore = inputs().length;
    const commandId = `TEST-start-${action}`,
      payload = { launchId, rosterRevision: text(selectedLaunch.rosterRevision) };
    diagnosticLaunches.push({
      actionDigest: runtimeDigest(commandId),
      bindingDigests: rows(capturedDefinition.members).map((member) =>
        managementDigest(object(member.binding))
      ),
      launchId,
      source: sourceRef(source),
    });
    if (provider !== 'claude') {
      assert.equal(capturedDefinition.launchId, payload.launchId);
      assert.equal(capturedDefinition.rosterRevision, payload.rosterRevision);
      assert.equal(record.startCommandId, undefined);
      const members = rows(capturedDefinition.members).filter(
        (member) => member.memberId === 'alice-id'
      );
      const selected = rows(selectedLaunch.members).filter(
        (member) => member.memberId === 'alice-id'
      );
      assert.equal(members.length, 1);
      assert.equal(selected.length, 1);
      const member = members[0]!,
        binding = object(member.binding);
      assert.deepEqual(binding, selected[0]!.binding);
      assert.equal(binding.backendId, fixture.profile.owner.ownerId);
      assert.equal(binding.teamId, fixture.profile.teams[team]!.binding.teamId);
      assert.equal(binding.runId, launchId);
      assert.equal(binding.memberId, 'alice-id');
      assert.equal(object(selected[0]!.attempt).claimed, false);
      const timeoutMs = member.timeoutMs;
      assert.ok(typeof timeoutMs === 'number' && Number.isSafeInteger(timeoutMs) && timeoutMs > 0);
    }
    let startedLaunch: Record<string, unknown> | undefined;
    if (provider === 'opencode') {
      // Reuse the original Main aggregate phases with this fixture's private native inputs.
      // Product Main gives a Launch the selected Host's requestTimeoutMs (180 s in buildHostProfile)
      // as its readiness window. This TEST profile's 60 s request ceiling bounds observation and
      // requests only; on hosted Windows a cold OpenCode probe and launch outlasted it as a window.
      const budget = captureRequestReadinessBudget(PRODUCT_HOST_REQUEST_TIMEOUT_MS);
      const definition = fixture.profile.teams[team]!,
        selectedHandle = descriptor.handles[team]!;
      const bindingRoot = join(fixture.root, 'TEST-source-main-bindings');
      await mkdir(bindingRoot, { recursive: true, mode: 0o700 });
      const router = new BackendOwnerRouter(new FileHandleBindingStore(bindingRoot));
      router.registerOwner({
        ...fixture.profile.owner,
        client: epoch.client,
        nativeCustody: epoch.physical,
      });
      const handle = await router.createHandle(
        selectedHandle.handleId,
        definition.scope,
        selectedHandle.owner
      );
      assert.deepEqual(router.ownerBinding(selectedHandle.owner), fixture.profile.owner);
      const guard = { isCurrent: epoch.current };
      const read = await readCapturedLaunchReadiness({
        router,
        handle,
        definition: selectedHandle,
        commandId,
        ...payload,
        guard,
        budget,
        capture: true,
      });
      assert.equal(
        read.capture,
        null,
        'Only the original Host read can establish this initial branch'
      );
      assert.equal(read.view.launch.admission, undefined);
      assert.equal(read.view.launch.members.length, 1);
      assert.equal(read.view.launch.members[0]!.memberId, 'alice-id');
      assert.equal(read.view.launch.members[0]!.status, 'not-started');
      assert.equal(read.view.members.length, 1);
      const selected = read.view.members[0]!;
      assert.equal(selected.memberId, 'alice-id');
      assert.ok(selected.selected && selected.selected.provider === 'opencode');
      assert.equal(selected.selected.workspace, fixture.workspace);
      assert.equal(selected.selected.model, fixture.model);
      assert.equal(selected.selected.effort, undefined);
      const seed = fixture.profile.runtime!.members.find(
        (member) => member.teamId === definition.binding.teamId
      );
      assert.ok(seed && seed.provider === 'opencode' && seed.environment.HOME);
      const current = () => {
        assert.ok(epoch.current(), 'Original source Main owner remains current');
      };
      const origin = await captureLocalModelReadinessOrigin({
        kind: 'team',
        owner: router.ownerBinding(selectedHandle.owner),
        contextId: selectedHandle.contextId,
        commandId,
        selection: { handleId: handle.handleId, scope: definition.scope, payload },
        workspaces: [fixture.workspace],
        targets: [
          {
            workspace: fixture.workspace,
            providerId: parseOpenCodeQualifiedModelRef(selected.selected.model)?.sourceId ?? null,
          },
        ],
        current,
        budget,
        home: seed.environment.HOME,
        environment: { ...seed.environment },
        readApprovals: new JsonLocalProviderPrivateNetworkApprovalStore(
          join(fixture.root, 'TEST-private-network-approvals.json')
        ).capture(),
      });
      unwrap(
        await router.request(handle, {
          commandId,
          method: 'team.launch.start',
          payload,
          guard,
          requestBudget: budget,
          localModelReadinessOrigin: createReadinessPreparation(origin, budget),
        })
      );
    } else startedLaunch = await epoch.rpc(team, 'team.launch.start', commandId, payload);
    // Original readiness observation starts once after the Start acknowledgement.
    const observation = captureEmulatedSourceReadinessObservation(
      provider,
      fixture.host.requestTimeoutMs,
      {
        definition: capturedDefinition,
        selected: selectedLaunch,
        started: startedLaunch,
        commandId,
      }
    );
    const memberReadinessDeadline =
      provider === 'claude' ? undefined : (observation?.deadlineMs ?? performance.now() + 15000);
    let view: Record<string, unknown> = {};
    const readiness = {
      source: sourceRef(source),
      image,
      launchId,
      readCount: 0,
      elapsedMs: 0,
      ...(observation ? { observation } : {}),
      lastRuntimeRead: null as Record<string, unknown> | null,
    };
    evidence.lastLaunchReadiness = readiness;
    const readinessStarted = performance.now();
    try {
      await poll(
        async () => {
          view = await epoch.rpc(
            team,
            'runtime.read',
            `TEST-ready-${action}`,
            { memberId: 'alice-id' },
            memberReadinessDeadline
          );
          try {
            options.lastRuntimeViewDigest = runtimeDigest(view);
          } catch {
            options.lastRuntimeViewDigest = undefined;
          }
          Object.assign(readiness, {
            readCount: readiness.readCount + 1,
            elapsedMs: performance.now() - readinessStarted,
            lastRuntimeRead: {
              viewDigest: options.lastRuntimeViewDigest ?? null,
              memberId: view.memberId,
              generation: view.generation,
              phase: view.phase,
              sealed: view.sealed,
              custody: view.custody,
              nativeReady: view.nativeReady,
              attached: view.attached,
              ...(view.diagnostic === undefined ? {} : { diagnostic: view.diagnostic }),
            },
          });
          return view.nativeReady === true;
        },
        'Original source Team readiness',
        options.readinessBudgetMs,
        memberReadinessDeadline,
        observation && 'attemptDeadlineMs' in observation
          ? observation.attemptDeadlineMs
          : undefined
      );
    } finally {
      if (provider === 'codex') readiness.elapsedMs = performance.now() - readinessStarted;
      console.log(JSON.stringify({ kind: 'TEST_SOURCE_READINESS', provider, ...readiness }));
    }
    const jobs = epoch.jobs.slice(before);
    assertSourceJobs(jobs, source, image, 'runtime', fixture.profile.teams[team]!.binding.teamId);
    const live = jobs.filter((job) => !job.released);
    assert.equal(live.length, 1);
    if (provider === 'opencode') {
      const probes = jobs.filter((job) => job.released);
      assert.equal(jobs.length, 2);
      assert.equal(probes.length, 1);
      noTeamConnection(probes);
      assert.ok(quiescent(probes));
      const probeEntry = jobEntry(probes[0]!, 'peer');
      assert.equal(probeEntry.role, 'runtime');
      const actualInputs = inputs().slice(inputsBefore);
      assert.equal(actualInputs.length, 1);
      assert.equal(actualInputs[0]!.pid, probeEntry.pid);
      assert.equal(actualInputs[0]!.marker, 'TEST_MODEL_PROBE');
      assert.equal(
        effects().filter(
          (row) =>
            row.pid === probeEntry.pid &&
            row.event === 'terminal' &&
            row.marker === 'TEST_MODEL_PROBE' &&
            row.outcome === 'succeeded'
        ).length,
        1
      );
      const receipt = await readEmulatedSourceActionProbe({
        profile: fixture.profile,
        team,
        handleId: descriptor.handles[team]!.handleId,
        contextId: descriptor.handles[team]!.contextId,
        commandId,
        payload,
        fingerprint: text(record.fingerprint),
        captureDigest: runtimeDigest(canonical),
      });
      const replayJobs = epoch.jobs.length,
        replayInputs = inputs();
      await epoch.rpc(team, 'team.launch.start', commandId, payload);
      assert.equal(epoch.jobs.length, replayJobs);
      assert.deepEqual(inputs(), replayInputs);
      if (evidence.modelPreparations === undefined) evidence.modelPreparations = [];
      assert.ok(Array.isArray(evidence.modelPreparations));
      evidence.modelPreparations.push({
        source: sourceRef(source),
        image,
        startCommandId: commandId,
        commandId: receipt.commandId,
        profileId: receipt.profileId,
        configRevision: receipt.configRevision,
        noTeamConnection: true,
        originalProbeInputs: 1,
        replayAllocated: false,
      });
    }
    const entry = jobEntry(live[0]!, 'peer');
    assert.equal(
      effects().filter(
        (value) =>
          value.pid === entry.pid &&
          (value.event === 'connected' || value.event === 'mcp-connected')
      ).length,
      1
    );
    return {
      launchId,
      generation: text(view.generation),
      job: live[0]!,
      entry,
      capture: canonical,
      capturePath,
      captureDigest: runtimeDigest(canonical),
    };
  };
  return launch;
}
