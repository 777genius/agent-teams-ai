import { isManagedOpenCodeGatewayProviderId } from '@agent-teams/legacy-agent-host/composition/managedOpenCodeProviderId';
import { modelSelectionSchema } from '@agent-teams/legacy-agent-host/team/contracts';
import {
  replaceRosterPayloadSchema,
  teamModelProbeSelectionSchema,
} from '@agent-teams/legacy-agent-host/team-host/readiness';
import {
  createTeamLaunchPreparationInputSchema,
  launchSummarySchema,
} from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';
import { hostTeamSelectionKey, isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { projectLaunchConfiguration } from '@features/agent-backend/main';
import {
  buildOpenCodeGatewayModelRoute,
  toOpenCodeGatewayProviderId,
} from '@features/gateway-provider/main';

import { createHostGatewaySavedModelReader } from './GatewayDraftOwnershipReaders';
import { hostGatewayRunId } from './GatewayRunMetadataStore';
import {
  configuredHostGatewayMembers,
  gatewayModel,
  hostLaunchModel,
} from './HostGatewayModelSelection';
import { createHostGatewayOwnershipTiming } from './HostGatewayOwnershipTiming';
import {
  confirmedHostRosterRevision,
  createHostRosterBindingRetirement,
} from './HostGatewayRosterRetirement';
import { settleUncontinuedHostRoster } from './HostGatewayRosterSettlement';

import type {
  GatewayHostCorrelation,
  GatewayLaunchSnapshot,
  GatewayRunMetadataStore,
} from './GatewayRunMetadataStore';
import type { HostGatewayMember } from './HostGatewayModelSelection';
import type { TeamSavedSettings } from '@agent-teams/legacy-agent-host/team/contracts';
import type {
  CapturedHostTeamReads,
  CaptureHostTeamReads,
  HostRosterCaptureObserver,
  HostTeamOperation,
  HostTeamOperationIntegration,
} from '@features/agent-backend/main';

export type HostReads = Pick<
  CapturedHostTeamReads,
  | 'bindings'
  | 'unavailableOwners'
  | 'assertCurrent'
  | 'connection'
  | 'logicalConnection'
  | 'teamIdentity'
  | 'observeSavedConfiguration'
  | 'savedConfiguration'
>;

/** Translate existing Host ownership into the gateway's authored team/member names. */
export function createHostGatewayTeamOwnership(
  capture: () => Promise<HostReads | undefined>,
  isLegacyMemberSaved?: (teamName: string, memberName: string) => Promise<boolean>
) {
  const requireReads = (reads: HostReads | undefined): HostReads => {
    if (!reads || reads.unavailableOwners.length)
      throw new Error('Host team ownership is unavailable. Refresh and retry.');
    reads.assertCurrent();
    return reads;
  };

  const logicalTeams = async (reads: HostReads) => {
    const selections = new Set(
      reads.bindings.map((binding) =>
        hostTeamSelectionKey(reads.logicalConnection(binding).handle.handleId)
      )
    );
    const teams = await Promise.all(
      [...selections].map(async (selection) => {
        const identity = await reads.teamIdentity(selection);
        identity.assertCurrent();
        return { selection, name: identity.data.teamName };
      })
    );
    reads.assertCurrent();
    return teams;
  };

  const find = async (reads: HostReads, name: string) => {
    const matches = (await logicalTeams(reads)).filter(
      (team) => team.name.toLowerCase() === name.toLowerCase()
    );
    if (matches.length > 1) throw new Error('Host team ownership is ambiguous.');
    return matches[0];
  };

  const getMemberModel = createHostGatewaySavedModelReader({
    capture,
    requireReads,
    find,
    requiresExplicitSelection: Boolean(isLegacyMemberSaved),
  });

  return {
    getMemberModel,
    async resolveTeamName(selection: string) {
      const draftName = selection.trim();
      // Plain authored names remain on the legacy Gateway path and must not
      // depend on Host discovery being available at all.
      if (!isHostTeamSelectionKey(selection)) {
        return {
          teamName: draftName,
          selection,
          ownershipSelection: selection,
          assertCurrent: () => undefined,
        };
      }
      const observe = createHostGatewayOwnershipTiming();
      observe('capture-started');
      const captured = await capture();
      observe('capture-returned');
      const reads = requireReads(captured);
      const binding = reads.logicalConnection(reads.connection(selection));
      const logical = hostTeamSelectionKey(binding.handle.handleId);
      observe('binding-returned');
      observe('identity-started');
      const identity = await reads.teamIdentity(logical);
      identity.assertCurrent();
      observe('identity-returned');
      observe('uniqueness-started');
      const owner = await find(reads, identity.data.teamName);
      observe('uniqueness-returned');
      if (!owner || owner.selection !== logical)
        throw new Error('Host team ownership changed. Refresh and retry.');
      return {
        teamName: owner.name,
        selection,
        ownershipSelection: logical,
        assertCurrent: () => {
          reads.assertCurrent();
          identity.assertCurrent();
        },
      };
    },

    async readUsageAliases(): Promise<ReadonlyMap<string, string>> {
      const captured = await capture();
      if (!captured) return new Map();
      const reads = requireReads(captured);
      const aliases = new Map<string, string>();
      const names = new Set<string>();
      for (const team of await logicalTeams(reads)) {
        const name = team.name.toLowerCase();
        if (names.has(name)) throw new Error('Host team ownership is ambiguous.');
        names.add(name);
        aliases.set(team.name, team.selection);
      }
      reads.assertCurrent();
      return aliases;
    },

    async isMemberModelSaved(
      teamName: string,
      memberName: string,
      modelRoute: string,
      ownershipSelection?: string
    ): Promise<boolean> {
      const saved = await getMemberModel(teamName, memberName, {
        requireModel: false,
        ownershipSelection,
      });
      return Boolean(saved?.saved && saved.providerId === 'opencode' && saved.model === modelRoute);
    },

    async isMemberSaved(
      teamName: string,
      memberName: string,
      ownershipSelection?: string
    ): Promise<boolean> {
      if (ownershipSelection !== undefined && !isHostTeamSelectionKey(ownershipSelection)) {
        if (!isLegacyMemberSaved)
          throw new Error('Legacy Gateway ownership is unavailable. Refresh and retry.');
        return isLegacyMemberSaved(teamName, memberName);
      }
      const captured = await capture();
      if (
        !captured &&
        !isHostTeamSelectionKey(ownershipSelection ?? teamName) &&
        isLegacyMemberSaved
      )
        return isLegacyMemberSaved(teamName, memberName);
      const reads = requireReads(captured);
      const team = await find(reads, teamName.trim());
      if (!team) {
        // A selectionless cold recovery may still be reconciling a legacy saved
        // team that is not present in the configured Host catalog.
        if (ownershipSelection === undefined && isLegacyMemberSaved)
          return isLegacyMemberSaved(teamName, memberName);
        return false;
      }
      if (ownershipSelection === undefined && isLegacyMemberSaved)
        throw new Error('The original Gateway team ownership is ambiguous. Refresh and retry.');
      if (ownershipSelection && team.selection !== ownershipSelection) return false;
      // Registry members are the immutable creation intent. Only this existing
      // fenced reader knows the current roster after additions and removals.
      const saved = await reads.savedConfiguration(team.selection);
      saved.assertCurrent();
      const member = memberName.trim().toLowerCase();
      return saved.configuration.members.some((row) => row.name.toLowerCase() === member);
    },
  };
}

export {
  createGatewayDraftMembershipReader,
  createGatewayManagedModelMembershipReader,
  createGatewaySavedModelReader,
} from './GatewayDraftOwnershipReaders';
export { confirmedHostRosterRevision } from './HostGatewayRosterRetirement';

export function withHostRosterBindingRetirement(
  run: HostTeamOperationIntegration,
  deps: Omit<Parameters<typeof createHostRosterBindingRetirement>[1], 'resolveTeamName'>
): HostTeamOperationIntegration {
  return createHostRosterBindingRetirement(run, {
    ...deps,
    resolveTeamName: (reads, selection) =>
      createHostGatewayTeamOwnership(async () => reads).resolveTeamName(selection),
  });
}

type RosterLaunchRead = (operation: HostTeamOperation) => Promise<{
  view: ReturnType<typeof projectLaunchConfiguration>;
  launch: ReturnType<typeof launchSummarySchema.parse>;
} | null>;
type RosterSnapshot = GatewayLaunchSnapshot & { host: GatewayHostCorrelation };
type OriginalOperationRead = (operation: HostTeamOperation) => Promise<unknown>;

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Read the original Host launch; no implicit execution fallback. */
export function readHostLaunchConfiguration(
  readOperation: OriginalOperationRead
): RosterLaunchRead {
  return async (operation) => {
    if (!operation.handle) throw new Error('The original Host team handle is unavailable.');
    const payload = record(operation.payload) ? operation.payload : {};
    const raw = await readOperation({
      ...operation,
      method: 'team.launch.configuration.read',
      payload: typeof payload.launchId === 'string' ? { launchId: payload.launchId } : {},
    });
    const value = record(raw) && raw.ok === true ? raw.value : undefined;
    if (value === null) return null;
    const view = projectLaunchConfiguration(value);
    if (!record(value)) throw new Error('Host launch configuration is unavailable.');
    return { view, launch: launchSummarySchema.parse(value.launch) };
  };
}

/** A retained launch is not evidence of a live lead; check its exact runtime. */
async function hasLiveRoster(
  reads: CapturedHostTeamReads,
  operation: HostTeamOperation,
  captured: Awaited<ReturnType<RosterLaunchRead>>,
  readOperation: OriginalOperationRead
): Promise<boolean> {
  if (!captured || captured.launch.startedAtMs === null) return false;
  const lead = captured.view.members.find((member) => member.role === 'lead');
  const binding = captured.launch.members.find(
    (member) => member.memberId === lead?.memberId
  )?.binding;
  if (!binding) return false;
  const raw = await readOperation({
    ...operation,
    method: 'runtime.read',
    payload: { memberId: binding.memberId, expectedGeneration: binding.generation },
  });
  reads.assertCurrent();
  const value = record(raw) && raw.ok === true ? raw.value : undefined;
  if (
    !record(value) ||
    value.memberId !== binding.memberId ||
    value.generation !== binding.generation
  )
    throw new Error('The original Host roster runtime is unavailable.');
  if (
    (value.phase === 'closed' || value.phase === 'unopened') &&
    value.custody === 'released' &&
    value.attached === false
  )
    return false;
  if (
    value.phase === 'allocated' &&
    value.custody === 'owned' &&
    value.attached === true &&
    value.sealed === false
  )
    return true;
  throw new Error('The original Host roster runtime state is uncertain.');
}

/** The original logical roster can fan out to a live, already-authorized project execution. */
export async function hasLiveProjectRoster(
  reads: CapturedHostTeamReads,
  operation: HostTeamOperation,
  readLaunch: RosterLaunchRead,
  readOperation: OriginalOperationRead
): Promise<boolean> {
  if (!operation.handle) return false;
  for (const child of reads.bindings) {
    if (child.projectContext?.logicalHandleId !== operation.handle.handleId) continue;
    const logical = reads.logicalConnection(child);
    if (logical.ownerResourceRef !== operation.ownerResourceRef)
      throw new Error('The original Host project owner changed.');
    const target = { ...operation, handle: child.handle };
    if (await hasLiveRoster(reads, target, await readLaunch(target), readOperation)) return true;
  }
  reads.assertCurrent();
  return false;
}

/** The saved roster is the funding owner; only a live execution needs pre-capture preparation. */
export async function selectHostRosterMembers(
  reads: CapturedHostTeamReads,
  operation: HostTeamOperation,
  previous: readonly HostGatewayMember[],
  saved: TeamSavedSettings,
  readLaunch: RosterLaunchRead,
  readOperation: OriginalOperationRead
): Promise<{ members: HostGatewayMember[]; savedOnly: boolean }> {
  if (!operation.handle) throw new Error('The original Host team handle is unavailable.');
  const connection = reads.connection(hostTeamSelectionKey(operation.handle.handleId));
  const captured = await readLaunch(operation);
  let savedOnly = !captured || captured.launch.startedAtMs === null;
  const replacement = replaceRosterPayloadSchema.parse(operation.payload);
  const next = configuredHostGatewayMembers(
    replacement.savedSettings ?? saved,
    replacement.members.map(({ name, ...settings }) => ({
      name,
      settings,
      memberId: previous.find((member) => member.name === name)?.memberId,
    }))
  );
  next[0].memberId = previous[0].memberId;
  const members = next.filter((member) => {
    const prior = previous.find((row) => row.name === member.name);
    return !prior || member.provider !== prior.provider || member.model !== prior.model;
  });
  // A retained launch may be stopped; a saved-only logical owner may have
  // an active project child. Only changed managed routes need this check.
  if (members.some((member) => gatewayModel(member.model))) {
    savedOnly = !(await hasLiveRoster(reads, operation, captured, readOperation));
    if (savedOnly && !connection.projectContext)
      savedOnly = !(await hasLiveProjectRoster(reads, operation, readLaunch, readOperation));
  }
  return { members, savedOnly };
}

/** Keep the already captured generation in the original metadata before any continuation. */
export function createRosterCaptureObserver(
  members: readonly HostGatewayMember[],
  readRows: () => Promise<RosterSnapshot[]>,
  metadata: Pick<GatewayRunMetadataStore, 'recordHostCapture'>,
  current: () => void,
  onRecoveryFailure?: () => void
): HostRosterCaptureObserver {
  return async (capture, execution) => {
    const route = capture.target.modelProviderId
      ? buildOpenCodeGatewayModelRoute({
          providerId: capture.target.modelProviderId,
          defaultModelId: capture.target.modelId,
        })
      : undefined;
    const member = members.find((row) => row.name === capture.target.name);
    const gateway =
      capture.target.provider === 'opencode' &&
      isManagedOpenCodeGatewayProviderId(capture.target.modelProviderId);
    let required = Boolean(gateway || gatewayModel(member?.model));
    try {
      const rows = await readRows();
      const candidates = rows.filter(
        (item) => item.memberName === capture.target.name && item.hostDispatched && !item.endedAt
      );
      const row =
        candidates.find((item) => item.hostHandleId === execution.handleId) ??
        candidates.find((item) => !item.hostCapturedBinding) ??
        candidates[0];
      const binding = capture.runtimeBinding;
      // Preparation already classified the exact member route against the existing
      // binding and Usage owners. A custom provider ID can look like GetTok.
      const ordinary =
        row?.fundingSource === 'other' &&
        !row.gatewayUsageRef &&
        row.providerId === 'opencode' &&
        member?.provider === 'opencode' &&
        member.model === route;
      required =
        !ordinary && (required || Boolean(row?.gatewayUsageRef) || row?.fundingSource === 'gettok');
      if (
        required &&
        (!gateway ||
          !member ||
          member.provider !== 'opencode' ||
          member.model !== route ||
          !row?.gatewayUsageRef ||
          toOpenCodeGatewayProviderId({
            teamName: row.teamName,
            memberName: row.memberName,
            gatewayUsageRef: row.gatewayUsageRef,
          }) !== capture.target.modelProviderId ||
          !binding)
      )
        throw new Error('The original Host roster capture has no prepared gateway source.');
      if (!row || !binding) return;
      if (
        binding.teamId !== capture.teamId ||
        binding.runId !== capture.launchId ||
        binding.memberId !== capture.target.memberId
      )
        throw new Error('The original Host roster generation changed.');
      current();
      await metadata.recordHostCapture(row.id, binding, execution.handleId);
      current();
    } catch (error) {
      if (required) throw error;
      onRecoveryFailure?.();
    }
  };
}

/** Original roster completion and captured execution binding, never a name-only match. */
export async function observeHostRosterLaunch(
  operation: HostTeamOperation,
  result: unknown,
  rows: readonly RosterSnapshot[],
  deps: {
    captureHost: CaptureHostTeamReads;
    metadata: Pick<GatewayRunMetadataStore, 'recordHostRuns' | 'abortUnspawnedLaunch'>;
  },
  readLaunch: RosterLaunchRead
): Promise<void> {
  const revision = confirmedHostRosterRevision(result, operation.commandId);
  const rejected = await settleUncontinuedHostRoster(operation, result, rows, deps);
  if ((!revision && !rejected) || !operation.handle || !rows.some((row) => row.hostCapturedBinding))
    return;
  const reads = await deps.captureHost();
  if (!reads || reads.contextId !== operation.contextId || reads.unavailableOwners.length) return;
  const original = reads.connection(hostTeamSelectionKey(operation.handle.handleId));
  if (original.ownerResourceRef !== operation.ownerResourceRef) return;
  const saved = await reads.observeSavedConfiguration(
    hostTeamSelectionKey(original.handle.handleId)
  );
  for (const row of rows) {
    const expected = row.hostCapturedBinding;
    if (
      (row.endedAt && !(row.hostCapturedStopped && row.hostDispatched && expected)) ||
      !expected ||
      !row.hostHandleId
    )
      continue;
    const execution = reads.connection(hostTeamSelectionKey(row.hostHandleId));
    if (
      reads.logicalConnection(execution).handle.handleId !==
      reads.logicalConnection(original).handle.handleId
    )
      continue;
    // Per-project Host children own a distinct roster/member-ID namespace.
    // Validate the captured child generation against that child roster, while
    // retaining the logical parent's original command and owner fence above.
    const executionSaved = await reads.observeSavedConfiguration(
      hostTeamSelectionKey(row.hostHandleId)
    );
    if (
      !executionSaved.configuration.members.some(
        (member) => member.memberId === expected.memberId && member.name === row.memberName
      )
    )
      continue;
    const captured = await readLaunch({
      ...operation,
      handle: execution.handle,
      payload: { launchId: expected.runId },
    });
    const member = captured?.launch.members.find((value) => value.memberId === expected.memberId);
    if (
      !member?.binding ||
      hostGatewayRunId(member.binding) !== hostGatewayRunId(expected) ||
      (!member.attempt.claimed && !member.attempt.everReady)
    )
      continue;
    saved.assertCurrent();
    executionSaved.assertCurrent();
    await deps.metadata.recordHostRuns(
      row.id,
      [
        {
          binding: expected,
          startedAt: new Date(member.attempt.startedAtMs).toISOString(),
          running: member.attempt.nativeReady,
        },
      ],
      execution.handle.handleId
    );
  }
}

/** Select the original Host-owned members before gateway credential preparation. */
/** Only a Team with Desktop saved settings can name Gateway-managed members; a Host profile Team cannot. */
export async function hostTeamHasSavedGatewaySettings(
  operation: HostTeamOperation,
  captureHost: CaptureHostTeamReads
): Promise<boolean> {
  if (!operation.handle) return true;
  const reads = await captureHost();
  // An unavailable owner keeps the ordinary path, which refuses with its own reason.
  if (!reads || reads.contextId !== operation.contextId) return true;
  const connection = reads.connection(hostTeamSelectionKey(operation.handle.handleId));
  if (connection.ownerResourceRef !== operation.ownerResourceRef) return true;
  const logical = reads.logicalConnection(connection);
  return reads.hasSavedSettings(hostTeamSelectionKey(logical.handle.handleId));
}

export async function selectHostGatewayMembers(
  operation: HostTeamOperation,
  deps: {
    captureHost: CaptureHostTeamReads;
    readOperation: OriginalOperationRead;
  },
  readConfiguration: RosterLaunchRead
) {
  if (!operation.handle) {
    const input = createTeamLaunchPreparationInputSchema.parse(operation.payload);
    if (input.draft.contextId !== operation.contextId)
      throw new Error('Host creation ownership changed.');
    const members = configuredHostGatewayMembers(
      input.draft.savedSettings,
      input.draft.members.map((member) => ({
        name: member.name,
        settings: member.memberSettings,
      }))
    );
    const reads = await deps.captureHost();
    if (!reads || reads.contextId !== operation.contextId)
      throw new Error('Host creation ownership is unavailable.');
    return {
      teamName: input.draft.teamName,
      ownershipSelection: undefined,
      members,
      // Only the creation capture observer names the bindings this Create just published.
      current: (created?: readonly string[]) => reads.assertCurrent(created),
      savedOnly: false,
      assertManagedOwner: async () => {
        reads.assertCurrent();
        if (reads.unavailableOwners.length)
          throw new Error('Host creation ownership is unavailable.');
      },
    };
  }
  const reads = await deps.captureHost();
  if (!reads || reads.contextId !== operation.contextId)
    throw new Error('Host team ownership is unavailable.');
  const selection = hostTeamSelectionKey(operation.handle.handleId);
  const connection = reads.connection(selection);
  if (connection.ownerResourceRef !== operation.ownerResourceRef)
    throw new Error('The original Host owner changed.');
  const logical = reads.logicalConnection(connection);
  const saved = await reads.observeSavedConfiguration(
    hostTeamSelectionKey(logical.handle.handleId)
  );
  const product = await reads.product(hostTeamSelectionKey(logical.handle.handleId));
  product.assertCurrent();
  let members = configuredHostGatewayMembers(
    saved.configuration.savedSettings!,
    saved.configuration.members.filter((member) => member.role !== 'lead')
  );
  members[0].memberId = saved.configuration.members.find(
    (member) => member.role === 'lead'
  )?.memberId;
  let savedOnly = false;
  let assertExecutionCurrent: () => void = () => undefined;
  if (operation.method === 'team.launch.probe.start') {
    const probe = teamModelProbeSelectionSchema.parse(operation.payload);
    const execution =
      connection.handle.handleId === logical.handle.handleId
        ? saved
        : await reads.observeSavedConfiguration(selection);
    assertExecutionCurrent = () => execution.assertCurrent();
    const participants = execution.configuration.members.filter(
      (member) => member.memberId === probe.memberId
    );
    const participant = participants.length === 1 ? participants[0] : undefined;
    const originals = participant
      ? saved.configuration.members.filter(
          (member) =>
            member.role === participant.role &&
            (participant.role === 'lead' || member.name === participant.name)
        )
      : [];
    // Host lead names may differ from the canonical Gateway alias. Resolve the
    // original role and identity before assigning that alias or preparing funding.
    const matches =
      originals.length === 1
        ? members.filter((member) => member.memberId === originals[0].memberId)
        : [];
    if (
      participants.length > 1 ||
      originals.length > 1 ||
      matches.length > 1 ||
      (participant?.role === 'lead' &&
        execution.configuration.members.filter((member) => member.role === 'lead').length !== 1) ||
      (matches[0] && members.filter((member) => member.name === matches[0].name).length !== 1)
    )
      throw new Error('The original Host participant is unavailable.');
    const prior = matches[0];
    const name = probe.draft
      ? probe.draft.target.kind === 'lead'
        ? 'team-lead'
        : probe.draft.target.name
      : prior?.name;
    if (!name) throw new Error('The original Host participant is unavailable.');
    members = [
      {
        name,
        memberId: probe.memberId,
        // Host's V1 probe recipe resolves its own private provider default.
        // Never substitute a saved GetTok route for the sentinel, even when the
        // provider is unchanged; only an explicit qualified route needs funding.
        model: probe.model === '__provider_default__' ? undefined : probe.model,
        provider: probe.draft?.providerId ?? prior?.provider,
      },
    ];
  } else if (operation.method === 'team.roster.replace') {
    ({ members, savedOnly } = await selectHostRosterMembers(
      reads,
      operation,
      members,
      saved.configuration.savedSettings!,
      readConfiguration,
      deps.readOperation
    ));
  } else if (operation.method !== 'team.launch.capture') {
    const captured = await readConfiguration(operation);
    if (!captured) throw new Error('The original Host launch is unavailable.');
    const payload = record(operation.payload) ? operation.payload : {};
    const configuration = record(payload.configuration) ? payload.configuration : undefined;
    const choices = Array.isArray(configuration?.members) ? configuration.members : [];
    const selectedIds = Array.isArray(payload.memberIds) ? payload.memberIds : undefined;
    members = captured.view.members
      .filter(
        (member) =>
          (typeof payload.memberId !== 'string' || member.memberId === payload.memberId) &&
          (!selectedIds || selectedIds.includes(member.memberId))
      )
      .map((member): HostGatewayMember => {
        const choice = choices.find(
          (choice) => record(choice) && choice.memberId === member.memberId
        );
        const model = hostLaunchModel(
          member.selected,
          record(choice) && choice.model !== undefined
            ? modelSelectionSchema.parse(choice.model)
            : undefined
        );
        const binding = captured.launch.members.find(
          (row) => row.memberId === member.memberId
        )?.binding;
        if (
          operation.method === 'runtime.restore' &&
          (!binding || binding.generation !== payload.expectedGeneration)
        )
          throw new Error('The original Host restore generation changed.');
        return {
          name: member.label,
          memberId: member.memberId,
          provider: member.selected?.provider,
          model,
          ...(binding ? { expectedBinding: binding } : {}),
        };
      });
  }
  const teamName = product.data.teamName;
  let managedCurrent: (() => void) | undefined;
  const current = () => {
    reads.assertCurrent();
    saved.assertCurrent();
    assertExecutionCurrent();
    managedCurrent?.();
    product.assertCurrent();
  };
  current();
  return {
    teamName,
    members,
    current,
    savedOnly,
    ownershipSelection: hostTeamSelectionKey(logical.handle.handleId),
    async assertManagedOwner() {
      const resolved = await createHostGatewayTeamOwnership(async () => reads).resolveTeamName(
        selection
      );
      if (resolved.teamName !== teamName) throw new Error('The original Host team owner changed.');
      managedCurrent = resolved.assertCurrent;
      current();
    },
  };
}
