import { TeamOwnerError } from '../team/contracts.js';
import { FileTeamRuntimeBindings } from '../adapters/team/FileTeamRuntimeBindings.js';
import { digest } from '../team/identity.js';
import { replaceRosterPayloadSchema, replaceRosterSchema } from '../team/rosterSchema.js';
import { liveRosterCaptureViewSchema } from '../team/rosterContracts.js';
import {
  isCurrentCapturedLiveRosterReceipt,
  parseLiveRosterPrivateInput,
  parseLiveRosterResponse,
} from '../team/liveRosterMembership.js';
import { runtimeDigest } from '../runtime/identity.js';
import {
  captureReadinessPreparation,
  originalReadinessSubset,
} from '../adapters/providers/OpenCodeReadinessOrigin.js';
import { capturedMcpSourceCurrent } from '../mcp-catalog/capturedSource.js';
import { captureLiveRosterMember, liveRosterTargetTeam } from './captureLiveRosterMember.js';
import type { captureTeamAccountRead } from './captureTeamAccountRead.js';
import { createLiveRosterFlight, held, runId, liveRosterLaunchAdmits } from './createLiveRosterFlight.js';
import { admitLeadSettingsRestart, executeLeadSettingsRestart } from './executeLeadSettingsRestart.js';
import { assertCapturedRosterCurrent } from './teamRoster.js';
import {
  createMemberObservation,
  qualifyMemberObservation,
  readMemberProfilePairs,
} from './createMemberEntry.js';
import { sameProfileDigestPair } from '../management/commandIdentity.js';
import { runtimeCaptureSourceSchema } from './runtimeCaptureSource.js';
import { createLiveRosterCleanup } from './transitionRuntimeMember.js';
import { settleColdLiveRosterUpdate, settleUncontinuedLiveRoster } from './settleUncontinuedLiveRoster.js';
import {
  attachMemberModelReadiness,
  prepareTeamModelReadiness,
  assertMemberModelReadinessFileHandoffsAvailable,
  assertPreparedMemberModelReadiness,
  installMemberModelReadinessFileKey,
  settleMemberModelReadinessFileHandoff,
} from './prepareTeamModelReadiness.js';
import type { PreparedModelReadinessReference } from './prepareTeamModelReadiness.js';
import { envelopeSchema } from './teamHostEnvelope.js';
import { boundaryCheck, withPhysicalChecks } from '../adapters/fs/ownerBoundaryCheck.js';
import type { BoundaryCheck } from '../adapters/fs/ownerBoundaryCheck.js';
import { z } from 'zod';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamMember, TeamOwnerErrorCode } from '../team/contracts.js';
import type {
  TeamLiveRosterMembership,
  LiveRosterOriginal,
  LiveRosterPrivateInput,
  LiveRosterResponse,
  LiveRosterReceipt,
} from '../team/liveRosterMembership.js';
import type { ExpectedLaunchMember } from '../team-launch/contracts.js';
import type {
  createLiveRosterLaunch,
  LiveLaunchIntent,
} from '../team-launch/liveRosterMembership.js';
import type { LocalModelReadinessPreparation } from '../management/commandRecords.js';
import type { HostedTeam, MemberEntry } from './MemberEntry.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';
import type {
  PreparedRuntimeRecipeTemplates,
  PrepareRuntimeRecipeTemplates,
} from './PreparedRuntimeRecipeTemplates.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { RetainedNativeLaunch } from './createRuntimeNativeMemberCreation.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import type { HostWindowsLaunch } from '../owned-process/HostWindowsLaunch.js';
import { reportUnexpectedHostHold } from './reportUnexpectedHostHold.js';

