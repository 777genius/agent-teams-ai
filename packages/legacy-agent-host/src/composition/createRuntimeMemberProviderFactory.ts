import type { TeamMcpGroupPort } from '../mcp/groupChatTools.js';
import { createMemberAttachmentPort, memberAttachmentPolicy } from './createMemberAttachmentPort.js';
import { prepareRestoredProfile } from './prepareRestoredProfile.js';
import { prepareRuntimeOpenCodeMember } from './prepareRuntimeOpenCodeMember.js';
import type { PreparedRuntimeMemberProvider } from './prepareRuntimeOpenCodeMember.js';
import type { PreparedRuntimeMemberLaunch } from './prepareRetainedHostLauncher.js';
import { createCapturedPromptSuggestionBinding } from './createCapturedPromptSuggestionBinding.js';
import type {
  CapturedPromptSuggestionNotice,
  PromptSuggestionProvider,
} from './createCapturedPromptSuggestionBinding.js';
import type { TeamMcpNativeMemberCreationPort } from '../mcp/nativeMemberCreationContracts.js';
import { createClaudeMemberProvider } from '../adapters/providers/ClaudeMemberProvider.js';
import { createCodexMemberProvider } from '../adapters/providers/CodexMemberProvider.js';
import { createOpenCodeMemberProvider } from '../adapters/providers/OpenCodeMemberProvider.js';
import { createOpenCodeV2EmbeddedMemberProvider } from '../adapters/providers/OpenCodeV2EmbeddedMemberProvider.js';
import { startTeamMcpEndpoint } from '../mcp/endpoint.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { createRuntimeOpenDiagnostic } from '../diagnostics/runtimeOpenDiagnostic.js';
import type { RuntimeOpenPhase } from '../diagnostics/runtimeOpenDiagnostic.js';
import { beginModelReadinessAuthorityTiming } from '../diagnostics/modelReadinessTiming.js';
import type { ModelReadinessAuthorityTiming } from '../diagnostics/modelReadinessTiming.js';
import { runtimeDigest } from '../runtime/identity.js';
import { captureMemberProviderAuthority } from './captureMemberProviderAuthority.js';
import { readDefaultFreshAllocationContinuation } from './runtimeControlAuthority.js';
import { captureNativeInputAuthority } from './captureNativeInputAuthority.js';
import { createNativeGoalConnection } from './createNativeGoalConnection.js';
import { createClaudeSubagents } from './createClaudeSubagents.js';
import { createClaudeCheckpointSource } from './createClaudeCheckpointSource.js';
import { createMemberEvidenceCapture } from './createMemberEvidenceCapture.js';
import { createMemberProcessMcpPort } from './createMemberProcessMcpPort.js';
import { assertRuntimeWorktree } from './runtimeWorktreeCapture.js';
import { memberInitialInstructions } from './TeamLaunchComposition.js';
import type { RuntimeOwnerOptions } from '../runtime/contracts.js';
import type {
  MemberProvider,
  MemberProviderContext,
} from '../adapters/providers/MemberProvider.js';
import type { ToolEvidenceWindows } from '../evidence/ToolEvidenceWindows.js';
import type { TeamMcpCrossTeamPort } from '../mcp/nativeCrossTeamContracts.js';
import type { NativeWorkSyncMemberContext } from './nativeWorkSyncContext.js';
import type { createHostWorkSyncComposition } from './createHostWorkSyncComposition.js';
import type { TeamMcpNativeMemberActionPort } from '../mcp/nativeMemberActionContracts.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { MemberEntry } from './MemberEntry.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { ProcessCustody } from './processCustody.js';
import type { HostWindowsLaunch } from '../owned-process/HostWindowsLaunch.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import {
  consumeMemberModelReadiness,
  takeMemberModelReadinessFileKey,
} from './prepareTeamModelReadiness.js';
import { displayCurrent, inDisplayRead } from './displayReadCache.js';
import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { CapturedProviderCurrent } from '../team/TeamOwner.js';

