import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  hostTeamSelectionKey,
  parseHostTeamSelectionKey,
  TeamCreationRefusal,
} from '@features/agent-backend/contracts';
import {
  capturedTeamModelRequestProviders,
  createCapturedReviewWatch,
  createConfiguredHostTeam,
  createLaunchedHostTeam,
  DesktopBackendFeature,
  FileTeamModelProbeIntents,
  ForegroundModelChecks,
  prepareHostNotification,
  registerAgentBackendIpc,
  registerBackendConnectionsIpc,
  registerCapturedReviewWatchIpc,
} from '@features/agent-backend/main';
import { InternalStorageOperationInterruptedError } from '@features/internal-storage/main';
import { NATIVE_NEXT_PROMPT_UPDATED } from '@features/native-prompt-suggestions/contracts';
import {
  createCapturedCodexFeatures,
  createCapturedRuntimeProviderManagementClient,
  FileCodexAuthIntentStore,
  FileProviderOAuthIntentStore,
} from '@features/runtime-provider-management/main';
import { providerConnectionService } from '@main/services/runtime/ProviderConnectionService';
import { getClaudeBasePath } from '@main/utils/pathDecoder';
import { safeSendToRenderer } from '@main/utils/safeWebContentsSend';
import { createLogger } from '@shared/utils/logger';
import { shell } from 'electron';

import {
  captureBackendSenderContext,
  createBackendSenderGuard,
  withoutHash,
} from '../composition/captureBackendSenderContext';
import {
  captureRuntimeInstallation,
  captureRuntimeSource,
} from '../composition/captureRuntimeInstallation';
export { captureBackendSenderContext } from '../composition/captureBackendSenderContext';
import { createAvailableHostBackupCallbacks } from '../composition/createAvailableHostBackupCallbacks';
import { createDesktopHostBudgetRuntime } from '../composition/createDesktopHostBudgetRuntime';
import { createDesktopHostSchedules } from '../composition/createDesktopHostSchedules';
import { createDesktopProviderStatusPort } from '../composition/createDesktopProviderStatusPort';
import { createDesktopStoppedTeamOperations } from '../composition/createDesktopStoppedTeamOperations';
import { createLegacySourceWriteAdmissionPolicy } from '../composition/legacySourceWriteAdmission';
import { configureCapturedExtensionCommandRunner } from '../services/extensions/runtime/CapturedExtensionCommandLedger';
import { CapturedNativeExtensions } from '../services/extensions/runtime/CapturedNativeExtensions';
import { CapturedSkills } from '../services/extensions/skills/CapturedSkills';
import { CapturedSkillsCache } from '../services/extensions/skills/CapturedSkillsCache';
import { CapturedSkillsCollection } from '../services/extensions/skills/CapturedSkillsCollection';
import { initializeLinuxChildLaunch } from '../utils/linuxChildLaunchSelection';
import { getTeamsBasePath } from '../utils/pathDecoder';
import { getDevRendererLocation } from '../utils/rendererLocation';

import { registerDesktopStoppedTeamIpc } from './registerDesktopStoppedTeamIpc';

import type { NativeExtensionCapture } from '../services/extensions/runtime/CapturedNativeExtensions';
import type { CapturedSkillsCapture } from '../services/extensions/skills/CapturedSkillsCollection';
import type { LegacySourceWriteAdmissionPolicy } from '@agent-teams/legacy-agent-host/lifecycle';
import type {
  HostAccountSettingsChange,
  HostUnavailableReason,
} from '@features/agent-backend/contracts';
import type {
  CapturedReviewWatch,
  CapturedRuntimeSources,
  CapturedTeamModelRequest,
  DesktopBackendFeatureOptions,
} from '@features/agent-backend/main';
import type { ApplicationCommandRunner } from '@features/application-command-ledger';
import type { CodexAccountAuthMode } from '@features/codex-account/contracts';
import type {
  NativeNextPromptCandidate,
  NativeNextPromptProvider,
} from '@features/native-prompt-suggestions/contracts';
import type { RuntimeProviderOAuthProgressDto } from '@features/runtime-provider-management/contracts';
import type {
  TeamCreateConfigResponse,
  TeamCreateResponse,
  TeamProvisioningPrepareContext,
  TeamProvisioningPrepareResult,
} from '@shared/types/team';
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron';

