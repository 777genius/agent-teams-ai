import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { createTeamController } from '../dist/adapters/team/ControllerAdapter.js';
import { startTeamMcpEndpoint, TEAM_MCP_CATALOG_DISPOSITION } from '../dist/mcp/index.js';
import { createTeamMcpTools } from '../dist/mcp/tools.js';
import { McpToolFailure } from '../dist/mcp/contracts.js';
import { TeamOwnerError } from '../dist/team/contracts.js';

import type { TeamMcpConnection, TeamMcpEndpoint } from '../dist/mcp/index.js';
import type { CommandReceipt, DeliveryBinding, TeamCommand } from '../dist/team/contracts.js';
import type { TeamInputPreparation } from '../dist/team/ports.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { TestContext } from 'node:test';

function fixture(t: TestContext, prepareInput?: TeamInputPreparation) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-host-mcp-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-mcp' };
  const delivery: DeliveryBinding = {
    ...binding,
    runId: 'TEST-run',
    memberId: 'alice-id',
    generation: '1',
  };
  const owner = createFilesystemTeamOwner({
    root,
    binding,
    ...(prepareInput ? { prepareInput } : {}),
    members: [
      { memberId: 'lead-id', name: 'lead', role: 'lead' },
      { memberId: 'alice-id', name: 'alice', role: 'member', delivery },
      {
        memberId: 'bob-id',
        name: 'bob',
        role: 'member',
        delivery: { ...delivery, memberId: 'bob-id' },
      },
    ],
    grants: [
      {
        principalId: 'human',
        memberName: 'user',
        permissions: ['read', 'task.write', 'message.write', 'admin'],
      },
      {
        principalId: 'alice-session',
        memberName: 'alice',
        permissions: ['read', 'task.write', 'message.write'],
      },
      {
        principalId: 'bob-session',
        memberName: 'bob',
        permissions: ['read', 'task.write', 'message.write'],
      },
    ],
  });
  let current = { ...delivery };
  let now = 1000;
  const endpoints: TeamMcpEndpoint[] = [];
  t.after(async () => {
    await Promise.all(endpoints.map((endpoint) => endpoint.close()));
  });
  return {
    root,
    owner,
    binding,
    delivery,
    human: owner.connect('human'),
    alice: owner.connect('alice-session'),
    current: (value: DeliveryBinding) => {
      current = value;
    },
    now: (value: number) => {
      now = value;
    },
    async endpoint(
      principal = 'alice-session',
      memberBinding = delivery,
      connection?: TeamMcpConnection
    ) {
      const endpoint = await startTeamMcpEndpoint({
        connection: connection ?? owner.connect(principal),
        binding: memberBinding,
        expiresAtMs: 2000,
        now: () => now,
        isCurrentBinding: (captured) =>
          Object.entries(captured).every(
            ([key, value]) => current[key as keyof DeliveryBinding] === value
          ),
      });
      endpoints.push(endpoint);
      return endpoint;
    },
    commands() {
      try {
        return readdirSync(join(root, 'teams', binding.teamName, '.host-owner', 'commands')).sort();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
      }
    },
    taskBytes(id: string) {
      return readFileSync(join(root, 'tasks', binding.teamName, `${id}.json`), 'utf8');
    },
    inbox(member: string) {
      return JSON.parse(
        readFileSync(join(root, 'teams', binding.teamName, 'inboxes', `${member}.json`), 'utf8')
      ) as {
        from: string;
        text: string;
        messageId: string;
      }[];
    },
  };
}

async function connect(t: TestContext, endpoint: TeamMcpEndpoint, token = endpoint.bearerToken) {
  const client = new Client({ name: 'TEST-native-mcp-client', version: '1' });
  t.after(() => client.close());
  const transport = new StreamableHTTPClientTransport(new URL(endpoint.url), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport as Transport);
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const response = await client.callTool({ name, arguments: args });
  assert.ok(Array.isArray(response.content));
  const block = response.content[0] as { text?: unknown };
  assert.equal(typeof block?.text, 'string');
  const value: unknown = JSON.parse(block.text as string);
  return { response, value };
}

async function receipt(client: Client, name: string, args: Record<string, unknown>) {
  const result = await call(client, name, args);
  assert.ok(result.value && typeof result.value === 'object' && 'phase' in result.value);
  return { ...result, value: result.value as CommandReceipt };
}

