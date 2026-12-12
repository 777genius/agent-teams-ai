import { randomUUID } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { runtimeSourceManagementTargetId } from '@agent-teams/legacy-agent-host/runtime-sources';
import { teamHostProfileSchema } from '@agent-teams/legacy-agent-host/team-host';
import { captureProviderOAuthIntent } from '@features/runtime-provider-management/main/infrastructure/FileProviderOAuthIntentStore';
import { captureManagedProviderRuntimePreferences } from '@features/runtime-provider-management/main/readiness';

import {
  assertBackendRequestGuard,
  BackendRoutingError,
  ownerKey,
} from '../application/backendBinding';
import { refreshCapturedRuntimeConfiguration } from '../application/refreshCapturedRuntimeConfiguration';
import { captureProviderManagement } from '../infrastructure/CapturedProviderManagement';
import {
  capturedLegacyRuntimeSourceGrant,
  capturedRuntimeSourceGrant,
} from '../infrastructure/capturedRuntimeSourceGrant';
import { captureRuntimeSources } from '../infrastructure/CapturedRuntimeSources';
import {
  prepareMainWindowsRuntimeConfiguration,
  prepareMainWindowsRuntimeSource,
  prepareMainWindowsRuntimeSourceRecovery,
} from '../infrastructure/CapturedWindowsRuntimeSources';
import {
  assertRetainedDesktopBackendDescriptor,
  readRetainedDesktopOwnerOriginal,
} from '../infrastructure/loadDesktopBackendDescriptor';

import { CapturedCreationAccounts } from './CapturedCreationAccounts';
import { CapturedManagementAccounts } from './CapturedManagementAccounts';

import type { BackendRequestGuard } from '../application/backendBinding';
import type { CapturedProviderManagement } from '../infrastructure/CapturedProviderManagement';
import type { DesktopBackendDescriptor } from '../infrastructure/loadDesktopBackendDescriptor';
import type { DesktopBackendCompositionContext } from './DesktopBackendCompositionContext';
import type {
  CapturedClaudeConnection,
  RuntimeSourceSummary,
} from '@agent-teams/legacy-agent-host/runtime-sources';
import type {
  CapturedRuntimeProviderManagementDependencies,
  createCapturedRuntimeProviderManagementClient,
} from '@features/runtime-provider-management/main';
import type {
  CapturedOAuthSelectedRoute,
  ProviderOAuthIntent,
} from '@features/runtime-provider-management/main/infrastructure/FileProviderOAuthIntentStore';

/** Original management captures keep consulting the feature's live owner fences. */
export class DesktopBackendManagementTargets {
  readonly accounts: CapturedManagementAccounts;
  readonly creationAccounts: CapturedCreationAccounts;
  constructor(private readonly context: DesktopBackendCompositionContext) {
    this.accounts = new CapturedManagementAccounts(context);
    this.creationAccounts = new CapturedCreationAccounts(async (contextId, cwd, guard, token) => {
      await context.initialize();
      assertBackendRequestGuard(guard);
      const rows =
        context.descriptor?.management?.filter(
          (row) => row.runtimeId === 'opencode' && row.contextId === contextId
        ) ?? [];
      if (rows.length < 2 && !token && !rows.some((row) => this.accounts.isBlocked(row)))
        return undefined;
      const selected = await this.accounts.select(contextId, cwd, guard, token);
      if (rows.length < 2) return undefined;
      const sources = await this.captureSourceTarget(selected.row, selected.guard);
      if (!sources) throw new BackendRoutingError('unavailable');
      await sources.recover();
      assertBackendRequestGuard(selected.guard);
      const current = await sources.current();
      if (
        current.profileId === selected.row.profileId &&
        current.configRevision === selected.row.configRevision &&
        sources.capturePreferences
      ) {
        const result = await sources.refreshConfiguration({
          commandId: randomUUID(),
          expectedRevision: current.revision,
          openCodePreferences: await sources.capturePreferences(),
        });
        if (result.phase !== 'published') throw new BackendRoutingError('hold');
      }
      assertBackendRequestGuard(selected.guard);
      return selected.row.profileId;
    });
  }

