import { hostTeamRunId, parseHostTeamRunId } from '../contracts/teamRunSelection';
import { hostTeamSelectionKey, parseHostTeamSelectionKey } from '../contracts/teamSelection';

import { captureHostProjectFamily } from './hostProjectBindings';
import { hostProjectProgressOwners } from './hostProjectProvisioningOwner';
import { readHostLaunchConfiguration } from './readHostLaunchConfiguration';

import type { BackendLaunchConfigurationView } from '../contracts/launch';
import type { AgentBackendApi } from '../contracts/operations';
import type { TeamProductReadOrder } from './TeamProductReadOrder';
import type {
  MemberSpawnStatusEntry,
  MemberSpawnStatusesSnapshot,
  TeamProvisioningProgress,
} from '@shared/types/team';

// Local provenance only: no DTO fields, new read token or control authority.
const capturedSnapshots = new WeakMap<MemberSpawnStatusesSnapshot, (teamName: string) => boolean>();
const capturedProgress = new WeakMap<
  TeamProvisioningProgress,
  { snapshot: MemberSpawnStatusesSnapshot; teamName: string; runId: string }
>();

function retainCapturedSnapshot(
  snapshot: MemberSpawnStatusesSnapshot,
  teamName: string | readonly string[],
  assertCurrent: () => void
): MemberSpawnStatusesSnapshot {
  const runId = snapshot.runId;
  capturedSnapshots.set(snapshot, (selectedTeam) => {
    if (
      !(typeof teamName === 'string'
        ? selectedTeam === teamName
        : teamName.includes(selectedTeam)) ||
      snapshot.runId !== runId
    )
      return false;
    try {
      assertCurrent();
      return true;
    } catch {
      return false;
    }
  });
  return snapshot;
}

export function hostMemberSpawnSnapshotCurrentness(
  snapshot: MemberSpawnStatusesSnapshot,
  teamName: string
): boolean | undefined {
  return capturedSnapshots.get(snapshot)?.(teamName);
}

/** Internal Host readers attach only projections of the same already-read configuration. */
export function captureHostProvisioningMemberSnapshot(
  progress: TeamProvisioningProgress,
  snapshot: MemberSpawnStatusesSnapshot,
  assertCurrent: () => void
): TeamProvisioningProgress {
  const teamName = hostTeamSelectionKey(parseHostTeamRunId(progress.runId).handleId);
  const owners = hostProjectProgressOwners(progress);
  if (
    owners === null ||
    (progress.teamName !== teamName && !owners?.includes(progress.teamName)) ||
    snapshot.runId !== progress.runId
  )
    throw new Error('Host progress and member snapshot selections differ');
  capturedProgress.set(progress, {
    snapshot: retainCapturedSnapshot(snapshot, owners ?? teamName, () => {
      assertCurrent();
      if (hostProjectProgressOwners(progress) === null)
        throw new Error('Host project progress changed');
    }),
    teamName: progress.teamName,
    runId: progress.runId,
  });
  return progress;
}

/** Undefined is unregistered; null is a known stale or changed Host observation. */
export function hostProvisioningMemberSnapshot(
  progress: TeamProvisioningProgress
): MemberSpawnStatusesSnapshot | null | undefined {
  const captured = capturedProgress.get(progress);
  if (!captured) return undefined;
  return progress.teamName === captured.teamName &&
    progress.runId === captured.runId &&
    hostMemberSpawnSnapshotCurrentness(captured.snapshot, captured.teamName) === true
    ? captured.snapshot
    : null;
}

const text = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && !value.includes('\0');

