import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Capture the dedicated TEST child environment before the real CommonJS controller loads.
const binding = vi.hoisted(() => {
  const root = process.platform === 'win32' ? 'C:\\TEST-mcp-routing' : '/TEST-mcp-routing';
  const context = {
    appInstanceId: 'TEST-original-app',
    dataRootFingerprint: 'TEST-original-root',
    connectionGeneration: 1,
  };
  const environment = {
    AGENT_TEAMS_BOUND_CONTROL_URL: 'http://127.0.0.1:46661',
    AGENT_TEAMS_BOUND_CONTEXT_JSON: JSON.stringify(context),
    AGENT_TEAMS_MCP_CLAUDE_DIR: root,
    AGENT_TEAMS_MCP_BRIDGE_TOKEN: 'a'.repeat(43),
    AGENT_TEAMS_MCP_BACKEND_OWNER: 'host',
  };
  const prior = Object.fromEntries(Object.keys(environment).map((key) => [key, process.env[key]]));
  Object.assign(process.env, environment);
  return { root, context, environment, prior };
});

import { registerTools } from '../src/tools';

type Tool = {
  name: string;
  parameters: { parse(value: unknown): Record<string, unknown> };
  execute(args: Record<string, unknown>): Promise<unknown>;
};
const originalTeam = 'host-team:TEST-original-handle';
const replacementTeam = 'host-team:TEST-replacement-handle';
const commandId = '11111111-1111-4111-8111-111111111111';
const projectPath = binding.root + '/project-a';

function fixture() {
  const tools = new Map<string, Tool>();
  registerTools({
    addTool(tool: Tool) {
      tools.set(tool.name, tool);
    },
  } as never);
  const requests: { url: string; method: string; headers: Headers; body?: string }[] = [];
  let target = originalTeam;
  let failure:
    | 'unknown'
    | 'network'
    | 'actor'
    | 'post-network'
    | 'post-empty'
    | 'post-timeout'
    | undefined;
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, options) => {
    const request = {
      url: String(url),
      method: options?.method ?? 'GET',
      headers: new Headers(options?.headers),
      ...(typeof options?.body === 'string' ? { body: options.body } : {}),
    };
    requests.push(request);
    if (request.method === 'GET') {
      if (failure === 'network') throw new TypeError('TEST unreachable original app');
      return Response.json({ teamName: target, logicalTeamName: 'original-family', projectPath });
    }
    if (failure?.startsWith('post-')) {
      const lost = failure;
      failure = undefined;
      if (lost === 'post-empty') return new Response('', { status: 200 });
      if (lost === 'post-timeout')
        throw new DOMException('TEST original POST timed out', 'AbortError');
      throw new TypeError('TEST original POST reply lost');
    }
    if (failure === 'unknown') {
      failure = undefined;
      return Response.json(
        {
          code: 'COMMAND_UNCONFIRMED',
          outcome: 'unknown',
          commandId,
          error: 'Original acknowledgement unavailable',
        },
        { status: 503 }
      );
    }
    if (failure === 'actor')
      return Response.json(
        {
          code: 'MCP_ACTOR_MISMATCH',
          outcome: 'not-dispatched',
          error: 'The original Desktop actor is required',
        },
        { status: 409 }
      );
    const payload = JSON.parse(request.body!) as { tool: string; args: Record<string, unknown> };
    return Response.json(
      payload.tool === 'task_list'
        ? [{ id: 'TEST-original-task', commentCount: 0 }]
        : { id: 'TEST-original-task', subject: payload.args.subject, status: 'pending' }
    );
  });
  vi.stubGlobal('fetch', fetch);
  const execute = (name: string, args: Record<string, unknown>) => {
    const tool = tools.get(name)!;
    return tool.execute(
      tool.parameters.parse({
        teamName: originalTeam,
        projectPath,
        expectedBoard: originalTeam,
        ...args,
      })
    );
  };
  return {
    execute,
    requests,
    fetch,
    replaceTarget: () => {
      target = replacementTeam;
    },
    returnArchivedTarget: () => {
      target = 'retained-original-name';
    },
    failNext: (value: typeof failure) => {
      failure = value;
    },
  };
}