test('all nineteen ordinary mutations keep their schemas and refuse synchronous invocation before prepared dispatch', async t => {
  const f = fixture(t), seen: TeamCommand[] = [];
  const original = f.human.execute({ commandId: 'TEST-route-original', operation: 'task.create',
    payload: { subject: 'TEST route original', owner: 'alice' } });
  const connection = { ...f.alice, marker: 'TEST-bound-prepared',
    execute() { assert.fail('prepared failure cannot fall back to synchronous execution'); },
    async executePrepared(command: TeamCommand) {
      assert.equal(this.marker, 'TEST-bound-prepared');
      if (command.commandId === 'TEST-route-refusal') throw new TeamOwnerError('hold');
      seen.push(structuredClone(command));
      return original;
    },
  };
  const tools = createTeamMcpTools(connection);
  assert.deepEqual(tools.list(), createTeamMcpTools(f.alice).list());
  connection.executePrepared = async () => { assert.fail('later methods cannot replace the captured port'); };
  const taskId = original.effects.taskId;
  const cases: [string, Record<string, unknown>][] = [
    ['task_create', { subject: 'TEST new task' }],
    ['task_update', { taskId, description: '' }],
    ['task_set_owner', { taskId, owner: null }],
    ['task_lifecycle', { taskId, action: 'complete' }],
    ['task_set_status', { taskId, status: 'pending' }],
    ['task_add_comment', { taskId, text: 'TEST retained text' }],
    ['task_set_clarification', { taskId, value: 'clear' }],
    ['task_link', { taskId, targetId: 'TEST-target', relationship: 'blocked-by' }],
    ['task_unlink', { taskId, targetId: 'TEST-target', relationship: 'related' }],
    ['review_request', { taskId }], ['review_start', { taskId }],
    ['review_complete', { taskId, expectedReviewRequestId: 'TEST-review' }],
    ['review_approve', { taskId, notifyOwner: false }],
    ['review_request_changes', { taskId, comment: 'TEST fix request' }],
    ['message_send', { to: 'bob', text: 'TEST message' }],
    ...(['start', 'complete', 'restore', 'delete'] as const).map(action =>
      [`task_${action}`, { taskId }] as [string, Record<string, unknown>]),
  ];
  assert.equal(cases.length, 19);
  for (const [name, args] of cases) {
    const count = seen.length, input = { commandId: 'TEST-route-' + name, ...args };
    assert.throws(() => tools.call(name, input), error => error instanceof McpToolFailure && error.code === 'unsupported');
    assert.equal(seen.length, count, 'sync refusal must precede the captured method');
    assert.equal((await tools.callAsync(name, input)).isError, undefined);
    assert.equal(seen.length, count + 1);
    assert.equal(seen.at(-1)!.commandId, input.commandId);
  }
  assert.equal(seen.find(row => row.operation === 'task.clarification')!.payload.value, null);
  assert.doesNotThrow(() => tools.call('task_get', { taskId }));
  await assert.rejects(tools.callAsync('message_send', { commandId: 'TEST-route-refusal', to: 'bob', text: 'TEST hold' }),
    error => error instanceof TeamOwnerError && error.code === 'hold');
  assert.equal(seen.length, 19);
  assert.equal(f.commands().length, 1, 'dispatch-only checks create no additional product receipts');
});

for (const loss of ['revocation', 'generation', 'expiry'] as const) {
  test('HTTP prepared mutation cannot publish after endpoint ' + loss + ' during selected work', async t => {
    const entered = Promise.withResolvers<() => void>();
    const result = Promise.withResolvers<{ assertCurrent(): void }>();
    const settlement = Promise.withResolvers<{ confirmed: true }>();
    let calls = 0;
    const f = fixture(t, (_input, original) => {
      calls++; entered.resolve(original);
      return { result: result.promise, settlement: settlement.promise };
    });
    const endpoint = await f.endpoint(), client = await connect(t, endpoint);
    const pending = call(client, 'message_send', { commandId: 'TEST-http-late-' + loss,
      to: 'bob', text: 'TEST must remain unpublished' });
    const original = await entered.promise;
    assert.deepEqual(f.commands(), []);
    if (loss === 'revocation') endpoint.revoke();
    else if (loss === 'generation') f.current({ ...f.delivery, generation: 'TEST-new-generation' });
    else f.now(2001);
    assert.throws(original);
    result.resolve({ assertCurrent: original });
    settlement.resolve({ confirmed: true });
    const response = await pending;
    assert.equal(response.response.isError, true);
    assert.deepEqual(response.value, { error: { code: 'hold' } });
    await f.owner.settlePreparedCommands();
    assert.equal(calls, 1);
    assert.deepEqual(f.commands(), []);
    assert.deepEqual(f.alice.pendingDeliveries(), []);
  });
}

