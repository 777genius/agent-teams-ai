import { prepareRuntimeTransport } from './prepareRuntimeTransport.js';
import type { RuntimeTransportReference } from '../management/runtimeTransport.js';
import { createManagementCommandReads } from './prepareManagementCommandRead.js';
import {
  validateProviderCredential,
  performProviderCredential,
  withProviderV1Host,
  readProviderCatalog,
  prepareProviderProfileTarget,
  prepareProviderSelection,
} from './createProviderManagementMethods.js';
import { readProviderV2Catalog } from './readProviderV2Catalog.js';
import type { ProviderManagementOperationPorts } from './createProviderManagementMethods.js';
import type { ProviderOperationArguments } from './createHostProviderManagementComposition.js';
import { startPreparedManagementProbe } from './startPreparedManagementProbe.js';
import { captureOpenCodeReadinessOrigin } from '../adapters/providers/OpenCodeReadinessOrigin.js';
import type { LocalModelReadinessOrigin } from '../management/commandRecords.js';
import { SkillCoordinator } from '../skills/SkillCoordinator.js';
import { NativeExtensionCoordinator } from '../extensions/NativeExtensionCoordinator.js';
import { ClaudeAuthenticationCoordinator } from './ClaudeAuthenticationCoordinator.js';
import { CodexManagementCoordinator } from './CodexManagementCoordinator.js';
import { ClaudeManagementCoordinator } from './ClaudeManagementCoordinator.js';
import { managementDigest, managementValuesEqual } from '../management/identity.js';
import { z } from 'zod';
import { captureOpenCodeManagementCoordinates } from './captureOpenCodeManagementCoordinates.js';
import { PreparedManagementTargets } from '../management/PreparedManagementTargets.js';
import { readLegacyManagementTarget } from '../management/readLegacyManagementTarget.js';
import type { OriginalManagementIdentity } from '../management/readLegacyManagementTarget.js';
import { ManagementFingerprintIdentity } from './ManagementFingerprintIdentity.js';
import { OpenCodeV2CredentialHistory } from './OpenCodeV2CredentialHistory.js';
import { OpenCodeCatalogReadLanes } from './OpenCodeCatalogReadLanes.js';

import { prepareOpenCodeProbeAccount } from './openCodeProbeAccount.js';
import type { PreparedManagementTarget } from '../management/PreparedManagementTarget.js';
import type { PreparedOpenCodeAccount } from '../adapters/providers/PreparedOpenCodeAccount.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';

import {
  OpenCodeManagementError,
  OpenCodeManagementHost,
} from '../adapters/providers/OpenCodeManagementHost.js';

import { FileManagementCommandStore } from '../adapters/providers/FileManagementCommandStore.js';
import { CredentialCommandOwner } from '../management/CredentialCommandOwner.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { ManagementResourceFence } from '../management/ManagementResourceFence.js';
import { OAuthOperationOwner } from '../management/OAuthOperationOwner.js';
import {
  ModelProbeOwner,
  modelProbeInputSchema,
  nativeCoordinationPurpose,
  nativeLocalReadinessPurpose,
} from '../management/ModelProbeOwner.js';
import {
  prepareCapturedTeamProbeAdmission,
  createCapturedProviderProbePorts,
  createProviderManagementHost,
  retireProviderManagementHost,
  prepareProviderManagementOAuth,
  selectProviderProcess,
  selectProviderProfile,
  captureProviderNativeSelection,
  prepareProviderNativeSelection,
  prepareProviderNativeProbe,
  prepareProviderProbeAdmission,
  readProviderNativeMetadata,
} from './ProviderModelProbePreparation.js';
import type {
  ProviderProbeProcessSelection as ProcessSelection,
  ProviderProcessPreparationPorts,
} from './ProviderModelProbePreparation.js';
import type { CaptureProviderProcessPreparation } from './ProviderModelProbePreparation.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';

import { OpenCodeV2ManagementHost } from '../adapters/providers/OpenCodeV2ManagementHost.js';
import { createOpenCodeV2CredentialOperation } from '../adapters/providers/OpenCodeV2CredentialOperation.js';

