import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';

const row = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const failures = [
  'native_execution_failed',
  'native_execution_cancelled',
  'provider_free_quota_exhausted',
  'native_owner_retired',
  'native_owner_not_started',
] as const;
const same = (a: { dev: bigint; ino: bigint }, b: { dev: bigint; ino: bigint }) =>
  a.dev === b.dev && a.ino === b.ino;

/** Read only fixed metadata files selected by the scoped test observer.
 * No auth/profile/plan files, transport requests, prompts or owner startup occur. */
async function read(
  directory: string,
  name:
    | 'probe.json'
    | 'state.json'
    | 'stop.json'
    | 'manifest.json'
    | 'launch-state.json'
    | 'control.json'
    | 'tombstone.json'
    | 'owner-failure.json'
) {
  try {
    const parent = await lstat(directory, { bigint: true });
    if (
      !parent.isDirectory() ||
      parent.isSymbolicLink() ||
      (await realpath(directory)) !== directory
    )
      return null;
    const file = path.join(directory, name),
      before = await lstat(file, { bigint: true });
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.nlink !== 1n ||
      before.size > 512n * 1024n ||
      (await realpath(file)) !== file
    )
      return null;
    const held = await open(file, 'r');
    try {
      if (!same(before, await held.stat({ bigint: true }))) return null;
      const bytes = Buffer.alloc(512 * 1024 + 1),
        result = await held.read(bytes);
      const after = await held.stat({ bigint: true });
      if (
        result.bytesRead > 512 * 1024 ||
        !same(before, after) ||
        before.size !== after.size ||
        before.mtimeNs !== after.mtimeNs ||
        !same(before, await lstat(file, { bigint: true })) ||
        !same(parent, await lstat(directory, { bigint: true }))
      )
        return null;
      return row(JSON.parse(bytes.subarray(0, result.bytesRead).toString('utf8')));
    } finally {
      await held.close();
    }
  } catch {
    return null;
  }
}

function binding(value: unknown) {
  const b = row(value);
  if (
    typeof b.teamId !== 'string' ||
    !/^TEST-execution-probe-[a-f0-9]{32}$/.test(b.teamId) ||
    typeof b.runId !== 'string' ||
    b.teamId !== `TEST-execution-probe-${b.runId}` ||
    !/^[a-f0-9]{32}$/.test(b.runId) ||
    !['controllerInstanceId', 'ownerId'].every(
      (key) => typeof b[key] === 'string' && /^[a-f0-9-]{36}$/.test(b[key] as string)
    )
  )
    return null;
  return {
    teamId: b.teamId,
    runId: b.runId,
    controllerInstanceId: b.controllerInstanceId as string,
    ownerId: b.ownerId as string,
  };
}