export interface LiveRosterOperation {
  teamId: string;
  method: 'team.roster.replace' | 'team.roster.lookup';
  commandId: string;
  payload: unknown;
  binding: z.infer<typeof envelopeSchema>['binding'];
  conversation: LiveRosterPrivateInput;
  localModelReadinessOrigin?: LocalModelReadinessPreparation;
}
export interface LiveRosterExecutionOptions {
  profile: TeamHostProfile;
  sources?: RuntimeRecipeSources;
  retainedWindowsLaunch?: HostWindowsLaunch;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  prepareTemplates?: PrepareRuntimeRecipeTemplates;
  teams: ReadonlyMap<string, HostedTeam>;
  capturedTeams: ReadonlyMap<string, HostedTeam>;
  retainedLaunches: ReadonlyMap<string, RetainedNativeLaunch>;
  entries: Map<string, MemberEntry>;
  runtime: RuntimeOwner;
  hostIncarnation: string;
  admittedAt?: number;
  excludeOpening?: Promise<unknown>;
  modelReadiness?: TeamProbeManagement & ReadinessManagement;
  assertCurrent(teamId: string): void;
  assertRosterEditable(teamId: string, members: readonly TeamMember[]): void;
  trackOpening<T>(pending: Promise<T>): Promise<T>;
  onProgress(): void;
}

type Captured = Awaited<ReturnType<typeof captureLiveRosterMember>>;
type Launch = ReturnType<typeof createLiveRosterLaunch>;
export interface LiveRosterTarget {
  entry: MemberEntry;
  binding: MemberEntry['binding'];
  retained: RetainedNativeLaunch;
  expected: ExpectedLaunchMember;
  claimed: boolean;
  provider: MemberEntry['provider'];
  endpoint: MemberEntry['endpoint'];
}
export interface LiveRosterFlight {
  input: LiveRosterOperation;
  requestDigest: string;
  bindingDigest: string;
  team: HostedTeam;
  retained: RetainedNativeLaunch;
  lead?: MemberEntry;
  withTeamRead?: ReturnType<typeof captureTeamAccountRead>;
  owner: TeamLiveRosterMembership;
  original: LiveRosterOriginal;
  receipt: LiveRosterReceipt;
  launch: Launch;
  targets: LiveRosterTarget[];
  intent: LiveLaunchIntent;
  cutoff: number;
  continuation: boolean;
  settling?: boolean;
  openingInvoked: boolean;
  /** The interrupted capture may still own a process, worktree or artifact. */
  unsettled?: boolean;
  captured?: Captured;
  entry?: MemberEntry;
  probe?: { commandId: string; context: string };
  prepared?: PreparedModelReadinessReference;
  closed: Map<string, Promise<boolean>>;
  readinessCleanup: Map<string, Promise<void>>;
}
// A retained receipt never recreates this first-call authority, in this Host or a replacement Host.
const flights = new WeakMap<RuntimeOwner, Map<string, LiveRosterFlight>>();
const equal = (a: unknown, b: unknown) => runtimeDigest(a ?? null) === runtimeDigest(b ?? null);
const key = (teamId: string, commandId: string) => runtimeDigest({ teamId, commandId });
const code = (error: unknown): TeamOwnerErrorCode =>
  error instanceof TeamOwnerError ? error.code : 'hold';
// A capture or a continuation is one operation (simple-owner-checks-plan.md): its nested ports reuse
// these verdicts, `closing` before each effect checks physically and `end` makes later calls physical.
function flightOperation(physicalCurrent: () => void, physicalOriginal: () => void, cutoff: () => number) {
  const checks: BoundaryCheck[] = [];
  const check = (physical: () => void, inMemory?: () => void) =>
    checks[checks.push(boundaryCheck(physical, inMemory)) - 1]!;
  const current = check(physicalCurrent, () => { if (Date.now() >= cutoff()) held(); });
  const original = check(physicalOriginal);
  const end = () => checks.forEach((row) => row.end());
  // The closing check rereads the flight and the captured recipe and proofs, as every check did before.
  return { check, current, original, end, closing: () => withPhysicalChecks(() => { current(); original(); }) };
}
type FlightOperation = ReturnType<typeof flightOperation>;

const { targetEntries, retireTargetReadiness, closeOriginalTargets, hold, rejectReleased } =
  createLiveRosterCleanup({
    assertFlight,
    equal,
    code,
    held,
    readMemberProfilePairs,
    sameProfileDigestPair,
  });