import type { CapturedOpenCodeV2Key } from '../adapters/providers/OpenCodeV2CredentialScope.js';

import type { ProviderManagementCatalog, ProviderOAuthSnapshot } from '../management/contracts.js';
import type {
  OpenCodeManagementProfile,
  ProviderManagementProfile,
} from '../management/profile.js';
import { providerManagementProfileSchema } from '../management/profile.js';
import type { CredentialCommand, CredentialTarget } from '../management/CredentialCommandOwner.js';
import type { RegisteredProcessRootSource } from '../process/registeredProcessContracts.js';
import type {
  ManagementTarget,
  ModelReadinessProbeScope,
  OAuthStart,
} from '../management/commandRecords.js';
import type { CapturedNativeProcessFactory } from '../adapters/providers/capturedNativeProcessFactory.js';
import type { ModelProbeInput, NativeModelProbePurpose } from '../management/ModelProbeOwner.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type { PreparedRuntimeSourceManagement } from './runtimeSourceContracts.js';

type CaptureProcess = (
  profile: ProviderManagementProfile,
  origin?: RuntimeSourceProcessOrigin
) => CapturedNativeProcessFactory;

/** The captured Host owns management process custody; Team policy and Session SPI stay separate. */
export class ProviderManagementCoordinator {
  private readonly profiles = new Map<string, OpenCodeManagementProfile>();
  private readonly hosts = new Map<string, OpenCodeManagementHost>();
  private readonly v1EndpointOperations = new Map<
    string,
    { tail: Promise<unknown>; pending: number }
  >();
  private readonly v2Hosts = new Map<string, OpenCodeV2ManagementHost>();
  private readonly v2CatalogReads = new OpenCodeCatalogReadLanes<
    OpenCodeManagementProfile,
    ProviderManagementCatalog
  >();
  private readonly v2Keys = new Map<
    string,
    ReturnType<typeof createOpenCodeV2CredentialOperation>
  >();
  private readonly processCustody: RegisteredProcessRootSource | undefined;
  private readonly createProcess: CapturedNativeProcessFactory | undefined;
  private readonly captureProcess: CaptureProcess | undefined;
  private readonly captureProcessPreparation: CaptureProviderProcessPreparation | undefined;
  private readonly hostSelections = new WeakMap<OpenCodeManagementHost, string>();
  private readonly store: FileManagementCommandStore;
  private readonly fence: ManagementResourceFence;
  private readonly targets: PreparedManagementTargets;
  private readonly initializeProfiles: (() => Promise<void>) | undefined;
  private readonly captureRuntimeSourceSelection: ProviderManagementOperationPorts['captureRuntimeSourceSelection'];
  private readonly fingerprintIdentity: () => CapturedHostFingerprintIdentity;
  private readonly credentialHistory: OpenCodeV2CredentialHistory;
  private readonly preparedCredentials = new WeakMap<
    CredentialCommand,
    {
      target: PreparedManagementTarget;
      account: PreparedOpenCodeAccount;
      replaceAuth?: CapturedOpenCodeV2Key;
    }
  >();
  private sealed = false;
  private readonly preparations = new Set<Promise<void>>();
  private readonly unavailableTargets = new Set<string>();
  readonly codex: CodexManagementCoordinator;
  readonly claude: ClaudeManagementCoordinator;
  readonly claudeAuth: ClaudeAuthenticationCoordinator;
  readonly extensions: NativeExtensionCoordinator;
  readonly skills: SkillCoordinator;
  private readonly replacing = new Set<string>();
  readonly credentials: CredentialCommandOwner;
  readonly oauth: OAuthOperationOwner;
  readonly probes: ModelProbeOwner;
  readonly prepareCredentialRead: ReturnType<
    typeof createManagementCommandReads
  >['prepareCredentialRead'];
  readonly prepareCommandRead: ReturnType<
    typeof createManagementCommandReads
  >['prepareCommandRead'];
  readonly pendingCredential: ReturnType<typeof createManagementCommandReads>['pendingCredential'];

