// @vitest-environment node
import { TeamOwnerError } from '@agent-teams/legacy-agent-host/team/contracts';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { projectTeamHostRead } from '../../../packages/legacy-agent-host/dist/composition/teamHostEnvelope.js';
import { boundProductCommandReceipt } from '../../../packages/legacy-agent-host/dist/team/boundProductCommandReceipt.js';
import { registerCapturedMcpBoardHttp } from '../../../src/features/agent-backend/main/adapters/input/registerCapturedMcpBoardHttp';
import { BoundControlContext } from '../../../src/features/external-agent-connection/main/BoundControlContext';
import { capturedHostTeamReadsFixture } from '../../features/agent-backend/fixtures/capturedHostTeamReadsFixture';

import type { JsonValue } from '../../../packages/legacy-agent-host/src/contracts';
import type { TeamCommand } from '../../../packages/legacy-agent-host/src/team/contracts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function fixture() {
  const source = capturedHostTeamReadsFixture(),
    app = Fastify();
  const delivery = {
    backendId: 'TEST-backend',
    teamId: 'TEST-id-project-a',
    teamName: 'project-a',
    runId: 'TEST-original-run',
    memberId: 'alice',
    generation: '1',
  };
  // The existing Team owner captures this recipient; this fixture does not claim native delivery.
  const a = source.addTeam({
      name: 'project-a',
      members: [
        { memberId: 'lead', name: 'team-lead', role: 'lead' },
        { memberId: 'alice', name: 'alice', role: 'member', delivery },
      ],
    }),
    b = source.addTeam({ name: 'project-b' });
  const authority = new BoundControlContext('TEST-mcp-app', source.root);
  const child = authority.captureMcpBridge('TEST-registration-private');
  const headers = {
    'x-agent-teams-mcp-bridge': child.token,
    'x-agent-teams-app-context': JSON.stringify(authority.snapshot()),
  };
  let drop = false;
  let omitResult = false;
  const original = source.router.request.getMockImplementation()!;
  source.router.request.mockImplementation(async (handle, request) => {
    const selected = source.teams.get(handle.handleId)!;
    if (request.method === 'team.execute') {
      if (request.guard && !request.guard.isCurrent()) throw new Error('Original grant closed');
      const payload = request.payload as unknown as Omit<TeamCommand, 'commandId'>;
      let receipt;
      try {
        receipt = selected.human.execute({
          ...payload,
          commandId: request.commandId,
        } as TeamCommand);
      } catch (error) {
        // Preserve the actual TeamHost RPC error boundary; a lost transport reply stays unknown.
        if (!(error instanceof TeamOwnerError)) throw error;
        return {
          ok: false,
          code: error.code,
          outcome: error.code === 'hold' ? 'unknown' : 'rejected',
        };
      }
      if (drop) {
        drop = false;
        throw new Error('TEST lost original acknowledgement');
      }
      const value = JSON.parse(JSON.stringify(boundProductCommandReceipt(receipt))) as Record<
        string,
        JsonValue
      >;
      if (omitResult) {
        omitResult = false;
        delete value.result;
      }
      return { ok: true, value };
    }
    if (request.method === 'team.tasks.list') {
      // Execute the actual Host read adapter and canonical Owner query, not a test inventory projection.
      return projectTeamHostRead(
        'listTasks',
        {
          commandId: request.commandId,
          payload: request.payload,
        } as Parameters<typeof projectTeamHostRead>[1],
        {
          connection: selected.human,
        } as Parameters<typeof projectTeamHostRead>[2]
      )!;
    }
    return original(handle, request);
  });
  const resolveBoard = vi.fn(async (name: string, projectPath?: string) => {
    if (name !== a.key && name !== b.key) return undefined;
    if (projectPath && projectPath !== '/TEST/' + (name === a.key ? 'a' : 'b'))
      throw Object.assign(new Error('Wrong original project'), {
        statusCode: 409,
        code: 'PROJECT_MISMATCH',
      });
    return { teamName: name };
  });
  registerCapturedMcpBoardHttp(app, { scope: source.scope, authority, resolveBoard });
  cleanups.push(async () => {
    await app.close();
    source.dispose();
  });
  const call = (
    tool: string,
    args: Record<string, unknown>,
    extra: Record<string, unknown> = {},
    requestHeaders: Record<string, string> = headers
  ) =>
    app.inject({
      method: 'POST',
      url: '/api/agent-backend/mcp-board',
      headers: requestHeaders,
      payload: { teamName: a.key, expectedBoard: a.key, tool, args, ...extra },
    });
  return {
    source,
    app,
    a,
    b,
    authority,
    child,
    headers,
    call,
    resolveBoard,
    loseNextReply: () => {
      drop = true;
    },
    omitNextResult: () => {
      omitResult = true;
    },
  };
}

