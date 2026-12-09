import { isAbsolute, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { crossTeamTeamResourceRef } from '@agent-teams/legacy-agent-host/cross-team';

import {
  assertBackendRequestGuard,
  BackendRoutingError,
  ownerKey,
} from '../application/backendBinding';
import { BackendOwnerRouter } from '../application/BackendOwnerRouter';
import { createCapturedHostBackup } from '../application/createCapturedHostBackup';
import { ForegroundModelChecks } from '../application/ForegroundModelChecks';
import {
  createConfiguredTeamOperation,
  withTeamCreationOperations,
} from '../application/HostTeamOperations';
import { prepareCapturedTeamModels } from '../application/prepareCapturedTeamModels';
import { refreshCapturedRuntimeConfiguration } from '../application/refreshCapturedRuntimeConfiguration';
import { CapturedHostClient } from '../infrastructure/CapturedHostClient';
import { captureCreatedTeamConversation } from '../infrastructure/CapturedLocalModelReadiness';
import {
  capturedLegacyRuntimeSourceGrant,
  capturedRuntimeSourceGrant,
} from '../infrastructure/capturedRuntimeSourceGrant';
import { CapturedScheduledRuns } from '../infrastructure/CapturedScheduledRuns';
import { CapturedTeamRegistry } from '../infrastructure/CapturedTeamRegistry';
import { captureMainWindowsCustody } from '../infrastructure/CapturedWindowsCustody';
import { FileHandleBindingStore } from '../infrastructure/FileHandleBindingStore';
import {
  assertRetainedDesktopBackendDescriptor,
  captureDesktopHostSourceInstallation,
  loadRetainedDesktopBackendDescriptor,
  readRetainedDesktopOwnerOriginal,
} from '../infrastructure/loadDesktopBackendDescriptor';
import {
  type CapturedConnectionUnavailable,
  readCapturedConnectionAvailability,
  readCapturedOwnerAvailability,
} from '../infrastructure/readCapturedConnectionAvailability';
import { CapturedStoppedTeamImport } from '../infrastructure/stopped-import/CapturedStoppedTeamImport';

import { captureHostPromptSuggestions } from './captureHostPromptSuggestions';
import { createDesktopBackendFacade } from './createDesktopBackendFacade';
import { createOriginalHostTeamOperations } from './createOriginalHostTeamOperations';
import { projectDesktopRegistryHandle } from './DesktopBackendCompositionContext';
import { DesktopBackendManagementTargets } from './DesktopBackendManagementTargets';
import { createAccountTeamPreparation } from './prepareCreatedAccountTeam';

import type { BackendHandle } from '../../contracts';
import type { BackendConnectionSnapshot } from '../../contracts/connections';
import type { BackendOperationsFacade } from '../adapters/input/BackendOperationsFacade';
import type {
  BackendOwnerRef,
  BackendRequestGuard,
  HandleBindingStore,
} from '../application/backendBinding';
import type { CapturedBackendOwner } from '../application/BackendOwnerRouter';
import type { CapturedTeamModelRequest } from '../application/prepareCapturedTeamModels';
import type { CapturedProviderManagement } from '../infrastructure/CapturedProviderManagement';
import type {
  DesktopBackendDescriptor,
  RetainedDesktopBackendDescriptor,
} from '../infrastructure/loadDesktopBackendDescriptor';
import type { DesktopBackendFeatureOptions, InitializationPhase } from './DesktopBackendOptions';
import type {
  CreateTeamRegistryPayload,
  TeamRegistryRecord,
} from '@agent-teams/legacy-agent-host/team-registry/contracts';

export type { DesktopBackendFeatureOptions } from './DesktopBackendOptions';

export class DesktopBackendFeature {
  readonly facade: BackendOperationsFacade;
  readonly originalTeamOperations: ReturnType<typeof createOriginalHostTeamOperations>;
  readonly prepareCreatedTeam: ReturnType<typeof createAccountTeamPreparation>;
  private readonly store: HandleBindingStore;
  private router?: BackendOwnerRouter;
  private descriptor?: DesktopBackendDescriptor;
  private retainedDescriptor?: RetainedDesktopBackendDescriptor;
  private initializePromise?: Promise<void>;
  private sealed = false;
  private state: BackendConnectionSnapshot['state'] = 'unconfigured';
  private unavailableReason: BackendConnectionSnapshot['unavailableReason'];
  private readonly clients = new Map<string, CapturedBackendOwner>();
  private readonly dynamicHandles = new Map<string, DesktopBackendDescriptor['handles'][number]>();
  private readonly retiredHandles = new Set<string>();
  private readonly registryReads = new Map<
    string,
    {
      promise: Promise<CapturedConnectionUnavailable[]>;
      guard: BackendRequestGuard | undefined;
      revoked(): boolean;
    }
  >();
  private readonly creationChecks = new ForegroundModelChecks();
  private readonly managementTargets: DesktopBackendManagementTargets;
  private readonly hostClientOptions: ReturnType<typeof captureHostPromptSuggestions>;

  constructor(private readonly options: DesktopBackendFeatureOptions) {
    // Selection is captured before any asynchronous access; callers cannot swap its path/hash.
    this.options = {
      ...options,
      descriptor: options.descriptor ? Object.freeze({ ...options.descriptor }) : null,
    };
    this.unavailableReason = this.options.unavailableReason;
    if (this.unavailableReason) this.state = 'hold';
    const promptOptions = captureHostPromptSuggestions({
      definitions: () => this.handleDefinitions(),
      currentClient: (key) => this.clients.get(key)?.client,
      isCurrent: () => !this.sealed && this.state === 'ready',
      publish: this.options.onNativePromptSuggestion,
      enabled: this.options.nativeNextPromptEnabled === true,
      providers: this.options.nativeNextPromptProviders,
    });
    this.hostClientOptions = (owner) => ({
      ...promptOptions(owner),
      ...captureDesktopHostSourceInstallation(this.retainedDescriptor, owner),
      ...(this.options.reviewFlowDefaultsDirectory
        ? { reviewFlowDefaultsDirectory: this.options.reviewFlowDefaultsDirectory }
        : {}),
    });
    this.store = options.bindings ?? new FileHandleBindingStore(options.bindingDirectory);
    const readSealed = () => this.sealed;
    const readState = () => this.state;
    const readRouter = () => this.router;
    const readDescriptor = () => this.descriptor;
    const readRetainedDescriptor = () => this.retainedDescriptor;
    const context = {
      get sealed() {
        return readSealed();
      },
      get state() {
        return readState();
      },
      get router() {
        return readRouter();
      },
      get descriptor() {
        return readDescriptor();
      },
      get retainedDescriptor() {
        return readRetainedDescriptor();
      },
      clients: this.clients,
      options: this.options,
      hostClientOptions: this.hostClientOptions,
      initialize: () => this.initialize(),
      definitions: () => this.handleDefinitions(),
      authorizeHandle: (contextId: string, handle: BackendHandle) =>
        this.authorizeHandle(contextId, handle),
    };
    this.managementTargets = new DesktopBackendManagementTargets(context);
    this.prepareCreatedTeam = createAccountTeamPreparation({
      checks: this.creationChecks,
      accounts: this.managementTargets.creationAccounts,
      capture: (contextId, guard) => this.captureTeamCreation(contextId, guard),
    });
    this.facade = createDesktopBackendFacade(context);
    this.originalTeamOperations = createOriginalHostTeamOperations(context, (contextId, guard) =>
      this.registry(contextId, guard)
    );
  }

  initialize(): Promise<void> {
    if (this.sealed) return Promise.resolve();
    this.initializePromise ??= this.load();
    return this.initializePromise;
  }

  private async load(): Promise<void> {
    const selection = this.options.descriptor;
    if (!selection) return;
    let phase: InitializationPhase = 'descriptor';
    try {
      const retainedDescriptor = await loadRetainedDesktopBackendDescriptor(selection);
      const descriptor = retainedDescriptor.descriptor;
      if (this.sealed) return;
      this.retainedDescriptor = retainedDescriptor;
      const router = new BackendOwnerRouter(this.store);
      this.router = router;
      phase = 'owner-registration';
      for (const owner of descriptor.owners) {
        const nativeCustody = captureMainWindowsCustody(
          owner.profile,
          (actualOriginal) => {
            assertRetainedDesktopBackendDescriptor(retainedDescriptor);
            const original = readRetainedDesktopOwnerOriginal(retainedDescriptor, owner);
            if (!original) throw new BackendRoutingError('hold');
            original.profile.assertCurrent();
            original.descriptor.assertCurrent();
            const selected = (descriptor.management ?? []).filter(
              (entry) => ownerKey(entry.owner) === ownerKey(owner)
            );
            const grants =
              actualOriginal === undefined
                ? selected.map((entry) =>
                    capturedRuntimeSourceGrant(descriptor, entry, retainedDescriptor)
                  )
                : selected
                    .map((entry) => capturedLegacyRuntimeSourceGrant(descriptor, entry))
                    .filter((grant) => isDeepStrictEqual(grant, actualOriginal));
            if (actualOriginal !== undefined && grants.length !== 1)
              throw new BackendRoutingError('hold');
            original.profile.assertCurrent();
            original.descriptor.assertCurrent();
            assertRetainedDesktopBackendDescriptor(retainedDescriptor);
            return grants;
          },
          readRetainedDesktopOwnerOriginal(retainedDescriptor, owner)
        );
        const captured = {
          ownerId: owner.ownerId,
          revision: owner.revision,
          storageRoot: owner.storageRoot,
          client: new CapturedHostClient(
            owner.profile,
            nativeCustody,
            undefined,
            this.hostClientOptions(owner)
          ),
          ...(nativeCustody ? { nativeCustody } : {}),
        };
        router.registerOwner(captured);
        this.clients.set(ownerKey(owner), captured);
      }
      for (const handle of descriptor.handles) {
        if (this.sealed) return;
        phase = 'handle-read';
        const existing = await this.store.read(handle.handleId);
        if (this.sealed) return;
        const selected = this.clients.get(ownerKey(handle.owner));
        if (!selected) throw new BackendRoutingError('hold');
        // A changed private descriptor cannot rebind a retained handle under the same public key.
        if (
          existing &&
          (ownerKey(existing.owner) !== ownerKey(handle.owner) ||
            existing.owner.storageRoot !== selected.storageRoot ||
            existing.owner.profileId !== selected.client.profile.profileId ||
            existing.owner.buildId !== selected.client.profile.expectedBuildId ||
            existing.owner.nodeSha256 !== selected.client.profile.nodeSha256 ||
            existing.owner.hostEntrySha256 !== selected.client.profile.hostEntrySha256)
        )
          throw new BackendRoutingError('hold');
        router.setDefault(handle.owner);
        phase = 'handle-publication';
        await router.createHandle(handle.handleId, handle.scope);
      }
      if (this.sealed) return;
      phase = 'default-owner';
      router.setDefault(descriptor.defaultOwner);
      this.descriptor = descriptor;
      this.state = 'ready';
    } catch (error) {
      if (!this.sealed) {
        this.state = 'hold';
        this.unavailableReason = 'initialization-failed';
      }
      try {
        this.options.onInitializationFailure?.(
          phase,
          error instanceof BackendRoutingError ? error.code : 'unexpected'
        );
      } catch {
        /* Diagnostics cannot alter the original failed admission. */
      }
      await this.router?.shutdown();
      await this.closeNativeOwners();
    }
  }

  private handleDefinitions(): readonly DesktopBackendDescriptor['handles'][number][] {
    return [...(this.descriptor?.handles ?? []), ...this.dynamicHandles.values()];
  }

  private async registry(
    contextId: string,
    guard?: BackendRequestGuard
  ): Promise<{ client: CapturedTeamRegistry; owner: BackendOwnerRef }> {
    assertBackendRequestGuard(guard);
    await this.initialize();
    assertBackendRequestGuard(guard);
    const selected = this.descriptor?.creation,
      router = this.router;
    if (this.sealed || this.state !== 'ready' || !selected || !router)
      throw new BackendRoutingError('unavailable');
    if (!selected.contextIds.includes(contextId)) throw new BackendRoutingError('forbidden');
    const captured = this.clients.get(ownerKey(selected.owner));
    if (!captured) throw new BackendRoutingError('hold');
    return {
      owner: selected.owner,
      client: new CapturedTeamRegistry({
        owner: router.ownerBinding(selected.owner),
        client: captured.client,
        start: () => router.startOwner(selected.owner),
        available: () =>
          !this.sealed &&
          this.state === 'ready' &&
          this.clients.get(ownerKey(selected.owner)) === captured,
      }),
    };
  }

  private async registerDynamic(
    record: TeamRegistryRecord,
    owner: BackendOwnerRef,
    contextId: string,
    guard?: BackendRequestGuard
  ): Promise<void> {
    assertBackendRequestGuard(guard);
    if (record.contextId !== contextId || !this.router || this.sealed)
      throw new BackendRoutingError('forbidden');
    const entry = projectDesktopRegistryHandle(record, owner, contextId);
    const prior = this.handleDefinitions().find((row) => row.handleId === entry.handleId);
    if (prior && JSON.stringify(prior) !== JSON.stringify(entry))
      throw new BackendRoutingError('binding-conflict');
    await this.router.createHandle(entry.handleId, entry.scope, owner);
    assertBackendRequestGuard(guard, 'unknown');
    if (this.sealed) throw new BackendRoutingError('shutting-down');
    this.dynamicHandles.set(entry.handleId, entry);
  }

  /** Main-only transfer authority for this exact configured owner/profile/principal. */
  async captureStoppedImport(contextId: string, guard: BackendRequestGuard) {
    await this.initialize();
    assertBackendRequestGuard(guard);
    const selected = this.descriptor?.creation,
      router = this.router;
    if (this.sealed || this.state !== 'ready' || !selected?.importAuthority || !router)
      throw new BackendRoutingError('unavailable');
    if (!selected.contextIds.includes(contextId)) throw new BackendRoutingError('forbidden');
    const captured = this.clients.get(ownerKey(selected.owner));
    if (!captured) throw new BackendRoutingError('hold');
    const available = () =>
      !this.sealed &&
      this.state === 'ready' &&
      this.clients.get(ownerKey(selected.owner)) === captured;
    const owner = router.ownerBinding(selected.owner);
    return {
      client: new CapturedStoppedTeamImport({
        owner,
        client: captured.client,
        start: () => router.startOwner(selected.owner),
        available,
      }),
      authority: {
        root: owner.storageRoot,
        ownerId: owner.ownerId,
        profileId: owner.profileId,
        principalId: selected.importAuthority.principalId,
        contextIds: [...selected.contextIds],
        assertCurrent: () => {
          assertBackendRequestGuard(guard);
          if (!available()) throw new BackendRoutingError('unavailable');
        },
      },
      registerPublished: (record: TeamRegistryRecord) =>
        this.registerDynamic(record, selected.owner, contextId, guard),
    };
  }

  /** Read creation metadata from its original Host; Main stores only immutable routing bindings. */
  async discoverBindings(
    contextId: string,
    guard?: BackendRequestGuard
  ): Promise<BackendConnectionSnapshot> {
    await this.initialize();
    assertBackendRequestGuard(guard);
    if (!this.router || this.state !== 'ready') {
      if (this.descriptor?.creation?.contextIds.includes(contextId))
        await this.registry(contextId, guard);
      return this.listBindings(contextId);
    }
    const router = this.router,
      clients = new Map(this.clients);
    const current = () => {
      assertBackendRequestGuard(guard);
      if (
        this.sealed ||
        this.state !== 'ready' ||
        this.router !== router ||
        [...clients].some(([key, captured]) => this.clients.get(key) !== captured)
      )
        throw new BackendRoutingError('unavailable');
    };
    const capturedGuard = {
      isCurrent: () => {
        current();
        return true;
      },
    };
    const unavailable = new Map<string, CapturedConnectionUnavailable>();
    const retain = (rows: CapturedConnectionUnavailable[]) => {
      current();
      for (const row of rows)
        if (!unavailable.has(row.ownerResourceRef)) unavailable.set(row.ownerResourceRef, row);
    };
    const creation = this.descriptor?.creation;
    if (creation?.contextIds.includes(contextId)) {
      const startReading = () => {
        let revoked = false;
        const originalCurrent = () => {
          if (revoked) throw new BackendRoutingError('forbidden');
          try {
            current();
          } catch (error) {
            if (error instanceof BackendRoutingError && error.code === 'forbidden') revoked = true;
            throw error;
          }
        };
        const originalGuard = {
          isCurrent: () => {
            originalCurrent();
            return true;
          },
        };
        const promise = (async () => {
          const result = await readCapturedOwnerAvailability({
            router,
            owner: creation.owner,
            assertCurrent: originalCurrent,
            read: async () => {
              const target = await this.registry(contextId, originalGuard);
              return target.client.list(contextId, originalGuard);
            },
          });
          if ('unavailable' in result) return [result.unavailable];
          for (const record of result.value.teams) {
            originalCurrent();
            await this.registerDynamic(record, creation.owner, contextId, originalGuard);
            originalCurrent();
          }
          return [];
        })();
        const reading = { promise, guard, revoked: () => revoked };
        this.registryReads.set(contextId, reading);
        void promise
          .finally(() => {
            if (this.registryReads.get(contextId) === reading) this.registryReads.delete(contextId);
          })
          .catch(() => undefined);
        return reading;
      };
      const shared = this.registryReads.get(contextId);
      let rows: CapturedConnectionUnavailable[];
      try {
        rows = await (shared ?? startReading()).promise;
      } catch (error) {
        current();
        // A new caller must not inherit a retired renderer's refusal. Only a
        // joined, revoked read permits one fresh discovery under its own guard.
        if (!shared || shared.guard === guard || !shared.revoked()) throw error;
        rows = await (this.registryReads.get(contextId) ?? startReading()).promise;
      }
      retain(rows);
    }
    const entries = this.handleDefinitions().filter((entry) => entry.contextId === contextId);
    const retired = await readCapturedConnectionAvailability({
      contextId,
      router,
      clients,
      entries,
      assertCurrent: current,
      guard: capturedGuard,
    });
    retain(retired.unavailable);
    for (const entry of entries)
      if (retired.replaced.has(ownerKey(entry.owner))) this.retiredHandles.delete(entry.handleId);
    for (const handle of retired.retired) this.retiredHandles.add(handle);
    const snapshot = this.listBindings(contextId);
    current();
    return unavailable.size
      ? { ...snapshot, unavailableOwners: [...unavailable.values()] }
      : snapshot;
  }

  async createConfiguredTeam(
    contextId: string,
    commandId: string,
    payload: CreateTeamRegistryPayload,
    guard?: BackendRequestGuard
  ): Promise<BackendHandle> {
    const captured = structuredClone(payload);
    if (captured.contextId !== contextId) throw new BackendRoutingError('forbidden');
    const target = await this.registry(contextId, guard);
    if (!this.router) throw new BackendRoutingError('unavailable');
    return createConfiguredTeamOperation({
      client: target.client,
      ownerResourceRef: this.router.ownerDisplayRef(target.owner),
      commandId,
      payload: captured,
      guard,
      integration: this.options.teamOperations?.(),
      register: (record) => this.registerDynamic(record, target.owner, contextId, guard),
    });
  }

  /** Captures one creation owner for preparation, polling and original cleanup. */
  async captureTeamCreation(contextId: string, guard: BackendRequestGuard) {
    const target = await this.registry(contextId, guard);
    const captured = this.clients.get(ownerKey(target.owner));
    const router = this.router;
    if (!router || !captured) throw new BackendRoutingError('unavailable');
    return this.managementTargets.creationAccounts.wrap(
      contextId,
      withTeamCreationOperations(
        (creationCapture) =>
          captureCreatedTeamConversation({
            ...target,
            router,
            contextId,
            guard,
            requestTimeoutMs: captured.client.profile.requestTimeoutMs,
            creationCapture,
            refreshSources: (cwd, profileId) =>
              this.refreshLaunchConfiguration(contextId, cwd, guard, undefined, profileId),
            register: (record) => this.registerDynamic(record, target.owner, contextId, guard),
          }),
        { contextId, ownerResourceRef: router.ownerDisplayRef(target.owner) },
        () => this.options.teamOperations?.()
      )
    );
  }

  prepareCapturedModels(
    handle: BackendHandle,
    request: CapturedTeamModelRequest,
    guard: BackendRequestGuard
  ) {
    return prepareCapturedTeamModels({
      handle,
      request,
      isCurrent: () => guard.isCurrent(),
      intents: this.options.modelIntents,
      backend: {
        invoke: (input, readiness) =>
          this.facade.invoke(
            input,
            input.operation === 'team.launch.probe.cancel' ? undefined : guard,
            readiness
          ),
      },
    });
  }

  /** Restored background schedules retain this exact owner/router independently of the visible tab. */
  async captureScheduledRuns(
    contextId: string,
    handle: BackendHandle,
    scheduleId: string,
    guard: BackendRequestGuard
  ) {
    handle = Object.freeze({ ...handle });
    assertBackendRequestGuard(guard);
    await this.initialize();
    assertBackendRequestGuard(guard);
    const router = this.router,
      definition = this.handleDefinitions().find((row) => row.handleId === handle.handleId);
    if (!router || !definition || this.sealed || !this.authorizeHandle(contextId, handle))
      throw new BackendRoutingError('forbidden');
    await router.startOwner(definition.owner);
    const owned = {
      isCurrent: () =>
        !this.sealed && this.router === router && this.authorizeHandle(contextId, handle),
    };
    const current = { isCurrent: () => owned.isCurrent() && guard.isCurrent() };
    assertBackendRequestGuard(current);
    return new CapturedScheduledRuns(
      (operation, runId, payload) =>
        router.request(handle, {
          commandId: operation === 'start' ? runId : `${runId}:${operation}`,
          method: `schedule.run.${operation}`,
          payload,
          control: operation !== 'start',
          guard: operation === 'cancel' ? owned : current,
        }),
      scheduleId
    );
  }

  /** Existing backup scheduler captures one exact foreground owner set per invocation. */
  async captureBackup(contextId: string, guard: BackendRequestGuard) {
    const selected = await this.discoverBindings(contextId, guard);
    assertBackendRequestGuard(guard);
    const router = this.router;
    if (selected.state !== 'ready' || selected.unavailableOwners?.length || !router)
      throw new BackendRoutingError('hold');
    const handles = selected.bindings.map((entry) => ({ ...entry.handle }));
    return createCapturedHostBackup({
      handles,
      router,
      guard: {
        isCurrent: () =>
          !this.sealed &&
          this.router === router &&
          guard.isCurrent() &&
          handles.every((handle) => this.authorizeHandle(contextId, handle)),
      },
    });
  }

  listBindings(contextId: string): BackendConnectionSnapshot {
    const router = this.router;
    return {
      state: this.sealed ? 'shutting-down' : this.state,
      ...(!this.sealed && this.state === 'hold' && this.unavailableReason
        ? { unavailableReason: this.unavailableReason }
        : {}),
      bindings:
        this.state !== 'ready' || this.sealed || !router
          ? []
          : this.handleDefinitions()
              .filter(
                (entry) => entry.contextId === contextId && !this.retiredHandles.has(entry.handleId)
              )
              .map((entry) => ({
                handle: { handleId: entry.handleId },
                label: entry.label,
                ...(entry.projectContextMode
                  ? { projectContextMode: entry.projectContextMode }
                  : {}),
                ...(entry.projectContext
                  ? { projectContext: structuredClone(entry.projectContext) }
                  : {}),
                ownerResourceRef: router.ownerDisplayRef(entry.owner),
                teamResourceRef: crossTeamTeamResourceRef(
                  router.ownerDisplayRef(entry.owner),
                  entry.scope
                ),
                members: entry.members.map((member) => ({
                  memberId: member.memberId,
                  label: member.label,
                })),
              })),
    };
  }

  authorizeHandle(contextId: string, handle: BackendHandle): boolean {
    return (
      !this.sealed &&
      this.state === 'ready' &&
      this.handleDefinitions().some(
        (entry) => entry.contextId === contextId && entry.handleId === handle.handleId
      )
    );
  }

  /** Package acquisition grants no Host publication or launch authority. */
  async runtimeInstallationMode(
    contextId: string,
    runtimeId: 'opencode' | 'codex',
    guard: BackendRequestGuard
  ): ReturnType<DesktopBackendManagementTargets['runtimeInstallationMode']> {
    return this.managementTargets.runtimeInstallationMode(contextId, runtimeId, guard);
  }

  /** Native Host health, independent of provider authentication and any fork installation. */
  async readRuntimeHealth(
    contextId: string,
    guard?: BackendRequestGuard
  ): Promise<{ buildId: string }> {
    assertBackendRequestGuard(guard);
    await this.initialize();
    assertBackendRequestGuard(guard);
    const descriptor = this.descriptor,
      router = this.router;
    if (this.sealed || this.state !== 'ready' || !descriptor || !router)
      throw new BackendRoutingError('unavailable');
    const key = ownerKey(descriptor.defaultOwner);
    const permitted = [...descriptor.handles, ...(descriptor.management ?? [])].some(
      (entry) => entry.contextId === contextId && ownerKey(entry.owner) === key
    );
    if (!permitted) throw new BackendRoutingError('forbidden');
    const handshake = await router.startOwner(descriptor.defaultOwner);
    assertBackendRequestGuard(guard);
    if (this.sealed) throw new BackendRoutingError('shutting-down');
    return { buildId: handshake.buildId };
  }

  async captureProviderManagement(
    contextId: string,
    projectPath: string | null,
    guard?: BackendRequestGuard,
    runtimeId: 'opencode' | 'codex' | 'claude' = 'opencode',
    connectionContextToken?: string
  ): Promise<CapturedProviderManagement> {
    return this.managementTargets.captureSelectedManagement(
      contextId,
      projectPath,
      guard,
      runtimeId,
      connectionContextToken
    );
  }

  createProviderManagementClient(
    options: Parameters<DesktopBackendManagementTargets['createClient']>[0]
  ) {
    return this.managementTargets.createClient(options);
  }

  /** Main-only installer/config publication; renderer input cannot supply a grant or owner. */
  async captureRuntimeSources(
    contextId: string,
    projectPath: string | null,
    runtimeId: 'opencode' | 'codex' | 'claude',
    guard?: BackendRequestGuard,
    connectionContextToken?: string
  ) {
    return this.managementTargets.captureRuntimeSources(
      contextId,
      projectPath,
      runtimeId,
      guard,
      connectionContextToken
    );
  }

  /** New preflight only; retained read/cancel/submit keep their original source revision. */
  async refreshLaunchConfiguration(
    contextId: string,
    projectPath: string,
    guard: BackendRequestGuard,
    handle?: BackendHandle,
    managementProfileId?: string
  ): Promise<void> {
    if (!isAbsolute(projectPath) || projectPath.includes('\0'))
      throw new BackendRoutingError('invalid-binding');
    await this.initialize();
    assertBackendRequestGuard(guard);
    const owner = handle
      ? this.handleDefinitions().find(
          (row) => row.handleId === handle.handleId && row.contextId === contextId
        )?.owner
      : this.descriptor?.creation?.owner;
    if (!owner || (handle && !this.authorizeHandle(contextId, handle)))
      throw new BackendRoutingError('forbidden');
    const available =
      this.descriptor?.management?.filter(
        (row) =>
          row.contextId === contextId &&
          row.runtimeId === 'opencode' &&
          ownerKey(row.owner) === ownerKey(owner)
      ) ?? [];
    const exact = available.filter((row) => row.projectPath === resolve(projectPath));
    const matches = (
      exact.length ? exact : available.filter((row) => row.projectPath === null)
    ).filter((row) => !managementProfileId || row.profileId === managementProfileId);
    // Existing captured Teams retain their original recipes; an ambiguous current catalog is no selector.
    const selected = matches.length === 1 ? matches[0] : undefined;
    if (!selected) return;
    const sources = await this.managementTargets.captureSourceTarget(selected, guard);
    if (sources) await refreshCapturedRuntimeConfiguration(sources, selected);
  }

  /** Main Skills choices derive solely from the original authorized descriptor, including optional runtimes. */
  async captureSkillsManagement(
    contextId: string,
    projectPath: string | null,
    guard: BackendRequestGuard
  ) {
    return this.managementTargets.captureSkillsManagement(contextId, projectPath, guard);
  }

  /** Restore an original private intent; a changed descriptor cannot silently retarget it. */
  async restoreProviderManagement(
    contextId: string,
    targetId: string,
    guard?: BackendRequestGuard
  ): Promise<CapturedProviderManagement> {
    return this.managementTargets.restoreProviderManagement(contextId, targetId, guard);
  }

  shutdown(): ReturnType<BackendOwnerRouter['shutdown']> {
    this.sealed = true;
    this.state = 'shutting-down';
    return (this.router?.shutdown() ?? Promise.resolve([])).then(async (results) => {
      await this.closeNativeOwners();
      return results;
    });
  }

  private async closeNativeOwners(): Promise<void> {
    const outcomes = await Promise.all(
      [...this.clients.values()].map(
        (owner) => owner.nativeCustody?.close() ?? Promise.resolve(true)
      )
    );
    if (outcomes.some((value) => !value)) throw new BackendRoutingError('hold');
  }
}