function assertFlight(
  options: LiveRosterExecutionOptions,
  flight: LiveRosterFlight,
  fresh = false,
  checkCapture = true
): void {
  const captured = fresh && checkCapture ? flight.captured : undefined;
  if (captured) {
    // This private capture starts with this same flight's nonrecursive guard.
    // That boundary remains outside its source/material checks and Runtime stays outside Team.
    captured.assertCurrent();
    return;
  }
  const assertTeam = () => {
    flight.owner.withOriginal(flight.original, () => {});
    if (fresh) {
      if (
        Date.now() >= flight.cutoff ||
        !flight.lead ||
        options.capturedTeams.get(flight.input.teamId) !== flight.retained.team ||
        !capturedMcpSourceCurrent(flight.lead.profile)
      )
        return held();
      flight.team.owner.assertExecutionAllowed(options.profile.principalId);
    }
  };
  if (fresh && flight.withTeamRead) flight.withTeamRead(assertTeam);
  else assertTeam();
  // The original Runtime fence and recursive captured-source check never borrow this Team lock.
  if (fresh) {
    const observed = options.runtime.readCapturedSession(flight.lead!.binding);
    if (
      !observed.attached ||
      observed.record?.phase !== 'allocated' ||
      observed.record.custody !== 'owned' ||
      observed.record.sealed
    )
      return held();
    if (checkCapture) flight.captured?.assertCurrent();
  }
}

export function selectedLiveLead(
  options: LiveRosterExecutionOptions,
  team: HostedTeam,
  openCodeLead: () => undefined = held
): { retained: RetainedNativeLaunch; lead: MemberEntry } | undefined {
  const current = options.capturedTeams.get(team.definition.binding.teamId);
  if (!current || current.owner !== team.owner) return undefined;
  const retained = options.retainedLaunches.get(
    runtimeDigest({ teamId: team.definition.binding.teamId, launchId: runId(current) })
  );
  if (!retained || retained.team !== current) return held();
  const lead = retained.entries.find(
    (entry) =>
      entry.team.owner === team.owner &&
      entry.binding.runId === runId(current) &&
      current.definition.members.some(
        (member) => member.memberId === entry.binding.memberId && member.role === 'lead'
      )
  );
  if (!lead) return held();
  const observed = options.runtime.readCapturedSession(lead.binding);
  if (
    !observed.attached ||
    observed.record?.phase !== 'allocated' ||
    observed.record.custody !== 'owned' ||
    observed.record.sealed
  )
    return undefined;
  if (lead.profile.provider === 'opencode') return openCodeLead(); // Original alive OpenCode-led edit refusal.
  assertCapturedRosterCurrent(current);
  return { retained, lead };
}

