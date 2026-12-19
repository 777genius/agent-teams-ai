import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { taskInventoryRowsSchema } from '../../../contracts/taskInventory';
import { HostTeamOperationError } from '../../../contracts/taskSubmission';
import { parseHostTeamSelectionKey } from '../../../contracts/teamSelection';
import { captureHostTeamReads } from '../../application/CapturedHostTeamReads';

import type { BackendOperationResult } from '../../../contracts/operations';
import type { BackendTaskInventory } from '../../../contracts/taskInventory';
import type { CapturedHostReadScope } from '../../application/CapturedHostTeamReads';
import type { FastifyInstance } from 'fastify';

interface BridgeAuthority {
  withMcpBridge<T>(
    headers: Record<string, string | string[] | undefined>,
    operation: (isCurrent: () => boolean) => Promise<T>
  ): Promise<T>;
}
interface BoardTarget {
  teamName: string;
  logicalTeamName?: string;
  projectPath?: string;
}
const requestSchema = z.strictObject({
  teamName: z.string().min(1).max(4096),
  projectPath: z.string().min(1).max(8192).optional(),
  expectedBoard: z.string().min(1).max(4096).optional(),
  tool: z.enum(['task_create', 'task_list', 'message_send']),
  args: z.record(z.string(), z.unknown()),
});

function refuse(code: string, commandId?: string): never {
  throw new HostTeamOperationError(code, 'not-dispatched', commandId);
}
function value(result: BackendOperationResult, commandId: string) {
  if (!result.ok) throw new HostTeamOperationError(result.code, result.outcome, commandId);
  return result.value;
}

