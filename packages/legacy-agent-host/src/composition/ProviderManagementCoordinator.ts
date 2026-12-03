import { createManagementCommandReads } from './prepareManagementCommandRead.js';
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
import { prepareOpenCodeOAuthConversation } from './prepareOpenCodeOAuthConversation.js';
import { prepareOpenCodeProbeAccount } from './openCodeProbeAccount.js';
import type { PreparedManagementTarget } from '../management/PreparedManagementTarget.js';
import type { PreparedOpenCodeAccount } from '../adapters/providers/PreparedOpenCodeAccount.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';

import {
  OpenCodeManagementError,
  OpenCodeManagementHost,
} from '../adapters/providers/OpenCodeManagementHost.js';
import { readOpenCodeCatalog } from '../adapters/providers/readOpenCodeCatalog.js';
import { FileManagementCommandStore } from '../adapters/providers/FileManagementCommandStore.js';
import { CredentialCommandOwner } from '../management/CredentialCommandOwner.js';
import { assertManagementTarget, ManagementCommandError } from '../management/commandRecords.js';
import { ManagementResourceFence } from '../management/ManagementResourceFence.js';
import { OAuthOperationOwner } from '../management/OAuthOperationOwner.js';
import { ModelProbeOwner, modelProbeInputSchema, nativeCoordinationPurpose, nativeLocalReadinessPurpose } from '../management/ModelProbeOwner.js';
import { prepareOpenCodeModelProbeAdmission, prepareTeamModelProbeAdmission, createProviderModelProbePorts } from './ProviderModelProbePreparation.js';
import type { ProviderModelProbePreparationPorts, ProviderProbeProcessSelection as ProcessSelection } from './ProviderModelProbePreparation.js';
import type { OpenCodeV1Coordination } from '../adapters/providers/OpenCodeCoordinationProbe.js';
import { OpenCodeV2ManagementHost } from '../adapters/providers/OpenCodeV2ManagementHost.js';
import { createOpenCodeV2CredentialOperation } from '../adapters/providers/OpenCodeV2CredentialOperation.js';
import { OpenCodeV2CredentialScope } from '../adapters/providers/OpenCodeV2CredentialScope.js';
import type { CapturedOpenCodeV2Key } from '../adapters/providers/OpenCodeV2CredentialScope.js';
import { createOpenCodeCatalogDiagnostic } from '../adapters/providers/createClaudeCloseDiagnostic.js';

import type { ProviderManagementCatalog, ProviderOAuthSnapshot } from '../management/contracts.js';
import type {
  OpenCodeManagementProfile,
  ProviderManagementProfile,
} from '../management/profile.js';
import { providerManagementProfileSchema } from '../management/profile.js';
import type { CredentialCommand, CredentialTarget, CredentialProgressWriter } from '../management/CredentialCommandOwner.js';
import type { RegisteredProcessRootSource } from '../process/registeredProcessContracts.js';
import type { ManagementTarget, ModelReadinessProbeScope } from '../management/commandRecords.js';
import type { CapturedNativeProcessFactory } from '../adapters/providers/capturedNativeProcessFactory.js';
import type { ModelProbeInput, ModelProbePreparation, NativeModelProbe, NativeModelProbePurpose } from '../management/ModelProbeOwner.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';

type CaptureProcess = (profile: ProviderManagementProfile, origin?: RuntimeSourceProcessOrigin) => CapturedNativeProcessFactory;