test('HTTP uses its original bound prepared method and publishes only after actual selected settlement', async t => {
  const entered = Promise.withResolvers<() => void>();
  const result = Promise.withResolvers<{ assertCurrent(): void }>();
  const settlement = Promise.withResolvers<{ confirmed: true }>();
  const f = fixture(t, (_input, original) => {
    entered.resolve(original);
    return { result: result.promise, settlement: settlement.promise };
  });
  const connection = { ...f.alice, marker: 'TEST-http-original',
    executePrepared(command: TeamCommand, context?: Parameters<NonNullable<typeof f.alice.executePrepared>>[1]) {
      assert.equal(this.marker, 'TEST-http-original');
      return f.alice.executePrepared!(command, context);
    },
    execute() { assert.fail('supplied prepared port cannot fall back'); },
  };
  const client = await connect(t, await f.endpoint('alice-session', f.delivery, connection));
  connection.executePrepared = async () => { assert.fail('endpoint must retain its bound original method'); };
  const pending = receipt(client, 'message_send', { commandId: 'TEST-http-prepared', to: 'bob', text: 'TEST exact message' });
  const original = await entered.promise;
  result.resolve({ assertCurrent: original });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(f.commands(), []);
  settlement.resolve({ confirmed: true });
  assert.equal((await pending).value.phase, 'completed');
  await f.owner.settlePreparedCommands();
  assert.equal(f.commands().length, 1);
  assert.equal(f.inbox('bob').at(-1)!.text, 'TEST exact message');
});

test('HTTP MCP preserves lossless comment, task and board continuations and captured read methods', async (t) => {
  const f = fixture(t);
  const taskId = f.human.execute({
    commandId: 'TEST-http-detail-task', operation: 'task.create',
    payload: { subject: 'HTTP paged task', owner: 'alice' },
  }).effects.taskId;
  const comment = f.alice.execute({
    commandId: 'TEST-http-detail-comment', operation: 'task.comment',
    payload: { taskId, text: '漢'.repeat(90_000) },
  });
  assert.equal(comment.phase, 'completed');
  const commentId = comment.effects.commentId;
  const smallId = f.human.execute({
    commandId: 'TEST-http-detail-small', operation: 'task.create',
    payload: { subject: 'Small original task', owner: 'alice' },
  }).effects.taskId;
  const ids = Array.from({ length: 4_800 }, (_, index) => 'TEST-http-board-' + index);
  const board = {
    teamName: f.binding.teamName, reviewers: ['alice'],
    tasks: Object.fromEntries(ids.map((id) => [id, {
      column: 'approved', movedAt: '2026-11-09T10:00:00.000Z',
    }])),
    columnOrder: { approved: ids },
  };
  const require = createRequire(import.meta.url);
  const { writeKanbanState } = require('agent-teams-controller/src/internal/kanbanStore.js') as {
    writeKanbanState(paths: Record<string, string>, teamName: string, state: unknown): void;
  };
  writeKanbanState(createTeamController(f.root, f.binding.teamName).context.paths, f.binding.teamName, board);
  const connection = {
    ...f.alice, marker: 'captured-detail-owner',
    readTaskPage(selected: string, cursor?: string) {
      assert.equal(this.marker, 'captured-detail-owner');
      return f.alice.readTaskPage(selected, cursor);
    },
    readKanbanPage(cursor?: string) {
      assert.equal(this.marker, 'captured-detail-owner');
      return f.alice.readKanbanPage(cursor);
    },
  };
  const client = await connect(t, await f.endpoint('alice-session', f.delivery, connection));
  const replaced = (): never => { throw new Error('Read method was not captured'); };
  connection.readTaskPage = replaced;
  connection.readKanbanPage = replaced;
  const beforeCommands = f.commands();
  const beforeBytes = f.taskBytes(taskId);
  assert.deepEqual((await call(client, 'task_get', { taskId: smallId.slice(0, 8) })).value,
    f.human.getTask(smallId));
  for (const [name, args, kind, expected] of [
    ['task_get', { taskId: taskId.slice(0, 8) }, 'task-detail-chunk', f.human.getTask(taskId)],
    ['task_get_comment', { taskId: taskId.slice(0, 8), commentId: commentId.slice(0, 8) },
      'task-comment-chunk', createTeamController(f.root, f.binding.teamName).taskBoard.getTaskComment(taskId, commentId)],
  ] as const) {
    const chunks: string[] = [];
    let cursor: string | null = null;
    let revision: string | undefined;
    do {
      const result = await call(client, name, { ...args, ...(cursor === null ? {} : { cursor }) });
      assert.notEqual(result.response.isError, true);
      const page = result.value as {
        kind: string; taskId: string; commentId?: string; revision: string;
        part: number; total: number; chunk: string; nextCursor: string | null;
      };
      assert.equal(page.kind, kind);
      assert.equal(page.taskId, taskId);
      if (name === 'task_get_comment') assert.equal(page.commentId, commentId);
      assert.equal(page.part, chunks.length);
      revision ??= page.revision;
      assert.equal(page.revision, revision);
      assert.ok(Buffer.byteLength(JSON.stringify(page)) < 256 * 1024);
      chunks.push(page.chunk);
      cursor = page.nextCursor;
      assert.ok(chunks.length < 32);
      if (cursor === null) assert.equal(chunks.length, page.total);
    } while (cursor);
    assert.ok(chunks.length > 1);
    assert.deepEqual(JSON.parse(chunks.join('')), expected);
  }
  const combined = { tasks: {} as Record<string, unknown>, columnOrder: [] as string[] };
  let cursor: string | null = null;
  let pages = 0;
  do {
    const result = await call(client, 'kanban_get', cursor === null ? {} : { cursor });
    assert.notEqual(result.response.isError, true);
    const page = result.value as {
      tasks: Record<string, unknown>; columnOrder: { approved?: string[] }; nextCursor: string | null;
    };
    assert.ok(Buffer.byteLength(JSON.stringify(page)) < 256 * 1024);
    Object.assign(combined.tasks, page.tasks);
    combined.columnOrder.push(...(page.columnOrder.approved ?? []));
    cursor = page.nextCursor;
    assert.ok(++pages < 32);
  } while (cursor);
  assert.ok(pages > 1);
  assert.deepEqual(combined.tasks, board.tasks);
  assert.deepEqual(combined.columnOrder, ids);
  assert.deepEqual(f.commands(), beforeCommands);
  assert.equal(f.taskBytes(taskId), beforeBytes);
});