  createClient(options: {
    createClient: typeof createCapturedRuntimeProviderManagementClient;
    createIntents(): NonNullable<CapturedRuntimeProviderManagementDependencies['oauth']>['intents'];
    captureContext(isCurrent?: () => boolean): { contextId: string; guard: BackendRequestGuard };
    oauth?: Pick<
      NonNullable<CapturedRuntimeProviderManagementDependencies['oauth']>,
      'openExternal' | 'emitProgress'
    >;
  }) {
    const capture =
      (runtimeId: 'opencode' | 'claude') =>
      (projectPath: string | null, current?: () => boolean, connectionContextToken?: string) => {
        const frame = options.captureContext(current);
        return this.captureSelectedManagement(
          frame.contextId,
          projectPath,
          frame.guard,
          runtimeId,
          connectionContextToken
        );
      };
    return options.createClient({
      capture: capture('opencode'),
      captureClaude: capture('claude'),
      listAccounts: (projectPath, current) => {
        const frame = options.captureContext(current);
        return this.accounts.list(frame.contextId, projectPath, frame.guard);
      },
      captureOAuthScope: (projectPath, current, token) => {
        const frame = options.captureContext(current);
        const assertCurrent = () => assertBackendRequestGuard(frame.guard);
        assertCurrent();
        return {
          assertCurrent,
          identify: () =>
            this.identifyOriginalManagement(frame.contextId, projectPath, frame.guard, token),
        };
      },
      ...(options.oauth
        ? {
            oauth: {
              ...options.oauth,
              intents: options.createIntents(),
              restore: (intent, purpose) => {
                const frame = options.captureContext();
                return this.restoreOAuthManagement(frame.contextId, intent, frame.guard, purpose);
              },
            },
          }
        : {}),
    });
  }

  private accountIsBlocked(selected: { profileId: string } | undefined): boolean {
    return (
      !!selected &&
      this.context.options?.accountSettingsChanged?.some(
        (change) => change.profileId === selected.profileId && change.blocked
      ) === true
    );
  }

  async captureSelectedManagement(
    contextId: string,
    projectPath: string | null,
    guard?: BackendRequestGuard,
    runtimeId: 'opencode' | 'codex' | 'claude' = 'opencode',
    connectionContextToken?: string
  ): Promise<CapturedProviderManagement> {
    if (
      projectPath !== null &&
      (typeof projectPath !== 'string' || !isAbsolute(projectPath) || projectPath.includes('\0'))
    )
      throw new BackendRoutingError('invalid-binding');
    const selectedPath = projectPath === null ? null : resolve(projectPath);
    assertBackendRequestGuard(guard);
    await this.context.initialize();
    assertBackendRequestGuard(guard);
    if (this.context.sealed) throw new BackendRoutingError('shutting-down');
    if (runtimeId === 'opencode') {
      const original = await this.accounts.select(
        contextId,
        selectedPath,
        guard ?? { isCurrent: () => true },
        connectionContextToken
      );
      return this.captureCurrentManagementTarget(original.row, original.guard);
    }
    const rows = this.context.descriptor?.management?.filter(
      (entry) => entry.runtimeId === runtimeId && entry.contextId === contextId
    );
    // A descriptor that lists no project rows serves every project through its global row (one Host
    // profile); a descriptor that lists project rows stays exact.
    const selected =
      rows?.find((entry) => entry.projectPath === selectedPath) ??
      (rows?.some((entry) => entry.projectPath !== null)
        ? undefined
        : rows?.find((entry) => entry.projectPath === null));
    if (!selected) throw new BackendRoutingError('unavailable');
    return this.captureCurrentManagementTarget(selected, guard, selectedPath);
  }

