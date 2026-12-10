/**
 * IPC Handlers - Orchestrates domain-specific handler modules.
 *
 * This module initializes and registers all IPC handlers from domain modules:
 * - projects.ts: Project listing and repository groups
 * - sessions.ts: Session operations and pagination
 * - search.ts: Session search functionality
 * - subagents.ts: Subagent detail retrieval
 * - validation.ts: Path validation and scroll handling
 * - utility.ts: Shell operations and file reading
 * - notifications.ts: Notification management
 * - config.ts: App configuration
 * - ssh.ts: SSH connection management
 * - httpServer.ts: HTTP sidecar server control
 */

import { createLogger } from '@shared/utils/logger';
import { app, ipcMain } from 'electron';

import { createTeamScopedResourceReleaser } from './teams/teamScopedResourceReleaser';
import {
  captureDesktopSkills,
  registerDesktopAgentBackend,
  removeDesktopAgentBackendHandlers,
} from './agentBackend';
import {
  initializeCliInstallerHandlers,
  registerCliInstallerHandlers,
  removeCliInstallerHandlers,
} from './cliInstaller';
import { registerCodexRuntimeHandlers, removeCodexRuntimeHandlers } from './codexRuntime';
import { initializeConfigHandlers, registerConfigHandlers, removeConfigHandlers } from './config';
import {
  initializeContextHandlers,
  registerContextHandlers,
  removeContextHandlers,
} from './context';
import {
  initializeCrossTeamHandlers,
  registerCrossTeamHandlers,
  removeCrossTeamHandlers,
} from './crossTeam';
import { initializeEditorHandlers, registerEditorHandlers, removeEditorHandlers } from './editor';
import {
  initializeExtensionHandlers,
  registerExtensionHandlers,
  removeExtensionHandlers,
} from './extensions';
import {
  initializeHttpServerHandlers,
  registerHttpServerHandlers,
  removeHttpServerHandlers,
} from './httpServer';
import { registerNotificationHandlers, removeNotificationHandlers } from './notifications';
import {
  initializeOpenCodeRuntimeHandlers,
  registerOpenCodeRuntimeHandlers,
  removeOpenCodeRuntimeHandlers,
} from './openCodeRuntime';
import {
  initializeProjectHandlers,
  registerProjectHandlers,
  removeProjectHandlers,
} from './projects';
import { registerRendererLogHandlers, removeRendererLogHandlers } from './rendererLogs';
import { initializeReviewHandlers, registerReviewHandlers, removeReviewHandlers } from './review';
import {
  initializeScheduleHandlers,
  registerScheduleHandlers,
  removeScheduleHandlers,
} from './schedule';
import { initializeSearchHandlers, registerSearchHandlers, removeSearchHandlers } from './search';
import {
  initializeSessionHandlers,
  registerSessionHandlers,
  removeSessionHandlers,
} from './sessions';
import { initializeSkillsHandlers, registerSkillsHandlers, removeSkillsHandlers } from './skills';
import { initializeSshHandlers, registerSshHandlers, removeSshHandlers } from './ssh';
import {
  initializeSubagentHandlers,
  registerSubagentHandlers,
  removeSubagentHandlers,
} from './subagents';
import { initializeTeamHandlers, registerTeamHandlers, removeTeamHandlers } from './teams';
import { registerTelemetryHandlers, removeTelemetryHandlers } from './telemetry';
import {
  initializeTerminalHandlers,
  registerTerminalHandlers,
  removeTerminalHandlers,
} from './terminal';
import { registerTmuxHandlers, removeTmuxHandlers } from './tmux';
import {
  initializeUpdaterHandlers,
  registerUpdaterHandlers,
  removeUpdaterHandlers,
} from './updater';
import { registerUtilityHandlers, removeUtilityHandlers } from './utility';
import { registerValidationHandlers, removeValidationHandlers } from './validation';
import { registerWindowHandlers, removeWindowHandlers } from './window';

export { getDesktopProviderManagementPort, shutdownDesktopAgentBackend } from './agentBackend';