  constructor(
    profiles: ProviderManagementProfile[],
    private readonly assertWriter: () => void,
    storageRoot: string,
    options: {
      onOAuthProgress?(snapshot: ProviderOAuthSnapshot): void;
      unavailableProfiles?: readonly { profileId: string; configRevision: string }[];
      processCustody?: RegisteredProcessRootSource;
      createProcess?: CapturedNativeProcessFactory;
      captureProcess?: CaptureProcess;
      captureProcessPreparation?: CaptureProviderProcessPreparation;
      captureFingerprintIdentity?: () => CapturedHostFingerprintIdentity;
      originalFingerprintIdentity?: OriginalManagementIdentity;
      initializeProfiles?(): Promise<void>;
      captureRuntimeSourceSelection?: ProviderManagementOperationPorts['captureRuntimeSourceSelection'];
      observeOriginalOpenCodeSource?: Parameters<
        typeof createManagementCommandReads
      >[0]['observeOriginalOpenCodeSource'];
    } = {}
  ) {
    this.processCustody = options.processCustody;
    this.initializeProfiles = options.initializeProfiles;
    this.captureRuntimeSourceSelection = options.captureRuntimeSourceSelection;
    this.createProcess = options.createProcess;
    this.captureProcess = options.captureProcess;
    this.captureProcessPreparation = options.captureProcessPreparation;
    if (new Set(profiles.map((profile) => profile.profileId)).size !== profiles.length)
      throw new ManagementCommandError('invalid');
    const store = (this.store = new FileManagementCommandStore(storageRoot));
    const identity = new ManagementFingerprintIdentity(
      storageRoot,
      { ownerId: 'standalone-management', profileId: managementDigest(storageRoot) },
      assertWriter,
      store
    );
    if (!options.captureFingerprintIdentity) identity.initialize();
    this.fingerprintIdentity = options.captureFingerprintIdentity ?? (() => identity.capture());
    this.targets = new PreparedManagementTargets(() => this.captureFingerprintIdentity());
    this.codex = new CodexManagementCoordinator(
      profiles.filter((profile) => profile.provider === 'codex'),
      assertWriter,
      this.targets,
      options.createProcess
    );
    this.claude = new ClaudeManagementCoordinator(
      profiles.filter((profile) => profile.provider === 'claude'),
      assertWriter,
      this.targets,
      options.createProcess
    );
    this.claudeAuth = new ClaudeAuthenticationCoordinator(
      profiles.filter((profile) => profile.provider === 'claude'),
      (profileId, revision) => this.claude.target(profileId, revision),
      () => this.assertCurrent(),
      options.createProcess
    );
    for (const profile of structuredClone(profiles)) {
      if (profile.provider !== 'opencode') continue;
      if (this.profiles.has(profile.profileId))
        throw new OpenCodeManagementError('invalid-profile');
      this.profiles.set(profile.profileId, profile);
    }
    for (const target of options.unavailableProfiles ?? [])
      this.unavailableTargets.add(managementDigest(target));
    for (const row of store.list())
      if (
        !profiles.some(
          (profile) =>
            profile.profileId === row.profileId && profile.configRevision === row.configRevision
        )
      )
        this.unavailableTargets.add(
          managementDigest({ profileId: row.profileId, configRevision: row.configRevision })
        );
    const fence = (this.fence = new ManagementResourceFence(store.list()));
    const originalIdentity =
      options.originalFingerprintIdentity ??
      (options.captureFingerprintIdentity ? undefined : identity);
    const reads = createManagementCommandReads({
      store,
      profiles: this.profiles,
      native: [this.claude, this.codex],
      ...(options.observeOriginalOpenCodeSource
        ? { observeOriginalOpenCodeSource: options.observeOriginalOpenCodeSource }
        : {}),
      ...(originalIdentity ? { identity: originalIdentity } : {}),
      ...(this.initializeProfiles ? { initializeProfiles: this.initializeProfiles } : {}),
      assertCurrent: () => this.assertCurrent(),
      prepare: (id, revision, current) => this.prepareSelection(id, revision, current),
      pendingCredential: (raw) => this.credentials.pending(raw),
    });
    this.credentialHistory = new OpenCodeV2CredentialHistory({
      store,
      captureRead: reads.captureRead,
      assertCurrent: () => this.assertCurrent(),
      select: (id, revision) => this.select(id, revision),
      target: (profile, original) => this.credentialTarget(profile, original),
      prepare: (profile, current, original) =>
        this.prepareSelection(profile.profileId, profile.configRevision, current, original),
    });
    this.prepareCredentialRead = reads.prepareCredentialRead;
    this.prepareCommandRead = reads.prepareCommandRead;
    this.pendingCredential = reads.pendingCredential;
    this.skills = new SkillCoordinator(profiles, {
      store,
      fence,
      assertCurrent: () => this.assertCurrent(),
      captureRead: reads.captureRead,
      managementTarget: (id, revision, original) => this.target(id, revision, original),
    });
    this.extensions = new NativeExtensionCoordinator(
      profiles.filter((profile) => profile.provider === 'claude'),
      {
        store,
        fence,
        assertCurrent: () => this.assertCurrent(),
        captureRead: reads.captureRead,
        managementTarget: (id, revision, original) => this.target(id, revision, original),
      }
    );
    this.credentials = new CredentialCommandOwner({
      store,
      fence,
      assertCurrent: () => this.assertCurrent(),
      captureRead: reads.captureRead,
      restoreOriginalSelection: reads.restoreOriginalSelection,
      select: (profileId, configRevision, original) =>
        this.target(profileId, configRevision, original),
      prepareSelection: async (input, current, original) => {
        if (original)
          return this.prepareSelection(input.profileId, input.configRevision, current, original);
        const selection = await this.captureNativeSelection(input).prepare(
          current,
          async (profile, check, source) => {
            await this.prepareSelection(profile.profileId, profile.configRevision, check);
            return this.prepareProfileTarget(profile, check, source);
          }
        );
        return (command, target, progress, assertOriginal) =>
          this.performCredential(command, target, progress, assertOriginal, selection);
      },
      validate: (command, current) => this.validateCredential(command, current),
      assertPrepared: (command) => {
        const prepared = this.preparedCredentials.get(command);
        prepared?.target.assertCurrent();
        prepared?.account.assertCurrent();
        if (prepared?.replaceAuth && !prepared.replaceAuth.isCurrent())
          throw new ManagementCommandError('held');
      },
      perform: (command, target, progress, assertOriginal) =>
        this.performCredential(command, target, progress, assertOriginal),
    });
    this.oauth = new OAuthOperationOwner({
      store,
      fence,
      assertWriter: () => this.assertWriter(),
      select: (profileId, configRevision) => this.target(profileId, configRevision),
      prepareSelection: async (input, current) => {
        const selection = await this.prepareNativeSelection(input, current);
        return () => this.prepareOAuth(input, selection);
      },
      prepare: (input) => this.prepareOAuth(input),
      ...(originalIdentity
        ? { captureOriginal: (saved) => originalIdentity.captureOriginal(saved) }
        : {}),
      ...(options.onOAuthProgress ? { onProgress: options.onOAuthProgress } : {}),
    });
    this.probes = new ModelProbeOwner({
      store,
      fence,
      assertWriter: () => this.assertWriter(),
      select: (profileId, configRevision, original) =>
        this.target(profileId, configRevision, original),
      prepare: (input, isCurrent, purpose) => this.prepareProbe(input, isCurrent, purpose),
      readinessOriginCurrent: (origin, input, current = () => true, prepared) => {
        try {
          captureOpenCodeReadinessOrigin(
            origin,
            this.select(input.profileId, input.configRevision),
            input.providerId,
            () => {
              this.assertCurrent();
              return current();
            },
            prepared
          );
          return true;
        } catch {
          return false;
        }
      },
    });
  }