async function prepareModel(
  options: LiveRosterExecutionOptions,
  flight: LiveRosterFlight,
  input: LiveRosterOperation,
  op: FlightOperation
): Promise<void> {
  const captured = flight.captured!;
  if (captured.profile.provider !== 'opencode') {
    if (input.localModelReadinessOrigin !== undefined) return held();
    return;
  }
  const management = options.modelReadiness,
    origin = input.localModelReadinessOrigin;
  if (!management || !origin) return held();
  const commandId = `live-model-${runtimeDigest({ commandId: input.commandId, capture: captured.view.captureDigest })}`;
  const context = runtimeDigest({
    team: flight.team.definition.binding,
    commandId: input.commandId,
    capture: captured.view.captureDigest,
  });
  const prepared = captureReadinessPreparation(origin, {
    kind: 'team',
    owner: flight.input.binding.owner,
    contextId: origin.origin.contextId,
    commandId: flight.input.commandId,
    selection: {
      handleId: flight.input.binding.handleId,
      scope: flight.input.binding.scope,
      payload: flight.input.payload,
      liveRosterCapture: captured.view,
    },
    workspaces: [captured.profile.cwd],
    targets: [
      { workspace: captured.profile.cwd, providerId: captured.profile.nativeOptions.providerId },
    ],
    anchorCommandId: commandId,
    original: management.probes.readPreparation(commandId),
    admittedAt: Date.now(),
  });
  prepared.anchor.expiresAt = Math.min(prepared.anchor.expiresAt, flight.cutoff);
  const subset = originalReadinessSubset(
    prepared.origin,
    captured.profile.cwd,
    captured.profile.nativeOptions.providerId
  );
  const cutoff = Math.min(flight.cutoff, prepared.anchor.expiresAt);
  const current = () => {
    try {
      op.current();
      return Date.now() < cutoff;
    } catch {
      return false;
    }
  };
  op.original();
  const launcherSource = captured.launcherSource;
  launcherSource.assertCurrent();
  // Publish the exact group identity in this first flight before its original ModelProbeOwner call.
  flight.probe = { commandId, context };
  flight.prepared = await prepareTeamModelReadiness({
    management,
    profile: captured.profile,
    commandId,
    context,
    cutoff,
    launcherSource,
    scope: {
      schemaVersion: 1,
      kind: 'team',
      teamBindingDigest: runtimeDigest(flight.team.definition.binding),
      actionDigest: runtimeDigest({ commandId: flight.input.commandId, context }),
      // The digest input is the canonical payload and the capture as the owner stores them, so it
      // does not depend on the key order of Main's wire payload or of the in-memory capture view.
      selectionDigest: runtimeDigest({
        payload: replaceRosterPayloadSchema.parse(flight.input.payload),
        capture: liveRosterCaptureViewSchema.parse(captured.view),
      }),
      sourceRevision: captured.view.captureDigest,
      rosterRevision: flight.receipt.liveMembership.input.expectedRevision,
      workspace: captured.profile.cwd,
      cutoff,
      destinationKeys: [
        runtimeDigest({ launchId: flight.intent.launchId, memberId: captured.profile.memberId }),
      ],
    },
    prepared: { anchor: prepared.anchor, origin: subset },
    isCurrent: current,
  });
  op.current();
}