import type {
  BoardTaskActivityDetailService,
  BoardTaskActivityService,
  BoardTaskExactLogDetailService,
  BoardTaskExactLogsService,
  BoardTaskLogStreamService,
  BranchStatusService,
  ChangeExtractorService,
  CliInstallerService,
  FileContentResolver,
  GitDiffFallback,
  MemberStatsComputer,
  OpenCodeRuntimeInstallerService,
  PtyTerminalService,
  ReviewApplierService,
  ServiceContext,
  ServiceContextRegistry,
  SshConnectionManager,
  TeamDataService,
  TeamLogSourceTracker,
  TeammateToolTracker,
  TeamMemberLogsFinder,
  UpdaterService,
} from '../services';
import type { ApiKeyService } from '../services/extensions/apikeys/ApiKeyService';
import type { ExtensionFacadeService } from '../services/extensions/ExtensionFacadeService';
import type { McpInstallService } from '../services/extensions/install/McpInstallService';
import type { PluginInstallService } from '../services/extensions/install/PluginInstallService';
import type { SkillsCatalogService } from '../services/extensions/skills/SkillsCatalogService';
import type { SkillsMutationService } from '../services/extensions/skills/SkillsMutationService';
import type { SkillsWatcherService } from '../services/extensions/skills/SkillsWatcherService';
import type { McpHealthDiagnosticsService } from '../services/extensions/state/McpHealthDiagnosticsService';
import type { HttpServer } from '../services/infrastructure/HttpServer';
import type { SchedulerService } from '../services/schedule/SchedulerService';
import type { TeamIpcHandlerApis } from '../services/team/contracts/TeamProvisioningApis';
import type { CrossTeamService } from '../services/team/CrossTeamService';
import type { LaunchIoGovernor } from '../services/team/LaunchIoGovernor';
import type { TeamBackupService } from '../services/team/TeamBackupService';
import type { ResolveOpenCodeInputDeclaration } from '@features/agent-attachments';
import type { HostUnavailableReason } from '@features/agent-backend/contracts';
import type { DesktopBackendFeatureOptions } from '@features/agent-backend/main';
import type {
  NativeNextPromptCandidate,
  NativeNextPromptProvider,
} from '@features/native-prompt-suggestions/contracts';

const logger = createLogger('IPC:handlers');

/** Independent connection must be registered before legacy runtime initialization can await. */
export function initializeAgentBackendConnection(
  registry: Pick<ServiceContextRegistry, 'getActiveContextId' | 'captureActiveSelection'>,
  selection: {
    assertTeamBudgetAdmission: (teamName: string) => Promise<void>;
    getMainWindow: () => import('electron').BrowserWindow | null;
    rendererIndexPath: string;
    publishHttpNativePromptSuggestion?: (candidate: NativeNextPromptCandidate) => void;
    nativeNextPromptProviders?: readonly NativeNextPromptProvider[];
    hostSelection?: { path: string; sha256: string } | null;
    hostUnavailableReason?: HostUnavailableReason;
    resolveFirstSelection?: DesktopBackendFeatureOptions['resolveFirstSelection'];
  }
): void {
  registerDesktopAgentBackend({
    ipc: ipcMain,
    ...selection,
    getActiveContextId: () => registry.getActiveContextId(),
    captureActiveSelection: () => registry.captureActiveSelection(),
    userDataPath: app.getPath('userData'),
    env: process.env,
  });
}

/**
 * Initializes IPC handlers with service registry.
 */