  private prepareProbe(...args: ProviderOperationArguments<typeof prepareProviderNativeProbe>) {
    return prepareProviderNativeProbe(this.operationPorts(), ...args);
  }

  private probePorts(...args: ProviderOperationArguments<typeof createCapturedProviderProbePorts>) {
    return createCapturedProviderProbePorts(this.operationPorts(), ...args);
  }

  startProbe(
    raw: unknown,
    current: () => boolean = () => true,
    purpose?: NativeModelProbePurpose,
    scope?: ModelReadinessProbeScope
  ) {
    const input = modelProbeInputSchema.parse(raw);
    if (purpose && !input.context) throw new ManagementCommandError('invalid');
    this.assertCurrent();
    return startPreparedManagementProbe({
      owner: this.probes,
      input,
      current,
      ...(purpose ? { purpose } : {}),
      ...(scope ? { scope } : {}),
      readOriginal: () => this.store.read(input.commandId),
      prepare: async (check) => (await this.prepareProbeAdmission(input, check, purpose)).prepare,
    });
  }

  /** Private composition only: ordinary management RPCs cannot request these purposes. */
  startNativeCoordination(input: unknown, current: () => boolean) {
    return this.startProbe(input, current, nativeCoordinationPurpose);
  }
  startNativeReadiness(input: unknown, current: () => boolean, scope?: ModelReadinessProbeScope) {
    return this.startProbe(input, current, nativeLocalReadinessPurpose, scope);
  }