interface BackendShellOptions {
  assertTeamBudgetAdmission?: (teamName: string) => Promise<void>;
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>;
  getMainWindow(): BrowserWindow | null;
  getActiveContextId(): string;
  captureActiveSelection(): { contextId: string; isCurrent(): boolean };
  rendererIndexPath: string;
  userDataPath: string;
  /** Captured main-process environment, never renderer arguments. */
  env: Readonly<Record<string, string | undefined>>;
  /** Main-resolved descriptor; explicit environment selection takes precedence. */
  hostSelection?: {
    path: string;
    sha256: string;
    accountSettingsChanged?: readonly HostAccountSettingsChange[];
  } | null;
  hostUnavailableReason?: HostUnavailableReason;
  resolveFirstSelection?: DesktopBackendFeatureOptions['resolveFirstSelection'];
  publishHttpNativePromptSuggestion?: (candidate: NativeNextPromptCandidate) => void;
  /** Per-provider opt-ins captured from trusted Main config before first Host spawn. */
  nativeNextPromptProviders?: readonly NativeNextPromptProvider[];
}

let active:
  | {
      feature: DesktopBackendFeature;
      removeHandlers: () => void;
      captureSelection: BackendShellOptions['captureActiveSelection'];
      captureSender: (event: IpcMainInvokeEvent) => string | null;
      selected: boolean;
      userDataPath: string;
      savedTeamChecks: ForegroundModelChecks;
      reviewWatch?: { window: BrowserWindow; bridge: CapturedReviewWatch };
    }
  | undefined;

const createCapturedSenderGuard = createBackendSenderGuard(() => active);

const stoppedTeams = createDesktopStoppedTeamOperations(() => active);
export const configureDesktopStoppedImportOwners = stoppedTeams.configure;
let desktopCommandRunner: ApplicationCommandRunner | null = null;

/** HTTP startup captures this shell/context once; replacement never silently selects a new owner. */
export function captureDesktopAgentBackendHttpScope() {
  const original = active;
  if (!original) return undefined;
  const contextSelection = original.captureSelection();
  const contextId = contextSelection.contextId;
  return Object.freeze({
    feature: original.feature,
    contextId,
    isCurrent: () => active === original && contextSelection?.isCurrent() === true,
    importStoppedTeam: (request: unknown) =>
      stoppedTeams.import(
        original,
        contextId,
        request,
        () => active === original && contextSelection.isCurrent()
      ),
    retainedLegacyLaunch: (request: unknown) =>
      stoppedTeams.retained(
        original,
        contextId,
        request,
        () => active === original && contextSelection.isCurrent()
      ),
  });
}

/** Main's existing backup timer only; no renderer/backend/owner selector is accepted. */
export async function runDesktopHostBackup(mode: 'snapshot' | 'reconcile'): Promise<void> {
  const scope = captureDesktopAgentBackendHttpScope();
  if (!scope || !isDesktopAgentBackendSelected())
    throw new Error('Captured Host backup unavailable');
  const captured = await scope.feature.captureBackup(scope.contextId, {
    isCurrent: scope.isCurrent,
  });
  await captured.run(mode);
}

/** The existing Main backup owner keeps its timer; selection supplies only its captured Host callbacks. */
export function configureDesktopHostBackup(owner: {
  withTeamIdentityFence<T>(teamName: string, operation: () => Promise<T>): Promise<T>;
  configureSelectedHostBackup(backup: {
    startup(): Promise<void>;
    tick(): Promise<void>;
    sourceWriteAdmission?: LegacySourceWriteAdmissionPolicy;
  }): void;
}): void {
  const original = active;
  const teamsRoot = getTeamsBasePath();
  if (original?.selected)
    owner.configureSelectedHostBackup({
      ...createAvailableHostBackupCallbacks(
        original.feature,
        () => original.captureSelection().contextId,
        () => active === original,
        runDesktopHostBackup
      ),
      sourceWriteAdmission: createLegacySourceWriteAdmissionPolicy({
        teamsRoot,
        selectedHost: true,
        isCurrentOwner: () => active === original && getTeamsBasePath() === teamsRoot,
        withIdentityFence: (teamName, operation) =>
          owner.withTeamIdentityFence(teamName, operation),
        settleInterrupted: async (error) => {
          if (error instanceof InternalStorageOperationInterruptedError)
            await Promise.allSettled([error.settled]);
        },
      }),
    });
}