export function initializeIpcHandlers(
  registry: ServiceContextRegistry,
  updater: UpdaterService,
  sshManager: SshConnectionManager,
  teamDataService: TeamDataService,
  teamHandlerApis: TeamIpcHandlerApis,
  teamMemberLogsFinder: TeamMemberLogsFinder,
  memberStatsComputer: MemberStatsComputer,
  boardTaskActivityService: BoardTaskActivityService,
  boardTaskActivityDetailService: BoardTaskActivityDetailService,
  boardTaskLogStreamService: BoardTaskLogStreamService,
  boardTaskExactLogsService: BoardTaskExactLogsService,
  boardTaskExactLogDetailService: BoardTaskExactLogDetailService,
  teammateToolTracker: TeammateToolTracker | undefined,
  teamLogSourceTracker: TeamLogSourceTracker | undefined,
  branchStatusService: BranchStatusService | undefined,
  contextCallbacks: {
    rewire: (context: ServiceContext) => void;
    full: (context: ServiceContext) => void;
    updateClaudeRoot: (applyConfig: () => void) => Promise<void>;
    changeContext?: (operation: () => Promise<void> | void) => Promise<void>;
    onAgentLanguageUpdated: (newLangCode: string) => Promise<void> | void;
  },
  httpServerDeps?: {
    httpServer: HttpServer;
    startHttpServer: () => Promise<void>;
  },
  changeExtractor?: ChangeExtractorService,
  fileContentResolver?: FileContentResolver,
  reviewApplier?: ReviewApplierService,
  gitDiffFallback?: GitDiffFallback,
  cliInstaller?: CliInstallerService,
  openCodeRuntimeInstaller?: OpenCodeRuntimeInstallerService,
  ptyTerminal?: PtyTerminalService,
  schedulerService?: SchedulerService,
  extensionFacade?: ExtensionFacadeService,
  pluginInstaller?: PluginInstallService,
  mcpInstaller?: McpInstallService,
  apiKeyService?: ApiKeyService,
  mcpHealthDiagnosticsService?: McpHealthDiagnosticsService,
  skillsCatalogService?: SkillsCatalogService,
  skillsMutationService?: SkillsMutationService,
  skillsWatcherService?: SkillsWatcherService,
  crossTeamService?: CrossTeamService,
  teamBackupService?: TeamBackupService,
  launchIoGovernor?: LaunchIoGovernor,
  teamPermanentDeletionLifecycle?: {
    prepareTeamDeletion(
      teamName: string,
      deletionIdentityId?: string,
      options?: { signal?: AbortSignal }
    ): Promise<void>;
    completeTeamDeletion(teamName: string): void;
    resumeTeam(teamName: string): void;
  },
  resolveOpenCodeInputDeclaration?: ResolveOpenCodeInputDeclaration,
  retireGatewayBindings?: (teamName: string) => Promise<void>
): void {
  // Initialize domain handlers with registry
  initializeProjectHandlers(registry);
  initializeSessionHandlers(registry);
  initializeSearchHandlers(registry);
  initializeSubagentHandlers(registry);
  initializeUpdaterHandlers(updater);
  initializeSshHandlers(
    sshManager,
    registry,
    contextCallbacks.rewire,
    contextCallbacks.changeContext
  );
  initializeContextHandlers(registry, contextCallbacks.rewire, contextCallbacks.changeContext);
  initializeTeamHandlers(
    teamDataService,
    teamHandlerApis,
    teamMemberLogsFinder,
    memberStatsComputer,
    teamBackupService,
    teammateToolTracker,
    teamLogSourceTracker,
    branchStatusService,
    boardTaskActivityService,
    boardTaskActivityDetailService,
    boardTaskLogStreamService,
    boardTaskExactLogsService,
    boardTaskExactLogDetailService,
    launchIoGovernor,
    teamPermanentDeletionLifecycle,
    createTeamScopedResourceReleaser({
      suspendTeamWatchers: (teamName) =>
        registry.getActive().fileWatcher.suspendTeamWatchers(teamName),
      resumeTeamWatchers: (teamName) =>
        registry.getActive().fileWatcher.resumeTeamWatchers(teamName),
      releaseTeamLogSourceWatcher: async (teamName) =>
        (await teamLogSourceTracker?.forceReleaseTeam(teamName)) ?? null,
      restoreTeamLogSourceConsumers: async (teamName, released) => {
        await teamLogSourceTracker?.restoreReleasedConsumers(teamName, released);
      },
      clearTeamLogSourceSuspension: (teamName) => {
        teamLogSourceTracker?.resumeSuspendedTeam(teamName);
      },
    }),
    resolveOpenCodeInputDeclaration,
    retireGatewayBindings
  );
  initializeConfigHandlers({
    updateClaudeRoot: contextCallbacks.updateClaudeRoot,
    onAgentLanguageUpdated: contextCallbacks.onAgentLanguageUpdated,
  });
  if (httpServerDeps) {
    initializeHttpServerHandlers(httpServerDeps.httpServer, httpServerDeps.startHttpServer);
  }
  if (cliInstaller) {
    initializeCliInstallerHandlers(cliInstaller);
  }
  if (openCodeRuntimeInstaller) {
    initializeOpenCodeRuntimeHandlers(openCodeRuntimeInstaller);
  }
  if (ptyTerminal) {
    initializeTerminalHandlers(ptyTerminal);
  }
  initializeEditorHandlers();
  if (schedulerService) {
    initializeScheduleHandlers(schedulerService);
  }
  if (extensionFacade) {
    initializeExtensionHandlers(
      extensionFacade,
      pluginInstaller,
      mcpInstaller,
      apiKeyService,
      mcpHealthDiagnosticsService
    );
    initializeSkillsHandlers(
      skillsCatalogService,
      skillsMutationService,
      skillsWatcherService,
      captureDesktopSkills
    );
  }
  if (crossTeamService) {
    initializeCrossTeamHandlers(crossTeamService);
  }

  if (changeExtractor) {
    initializeReviewHandlers({
      extractor: changeExtractor,
      applier: reviewApplier ?? undefined,
      contentResolver: fileContentResolver ?? undefined,
      gitFallback: gitDiffFallback ?? undefined,
    });
  }

  // Register all handlers
  registerProjectHandlers(ipcMain);
  registerSessionHandlers(ipcMain);
  registerSearchHandlers(ipcMain);
  registerSubagentHandlers(ipcMain);
  registerValidationHandlers(ipcMain);
  registerUtilityHandlers(ipcMain);
  registerNotificationHandlers(ipcMain);
  registerConfigHandlers(ipcMain);
  registerUpdaterHandlers(ipcMain);
  registerSshHandlers(ipcMain);
  registerContextHandlers(ipcMain);
  registerTeamHandlers(ipcMain);
  registerReviewHandlers(ipcMain);
  registerEditorHandlers(ipcMain);
  registerWindowHandlers(ipcMain);
  registerRendererLogHandlers(ipcMain);
  registerScheduleHandlers(ipcMain);
  registerTelemetryHandlers(ipcMain);
  if (cliInstaller) {
    registerCliInstallerHandlers(ipcMain);
  }
  if (openCodeRuntimeInstaller) {
    registerOpenCodeRuntimeHandlers(ipcMain);
  }
  registerCodexRuntimeHandlers(ipcMain);
  if (ptyTerminal) {
    registerTerminalHandlers(ipcMain);
  }
  registerTmuxHandlers(ipcMain);
  if (httpServerDeps) {
    registerHttpServerHandlers(ipcMain);
  }
  if (extensionFacade) {
    registerExtensionHandlers(ipcMain);
    registerSkillsHandlers(ipcMain);
  }
  if (crossTeamService) {
    registerCrossTeamHandlers(ipcMain);
  }

  logger.info('All handlers registered');
}