  private assertCurrent(): void {
    this.assertWriter();
    if (this.sealed) throw new OpenCodeManagementError('unavailable');
  }

  private operationPorts(): ProviderManagementOperationPorts & ProviderProcessPreparationPorts {
    const isSealed = () => this.sealed;
    return {
      profiles: this.profiles,
      hosts: this.hosts,
      hostSelections: this.hostSelections,
      v1EndpointOperations: this.v1EndpointOperations,
      v2Hosts: this.v2Hosts,
      v2CatalogReads: this.v2CatalogReads,
      v2Keys: this.v2Keys,
      preparedCredentials: this.preparedCredentials,
      replacing: this.replacing,
      processCustody: this.processCustody,
      captureProcessPreparation: this.captureProcessPreparation,
      createProcess: this.createProcess,
      captureProcess: this.captureProcess,
      initializeProfiles: this.initializeProfiles?.bind(this),
      captureRuntimeSourceSelection: this.captureRuntimeSourceSelection,
      get sealed() {
        return isSealed();
      },
      claude: this.claude,
      codex: this.codex,
      claudeAuth: this.claudeAuth,
      credentials: this.credentials,
      targets: this.targets,
      credentialHistory: this.credentialHistory,
      fence: this.fence,
      prepareAccount: prepareOpenCodeProbeAccount,
      createCredentialOperation: createOpenCodeV2CredentialOperation,
      assertCurrent: () => this.assertCurrent(),
      assertWriter: () => this.assertWriter(),
      assertTargetAvailable: (raw) => this.assertTargetAvailable(raw),
      admitTeamProbeProfile: (raw) => this.admitTeamProbeProfile(raw),
      admitRuntimeSourceProfile: (raw) => this.admitRuntimeSourceProfile(raw),
      prepareProfileTarget: (raw, current, source) =>
        this.prepareProfileTarget(raw, current, source),
      select: (id, revision) => this.select(id, revision),
      target: (id, revision, original) => this.target(id, revision, original),
      credentialTarget: (profile, original) => this.credentialTarget(profile, original),
      captureNativeSelection: (
        ...args: Parameters<ProviderProcessPreparationPorts['captureNativeSelection']>
      ) => this.captureNativeSelection(...args),
      selectProcess: (...args: Parameters<ProviderProcessPreparationPorts['selectProcess']>) =>
        this.selectProcess(...args),
      selectedProfile: (input) => this.selectedProfile(input),
      prepareNativeSelection: (input, current, raw, source, origin, deadline) =>
        this.prepareNativeSelection(input, current, raw, source, origin, deadline),
      prepareProbe: (input, current, purpose, selection) =>
        this.prepareProbe(input, current, purpose, selection),
      probePorts: (profile, input, selection) => this.probePorts(profile, input, selection),
      createHost: (profile, selection, coordination) =>
        this.createHost(profile, selection, coordination),
      prepareProbeAdmission: (input, current, purpose, origin, selection) =>
        this.prepareProbeAdmission(input, current, purpose, origin, selection),
      retainPreparation: (action) => this.retainPreparation(action),
      getHost: (profile, selection) => this.getHost(profile, selection),
      retireHost: (id, host) => this.retireHost(id, host),
      withV1Host: (profile, operation, action) => this.withV1Host(profile, operation, action),
      readV2Catalog: (profile, input, deadline, observe) =>
        this.readV2Catalog(profile, input, deadline, observe),
    };
  }