/** Main supplies the existing durable owners before backend UI mutations become available. */
export function configureDesktopBackendPersistence(
  backupOwner: Parameters<typeof configureDesktopHostBackup>[0],
  commandRunner: ApplicationCommandRunner | null
): void {
  desktopCommandRunner = commandRunner;
  configureCapturedExtensionCommandRunner(commandRunner);
  configureDesktopHostBackup(backupOwner);
}

export function isDesktopAgentBackendSelected(): boolean {
  return active?.selected ?? false;
}

export const desktopHostSchedules = createDesktopHostSchedules(() => active);
export const captureDesktopHostBudgetRuntime = createDesktopHostBudgetRuntime(() => active);
export const captureDesktopHostSchedule = desktopHostSchedules.capture;
export const createDesktopHostScheduleRuntime = desktopHostSchedules.create;

export async function captureDesktopHostNotification(event: IpcMainInvokeEvent, data: unknown) {
  const original = active,
    contextSelection = original?.captureSelection(),
    contextId = original?.captureSender(event);
  if (!original?.selected || !contextId || contextId !== contextSelection?.contextId)
    throw new Error('Captured Host notification context unavailable');
  const isCurrent = () =>
    active === original &&
    contextSelection.isCurrent() &&
    original.captureSender(event) === contextId;
  return prepareHostNotification(
    {
      initialize: () => original.feature.initialize(),
      isCurrent,
      connection: (handle) =>
        isCurrent() && original.feature.authorizeHandle(contextId, handle)
          ? original.feature
              .listBindings(contextId)
              .bindings.find((row) => row.handle.handleId === handle.handleId)
          : undefined,
      async readSnapshot(handle, current, cursor) {
        const result = await original.feature.facade.invoke(
          {
            handle,
            commandId: randomUUID(),
            operation: 'team.snapshot',
            payload: cursor ? { cursor } : {},
          },
          { isCurrent: current }
        );
        if (
          !result.ok ||
          !result.value ||
          !('tasks' in result.value) ||
          !('members' in result.value)
        )
          throw new Error('Original Host notification source unavailable');
        return result.value;
      },
    },
    data
  );
}

export async function createDesktopCapturedTeamConfiguration(
  event: IpcMainInvokeEvent,
  request: unknown
): Promise<TeamCreateConfigResponse> {
  const original = active,
    contextSelection = original?.captureSelection(),
    contextId = original?.captureSender(event);
  if (!original?.selected || !contextId)
    throw new Error('Captured Host creation context unavailable.');
  const isCurrent = createCapturedSenderGuard(original, event, contextId, contextSelection);
  return createConfiguredHostTeam({
    feature: original.feature,
    contextId,
    request,
    guard: { isCurrent },
  });
}

/** A Create operation captures the same shell/context for every private Host request. */
function captureCreationScope(event: IpcMainInvokeEvent) {
  const original = active,
    contextSelection = original?.captureSelection(),
    contextId = original?.captureSender(event);
  if (!original?.selected || !contextId)
    throw new Error('Captured Host creation context unavailable.');
  const isCurrent = createCapturedSenderGuard(original, event, contextId, contextSelection);
  return { feature: original.feature, contextId, guard: { isCurrent } };
}

export async function prepareDesktopCreatedTeam(
  event: IpcMainInvokeEvent,
  context: Extract<TeamProvisioningPrepareContext, { kind: 'create' }>,
  cwd?: string
): Promise<TeamProvisioningPrepareResult> {
  let stage: 'capture' | 'draft' | 'prepare' = 'capture';
  try {
    const scope = captureCreationScope(event);
    stage = 'draft';
    if (!context.draft || !cwd || context.draft.cwd !== cwd)
      throw new Error('Create draft workspace unavailable.');
    if (!context.preparationId) throw new Error('Create preparation unavailable.');
    stage = 'prepare';
    return await scope.feature.prepareCreatedTeam(
      scope.contextId,
      context.preparationId,
      context.draft,
      scope.guard,
      context.connectionContextToken
    );
  } catch (error) {
    try {
      const c = Object.getOwnPropertyDescriptor(error ?? {}, 'code')?.value;
      const code = ['invalid', 'conflict', 'busy', 'held', 'hold'].includes(c) ? c : 'unavailable';
      createLogger('IPC:AgentBackend').diagnostic('Create check', { stage, reason: code });
    } catch {
      /* Diagnostics cannot replace the original refusal. */
    }
    return {
      ready: false,
      message:
        'Captured Host creation check unavailable. Refresh the unchanged form; no legacy checks were run.',
    };
  }
}