/** The captured Host owns management process custody; Team policy and Session SPI stay separate. */
export class ProviderManagementCoordinator {
  private readonly profiles = new Map<string, OpenCodeManagementProfile>();
  private readonly hosts = new Map<string, OpenCodeManagementHost>();
  private readonly v1EndpointOperations = new Map<string, { tail: Promise<unknown>; pending: number }>();
  private readonly v2Hosts = new Map<string, OpenCodeV2ManagementHost>();
  private readonly v2CatalogReads = new Map<string, Promise<ProviderManagementCatalog>>();
  private readonly v2Keys = new Map<string, ReturnType<typeof createOpenCodeV2CredentialOperation>>();
  private readonly processCustody: RegisteredProcessRootSource | undefined;
  private readonly createProcess: CapturedNativeProcessFactory | undefined;
  private readonly captureProcess: CaptureProcess | undefined;
  private readonly hostSelections = new WeakMap<OpenCodeManagementHost, string>();
  private readonly store: FileManagementCommandStore;
  private readonly fence: ManagementResourceFence;
  private readonly targets: PreparedManagementTargets;
  private readonly initializeProfiles: (() => Promise<void>) | undefined;
  private readonly fingerprintIdentity: () => CapturedHostFingerprintIdentity;
  private readonly credentialHistory: OpenCodeV2CredentialHistory;
  private readonly preparedCredentials = new WeakMap<CredentialCommand, {
    target: PreparedManagementTarget; account: PreparedOpenCodeAccount; replaceAuth?: CapturedOpenCodeV2Key;
  }>();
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
  readonly prepareCredentialRead: ReturnType<typeof createManagementCommandReads>['prepareCredentialRead'];
  readonly prepareCommandRead: ReturnType<typeof createManagementCommandReads>['prepareCommandRead'];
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
      captureFingerprintIdentity?: () => CapturedHostFingerprintIdentity;
      originalFingerprintIdentity?: OriginalManagementIdentity;
      initializeProfiles?(): Promise<void>;
      observeOriginalOpenCodeSource?: Parameters<typeof createManagementCommandReads>[0]['observeOriginalOpenCodeSource'];
    } = {}
  ) {
    this.processCustody = options.processCustody;
    this.initializeProfiles = options.initializeProfiles;
    this.createProcess = options.createProcess;
    this.captureProcess = options.captureProcess;
    if (new Set(profiles.map((profile) => profile.profileId)).size !== profiles.length)
      throw new ManagementCommandError('invalid');
    const store = this.store = new FileManagementCommandStore(storageRoot);
    const identity = new ManagementFingerprintIdentity(storageRoot,
      { ownerId: 'standalone-management', profileId: managementDigest(storageRoot) }, assertWriter, store);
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
    for (const target of options.unavailableProfiles ?? []) this.unavailableTargets.add(managementDigest(target));
    for (const row of store.list())
      if (!profiles.some(profile => profile.profileId === row.profileId && profile.configRevision === row.configRevision))
        this.unavailableTargets.add(managementDigest({ profileId: row.profileId, configRevision: row.configRevision }));
    const fence = this.fence = new ManagementResourceFence(store.list());
    this.credentialHistory = new OpenCodeV2CredentialHistory({
      store, assertCurrent: () => this.assertCurrent(),
      select: (id, revision) => this.select(id, revision),
      target: (profile, original) => this.credentialTarget(profile, original),
      prepare: (profile, current, original) =>
        this.prepareSelection(profile.profileId, profile.configRevision, current, original),
    });
    const originalIdentity = options.originalFingerprintIdentity ?? (options.captureFingerprintIdentity ? undefined : identity);
    const reads = createManagementCommandReads({ store, profiles: this.profiles, native: [this.claude, this.codex],
      ...(options.observeOriginalOpenCodeSource ? { observeOriginalOpenCodeSource: options.observeOriginalOpenCodeSource } : {}),
      ...(originalIdentity ? { identity: originalIdentity } : {}), ...(this.initializeProfiles ? { initializeProfiles: this.initializeProfiles } : {}),
      assertCurrent: () => this.assertCurrent(),
      prepare: (id, revision, current) => this.prepareSelection(id, revision, current),
      pendingCredential: raw => this.credentials.pending(raw) });
    this.prepareCredentialRead = reads.prepareCredentialRead;
    this.prepareCommandRead = reads.prepareCommandRead;
    this.pendingCredential = reads.pendingCredential;
    this.skills = new SkillCoordinator(profiles, {
      store, fence, assertCurrent: () => this.assertCurrent(), captureRead: reads.captureRead,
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
      captureRead: reads.captureRead, restoreOriginalSelection: reads.restoreOriginalSelection,
      select: (profileId, configRevision, original) => this.target(profileId, configRevision, original),
      prepareSelection: (input, current, original) =>
        this.prepareSelection(input.profileId, input.configRevision, current, original),
      validate: (command, current) => this.validateCredential(command, current),
      assertPrepared: (command) => {
        const prepared = this.preparedCredentials.get(command);
        prepared?.target.assertCurrent();
        prepared?.account.assertCurrent();
        if (prepared?.replaceAuth && !prepared.replaceAuth.isCurrent()) throw new ManagementCommandError('held');
      },
      perform: (command, target, progress, assertOriginal) =>
        this.performCredential(command, target, progress, assertOriginal),
    });
    this.oauth = new OAuthOperationOwner({
      store,
      fence,
      assertWriter: () => this.assertWriter(),
      select: (profileId, configRevision) => this.target(profileId, configRevision),
      prepareSelection: (input, current) => this.prepareSelection(input.profileId, input.configRevision, current),
      prepare: (input) => {
        if (this.claude.has(input.profileId)) return this.claudeAuth.prepare(input);
        if (this.codex.has(input.profileId)) return this.codex.prepareLogin(input);
        const profile = this.select(input.profileId, input.configRevision);
        return prepareOpenCodeOAuthConversation(profile, input, {
          withHost: (operation, action) => this.withV1Host(profile, operation, action),
          retireHost: host => this.retireHost(profile.profileId, host),
        });
      },
      ...(options.onOAuthProgress ? { onProgress: options.onOAuthProgress } : {}),
    });
    this.probes = new ModelProbeOwner({
      store,
      fence,
      assertWriter: () => this.assertWriter(),
      select: (profileId, configRevision, original) => this.target(profileId, configRevision, original),
      prepare: (input, isCurrent, purpose) => this.prepareProbe(input, isCurrent, purpose),
      readinessOriginCurrent: (origin, input, current = () => true) => {
        try { captureOpenCodeReadinessOrigin(origin, this.select(input.profileId, input.configRevision), input.providerId,
          () => { this.assertCurrent(); return current(); }); return true; } catch { return false; }
      },
    });
  }

  private prepareProbe(input: ModelProbeInput, isCurrent: () => boolean,
    purpose?: NativeModelProbePurpose, selection?: ProcessSelection): NativeModelProbe {
    if (purpose) throw new ManagementCommandError('invalid');
    if (this.claude.has(input.profileId)) return this.claude.prepareProbe(input, isCurrent, selection?.createProcess);
    if (this.codex.has(input.profileId)) return this.codex.prepareProbe(input, isCurrent, selection?.createProcess);
    // OpenCode always supplies its preclaim account capability through an admitted factory.
    throw new ManagementCommandError('held');
  }

  private probePorts(profile: OpenCodeManagementProfile, input: ModelProbeInput,
    processSelection?: ProcessSelection): ProviderModelProbePreparationPorts {
    return createProviderModelProbePorts(profile, input, () => this.targets.current(profile), {
      processCustody: this.processCustody,
      withHost: (operation, action) => {
        if (!processSelection) throw new ManagementCommandError('invalid');
        return this.withV1Host(profile, { ...operation, processSelection }, action);
      },
      createHost: (derived, coordination) => {
        if (!processSelection) throw new ManagementCommandError('invalid');
        return this.createHost(derived, processSelection, coordination);
      },
      retireHost: host => this.retireHost(profile.profileId, host),
      beginReplacement: () => { this.replacing.add(profile.profileId); },
      publishHost: host => { this.hosts.set(profile.profileId, host); },
      endReplacement: () => { this.replacing.delete(profile.profileId); },
    });
  }

  startProbe(raw: unknown, current: () => boolean = () => true,
    purpose?: NativeModelProbePurpose, scope?: ModelReadinessProbeScope) {
    const input = modelProbeInputSchema.parse(raw);
    if (purpose && !input.context) throw new ManagementCommandError('invalid');
    this.assertCurrent();
    return startPreparedManagementProbe({ owner: this.probes, input, current,
      ...(purpose ? { purpose } : {}), ...(scope ? { scope } : {}),
      readOriginal: () => this.store.read(input.commandId),
      prepare: async check => (await this.prepareProbeAdmission(input, check, purpose)).prepare });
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

  /** One operation retains its raw source and native input before any await or owner claim. */
  prepareTeamProbeAdmission(raw: ProviderManagementProfile, input: ModelProbeInput,
    assertOperation: () => void, source?: RuntimeSourceProcessOrigin,
    purpose?: NativeModelProbePurpose, origin?: LocalModelReadinessOrigin) {
    return this.retainPreparation(() => prepareTeamModelProbeAdmission(raw, input, assertOperation, {
      selectProcess: (profile, origin) => this.selectProcess(profile, origin),
      prepareTarget: (profile, current) => this.prepareProfileTarget(profile, current),
      prepareAdmission: (selected, current, kind, origin, process) =>
        this.prepareProbeAdmission(selected, current, kind, origin, process),
    }, source, purpose, origin));
  }

  private async prepareProbeAdmission(input: ModelProbeInput, assertOperation: () => void,
    purpose?: NativeModelProbePurpose, origin?: LocalModelReadinessOrigin, selection?: ProcessSelection) {
    await this.prepareSelection(input.profileId, input.configRevision, assertOperation);
    if (this.claude.has(input.profileId) || this.codex.has(input.profileId)) {
      let consumed = false;
      const original = structuredClone({ input, purpose, origin });
      const prepare: ModelProbePreparation = (next, current, nextPurpose, nextOrigin) => {
        if (consumed || !current() || !managementValuesEqual({ input: next, purpose: nextPurpose, origin: nextOrigin }, original))
          throw new ManagementCommandError('held');
        consumed = true;
        return this.prepareProbe(next, current, nextPurpose, selection);
      };
      return { prepare, account: undefined };
    }
    const profile = this.select(input.profileId, input.configRevision);
    return prepareOpenCodeModelProbeAdmission(profile, input, this.targets.current(profile),
      this.probePorts(profile, input, profile.nativeGeneration === 'v2' ? undefined : selection ?? this.selectProcess(profile)),
      assertOperation, purpose, origin);
  }

  private selectProcess(profile: ProviderManagementProfile, origin?: RuntimeSourceProcessOrigin): ProcessSelection {
    if (origin && !this.captureProcess) throw new ManagementCommandError('held');
    return { createProcess: this.captureProcess?.(profile, origin) ?? this.createProcess,
      identity: managementDigest(origin ?? null) };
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
    this.unavailableTargets.delete(managementDigest({ profileId: profile.profileId, configRevision: profile.configRevision }));
  }

  captureFingerprintIdentity(): CapturedHostFingerprintIdentity {
    this.assertCurrent();
    return this.fingerprintIdentity();
  }

  async prepareProfileTarget(raw: ProviderManagementProfile, assertOperation: () => void): Promise<PreparedManagementTarget> {
    assertOperation();
    if (this.initializeProfiles) await this.initializeProfiles();
    assertOperation();
    this.admitTeamProbeProfile(raw);
    if (raw.provider === 'claude') return this.claude.prepareTarget(raw, assertOperation);
    if (raw.provider === 'codex') return this.codex.prepareTarget(raw, assertOperation);
    const profile = this.select(raw.profileId, raw.configRevision);
    return this.targets.prepare(profile, () => captureOpenCodeManagementCoordinates(profile),
      () => {
        this.assertCurrent();
        this.assertTargetAvailable(profile);
        const selected = this.profiles.get(profile.profileId);
        if (!selected || selected.configRevision !== profile.configRevision) throw new OpenCodeManagementError('profile-changed');
        if (!managementValuesEqual(profile, selected)) throw new ManagementCommandError('conflict');
      }, assertOperation);
  }

  async prepareSelection(profileId: string, configRevision: string, assertOperation: () => void,
    original?: ManagementTarget): Promise<void> {
    assertOperation();
    if (this.initializeProfiles) await this.initializeProfiles();
    assertOperation();
    this.assertTargetAvailable({ profileId, configRevision });
    if (original && original.selectionFingerprintKdf === undefined) {
      this.target(profileId, configRevision, original);
    } else if (this.claude.has(profileId)) await this.claude.prepareSelection(profileId, configRevision, assertOperation);
    else if (this.codex.has(profileId)) await this.codex.prepareSelection(profileId, configRevision, assertOperation);
    else await this.prepareProfileTarget(this.select(profileId, configRevision), assertOperation);
    assertOperation();
    if (original && !('kind' in original && (original.kind === 'skill.mutation' || original.kind === 'extension.mutation')))
      assertManagementTarget(original, this.target(profileId, configRevision, original));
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
    this.assertCurrent(); this.unavailableTargets.add(managementDigest({ profileId: target.profileId, configRevision: target.configRevision }));
  }
  /** A retained unavailable target is a held original intent, never an unknown new profile. */
  assertTargetAvailable(raw: unknown): void {
    const target = z.object({ profileId: z.string(), configRevision: z.string() }).safeParse(raw);
    if (target.success && this.unavailableTargets.has(managementDigest(target.data)))
      throw new ManagementCommandError('held');
  }

  private target(profileId: string, configRevision: string, original?: ManagementTarget): CredentialTarget {
    this.assertTargetAvailable({ profileId, configRevision });
    return this.claude.has(profileId) ? this.claude.target(profileId, configRevision, original)
      : this.codex.has(profileId) ? this.codex.target(profileId, configRevision, original)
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

  private credentialTarget(profile: OpenCodeManagementProfile, original?: ManagementTarget): CredentialTarget {
    return original && original.selectionFingerprintKdf === undefined
      ? readLegacyManagementTarget(profile, captureOpenCodeManagementCoordinates(profile), original, 'directories')
      : this.targets.current(profile).target;
  }

  /** Readonly target comparison after an explicitly validated product publication. */
  readinessTarget(raw: OpenCodeManagementProfile, original?: ManagementTarget): CredentialTarget {
    this.assertCurrent();
    const profile = providerManagementProfileSchema.parse(raw);
    if (profile.provider !== 'opencode') throw new ManagementCommandError('invalid');
    return this.credentialTarget(profile, original);
  }

  private async validateCredential(command: CredentialCommand, assertOperation: () => void): Promise<void> {
    if (this.claude.has(command.profileId)) {
      if (command.providerId !== 'anthropic' || command.kind !== 'credential.forget')
        throw new ManagementCommandError('invalid');
      return;
    }
    if (!this.profiles.has(command.profileId)) {
      if (command.providerId !== 'codex' || command.kind === 'credential.set') throw new ManagementCommandError('invalid');
      return;
    }
    const profile = this.select(command.profileId, command.configRevision);
    if (command.kind === 'credential.refresh' || profile.nativeGeneration === 'v2' &&
        (command.kind !== 'credential.set' || command.metadata && Object.keys(command.metadata).length))
      throw new ManagementCommandError('invalid');
    if (profile.nativeGeneration !== 'v2' || command.kind !== 'credential.set') return;
    const pending = this.credentials.pending({ profileId: command.profileId,
      configRevision: command.configRevision, providerId: command.providerId });
    if (pending && pending.commandId !== command.commandId) throw new ManagementCommandError('conflict');
    const target = this.targets.current(profile);
    const current = () => {
      try { this.assertCurrent(); target.assertMatches(profile); return true; } catch { return false; }
    };
    const replaceAuth = await this.credentialHistory.replacement(profile, command.providerId, assertOperation, command.commandId);
    assertOperation();
    const publication = new OpenCodeV2CredentialScope(profile, command.providerId, current).prepare(command.key, replaceAuth);
    const account = await prepareOpenCodeProbeAccount({ profile, input: {
      providerId: command.providerId, modelId: profile.nativeModel!.modelId,
    }, target, isCurrent: current, assertOperationOriginal: assertOperation, configurationPurpose: 'catalog' });
    assertOperation();
    if (!account.authCredential) throw new ManagementCommandError('held');
    account.authCredential.assertMatches(publication.before);
    this.preparedCredentials.set(command, { target, account, ...(replaceAuth ? { replaceAuth } : {}) });
  }

  private async performCredential(
    command: CredentialCommand,
    target: CredentialTarget,
    progress: CredentialProgressWriter,
    assertOriginal: () => void,
  ): Promise<{ ok: boolean; settled: boolean; rejected?: boolean }> {
    if (this.claude.has(command.profileId)) return this.claudeAuth.forget(command, target);
    if (!this.profiles.has(command.profileId)) {
      if (command.providerId !== 'codex' || command.kind === 'credential.set')
        throw new ManagementCommandError('invalid');
      return this.codex.mutate(command, target);
    }
    if (command.kind === 'credential.refresh') throw new ManagementCommandError('invalid');
    const profile = this.select(command.profileId, command.configRevision);
    if (profile.nativeGeneration === 'v2') {
      if (command.kind !== 'credential.set') throw new ManagementCommandError('invalid');
      const catalog = this.v2Hosts.get(profile.profileId);
      if (catalog) {
        if (!await catalog.close()) return { ok: false, settled: false };
        if (this.v2Hosts.get(profile.profileId) === catalog) this.v2Hosts.delete(profile.profileId);
      }
      const current = () => {
        try {
          this.assertCurrent();
          assertOriginal();
          assertManagementTarget(target, this.credentialTarget(this.select(command.profileId, command.configRevision)));
          return true;
        } catch { return false; }
      };
      if (!current()) throw new ManagementCommandError('held');
      const prepared = this.preparedCredentials.get(command);
      if (!prepared || !current()) throw new ManagementCommandError('held');
      prepared.target.assertMatches(profile);
      prepared.account.assertTarget(prepared.target);
      const operation = createOpenCodeV2CredentialOperation(profile, command, progress, current, {
        ...prepared, ...(this.processCustody ? { processCustody: this.processCustody } : {}),
      });
      this.v2Keys.set(command.commandId, operation);
      const result = await operation.run();
      if (result.settled && this.v2Keys.get(command.commandId) === operation)
        this.v2Keys.delete(command.commandId);
      return result;
    }
    let host: OpenCodeManagementHost | undefined;
    try {
      const ok = await this.withV1Host(profile, { deadline: Date.now() + profile.timeoutMs, commandId: command.commandId }, (selected, options) => {
        host = selected;
        return selected.run(
          (client) => command.kind === 'credential.set'
            ? client.setProviderAuth(command.providerId, {
                type: 'api',
                key: command.key,
                ...(command.metadata ? { metadata: command.metadata } : {}),
              })
            : client.deleteProviderAuth(command.providerId),
          options
        );
      });
      return { ok: ok === true, settled: true };
    } catch {
      const settled = host ? await this.retireHost(profile.profileId, host) : true;
      return { ok: false, settled };
    }
  }

  private async retireHost(profileId: string, host: OpenCodeManagementHost): Promise<boolean> {
    let clean = false;
    try {
      clean = await host.close();
    } catch {
      /* Unconfirmed writer stays captured and held. */
    }
    if (clean && this.hosts.get(profileId) === host) this.hosts.delete(profileId);
    return clean;
  }

  /** Finish the previous original endpoint operation before any derived V1 owner can replace it. */
  private async withV1Host<T>(
    profile: OpenCodeManagementProfile,
    operation: {
      deadline: number; commandId?: string; signal?: AbortSignal;
      originalHost?: OpenCodeManagementHost; isCurrent?: () => boolean;
      processSelection?: ProcessSelection;
    },
    action: (host: OpenCodeManagementHost, options: { signal: AbortSignal; timeoutMs: number }) => Promise<T>
  ): Promise<T> {
    const target = this.credentialTarget(profile);
    const check = () => {
      operation.signal?.throwIfAborted();
      this.assertCurrent();
      assertManagementTarget(target, this.credentialTarget(this.select(profile.profileId, profile.configRevision)));
      if (Date.now() >= operation.deadline || operation.isCurrent?.() === false ||
          operation.originalHost && this.hosts.get(profile.profileId) !== operation.originalHost)
        throw new ManagementCommandError('held');
    };
    check();
    const selection = operation.processSelection ?? this.selectProcess(profile);
    const queue = this.v1EndpointOperations.get(profile.endpoint) ?? { tail: Promise.resolve(), pending: 0 };
    // Native probes return admission before work completes; retain the existing RPC-sized bound here too.
    if (queue.pending >= 32) throw new ManagementCommandError('busy');
    const pending = queue.tail.catch(() => {}).then(async () => {
      check();
      // Read-only callers must not race an active operation's out-of-queue cancellation/close.
      this.fence.assertAvailable(target.resourceId, operation.commandId);
      for (const [profileId, host] of this.hosts) {
        const previous = this.profiles.get(profileId);
        if (profileId === profile.profileId || previous?.endpoint !== profile.endpoint) continue;
        // The occupied host's own namespace matters even if the new profile uses another auth root.
        this.fence.assertAvailable(this.credentialTarget(previous).resourceId, operation.commandId);
        if (!await this.retireHost(profileId, host)) throw new ManagementCommandError('held');
        check();
      }
      this.fence.assertAvailable(target.resourceId, operation.commandId);
      const original = this.hosts.get(profile.profileId);
      if (original && this.hostSelections.get(original) !== selection.identity) {
        if (operation.originalHost || !await this.retireHost(profile.profileId, original))
          throw new ManagementCommandError('held');
        check();
      }
      // Original cleanup may await; a newly reserved target cannot be borrowed afterward.
      this.fence.assertAvailable(target.resourceId, operation.commandId);
      const timeoutMs = operation.deadline - Date.now();
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = operation.signal ? AbortSignal.any([operation.signal, timeout]) : timeout;
      const result = await action(this.getHost(profile, selection), { signal, timeoutMs });
      check();
      return result;
    });
    queue.tail = pending;
    queue.pending++;
    this.v1EndpointOperations.set(profile.endpoint, queue);
    try { return await pending; }
    finally {
      if (--queue.pending === 0 && this.v1EndpointOperations.get(profile.endpoint) === queue)
        this.v1EndpointOperations.delete(profile.endpoint);
    }
  }

  private getHost(profile: OpenCodeManagementProfile, selection: ProcessSelection): OpenCodeManagementHost {
    this.assertCurrent();
    if (this.replacing.has(profile.profileId)) throw new OpenCodeManagementError('held');
    let host = this.hosts.get(profile.profileId);
    if (!host) {
      host = this.createHost(profile, selection);
      this.hosts.set(profile.profileId, host);
    }
    return host;
  }

  private createHost(profile: OpenCodeManagementProfile, selection: ProcessSelection,
    coordination?: OpenCodeV1Coordination): OpenCodeManagementHost {
    const isCurrent = () => {
      if (this.sealed) return false;
      try {
        this.assertWriter();
        return true;
      } catch {
        return false;
      }
    };
    const host = new OpenCodeManagementHost(profile, {
      isCurrent,
      canAllocate: isCurrent,
    }, { ...(selection.createProcess ? { createProcess: selection.createProcess } : {}),
      ...(coordination ? { coordination } : {}) });
    this.hostSelections.set(host, selection.identity);
    return host;
  }

  catalog(raw: unknown, requestId?: string | number): Promise<ProviderManagementCatalog> {
    return this.retainPreparation(() => this.readCatalog(raw, requestId));
  }

  private async readCatalog(raw: unknown, requestId?: string | number): Promise<ProviderManagementCatalog> {
    const input = z
      .object({
        profileId: z.string().min(1).max(256),
        configRevision: z.string().min(1).max(256),
        providerId: z.string().min(1).max(256).optional(),
        includeModels: z.boolean().optional(),
      })
      .strict()
      .parse(raw);
    const admittedAt = Date.now();
    this.assertCurrent();
    if (this.initializeProfiles) await this.initializeProfiles();
    const profile = this.select(input.profileId, input.configRevision);
    const deadline = admittedAt + profile.timeoutMs;
    await this.prepareProfileTarget(profile, () => {
      this.select(input.profileId, input.configRevision);
      if (Date.now() >= deadline) throw new ManagementCommandError('held');
    });
    if (profile.nativeGeneration === 'v2') {
      const target = this.credentialTarget(profile);
      const observe = createOpenCodeCatalogDiagnostic(requestId, input);
      // Status, directory and provider reads share this original metadata owner.
      // Complete the whole previous read before another mode can close its child.
      const previous = this.v2CatalogReads.get(profile.profileId) ?? Promise.resolve();
      const pending = previous.catch(() => {}).then(async () => {
        observe('started');
        const current = this.select(input.profileId, input.configRevision);
        assertManagementTarget(target, this.credentialTarget(current));
        if (Date.now() >= deadline) throw new OpenCodeManagementError('held');
        return this.readV2Catalog(current, input, deadline);
      });
      this.v2CatalogReads.set(profile.profileId, pending);
      observe('queued');
      try {
        const result = await pending;
        observe('returned');
        return result;
      }
      finally {
        if (this.v2CatalogReads.get(profile.profileId) === pending)
          this.v2CatalogReads.delete(profile.profileId);
      }
    }
    const result = await this.withV1Host(profile, { deadline }, (host, options) => host.run(
      (client) => readOpenCodeCatalog(
          client,
          { profileId: input.profileId, configRevision: input.configRevision },
          input.providerId,
          input.includeModels
        ),
      options
    ));
    this.assertWriter();
    if (this.sealed) throw new OpenCodeManagementError('unavailable');
    return { ...result, runtime: { generation: 'v1' } };
  }

  private async readV2Catalog(
    profile: OpenCodeManagementProfile,
    input: { profileId: string; configRevision: string; providerId?: string | undefined; includeModels?: boolean | undefined },
    deadline: number
  ): Promise<ProviderManagementCatalog> {
    if (this.replacing.has(profile.profileId)) throw new OpenCodeManagementError('held');
    const target = this.credentialTarget(profile);
    const selectedProvider = input.providerId ?? (input.includeModels ? profile.nativeModel?.providerId : undefined);
    let host = this.v2Hosts.get(profile.profileId);
    if (host && !host.matchesCatalog(selectedProvider)) {
      this.replacing.add(profile.profileId);
      const clean = await host.close().catch(() => false);
      if (!clean) throw new OpenCodeManagementError('held');
      if (this.v2Hosts.get(profile.profileId) === host) this.v2Hosts.delete(profile.profileId);
      this.replacing.delete(profile.profileId);
      host = undefined;
    }
    if (!host) {
      assertManagementTarget(target, this.credentialTarget(this.select(input.profileId, input.configRevision)));
      if (Date.now() >= deadline) throw new OpenCodeManagementError('held');
      const preparedTarget = this.targets.current(profile);
      const current = () => {
        try { this.assertCurrent(); preparedTarget.assertMatches(this.select(input.profileId, input.configRevision)); return true; }
        catch { return false; }
      };
      const account = await prepareOpenCodeProbeAccount({ profile, input: {
        providerId: selectedProvider ?? profile.nativeModel!.providerId, modelId: profile.nativeModel!.modelId,
      }, target: preparedTarget, isCurrent: current, configurationPurpose: 'catalog',
      assertOperationOriginal: () => {
        if (!current() || Date.now() >= deadline) throw new ManagementCommandError('held');
      } });
      if (!current() || Date.now() >= deadline) throw new ManagementCommandError('held');
      host = new OpenCodeV2ManagementHost(profile, current, this.processCustody, {
        target: preparedTarget, account,
        ...(selectedProvider ? { catalogProviderId: selectedProvider } : {}),
        connected: (providerId, source) => this.credentialHistory.connection(profile, providerId, source),
      });
      this.v2Hosts.set(profile.profileId, host);
    }
    try {
      const result = await host.catalog(input.providerId, input.includeModels, deadline);
      this.assertCurrent();
      return result;
    } catch (error) {
      // Failed catalog reads seal their original child. Retire that exact
      // owner only after cleanup; an unknown child keeps the profile held.
      const clean = await host.close().catch(() => false);
      if (clean && this.v2Hosts.get(profile.profileId) === host)
        this.v2Hosts.delete(profile.profileId);
      throw error;
    }
  }

  private retainPreparation<T>(action: () => Promise<T>): Promise<T> {
    const settlement = Promise.withResolvers<void>();
    this.preparations.add(settlement.promise);
    const finish = () => { this.preparations.delete(settlement.promise); settlement.resolve(); };
    try { this.assertCurrent(); return action().finally(finish); }
    catch (error) { finish(); return Promise.reject(error); }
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
      ...[...this.v1EndpointOperations.values()].map(row => row.tail.catch(() => {}).then(() => true)),
      ...[...this.v2CatalogReads.values()].map(row => row.catch(() => {}).then(() => true)),
      this.codex.close().then(() => true),
      this.claude.close().then(() => true),
      this.claudeAuth.close().then(() => true),
      this.extensions.close().then(() => true),
      this.probes.close().then(() => true),
      ...[...this.hosts.values(), ...this.v2Hosts.values(), ...this.v2Keys.values()].map(owner => owner.close()),
    ]);
    results.push(...await Promise.allSettled([
      ...[...this.hosts.values(), ...this.v2Hosts.values(), ...this.v2Keys.values()].map(owner => owner.close()),
    ]));
    if (results.some((result) => result.status === 'rejected' || result.value !== true) ||
        [...this.store.list()].some(row => row.resourceHeld))
      throw new OpenCodeManagementError('held');
  }
}