  /** One operation retains its raw source and native input before any await or owner claim. */
  prepareTeamProbeAdmission(
    raw: ProviderManagementProfile,
    input: ModelProbeInput,
    assertOperation: () => void,
    source?: RuntimeSourceProcessOrigin,
    purpose?: NativeModelProbePurpose,
    origin?: LocalModelReadinessOrigin,
    launcherSource?: RuntimeLauncherSourceOriginal,
    parentDeadlineMs?: number
  ) {
    return prepareCapturedTeamProbeAdmission(
      this.operationPorts(),
      raw,
      input,
      assertOperation,
      source,
      purpose,
      origin,
      launcherSource,
      parentDeadlineMs
    );
  }

  private prepareProbeAdmission(
    ...args: ProviderOperationArguments<typeof prepareProviderProbeAdmission>
  ) {
    return prepareProviderProbeAdmission(this.operationPorts(), ...args);
  }

  private selectProcess(...args: ProviderOperationArguments<typeof selectProviderProcess>) {
    return selectProviderProcess(this.operationPorts(), ...args);
  }

  private selectedProfile(...args: ProviderOperationArguments<typeof selectProviderProfile>) {
    return selectProviderProfile(this.operationPorts(), ...args);
  }

  private captureNativeSelection(
    ...args: ProviderOperationArguments<typeof captureProviderNativeSelection>
  ) {
    return captureProviderNativeSelection(this.operationPorts(), ...args);
  }

  private prepareNativeSelection(
    ...args: ProviderOperationArguments<typeof prepareProviderNativeSelection>
  ) {
    return prepareProviderNativeSelection(this.operationPorts(), ...args);
  }

  private prepareOAuth(input: OAuthStart, selection?: ProcessSelection) {
    return prepareProviderManagementOAuth(this.operationPorts(), input, selection);
  }

  readNativeMetadata(
    operation: 'claude.metadata' | 'claude.auth' | 'codex.metadata',
    raw: unknown,
    assertOperation: () => void
  ) {
    return readProviderNativeMetadata(this.operationPorts(), operation, raw, assertOperation);
  }

  /** Private composition admission, not a management RPC or caller-supplied native profile. */
  admitTeamProbeProfile(raw: ProviderManagementProfile): void {
    this.assertCurrent();
    const profile = providerManagementProfileSchema.parse(raw);
    if (profile.provider === 'claude') this.claude.admitProbeProfile(profile);
    else if (profile.provider === 'codex') this.codex.admitProbeProfile(profile);
    else {
      const previous = this.profiles.get(profile.profileId);
      if (previous && !managementValuesEqual(previous, profile))
        throw new ManagementCommandError('conflict');
      if (!previous) this.profiles.set(profile.profileId, structuredClone(profile));
    }
    this.unavailableTargets.delete(
      managementDigest({ profileId: profile.profileId, configRevision: profile.configRevision })
    );
  }

  captureFingerprintIdentity(): CapturedHostFingerprintIdentity {
    this.assertCurrent();
    return this.fingerprintIdentity();
  }

  prepareRuntimeTransport(input: Parameters<typeof prepareRuntimeTransport>[1]) {
    return prepareRuntimeTransport(this.operationPorts(), input);
  }
  captureRuntimeTransport(reference: RuntimeTransportReference | undefined) {
    this.assertCurrent();
    return this.targets.captureRuntimeTransport(reference);
  }