beforeEach(() => Object.assign(process.env, binding.environment));
afterEach(() => vi.unstubAllGlobals());
afterAll(() => {
  for (const [key, value] of Object.entries(binding.prior)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('registered MCP board tools through the real captured controller transport', () => {
  it('keeps the original child authority, opaque team, project and command across an uncertain reply', async () => {
    const f = fixture(),
      args = { commandId, subject: 'Original request', createdBy: 'user' };
    f.failNext('unknown');
    await expect(f.execute('task_create', args)).rejects.toMatchObject({
      code: 'COMMAND_UNCONFIRMED',
      outcome: 'unknown',
      commandId,
      extras: { code: 'COMMAND_UNCONFIRMED', outcome: 'unknown', commandId },
    });
    expect(f.requests.filter((request) => request.method === 'POST')).toHaveLength(1);
    // Ambient changes after module capture cannot redirect or reauthorize the existing child.
    process.env.AGENT_TEAMS_BOUND_CONTROL_URL = 'http://127.0.0.1:46662';
    process.env.AGENT_TEAMS_MCP_BRIDGE_TOKEN = 'b'.repeat(43);
    process.env.AGENT_TEAMS_MCP_BACKEND_OWNER = 'legacy';
    await f.execute('task_create', args);
    const posts = f.requests.filter((request) => request.method === 'POST');
    expect(posts).toHaveLength(2);
    expect(posts[0]!.body).toBe(posts[1]!.body);
    expect(JSON.parse(posts[1]!.body!)).toEqual({
      tool: 'task_create',
      teamName: originalTeam,
      expectedBoard: originalTeam,
      projectPath,
      args,
    });
    for (const request of f.requests) {
      expect(request.url.startsWith(binding.environment.AGENT_TEAMS_BOUND_CONTROL_URL + '/')).toBe(
        true
      );
      expect(request.headers.get('x-agent-teams-mcp-bridge')).toBe(
        binding.environment.AGENT_TEAMS_MCP_BRIDGE_TOKEN
      );
      expect(JSON.parse(request.headers.get('x-agent-teams-app-context')!)).toEqual(
        binding.context
      );
    }
    expect(posts[0]!.body).not.toContain(binding.environment.AGENT_TEAMS_MCP_BRIDGE_TOKEN);
  });

  it('requires the original target and stable command before sending a Host mutation', async () => {
    const f = fixture();
    await expect(f.execute('task_create', { subject: 'Missing identity' })).rejects.toMatchObject({
      code: 'COMMAND_REQUIRED',
    });
    f.replaceTarget();
    await expect(
      f.execute('task_create', { commandId, subject: 'Changed target' })
    ).rejects.toMatchObject({ code: 'HOST_TARGET_REQUIRED' });
    expect(f.requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it.each(['post-network', 'post-empty', 'post-timeout'] as const)(
    'retains original write identity without automatic replay after %s',
    async (failure) => {
      const f = fixture(),
        args = { commandId, subject: 'Original uncertain write' };
      f.failNext(failure);
      await expect(f.execute('task_create', args)).rejects.toMatchObject({
        code: 'COMMAND_UNCONFIRMED',
        outcome: 'unknown',
        commandId,
        extras: { code: 'COMMAND_UNCONFIRMED', outcome: 'unknown', commandId },
      });
      expect(f.requests.filter((request) => request.method === 'POST')).toHaveLength(1);
      await f.execute('task_create', args);
      const posts = f.requests.filter((request) => request.method === 'POST');
      expect(posts).toHaveLength(2);
      expect(posts[0]!.body).toBe(posts[1]!.body);
    }
  );

  it('preserves inventory filters and the original public row result with its existing limit cap', async () => {
    const f = fixture();
    const result = await f.execute('task_list', {
      owner: 'alice',
      status: 'pending',
      reviewState: 'none',
      relatedTo: '#TEST-related',
      blockedBy: '#TEST-blocker',
      limit: 900,
    });
    const post = f.requests.find((request) => request.method === 'POST')!;
    expect(JSON.parse(post.body!).args).toEqual({
      owner: 'alice',
      status: 'pending',
      reviewState: 'none',
      relatedTo: '#TEST-related',
      blockedBy: '#TEST-blocker',
      limit: 200,
    });
    expect(result).toEqual({
      content: [
        {
          type: 'text',
          text: JSON.stringify([{ id: 'TEST-original-task', commentCount: 0 }], null, 2),
        },
      ],
    });
  });

  it('retains the actual actor refusal and never uses a filesystem fallback for an unavailable Host', async () => {
    const f = fixture();
    f.failNext('actor');
    await expect(
      f.execute('message_send', { commandId, from: 'lead', to: 'alice', text: 'No impersonation' })
    ).rejects.toMatchObject({ code: 'MCP_ACTOR_MISMATCH', outcome: 'not-dispatched' });
    f.failNext('network');
    await expect(f.execute('task_list', {})).rejects.toMatchObject({
      code: 'HOST_TARGET_UNAVAILABLE',
    });
    await expect(
      f.execute('task_create', {
        teamName: 'retained-original-name',
        commandId,
        subject: 'No archive fallback',
      })
    ).rejects.toMatchObject({ code: 'HOST_TARGET_UNAVAILABLE' });
    f.failNext(undefined);
    f.returnArchivedTarget();
    await expect(
      f.execute('task_create', {
        teamName: 'retained-original-name',
        commandId,
        subject: 'No positive archive fallback',
      })
    ).rejects.toMatchObject({ code: 'HOST_TARGET_UNAVAILABLE' });
    expect(f.requests.filter((request) => request.method === 'POST')).toHaveLength(1);
  });
});
