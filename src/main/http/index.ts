/**
 * HTTP Route Registration Orchestrator.
 *
 * Registers all domain-specific route handlers on a Fastify instance.
 * Each route file mirrors the corresponding IPC handler.
 */
import {
  type CustomTeamTemplatesFeature,
  registerCustomTeamTemplatesHttp,
} from '@features/custom-team-templates/main';
import {
  type NotificationChannelsFeatureFacade,
  registerNotificationChannelsHttp,
} from '@features/notification-channels/main';
import {
  type OrganizationsFeatureFacade,
  registerOrganizationsHttp,
} from '@features/organizations/main';
import { type PrMonitorFeature, registerPrMonitorHttp } from '@features/pr-monitor/main';
import {
  type RecentProjectsFeatureFacade,
  registerRecentProjectsHttp,
} from '@features/recent-projects/main';
import {
  registerTeamGroupChatsHttp,
  type TeamGroupChatsFeature,
} from '@features/team-group-chats/main';
import { registerTokenUsageHttp, type TokenUsageFeatureFacade } from '@features/token-usage/main';
import {
  registerUserAttentionHttp,
  type UserAttentionFeatureFacade,
} from '@features/user-attention/main';
import {
  registerWorkspaceTrustHttp,
  type WorkspaceTrustStatusFeatureFacade,
} from '@features/workspace-trust/main';
import { createLogger } from '@shared/utils/logger';

import { registerHttpAgentBackend } from './agentBackend';
import { registerConfigRoutes } from './config';
import { registerCrossTeamRoutes } from './crossTeam';
import { registerEventRoutes } from './events';
import { registerNotificationRoutes } from './notifications';
import { registerProjectRoutes } from './projects';
import { registerSearchRoutes } from './search';
import { registerSessionRoutes } from './sessions';
import { registerSshRoutes } from './ssh';
import { registerSubagentRoutes } from './subagents';
import { registerTeamRoutes } from './teams';
import { registerUpdaterRoutes } from './updater';
import { registerUtilityRoutes } from './utility';
import { registerValidationRoutes } from './validation';

import type {
  ChunkBuilder,
  DataCache,
  ProjectScanner,
  SessionParser,
  SubagentResolver,
  UpdaterService,
} from '../services';
import type { SshConnectionManager } from '../services/infrastructure/SshConnectionManager';
import type {
  TeamHttpDataApi,
  TeamHttpHandlerApis,
} from '../services/team/contracts/TeamProvisioningApis';
import type { HttpAgentBackendScope } from './agentBackend';
import type { CrossTeamHttpApi } from './crossTeam';
import type { ProjectContextHttpHooks } from './teams/projectContextHttp';
import type { DesktopExternalAgentConnection } from '@features/external-agent-connection/main';
import type { MemberWorkSyncFeatureFacade } from '@features/member-work-sync/main';
import type { ProjectTeamLaunch } from '@features/team-project-context/main';
import type { TeamPromptManagement } from '@features/team-prompt-management/main';
import type { FastifyInstance } from 'fastify';

const logger = createLogger('HTTP:routes');

export interface HttpServices {
  agentBackend?: HttpAgentBackendScope;
  projectScanner: ProjectScanner;
  sessionParser: SessionParser;
  subagentResolver: SubagentResolver;
  chunkBuilder: ChunkBuilder;
  dataCache: DataCache;
  recentProjectsFeature?: RecentProjectsFeatureFacade;
  prMonitorFeature?: PrMonitorFeature;
  userAttentionFeature?: UserAttentionFeatureFacade;
  notificationChannelsFeature?: NotificationChannelsFeatureFacade;
  teamGroupChatsFeature?: TeamGroupChatsFeature;
  customTeamTemplatesFeature?: CustomTeamTemplatesFeature;
  organizationsFeature?: OrganizationsFeatureFacade;
  tokenUsageFeature?: TokenUsageFeatureFacade;
  memberWorkSyncFeature?: MemberWorkSyncFeatureFacade;
  workspaceTrust?: WorkspaceTrustStatusFeatureFacade;
  externalAgentConnection?: DesktopExternalAgentConnection & {
    teamPromptManagement?: TeamPromptManagement;
  };
  updaterService: UpdaterService;
  sshConnectionManager: SshConnectionManager;
  teamApis?: TeamHttpHandlerApis;
  teamDataApi?: TeamHttpDataApi;
  teamPromptManagement?: TeamPromptManagement;
  /** Cross-team routing for the controller's MCP tools. */
  crossTeam?: CrossTeamHttpApi;
  /** How routes read project contexts; production leaves it unset. */
  projectContext?: ProjectContextHttpHooks;
  /** Launches a team with separate history per project; one instance per request. */
  projectTeamLaunch?: () => ProjectTeamLaunch;
}

export function registerHttpRoutes(
  app: FastifyInstance,
  services: HttpServices,
  sshModeSwitchCallback: (mode: 'local' | 'ssh') => Promise<void>
): void {
  if (services.agentBackend) registerHttpAgentBackend(app, services.agentBackend);
  services.externalAgentConnection?.registerHttp(app);
  if (services.teamGroupChatsFeature)
    registerTeamGroupChatsHttp(app, services.teamGroupChatsFeature);
  if (services.customTeamTemplatesFeature)
    registerCustomTeamTemplatesHttp(app, services.customTeamTemplatesFeature);
  if (services.prMonitorFeature) registerPrMonitorHttp(app, services.prMonitorFeature);
  registerProjectRoutes(app, services);
  registerSessionRoutes(app, services);
  registerSearchRoutes(app, services);
  registerSubagentRoutes(app, services);
  if (services.teamDataApi || services.teamApis) {
    registerTeamRoutes(app, services);
  }
  if (services.crossTeam) registerCrossTeamRoutes(app, services.crossTeam);
  registerNotificationRoutes(app);
  if (services.notificationChannelsFeature) {
    registerNotificationChannelsHttp(app, services.notificationChannelsFeature);
  }
  registerConfigRoutes(app, services.externalAgentConnection?.updateRoot);
  registerValidationRoutes(app);
  registerUtilityRoutes(app);
  registerSshRoutes(
    app,
    services.sshConnectionManager,
    sshModeSwitchCallback,
    services.externalAgentConnection?.changeContext
  );
  registerUpdaterRoutes(app, services);
  if (services.recentProjectsFeature) {
    registerRecentProjectsHttp(app, services.recentProjectsFeature);
  }
  if (services.userAttentionFeature) {
    registerUserAttentionHttp(app, services.userAttentionFeature);
  }
  if (services.organizationsFeature) {
    registerOrganizationsHttp(app, services.organizationsFeature);
  }
  if (services.tokenUsageFeature) {
    registerTokenUsageHttp(app, services.tokenUsageFeature);
  }
  registerEventRoutes(app);
  if (services.workspaceTrust) {
    registerWorkspaceTrustHttp(app, services.workspaceTrust);
  }

  logger.info('All HTTP routes registered');
}
