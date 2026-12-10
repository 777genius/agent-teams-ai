import { type FastMCP } from 'fastmcp';
import { z } from 'zod';

import agentTeamsControllerModule from 'agent-teams-controller';

import { resolveBoardTeam } from '../utils/teamConfig';
import { asClientRefusal } from '../utils/appRefusal';
import { getAppRouting } from '../controller';
import { jsonTextContent } from '../utils/format';
import { resolveOptionalTaskCreateCommandId } from '../utils/taskCreationIdempotency';
import { normalizeTaskListLimit } from '../utils/taskInventory';

const { AGENT_TEAMS_PROJECT_BOARD_TOOL_NAMES } = agentTeamsControllerModule;

type ToolServer = Pick<FastMCP, 'addTool'>;

/** The tools that work on the board of one team (the catalog's `projectBoard` groups). */
const PROJECT_BOARD_TOOL_NAMES: ReadonlySet<string> = new Set(AGENT_TEAMS_PROJECT_BOARD_TOOL_NAMES);

// Kept short on purpose: every agent of every team loads this field on every board tool.
const projectPathParameter = z.string().optional().describe('Per-project team: project folder');

interface BoardToolArgs {
  teamName: string;
  claudeDir?: string;
  projectPath?: string;
  expectedBoard?: string;
  [key: string]: unknown;
}

/**
 * Registers the board tools of `server` so that each works on the board the caller means. A board
 * tool gets an optional `projectPath`, and its team is resolved once, before the tool runs, by the
 * one rule in `resolveBoardTeam`: the tool then receives the physical team (an ordinary team, or
 * the project copy of a per-project team) as its `teamName`, and never sees `projectPath`. A
 * refusal of the app, from the resolution or from the tool itself (`cross_team_send`), reaches the
 * client with its code. The other tools (the team as a whole, launch and stop, the runtime bridge)
 * are registered unchanged.
 */
export function withProjectBoards(server: ToolServer): ToolServer {
  return {
    addTool(tool) {
      if (!PROJECT_BOARD_TOOL_NAMES.has(tool.name)) {
        server.addTool(tool);
        return;
      }
      const parameters: unknown = tool.parameters;
      if (
        !(parameters instanceof z.ZodObject) ||
        !Object.hasOwn(parameters.shape, 'teamName') ||
        Object.hasOwn(parameters.shape, 'projectPath')
      ) {
        throw new Error(
          `Board tool ${tool.name} needs an object schema with teamName and no projectPath`
        );
      }
      const { execute } = tool;
      server.addTool({
        ...tool,
        parameters: parameters.extend({
          projectPath: projectPathParameter,
          expectedBoard: z
            .string()
            .optional()
            .describe(
              'Host writes: original execution teamName from board-target; keep unchanged on retry'
            ),
        }),
        execute: async (args, context) => {
          const { projectPath, expectedBoard, ...rest } = args as BoardToolArgs;
          try {
            const routing = getAppRouting(rest.teamName, rest.claudeDir);
            if (routing.desktopBound || rest.teamName.startsWith('host-team:')) {
              const target = await routing.getBoardTarget(
                projectPath?.trim() ? projectPath : undefined
              );
              if (routing.mcpBridgeBound && target === null)
                throw Object.assign(new Error('Original Host board routing unavailable.'), {
                  code: 'HOST_TARGET_UNAVAILABLE',
                  appRefusal: true,
                });
              if (
                typeof target?.teamName === 'string' &&
                target.teamName.startsWith('host-team:')
              ) {
                if (!['task_create', 'task_list', 'message_send'].includes(tool.name))
                  throw Object.assign(
                    new Error('This tool requires its original native or legacy owner.'),
                    { code: 'HOST_TOOL_UNSUPPORTED', appRefusal: true }
                  );
                const { teamName: _team, claudeDir: _root, ...payload } = rest;
                if (tool.name === 'task_list')
                  payload.limit = normalizeTaskListLimit(
                    typeof payload.limit === 'number' ? payload.limit : undefined
                  );
                if (tool.name !== 'task_list') {
                  if (!rest.teamName.startsWith('host-team:') || expectedBoard !== target.teamName)
                    throw Object.assign(
                      new Error(
                        'Use the original Host team key and expectedBoard from board-target.'
                      ),
                      { code: 'HOST_TARGET_REQUIRED', appRefusal: true }
                    );
                  if (tool.name === 'task_create')
                    payload.commandId = resolveOptionalTaskCreateCommandId({
                      teamName: expectedBoard,
                      commandId:
                        typeof payload.commandId === 'string' ? payload.commandId : undefined,
                      idempotencyKey:
                        typeof payload.idempotencyKey === 'string'
                          ? payload.idempotencyKey
                          : undefined,
                    });
                  if (typeof payload.commandId !== 'string' || !payload.commandId.trim())
                    throw Object.assign(
                      new Error('Reuse one stable commandId for this write and its retries.'),
                      { code: 'COMMAND_REQUIRED', appRefusal: true }
                    );
                  delete payload.idempotencyKey;
                }
                return jsonTextContent(
                  await routing.invokeBoardTool({
                    tool: tool.name,
                    args: payload,
                    ...(projectPath ? { projectPath } : {}),
                    ...(expectedBoard ? { expectedBoard } : {}),
                  })
                );
              }
              if (routing.backendOwner === 'host' || rest.teamName.startsWith('host-team:'))
                throw Object.assign(new Error('Original Host board unavailable.'), {
                  code: 'HOST_TARGET_UNAVAILABLE',
                  appRefusal: true,
                });
            }
            const teamName = await resolveBoardTeam(
              rest.teamName,
              rest.claudeDir,
              projectPath?.trim() ? projectPath : undefined
            );
            return await execute({ ...rest, teamName } as Parameters<typeof execute>[0], context);
          } catch (error) {
            throw asClientRefusal(error);
          }
        },
      });
    },
  };
}