/** Existing external board tools enter the same Team owner as the captured Desktop user. */
export function registerCapturedMcpBoardHttp(
  app: FastifyInstance,
  options: {
    scope: CapturedHostReadScope;
    authority: BridgeAuthority;
    resolveBoard(teamName: string, projectPath?: string): Promise<BoardTarget | undefined>;
  }
): void {
  app.post('/api/agent-backend/mcp-board', { bodyLimit: 256 * 1024 }, async (request, reply) => {
    let dispatchedCommandId: string | undefined;
    try {
      return await options.authority.withMcpBridge(request.headers, async (bridgeCurrent) => {
        const input = requestSchema.parse(request.body);
        parseHostTeamSelectionKey(input.teamName);
        const current = () => bridgeCurrent() && options.scope.isCurrent();
        const check = () => {
          if (!current()) refuse('APP_CONTEXT_MISMATCH');
        };
        check();
        const target = await options.resolveBoard(input.teamName, input.projectPath);
        check();
        if (!target) refuse('HOST_TARGET_UNAVAILABLE');
        parseHostTeamSelectionKey(target.teamName);
        if (input.expectedBoard !== undefined && input.expectedBoard !== target.teamName)
          refuse('HOST_TARGET_CHANGED');
        if (input.tool !== 'task_list' && input.expectedBoard !== target.teamName)
          refuse('HOST_TARGET_REQUIRED');
        const captured = await captureHostTeamReads({ ...options.scope, isCurrent: current });
        if (!captured || captured.unavailableOwners.length) refuse('HOST_UNAVAILABLE');
        const connection = captured.connection(target.teamName);
        const guard = {
          isCurrent: () => {
            if (!current()) return false;
            try {
              captured.assertCurrent();
              return true;
            } catch {
              return false;
            }
          },
        };
        const invoke = async (operation: string, commandId: string, payload: unknown) => {
          check();
          captured.assertCurrent();
          if (operation !== 'tasks.inventory') dispatchedCommandId = commandId;
          const result = await options.scope.feature.facade.invoke(
            {
              handle: connection.handle,
              operation,
              commandId,
              payload,
            },
            guard
          );
          if (!guard.isCurrent())
            throw new HostTeamOperationError('APP_CONTEXT_MISMATCH', 'unknown', commandId);
          return value(result, commandId);
        };
        const args = structuredClone(input.args);
        if (input.tool === 'task_list') {
          for (const key of ['relatedTo', 'blockedBy']) {
            if (typeof args[key] === 'string' && args[key].startsWith('#'))
              args[key] = args[key].slice(1);
          }
          const parts: string[] = [];
          let original: { revision: string; total: number } | undefined;
          let cursor: string | undefined;
          for (let page = 0; page < 128; page++) {
            const result = await invoke('tasks.inventory', randomUUID(), {
              ...args,
              ...(cursor ? { cursor } : {}),
            });
            if (
              !result ||
              !('kind' in result) ||
              !['task-inventory', 'task-inventory-chunk'].includes(result.kind)
            )
              refuse('INVALID_INVENTORY_RESULT');
            const inventory = result as BackendTaskInventory;
            if (inventory.kind === 'task-inventory') {
              if (page !== 0) refuse('INVENTORY_CHANGED');
              return inventory.rows;
            }
            original ??= { revision: inventory.revision, total: inventory.total };
            if (
              inventory.part !== page ||
              inventory.revision !== original.revision ||
              inventory.total !== original.total
            )
              refuse('INVENTORY_CHANGED');
            parts.push(inventory.chunk);
            if (inventory.nextCursor === null) {
              if (page + 1 !== original.total) refuse('INVENTORY_INCOMPLETE');
              return taskInventoryRowsSchema.parse(JSON.parse(parts.join('')));
            }
            cursor = inventory.nextCursor;
          }
          return refuse('INVENTORY_LIMIT');
        }
        for (const field of ['from', 'createdBy']) {
          if (args[field] !== undefined && args[field] !== 'user') refuse('MCP_ACTOR_MISMATCH');
          delete args[field];
        }
        const commandId = args.commandId;
        if (
          typeof commandId !== 'string' ||
          !commandId.trim() ||
          commandId.length > 256 ||
          /[\0\r\n]/u.test(commandId)
        )
          refuse('COMMAND_REQUIRED');
        delete args.commandId;
        const operation = input.tool === 'task_create' ? 'task.create' : 'message.send';
        const result = await invoke(operation, commandId, args);
        if (
          !result ||
          !('phase' in result) ||
          !('commandId' in result) ||
          result.commandId !== commandId ||
          result.phase !== 'completed'
        )
          throw new HostTeamOperationError('COMMAND_UNCONFIRMED', 'unknown', commandId);
        if (input.tool === 'task_create') {
          if (!('task' in result) || !result.task)
            throw new HostTeamOperationError('INVALID_TASK_RESULT', 'unknown', commandId);
          return result.task;
        }
        if (!('messageId' in result) || typeof result.messageId !== 'string')
          throw new HostTeamOperationError('INVALID_MESSAGE_RESULT', 'unknown', commandId);
        return {
          commandId,
          messageId: result.messageId,
          protocolInstruction:
            'Accepted by the original team. Reuse this commandId only to retry this exact message.',
        };
      });
    } catch (error) {
      if (error instanceof HostTeamOperationError)
        return reply.code(error.outcome === 'unknown' ? 503 : 409).send({
          code: error.code,
          outcome: error.outcome,
          error: error.message,
          ...(error.commandId ? { commandId: error.commandId } : {}),
        });
      if (dispatchedCommandId)
        return reply.code(503).send({
          code:
            error instanceof Error && 'code' in error && error.code === 'APP_CONTEXT_MISMATCH'
              ? error.code
              : 'MCP_BOARD_UNCONFIRMED',
          outcome: 'unknown',
          commandId: dispatchedCommandId,
          error:
            'The original command outcome is unconfirmed. Retry only the same command and payload.',
        });
      if (error instanceof z.ZodError)
        return reply
          .code(400)
          .send({ code: 'INVALID_MCP_BOARD_REQUEST', error: 'Invalid board request.' });
      if (
        error instanceof Error &&
        'statusCode' in error &&
        typeof error.statusCode === 'number' &&
        error.statusCode >= 400 &&
        error.statusCode < 500
      ) {
        return reply.code(error.statusCode).send({
          code:
            'code' in error && typeof error.code === 'string' ? error.code : 'MCP_BRIDGE_REFUSED',
          error: error.message,
        });
      }
      return reply
        .code(503)
        .send({ code: 'MCP_BOARD_UNAVAILABLE', error: 'The original board is unavailable.' });
    }
  });
}