async function post(
  endpoint: TeamMcpEndpoint,
  bearerToken = endpoint.bearerToken,
  url = endpoint.url
) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${bearerToken}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'test-read',
      method: 'tools/call',
      params: { name: 'task_list', arguments: {} },
    }),
  });
  assert.equal(response.headers.get('connection'), 'close');
  return response;
}

test('private catalog receipt requires an authenticated completed tools/list and expires with its exact endpoint binding', async (t) => {
  const f = fixture(t);
  const endpoint = await f.endpoint();
  assert.ok(endpoint.getCatalogReceipt);
  assert.equal(endpoint.getCatalogReceipt(), undefined);
  const client = await connect(t, endpoint);
  assert.equal(endpoint.getCatalogReceipt(), undefined, 'initialization is not catalog discovery');
  await call(client, 'task_list');
  assert.equal(endpoint.getCatalogReceipt(), undefined, 'a tool call is not catalog discovery');
  const response = await client.listTools();
  const receipt = endpoint.getCatalogReceipt();
  assert.ok(receipt);
  assert.deepEqual(receipt.binding, f.delivery);
  assert.deepEqual(receipt.toolNames, response.tools.map((tool) => tool.name).sort());
  assert.equal(receipt.sequence, 1);
  assert.equal(receipt.servedAtMs, 1000);
  (receipt.toolNames as string[]).splice(0);
  (receipt.binding as DeliveryBinding).generation = 'forged';
  assert.deepEqual(
    endpoint.getCatalogReceipt()?.binding,
    f.delivery,
    'returned copies cannot mutate the receipt'
  );
  assert.equal(endpoint.getCatalogReceipt()?.toolNames.length, response.tools.length);
  const denied = await fetch(endpoint.url, {
    method: 'POST',
    headers: {
      authorization: 'Bearer wrong',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 'unauthorized-list', method: 'tools/list' }),
  });
  assert.equal(denied.status, 401);
  await denied.text();
  assert.equal(endpoint.getCatalogReceipt()?.sequence, 1);
  await client.listTools();
  assert.equal(endpoint.getCatalogReceipt()?.sequence, 2);
  f.current({ ...f.delivery, generation: 'new-generation' });
  assert.equal(endpoint.getCatalogReceipt(), undefined);
  f.current(f.delivery);
  f.now(2000);
  assert.equal(endpoint.getCatalogReceipt(), undefined);
  f.now(1000);
  endpoint.revoke();
  assert.equal(endpoint.getCatalogReceipt(), undefined);
  await endpoint.close();
  assert.equal(endpoint.getCatalogReceipt(), undefined);
  assert.deepEqual(f.commands(), [], 'catalog observations do not create business commands');
});