/** Closed observation only. Probe retirement is not the enclosing team's Stop proof. */
export function projectReadinessProbeReceipt(
  sourceKey: string,
  probeValue: unknown,
  stateValue: unknown,
  stopValue: unknown,
  selectedModel: string
) {
  const probe = row(probeValue),
    state = row(stateValue),
    stop = row(stopValue);
  const b = binding(probe.binding);
  if (
    !/^[a-f0-9]{64}$/.test(sourceKey) ||
    probe.sourceKey !== sourceKey ||
    !b ||
    typeof probe.submitted !== 'boolean' ||
    typeof probe.retired !== 'boolean' ||
    typeof probe.sessionID !== 'string' ||
    !/^ses_[A-Za-z0-9]+$/.test(probe.sessionID) ||
    (probe.proof !== null &&
      (typeof probe.proof !== 'object' || !probe.proof || Array.isArray(probe.proof))) ||
    (probe.failure !== null && !failures.some((value) => value === probe.failure))
  )
    return null;
  const matches = (value: unknown) => {
    const other = binding(value);
    return (
      other !== null &&
      Object.keys(b).every((key) => b[key as keyof typeof b] === other[key as keyof typeof other])
    );
  };
  const failure = failures.find((value) => value === probe.failure) ?? null;
  const members = Array.isArray(state.members) ? state.members : [];
  const member = row(members[0]);
  const boundRunState =
    matches(state.binding) &&
    members.length === 1 &&
    member.memberId === 'probe' &&
    member.originalSessionId === probe.sessionID &&
    member.selectedModel === selectedModel;
  // The SDK can write a terminal no-start probe before creating a run directory.
  // Preserve only its closed failure classification, never a model/run/cleanup proof.
  const noStartWithoutRunState =
    failure === 'native_owner_not_started' &&
    probe.submitted === false &&
    probe.retired === true &&
    probe.proof === null &&
    Object.keys(state).length === 0 &&
    Object.keys(stop).length === 0;
  if (!boundRunState && !noStartWithoutRunState) return null;
  if (
    failure &&
    (probe.proof !== null ||
      (failure === 'native_owner_retired' || failure === 'native_owner_not_started'
        ? probe.submitted !== false || probe.retired !== true
        : probe.submitted !== true))
  )
    return null;
  const receipt = matches(stop.binding) ? row(stop.receipt) : {};
  const stoppedMembers = Array.isArray(receipt.members) ? receipt.members : [];
  const cleanup =
    stoppedMembers.length === 1 && row(stoppedMembers[0]).memberId === 'probe'
      ? row(row(stoppedMembers[0]).cleanup)
      : {};
  const owner = row(probe.ownerFailure),
    operation = row(owner.operation);
  const ownerOperation = [
    'provider-read',
    'model-read',
    'integration-read',
    'activation-await',
    'key-connect',
    'credential-delete',
    'credential-activate',
  ].find((v) => v === operation.operation);
  const ownerStage = ['request', 'response', 'body', 'decode'].find((v) => v === operation.stage);
  return {
    sourceKey,
    scope: 'isolated_TEST_selected_model_readiness_probe_not_team_bootstrap' as const,
    authority: 'observation_only' as const,
    bindingMatched: boundRunState,
    selectedModelMatched: boundRunState,
    submitted: probe.submitted,
    retired: probe.retired,
    proofPresent: probe.proof !== null,
    failure,
    classification:
      failure === 'native_execution_failed'
        ? 'readiness_native_terminal_failed'
        : failure === 'native_execution_cancelled'
          ? 'readiness_native_terminal_cancelled'
          : failure === 'provider_free_quota_exhausted'
            ? 'readiness_provider_free_quota_exhausted'
            : failure
              ? 'readiness_owner_not_submitted'
              : 'readiness_result_without_failure',
    // e13's retired native failure record has no provider error type or HTTP status.
    providerFailure: 'not_preserved_in_probe_record' as const,
    // These statuses belong to the local native provider wire, not a model inference response.
    ownerProviderWire:
      failure === 'native_owner_retired' && ownerOperation && ownerStage
        ? {
            operation: ownerOperation,
            stage: ownerStage,
            httpStatus:
              Number.isInteger(operation.status) &&
              Number(operation.status) >= 100 &&
              Number(operation.status) <= 599
                ? (operation.status as number)
                : null,
          }
        : null,
    runState:
      ['starting', 'active', 'stopping', 'stopped', 'cleanup_unknown'].find(
        (v) => v === state.state
      ) ?? null,
    stopState: ['stopped', 'cleanup_unknown'].find((v) => v === receipt.state) ?? null,
    cleanup: {
      scopeClosed: cleanup.scopeClosed === true,
      processRetired: cleanup.processRetired === true,
      descendantsRetired: cleanup.descendantsRetired === true,
    },
  };
}

export async function readReadinessProbeReceipts(
  testRoot: string,
  dataRoot: string,
  selectedModel: string
) {
  assert(
    (path.basename(testRoot).startsWith('TEST-oc-') ||
      /^opencode-local-provider-app-launch-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(
        path.basename(testRoot)
      )) &&
      dataRoot === path.join(testRoot, 'runtime-data')
  );
  const unavailable = () => ({
    observation: 'unavailable' as const,
    candidates: 0,
    unmatchedOrUnavailable: 0,
    truncated: false,
    receipts: [] as NonNullable<ReturnType<typeof projectReadinessProbeReceipt>>[],
  });
  const result = { ...unavailable(), observation: 'read' as 'read' | 'unavailable' };
  try {
    const root = path.join(dataRoot, 'opencode', 'v2', 'execution-probes');
    // Check every ancestor: a canonical leaf must not authorize traversal through a foreign link.
    for (const directory of [
      testRoot,
      dataRoot,
      path.join(dataRoot, 'opencode'),
      path.join(dataRoot, 'opencode', 'v2'),
      root,
    ]) {
      const stat = await lstat(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink() || (await realpath(directory)) !== directory)
        return unavailable();
    }
    const dirs = await opendir(root);
    let visited = 0;
    for await (const entry of dirs) {
      if (++visited > 256) {
        result.truncated = true;
        break;
      }
      if (!/^[a-f0-9]{64}$/.test(entry.name)) continue;
      if (result.candidates === 16) {
        result.truncated = true;
        break;
      }
      result.candidates++;
      const probe = await read(path.join(root, entry.name), 'probe.json');
      const b = binding(probe?.binding);
      // SDK canonicalExecutionJSON sorts object keys. These fixed two fields form the run path.
      const runKey =
        b &&
        createHash('sha256')
          .update(JSON.stringify({ runId: b.runId, teamId: b.teamId }))
          .digest('hex')
          .slice(0, 32);
      const runDir = runKey && path.join(dataRoot, 'opencode', 'v2', 'runs', runKey);
      const runsRoot = path.join(dataRoot, 'opencode', 'v2', 'runs');
      const runParent = await lstat(runsRoot).catch(() => null);
      const safeRunParent =
        runParent?.isDirectory() &&
        !runParent.isSymbolicLink() &&
        (await realpath(runsRoot)) === runsRoot;
      const state = runDir && safeRunParent ? await read(runDir, 'state.json') : null;
      const stop = runDir && safeRunParent ? await read(runDir, 'stop.json') : null;
      const projected = projectReadinessProbeReceipt(entry.name, probe, state, stop, selectedModel);
      if (projected) result.receipts.push(projected);
      else result.unmatchedOrUnavailable++;
    }
    return result;
  } catch {
    return unavailable();
  }
}