export async function createDesktopCapturedTeam(
  event: IpcMainInvokeEvent,
  request: unknown
): Promise<TeamCreateResponse> {
  let submitted = false;
  try {
    const scope = captureCreationScope(event);
    const target = await scope.feature.captureTeamCreation(scope.contextId, scope.guard);
    return await createLaunchedHostTeam({
      ...scope,
      target: {
        ...target,
        submit: (...args) => {
          submitted = true;
          return target.submit(...args);
        },
      },
      request,
    });
  } catch (error) {
    if (!submitted) throw new TeamCreationRefusal('unavailable', 'not-dispatched');
    throw error;
  }
}

/** Existing Team dialog checks retain this shell, context and handle through cleanup. */
export async function prepareDesktopCapturedTeam(
  event: IpcMainInvokeEvent,
  selection: string,
  request: CapturedTeamModelRequest
): Promise<TeamProvisioningPrepareResult> {
  const original = active;
  const capturedRequest = structuredClone(request);
  const contextSelection = original?.captureSelection();
  const contextId = original?.captureSender(event);
  const denied = { ready: false, message: 'Captured Host provisioning context is unavailable.' };
  if (!original?.selected || !contextId) return denied;
  const current = createCapturedSenderGuard(original, event, contextId, contextSelection);
  try {
    return await original.savedTeamChecks.run(
      JSON.stringify([contextId, selection, capturedRequest]),
      async (isLatest) => {
        await original.feature.initialize();
        if (!current() || !isLatest()) return denied;
        const connection = original.feature
          .listBindings(contextId)
          .bindings.find((entry) => hostTeamSelectionKey(entry.handle.handleId) === selection);
        if (!connection) return denied;
        const isCurrent = () =>
          isLatest() && current() && original.feature.authorizeHandle(contextId, connection.handle);
        const requestedProviders = capturedTeamModelRequestProviders(capturedRequest);
        if (capturedRequest.cwd && requestedProviders.some(id => id === 'opencode' || id === 'anthropic'))
          await original.feature.refreshLaunchConfiguration(
            contextId,
            capturedRequest.cwd,
            { isCurrent },
            connection.handle, undefined, requestedProviders
          );
        return await original.feature.prepareCapturedModels(connection.handle, capturedRequest, {
          isCurrent,
        });
      }
    );
  } catch {
    return denied;
  }
}

/** The selected path is exclusive, including partial/invalid configuration. */
export function getDesktopProviderManagementPort(oauth?: {
  openExternal(url: string): Promise<void>;
  emitProgress?(event: RuntimeProviderOAuthProgressDto): void;
}) {
  const original = active;
  if (!original?.selected) return undefined;
  return original.feature.createProviderManagementClient({
    createClient: createCapturedRuntimeProviderManagementClient,
    createIntents: () =>
      new FileProviderOAuthIntentStore(
        join(original.userDataPath, 'agent-backend', 'oauth-intents')
      ),
    captureContext: (isCurrent) => {
      const selection = original.captureSelection();
      return {
        contextId: selection.contextId,
        guard: {
          isCurrent: () => active === original && selection.isCurrent() && (isCurrent?.() ?? true),
        },
      };
    },
    ...(oauth ? { oauth } : {}),
  });
}

/** Finite existing Extensions choices, bound to the original sender and native Claude namespace. */
export const captureDesktopNativeExtensions: NativeExtensionCapture = (
  event,
  projectPath,
  selection
) => {
  const original = active;
  if (!original?.selected) return undefined;
  const isCurrent = captureDesktopStatusRequest(event);
  if (!isCurrent?.()) throw new Error('Original extension sender is unavailable');
  const context = original.captureSelection();
  return original.feature
    .captureProviderManagement(context.contextId, projectPath ?? null, { isCurrent }, 'claude')
    .then((owner) => CapturedNativeExtensions.capture(owner, selection));
};