/**
 * Removes all IPC handlers.
 * Should be called when shutting down.
 */
export function removeIpcHandlers(): void {
  removeDesktopAgentBackendHandlers();
  removeProjectHandlers(ipcMain);
  removeSessionHandlers(ipcMain);
  removeSearchHandlers(ipcMain);
  removeSubagentHandlers(ipcMain);
  removeValidationHandlers(ipcMain);
  removeUtilityHandlers(ipcMain);
  removeNotificationHandlers(ipcMain);
  removeConfigHandlers(ipcMain);
  removeUpdaterHandlers(ipcMain);
  removeSshHandlers(ipcMain);
  removeContextHandlers(ipcMain);
  removeTeamHandlers(ipcMain);
  removeReviewHandlers(ipcMain);
  removeEditorHandlers(ipcMain);
  removeWindowHandlers(ipcMain);
  removeRendererLogHandlers(ipcMain);
  removeScheduleHandlers(ipcMain);
  removeTelemetryHandlers(ipcMain);
  removeCliInstallerHandlers(ipcMain);
  removeOpenCodeRuntimeHandlers(ipcMain);
  removeCodexRuntimeHandlers(ipcMain);
  removeTerminalHandlers(ipcMain);
  removeTmuxHandlers(ipcMain);
  removeHttpServerHandlers(ipcMain);
  removeExtensionHandlers(ipcMain);
  removeSkillsHandlers(ipcMain);
  removeCrossTeamHandlers(ipcMain);

  logger.info('All handlers removed');
}