  captureClaudeConnection(reference: import('../management/claudeConnection.js').ClaudeConnectionReference) {
    this.assertCurrent();
    return this.claude.captureConnection(reference);
  }

  prepareProfileTarget(
    raw: ProviderManagementProfile,
    assertOperation: () => void,
    source?: PreparedRuntimeSourceManagement
  ): Promise<PreparedManagementTarget> {
    return this.retainPreparation(() =>
      prepareProviderProfileTarget(this.operationPorts(), raw, assertOperation, source)
    );
  }

  prepareSelection(
    profileId: string,
    configRevision: string,
    assertOperation: () => void,
    original?: ManagementTarget
  ): Promise<void> {
    return this.retainPreparation(() =>
      prepareProviderSelection(
        this.operationPorts(),
        profileId,
        configRevision,
        assertOperation,
        original
      )
    );
  }

  readinessMechanismDigest(profileId: string, configRevision: string): string {
    this.assertTargetAvailable({ profileId, configRevision });
    return this.targets.forSelection(profileId, configRevision).mechanismDigest;
  }

  /** A newly published base source serves all existing management owners, without replacing old targets. */
  admitRuntimeSourceProfile(raw: ProviderManagementProfile): void {
    const profile = providerManagementProfileSchema.parse(raw);
    this.admitTeamProbeProfile(profile);
    this.skills.admitProfile(profile);
    if (profile.provider === 'claude') {
      this.claudeAuth.admitProfile(profile);
      this.extensions.admitProfile(profile);
    }
  }

  retainUnavailableRuntimeSource(target: { profileId: string; configRevision: string }): void {
    this.assertCurrent();
    this.unavailableTargets.add(
      managementDigest({ profileId: target.profileId, configRevision: target.configRevision })
    );
  }
  /** A retained unavailable target is a held original intent, never an unknown new profile. */
  assertTargetAvailable(raw: unknown): void {
    const target = z.object({ profileId: z.string(), configRevision: z.string() }).safeParse(raw);
    if (target.success && this.unavailableTargets.has(managementDigest(target.data)))
      throw new ManagementCommandError('held');
  }

  private target(
    profileId: string,
    configRevision: string,
    original?: ManagementTarget
  ): CredentialTarget {
    this.assertTargetAvailable({ profileId, configRevision });
    return this.claude.has(profileId)
      ? this.claude.target(profileId, configRevision, original)
      : this.codex.has(profileId)
        ? this.codex.target(profileId, configRevision, original)
        : this.credentialTarget(this.select(profileId, configRevision), original);
  }

  private select(profileId: string, configRevision: string): OpenCodeManagementProfile {
    this.assertCurrent();
    this.assertTargetAvailable({ profileId, configRevision });
    const profile = this.profiles.get(profileId);
    if (!profile || configRevision !== profile.configRevision)
      throw new OpenCodeManagementError('profile-changed');
    return profile;
  }

  private credentialTarget(
    profile: OpenCodeManagementProfile,
    original?: ManagementTarget
  ): CredentialTarget {
    return original && original.selectionFingerprintKdf === undefined
      ? readLegacyManagementTarget(
          profile,
          captureOpenCodeManagementCoordinates(profile),
          original,
          'directories'
        )
      : this.targets.current(profile).target;
  }

  /** Readonly target comparison after an explicitly validated product publication. */
  readinessTarget(raw: OpenCodeManagementProfile, original?: ManagementTarget): CredentialTarget {
    this.assertCurrent();
    const profile = providerManagementProfileSchema.parse(raw);
    if (profile.provider !== 'opencode') throw new ManagementCommandError('invalid');
    return this.credentialTarget(profile, original);
  }

  private validateCredential(
    ...args: ProviderOperationArguments<typeof validateProviderCredential>
  ) {
    return validateProviderCredential(this.operationPorts(), ...args);
  }

  private performCredential(...args: ProviderOperationArguments<typeof performProviderCredential>) {
    return performProviderCredential(this.operationPorts(), ...args);
  }

