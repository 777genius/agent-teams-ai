import { assertRuntimeAccountTemplateViewOriginal, type RuntimeAccountTemplateView } from './runtimeAccountTemplateView.js';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { withCheckBracket } from '../adapters/fs/verificationPass.js';
import { reportUnexpectedHostHold } from './reportUnexpectedHostHold.js';
import { takeRuntimeSourceRefusalSite } from './runtimeSourceRefusalSite.js';
import { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';
import { RuntimeSourceIndex } from './RuntimeSourceIndex.js';
import { ManagementFingerprintIdentity } from './ManagementFingerprintIdentity.js';
import { RuntimeFingerprintHistory } from './RuntimeFingerprintHistory.js';
import { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import { managementDigest, managementValuesEqual } from '../management/identity.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { PrepareRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { FileManagementCommandStore } from '../adapters/providers/FileManagementCommandStore.js';
import { capturedNativeProcessFactory } from '../adapters/providers/capturedNativeProcessFactory.js';
import { RuntimeSourceNativeVersion } from '../adapters/providers/RuntimeSourceNativeVersion.js';
import type { TeamHostProfile } from './teamHostProfile.js';
import type { ProviderOAuthSnapshot } from '../management/contracts.js';
import type { RegisteredProcessRootSource } from '../process/registeredProcessContracts.js';
import type {
  HostWindowsLaunch,
  PreparedHostLauncher,
} from '../owned-process/HostWindowsLaunch.js';
import { providerManagementProfileSchema } from '../management/profile.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { ProviderModelProbePreparationPorts } from './ProviderModelProbePreparation.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
import type { OpenCodeCatalogPhase } from '../adapters/providers/createClaudeCloseDiagnostic.js';
import type { CapturedNativeProcessFactory } from '../adapters/providers/capturedNativeProcessFactory.js';
import type { OpenCodeManagementHost } from '../adapters/providers/OpenCodeManagementHost.js';
import type { OpenCodeV2ManagementHost } from '../adapters/providers/OpenCodeV2ManagementHost.js';
import type { createOpenCodeV2CredentialOperation } from '../adapters/providers/OpenCodeV2CredentialOperation.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';
import type { ProviderManagementCatalog } from '../management/contracts.js';
import type { OpenCodeCatalogReadLanes } from './OpenCodeCatalogReadLanes.js';
import type {
  CredentialCommand,
  CredentialTarget,
  CredentialCommandOwner,
} from '../management/CredentialCommandOwner.js';
import type { PreparedManagementTarget } from '../management/PreparedManagementTarget.js';
import type { PreparedManagementTargets } from '../management/PreparedManagementTargets.js';
import type { PreparedOpenCodeAccount } from '../adapters/providers/PreparedOpenCodeAccount.js';
import type { CapturedOpenCodeV2Key } from '../adapters/providers/OpenCodeV2CredentialScope.js';
import type { ClaudeManagementCoordinator } from './ClaudeManagementCoordinator.js';
import type { CodexManagementCoordinator } from './CodexManagementCoordinator.js';
import type { ClaudeAuthenticationCoordinator } from './ClaudeAuthenticationCoordinator.js';
import type { OpenCodeV2CredentialHistory } from './OpenCodeV2CredentialHistory.js';
import type { ManagementResourceFence } from '../management/ManagementResourceFence.js';
import type { ManagementTarget } from '../management/commandRecords.js';
import type { prepareOpenCodeProbeAccount } from './openCodeProbeAccount.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type {
  ModelProbeInput,
  NativeModelProbePurpose,
  NativeModelProbe,
  ModelProbePreparation,
} from '../management/ModelProbeOwner.js';
import type { LocalModelReadinessOrigin } from '../management/commandRecords.js';
import type { OpenCodeV1Coordination } from '../adapters/providers/OpenCodeCoordinationProbe.js';

type ProcessSelection = ProviderProbeProcessSelection;
export type ProviderOperationArguments<T> = T extends (
  ports: never,
  ...parameters: infer P
) => unknown
  ? P
  : never;
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type {
  PreparedRuntimeSourceLauncher,
  PreparedRuntimeSourceManagement,
  RuntimeSourceManagementOriginal,
} from './runtimeSourceContracts.js';
import type { InstalledRuntimeSourceAuthority } from './readProfile.js';
import type { CatalogPreparationPhase } from '../diagnostics/catalogFailure.js';

async function settledPreparation<T>(flight: {
  result: Promise<T>;
  settlement: Promise<Readonly<{ confirmed: boolean }>>;
}): Promise<T> {
  // The flight already ran its synchronous checks, so a site set by them is still unread here.
  const [result, settlement] = await Promise.allSettled([flight.result, flight.settlement]);
  const site = takeRuntimeSourceRefusalSite();
  if (site && result.status !== 'fulfilled') reportUnexpectedHostHold(`preparation.refused.${site}`, result.reason);
  if (settlement.status !== 'fulfilled' || !settlement.value.confirmed) {
    // Name which half refused: an unconfirmed settlement and a rejected one read the same.
    reportUnexpectedHostHold(
      settlement.status === 'fulfilled'
        ? `preparation.settlement.unconfirmed.${result.status === 'fulfilled' ? 'result' : 'failed'}`
        : 'preparation.settlement.rejected',
      settlement.status === 'fulfilled'
        ? result.status === 'fulfilled'
          ? new Error('unconfirmed')
          : result.reason
        : settlement.reason
    );
    throw new ManagementCommandError('held');
  }
  if (result.status !== 'fulfilled') {
    reportUnexpectedHostHold('preparation.result', result.reason);
    throw result.reason;
  }
  return result.value;
}

/** Restore protected source profiles before any existing operation may allocate a native child. */
export function createHostProviderManagementComposition(
  profile: TeamHostProfile,
  assertWriter: () => void,
  onOAuthProgress: (snapshot: ProviderOAuthSnapshot) => void,
  processCustody?: RegisteredProcessRootSource,
  assertCleanupWriter = assertWriter,
  retainedWindowsLaunch?: HostWindowsLaunch,
  sourceAuthority?: InstalledRuntimeSourceAuthority
) {
  // Presence reads must not create stores before an unrelated Team namespace is admitted.
  assertWriter();
  const originalHost = structuredClone(profile);
  let originalLost = false;
  const assertHostOriginal = () => {
    if (originalLost) throw new ManagementCommandError('held');
    let step = 'writer';
    try {
      assertCleanupWriter();
      step = 'profile';
      if (!managementValuesEqual(profile, originalHost)) throw new ManagementCommandError('held');
    } catch (error) {
      originalLost = true;
      // A lost Host original holds every later management command; name its first cause.
      reportUnexpectedHostHold(`host.original.${step}`, error);
      throw error;
    }
  };
  const needsSources =
    Boolean(profile.management?.length) ||
    ['runtime-sources', 'management-commands'].some((name) => {
      try {
        lstatSync(join(profile.owner.storageRoot, name));
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }
    });
  const hasRuntimeProfiles = profile.runtime?.members.some(
    (member) =>
      member.provider !== 'opencode' ||
      member.nativeGeneration !== 'v2' ||
      (member.protocolRevision === '2.1.4' && member.embedded !== undefined)
  );
  const hasCreationProfile =
    profile.creation &&
    profile.runtime?.providerTemplates?.some(
      (row) =>
        row.provider === 'claude' ||
        (row.provider === 'opencode' &&
          row.nativeGeneration === 'v2' &&
          row.protocolRevision === '2.1.4' &&
          row.embedded !== undefined)
    );
  assertWriter();
  const originalTemplates = structuredClone(profile.runtime?.providerTemplates ?? []);
  const commands =
    needsSources || hasRuntimeProfiles || hasCreationProfile || originalTemplates.length > 0
      ? new FileManagementCommandStore(profile.owner.storageRoot)
      : undefined;
  let hasCommands = false;
  for (const _command of commands?.list() ?? []) {
    hasCommands = true;
    break;
  }
  const createProcess: CapturedNativeProcessFactory = (selected, current, custody) =>
    capturedNativeProcessFactory(retainedWindowsLaunch, undefined, undefined,
      selected.runtimeTransport ? management?.captureRuntimeTransport(selected.runtimeTransport) : undefined
    )(selected, current, custody);
  const runtimeHistory = new RuntimeFingerprintHistory(profile.owner.storageRoot, assertWriter);
  const identity = commands
    ? new ManagementFingerprintIdentity(
        profile.owner.storageRoot,
        { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId },
        assertCleanupWriter,
        commands,
        () => sources?.assertFingerprintIdentityCreationEligible(),
        (descriptor) => runtimeHistory.assertCompatible(descriptor)
      )
    : undefined;
  const captureFingerprintIdentity = (descriptor?: Readonly<SecretFingerprintKdf>) => {
    assertWriter();
    if (!identity) throw new ManagementCommandError('held');
    const captured =
      descriptor === undefined ? identity.capture() : identity.observeExistingHeader(descriptor);
    assertWriter();
    return captured;
  };
  const sources: RuntimeSourceIndex | undefined = needsSources
    ? new RuntimeSourceIndex(profile, assertWriter, {
        assertCleanupWriter,
        captureFingerprintIdentity,
        assertClaudeConnection: (reference) => {
          if (!management) throw new ManagementCommandError('held');
          management.claude.captureConnection(reference);
        },
        assertRuntimeTransport: (seed, reference) => {
          const transport = management?.captureRuntimeTransport(reference);
          if (!transport) throw new ManagementCommandError('held');
          transport.assertSeed({ provider: seed.provider, profileId: seed.profileId,
            configRevision: seed.configRevision });
        },
        ...(sourceAuthority ? { sourceAuthority } : {}),
        captureOriginalFingerprintIdentity: (saved) => {
          if (!identity) throw new ManagementCommandError('held');
          return identity.captureOriginal(saved);
        },
        ...(processCustody ? { processCustody } : {}),
        ...(retainedWindowsLaunch
          ? {
              prepareNativeCheck: (seed, candidate, assertPreparing) => {
                const original = structuredClone({ seed, candidate });
                const header = captureFingerprintIdentity();
                const assertOriginal = () => {
                  assertHostOriginal();
                  header.assertCurrent();
                  if (!managementValuesEqual({ seed, candidate }, original))
                    throw new ManagementCommandError('held');
                };
                const flight = retainedWindowsLaunch.prepareLauncher({
                  identity: header,
                  assertOriginal,
                  assertPreparing,
                });
                return {
                  settlement: flight.settlement,
                  result: flight.result.then((prepared) => {
                    prepared.assertProcessOrigin();
                    assertPreparing();
                    const factory = capturedNativeProcessFactory(
                      retainedWindowsLaunch,
                      undefined,
                      prepared
                    );
                    return Object.freeze({
                      assertCurrent: () => {
                        assertOriginal();
                        prepared.assertCurrent();
                      },
                      create: (current: () => boolean) => {
                        assertOriginal();
                        prepared.assertCurrent();
                        return new RuntimeSourceNativeVersion(
                          seed,
                          candidate,
                          current,
                          processCustody,
                          factory
                        );
                      },
                    });
                  }),
                };
              },
            }
          : {}),
      })
    : undefined;
  identity?.initialize(() => true);
  const required =
    profile.management?.length || hasCommands || hasRuntimeProfiles || hasCreationProfile;
  let templates: PreparedRuntimeRecipeTemplates | undefined;
  const accountProofs = new WeakMap<RuntimeAccountTemplateView, PreparedRuntimeRecipeTemplates>();
  const assertTemplatesCurrent = () => {
    assertCleanupWriter();
    if (!managementValuesEqual(profile.runtime?.providerTemplates ?? [], originalTemplates))
      throw new ManagementCommandError('held');
  };
  const prepareTemplates: PrepareRuntimeRecipeTemplates = async (
    providers,
    assertPreparationCurrent,
    descriptor,
    accountView
  ) => {
    const selected = [...providers];
    const originalDescriptor =
      descriptor === undefined ? undefined : secretFingerprintKdfSchema.parse(descriptor);
    const preparing = () => {
      assertWriter();
      const checked: unknown = assertPreparationCurrent();
      if (checked !== undefined) {
        void Promise.resolve(checked).catch(() => {});
        throw new ManagementCommandError('held');
      }
      assertTemplatesCurrent();
      if (accountView) assertRuntimeAccountTemplateViewOriginal(accountView, profile);
      assertWriter();
    };
    preparing();
    if (selected.length === 0) return undefined;
    const captured = captureFingerprintIdentity(originalDescriptor);
    const retained = accountView ? accountProofs.get(accountView) : templates;
    return PreparedRuntimeRecipeTemplates.prepareSelected({
      templates: accountView?.templates ?? originalTemplates,
      providers: selected,
      identity: captured,
      ...(retained ? { previous: retained } : {}),
      assertCurrent: () => {
        assertTemplatesCurrent();
        if (accountView) assertRuntimeAccountTemplateViewOriginal(accountView, profile);
      },
      assertPreparationCurrent: preparing,
      publish(build) {
        preparing();
        const next = build(accountView ? accountProofs.get(accountView) : templates);
        preparing();
        if (accountView) accountProofs.set(accountView, next);
        else templates = next;
        return next;
      },
    });
  };
  const captureTemplates = () => {
    if (originalTemplates.length === 0) return undefined;
    if (!templates) {
      assertTemplatesCurrent();
      throw new ManagementCommandError('held');
    }
    templates.assertCurrent();
    return templates;
  };
  const captureProcessPreparation: CaptureProviderProcessPreparation = (
    input,
    raw,
    runtimeOriginal,
    expectedOrigin
  ) => {
    assertWriter();
    assertHostOriginal();
    const coordinates = { profileId: input.profileId, configRevision: input.configRevision };
    const rawOriginal = raw === undefined ? undefined : structuredClone(raw);
    const expected = expectedOrigin === undefined ? undefined : structuredClone(expectedOrigin);
    if (retainedWindowsLaunch && expected?.origin.kind === 'runtime' && !runtimeOriginal)
      throw new ManagementCommandError('held');
    // An explicit runtime original also owns absence; its synthetic profile is not a management slot.
    const managementOriginal = runtimeOriginal
      ? undefined
      : sources?.captureManagementLauncherSourceSelection(coordinates, raw);
    const selection = runtimeOriginal ? runtimeOriginal.selection : managementOriginal?.selection;
    let lost = false;
    const assertOriginal = () => {
      if (lost) throw new ManagementCommandError('held');
      let step = 'host';
      try {
        assertHostOriginal();
        step = 'runtime';
        runtimeOriginal?.assertCurrent();
        step = 'management';
        managementOriginal?.assertCurrent();
        step = 'input';
        if (
          input.profileId !== coordinates.profileId ||
          input.configRevision !== coordinates.configRevision ||
          !managementValuesEqual({ raw }, { raw: rawOriginal }) ||
          !managementValuesEqual({ origin: expectedOrigin }, { origin: expected })
        )
          throw new ManagementCommandError('held');
      } catch (error) {
        lost = true;
        if (step !== 'host') reportUnexpectedHostHold(`selection.original.${step}`, error);
        throw error;
      }
    };
    assertOriginal();
    return Object.freeze({
      prepare: async (assertOperation, prepareTarget, parentDeadline, observePreparation) => {
        const observe = (phase: CatalogPreparationPhase) => {
          try { observePreparation?.(phase); } catch { /* Observation cannot replace original preparation. */ }
        };
        let preparedSource: PreparedRuntimeSourceManagement | undefined;
        let preparedRuntime: PreparedRuntimeSourceLauncher | undefined;
        const captured: { header?: CapturedHostFingerprintIdentity; cutoff?: number | undefined } = {};
        // Each guard is one check bracket: the draft and source checks it repeats run in full
        // once on each side instead of once per nested original (withCheckBracket).
        const stable = () => withCheckBracket(() => {
          assertOriginal();
          captured.header?.assertCurrent();
          preparedSource?.assertCurrent();
          preparedRuntime?.assertCurrent();
          assertOriginal();
        });
        const preparing = () => withCheckBracket(() => {
          stable();
          try {
            assertOperation();
          } catch (error) {
            reportUnexpectedHostHold('selection.operation', error);
            throw error;
          }
          if (captured.cutoff !== undefined && (!Number.isFinite(captured.cutoff) || Date.now() >= captured.cutoff)) {
            reportUnexpectedHostHold('selection.cutoff', new Error('expired'));
            throw new ManagementCommandError('held');
          }
          stable();
        });
        observe('prepare-source-failed');
        preparing();
        if (managementOriginal)
          preparedSource = await settledPreparation(managementOriginal.prepare(preparing));
        preparing();
        observe('prepare-target-profile-failed');
        const selectedRaw = preparedSource?.profile ?? rawOriginal;
        if (
          !selectedRaw ||
          selectedRaw.profileId !== coordinates.profileId ||
          selectedRaw.configRevision !== coordinates.configRevision
        )
          throw new ManagementCommandError('held');
        const selected = providerManagementProfileSchema.parse(structuredClone(selectedRaw));
        const selectedOriginal = structuredClone(selected);
        captured.cutoff = typeof parentDeadline === 'function' ? parentDeadline(selected) : parentDeadline;
        preparing();
        const target = await prepareTarget(selected, preparing, preparedSource);
        preparing();
        target.assertMatches(selected);
        const runtimeTransport = target.captureRuntimeTransport();
        if (managementOriginal?.selection) management?.admitRuntimeSourceProfile(selected);
        captured.header = captureFingerprintIdentity(target.fingerprintKdf);
        preparing();
        const inProcess = selected.provider === 'opencode' && selected.nativeGeneration === 'v2';
        if (runtimeOriginal && !inProcess) {
          observe('prepare-source-failed');
          preparedRuntime = await settledPreparation(runtimeOriginal.prepare(captured.header, preparing));
        }
        preparing();
        let launcher: PreparedHostLauncher | undefined;
        if (retainedWindowsLaunch && !inProcess) {
          observe('prepare-win-launcher-failed');
          launcher = await settledPreparation(
            retainedWindowsLaunch.prepareLauncher({
              identity: captured.header,
              assertOriginal: stable,
              assertPreparing: preparing,
              observePreparation: observe,
              ...(selection === undefined ? {} : { selection }),
              ...(captured.cutoff === undefined ? {} : { parentDeadlineMs: captured.cutoff }),
            })
          );
        }
        observe('prepare-final-current-failed');
        preparing();
        // Final BASE/source observation follows both real local preparation and the matching qualifier.
        const origin = runtimeOriginal
          ? preparedRuntime?.readProcessOrigin()
          : preparedSource?.processOrigin;
        if (expected !== undefined && !managementValuesEqual({ origin }, { origin: expected }))
          throw new ManagementCommandError('held');
        launcher?.assertProcessOrigin(origin);
        const assertCurrent = () => withCheckBracket(() => {
          stable();
          target.assertMatches(selected);
          launcher?.assertCurrent();
          if (!managementValuesEqual(selected, selectedOriginal))
            throw new ManagementCommandError('held');
          const currentOrigin = runtimeOriginal
            ? preparedRuntime?.readProcessOrigin()
            : preparedSource?.processOrigin;
          if (!managementValuesEqual({ origin: currentOrigin }, { origin }))
            throw new ManagementCommandError('held');
          launcher?.assertProcessOrigin(origin);
        });
        assertCurrent();
        preparing();
        return Object.freeze({
          profile: selected,
          assertCurrent,
          identity: managementDigest({
            origin: origin ?? null,
            launcher: launcher?.launcher ?? null,
          }),
          createProcess:
            inProcess || (!retainedWindowsLaunch && !runtimeTransport)
              ? undefined
              : capturedNativeProcessFactory(retainedWindowsLaunch, origin, launcher, runtimeTransport),
        });
      },
    });
  };
  let initialization: Promise<void> | undefined;
  const initialize = (): Promise<void> => {
    initialization ??= Promise.resolve().then(async () => {
      assertWriter();
      await sources?.initializeMetadata();
      assertWriter();
      // Structurally retained but ineligible sources remain held by their original derived IDs.
      const retainedSources = sources?.retainedManagementState();
      for (const unavailable of retainedSources?.unavailable ?? [])
        management?.retainUnavailableRuntimeSource(unavailable);
      // Team probe profiles are admitted by their exact request, avoiding unrelated startup KDFs.
      for (const retained of retainedSources?.profiles ?? [])
        management?.admitRuntimeSourceProfile(retained);
      assertWriter();
    });
    return initialization;
  };
  const management: ProviderManagementCoordinator | undefined = required
    ? new ProviderManagementCoordinator(
        profile.management ?? [],
        assertWriter,
        profile.owner.storageRoot,
        {
          onOAuthProgress,
          captureFingerprintIdentity,
          initializeProfiles: initialize,
          captureRuntimeSourceSelection: (selected) => {
            assertWriter();
            if (!selected.profileId.startsWith('runtime-source:')) return undefined;
            if (!sources) throw new ManagementCommandError('held');
            return sources.captureManagementLauncherSourceSelection(selected);
          },
          ...(sources
            ? {
                observeOriginalOpenCodeSource: (id, revision) =>
                  sources.observeOriginalOpenCodeSource(id, revision),
              }
            : {}),
          originalFingerprintIdentity: {
            observeExistingHeader: (descriptor) => {
              if (!identity) throw new ManagementCommandError('held');
              return identity.observeExistingHeader(descriptor);
            },
            captureOriginal: (saved) => {
              if (!identity) throw new ManagementCommandError('held');
              return identity.captureOriginal(saved);
            },
          },
          ...(processCustody ? { processCustody } : {}),
          createProcess,
          captureProcessPreparation,
        }
      )
    : undefined;
  return {
    sources: profile.management?.length || hasCommands ? sources : undefined,
    management,
    initialize,
    trackPreparation<T>(action: () => Promise<T>): Promise<T> {
      if (!management) return Promise.reject(new ManagementCommandError('held'));
      return management.trackPreparation(action);
    },
    async settlePreparations(): Promise<void> {
      if (initialization) await Promise.allSettled([initialization]);
    },
    captureFingerprintIdentity,
    captureTemplates,
    prepareTemplates,
  };
}

/** Required composition ports retain the actual Coordinator collections and callbacks. */
export interface ProviderManagementOperationPorts {
  readonly profiles: ReadonlyMap<string, OpenCodeManagementProfile>;
  readonly hosts: Map<string, OpenCodeManagementHost>;
  readonly hostSelections: WeakMap<OpenCodeManagementHost, string>;
  readonly v1EndpointOperations: Map<string, { tail: Promise<unknown>; pending: number }>;
  readonly v2Hosts: Map<string, OpenCodeV2ManagementHost>;
  readonly v2CatalogReads: OpenCodeCatalogReadLanes<
    OpenCodeManagementProfile,
    ProviderManagementCatalog
  >;
  readonly v2Keys: Map<string, ReturnType<typeof createOpenCodeV2CredentialOperation>>;
  readonly preparedCredentials: WeakMap<
    CredentialCommand,
    {
      target: PreparedManagementTarget;
      account: PreparedOpenCodeAccount;
      replaceAuth?: CapturedOpenCodeV2Key;
    }
  >;
  readonly replacing: Set<string>;
  readonly processCustody: RegisteredProcessRootSource | undefined;
  readonly captureProcessPreparation: CaptureProviderProcessPreparation | undefined;
  readonly initializeProfiles: (() => Promise<void>) | undefined;
  readonly captureRuntimeSourceSelection:
    | ((
        selected: Pick<ProviderManagementProfile, 'profileId' | 'configRevision'>
      ) => RuntimeSourceManagementOriginal | undefined)
    | undefined;
  readonly sealed: boolean;
  readonly claude: ClaudeManagementCoordinator;
  readonly codex: CodexManagementCoordinator;
  readonly claudeAuth: ClaudeAuthenticationCoordinator;
  readonly credentials: Pick<CredentialCommandOwner, 'pending'>;
  readonly targets: PreparedManagementTargets;
  readonly credentialHistory: OpenCodeV2CredentialHistory;
  readonly fence: ManagementResourceFence;
  prepareAccount: typeof prepareOpenCodeProbeAccount;
  createCredentialOperation: typeof createOpenCodeV2CredentialOperation;
  assertCurrent(): void;
  assertWriter(): void;
  assertTargetAvailable: ProviderManagementCoordinator['assertTargetAvailable'];
  admitTeamProbeProfile: ProviderManagementCoordinator['admitTeamProbeProfile'];
  admitRuntimeSourceProfile: ProviderManagementCoordinator['admitRuntimeSourceProfile'];
  prepareProfileTarget: ProviderManagementCoordinator['prepareProfileTarget'];
  select(profileId: string, configRevision: string): OpenCodeManagementProfile;
  target(profileId: string, configRevision: string, original?: ManagementTarget): CredentialTarget;
  credentialTarget(
    profile: OpenCodeManagementProfile,
    original?: ManagementTarget
  ): CredentialTarget;
  captureNativeSelection(input: {
    profileId: string;
    configRevision: string;
  }): ProviderProcessPreparation;
  selectProcess(profile: ProviderManagementProfile): ProcessSelection;
  getHost(profile: OpenCodeManagementProfile, selection: ProcessSelection): OpenCodeManagementHost;
  retireHost(profileId: string, host: OpenCodeManagementHost): Promise<boolean>;
  withV1Host<T>(
    profile: OpenCodeManagementProfile,
    operation: {
      deadline: number;
      commandId?: string;
      signal?: AbortSignal;
      originalHost?: OpenCodeManagementHost;
      isCurrent?: () => boolean;
      processSelection?: ProcessSelection;
    },
    action: (
      host: OpenCodeManagementHost,
      options: { signal: AbortSignal; timeoutMs: number }
    ) => Promise<T>
  ): Promise<T>;
  readV2Catalog(
    profile: OpenCodeManagementProfile,
    input: {
      profileId: string;
      configRevision: string;
      providerId?: string | undefined;
      includeModels?: boolean | undefined;
    },
    deadline: number,
    observe?: (phase: OpenCodeCatalogPhase) => void
  ): Promise<ProviderManagementCatalog>;
}

export type ProviderManagementLifecyclePorts = Pick<
  ProviderManagementOperationPorts,
  | 'assertWriter'
  | 'sealed'
  | 'hostSelections'
  | 'hosts'
  | 'captureProcessPreparation'
  | 'claude'
  | 'codex'
  | 'claudeAuth'
  | 'select'
  | 'withV1Host'
  | 'retireHost'
>;

export interface ProviderProcessPreparationPorts extends Pick<
  ProviderManagementOperationPorts,
  | 'assertCurrent'
  | 'captureProcessPreparation'
  | 'claude'
  | 'codex'
  | 'claudeAuth'
  | 'profiles'
  | 'prepareProfileTarget'
  | 'select'
  | 'targets'
  | 'processCustody'
  | 'withV1Host'
  | 'retireHost'
  | 'replacing'
  | 'hosts'
> {
  readonly createProcess: CapturedNativeProcessFactory | undefined;
  readonly captureProcess:
    | ((
        profile: ProviderManagementProfile,
        origin?: RuntimeSourceProcessOrigin
      ) => CapturedNativeProcessFactory)
    | undefined;
  selectedProfile(input: {
    profileId: string;
    configRevision: string;
  }): ProviderManagementProfile | undefined;
  selectProcess(
    profile: ProviderManagementProfile,
    origin?: RuntimeSourceProcessOrigin
  ): ProcessSelection;
  captureNativeSelection(
    input: { profileId: string; configRevision: string },
    raw?: ProviderManagementProfile,
    source?: RuntimeLauncherSourceOriginal,
    expectedOrigin?: RuntimeSourceProcessOrigin
  ): ProviderProcessPreparation;
  prepareNativeSelection(
    input: { profileId: string; configRevision: string },
    current: () => void,
    raw?: ProviderManagementProfile,
    source?: RuntimeLauncherSourceOriginal,
    expectedOrigin?: RuntimeSourceProcessOrigin,
    parentDeadlineMs?: number
  ): Promise<PreparedProviderProcessSelection>;
  prepareProbe(
    input: ModelProbeInput,
    isCurrent: () => boolean,
    purpose?: NativeModelProbePurpose,
    selection?: ProcessSelection
  ): NativeModelProbe;
  probePorts(
    profile: OpenCodeManagementProfile,
    input: ModelProbeInput,
    selection?: ProcessSelection
  ): ProviderModelProbePreparationPorts;
  createHost(
    profile: OpenCodeManagementProfile,
    selection: ProcessSelection,
    coordination?: OpenCodeV1Coordination
  ): OpenCodeManagementHost;
  prepareProbeAdmission(
    input: ModelProbeInput,
    current: () => void,
    purpose?: NativeModelProbePurpose,
    origin?: LocalModelReadinessOrigin,
    selection?: ProcessSelection
  ): Promise<{
    account: PreparedOpenCodeAccount | undefined;
    prepare: ModelProbePreparation;
  }>;
  retainPreparation<T>(action: () => Promise<T>): Promise<T>;
}

export type ProviderProbeProcessSelection = {
  createProcess: CapturedNativeProcessFactory | undefined;
  identity: string;
  assertCurrent(): void;
};

export type PreparedProviderProcessSelection = ProviderProbeProcessSelection & {
  readonly profile: ProviderManagementProfile;
};

export type ProviderProcessPreparation = Readonly<{
  prepare(
    assertOperation: () => void,
    prepareTarget: (
      profile: ProviderManagementProfile,
      current: () => void,
      source?: PreparedRuntimeSourceManagement
    ) => Promise<PreparedManagementTarget>,
    parentDeadline?: number | ((profile: ProviderManagementProfile) => number),
    /** Private finite Catalog observation; no authority or provider data. */
    observePreparation?: (phase: CatalogPreparationPhase) => void
  ): Promise<PreparedProviderProcessSelection>;
}>;

export type CaptureProviderProcessPreparation = (
  input: { profileId: string; configRevision: string },
  raw?: ProviderManagementProfile,
  source?: RuntimeLauncherSourceOriginal,
  expectedOrigin?: RuntimeSourceProcessOrigin
) => ProviderProcessPreparation;