async function continueFirst(
  options: LiveRosterExecutionOptions,
  flight: LiveRosterFlight,
  input: LiveRosterOperation
): Promise<LiveRosterResponse> {
  let op: FlightOperation | undefined;
  try {
    const captured = flight.captured;
    if (
      !captured ||
      input.conversation.phase !== 'continue' ||
      input.conversation.captureDigest !== captured.view.captureDigest
    )
      return held();
    flight.cutoff = Math.min(flight.cutoff, Date.now() + input.conversation.remainingMs);
    op = flightOperation(() => assertFlight(options, flight, true), captured.assertOriginal, () => flight.cutoff);
    const { current, original, closing } = op;
    closing();
    flight.owner.preparing(flight.original, captured.view.captureDigest);
    // Freeze original target cleanup before admitting the new proof for this same run/member.
    const cleanup = flight.targets
      .filter((target) => target.entry.profile.provider === 'opencode')
      .map((target) => retireTargetReadiness(options, flight, target));
    if (
      cleanup.length &&
      (await Promise.allSettled(cleanup)).some((result) => result.status === 'rejected')
    )
      return hold(flight);
    current();
    // Readiness precedes target publication/claim/endpoint. It never reuses the lead's proof or cwd.
    await prepareModel(options, flight, input, op);
    await closeOriginalTargets(options, flight);
    current();
    const targetTeam = liveRosterTargetTeam(
      flight.retained.team,
      captured,
      flight.receipt.revision
    );
    const owner = targetTeam.owner;
    // Inside this operation the Team original is read physically once (and again after a refusal,
    // an own write or in a physical scope); later reads return a copy of that read.
    let read: { value: ReturnType<FileTeamRuntimeBindings['profileOriginal']> } | undefined;
    const readCheck = op.check(() => {
      original();
      if (targetTeam.owner !== owner) return held();
      read = { value: owner.withLaunchAuthority(options.profile.principalId, 'read', (_revision, team) =>
        new FileTeamRuntimeBindings(team).profileOriginal(captured.selection.delivery)) };
    }, () => { original(); if (targetTeam.owner !== owner || !read) held(); });
    const readOriginal = () => { readCheck(); return structuredClone(read!.value); };
    const observation = createMemberObservation({
      ownerId: options.profile.owner.ownerId,
      team: targetTeam,
      baseProfile: captured.profile,
      assertOriginal: original,
      readOriginal,
      captureFingerprintIdentity: options.captureFingerprintIdentity,
    });
    const entry = await qualifyMemberObservation({
      observation,
      baseProfile: captured.profile,
      identity: captured.identity,
      preparedBaseIdentity: captured.profileIdentity,
      assertStableOriginal: original,
      assertPreparationCurrent: current,
      readOriginal,
    });
    closing();
    const published = flight.owner.publishTarget(flight.original, captured.selection);
    flight.launch.publish(flight.original.commandId, published.revision);
    targetTeam.configurationRevision = published.revision;
    const selectedOriginal = entry.readProfileOriginal().selection;
    if (!selectedOriginal) return held();
    entry.selection = selectedOriginal;
    readMemberProfilePairs(entry);
    entry.liveRosterCapture = structuredClone(captured.capture);
    entry.readProcessOrigin = captured.readProcessOrigin;
    flight.entry = entry;
    if (options.entries.has(runtimeDigest(entry.binding))) return held();
    // Only the selected wrapper changes in the array already closed over by the original launch.
    options.entries.set(runtimeDigest(entry.binding), entry);
    const previous = flight.retained.entries.findIndex(
      (row) => row.profile.memberId === entry.profile.memberId
    );
    if (previous < 0) flight.retained.entries.push(entry);
    else flight.retained.entries[previous] = entry;
    assertMemberModelReadinessFileHandoffsAvailable([entry]);
    if (captured.profile.provider === 'opencode') {
      if (!flight.prepared || !options.modelReadiness) return held();
      assertPreparedMemberModelReadiness({
        management: options.modelReadiness,
        profile: captured.profile,
        prepared: flight.prepared,
        isCurrent: () => {
          try {
            current();
            return true;
          } catch {
            return false;
          }
        },
      });
      attachMemberModelReadiness({
        launch: flight.retained.launch,
        entry,
        reference: flight.prepared.reference,
        commandId: flight.input.commandId,
        actorDigest: runtimeDigest({
          principalId: flight.original.principalId,
          revision: flight.original.authorityRevision,
        }),
        inputDigest: flight.requestDigest,
        cutoff: flight.cutoff,
        authorized: (callback) => flight.owner.withOriginal(flight.original, callback),
      });
    }
    closing();
    const pairs = readMemberProfilePairs(entry);
    const attempt = flight.prepared?.fileKey
      ? flight.retained.launch.readModelReadiness({
          binding: entry.binding,
          configRevision: entry.profile.configRevision,
          configurationDigest: pairs.configurationDigest,
          ...(pairs.configurationIdentity
            ? { configurationIdentity: pairs.configurationIdentity }
            : {}),
        }).attempt
      : undefined;
    const handoff =
      flight.prepared?.fileKey && attempt
        ? installMemberModelReadinessFileKey({
            launch: flight.retained.launch,
            entry,
            prepared: flight.prepared,
            expectedAttemptId: attempt.attemptId,
            hostIncarnation: options.hostIncarnation,
            assertCurrent: closing,
          })
        : undefined;
    let opening: ReturnType<typeof flight.retained.launch.startMember>;
    try {
      flight.openingInvoked = true;
      opening = flight.retained.launch.startMember(
        entry.profile.memberId,
        closing,
        flight.input.commandId
      );
    } finally {
      settleMemberModelReadinessFileHandoff({
        launch: flight.retained.launch,
        entry,
        handoff,
        hostIncarnation: options.hostIncarnation,
        assertCurrent: closing,
      });
    }
    if (!opening) return held();
    await opening;
    closing();
    const observed = options.runtime.readCapturedSession(entry.binding),
      summary = flight.retained.launch.read();
    const selected = summary.members.find((row) => row.memberId === entry.profile.memberId);
    if (
      !observed.attached ||
      observed.record?.phase !== 'allocated' ||
      observed.record.custody !== 'owned' ||
      observed.record.sealed ||
      !selected ||
      !equal(selected.binding, entry.binding) ||
      selected.attempt.status !== 'ready' ||
      !selected.attempt.nativeReady ||
      !selected.attempt.contextApplied ||
      !selected.attempt.usable
    )
      return held();
    const result = flight.owner.complete(flight.original);
    options.onProgress();
    return result;
  } catch (error) {
    return rejectReleased(options, flight, error);
  } finally {
    op?.end();
    delete flight.prepared;
  }
}