export type MemberInputCapture = (
  requireLead?: boolean
) => ReturnType<typeof captureNativeInputAuthority>;
/** One original provider factory, shared finite MCP connection and immutable target lifetime. */
export function createRuntimeMemberProviderFactory(options: {
  entries: ReadonlyMap<string, MemberEntry>;
  storageRoot: string;
  initialRuntimeMembers?: readonly RuntimeMemberProfile[];
  readInitialRuntimeObservations?(): readonly import('./MemberEntry.js').RuntimeMemberObservation[];
  profileId: string;
  principalId: string;
  hostIncarnation: string;
  windows: ToolEvidenceWindows;
  modelReadiness?: Pick<
    ProviderManagementCoordinator,
    'probes' | 'readinessTarget' | 'prepareProfileTarget' | 'captureFingerprintIdentity'
  > & Partial<Pick<ProviderManagementCoordinator, 'captureClaudeConnection' | 'captureRuntimeTransport'>>;
  readinessLaunch?(entry: MemberEntry): TeamLaunchOwner | undefined;
  processCustody?: ProcessCustody;
  retainedWindowsLaunch?: HostWindowsLaunch;
  captureFingerprintIdentity?(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  captureLauncherSource?(entry: MemberEntry): RuntimeLauncherSourceOriginal;
  captureProcessOrigin?(entry: MemberEntry): RuntimeSourceProcessOrigin | undefined;
  /** Explicit composition seam for controlled Session tests; CLI always selects real D. */
  createProvider?(context: MemberProviderContext): MemberProvider;
  groups?(
    entry: MemberEntry,
    capture: MemberInputCapture,
    current: () => boolean
  ): TeamMcpGroupPort | undefined;
  crossTeam?(entry: MemberEntry, isCurrent: () => boolean): TeamMcpCrossTeamPort | undefined;
  workSync?(
    entry: MemberEntry,
    captureSource: NativeWorkSyncMemberContext['captureSource'],
    delivery: NonNullable<NativeWorkSyncMemberContext['delivery']>
  ): ReturnType<ReturnType<typeof createHostWorkSyncComposition>['member']> | undefined;
  settleDeliveries(entry: MemberEntry, assertOriginal: () => void): Promise<void>;
  nativeCreation?(
    entry: MemberEntry,
    captureSource: MemberInputCapture
  ): TeamMcpNativeMemberCreationPort;
  nativeActions?(
    entry: MemberEntry,
    captureSource: MemberInputCapture
  ): TeamMcpNativeMemberActionPort;
  isSealed(): boolean;
  assertWriter(): void;
  beforeTeamAuthority?(entry: MemberEntry): void;
  assertCurrent(entry: MemberEntry): void;
  assertProviderAuthority?(
    entry: MemberEntry,
    onCurrent?: CapturedProviderCurrent
  ): 'current' | 'roster-not-applicable';
  captureInteractions(entry: MemberEntry): void;
  readRuntime: RuntimeOwner['readCapturedSession'];
  readCheckpoint: RuntimeOwner['readCheckpoint'];
  /** Required for the Claude turnless proof; absent means no fresh fallback. */
  readLineageCheckpoint?: RuntimeOwner['readLineageCheckpoint'];
  observe: RuntimeOwner['observeProviderActivity'];
  observeProcessOutput?: RuntimeOwner['observeProcessOutput'];
  onProgress(entry: MemberEntry): void;
  /** Captured Host opt-in per provider; no per-role restrictions. */
  promptSuggestionProviders?: readonly PromptSuggestionProvider[];
  onPromptSuggestion?: (notice: CapturedPromptSuggestionNotice) => void;
}): RuntimeOwnerOptions['driverFactory'] {
  const beforeTeamAuthority = options.beforeTeamAuthority;
  const open = async (
    request: Parameters<RuntimeOwnerOptions['driverFactory']['open']>[0],
    assertAllocation?: () => void,
    prepared?: PreparedRuntimeMemberProvider,
    launchPreparation?: PreparedRuntimeMemberLaunch
  ): ReturnType<RuntimeOwnerOptions['driverFactory']['open']> => {
    const observeOpen = createRuntimeOpenDiagnostic({
      profileId: options.profileId,
      configuration: request,
      source: 'factory',
    });
    let openPhase: RuntimeOpenPhase = 'selection';
    try {
      const config = {
        tenantId: request.tenantId,
        projectId: request.projectId,
        sessionId: request.sessionId,
        generation: request.generation,
        configRevision: request.configRevision,
        requiredCapabilities: request.requiredCapabilities,
      };
      const entry = [...options.entries.values()].find(
        (candidate) => runtimeDigest(candidate.config) === runtimeDigest(config)
      );
      if (!entry || options.isSealed() || entry.provider || !assertAllocation)
        throw new RuntimeOwnerError('hold');
      const runtimeTransport = entry.profile.runtimeTransport
        ? options.modelReadiness?.captureRuntimeTransport?.(entry.profile.runtimeTransport) : undefined;
      if (entry.profile.runtimeTransport && !runtimeTransport) throw new RuntimeOwnerError('hold');
      const claudeConnection = entry.profile.provider === 'claude' && entry.profile.claudeConnection
        ? options.modelReadiness?.captureClaudeConnection?.(entry.profile.claudeConnection) : undefined;
      if (entry.profile.provider === 'claude' && entry.profile.claudeConnection && !claudeConnection)
        throw new RuntimeOwnerError('hold');
      claudeConnection?.assertScope(entry.team.connection.readRoster().savedSettings?.cwd ??
        entry.team.definition.savedSettings?.cwd ?? entry.profile.cwd);
      if (
        options.retainedWindowsLaunch &&
        (entry.profile.provider !== 'opencode' || entry.profile.nativeGeneration !== 'v2')
      ) {
        if (!launchPreparation || launchPreparation.entry !== entry)
          throw new RuntimeOwnerError('hold');
        launchPreparation.assertCurrent();
      }
      if (entry.profile.provider === 'opencode') {
        if (!prepared || prepared.entry !== entry) throw new RuntimeOwnerError('hold');
        prepared.assertCurrent();
      } else if (prepared) throw new RuntimeOwnerError('hold');
      // A selected V2 member must never fall through to the legacy V1 provider.
      // The owned embedded engine is selected by trusted composition only.
      // Other V2 execution surfaces still require an explicitly injected owner.
      if (
        entry.profile.provider === 'opencode' &&
        entry.profile.nativeGeneration === 'v2' &&
        !options.createProvider &&
        !(entry.profile.protocolRevision === '2.1.4' && entry.profile.embedded)
      )
        throw new RuntimeOwnerError('hold');
      openPhase = 'authority';
      const authority = captureMemberProviderAuthority({
        entry,
        request,
        profileId: options.profileId,
        hostIncarnation: options.hostIncarnation,
        assertAllocation,
        assertWriter: options.assertWriter,
        ...(options.assertProviderAuthority
          ? {
              assertProviderAuthority: (onCurrent?: CapturedProviderCurrent) =>
                onCurrent
                  ? options.assertProviderAuthority!(entry, onCurrent)
                  : options.assertProviderAuthority!(entry),
            }
          : {}),
        ...(beforeTeamAuthority ? { beforeTeamAuthority: () => beforeTeamAuthority(entry) } : {}),
        assertCurrent: () => options.assertCurrent(entry),
        readRuntime: () => options.readRuntime(entry.binding),
      });
      authority.assertCurrent();
      const readinessLaunch =
        entry.profile.provider === 'opencode' ? options.readinessLaunch?.(entry) : undefined;
      const readinessFileKey = readinessLaunch
        ? takeMemberModelReadinessFileKey({
            launch: readinessLaunch,
            entry,
            config,
            hostIncarnation: options.hostIncarnation,
            assertCurrent: authority.assertCurrent,
          })
        : undefined;
      if (prepared && readinessFileKey !== prepared.readinessFileKey)
        throw new RuntimeOwnerError('hold');
      openPhase = 'worktree';
      await assertRuntimeWorktree(entry);
      openPhase = 'authority';
      authority.assertCurrent();
      assertAllocation();
      openPhase = 'model-readiness';
      const readiness = (() => {
        if (entry.profile.provider !== 'opencode') return undefined;
        const launch = readinessLaunch;
        if (!launch) throw new RuntimeOwnerError('hold');
        const team = entry.team,
          owner = team.owner;
        const assertCaptured = () => {
          if (entry.team !== team || team.owner !== owner) throw new RuntimeOwnerError('forbidden');
        };
        const authorityTiming: ModelReadinessAuthorityTiming = {};
        const defaultAllocation = readDefaultFreshAllocationContinuation(assertAllocation, entry);
        const assertCurrent = () => {
          assertCaptured();
          let active = true,
            invoked = false;
          let allocationMs: number | undefined;
          const endProvider = beginModelReadinessAuthorityTiming(authorityTiming, 'provider');
          const onCurrent: CapturedProviderCurrent | undefined = defaultAllocation
            ? (owner, binding) => {
                if (!active || invoked) throw new RuntimeOwnerError('forbidden');
                invoked = true;
                const endAllocation = beginModelReadinessAuthorityTiming(
                  authorityTiming,
                  'allocation'
                );
                try {
                  defaultAllocation(owner, binding);
                } finally {
                  allocationMs = endAllocation?.();
                }
              }
            : undefined;
          try {
            if (onCurrent) authority.assertCurrent(onCurrent);
            else authority.assertCurrent();
          } finally {
            active = false;
            // The provider interval retains the shared unlock, excluding only the original allocation checks.
            if (invoked) endProvider?.({ nestedAllocationMs: allocationMs });
            else endProvider?.();
          }
          if (!invoked) {
            const endAllocation = beginModelReadinessAuthorityTiming(authorityTiming, 'allocation');
            try {
              assertAllocation();
            } finally {
              endAllocation?.();
            }
          }
          assertCaptured();
        };
        // Generic allocation may read a separate Launch store; only the nominal default guard joins Team.
        return consumeMemberModelReadiness({
          ...(options.modelReadiness ? { management: options.modelReadiness } : {}),
          ...(prepared ? { preparedAccount: prepared.account } : {}),
          launch,
          entry,
          hostIncarnation: options.hostIncarnation,
          assertCurrent,
          authorityTiming,
          ...(readinessFileKey ? { fileKey: readinessFileKey } : {}),
        });
      })();
      const setupCurrent = () => {
        try {
          prepared?.assertRuntimeCurrent();
          // canAllocate closes its authority check immediately before this synchronous read.
          const state = options.readRuntime(entry.binding);
          if (state.record?.phase === 'opening' && !state.attached) {
            try {
              readiness?.assertCurrent();
            } catch (error) {
              observeOpen('model-readiness', error);
              return false;
            }
          }
          return true;
        } catch {
          return false;
        }
      };
      const canAllocate = () => authority.canAllocate() && setupCurrent();
      openPhase = 'bindings';
      entry.endpointExpiresAtMs = Date.now() + (entry.profile.mcpLifetimeMs ?? 24 * 60 * 60 * 1000);
      // Input capture always belongs to this immutable target, never the lead that created it.
      const binding = structuredClone(entry.binding),
        delivery = structuredClone(entry.delivery),
        capturedConfig = structuredClone(request),
        owner = entry.team.owner,
        principalId = entry.profile.principalId;
      const observeProcessOutput = options.observeProcessOutput;
      const assertProcessSource = () => {
        if (options.isSealed()) throw new RuntimeOwnerError('forbidden');
        authority.assertCurrent();
      };
      const captureSource: MemberInputCapture = (requireLead = false) =>
        captureNativeInputAuthority({
          binding,
          profileId: options.profileId,
          hostIncarnation: options.hostIncarnation,
          config: capturedConfig,
          readRuntime: () => options.readRuntime(binding),
          captureTeam: (raw) =>
            owner.captureNativeMcpAuthority(principalId, delivery, raw, requireLead),
          assertCurrent: authority.assertCurrent,
        });
      const goalConnection = createNativeGoalConnection({
        entry,
        profileId: options.profileId,
        hostIncarnation: options.hostIncarnation,
        readRuntime: options.readRuntime,
        entries: options.entries,
        ownerStorageRoot: options.storageRoot,
        ...(options.initialRuntimeMembers
          ? { initialRuntimeMembers: options.initialRuntimeMembers }
          : {}),
        ...(options.readInitialRuntimeObservations
          ? { readInitialRuntimeObservations: options.readInitialRuntimeObservations }
          : {}),
        isCurrent: (selected) => {
          try {
            options.assertCurrent(selected);
            return true;
          } catch {
            return false;
          }
        },
        config: capturedConfig,
        assertCurrent: authority.assertCurrent,
        onProgress: () => options.onProgress(entry),
      });
      const groups = options.groups?.(entry, captureSource, authority.isCurrent);
      const crossTeam = options.crossTeam?.(entry, authority.isCurrent),
        workSync = options.workSync?.(entry, goalConnection.captureWorkSync, {
          principalId,
          readRuntime: () => options.readRuntime(binding),
          captureTeam: goalConnection.captureWorkSyncTeam,
          assertCurrent: authority.assertCurrent,
          settleDeliveries: async () => {
            authority.assertCurrent();
            await options.settleDeliveries(entry, authority.assertCurrent);
            authority.assertCurrent();
          },
        }),
        nativeMemberActions = options.nativeActions?.(entry, captureSource),
        nativeMemberCreation = options.nativeCreation?.(entry, captureSource);
      if (workSync) entry.settleWorkSync = workSync.settleAccepted;
      const connection = {
        ...owner.connect(principalId),
        execute: goalConnection.execute,
        lookup: goalConnection.lookup,
        ...(goalConnection.executePrepared
          ? { executePrepared: goalConnection.executePrepared }
          : {}),
        goals: goalConnection.goals,
        ...(groups ? { groups } : {}),
        ...(crossTeam ? { crossTeam } : {}),
        ...(workSync ? { workSync } : {}),
        ...(nativeMemberActions ? { nativeMemberActions } : {}),
        ...(nativeMemberCreation ? { nativeMemberCreation } : {}),
        process: createMemberProcessMcpPort({
          entry,
          ...(options.processCustody ? { native: options.processCustody } : {}),
          ...((entry.profile.provider !== 'opencode' || entry.profile.nativeGeneration !== 'v2') &&
          entry.profile.windowsBroker?.capability === 'service-scopes-v1' &&
          options.retainedWindowsLaunch
            ? { windows: options.retainedWindowsLaunch.registeredProcesses }
            : {}),
          assertCurrent: authority.assertCurrent,
          assertAllocatedCurrent: authority.assertAllocatedCurrent,
          captureSource,
        }),
      };
      openPhase = 'endpoint';
      const endpoint = await startTeamMcpEndpoint({
        connection,
        binding: delivery,
        expiresAtMs: entry.endpointExpiresAtMs,
        isCurrentBinding: readiness ? canAllocate : authority.canAllocate,
      });
      entry.endpoint = endpoint;
      try {
        openPhase = 'provider-prepare';
        authority.assertCurrent();
        assertAllocation();
        readiness?.assertCurrent();
        const selected = entry.team.definition.members.find(
          (candidate) => candidate.memberId === binding.memberId
        );
        if (!selected) throw new RuntimeOwnerError('hold');
        const evidence = createMemberEvidenceCapture({
          entry,
          request,
          ownerStorageRoot: options.storageRoot,
          profileId: options.profileId,
          hostIncarnation: options.hostIncarnation,
          principalId: options.principalId,
          windows: options.windows,
          assertCurrent: authority.assertCurrent,
          readRuntime: options.readRuntime,
        });
        const subagents = createClaudeSubagents({
          entry,
          isCurrent: authority.isCurrent,
          readRuntime: options.readRuntime,
          observe: options.observe,
        });
        const promptSuggestions =
          options.onPromptSuggestion &&
          (entry.profile.provider === 'claude' || entry.profile.provider === 'codex') &&
          options.promptSuggestionProviders?.includes(entry.profile.provider)
            ? createCapturedPromptSuggestionBinding({
                entry,
                isCurrent: authority.isCurrent,
                readRuntime: options.readRuntime,
                publish: options.onPromptSuggestion,
              })
            : undefined;
        const attachmentDelivery = createMemberAttachmentPort({
          entry,
          storageRoot: options.storageRoot,
          assertCurrent: authority.assertCurrent,
          readRuntime: options.readRuntime,
        });
        launchPreparation?.assertCurrent();
        const processOrigin = launchPreparation
          ? launchPreparation.processOrigin
          : options.captureProcessOrigin?.(entry);
        const restored = await prepareRestoredProfile(entry, () => {
          authority.assertCurrent();
          assertAllocation();
        });
        const claudeCheckpointSource =
          entry.profile.provider === 'claude' && request.checkpointRef !== undefined
            ? createClaudeCheckpointSource({
                entry,
                request,
                restored,
                profileId: options.profileId,
                hostIncarnation: options.hostIncarnation,
                readRuntime: options.readRuntime,
                readLineageCheckpoint:
                  options.readLineageCheckpoint ??
                  (() => {
                    throw new RuntimeOwnerError('hold');
                  }),
                assertCurrent: authority.assertCurrent,
                assertAllocation,
              })
            : undefined;
        openPhase = 'provider-create';
        const provider = (
          options.createProvider ??
          (entry.profile.provider === 'claude'
            ? createClaudeMemberProvider
            : entry.profile.provider === 'codex'
              ? createCodexMemberProvider
              : entry.profile.nativeGeneration === 'v2'
                ? createOpenCodeV2EmbeddedMemberProvider
                : createOpenCodeMemberProvider)
        )({
          profile: entry.profile,
          ...(restored
            ? { restored: { profile: restored, attachments: memberAttachmentPolicy(restored) } }
            : {}),
          ...(claudeConnection ? { claudeConnection } : {}),
          ...(runtimeTransport ? { runtimeTransport } : {}),
          ...(prepared
            ? {
                preparedOpenCodeAccount: prepared.account,
                observePreparedOpenCode: prepared.observe,
                ...(prepared.checkpoint ? { preparedOpenCodeCheckpoint: prepared.checkpoint } : {}),
                ...(prepared.memberBinding ? { preparedOpenCodeBinding: prepared.memberBinding } : {}),
              }
            : {}),
          ...(processOrigin ? { processOrigin } : {}),
          ...(launchPreparation ? { preparedLauncher: launchPreparation.launcher } : {}),
          request,
          endpoint,
          connection,
          ...(options.processCustody ? { processCustody: options.processCustody } : {}),
          ...((entry.profile.provider !== 'opencode' || entry.profile.nativeGeneration !== 'v2') &&
          options.retainedWindowsLaunch
            ? { retainedWindowsLaunch: options.retainedWindowsLaunch }
            : {}),
          instructions: memberInitialInstructions(
            selected.name,
            selected.role,
            delivery.teamName,
            entry.profile.cwd
          ),
          ...evidence,
          attachments: attachmentDelivery.port,
          ...(promptSuggestions ? { promptSuggestions } : {}),
          ...(subagents ? { subagents } : {}),
          isCurrent: prepared
            ? () => {
                try {
                  // Display polling reuses this prepared source's recent full proof.
                  if (!inDisplayRead()) prepared.assertRuntimeCurrent();
                  else if (!displayCurrent(prepared, 'runtime-source', () =>
                    prepared.assertRuntimeCurrent(), entry.endpointExpiresAtMs)) return false;
                  return authority.isCurrent();
                } catch {
                  return false;
                }
              }
            : authority.isCurrent,
          canAllocate: readiness ? canAllocate : authority.canAllocate,
          ...(readiness?.kind === 'preparation' && readiness.assertReadinessCredential
            ? { assertReadinessCredential: readiness.assertReadinessCredential }
            : {}),
          ...(readinessFileKey ? { readinessFileKey: readinessFileKey.proof } : {}),
          canCaptureRegisteredProcess: authority.isCurrent,
          readCheckpoint: options.readCheckpoint,
          ...(observeProcessOutput && entry.profile.provider !== 'opencode'
            ? {
                observeProcessOutput: (observation) => {
                  try {
                    assertProcessSource();
                    observeProcessOutput(binding, capturedConfig, observation, assertProcessSource);
                  } catch {
                    /* Diagnostics cannot change the original process outcome. */
                  }
                },
              }
            : {}),
          ...(claudeCheckpointSource
            ? {
                readCheckpointSource: claudeCheckpointSource.read,
                proveTurnlessCheckpoint: claudeCheckpointSource.turnless,
              }
            : {}),
          onProgress: () => {
            // Native SDK push may precede the Runtime result's durable settlement.
            // Recheck once through this existing feed callback, without polling.
            promptSuggestions?.flushPending();
            options.onProgress(entry);
          },
        });
        openPhase = 'interactions';
        options.captureInteractions(entry);
        entry.provider = provider;
        openPhase = 'driver-open';
        const opened = await provider.factory.open(request);
        openPhase = 'driver-wrap';
        const source = opened.driver;
        return {
          ...opened,
          driver: {
            sessionRef: source.sessionRef,
            submit: (input) => source.submit(attachmentDelivery.prepareInput(input)),
            observe: () => source.observe(),
            respondToInteraction: (reference, reply) =>
              source.respondToInteraction(reference, reply),
            interrupt: (operation) => source.interrupt(operation),
            checkReadiness: () => source.checkReadiness(),
            checkpoint: () => source.checkpoint(),
            close: () => source.close(),
          },
        };
      } catch (error) {
        observeOpen(openPhase, error);
        endpoint.revoke();
        await endpoint.close();
        throw error;
      }
    } catch (error) {
      observeOpen(openPhase, error);
      throw error;
    }
  };
  return {
    open,
    prepareOpen: (request, context) =>
      prepareRuntimeOpenCodeMember(options, request, context, open),
  };
}