const skillsCache = new CapturedSkillsCache();
/** Cached original sender/context and trusted descriptor choices; renderer paths grant no authority. */
export const captureDesktopSkills: CapturedSkillsCapture = (event, projectPath) => {
  const original = active;
  if (!original?.selected) return undefined;
  if (projectPath !== undefined && typeof projectPath !== 'string')
    throw new Error('Invalid Skills project selection');
  const current = captureDesktopStatusRequest(event);
  if (!current?.()) throw new Error('Original Skills sender is unavailable');
  const context = original.captureSelection();
  const key = JSON.stringify([event.sender.id, context.contextId, projectPath ?? null]);
  return skillsCache.capture(key, current, async () => {
    const choices = await original.feature.captureSkillsManagement(
      context.contextId,
      projectPath ?? null,
      { isCurrent: current }
    );
    const scopes = projectPath ? ['user' as const, 'project' as const] : ['user' as const];
    const roots = await Promise.all(
      choices.flatMap(({ rootKind, owner }) =>
        scopes.map((scope) =>
          CapturedSkills.capture({
            owner,
            contextId: context.contextId,
            scope,
            rootKind,
            trashItem: (path) => shell.trashItem(path),
          })
        )
      )
    );
    return new CapturedSkillsCollection(roots, current);
  });
};

/** Native Codex metadata uses an explicit runtime binding, including when another runtime is the default. */
export function getDesktopCodexFeatures(preferredAuthMode?: () => CodexAccountAuthMode) {
  const original = active;
  if (!original?.selected) return undefined;
  return createCapturedCodexFeatures(
    async (projectPath) => {
      const contextSelection = original.captureSelection();
      const contextId = contextSelection.contextId;
      const target = await original.feature.captureProviderManagement(
        contextId,
        projectPath,
        {
          isCurrent: () => active === original && contextSelection?.isCurrent() === true,
        },
        'codex'
      );
      return Object.freeze({ ...target, originalContextId: contextId });
    },
    new FileCodexAuthIntentStore(
      join(original.userDataPath, 'agent-backend', 'codex-auth-intents')
    ),
    preferredAuthMode,
    (targetId, originalContextId) => {
      const contextSelection = original.captureSelection();
      return original.feature.restoreProviderManagement(originalContextId, targetId, {
        isCurrent: () =>
          active === original &&
          contextSelection.contextId === originalContextId &&
          contextSelection.isCurrent(),
      });
    }
  );
}

/** Finite original foreground authority for status replies; no renderer-owned context selector. */
export function captureDesktopStatusRequest(event: IpcMainInvokeEvent): (() => boolean) | null {
  const original = active;
  const contextSelection = original?.captureSelection();
  const contextId = original?.captureSender(event);
  return original?.selected &&
    contextId &&
    contextId === contextSelection?.contextId &&
    contextSelection.isCurrent()
    ? createCapturedSenderGuard(original, event, contextId, contextSelection)
    : null;
}

export function getDesktopProviderStatusPort() {
  const original = active;
  if (!original?.selected) return undefined;
  return createDesktopProviderStatusPort({
    feature: original.feature,
    captureSelection: original.captureSelection,
    isCurrent: () => active === original,
  });
}

/** Private installer authority comes from the original desktop descriptor, never an IPC path. */
export function captureDesktopRuntimeSources(
  event: IpcMainInvokeEvent,
  runtimeId: 'opencode' | 'codex',
  captureGuard?: (isCurrent: () => boolean) => void,
  options?: Parameters<typeof captureRuntimeSource>[5]
): Promise<CapturedRuntimeSources> | undefined {
  const original = active;
  if (!original?.selected) return undefined;
  return captureRuntimeSource(
    original.feature,
    original.captureSelection(),
    captureDesktopStatusRequest(event),
    runtimeId,
    captureGuard,
    options
  );
}

/** Absence is an explicit policy decision, never a fallback from a failed captured source. */
export async function captureDesktopRuntimeInstallation(
  event: IpcMainInvokeEvent,
  runtimeId: 'opencode' | 'codex',
  options?: Parameters<typeof captureRuntimeInstallation>[4]
) {
  const original = active;
  if (!original?.selected) return { kind: 'legacy' as const };
  return captureRuntimeInstallation(
    original.feature,
    original.captureSelection(),
    captureDesktopStatusRequest(event),
    runtimeId,
    options
  );
}