async function captureFirst(
  options: LiveRosterExecutionOptions,
  flight: LiveRosterFlight
): Promise<LiveRosterResponse> {
  const op = flightOperation(() => assertFlight(options, flight, true, false), flight.original.assertCurrent,
    () => flight.cutoff);
  try {
    if (flight.intent.kind === 'remove') {
      await closeOriginalTargets(options, flight);
      assertFlight(options, flight);
      const published = flight.owner.publishTarget(flight.original);
      flight.launch.publish(flight.original.commandId, published.revision);
      // Keep the exact removed wrapper for the original lifecycle/offline custody walk.
      const result = flight.owner.complete(flight.original);
      options.onProgress();
      return result;
    }
    assertFlight(options, flight, true);
    const previousEntry = flight.targets.find((row) =>
      equal(row.expected, flight.intent.previous)
    )?.entry;
    const previousCapture =
      previousEntry?.team.capture === undefined
        ? undefined
        : runtimeCaptureSourceSchema.parse(previousEntry.team.capture);
    const previousPlan = previousCapture?.worktrees?.find((row) =>
      row.memberIds.includes(flight.intent.memberId)
    );
    const previousWorktree =
      previousEntry?.liveRosterCapture?.worktree?.binding ??
      previousCapture?.worktreeBindings?.find((row) => row.slotId === previousPlan?.plan.slotId);
    const delta = flight.receipt.liveMembership.delta;
    if (delta.kind === 'remove' || !delta.after) return held();
    flight.captured = await captureLiveRosterMember({
      profile: options.profile,
      team: flight.retained.team,
      ...(options.retainedWindowsLaunch
        ? { retainedWindowsLaunch: options.retainedWindowsLaunch }
        : {}),
      captureFingerprintIdentity: options.captureFingerprintIdentity,
      ...(options.prepareTemplates ? { prepareTemplates: options.prepareTemplates } : {}),
      ...(options.captureTemplates ? { captureTemplates: options.captureTemplates } : {}),
      lead: flight.lead!,
      captureRuntimeTransport: reference => options.modelReadiness?.captureRuntimeTransport?.(reference),
      ...(options.sources ? { sources: options.sources } : {}),
      original: flight.receipt,
      intent: flight.intent,
      launch: flight.launch,
      ...(previousWorktree ? { previousWorktree } : {}),
      unsettled: (value) => { flight.unsettled = value; },
      assertCurrent: op.current,
      assertOriginal: op.original,
      withAuthority: (callback) => flight.owner.withOriginal(flight.original, callback),
    });
    withPhysicalChecks(() => assertFlight(options, flight, true)); // The closing check.
    flight.owner.captured(flight.original, flight.captured.view);
    return parseLiveRosterResponse({ ok: true, liveRosterCapture: flight.captured.view });
  } catch (error) {
    // An Add or Remove capture failure otherwise holds silently; name its error class.
    if (flight.intent.kind !== 'update') reportUnexpectedHostHold('liveRoster.capture', error);
    // The current member still runs with its saved settings, so a finite refusal keeps them.
    return flight.intent.kind === 'update' ? rejectReleased(options, flight, error) : hold(flight);
  } finally {
    op.end();
  }
}

/**
 * What a running team does with this add/remove, decided without writing anything: `admit` when it takes the change
 * in place, `stop-required` when only a stop applies it (OpenCode-led, a change the live path does not support, no
 * live lead, a full launch history) and `hold` for anything that passes with time or cannot be told.
 */
