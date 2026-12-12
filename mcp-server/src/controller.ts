import * as agentTeamsControllerModule from 'agent-teams-controller';

type ControllerModule = typeof import('agent-teams-controller') & {
  default?: typeof import('agent-teams-controller');
};

const controllerModule =
  (agentTeamsControllerModule as ControllerModule).default ?? agentTeamsControllerModule;
const { createController } = controllerModule;
export const getDesktopMcpBackendOwner = controllerModule.getDesktopMcpBackendOwner;

const FORCED_CLAUDE_DIR_ENV = 'AGENT_TEAMS_MCP_CLAUDE_DIR';

type WorkSyncCapableController = ReturnType<typeof createController> & {
  workSync: {
    memberWorkSyncStatus(flags: Record<string, unknown>): Promise<unknown>;
    memberWorkSyncReport(flags: Record<string, unknown>): Promise<unknown>;
  };
};

/** Re-export agentBlocks utilities (stripAgentBlocks, wrapAgentBlock, etc.) */
export const agentBlocks = controllerModule.agentBlocks;

/** Re-export context-free text classifiers (completion-claim shape). */
export const taskTextSignals = controllerModule.taskTextSignals;

function controllerOptions(teamName: string, claudeDir?: string) {
  const forcedClaudeDir = process.env[FORCED_CLAUDE_DIR_ENV]?.trim();
  let resolvedClaudeDir = claudeDir;
  if (
    forcedClaudeDir &&
    process.env.AGENT_TEAMS_BOUND_CONTROL_URL === undefined &&
    process.env.AGENT_TEAMS_BOUND_CONTEXT_JSON === undefined
  ) {
    resolvedClaudeDir = forcedClaudeDir;
  }

  return {
    teamName,
    ...(resolvedClaudeDir ? { claudeDir: resolvedClaudeDir } : {}),
    allowUserMessageSender: false,
  };
}

export function getController(teamName: string, claudeDir?: string): WorkSyncCapableController {
  return createController(controllerOptions(teamName, claudeDir)) as WorkSyncCapableController;
}

export function getAppRouting(teamName: string, claudeDir?: string) {
  return controllerModule.createAppRoutingClient(controllerOptions(teamName, claudeDir));
}