describe('captured external MCP board through the real Team owner', () => {
  it('rejects missing or revoked private child authority before resolving any board', async () => {
    const f = fixture();
    expect((await f.call('task_list', {}, {}, {})).statusCode).toBe(403);
    f.child.revoke();
    expect((await f.call('task_list', {})).statusCode).toBe(403);
    expect(f.resolveBoard).not.toHaveBeenCalled();
    expect(f.source.router.request).not.toHaveBeenCalled();
  });

  it('creates one original task across response loss and rejects changed retries', async () => {
    const f = fixture(),
      args = { commandId: 'TEST-original-task', subject: 'Original task', createdBy: 'user' };
    f.loseNextReply();
    const lost = await f.call('task_create', args);
    expect(lost.statusCode).toBe(503);
    expect(lost.json()).toMatchObject({ outcome: 'unknown', commandId: args.commandId });
    const response = await f.call('task_create', args);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ subject: args.subject, status: 'pending' });
    expect(f.a.human.listTasks()).toHaveLength(1);
    expect(f.b.human.listTasks()).toHaveLength(0);
    expect((await f.call('task_create', { ...args, subject: 'Changed payload' })).statusCode).toBe(
      409
    );
    expect(f.a.human.listTasks()).toHaveLength(1);
  });

  it.each(['task_create', 'message_send'])(
    'retains unknown outcome and identity when a committed %s acknowledgement lacks its result',
    async (tool) => {
      const f = fixture();
      const args =
        tool === 'task_create'
          ? { commandId: 'TEST-missing-task-result', subject: 'Original result' }
          : { commandId: 'TEST-missing-message-result', to: 'alice', text: 'Original message' };
      f.omitNextResult();
      const response = await f.call(tool, args);
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ outcome: 'unknown', commandId: args.commandId });
      const retry = await f.call(tool, args);
      expect(retry.statusCode).toBe(200);
      expect(f.a.human.listTasks()).toHaveLength(tool === 'task_create' ? 1 : 0);
      expect(f.a.human.pendingDeliveries()).toHaveLength(tool === 'message_send' ? 1 : 0);
      expect(f.b.human.listTasks()).toHaveLength(0);
      expect(f.b.human.pendingDeliveries()).toHaveLength(0);
    }
  );

  it('retains the original command when private authority closes after a committed response', async () => {
    const f = fixture(),
      args = { commandId: 'TEST-late-bridge-close', subject: 'Committed before close' };
    const withMcpBridge = f.authority.withMcpBridge.bind(f.authority);
    // Inject the actual lifecycle transition at the final awaited authority boundary.
    f.authority.withMcpBridge = async <T>(
      headers: Record<string, string | string[] | undefined>,
      operation: (isCurrent: () => boolean) => Promise<T>
    ): Promise<T> =>
      withMcpBridge(headers, async (isCurrent) => {
        const result = await operation(isCurrent);
        f.authority.transportReplaced();
        return result;
      });
    const response = await f.call('task_create', args);
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      code: 'APP_CONTEXT_MISMATCH',
      outcome: 'unknown',
      commandId: args.commandId,
    });
    expect(f.a.human.listTasks()).toHaveLength(1);
    f.authority.withMcpBridge = withMcpBridge;
    const replacement = f.authority.captureMcpBridge('TEST-registration-private');
    f.headers['x-agent-teams-mcp-bridge'] = replacement.token;
    f.headers['x-agent-teams-app-context'] = JSON.stringify(f.authority.snapshot());
    expect((await f.call('task_create', args)).statusCode).toBe(200);
    expect(f.a.human.listTasks()).toHaveLength(1);
    expect(f.b.human.listTasks()).toHaveLength(0);
  });

  it('keeps the expected original board and project through retries', async () => {
    const f = fixture(),
      args = { commandId: 'TEST-pin', subject: 'Pinned' };
    expect((await f.call('task_create', args, { expectedBoard: f.b.key })).json().code).toBe(
      'HOST_TARGET_CHANGED'
    );
    expect((await f.call('task_create', args, { expectedBoard: undefined })).json().code).toBe(
      'HOST_TARGET_REQUIRED'
    );
    expect((await f.call('task_create', args, { projectPath: '/TEST/b' })).json().code).toBe(
      'PROJECT_MISMATCH'
    );
    expect(f.a.human.listTasks()).toHaveLength(0);
    expect(f.b.human.listTasks()).toHaveLength(0);
  });

  it('requires stable write identity and refuses a caller-supplied lead actor', async () => {
    const f = fixture();
    expect((await f.call('task_create', { subject: 'No command' })).json().code).toBe(
      'COMMAND_REQUIRED'
    );
    expect(
      (
        await f.call('task_create', {
          commandId: 'TEST-spoof',
          subject: 'No actor',
          createdBy: 'lead',
        })
      ).json().code
    ).toBe('MCP_ACTOR_MISMATCH');
    expect(
      (
        await f.call('message_send', {
          commandId: 'TEST-spoof-message',
          from: 'team-lead',
          to: 'alice',
          text: 'Forbidden',
        })
      ).json().code
    ).toBe('MCP_ACTOR_MISMATCH');
    expect(f.a.human.listTasks()).toHaveLength(0);
  });

  it('writes one user message into only its original board and reuses the receipt', async () => {
    const f = fixture(),
      args = { commandId: 'TEST-user-message', from: 'user', to: 'alice', text: 'Project A only' };
    const first = await f.call('message_send', args),
      second = await f.call('message_send', args);
    expect(first.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
    expect(f.a.human.pendingDeliveries()).toHaveLength(1);
    expect(f.a.human.pendingDeliveries()[0]).toMatchObject({
      commandId: args.commandId,
      binding: { teamName: 'project-a', memberId: 'alice', generation: '1' },
    });
    expect(JSON.stringify(f.a.human.readSnapshot())).toContain('Project A only');
    expect(JSON.stringify(f.b.human.readSnapshot())).not.toContain('Project A only');
    expect((await f.call('message_send', { ...args, text: 'Changed text' })).statusCode).toBe(409);
  });

  it('uses the canonical inventory query, preserving filters and its original row projection', async () => {
    const f = fixture();
    for (const [commandId, subject] of [
      ['TEST-1', 'First'],
      ['TEST-2', 'Second'],
    ])
      expect((await f.call('task_create', { commandId, subject })).statusCode).toBe(200);
    const filters = { status: 'pending' as const, reviewState: 'none' as const, limit: 1 };
    const response = await f.call('task_list', filters);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(f.a.human.readQueries!.listTaskInventory(filters));
    expect(response.json()).toHaveLength(1);
    expect(response.json()[0]).toHaveProperty('commentCount', 0);
    expect((await f.call('task_list', { status: 'completed' })).json()).toEqual([]);
    expect((await f.call('task_list', { unknownFilter: true })).statusCode).toBe(409);
  });

  it('refuses a context change after board resolution without creating a task', async () => {
    const f = fixture();
    f.resolveBoard.mockImplementation(async () => {
      f.source.revokeContext();
      return { teamName: f.a.key };
    });
    expect(
      (await f.call('task_create', { commandId: 'TEST-stale', subject: 'Stale' })).json().code
    ).toBe('APP_CONTEXT_MISMATCH');
    expect(f.a.human.listTasks()).toHaveLength(0);
  });
});