export function liveRosterAdmission(
  options: LiveRosterExecutionOptions,
  input: { teamId: string; commandId: string; payload: unknown; remainingMs: number }
): 'admit' | 'stop-required' | 'hold' | 'lead-busy' {
  try {
    options.assertCurrent(input.teamId);
    const team = options.teams.get(input.teamId) ?? options.capturedTeams.get(input.teamId);
    if (!team) return 'hold';
    const original = replaceRosterSchema.parse({
      ...replaceRosterPayloadSchema.parse(input.payload),
      commandId: input.commandId,
    });
    const membership = team.owner.nativeRoster.liveMembership();
    if (original.memberSettingsRelaunch?.targetKind === 'lead') {
      // The lead's own preview checks rights and unsettled membership; undelivered messages do not stop it.
      if (team.owner.nativeRoster.pendingLeadRuntime()) return 'hold';
      const live = selectedLiveLead(options, team, () => undefined);
      const admitted = live ? admitLeadSettingsRestart(options, team, live, original, Date.now() + input.remainingMs) : 'stop-required';
      return typeof admitted === 'string' ? admitted : 'admit';
    }
    const preview = membership.preview(options.profile.principalId, original);
    if (!preview) return 'stop-required'; // Only exactly one add or remove runs live.
    membership.assertAdmissible(options.profile.principalId); // Pending work passes with time.
    let openCodeLed = false;
    const selected = selectedLiveLead(options, team, () => {
      openCodeLed = true;
      return undefined;
    });
    if (openCodeLed) return 'stop-required';
    const targets = targetEntries(options, team, preview.delta.targetId);
    const retainedRemove = preview.delta.kind === 'remove' && targets.length > 0;
    if (!selected && !retainedRemove) return 'stop-required'; // No live lead to take it.
    const actual = selected ?? { retained: targets[0]!.retained };
    const launch = liveRosterLaunchAdmits(options, actual.retained, preview, Date.now() + input.remainingMs);
    return launch === 'ok' ? 'admit' : launch === 'full' ? 'stop-required' : 'hold';
  } catch {
    return 'hold';
  }
}

