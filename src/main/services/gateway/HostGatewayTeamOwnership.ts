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
import { isManagedOpenCodeGatewayProviderId } from '@agent-teams/legacy-agent-host/composition/managedOpenCodeProviderId';
import { projectLaunchConfiguration } from '@features/agent-backend/main';
import {
  buildOpenCodeGatewayModelRoute,
  toOpenCodeGatewayProviderId,
} from '@features/gateway-provider/main';

import { hostGatewayRunId } from './GatewayRunMetadataStore';
import { configuredHostGatewayMembers, gatewayModel } from './HostGatewayModelSelection';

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
import type { GatewayProviderFeatureFacade } from '@features/gateway-provider/main';

type HostReads = Pick<
  CapturedHostTeamReads,
  | 'bindings'
  | 'unavailableOwners'
  | 'assertCurrent'
  | 'connection'
  | 'logicalConnection'
  | 'product'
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
        const product = await reads.product(selection);
        product.assertCurrent();
        return { selection, name: product.data.teamName };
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

  return {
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
      const captured = await capture();
      const reads = requireReads(captured);
      const binding = reads.logicalConnection(reads.connection(selection));
      const logical = hostTeamSelectionKey(binding.handle.handleId);
      const product = await reads.product(logical);
      product.assertCurrent();
      const owner = await find(reads, product.data.teamName);
      if (!owner || owner.selection !== logical)
        throw new Error('Host team ownership changed. Refresh and retry.');
      return {
        teamName: owner.name,
        selection,
        ownershipSelection: logical,
        assertCurrent: () => {
          reads.assertCurrent();
          product.assertCurrent();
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
      if (ownershipSelection !== undefined && !isHostTeamSelectionKey(ownershipSelection))
        return false;
      const captured = await capture();
      if (!captured && ownershipSelection === undefined && !isHostTeamSelectionKey(teamName))
        return false;
      const reads = requireReads(captured);
      const team = await find(reads, teamName.trim());
      if (!team || (ownershipSelection && team.selection !== ownershipSelection)) return false;
      const saved = await reads.savedConfiguration(team.selection);
      saved.assertCurrent();
      const configured = configuredHostGatewayMembers(
        saved.configuration.savedSettings!,
        saved.configuration.members
      ).find((member) => member.name.toLowerCase() === memberName.trim().toLowerCase());
      return configured?.provider === 'opencode' && configured.model === modelRoute;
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

/** Confirm a managed route only when that exact model is already in the saved roster. */
export function createGatewayManagedModelMembershipReader(
  hostOwnership:
    | Pick<ReturnType<typeof createHostGatewayTeamOwnership>, 'isMemberModelSaved'>
    | undefined,
  isLegacyManagedModelSaved: (
    teamName: string,
    memberName: string,
    modelRoute: string
  ) => Promise<boolean>
) {
  return async (
    teamName: string,
    memberName: string,
    modelRoute: string,
    ownershipSelection?: string
  ): Promise<boolean> => {
    if (isHostTeamSelectionKey(ownershipSelection ?? teamName)) {
      if (!hostOwnership) throw new Error('Host team ownership is unavailable. Refresh and retry.');
      return hostOwnership.isMemberModelSaved(teamName, memberName, modelRoute, ownershipSelection);
    }
    // Cold recovery can recover the unique logical owner from the existing
    // catalog and exact saved route. Uncertain ownership must not delete custody.
    if (
      ownershipSelection === undefined &&
      hostOwnership &&
      (await hostOwnership.isMemberModelSaved(teamName, memberName, modelRoute))
    )
      return true;
    return isLegacyManagedModelSaved(teamName, memberName, modelRoute);
  };
}

/** Preserve the exact Host selection through the production Gateway draft-membership adapter. */
export function createGatewayDraftMembershipReader(
  hostOwnership:
    | Pick<ReturnType<typeof createHostGatewayTeamOwnership>, 'isMemberSaved'>
    | undefined,
  isLegacyMemberSaved: (teamName: string, memberName: string) => Promise<boolean>
) {
  return (teamName: string, memberName: string, ownershipSelection?: string): Promise<boolean> =>
    hostOwnership
      ? hostOwnership.isMemberSaved(teamName, memberName, ownershipSelection)
      : isLegacyMemberSaved(teamName, memberName);
}

/** A mutable launch/roster read is not a receipt for a completed original mutation. */
export function confirmedHostRosterRevision(
  result: unknown,
  commandId: string
): string | undefined {
  if (
    !result ||
    typeof result !== 'object' ||
    Array.isArray(result) ||
    !('ok' in result) ||
    result.ok !== true ||
    !('value' in result) ||
    !result.value ||
    typeof result.value !== 'object' ||
    Array.isArray(result.value) ||
    !('commandId' in result.value) ||
    result.value.commandId !== commandId ||
    !('revision' in result.value) ||
    typeof result.value.revision !== 'string' ||
    !/^[a-f0-9]{64}$/.test(result.value.revision)
  )
    return undefined;
  return result.value.revision;
}

/** Retire only the original funding receipt of a confirmed, removed logical roster member. */
export function withHostRosterBindingRetirement(
  run: HostTeamOperationIntegration,
  deps: {
    feature: Pick<
      GatewayProviderFeatureFacade,
      'readGatewayRetirementSnapshot' | 'retireMemberGatewayBindings'
    >;
    captureHost: CaptureHostTeamReads;
    configurationOperation<T>(teamName: string, operation: () => Promise<T>): Promise<T>;
    onRecoveryFailure?(): void;
  }
): HostTeamOperationIntegration {
  return async (operation, dispatch) => {
    const lookup = operation.method === 'team.roster.lookup';
    if ((!lookup && operation.method !== 'team.roster.replace') || !operation.handle)
      return run(operation, dispatch);
    const original = structuredClone(operation);
    const parsed = replaceRosterPayloadSchema.safeParse(
      lookup &&
        original.payload &&
        typeof original.payload === 'object' &&
        'expected' in original.payload
        ? original.payload.expected
        : original.payload
    );
    if (!parsed.success) return run(original, dispatch);
    const selection = hostTeamSelectionKey(operation.handle.handleId);
    const nextNames = new Set(parsed.data.members.map((member) => member.name.toLowerCase()));
    const prepare = async () => {
      const reads = await deps.captureHost();
      if (!reads) return;
      if (reads.contextId !== original.contextId || reads.unavailableOwners.length)
        throw new Error('Host roster ownership is unavailable.');
      const connection = reads.connection(selection);
      if (connection.ownerResourceRef !== original.ownerResourceRef)
        throw new Error('The original Host roster owner changed.');
      if (connection.projectContext) return;
      const saved = await reads.observeSavedConfiguration(selection);
      if (!lookup && saved.configuration.revision !== parsed.data.expectedRevision) return;
      const candidates = (
        lookup ? saved.configuration.removedMembers : saved.configuration.members
      ).filter(
        (member) => member.name !== 'team-lead' && !nextNames.has(member.name.toLowerCase())
      );
      if (!candidates.length) return;
      const gatewayCandidates = configuredHostGatewayMembers(
        saved.configuration.savedSettings!,
        candidates
      ).filter(
        // A removed member can inherit today's lead provider even though its
        // persisted model route is still the exact managed OpenCode route.
        // Source ownership below supplies the proof; do not filter by today's
        // inherited provider before checking that exact route.
        (member) => gatewayModel(member.model)
      );
      // Ordinary provider removals must not depend on Gateway source enumeration.
      if (!gatewayCandidates.length) return;
      const owner = await createHostGatewayTeamOwnership(async () => reads).resolveTeamName(
        selection
      );
      const retirementSnapshot = await deps.feature.readGatewayRetirementSnapshot();
      const sources = retirementSnapshot.sources.filter((source) => {
        if (
          source.teamName !== owner.teamName ||
          !source.hasActiveBinding ||
          source.managed?.kind !== 'gettok'
        )
          return false;
        const candidate = gatewayCandidates.find((member) => member.name === source.memberName);
        return Boolean(
          candidate &&
          source.managed &&
          candidate.model ===
            buildOpenCodeGatewayModelRoute({
              providerId: toOpenCodeGatewayProviderId(source),
              defaultModelId: source.managed.modelId,
            })
        );
      });
      const bindings = sources.length
        ? retirementSnapshot.bindings.filter((binding) => binding.teamName === owner.teamName)
        : [];
      owner.assertCurrent();
      return async (result: unknown) => {
        const revision = confirmedHostRosterRevision(result, original.commandId);
        if (!revision) return;
        await deps.configurationOperation(owner.teamName, async () => {
          owner.assertCurrent();
          const confirmed = await reads.observeSavedConfiguration(selection);
          const receipts = sources.flatMap((source) => {
            const candidate = gatewayCandidates.find((member) => member.name === source.memberName);
            const binding = bindings.find(
              (item) =>
                item.teamName === owner.teamName &&
                item.memberName === source.memberName &&
                item.gatewayUsageRef === source.gatewayUsageRef
            );
            const removed = confirmed.configuration.removedMembers.find(
              (member) =>
                member.memberId === candidate?.memberId && member.name === source.memberName
            );
            if (
              !removed ||
              !candidate ||
              !binding ||
              confirmed.configuration.members.some(
                (member) => member.name.toLowerCase() === source.memberName.toLowerCase()
              )
            )
              return [];
            // Candidate.model resolves inherited/default member models through the
            // same Host policy used during preparation. lastBoundAt is wall-clock
            // chronology; binding.boundAt remains the exact compare-and-delete receipt.
            if (
              !source.managed ||
              candidate.model !==
                buildOpenCodeGatewayModelRoute({
                  providerId: toOpenCodeGatewayProviderId(source),
                  defaultModelId: source.managed.modelId,
                }) ||
              !(Date.parse(source.lastBoundAt) < Date.parse(removed.removedAt))
            )
              return [];
            return [
              {
                memberName: source.memberName,
                gatewayUsageRef: source.gatewayUsageRef,
                boundAt: binding.boundAt,
              },
            ];
          });
          if (receipts.length)
            await deps.feature.retireMemberGatewayBindings(
              owner.teamName,
              receipts,
              owner.assertCurrent
            );
        });
      };
    };
    const retire = await prepare().catch(() => {
      // Host roster operations remain authoritative even when Gateway preflight
      // is temporarily unavailable; a later exact lookup can retry retirement.
      deps.onRecoveryFailure?.();
      return undefined;
    });
    const result = await run(original, dispatch);
    try {
      await retire?.(result);
    } catch {
      // The Host receipt is already authoritative. The retained removal tombstone
      // lets the next lookup/reconciliation retry this exact Gateway retirement.
      deps.onRecoveryFailure?.();
    }
    return result;
  };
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
      const row = rows.find(
        (item) => item.memberName === capture.target.name && item.hostDispatched && !item.endedAt
      );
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
        !ordinary &&
        (required || Boolean(row?.gatewayUsageRef) || row?.fundingSource === 'gettok');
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
    metadata: Pick<GatewayRunMetadataStore, 'recordHostRuns'>;
  },
  readLaunch: RosterLaunchRead
): Promise<void> {
  const revision = confirmedHostRosterRevision(result, operation.commandId);
  if (!revision || !operation.handle || !rows.some((row) => row.hostCapturedBinding)) return;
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
    const hasGatewayRoute = members.some((member) => gatewayModel(member.model) !== null);
    const reads = await deps.captureHost();
    if (
      !reads ||
      reads.contextId !== operation.contextId ||
      (hasGatewayRoute && reads.unavailableOwners.length)
    )
      throw new Error('Host creation ownership is unavailable.');
    return {
      teamName: input.draft.teamName,
      members,
      current: () => reads.assertCurrent(),
      savedOnly: false,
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
  if (operation.method === 'team.launch.probe.start') {
    const probe = teamModelProbeSelectionSchema.parse(operation.payload);
    const prior = members.find((member) => member.memberId === probe.memberId);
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
        const model =
          record(choice) && choice.model !== undefined
            ? modelSelectionSchema.parse(choice.model)
            : (member.selected?.qualifiedModel ?? member.selected?.model);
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
  const hasGatewayRoute = members.some((member) => gatewayModel(member.model) !== null);
  if (hasGatewayRoute && reads.unavailableOwners.length)
    throw new Error('Host team ownership is unavailable.');
  const resolved = hasGatewayRoute
    ? await createHostGatewayTeamOwnership(async () => reads).resolveTeamName(selection)
    : {
        teamName: product.data.teamName,
        assertCurrent: () => product.assertCurrent(),
      };
  const teamName = resolved.teamName;
  const current = () => {
    reads.assertCurrent();
    saved.assertCurrent();
    resolved.assertCurrent();
    product.assertCurrent();
  };
  current();
  return { teamName, members, current, savedOnly };
}
