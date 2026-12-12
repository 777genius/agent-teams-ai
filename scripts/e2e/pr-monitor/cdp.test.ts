import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { test, type TestContext } from 'node:test';
import { Script } from 'node:vm';

import { connectFixtureCdp, requestFixtureAppQuit } from './cdp.ts';

import type { AddressInfo } from 'node:net';

interface FixtureSocket {
  on(event: 'message', listener: (raw: Buffer) => void): void;
  send(data: string): void;
  close(): void;
}

interface FixtureServer {
  once(event: 'listening', listener: () => void): void;
  address(): AddressInfo | string | null;
  on(event: 'connection', listener: (socket: FixtureSocket) => void): void;
  close(callback: (error?: Error) => void): void;
}

// The existing CDP transport uses this installed JavaScript dependency without declarations.
const websocket: unknown = createRequire(import.meta.url)('ws');
assert(websocket && (typeof websocket === 'object' || typeof websocket === 'function'));
const serverFactory: unknown = Reflect.get(websocket, 'WebSocketServer');
assert(typeof serverFactory === 'function');
const WebSocketServer = serverFactory as new (options: {
  host: string;
  port: number;
}) => FixtureServer;

for (const mode of [
  'reply',
  'close-before-reply',
  'context-closed',
  'application-error',
  'timeout',
]) {
  test('native quit uses the real CDP transport: ' + mode, { timeout: 5000 }, async () => {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    assert(address && typeof address !== 'string');
    const messages: { method: string; params: { expression: string } }[] = [];
    server.on('connection', (socket) => {
      socket.on('message', (raw) => {
        const message = JSON.parse(raw.toString()) as {
          id: number;
          method: string;
          params: { expression: string };
        };
        messages.push(message);
        if (mode === 'close-before-reply') socket.close();
        else if (mode === 'context-closed')
          socket.send(
            JSON.stringify({
              id: message.id,
              error: { message: 'Execution context was destroyed.' },
            })
          );
        else if (mode === 'timeout')
          socket.send(
            JSON.stringify({
              id: message.id,
              error: { message: 'CDP command timed out: Runtime.evaluate' },
            })
          );
        else
          socket.send(
            JSON.stringify({
              id: message.id,
              result:
                mode === 'application-error'
                  ? { exceptionDetails: { exception: { description: 'TEST native quit refused' } } }
                  : { result: { type: 'undefined' } },
            })
          );
      });
    });
    const client = await connectFixtureCdp(`ws://127.0.0.1:${address.port}`);
    try {
      if (mode === 'application-error' || mode === 'timeout')
        await assert.rejects(requestFixtureAppQuit(client), /TEST native quit refused|timed out/);
      else
        assert.equal(
          await requestFixtureAppQuit(client),
          mode === 'reply' ? 'acknowledged' : 'target-closed-before-reply'
        );
      assert.equal(messages.length, 1);
      assert.equal(messages[0]?.method, 'Runtime.evaluate');
      assert.equal(messages[0]?.params.expression, 'window.electronAPI.windowControls.close()');
    } finally {
      await client.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

interface TimedClient {
  evaluate(expression: string, timeoutMs?: number): Promise<unknown>;
  send(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  pending: Map<number, unknown>;
}
type WireRequest = { id: number; method: string; params: { expression?: string } };
type BridgeProbe = (client: TimedClient, deadline: number) => Promise<boolean>;
const transport = await import(new URL('../comment-notification/cdp.mjs', import.meta.url).href) as {
  CdpClient: new (socket: EventEmitter & { send(data: string): void }) => TimedClient;
  isCdpCommandTimeout(error: unknown, client: TimedClient, method: string): boolean;
};
const history = stripTypeScriptTypes(readFileSync(
  new URL('../project-scoped-team-history-desktop.ts', import.meta.url), 'utf8'), { mode: 'strip' });
// Execute the actual private wait and observation bodies without importing the app launcher.
const bridgeExpressionDeclaration = history.match(/^const rendererBridgeExpression =[\s\S]*?;$/m);
assert.ok(bridgeExpressionDeclaration, 'fixed renderer bridge expression');
const declarations = bridgeExpressionDeclaration[0] + '\n' + [
  'readRendererBridgeResult', 'noteStage', 'observeEvaluations', 'failureDiagnostics', 'observeRendererBridge', 'waitFor',
].map(name => {
  const found = history.match(new RegExp(`^(?:async )?function ${name}\\b[\\s\\S]*?^}`, 'm'));
  assert.ok(found, 'original history declaration: ' + name); return found[0];
}).join('\n');
const readyBridge = { teams: true, store: true, storeObserved: true, ready: true };
const missingStore = { teams: true, store: false, storeObserved: true, ready: false };
const reply = (socket: EventEmitter, request: WireRequest, error?: string, value = readyBridge) => socket.emit('message',
  JSON.stringify({ id: request.id, ...(error ? { error: { message: error } }
    : { result: { result: { type: 'object', value } } }) }));
const turn = () => new Promise<void>(resolve => setImmediate(resolve));

function bridgeFixture(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const calls: { client: TimedClient; request: WireRequest; budget?: number }[] = [];
  const pauses: number[] = [];
  let onSend = (_socket: EventEmitter, _request: WireRequest, _client: TimedClient): void => {};
  const context = { assert, Date, isCdpCommandTimeout: transport.isCdpCommandTimeout,
    observedConnectionCount: 0,
    importOutput: [] as string[], importOutputBytes: 0, importOutputOverflow: false,
    cdp: null as TimedClient | null, lastReconnectMs: 0, lastEvaluation: null, diagnosticOperations: [],
    lastCompletedRendererBridge: null, diagnosticStage: { label: 'startup', startedAtMs: Date.now() },
    pause: async (ms: number) => { pauses.push(ms); t.mock.timers.tick(ms); },
    reconnectRenderer: async () => false };
  const actual = new Script(declarations + '\n({ waitFor, observeRendererBridge, observeEvaluations, ' +
    'rendererBridgeExpression, failureDiagnostics, noteStage })')
    .runInNewContext(context) as {
      waitFor(expression: string, label: string, timeoutMs: number, probe?: BridgeProbe): Promise<void>;
      observeRendererBridge: BridgeProbe; observeEvaluations(client: TimedClient): TimedClient;
      rendererBridgeExpression: string; noteStage(label: 'native-history' | 'schedules'): void;
      failureDiagnostics(): {
        operation: Record<string, unknown> | null;
        lastCompletedRendererBridge: Record<string, boolean | number> | null;
      };
    };
  const client = () => {
    let budget: number | undefined;
    const socket = Object.assign(new EventEmitter(), { send(data: string) {
      const request = JSON.parse(data) as WireRequest;
      calls.push({ client: value, request, budget }); onSend(socket, request, value);
    } });
    const value = new transport.CdpClient(socket), send = value.send.bind(value);
    value.send = (...args) => { budget = args[2]; return send(...args); };
    return actual.observeEvaluations(value);
  };
  context.cdp = client();
  return { ...actual, context, calls, pauses, client,
    onSend(handler: typeof onSend) { onSend = handler; },
    wait: (budget = 60_000) => actual.waitFor('unused by fixed probe', 'renderer bridge', budget,
      actual.observeRendererBridge) };
}

test('first bridge local timer remains pending, forwards remaining budget and ignores late reply', async t => {
  const f = bridgeFixture(t); let reconnects = 0;
  f.context.reconnectRenderer = async () => { reconnects++; return false; };
  let first!: [EventEmitter, WireRequest];
  f.onSend((socket, request) => { if (f.calls.length === 1) first = [socket, request]; else reply(socket, request); });
  const pending = f.wait(); t.mock.timers.tick(30_000); await pending;
  assert.equal(reconnects, 0); assert.deepEqual(f.calls.map(c => c.budget), [30_000, 29_925]);
  assert.ok(f.calls.every(c => c.client === f.context.cdp && c.request.method === 'Runtime.evaluate'));
  assert.ok(f.calls.every(c => c.request.params.expression === f.rendererBridgeExpression));
  assert.equal(f.context.cdp!.pending.size, 0); reply(...first); assert.equal(f.context.cdp!.pending.size, 0);
});

test('permanent bridge timeout stops at the original cutoff and never sends without remaining time', async t => {
  const f = bridgeFixture(t), failure = assert.rejects(f.wait(), /Timed out: renderer bridge/);
  t.mock.timers.tick(30_000); await turn(); t.mock.timers.tick(29_925); await failure;
  assert.equal(Date.now(), 61_000); assert.deepEqual(f.calls.map(c => c.budget), [30_000, 29_925]);
  assert.equal(await f.observeRendererBridge(f.context.cdp!, Date.now()), false);
  assert.equal(f.calls.length, 2); assert.deepEqual(f.pauses, [75]);
});

test('readiness at the cutoff is not accepted and the last passive pause is clamped', async t => {
  const f = bridgeFixture(t); let original!: [EventEmitter, WireRequest];
  f.onSend((socket, request) => { original = [socket, request]; });
  const failure = assert.rejects(f.wait(20), /Timed out: renderer bridge/);
  t.mock.timers.setTime(1020); reply(...original); await failure;
  assert.equal(f.calls.length, 1); assert.deepEqual(f.pauses, []);
  f.onSend((socket, request) => reply(socket, request, undefined, missingStore));
  await assert.rejects(f.wait(20), /Timed out: renderer bridge/);
  assert.deepEqual(f.pauses, [20]); assert.equal(Date.now(), 1040);
});

test('same-text wire error is fatal instead of being mistaken for the local timer', async t => {
  const f = bridgeFixture(t); f.onSend((socket, request) => reply(socket, request,
    'CDP command timed out: Runtime.evaluate'));
  await assert.rejects(f.wait(), /CDP command timed out: Runtime.evaluate/);
  assert.equal(f.calls.length, 1); assert.deepEqual(f.pauses, []);
});

for (const foreign of ['client', 'method'] as const) {
  test('bridge retains exact timer ownership: wrong ' + foreign, async t => {
    const f = bridgeFixture(t), original = f.context.cdp!, other = f.client();
    const method = foreign === 'method' ? 'Page.captureScreenshot' : 'Runtime.evaluate';
    const timed = original.send(method, {}, 1).catch((error: unknown) => error);
    t.mock.timers.tick(1); const error = await timed;
    assert.equal(transport.isCdpCommandTimeout(error, original, method), true);
    const selected = foreign === 'client' ? other : original;
    selected.evaluate = async () => { throw error; };
    await assert.rejects(f.observeRendererBridge(selected, Date.now() + 1000), value => value === error);
    assert.equal(original.pending.size, 0);
  });
}

test('known close and context replacement recover on the current client without refreshing cutoff', async t => {
  const f = bridgeFixture(t), first = f.context.cdp!, next = f.client(); let reconnects = 0;
  f.context.reconnectRenderer = async () => {
    reconnects++; t.mock.timers.tick(700); f.context.cdp = next; return true;
  };
  f.onSend((socket, request, client) => {
    if (client === first) socket.emit('close');
    else reply(socket, request, f.calls.length === 2 ? 'Execution context was destroyed.' : undefined);
  });
  await f.wait(30_000);
  assert.equal(reconnects, 1); assert.deepEqual(f.calls.map(c => c.client), [first, next, next]);
  assert.deepEqual(f.calls.map(c => c.budget), [30_000, 29_225, 29_150]);
  assert.equal(f.context.lastReconnectMs, 1000); assert.deepEqual(f.pauses, [75, 75]);
});

test('generic startup IPC still propagates its original local command timeout without retry', async t => {
  const f = bridgeFixture(t), original = f.context.cdp!;
  const failure = assert.rejects(f.waitFor('window.electronAPI.startup.getStatus()', 'app startup', 60_000),
    error => transport.isCdpCommandTimeout(error, original, 'Runtime.evaluate'));
  t.mock.timers.tick(30_000); await failure;
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0]!.budget, undefined); assert.deepEqual(f.pauses, []);
});

test('native Quit still rejects its actual local timer after exactly one call', async t => {
  const f = bridgeFixture(t), original = f.context.cdp!;
  const failure = assert.rejects(requestFixtureAppQuit(original),
    error => transport.isCdpCommandTimeout(error, original, 'Runtime.evaluate'));
  t.mock.timers.tick(30_000); await failure;
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]!.request.params.expression, 'window.electronAPI.windowControls.close()');
});

test('only the initial bridge call opts in and existing platform startup budgets remain unchanged', async () => {
  const start = history.indexOf('const rendererStartupBudgetMs ='), end = history.indexOf('const beforeIndex =', start);
  assert.ok(start >= 0 && end > start);
  for (const platform of ['linux', 'darwin', 'win32']) {
    const calls: unknown[][] = [], probe = () => {};
    await new Script('(async () => {' + history.slice(start, end) + '})()').runInNewContext({
      process: { platform }, observeRendererBridge: probe, waitFor: async (...args: unknown[]) => { calls.push(args); } });
    assert.equal(calls.length, 2); assert.equal(calls[0]![3], probe); assert.equal(calls[1]!.length, 3);
    assert.equal(calls[0]![0], 'window.electronAPI?.teams && window.__agentTeamsDevStore');
    assert.ok(calls.every(call => call[2] === (platform === 'linux' ? 60_000 : 180_000)));
  }
});


test('bridge projection preserves the original awaited conjunction and short-circuit property reads', async t => {
  const f = bridgeFixture(t);
  const original = '(async () => Boolean(await (window.electronAPI?.teams && window.__agentTeamsDevStore)))()';
  for (const sample of [
    { teams: undefined, store: true }, { teams: null, store: true }, { teams: false, store: true },
    { teams: 0, store: true }, { teams: '', store: true }, { teams: {}, store: undefined },
    { teams: {}, store: false }, { teams: {}, store: 0 }, { teams: {}, store: '' },
    { teams: {}, store: { privateValue: 'never serialize this' } },
    { teams: Promise.resolve(false), store: true },
    { teams: true, store: Promise.resolve(false) }, { teams: true, store: Promise.resolve(true) },
  ]) {
    const execute = async (expression: string) => {
      const reads: string[] = [];
      const window = {
        get electronAPI() { reads.push('api'); return {
          get teams() { reads.push('teams'); return sample.teams; },
        }; },
        get __agentTeamsDevStore() {
          reads.push('store'); assert.ok(sample.teams, 'right operand must be short-circuited'); return sample.store;
        },
      };
      const context = { window, get Boolean() {
        reads.push('boolean-lookup'); return (value: unknown) => { reads.push('boolean-call'); return Boolean(value); };
      } };
      return { value: await new Script(expression).runInNewContext(context) as unknown, reads };
    };
    const before = await execute(original), after = await execute(f.rendererBridgeExpression);
    assert.deepEqual(after.reads, before.reads);
    assert.deepEqual(JSON.parse(JSON.stringify(after.value)), {
      teams: !!sample.teams, store: !!(sample.teams && sample.store), storeObserved: !!sample.teams, ready: before.value,
    });
  }
});

test('completed finite bridge flags survive the next pending timeout and ignore its late reply', async t => {
  const f = bridgeFixture(t); let pending!: [EventEmitter, WireRequest];
  f.onSend((socket, request) => {
    if (f.calls.length === 1) reply(socket, request, undefined, missingStore);
    else pending = [socket, request];
  });
  const failure = assert.rejects(f.wait(100), /Timed out: renderer bridge/);
  await turn();
  const completed = { ...missingStore, connectionOrdinal: 1, attemptNumber: 1, startedAtMs: 1000, finishedAtMs: 1000 };
  assert.equal(f.failureDiagnostics().operation?.outcome, 'pending');
  assert.equal(f.failureDiagnostics().operation?.attemptNumber, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(f.failureDiagnostics().lastCompletedRendererBridge)), completed);
  assert.deepEqual(f.calls.map(c => c.budget), [100, 25]);
  t.mock.timers.tick(25); await failure;
  assert.equal(f.failureDiagnostics().operation?.outcome, 'rejected');
  reply(...pending); await turn();
  assert.deepEqual(JSON.parse(JSON.stringify(f.failureDiagnostics().lastCompletedRendererBridge)), completed);
  assert.equal(f.calls.length, 2); assert.equal(f.context.cdp!.pending.size, 0);
  assert.equal(Date.now(), 1100); assert.deepEqual(f.pauses, [75]);
});