/** One original full-roster action, with a private first-call capture/continuation and read-only recovery. */
export async function executeLiveRosterMembership(
  options: LiveRosterExecutionOptions,
  supplied: LiveRosterOperation
): Promise<LiveRosterResponse> {
  const admittedAt = options.admittedAt ?? Date.now();
  const input = structuredClone(supplied);
  // Read binds the same original replacement, inside the existing closed lookup envelope.
  const originalPayload =
    input.method === 'team.roster.lookup'
      ? z.object({ expected: z.unknown() }).strict().parse(input.payload).expected
      : input.payload;
  const payload = replaceRosterPayloadSchema.parse(originalPayload);
  const original = replaceRosterSchema.parse({ ...payload, commandId: input.commandId });
  envelopeSchema.parse({
    commandId: input.commandId,
    binding: input.binding,
    payload: input.payload,
  });
  input.conversation = parseLiveRosterPrivateInput(
    input.method,
    input.conversation,
    input.localModelReadinessOrigin
  );
  input.payload = originalPayload;
  options.assertCurrent(input.teamId);
  const team = options.teams.get(input.teamId) ?? options.capturedTeams.get(input.teamId);
  if (
    !team ||
    input.binding.scope.teamId !== input.teamId ||
    !equal(input.binding.scope, team.definition.scope)
  )
    return held();
  const owner = team.owner.nativeRoster.liveMembership(),
    requestDigest = digest({ commandId: input.commandId, payload: input.payload });
  if (['read', 'capture'].includes(input.conversation.phase))
    settleColdLiveRosterUpdate(options, team, owner);
  const known = owner.lookup(options.profile.principalId, original, requestDigest);
  const flightKey = key(input.teamId, input.commandId),
    byCommand = flights.get(options.runtime);
  const flight = byCommand?.get(flightKey);
  if (
    flight &&
    (flight.requestDigest !== requestDigest ||
      flight.bindingDigest !== runtimeDigest(input.binding) ||
      flight.original.hostIncarnation !== options.hostIncarnation)
  )
    throw new TeamOwnerError('conflict');
  if (input.conversation.phase === 'settle') {
    if (!known) return held();
    return settleUncontinuedLiveRoster(options, input, team, owner, flight);
  }
  if (input.conversation.phase === 'read') {
    if (flight?.captured && !flight.continuation) {
      assertFlight(options, flight);
      const receipt = owner.original(flight.original);
      if (!isCurrentCapturedLiveRosterReceipt(receipt, flight.captured.view))
        return known ?? held();
      return parseLiveRosterResponse({
        ok: true,
        liveRosterCapture: flight.captured.view,
      });
    }
    if (original.memberSettingsRelaunch && known?.ok && 'value' in known) {
      const receipt = team.connection.lookupRoster(input.commandId, payload);
      if (!receipt || receipt.revision !== known.value.revision) return held();
      return parseLiveRosterResponse({ ok: true, value: receipt });
    }
    return known ?? { ok: false, code: 'hold', outcome: 'unknown' };
  }
  if (input.conversation.phase === 'continue') {
    if (
      !known ||
      !flight ||
      flight.continuation ||
      flight.settling ||
      !flight.captured ||
      input.conversation.captureDigest !== flight.captured.view.captureDigest
    )
      return known ?? { ok: false, code: 'hold', outcome: 'unknown' };
    flight.continuation = true; // First original callback only; no later retry/cold admission.
    return options.trackOpening(
      Promise.resolve().then(() => continueFirst(options, flight, input))
    );
  }
  if (known) return known;
  // A live member's settings editor restarts that member even for role/workflow, which its context
  // captured at start; authored publication would save them without a restart.
  const restartLead =
    original.memberSettingsRelaunch?.targetKind === 'member'
      ? selectedLiveLead(options, team, () => undefined)
      : undefined;
  const update = restartLead && owner.preview(options.profile.principalId, original);
  if (!update) {
    const authored = team.owner.nativeRoster.replaceAuthored(options.profile.principalId, original);
    if (authored) return parseLiveRosterResponse({ ok: true, value: authored });
  }
  const leadEdit = original.memberSettingsRelaunch?.targetKind === 'lead' && selectedLiveLead(options, team, () => undefined);
  if (leadEdit)
    return options.trackOpening(executeLeadSettingsRestart(
      options, team, leadEdit, original, admittedAt + input.conversation.remainingMs));
  const preview = update ?? owner.preview(options.profile.principalId, original);
  // Same as the original app: a running OpenCode-led team is edited only after a stop. Say so as a plain refusal
  // before anything is written, not as an uncertain hold.
  let openCodeLed = false;
  const selected =
    restartLead ??
    selectedLiveLead(options, team, () => {
      openCodeLed = true;
      return undefined;
    });
  if (openCodeLed) return parseLiveRosterResponse({ ok: false, code: 'stop-required', outcome: 'rejected' });
  const targets = preview ? targetEntries(options, team, preview.delta.targetId) : [];
  // An original Remove must retire retained target debt even when mutable Team is no longer alive.
  const retainedRemove = preview?.delta.kind === 'remove' && targets.length > 0;
  if (!selected && !retainedRemove) {
    options.assertRosterEditable(input.teamId, team.connection.readRoster().members);
    const value = team.owner.nativeRoster.replaceWhileOpening(
      options.profile.principalId, original, options.excludeOpening
    );
    return parseLiveRosterResponse({ ok: true, value });
  }
  if (!preview) throw new TeamOwnerError('hold');
  if (preview.delta.kind !== 'remove' && !selected) return held();
  const actual = selected ?? { retained: targets[0]!.retained };
  // Nothing is written yet: a full launch history refuses this edit and keeps the Team editable.
  const launchAdmission = liveRosterLaunchAdmits(options, actual.retained, preview, admittedAt + input.conversation.remainingMs);
  if (launchAdmission !== 'ok')
    return parseLiveRosterResponse({ ok: false, code: launchAdmission === 'full' ? 'stop-required' : 'hold', outcome: 'rejected' });
  const retained = createLiveRosterFlight(
    options,
    input,
    team,
    owner,
    preview,
    requestDigest,
    actual,
    targets,
    admittedAt
  );
  const map = byCommand ?? new Map<string, LiveRosterFlight>();
  if (!byCommand) flights.set(options.runtime, map);
  map.set(flightKey, retained);
  return options.trackOpening(Promise.resolve().then(() => captureFirst(options, retained)));
}