export interface LocalProviderOwnerTarget {
  teamId: string;
  runId: string;
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const localTeam = /^opencode-local-provider-(app|unknown|restart)-\d{13}$/;
const ownerStates = ['starting', 'active', 'stopping', 'stopped', 'cleanup_unknown'] as const;

async function canonicalDirectories(directories: string[]): Promise<boolean> {
  try {
    for (const directory of directories) {
      const stat = await lstat(directory);
      if (
        !stat.isDirectory() ||
        stat.isSymbolicLink() ||
        (typeof process.getuid === 'function' && stat.uid !== process.getuid()) ||
        (await realpath(directory)) !== directory
      )
        return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Capture this test's original target, including a failed launch whose lane was retired. */
export async function readLocalProviderOwnerTarget(
  teamsBasePath: string,
  teamId: string
): Promise<LocalProviderOwnerTarget | null> {
  if (!localTeam.test(teamId)) return null;
  const team = path.join(teamsBasePath, teamId);
  if (!(await canonicalDirectories([teamsBasePath, team]))) return null;
  const runtime = path.join(team, '.opencode-runtime');
  const lanes = path.join(runtime, 'lanes');
  const primary = path.join(lanes, 'primary');
  let primaryMissing = false;
  for (const directory of [runtime, lanes, primary]) {
    const stat = await lstat(directory).catch((error: unknown) => {
      if (row(error).code === 'ENOENT') return null;
      throw error;
    });
    if (!stat) {
      primaryMissing = true;
      break;
    }
    if (!(await canonicalDirectories([directory]))) return null;
  }
  if (!primaryMissing) {
    const manifest = await read(primary, 'manifest.json');
    const data = row(manifest?.data);
    return manifest?.schemaVersion === 1 &&
      data.schemaVersion === 1 &&
      data.teamName === teamId &&
      typeof data.activeRunId === 'string' &&
      uuid.test(data.activeRunId)
      ? { teamId, runId: data.activeRunId }
      : null;
  }
  // A failed V2 launch removes its primary lane before afterEach. Read only the
  // exact failed app publication; this is diagnostic identity, never authority.
  const publication = await read(team, 'launch-state.json');
  const members = row(publication?.members);
  return publication?.version === 2 &&
    publication.teamName === teamId &&
    publication.launchPhase === 'finished' &&
    publication.teamLaunchState === 'partial_failure' &&
    typeof publication.publicationRunId === 'string' &&
    uuid.test(publication.publicationRunId) &&
    ['team-lead', 'bob'].every((name) => {
      const member = row(members[name]);
      return (
        member.name === name &&
        member.providerId === 'opencode' &&
        member.laneId === 'primary' &&
        member.launchState === 'failed_to_start' &&
        member.hardFailure === true
      );
    })
    ? { teamId, runId: publication.publicationRunId }
    : null;
}

type OwnerMetadata = {
  control: unknown;
  state: unknown;
  stop: unknown;
  tombstone: unknown;
  failure: unknown;
};

/** These are observations, never sufficient authorization or a successful Stop proof. */
export function projectLocalProviderOwnerReceipt(
  target: LocalProviderOwnerTarget,
  metadata: OwnerMetadata
) {
  const unavailable = (
    observation: 'unavailable' | 'invalid_target' | 'foreign' | 'invalid_metadata'
  ) => ({ authority: 'observation_only' as const, observation });
  if (!localTeam.test(target.teamId) || !uuid.test(target.runId))
    return unavailable('invalid_target');
  if (metadata.control === null) return unavailable('unavailable');
  const control = row(metadata.control),
    original = row(control.binding);
  if (original.teamId !== target.teamId || original.runId !== target.runId)
    return unavailable('foreign');
  if (
    control.schema !== 1 ||
    control.protocol !== 1 ||
    typeof original.ownerId !== 'string' ||
    !uuid.test(original.ownerId) ||
    typeof original.controllerInstanceId !== 'string' ||
    original.controllerInstanceId.length === 0 ||
    original.controllerInstanceId.length > 256
  )
    return unavailable('invalid_metadata');
  const matches = (value: unknown) => {
    const candidate = row(row(value).binding);
    return ['teamId', 'runId', 'ownerId', 'controllerInstanceId'].every(
      (key) => candidate[key] === original[key]
    );
  };
  if (
    [metadata.state, metadata.stop, metadata.tombstone, metadata.failure].some(
      (value) => value !== null && !matches(value)
    )
  )
    return unavailable('foreign');
  const identity = row(control.process),
    state = row(metadata.state),
    stop = row(row(metadata.stop).receipt);
  const failure = row(row(metadata.failure).failure);
  const pid =
    typeof identity.pid === 'number' &&
    Number.isSafeInteger(identity.pid) &&
    identity.pid > 0 &&
    identity.pid <= 0x7fffffff
      ? identity.pid
      : null;
  const startTicks =
    typeof identity.startTicks === 'string' &&
    /^\d{1,30}(?::[1-9]\d{0,19})?$/.test(identity.startTicks)
      ? identity.startTicks
      : null;
  const stopMembers = Array.isArray(stop.members) && stop.members.length <= 32 ? stop.members : [];
  return {
    authority: 'observation_only' as const,
    observation: 'read' as const,
    target: { teamId: target.teamId, runId: target.runId },
    owner: { pid, startTicks },
    runState: ownerStates.find((value) => value === state.state) ?? null,
    stateAvailable: metadata.state !== null,
    tombstoneAvailable: metadata.tombstone !== null,
    stopAvailable: metadata.stop !== null,
    stopState: ['stopped', 'cleanup_unknown'].find((value) => value === stop.state) ?? null,
    cleanup: stopMembers.map((value) => {
      const member = row(value),
        cleanup = row(member.cleanup);
      return {
        member: ['team-lead', 'bob'].find((name) => name === member.memberId) ?? 'unclassified',
        scopeClosed: typeof cleanup.scopeClosed === 'boolean' ? cleanup.scopeClosed : null,
        processRetired: typeof cleanup.processRetired === 'boolean' ? cleanup.processRetired : null,
        descendantsRetired:
          typeof cleanup.descendantsRetired === 'boolean' ? cleanup.descendantsRetired : null,
      };
    }),
    failureAvailable: metadata.failure !== null,
    failureCategory:
      [
        'run_process_unknown',
        'run_process_changed',
        'run_owner_retired',
        'run_owner_stale',
        'run_control_timeout',
        'run_control_disconnected',
        'run_readiness_unknown',
        'run_acquisition_timeout',
        'run_initialization_timeout',
        'execution_child_exited',
        'execution_prepare_timeout',
        'execution_timeout',
        'execution_owner_unknown',
        'cleanup_unknown',
        'http_failure',
        'transport_failure',
        'provider_operation_unknown',
      ].find((value) => value === failure.category) ?? null,
  };
}

/** No directory scan: read five fixed files for the pinned team/run only. */
export async function readLocalProviderOwnerReceipt(
  dataRoot: string,
  target: LocalProviderOwnerTarget
) {
  const empty: OwnerMetadata = {
    control: null,
    state: null,
    stop: null,
    tombstone: null,
    failure: null,
  };
  if (!localTeam.test(target.teamId) || !uuid.test(target.runId))
    return projectLocalProviderOwnerReceipt(target, empty);
  const key = createHash('sha256')
    .update(JSON.stringify({ runId: target.runId, teamId: target.teamId }))
    .digest('hex')
    .slice(0, 32);
  const opencode = path.join(dataRoot, 'opencode'),
    v2 = path.join(opencode, 'v2'),
    runs = path.join(v2, 'runs');
  const directory = path.join(runs, key);
  if (!(await canonicalDirectories([dataRoot, opencode, v2, runs, directory])))
    return projectLocalProviderOwnerReceipt(target, empty);
  const control = await read(directory, 'control.json');
  const initial = projectLocalProviderOwnerReceipt(target, { ...empty, control });
  if (initial.observation !== 'read') return initial;
  const [state, stop, tombstone, failure] = await Promise.all([
    read(directory, 'state.json'),
    read(directory, 'stop.json'),
    read(directory, 'tombstone.json'),
    read(directory, 'owner-failure.json'),
  ]);
  return projectLocalProviderOwnerReceipt(target, { control, state, stop, tombstone, failure });
}