test('HTTP catalog retains optional original ports, bound receivers and current grants across async dispatch', async (t) => {
  const f = fixture(t);
  const seen: string[] = [];
  async function record(operation: string) {
    await Promise.resolve();
    f.alice.readRoster();
    seen.push(operation);
    return { original: operation };
  }
  const workSync = {
    marker: 'original-sync',
    async status(_commandId: string, input: { forceNudge?: boolean }) {
      assert.equal(this.marker, 'original-sync');
      assert.equal(input.forceNudge, true);
      return record('status');
    },
    async report(
      _commandId: string,
      input: Parameters<NonNullable<TeamMcpConnection['workSync']>['report']>[1]
    ) {
      assert.equal(this.marker, 'original-sync');
      assert.equal(input.state, 'caught_up');
      return record('report');
    },
  };
  const creation = {
    marker: 'original-create',
    async invoke(operation: 'create' | 'lookup', _raw: unknown) {
      assert.equal(this.marker, 'original-create');
      return record(`creation-${operation}`);
    },
  };
  const actions = {
    marker: 'original-actions',
    async invoke(
      operation: 'prepare' | 'execute' | 'read' | 'lookup' | 'retry',
      _commandId: string,
      _raw: unknown
    ) {
      assert.equal(this.marker, 'original-actions');
      return record(`action-${operation}`);
    },
  };
  const reads = {
    ...f.alice.readQueries!,
    marker: 'original-reads',
    async memberBriefing(input: { includeActiveProcesses?: boolean }) {
      assert.equal(this.marker, 'original-reads');
      assert.equal(input.includeActiveProcesses, true);
      await record('briefing');
      return 'original briefing';
    },
  };
  const connection = {
    ...f.alice,
    readQueries: reads,
    workSync,
    nativeMemberCreation: creation,
    nativeMemberActions: actions,
  };
  const client = await connect(t, await f.endpoint('alice-session', f.delivery, connection));
  const replaced = async () => {
    throw new Error('later caller mutation must not replace captured methods');
  };
  workSync.status = replaced;
  workSync.report = replaced;
  creation.invoke = replaced;
  actions.invoke = replaced;
  reads.memberBriefing = replaced;
  const listed = new Set((await client.listTools()).tools.map((tool) => tool.name));
  for (const name of [
    'team_member_create',
    'team_member_create_lookup',
    'team_member_action_prepare',
    'team_member_action_execute',
    'team_member_actions_read',
    'team_member_action_lookup',
    'team_member_retry',
    'member_work_sync_status',
    'member_work_sync_report',
    'member_briefing',
  ])
    assert.ok(listed.has(name), name);
  const calls: [string, Record<string, unknown>, unknown][] = [
    [
      'team_member_create_lookup',
      {
        commandId: 'TEST-create-lookup',
        expectedRosterRevision: 'a'.repeat(64),
        member: { name: 'new-member', providerId: 'anthropic' },
      },
      { original: 'creation-lookup' },
    ],
    [
      'team_member_actions_read',
      { commandId: 'TEST-actions-read', launchId: 'TEST-run', memberId: 'alice-id' },
      { original: 'action-read' },
    ],
    [
      'member_work_sync_status',
      { commandId: 'TEST-status', forceNudge: true },
      { original: 'status' },
    ],
    [
      'member_work_sync_report',
      {
        commandId: 'TEST-report',
        state: 'caught_up',
        agendaFingerprint: 'TEST-agenda',
        reportToken: 'TEST-token',
      },
      { original: 'report' },
    ],
    ['member_briefing', {}, 'original briefing'],
  ];
  for (const [name, args, expected] of calls) {
    const result = await call(client, name, args);
    assert.notEqual(result.response.isError, true);
    assert.deepEqual(result.value, expected);
  }
  assert.equal(seen.length, 5);
  f.human.revoke('alice-session');
  for (const [name, args] of calls) {
    const result = await call(client, name, args);
    assert.equal(result.response.isError, true);
    assert.deepEqual(result.value, { error: { code: 'forbidden' } });
  }
  assert.equal(seen.length, 5);
  f.current({ ...f.delivery, generation: '2' });
  await assert.rejects(client.listTools());
  assert.deepEqual(f.commands(), []);
});