  private retireHost(profileId: string, host: OpenCodeManagementHost): Promise<boolean> {
    return retireProviderManagementHost(this.operationPorts(), profileId, host);
  }

  /** Finish the previous original endpoint operation before any derived V1 owner can replace it. */
  private withV1Host<T>(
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
  ): Promise<T> {
    return withProviderV1Host(this.operationPorts(), profile, operation, action);
  }

  private getHost(
    profile: OpenCodeManagementProfile,
    selection: ProcessSelection
  ): OpenCodeManagementHost {
    this.assertCurrent();
    if (this.replacing.has(profile.profileId)) throw new OpenCodeManagementError('held');
    let host = this.hosts.get(profile.profileId);
    if (!host) {
      host = this.createHost(profile, selection);
      this.hosts.set(profile.profileId, host);
    }
    return host;
  }

  private createHost(...args: ProviderOperationArguments<typeof createProviderManagementHost>) {
    return createProviderManagementHost(this.operationPorts(), ...args);
  }

  catalog(raw: unknown, requestId?: string | number): Promise<ProviderManagementCatalog> {
    return this.retainPreparation(() => this.readCatalog(raw, requestId));
  }

  private readCatalog(...args: ProviderOperationArguments<typeof readProviderCatalog>) {
    return readProviderCatalog(this.operationPorts(), ...args);
  }

  private readV2Catalog(...args: ProviderOperationArguments<typeof readProviderV2Catalog>) {
    return readProviderV2Catalog(this.operationPorts(), ...args);
  }

  private retainPreparation<T>(action: () => Promise<T>): Promise<T> {
    const settlement = Promise.withResolvers<void>();
    this.preparations.add(settlement.promise);
    const finish = () => {
      this.preparations.delete(settlement.promise);
      settlement.resolve();
    };
    try {
      this.assertCurrent();
      return action().finally(finish);
    } catch (error) {
      finish();
      return Promise.reject(error);
    }
  }

  /** The Host forwards the same existing preparation owner for its creation operations. */
  trackPreparation<T>(action: () => Promise<T>): Promise<T> {
    return this.retainPreparation(action);
  }

  async settlePreparations(): Promise<void> {
    while (this.preparations.size) await Promise.allSettled([...this.preparations]);
  }

  seal(): void {
    this.sealed = true;
    this.targets.sealPreparations();
    this.credentials.sealPreparations();
    this.oauth.seal();
    this.codex.seal();
    this.claude.seal();
    this.claudeAuth.seal();
    this.extensions.seal();
    this.probes.seal();
    for (const host of this.hosts.values()) void host.close().catch(() => {});
    for (const host of this.v2Hosts.values()) void host.close().catch(() => {});
    for (const operation of this.v2Keys.values()) void operation.close().catch(() => {});
  }

  async close(): Promise<void> {
    this.seal();
    const results = await Promise.allSettled([
      this.oauth.close().then(() => true),
      this.credentials.close().then(() => true),
      this.targets.settlePreparations().then(() => true),
      this.settlePreparations().then(() => true),
      ...[...this.v1EndpointOperations.values()].map((row) =>
        row.tail.catch(() => {}).then(() => true)
      ),
      ...this.v2CatalogReads.settled().map((row) => row.then(() => true)),
      this.codex.close().then(() => true),
      this.claude.close().then(() => true),
      this.claudeAuth.close().then(() => true),
      this.extensions.close().then(() => true),
      this.probes.close().then(() => true),
      ...[...this.hosts.values(), ...this.v2Hosts.values(), ...this.v2Keys.values()].map((owner) =>
        owner.close()
      ),
    ]);
    results.push(
      ...(await Promise.allSettled([
        ...[...this.hosts.values(), ...this.v2Hosts.values(), ...this.v2Keys.values()].map(
          (owner) => owner.close()
        ),
      ]))
    );
    if (
      results.some((result) => result.status === 'rejected' || result.value !== true) ||
      [...this.store.list()].some((row) => row.resourceHeld)
    )
      throw new OpenCodeManagementError('held');
  }
}