/** Current Host launch observations only; no process, heartbeat or control authority is inferred. */
export function projectHostMemberSpawnStatuses(
  handleId: string,
  view: BackendLaunchConfigurationView
): MemberSpawnStatusesSnapshot {
  const { launch, members } = view;
  if (
    !Array.isArray(members) ||
    !Array.isArray(launch.members) ||
    members.length < 1 ||
    members.length > 256 ||
    launch.expected !== members.length ||
    launch.members.length !== members.length ||
    new Set(members.map((member) => member.memberId)).size !== members.length ||
    new Set(members.map((member) => member.label)).size !== members.length ||
    new Set(launch.members.map((member) => member.memberId)).size !== members.length ||
    members.filter((member) => member.role === 'lead').length !== 1 ||
    members.some(
      (member) =>
        !text(member.memberId) || !text(member.label) || !['lead', 'member'].includes(member.role)
    )
  )
    throw new Error('Invalid Host launch roster');
  const observedAt = launch.observedAtMs;
  if (
    !Number.isSafeInteger(observedAt) ||
    Number(observedAt) < 0 ||
    Number(observedAt) > 8_640_000_000_000_000 ||
    (typeof launch.startedAtMs === 'number' && Number(observedAt) < launch.startedAtMs)
  )
    throw new Error('Host launch observation timestamp is unavailable');
  const updatedAt = new Date(Number(observedAt)).toISOString();
  const configured = new Map(members.map((member) => [member.memberId, member]));
  for (const member of launch.members) {
    if (
      !configured.has(member.memberId) ||
      !text(member.attemptId) ||
      !text(member.reason) ||
      (member.generation !== null && !text(member.generation)) ||
      [member.nativeReady, member.usable, member.controlAvailable, member.noAllocation].some(
        (value) => typeof value !== 'boolean'
      ) ||
      ![
        'not-started',
        'pending-bootstrap',
        'pending-human',
        'ready',
        'failed',
        'unknown',
        'skipped',
      ].includes(member.status) ||
      (member.usable && member.status !== 'ready') ||
      (member.status === 'ready' &&
        (!member.usable || !member.nativeReady || member.noAllocation || !member.generation))
    )
      throw new Error('Invalid Host member readiness');
  }
  const ready = launch.members.filter((member) => member.usable).length;
  const allReady =
    ready > 0 &&
    launch.members.every((member) => member.status === 'skipped' || member.status === 'ready');
  if (
    !['ready', 'pending', 'partial', 'failed'].includes(launch.status) ||
    launch.ready !== ready ||
    (launch.status === 'ready') !== allReady
  )
    throw new Error('Invalid Host aggregate readiness');
  const teammates = members.filter((member) => member.role === 'member');
  // A partial failure or uncertain close remains visible; only a complete explicitly stopped
  // team projects offline. This is presentation, never permission to retry or allocate.
  const stoppedTeam =
    ready === 0 &&
    launch.members.every(
      (member) =>
        member.status === 'skipped' ||
        (member.status === 'failed' &&
          member.reason === 'explicit-stop' &&
          !member.noAllocation &&
          member.generation !== null &&
          !member.nativeReady &&
          !member.usable &&
          !member.controlAvailable)
    );
  const statuses = Object.fromEntries(
    launch.members
      .filter((member) => configured.get(member.memberId)!.role === 'member')
      .map((member): [string, MemberSpawnStatusEntry] => {
        const base = { updatedAt, bootstrapConfirmed: false };
        let entry: MemberSpawnStatusEntry;
        switch (member.status) {
          case 'ready':
            entry = {
              updatedAt,
              status: 'online',
              launchState: 'confirmed_alive',
              bootstrapConfirmed: true,
            };
            break;
          case 'pending-human':
            entry = { ...base, status: 'waiting', launchState: 'runtime_pending_permission' };
            break;
          case 'failed':
            if (stoppedTeam) {
              entry = { ...base, status: 'offline', launchState: 'stopped' };
              break;
            }
            entry = {
              ...base,
              status: 'error',
              launchState: 'failed_to_start',
              hostFailedMemberRetry: {
                runId: hostTeamRunId(handleId, launch.launchId, launch.rosterRevision),
                memberId: member.memberId,
                generation: member.generation,
                attemptId: member.attemptId,
                noAllocation: member.noAllocation,
              },
              error: member.reason,
              hardFailureReason: member.reason,
            };
            break;
          case 'skipped':
            entry = {
              ...base,
              status: 'skipped',
              launchState: 'skipped_for_launch',
              skippedForLaunch: true,
              skipReason: member.reason,
            };
            break;
          case 'unknown':
            entry = {
              ...base,
              status: 'waiting',
              launchState: 'runtime_pending_bootstrap',
              runtimeDiagnostic: `Runtime observation unavailable: ${member.reason}`,
              runtimeDiagnosticSeverity: 'warning',
            };
            break;
          default:
            entry = {
              ...base,
              status: member.status === 'not-started' ? 'waiting' : 'spawning',
              launchState: 'runtime_pending_bootstrap',
            };
        }
        const selected = configured.get(member.memberId)!.selected;
        const runtimeModel =
          selected?.provider === 'opencode' ? selected.qualifiedModel : selected?.model;
        if (member.generation !== null && !member.noAllocation && runtimeModel !== undefined)
          entry.runtimeModel = runtimeModel;
        return [configured.get(member.memberId)!.label, entry];
      })
  );
  return {
    statuses,
    runId: hostTeamRunId(handleId, launch.launchId, launch.rosterRevision),
    expectedMembers: teammates.map((member) => member.label),
    updatedAt,
  };
}