test('real HTTP MCP mutations share the real Team receipt/files; reads create no command ledger entries', async (t) => {
  const f = fixture(t);
  const endpoint = await f.endpoint();
  const client = await connect(t, endpoint);
  const listed = await client.listTools();
  assert.ok(listed.tools.some((tool) => tool.name === 'task_create'));
  assert.ok(listed.tools.some((tool) => tool.name === 'command_lookup'));
  const args = { commandId: 'stable-create', subject: 'Task via actual MCP', owner: 'alice' };
  const first = await receipt(client, 'task_create', args);
  assert.equal(first.value.phase, 'completed');
  assert.equal(first.value.principalId, 'alice-session');
  const taskId = first.value.effects.taskId;
  const before = f.taskBytes(taskId);
  assert.deepEqual((await receipt(client, 'task_create', args)).value, first.value);
  assert.equal(f.taskBytes(taskId), before);
  assert.equal(f.human.listTasks().length, 1);
  const conflict = await call(client, 'task_create', {
    ...args,
    subject: 'Changed intent must conflict',
  });
  assert.equal(conflict.response.isError, true);
  assert.deepEqual(conflict.value, { error: { code: 'conflict' } });
  assert.equal(f.taskBytes(taskId), before);
  const commandsBeforeRead = f.commands();
  assert.deepEqual(
    (await call(client, 'command_lookup', { commandId: 'stable-create' })).value,
    first.value
  );
  assert.equal(
    (await call(client, 'command_lookup', { commandId: 'never-dispatched' })).value,
    null
  );
  assert.equal(((await call(client, 'task_get', { taskId })).value as { id: string }).id, taskId);
  assert.equal(((await call(client, 'task_list')).value as unknown[]).length, 1);
  assert.deepEqual(f.commands(), commandsBeforeRead);
  const second = await receipt(client, 'task_create', { ...args, commandId: 'independent-intent' });
  assert.notEqual(second.value.effects.taskId, taskId);
  assert.equal(
    f.human.listTasks().length,
    2,
    'same text with distinct stable IDs is not deduplicated'
  );
  assert.ok(!JSON.stringify(client.getServerVersion()).includes(endpoint.bearerToken));
  assert.ok(!client.getInstructions()?.includes(endpoint.bearerToken));
});

test('oversized native mutation and lookup return the same bounded acknowledgement without replay', async (t) => {
  const f = fixture(t);
  const client = await connect(t, await f.endpoint());
  const created = await receipt(client, 'task_create', {
    commandId: 'TEST-large-ack-create',
    subject: 'History for bounded MCP receipt',
    owner: 'alice',
  });
  const taskId = created.value.effects.taskId;
  for (let index = 0; index < 55; index++)
    f.human.execute({
      commandId: 'TEST-large-ack-comment-' + index,
      operation: 'task.comment',
      payload: { taskId, text: 'history-' + index + '-' + 'x'.repeat(6000) },
    });
  const args = { commandId: 'TEST-large-ack-update', taskId, subject: 'Updated history task' };
  const updated = await receipt(client, 'task_update', args);
  assert.equal(updated.value.phase, 'completed');
  assert.notEqual(updated.response.isError, true);
  assert.equal((updated.value as unknown as { resultOmitted?: boolean }).resultOmitted, true);
  assert.ok(Buffer.byteLength(JSON.stringify(updated.value)) < 256 * 1024);
  const persisted = f.alice.lookup(args.commandId);
  assert.ok(persisted);
  // Effect IDs are command-scoped, not aliases of the updated task ID.
  assert.equal(updated.value.effects.taskId, persisted.effects.taskId);
  assert.ok(Buffer.byteLength(JSON.stringify(persisted)) > 256 * 1024);
  const before = f.taskBytes(taskId);
  assert.deepEqual((await receipt(client, 'task_update', args)).value, updated.value);
  assert.deepEqual(
    (await call(client, 'command_lookup', { commandId: args.commandId })).value,
    updated.value
  );
  assert.equal(f.taskBytes(taskId), before, 'replay and lookup must not change saved task');
});

test('captured actor drives lifecycle/comment/assignment; wrong actor cannot start another member task', async (t) => {
  const f = fixture(t);
  const alice = await connect(t, await f.endpoint());
  const created = await receipt(alice, 'task_create', {
    commandId: 'life-create',
    subject: 'Owner-scoped lifecycle',
    owner: 'alice',
  });
  const taskId = created.value.effects.taskId;
  const bobBinding = { ...f.delivery, memberId: 'bob-id' };
  f.current(bobBinding);
  const bob = await connect(t, await f.endpoint('bob-session', bobBinding));
  const before = f.taskBytes(taskId);
  const wrongActor = await receipt(bob, 'task_start', { commandId: 'bob-wrong-start', taskId });
  assert.equal(wrongActor.response.isError, true);
  assert.equal(wrongActor.value.phase, 'rejected');
  assert.equal(f.taskBytes(taskId), before);
  f.current(f.delivery);
  assert.equal(
    (await receipt(alice, 'task_start', { commandId: 'alice-start', taskId })).value.phase,
    'completed'
  );
  const comment = {
    commandId: 'alice-comment',
    taskId,
    text: 'Actual comment with reference',
    taskRefs: [{ taskId, displayId: '1234abcd', teamName: f.binding.teamName }],
  };
  await receipt(alice, 'task_add_comment', comment);
  await receipt(alice, 'task_add_comment', comment);
  const taskAfter = f.human.getTask(taskId);
  assert.equal((taskAfter.comments as unknown[]).length, 1);
  assert.equal((taskAfter.comments as { author: string }[])[0]?.author, 'alice');
  assert.equal(
    (await receipt(alice, 'task_complete', { commandId: 'alice-complete', taskId })).value.phase,
    'completed'
  );
  await receipt(alice, 'task_update', { commandId: 'alice-update', taskId, description: '' });
  await receipt(alice, 'task_set_owner', { commandId: 'alice-handoff', taskId, owner: 'bob' });
  assert.equal(f.human.getTask(taskId).owner, 'bob');
});