export function registerDesktopAgentBackend(options: BackendShellOptions): void {
  if (active) throw new Error('Agent backend handlers already registered');
  const env = { ...options.env };
  const expectedRendererUrl =
    env.NODE_ENV === 'development'
      ? getDevRendererLocation(env).url
      : pathToFileURL(options.rendererIndexPath).href;
  const path = env.AGENT_TEAMS_BACKEND_DESCRIPTOR_PATH ?? options.hostSelection?.path;
  const sha256 = env.AGENT_TEAMS_BACKEND_DESCRIPTOR_SHA256 ?? options.hostSelection?.sha256;
  const selected = Boolean(path || sha256) || env.AGENT_TEAMS_BACKEND !== 'legacy';
  initializeLinuxChildLaunch(env);
  const feature = new DesktopBackendFeature({
    captureClaudeConnection: (projectPath, original) => providerConnectionService.captureClaudeConnection(projectPath, original),
    // Partial/invalid configuration must fail closed, not select another backend.
    descriptor: path || sha256 ? { path: path ?? '', sha256: sha256 ?? '' } : null,
    resolveFirstSelection:
      selected &&
      !options.hostSelection &&
      env.AGENT_TEAMS_BACKEND_DESCRIPTOR_PATH === undefined &&
      env.AGENT_TEAMS_BACKEND_DESCRIPTOR_SHA256 === undefined
        ? options.resolveFirstSelection
        : undefined,
    ...(!env.AGENT_TEAMS_BACKEND_DESCRIPTOR_PATH &&
    !env.AGENT_TEAMS_BACKEND_DESCRIPTOR_SHA256 &&
    options.hostSelection?.accountSettingsChanged
      ? { accountSettingsChanged: options.hostSelection.accountSettingsChanged }
      : {}),
    ...(selected && !path && !sha256
      ? { unavailableReason: options.hostUnavailableReason ?? ('selection-failed' as const) }
      : {}),
    bindingDirectory: join(options.userDataPath, 'agent-backend', 'bindings'),
    reviewFlowDefaultsDirectory: getClaudeBasePath(),
    modelIntents: new FileTeamModelProbeIntents(
      join(options.userDataPath, 'agent-backend', 'team-model-intents'),
      options.userDataPath
    ),
    commandRunner: () => desktopCommandRunner,
    assertTeamBudgetAdmission:
      options.assertTeamBudgetAdmission ??
      (async () => {
        throw new Error('Budget service unavailable');
      }),
    nativeNextPromptProviders: options.nativeNextPromptProviders ?? [],
    onNativePromptSuggestion(candidate) {
      const current = options.captureActiveSelection();
      if (!current.isCurrent() || active?.feature !== feature || !active.selected) return;
      let handleId: string;
      try {
        handleId = parseHostTeamSelectionKey(candidate.ownerHandle);
      } catch {
        return;
      }
      if (!feature.authorizeHandle(current.contextId, { handleId })) return;
      const window = options.getMainWindow();
      const contents = window && !window.isDestroyed() ? window.webContents : null;
      if (
        contents &&
        !contents.isDestroyed() &&
        withoutHash(contents.getURL()) === withoutHash(expectedRendererUrl)
      ) {
        safeSendToRenderer(window, NATIVE_NEXT_PROMPT_UPDATED, candidate);
      }
      try {
        options.publishHttpNativePromptSuggestion?.(candidate);
      } catch {
        /* Auxiliary transport may drop an offer; original work is unaffected. */
      }
    },
    onInitializationFailure: (phase, code) =>
      createLogger('IPC:AgentBackend').warn('Captured backend initialization held', {
        phase,
        code,
      }),
  });
  let reportedSenderRefusal = false;
  const captureContext = (event: IpcMainInvokeEvent): string | null => {
    const window = options.getMainWindow();
    const context = captureBackendSenderContext(
      event,
      window,
      expectedRendererUrl,
      options.getActiveContextId
    );
    if (context === null && !reportedSenderRefusal) {
      reportedSenderRefusal = true;
      // Boolean equality witnesses only: no private URLs, project IDs or paths.
      try {
        const contents = window && !window.isDestroyed() ? window.webContents : null;
        createLogger('IPC:AgentBackend').warn('Captured backend sender refused', {
          windowAvailable: !!contents && !contents.isDestroyed(),
          mainSender: event.sender === contents,
          frameAvailable: !!event.senderFrame,
          mainFrame: !!contents && event.senderFrame === contents.mainFrame,
          frameUrl: withoutHash(event.senderFrame?.url ?? '') === withoutHash(expectedRendererUrl),
          contentsUrl:
            !!contents && withoutHash(contents.getURL()) === withoutHash(expectedRendererUrl),
        });
      } catch {
        /* An already destroyed frame remains refused. */
      }
    }
    return context;
  };
  const removeConnections = registerBackendConnectionsIpc(
    options.ipc,
    feature,
    captureContext,
    () => options.captureActiveSelection()
  );
  const removeStoppedTeams = registerDesktopStoppedTeamIpc(options.ipc, stoppedTeams, {
    readShell: () => active,
    captureContext,
    getMainWindow: options.getMainWindow,
  });
  const removeOperations = registerAgentBackendIpc(
    options.ipc,
    feature.facade,
    async (event, request) => {
      const contextSelection = options.captureActiveSelection();
      const contextId = captureContext(event);
      if (!contextId) return false;
      await feature.initialize();
      const isCurrent = () =>
        contextSelection.isCurrent() &&
        captureContext(event) === contextId &&
        feature.authorizeHandle(contextId, request.handle);
      return isCurrent() ? { isCurrent } : false;
    }
  );
  const retireReplacedWatchWindow = () => {
    const original = active;
    if (
      original?.feature === feature &&
      original.reviewWatch &&
      original.reviewWatch.window !== options.getMainWindow()
    ) {
      original.reviewWatch.bridge.dispose();
      original.reviewWatch = undefined;
    }
  };
  const removeReviewWatch = registerCapturedReviewWatchIpc(options.ipc, {
    async captureWatch(event, request) {
      retireReplacedWatchWindow();
      const original = active;
      const window = options.getMainWindow();
      const contextSelection = options.captureActiveSelection();
      const contextId = captureBackendSenderContext(
        event,
        window,
        expectedRendererUrl,
        options.getActiveContextId
      );
      if (!original?.selected || original.feature !== feature || !window || !contextId) return null;
      const isCurrent = () =>
        active === original &&
        contextSelection.isCurrent() &&
        options.getMainWindow() === window &&
        captureBackendSenderContext(
          event,
          window,
          expectedRendererUrl,
          options.getActiveContextId
        ) === contextId &&
        feature.authorizeHandle(contextId, request.handle);
      await feature.initialize();
      if (!isCurrent()) return null;
      // The first admitted request captures its real window; shell registration may precede creation.
      if (!original.reviewWatch) {
        original.reviewWatch = {
          window,
          bridge: createCapturedReviewWatch({ facade: feature.facade, window }),
        };
        window.once('closed', () => {
          if (original.reviewWatch?.window === window) {
            original.reviewWatch.bridge.dispose();
            original.reviewWatch = undefined;
          }
        });
      }
      if (original.reviewWatch.window !== window) return null;
      return { bridge: original.reviewWatch.bridge, guard: { isCurrent } };
    },
    captureCleanup(event) {
      retireReplacedWatchWindow();
      const original = active;
      const window = options.getMainWindow();
      if (
        original?.feature !== feature ||
        !window ||
        !captureBackendSenderContext(event, window, expectedRendererUrl, options.getActiveContextId)
      )
        return null;
      return {
        owner: window.webContents.mainFrame,
        bridge: original.reviewWatch?.window === window ? original.reviewWatch.bridge : undefined,
      };
    },
  });
  active = {
    feature,
    captureSelection: options.captureActiveSelection,
    captureSender: captureContext,
    selected,
    userDataPath: options.userDataPath,
    savedTeamChecks: new ForegroundModelChecks(),
    removeHandlers: () => {
      removeConnections();
      removeOperations();
      removeReviewWatch();
      removeStoppedTeams();
      active?.reviewWatch?.bridge.dispose();
    },
  };
}

/** Called at accepted shutdown entry, before any awaited cleanup step. */
export function shutdownDesktopAgentBackend(): Promise<void> {
  // shutdown() synchronously seals allocation/admission, including pending initialization.
  active?.reviewWatch?.bridge.dispose();
  return Promise.all([active?.feature.shutdown(), stoppedTeams.shutdown()]).then(() => undefined);
}

export function removeDesktopAgentBackendHandlers(): void {
  active?.removeHandlers();
  active = undefined;
  stoppedTeams.clearOwners();
  desktopCommandRunner = null;
}