test('retained bridge observation keeps its original connection and is cleared at the next stage', async t => {
  const f = bridgeFixture(t), original = f.context.cdp!, next = f.client(); let reconnects = 0;
  f.context.reconnectRenderer = async () => {
    reconnects++; t.mock.timers.tick(10); f.context.cdp = next; return true;
  };
  f.onSend((socket, request) => {
    if (f.calls.length === 1) reply(socket, request, undefined, missingStore);
    else if (f.calls.length === 2) socket.emit('close');
  });
  const failure = assert.rejects(f.wait(200), /Timed out: renderer bridge/);
  await turn();
  const observation = f.failureDiagnostics().lastCompletedRendererBridge;
  assert.equal(f.failureDiagnostics().operation?.connectionOrdinal, 2);
  assert.equal(f.failureDiagnostics().operation?.attemptNumber, 1);
  assert.equal(observation?.connectionOrdinal, 1); assert.equal(observation?.attemptNumber, 1);
  assert.equal(observation?.startedAtMs, 1000); assert.equal(observation?.finishedAtMs, 1000);
  t.mock.timers.tick(40); await failure;
  assert.equal(reconnects, 1); assert.deepEqual(f.calls.map(c => c.client), [original, original, next]);
  assert.deepEqual(f.calls.map(c => c.budget), [200, 125, 40]);
  assert.equal(Date.now(), 1200); assert.deepEqual(f.pauses, [75, 75]);
  f.noteStage('native-history');
  assert.equal(f.failureDiagnostics().operation, null);
  assert.equal(f.failureDiagnostics().lastCompletedRendererBridge, null);
});

test('entering schedules clears prior bridge and stream observations together', async t => {
  const f = bridgeFixture(t);
  f.onSend((socket, request) => reply(socket, request, undefined, missingStore));
  assert.equal(await f.observeRendererBridge(f.context.cdp!, Date.now() + 1000), false);
  assert.notEqual(f.failureDiagnostics().operation, null);
  assert.notEqual(f.failureDiagnostics().lastCompletedRendererBridge, null);
  f.context.importOutput.push('TEST-prior-stage');
  f.context.importOutputBytes = 16;
  f.context.importOutputOverflow = true;
  f.noteStage('schedules');
  assert.equal(f.failureDiagnostics().operation, null);
  assert.equal(f.failureDiagnostics().lastCompletedRendererBridge, null);
  assert.deepEqual(f.context.importOutput, []);
  assert.equal(f.context.importOutputBytes, 0);
  assert.equal(f.context.importOutputOverflow, false);
  assert.equal(f.context.diagnosticStage.label, 'schedules');
  assert.equal(f.context.diagnosticStage.startedAtMs, Date.now());
});