test('message_send persists authenticated sender and exact IDs once; native delivery remains pending', async (t) => {
  const f = fixture(t);
  const client = await connect(t, await f.endpoint());
  const message = { commandId: 'to-bob', to: 'bob', text: 'Persisted for Bob' };
  const sent = await receipt(client, 'message_send', message);
  assert.equal(sent.value.phase, 'completed');
  await receipt(client, 'message_send', message);
  const delivered = f.inbox('bob').filter((row) => row.messageId === sent.value.effects.messageId);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0]?.from, 'alice');
  assert.equal(f.alice.pendingDeliveries().length, 1);
  assert.equal(f.alice.pendingDeliveries()[0]?.phase, 'pending');
  const reply = await receipt(client, 'message_send', {
    commandId: 'reply-human',
    to: 'user',
    text: 'Visible reply',
  });
  assert.equal(reply.value.phase, 'completed');
  assert.equal(f.inbox('user')[0]?.from, 'alice');
  assert.equal(f.alice.pendingDeliveries().length, 1, 'human inbox does not create a native input');
});

test('strict schemas reject authority overrides, missing command IDs and unsupported aliases before effects', async (t) => {
  const f = fixture(t);
  const client = await connect(t, await f.endpoint());
  for (const key of [
    'teamName',
    'claudeDir',
    'from',
    'actor',
    'backendId',
    'teamId',
    'runId',
    'memberId',
    'generation',
    'principalId',
    'controlUrl',
  ]) {
    const attempted = await call(client, 'task_create', {
      commandId: `forged-${key}`,
      subject: 'must not appear in errors',
      [key]: '/private/SECRET-path',
    });
    assert.equal(attempted.response.isError, true);
    assert.deepEqual(attempted.value, { error: { code: 'invalid' } });
  }
  assert.deepEqual((await call(client, 'task_create', { subject: 'No identity' })).value, {
    error: { code: 'invalid' },
  });
  assert.deepEqual((await call(client, 'review_approve', { commandId: 'missing-task' })).value, {
    error: { code: 'invalid' },
  });
  assert.deepEqual(
    (await call(client, 'TaskList')).value,
    { error: { code: 'unsupported' } },
    'native task namespace has no equivalent product inventory alias'
  );
  assert.equal(f.human.listTasks().length, 0);
  assert.deepEqual(f.commands(), []);
  assert.equal(Object.keys(TEAM_MCP_CATALOG_DISPOSITION).length, 11);
  assert.equal(
    TEAM_MCP_CATALOG_DISPOSITION.groupChat,
    'bound-catalog-create-send-reaction-original-lookup'
  );
  assert.equal(TEAM_MCP_CATALOG_DISPOSITION.lead, 'canonical-bound-operational-briefing');
  assert.equal(TEAM_MCP_CATALOG_DISPOSITION.runtime, 'pending-private-runtime-callback');
  assert.equal(TEAM_MCP_CATALOG_DISPOSITION.workSync, 'pending-host-handler');
  assert.equal(TEAM_MCP_CATALOG_DISPOSITION.process, 'register-list-metadata-stop-unregister');
  assert.equal(
    TEAM_MCP_CATALOG_DISPOSITION.crossTeam,
    'captured-host-source-first-send-list-outbox-lookup'
  );
  assert.equal(
    TEAM_MCP_CATALOG_DISPOSITION.team,
    'partial-bound-read-create-list-pending-owner-ports'
  );
  assert.equal(
    TEAM_MCP_CATALOG_DISPOSITION.kanban,
    'partial-bound-state-reviewers-repair-mutations-pending'
  );
});

test('actual MCP HTTP authentication rejects wrong/missing bearer and cross-endpoint capabilities', async (t) => {
  const f = fixture(t);
  const a = await f.endpoint();
  const b = await f.endpoint();
  await connect(t, a);
  const denied = new Client({ name: 'TEST-wrong-bearer', version: '1' });
  t.after(() => denied.close());
  await assert.rejects(
    denied.connect(
      new StreamableHTTPClientTransport(new URL(a.url), {
        requestInit: { headers: { authorization: 'Bearer incorrect' } },
      }) as Transport
    )
  );
  for (const token of ['', 'incorrect', b.bearerToken]) {
    const response = await post(a, token);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: { code: 'forbidden' } });
  }
  const health = await fetch(new URL('/health', a.url));
  assert.equal(health.status, 404, 'localhost/health is not authorization');
  assert.equal(
    (await post(a, a.bearerToken, new URL('/mcp/guessed-route', a.url).href)).status,
    404
  );
  assert.equal(f.alice.listTasks().length, 0, 'Team read grant still exists independently');
  assert.deepEqual(f.commands(), []);
});