  async identifyOriginalManagement(
    contextId: string,
    projectPath: string | null,
    guard: BackendRequestGuard,
    token?: string
  ): Promise<CapturedOAuthSelectedRoute> {
    if (
      projectPath !== null &&
      (typeof projectPath !== 'string' || !isAbsolute(projectPath) || projectPath.includes('\0'))
    )
      throw new BackendRoutingError('invalid-binding');
    const path = projectPath === null ? null : resolve(projectPath);
    assertBackendRequestGuard(guard);
    await this.context.initialize();
    assertBackendRequestGuard(guard);
    const descriptor = this.context.descriptor;
    const account = await this.accounts.select(contextId, path, guard, token);
    const matches = descriptor?.management?.filter(
      (entry) =>
        entry.contextId === contextId &&
        entry.projectPath === account.row.projectPath &&
        entry.runtimeId === 'opencode' &&
        entry.profileId === account.row.profileId
    );
    if (!descriptor || matches?.length !== 1 || matches[0] !== account.row)
      throw new BackendRoutingError('hold');
    const selected = matches[0];
    const owner = this.context.clients.get(ownerKey(selected.owner));
    const original = structuredClone(descriptor),
      issuer = this.context.retainedDescriptor;
    let lost = false;
    const assertCurrent = () => {
      if (lost) throw new BackendRoutingError('hold');
      try {
        assertBackendRequestGuard(account.guard);
        if (issuer) assertRetainedDesktopBackendDescriptor(issuer);
        if (
          !owner ||
          this.context.sealed ||
          this.context.state !== 'ready' ||
          this.context.descriptor !== descriptor ||
          !descriptor.management?.includes(selected) ||
          !isDeepStrictEqual(descriptor, original) ||
          this.context.retainedDescriptor !== issuer ||
          this.context.clients.get(ownerKey(selected.owner)) !== owner
        )
          throw new BackendRoutingError('hold');
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    const originalGuard = {
      isCurrent: () => {
        assertCurrent();
        return true;
      },
    };
    assertCurrent();
    return {
      assertCurrent,
      capture: async () => {
        assertCurrent();
        const target = await this.captureCurrentManagementTarget(selected, originalGuard);
        assertCurrent();
        return target;
      },
      restore: (intent) => this.restoreOriginalManagementTarget(selected, intent, originalGuard),
    };
  }

  async restoreOriginalManagementTarget(
    selected: NonNullable<DesktopBackendDescriptor['management']>[number],
    raw: ProviderOAuthIntent,
    guard: BackendRequestGuard,
    purpose?: 'cancel'
  ): Promise<CapturedProviderManagement> {
    const saved = captureProviderOAuthIntent(raw);
    assertBackendRequestGuard(guard);
    const descriptor = this.context.descriptor,
      router = this.context.router;
    const owner = this.context.clients.get(ownerKey(selected.owner));
    if (
      !descriptor ||
      !router ||
      !owner ||
      this.context.sealed ||
      this.context.state !== 'ready' ||
      !descriptor.management?.includes(selected) ||
      (saved.runtimeId ?? 'opencode') !== selected.runtimeId
    )
      throw new BackendRoutingError('hold');
    const originalDescriptor = structuredClone(descriptor),
      issuer = this.context.retainedDescriptor;
    let lost = false;
    const assertCurrent = () => {
      if (lost) throw new BackendRoutingError('hold');
      try {
        assertBackendRequestGuard(guard);
        if (issuer) assertRetainedDesktopBackendDescriptor(issuer);
        if (
          this.context.sealed ||
          this.context.state !== 'ready' ||
          this.context.descriptor !== descriptor ||
          this.context.retainedDescriptor !== issuer ||
          !isDeepStrictEqual(descriptor, originalDescriptor) ||
          this.context.clients.get(ownerKey(selected.owner)) !== owner
        )
          throw new BackendRoutingError('hold');
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    assertCurrent();
    const targetId = saved.targetIdentity
      ? this.managementTargetId.bind(this)
      : this.legacyManagementTargetId.bind(this);
    let profileId = selected.profileId,
      configRevision = selected.configRevision;
    if (targetId(selected) !== saved.targetId) {
      if (selected.runtimeId !== 'opencode') throw new BackendRoutingError('hold');
      const sources = saved.targetIdentity
        ? await this.captureSourceTarget(selected, guard)
        : await this.captureLegacySourceOriginal(selected, guard);
      assertCurrent();
      if (!sources) throw new BackendRoutingError('hold');
      const original = await sources.managementOriginal(saved.operationId, purpose);
      assertCurrent();
      if (
        original.operationId !== saved.operationId ||
        targetId(selected, original) !== saved.targetId
      )
        throw new BackendRoutingError('hold');
      profileId = original.profileId;
      configRevision = original.configRevision;
    }
    const ownerAvailable = () => {
      assertCurrent();
      return true;
    };
    assertCurrent();
    return captureProviderManagement({
      targetId: saved.targetId,
      profileId,
      configRevision,
      ...(saved.targetIdentity ? { targetIdentity: saved.targetIdentity } : {}),
      ...(selected.preferences ? { preferences: selected.preferences } : {}),
      client: owner.client,
      start: () => router.startOwner(selected.owner),
      ownerAvailable,
      foregroundCurrent: () => guard.isCurrent(),
    });
  }

  private async restoreOAuthManagement(
    contextId: string,
    raw: ProviderOAuthIntent,
    guard: BackendRequestGuard,
    purpose?: 'cancel'
  ) {
    const saved = captureProviderOAuthIntent(raw);
    assertBackendRequestGuard(guard);
    await this.context.initialize();
    assertBackendRequestGuard(guard);
    const rows =
      this.context.descriptor?.management?.filter(
        (entry) =>
          entry.contextId === contextId && entry.runtimeId === (saved.runtimeId ?? 'opencode')
      ) ?? [];
    for (const selected of rows) {
      try {
        return await this.restoreOriginalManagementTarget(selected, saved, guard, purpose);
      } catch {
        assertBackendRequestGuard(guard);
      }
    }
    throw new BackendRoutingError('hold');
  }

  managementTargetId(
    selected: NonNullable<DesktopBackendDescriptor['management']>[number],
    revision?: Pick<RuntimeSourceSummary, 'sourceId' | 'revision' | 'profileId' | 'configRevision'>
  ): string {
    if (!this.context.descriptor) throw new BackendRoutingError('hold');
    if (selected.runtimeId !== 'opencode') return this.legacyManagementTargetId(selected, revision);
    const grant = capturedRuntimeSourceGrant(
      this.context.descriptor,
      selected,
      this.context.retainedDescriptor
    );
    const base =
      !revision ||
      (revision.profileId === selected.profileId &&
        revision.configRevision === selected.configRevision);
    if (
      !base &&
      (revision.profileId !== `runtime-source:${revision.revision}` ||
        revision.configRevision !== revision.profileId)
    )
      throw new BackendRoutingError('hold');
    return runtimeSourceManagementTargetId(
      grant.targetId,
      base
        ? { kind: 'base', profileId: selected.profileId, configRevision: selected.configRevision }
        : {
            kind: 'source',
            sourceId: revision.sourceId,
            revision: revision.revision,
            profileId: revision.profileId,
            configRevision: revision.configRevision,
          }
    );
  }

  legacyManagementTargetId(
    selected: NonNullable<DesktopBackendDescriptor['management']>[number],
    revision?: Pick<RuntimeSourceSummary, 'sourceId' | 'revision' | 'profileId' | 'configRevision'>
  ): string {
    if (!this.context.descriptor) throw new BackendRoutingError('hold');
    return capturedLegacyRuntimeSourceGrant(
      this.context.descriptor,
      revision
        ? { ...selected, profileId: revision.profileId, configRevision: revision.configRevision }
        : selected
    ).targetId;
  }

  captureManagementTarget(
    selected: NonNullable<DesktopBackendDescriptor['management']>[number] | undefined,
    guard?: BackendRequestGuard,
    revision?: RuntimeSourceSummary,
    claudeConnection?: CapturedClaudeConnection
  ): CapturedProviderManagement {
    const router = this.context.router;
    if (this.context.state !== 'ready' || !selected || !router)
      throw new BackendRoutingError('unavailable');
    const owner = this.context.clients.get(ownerKey(selected.owner));
    if (!owner) throw new BackendRoutingError('hold');
    const profileId = revision?.profileId ?? selected.profileId;
    const configRevision = revision?.configRevision ?? selected.configRevision;
    const descriptor = this.context.descriptor,
      issuer = this.context.retainedDescriptor;
    const targetId = this.managementTargetId(selected, revision);
    return captureProviderManagement({
      targetId,
      ...(claudeConnection ? { claudeConnection } : {}),
      ...(selected.runtimeId === 'opencode'
        ? { targetIdentity: { version: 1, kind: 'source-family' } as const }
        : {}),
      profileId,
      configRevision,
      ...(selected.preferences ? { preferences: selected.preferences } : {}),
      refreshConfiguration: () =>
        this.captureCurrentManagementTarget(
          selected,
          guard,
          claudeConnection?.material.projectPath
        ),
      client: owner.client,
      start: () => router.startOwner(selected.owner),
      ownerAvailable: () =>
        !this.context.sealed &&
        this.context.state === 'ready' &&
        this.context.descriptor === descriptor &&
        this.context.retainedDescriptor === issuer &&
        this.managementTargetId(selected, revision) === targetId &&
        this.context.clients.get(ownerKey(selected.owner)) === owner,
      foregroundCurrent: () => guard?.isCurrent() ?? true,
    });
  }

  async captureCurrentManagementTarget(
    selected: NonNullable<DesktopBackendDescriptor['management']>[number] | undefined,
    guard?: BackendRequestGuard,
    projectPath?: string | null
  ): Promise<CapturedProviderManagement> {
    if (this.accountIsBlocked(selected)) throw new BackendRoutingError('hold');
    const sources = await this.captureSourceTarget(selected, guard, projectPath);
    return this.captureManagementTarget(
      selected,
      guard,
      sources ? await refreshCapturedRuntimeConfiguration(sources, selected) : undefined,
      sources?.readClaudeConnection?.()
    );
  }

  /** Historical intent restoration receives only the bounded original-metadata operation. */
  async captureLegacySourceOriginal(
    selected: NonNullable<DesktopBackendDescriptor['management']>[number],
    guard: BackendRequestGuard
  ) {
    assertBackendRequestGuard(guard);
    const descriptor = this.context.descriptor,
      issuer = this.context.retainedDescriptor;
    const router = this.context.router,
      owner = this.context.clients.get(ownerKey(selected.owner));
    if (!descriptor || !router || !owner || !descriptor.management?.includes(selected))
      throw new BackendRoutingError('hold');
    const original = structuredClone(descriptor);
    const readGrant = () =>
      issuer
        ? capturedRuntimeSourceGrant(descriptor, selected, issuer)
        : capturedLegacyRuntimeSourceGrant(descriptor, selected);
    const grant = readGrant();
    let lost = false;
    const assertOriginal = () => {
      if (lost) throw new BackendRoutingError('hold');
      try {
        assertBackendRequestGuard(guard);
        if (issuer) assertRetainedDesktopBackendDescriptor(issuer);
        if (
          this.context.sealed ||
          this.context.state !== 'ready' ||
          this.context.descriptor !== descriptor ||
          this.context.retainedDescriptor !== issuer ||
          this.context.clients.get(ownerKey(selected.owner)) !== owner ||
          !isDeepStrictEqual(descriptor, original) ||
          !isDeepStrictEqual(readGrant(), grant)
        )
          throw new BackendRoutingError('hold');
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    assertOriginal();
    const handshake = await router.startOwner(selected.owner);
    assertOriginal();
    if (!handshake.capabilities.includes('runtime.sources')) throw new BackendRoutingError('hold');
    const source = captureRuntimeSources({
      grant,
      client: owner.client,
      start: () => router.startOwner(selected.owner),
      ownerAvailable: () => {
        assertOriginal();
        return true;
      },
      foregroundCurrent: () => guard.isCurrent(),
    });
    return Object.freeze({ managementOriginal: source.managementOriginal.bind(source) });
  }

  async captureSourceTarget(
    selected: NonNullable<DesktopBackendDescriptor['management']>[number] | undefined,
    guard?: BackendRequestGuard,
    projectPath?: string | null
  ) {
    assertBackendRequestGuard(guard);
    const router = this.context.router;
    if (this.context.sealed || this.context.state !== 'ready' || !selected || !router)
      throw new BackendRoutingError('unavailable');
    const owner = this.context.clients.get(ownerKey(selected.owner));
    if (!owner) throw new BackendRoutingError('hold');
    const descriptor = this.context.descriptor,
      issuer = this.context.retainedDescriptor;
    if (!descriptor) throw new BackendRoutingError('hold');
    const grant = capturedRuntimeSourceGrant(descriptor, selected, issuer);
    const assertSourceOriginal = () => {
      if (
        this.context.descriptor !== descriptor ||
        this.context.retainedDescriptor !== issuer ||
        !isDeepStrictEqual(capturedRuntimeSourceGrant(descriptor, selected, issuer), grant)
      )
        throw new BackendRoutingError('hold');
    };
    const handshake = await router.startOwner(selected.owner);
    assertBackendRequestGuard(guard);
    assertSourceOriginal();
    if (this.context.sealed || this.context.clients.get(ownerKey(selected.owner)) !== owner)
      throw new BackendRoutingError('unavailable');
    if (!handshake.capabilities.includes('runtime.sources')) return undefined;
    const ownerAvailable = () => {
      assertSourceOriginal();
      return (
        !this.context.sealed &&
        this.context.state === 'ready' &&
        this.context.clients.get(ownerKey(selected.owner)) === owner
      );
    };
    const nativeCurrent = () => ownerAvailable() && (guard?.isCurrent() ?? true);
    return captureRuntimeSources({
      grant,
      ...(selected.runtimeId === 'claude' && this.context.options.captureClaudeConnection
        ? {
            captureClaudeConnection: () =>
              this.context.options.captureClaudeConnection!(
                projectPath === undefined ? selected.projectPath : projectPath
              ),
          }
        : {}),
      client: owner.client,
      start: () => router.startOwner(selected.owner),
      ownerAvailable,
      foregroundCurrent: () => guard?.isCurrent() ?? true,
      ...(owner.nativeCustody
        ? {
            prepareNativePublication: (input) =>
              prepareMainWindowsRuntimeSource(owner.nativeCustody!, grant, input, nativeCurrent),
            prepareNativeRecovery: () =>
              prepareMainWindowsRuntimeSourceRecovery(owner.nativeCustody!, grant, nativeCurrent),
            prepareNativeConfiguration: (input) =>
              prepareMainWindowsRuntimeConfiguration(
                owner.nativeCustody!,
                grant,
                input,
                nativeCurrent
              ),
          }
        : {}),
      ...(selected.runtimeId === 'opencode' && selected.preferences
        ? {
            capturePreferences: () =>
              captureManagedProviderRuntimePreferences(
                selected.preferences!,
                () =>
                  !this.context.sealed &&
                  this.context.state === 'ready' &&
                  this.context.clients.get(ownerKey(selected.owner)) === owner &&
                  (guard?.isCurrent() ?? true)
              ),
          }
        : {}),
    });
  }

  /** Main-only installer/config publication; renderer input cannot supply a grant or owner. */
  async runtimeInstallationMode(
    contextId: string,
    runtimeId: 'opencode' | 'codex',
    guard: BackendRequestGuard
  ): Promise<'captured' | 'package-only' | 'support-only'> {
    await this.context.initialize();
    assertBackendRequestGuard(guard);
    if (this.context.sealed) throw new BackendRoutingError('shutting-down');
    if (
      this.context.state === 'hold' &&
      this.context.options.unavailableReason === 'providers-unavailable' &&
      !this.context.options.descriptor
    )
      return 'package-only';
    if (
      runtimeId === 'opencode' &&
      this.context.state === 'hold' &&
      this.context.options.unavailableReason === 'opencode-support-missing' &&
      !this.context.options.descriptor
    )
      return 'support-only';
    const descriptor = this.context.descriptor;
    if (this.context.state !== 'ready' || !descriptor) throw new BackendRoutingError('unavailable');
    if (
      runtimeId === 'opencode' &&
      descriptor.management?.some(
        (row) =>
          row.contextId === contextId &&
          row.runtimeId === 'opencode' &&
          this.context.options.accountSettingsChanged?.some(
            (change) =>
              change.profileId === row.profileId &&
              change.reason === 'runtime-support' &&
              change.blocked
          )
      )
    )
      return 'support-only';
    if (
      descriptor.management?.some(
        (row) =>
          row.contextId === contextId && row.runtimeId === runtimeId && row.projectPath === null
      )
    )
      return 'captured';
    if (!descriptor.creation?.contextIds.includes(contextId))
      throw new BackendRoutingError('unavailable');
    return 'package-only';
  }

  /** Main-only installer/config publication; renderer input cannot supply a grant or owner. */
  async captureRuntimeSources(
    contextId: string,
    projectPath: string | null,
    runtimeId: 'opencode' | 'codex' | 'claude',
    guard?: BackendRequestGuard,
    connectionContextToken?: string
  ) {
    if (projectPath !== null && (!isAbsolute(projectPath) || projectPath.includes('\0')))
      throw new BackendRoutingError('invalid-binding');
    await this.context.initialize();
    if (runtimeId === 'opencode') {
      const original = await this.accounts.select(
        contextId,
        projectPath,
        guard ?? { isCurrent: () => true },
        connectionContextToken
      );
      const target = await this.captureSourceTarget(original.row, original.guard);
      if (!target) throw new BackendRoutingError('unavailable');
      return target;
    }
    const selected = this.context.descriptor?.management?.find(
      (entry) =>
        entry.runtimeId === runtimeId &&
        entry.contextId === contextId &&
        entry.projectPath === (projectPath === null ? null : resolve(projectPath))
    );
    if (this.accountIsBlocked(selected)) throw new BackendRoutingError('hold');
    const target = await this.captureSourceTarget(selected, guard);
    if (!target) throw new BackendRoutingError('unavailable');
    return target;
  }

  /** Main Skills choices derive solely from the original authorized descriptor, including optional runtimes. */
  async captureSkillsManagement(
    contextId: string,
    projectPath: string | null,
    guard: BackendRequestGuard
  ) {
    assertBackendRequestGuard(guard);
    await this.context.initialize();
    assertBackendRequestGuard(guard);
    if (this.context.sealed || this.context.state !== 'ready')
      throw new BackendRoutingError('unavailable');
    const selected =
      this.context.descriptor?.management?.filter(
        (entry) => entry.contextId === contextId && entry.projectPath === projectPath
      ) ?? [];
    const byRuntime = (runtime: 'claude' | 'codex') => {
      const matches = selected.filter(
        (entry) => entry.runtimeId === runtime && !this.accountIsBlocked(entry)
      );
      if (matches.length > 1) throw new BackendRoutingError('invalid-binding');
      return matches[0];
    };
    const claude = byRuntime('claude');
    const codex = byRuntime('codex');
    const openCodeRows = selected.filter(
      (entry) => entry.runtimeId === 'opencode' && !this.accountIsBlocked(entry)
    );
    const defaultOpenCode = (): (typeof openCodeRows)[number] | undefined => {
      if (openCodeRows.length === 1) return openCodeRows[0];
      const descriptor = this.context.descriptor;
      const retained = this.context.retainedDescriptor;
      if (!descriptor || !retained) return undefined;
      const owner = descriptor.owners.find(
        (candidate) => ownerKey(candidate) === ownerKey(descriptor.defaultOwner)
      );
      if (!owner) return undefined;
      const original = readRetainedDesktopOwnerOriginal(retained, owner);
      if (!original) return undefined;
      const profile = teamHostProfileSchema.parse(original.profile.value);
      const template = profile.runtime?.providerTemplates?.find(
        (row) => row.provider === 'opencode'
      );
      if (!template) return undefined;
      const seed = profile.management?.find(
        (row) => row.provider === 'opencode' && row.accountBinding === template.accountBinding
      );
      return openCodeRows.find((row) => row.profileId === seed?.profileId);
    };
    const common = claude ?? codex ?? defaultOpenCode();
    if (!common)
      throw new BackendRoutingError(openCodeRows.length > 1 ? 'invalid-binding' : 'unavailable');
    const choices = [
      ...(claude ? [{ rootKind: 'claude' as const, selected: claude }] : []),
      ...(codex ? [{ rootKind: 'codex' as const, selected: codex }] : []),
      { rootKind: 'agents' as const, selected: common },
      { rootKind: 'cursor' as const, selected: common },
    ];
    return Promise.all(
      choices.map(async ({ rootKind, selected }) => ({
        rootKind,
        owner: await this.captureCurrentManagementTarget(selected, guard),
      }))
    );
  }

  /** Restore an original private intent; a changed descriptor cannot silently retarget it. */
  async restoreProviderManagement(
    contextId: string,
    targetId: string,
    guard?: BackendRequestGuard
  ): Promise<CapturedProviderManagement> {
    await this.context.initialize();
    if (!/^[a-f0-9]{64}$/.test(targetId)) throw new BackendRoutingError('invalid-binding');
    const selected = this.context.descriptor?.management?.find(
      (entry) => this.managementTargetId(entry) === targetId
    );
    if (!selected) {
      for (const original of this.context.descriptor?.management ?? []) {
        if (original.contextId !== contextId) continue;
        const sources = await this.captureSourceTarget(original);
        if (!sources) continue;
        for (const retained of await sources.retained()) {
          const capture = this.captureManagementTarget(original, guard, retained);
          if (capture.targetId === targetId) return capture;
        }
      }
    }
    return this.captureManagementTarget(selected, {
      isCurrent: () => selected?.contextId === contextId && (guard?.isCurrent() ?? true),
    });
  }
}