/** Existing Team subscribers supply cadence; this adapter performs one captured read. */
export function createHostMemberSpawnStatuses(
  backend: AgentBackendApi,
  captureScope: () => () => boolean,
  readOrder: TeamProductReadOrder
) {
  const reads = new Map<string, number>();
  let sequence = 0;
  return async (key: string): Promise<MemberSpawnStatusesSnapshot> => {
    const handleId = parseHostTeamSelectionKey(key);
    const check = captureScope(),
      request = ++sequence;
    reads.set(handleId, request);
    const current = () => {
      if (!check()) throw new Error('Team context changed');
      if (reads.get(handleId) !== request) throw new Error('Stale Host member spawn read');
    };
    try {
      readOrder.capture(check);
      const snapshot = await backend.getConnections();
      current();
      if (snapshot.state !== 'ready') throw new Error('Host teams unavailable');
      const family = captureHostProjectFamily(snapshot, key);
      const sources: {
        handleId: string;
        value: BackendLaunchConfigurationView | null;
        fence: () => void;
      }[] = [];
      for (const target of family.targets) {
        const fence = readOrder.launchReadFence(target.handle.handleId);
        const value = await readHostLaunchConfiguration(backend, target.handle);
        current();
        fence();
        sources.push({ handleId: target.handle.handleId, value, fence });
      }
      if (family.children.length || family.logical.projectContextMode === 'per_project') {
        const latest = await backend.getConnections();
        current();
        family.assertSame(latest);
      }
      for (const source of sources) source.fence();
      const existing = sources
        .filter((source) => source.value)
        .sort((a, b) => (b.value!.launch.startedAtMs ?? -1) - (a.value!.launch.startedAtMs ?? -1));
      if (
        existing.length > 1 &&
        (existing[0].value!.launch.startedAtMs ?? -1) ===
          (existing[1].value!.launch.startedAtMs ?? -1)
      )
        throw new Error('Ambiguous project launch');
      const selected = existing[0],
        configuration = selected?.value;
      if (!configuration) return { statuses: {}, runId: null };
      return retainCapturedSnapshot(
        projectHostMemberSpawnStatuses(selected.handleId, configuration),
        [key, hostTeamSelectionKey(selected.handleId)],
        () => {
          if (!check()) throw new Error('Team context changed');
          for (const source of sources) source.fence();
        }
      );
    } finally {
      if (reads.get(handleId) === request) reads.delete(handleId);
    }
  };
}