test('run/member/generation/backend scope, expiry and endpoint revocation are independent of Team grants', async (t) => {
  const f = fixture(t);
  const endpoint = await f.endpoint();
  const client = await connect(t, endpoint);
  for (const key of [
    'backendId',
    'teamId',
    'teamName',
    'runId',
    'memberId',
    'generation',
  ] as const) {
    f.current({ ...f.delivery, [key]: 'different-current-binding' });
    await assert.rejects(client.callTool({ name: 'task_list', arguments: {} }));
    assert.equal((await post(endpoint)).status, 401, key);
    assert.equal(f.alice.listTasks().length, 0);
  }
  f.current(f.delivery);
  f.now(2000);
  assert.equal((await post(endpoint)).status, 401, 'expiry is enforced without Team revocation');
  f.now(1000);
  assert.equal((await post(endpoint)).status, 200);
  endpoint.revoke();
  assert.equal((await post(endpoint)).status, 401);
  assert.equal(f.alice.listTasks().length, 0);
  await endpoint.close();
  await endpoint.close();
  await assert.rejects(post(endpoint));
});

test('revoked current Team grants deny completed replay/lookup/read/new intent on the same authenticated HTTP capability', async (t) => {
  const f = fixture(t);
  const client = await connect(t, await f.endpoint());
  const args = { commandId: 'before-revoke', subject: 'Protected result', owner: 'alice' };
  const created = await receipt(client, 'task_create', args);
  const before = f.taskBytes(created.value.effects.taskId);
  f.human.revoke('alice-session');
  for (const [tool, payload] of [
    ['task_create', args],
    ['task_create', { ...args, commandId: 'after-revoke' }],
    ['command_lookup', { commandId: args.commandId }],
    ['task_list', {}],
  ] as const) {
    const denied = await call(client, tool, payload);
    assert.equal(denied.response.isError, true);
    assert.deepEqual(denied.value, { error: { code: 'forbidden' } });
  }
  assert.equal(f.taskBytes(created.value.effects.taskId), before);
  assert.equal(f.commands().length, 1);
});

test('generation is checked again at tool dispatch after authenticated request/body admission', async (t) => {
  const f = fixture(t);
  let checks = 0;
  const endpoint = await startTeamMcpEndpoint({
    connection: f.alice,
    binding: f.delivery,
    expiresAtMs: Date.now() + 60_000,
    isCurrentBinding: () => ++checks < 3,
  });
  t.after(() => endpoint.close());
  // Request authentication and parsed-body admission still succeed. Generation
  // changes before the actual SDK tool handler gets to its owner use case. Use
  // one POST so background SDK GET/initialized requests cannot advance the clock.
  const response = await fetch(endpoint.url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${endpoint.bearerToken}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'generation-race',
      method: 'tools/call',
      params: {
        name: 'task_create',
        arguments: {
          commandId: 'stale-at-tool-dispatch',
          subject: 'Must not mutate after generation changes',
        },
      },
    }),
  });
  assert.equal(response.status, 200);
  const denied = (await response.json()) as {
    result: { isError: boolean; structuredContent: unknown };
  };
  assert.equal(denied.result.isError, true);
  assert.deepEqual(denied.result.structuredContent, { error: { code: 'forbidden' } });
  assert.equal(f.alice.listTasks().length, 0);
  assert.deepEqual(f.commands(), []);
});

test('unexpected owner errors are redacted and request bytes are bounded before SDK parsing', async (t) => {
  const f = fixture(t);
  const connection = {
    ...f.alice,
    execute: () => {
      throw new Error('SECRET-provider-token /private/credentials actual raw payload');
    },
  };
  const endpoint = await f.endpoint('alice-session', f.delivery, connection);
  const client = await connect(t, endpoint);
  const result = await call(client, 'task_create', {
    commandId: 'failed',
    subject: 'No raw exception',
  });
  assert.equal(result.response.isError, true);
  assert.deepEqual(result.value, { error: { code: 'internal' } });
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: 'bounded-read',
    method: 'tools/call',
    params: { name: 'task_list', arguments: {} },
  }).padEnd(64 * 1024, ' ');
  const options = {
    method: 'POST',
    headers: {
      authorization: `Bearer ${endpoint.bearerToken}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
  };
  const atLimit = await fetch(endpoint.url, { ...options, body });
  assert.equal(atLimit.status, 200);
  await atLimit.arrayBuffer();
  const response = await fetch(endpoint.url, { ...options, body: body + ' ' });
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: { code: 'request-limit' } });
  assert.deepEqual(f.commands(), []);
});
