import { randomUUID } from 'node:crypto';
import { retainTestSyncSpan, noteTestSync, testWithRpcScope } from './diagnostics/testSyncSpanRing.js';

import {
  HOST_PROTOCOL_VERSION,
  hostMethodFrameLimit,
  resolveHostProfileLimits,
} from './contracts.js';
import { BoundedLineDecoder } from './framing.js';
import { captureProcessHostExitDiagnostics } from './hostExitDiagnostic.js';
import { HostOutput } from './output.js';
import {
  HOST_CUSTODY_BIND_METHOD,
  HOST_CUSTODY_CAPABILITY,
  HOST_CUSTODY_FRAME_BYTES,
  HOST_CUSTODY_SHUTDOWN_METHOD,
  HostCustodyClient,
} from './owned-process/hostCustody.js';

import type {
  HostCloseReason,
  HostCloseResult,
  HostHandshake,
  HostReviewTransportProfile,
  HostLimits,
  HostTransportFailure,
  JsonValue,
  RpcId,
  RpcRequest,
} from './contracts.js';
import type { Readable, Writable } from 'node:stream';

export type {
  HostCloseResult,
  HostHandshake,
  HostLimits,
  HostTransportFailure,
  JsonValue,
} from './contracts.js';

export interface HostHandlerContext {
  requestId: RpcId;
  /** Transport disposal signal, not an application command cancellation receipt. */
  signal: AbortSignal;
}

export interface HostMethod {
  lane: 'work' | 'control';
  handle(
    params: JsonValue | undefined,
    context: HostHandlerContext
  ): JsonValue | Promise<JsonValue>;
}

export interface HostServerOptions {
  input: Readable;
  output: Writable;
  buildId: string;
  capabilities?: readonly string[];
  limits?: Partial<HostLimits>;
  reviewTransport?: HostReviewTransportProfile;
  methods?: Readonly<Record<string, HostMethod>>;
  /** Trusted captured opt-in for the closed private owner port. */
  nativeCustody?: { timeoutMs: number };
  /** Synchronous work seal, before any abort/cleanup await, including pending allocations. */
  onSeal?(): void;
  /** Caller must retain durable obligations; called once even after transport failure. */
  onDispose?(reason: HostCloseReason, deadlineMs: number): void | Promise<void>;
  /** Private diagnostic of the output guard that closes the Host; never changes the outcome. */
  onTransportFailure?(failure: HostTransportFailure): void;
}

export interface HostServer {
  readonly handshake: HostHandshake;
  readonly closed: Promise<HostCloseResult>;
  readonly nativeCustody?: HostCustodyClient;
  notifyData(method: string, params: JsonValue): boolean;
  notifyControl(method: string, params: JsonValue): boolean;
  dispose(reason?: HostCloseReason): Promise<HostCloseResult>;
}

export class HostRpcError extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message);
  }
}

function isRequest(value: unknown): value is RpcRequest {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const request = value as Record<string, unknown>;
  return (
    request.jsonrpc === '2.0' &&
    typeof request.method === 'string' &&
    (typeof request.id === 'string' || Number.isSafeInteger(request.id))
  );
}

// TEST-only bounded synchronous RPC prefix evidence, no request data or identifiers.
const testRpcLabels: Record<string, string> = {
  'team.registry.list': 'registry', 'team.lifecycle.retired.read': 'retired',
  'team.messages.page': 'messages', 'team.launch.capture': 'capture',
  'team.launch.configuration.read': 'configuration', 'team.snapshot': 'snapshot',
  'team.changes.read': 'changes', 'team.roster.read': 'roster',
  'team.identity.read': 'identity', 'runtime.read': 'runtime',
};
function testRpcTiming(method: string, start: bigint): void {
  if (process.platform !== 'win32') return;
  try {
    const end = process.hrtime.bigint(), duration = Number((end - start) / 1_000_000n);
    noteTestSync(`rpc-${testRpcLabels[method] ?? 'other'}`, start, end);
    if (duration < 100) return;
    const phase = `probe-sync-rpc-${testRpcLabels[method] ?? 'other'}-${Math.min(duration, 60000)}`;
    retainTestSyncSpan(phase, Number(end / 1_000_000n));
  } catch {}
}

export function createHostServer(options: HostServerOptions): HostServer {
  const limits = resolveHostProfileLimits(options.reviewTransport, options.limits);
  if (options.nativeCustody && limits.maxPriorityMessages <= limits.reservedControlRequests)
    throw new RangeError('Control reserve must be below priority message limit for native custody');
  const handshake: HostHandshake = {
    protocolVersion: HOST_PROTOCOL_VERSION,
    buildId: options.buildId,
    hostIncarnation: randomUUID(),
    capabilities: [
      'transport.ndjson',
      'transport.gap',
      ...(options.reviewTransport ? ['transport.review-v1'] : []),
      ...(options.nativeCustody ? [HOST_CUSTODY_CAPABILITY] : []),
      ...(options.capabilities ?? []),
    ],
    limits,
  };
  const abort = new AbortController();
  const pending = new Set<RpcId>();
  let workCount = 0;
  let handshaken = false;
  let closing = false;
  let quiescing = false;
  let sealFailed = false;
  let cleanup: Promise<HostCloseResult['cleanup']> | undefined;
  let finish!: (result: HostCloseResult) => void;
  const closed = new Promise<HostCloseResult>((resolve) => {
    finish = resolve;
  });
  const exitDiagnostics = captureProcessHostExitDiagnostics(options);
  exitDiagnostics?.observe(closed);
  const fail = (reason: HostCloseReason, failure?: HostTransportFailure): void => {
    if (!closing && failure) {
      exitDiagnostics?.transportFailure(failure);
      try {
        options.onTransportFailure?.(failure);
      } catch {
        /* Diagnostics never change the original disposal. */
      }
    }
    void dispose(reason);
  };
  const output: HostOutput = new HostOutput(options.output, limits, fail, () => nativeCustody?.resumeAdmission());
  const nativeCustody: HostCustodyClient | undefined = options.nativeCustody
    ? new HostCustodyClient({
        hostIncarnation: handshake.hostIncarnation,
        limits,
        timeoutMs: options.nativeCustody.timeoutMs,
        send: (frame, control) => output.sendPrivate(frame, control, HOST_CUSTODY_FRAME_BYTES),
        canSend: (control) => output.canSendPrivate(control, HOST_CUSTODY_FRAME_BYTES),
      })
    : undefined;
  const decoder = new BoundedLineDecoder(limits.maxFrameBytes, receive, fail);

  function sendError(id: RpcId | null, code: number, message: string): void {
    output.sendPriority({ jsonrpc: '2.0', id, error: { code, message } });
  }

  function receive(frame: string): void {
    if (closing) return;
    let value: unknown;
    try {
      value = JSON.parse(frame);
    } catch {
      sendError(null, -32700, 'Invalid JSON');
      return;
    }
    try {
      if (nativeCustody?.receive(value, Buffer.byteLength(frame))) return;
    } catch {
      fail('input_error');
      return;
    }
    if (!isRequest(value)) {
      sendError(null, -32600, 'Invalid request');
      return;
    }
    const request = value;
    if (quiescing && request.method !== HOST_CUSTODY_SHUTDOWN_METHOD) {
      sendError(request.id, -32002, 'Host closing');
      return;
    }
    if (Buffer.byteLength(frame) > hostMethodFrameLimit(request.method, options.reviewTransport)) {
      sendError(request.id, -32602, 'Method frame too large');
      return;
    }
    if (pending.has(request.id)) {
      sendError(request.id, -32600, 'Request ID already pending');
      return;
    }
    let method: HostMethod | undefined;
    if (request.method === 'host.handshake') {
      const params = request.params;
      if (
        !params ||
        typeof params !== 'object' ||
        Array.isArray(params) ||
        params.protocolVersion !== HOST_PROTOCOL_VERSION
      ) {
        sendError(request.id, -32001, 'Protocol mismatch');
        return;
      }
      method = {
        lane: 'control',
        handle() {
          handshaken = true;
          return { ...handshake, limits: { ...limits } };
        },
      };
    } else {
      if (!handshaken) {
        sendError(request.id, -32001, 'Handshake required');
        return;
      }
      if (request.method === HOST_CUSTODY_BIND_METHOD && nativeCustody) {
        method = {
          lane: 'control',
          handle(params) {
            if (!nativeCustody.bind(params))
              throw new HostRpcError(-32010, 'Native binding refused');
            return { bound: true };
          },
        };
      } else if (request.method === HOST_CUSTODY_SHUTDOWN_METHOD && nativeCustody) {
        method = { lane: 'control', async handle(params) {
          if (!nativeCustody.matchesBinding(params))
            throw new HostRpcError(-32010, 'Native binding refused');
          return { prepared: true, cleanup: await prepareCleanup('disposed') };
        } };
      } else if (Object.hasOwn(options.methods ?? {}, request.method))
        method = options.methods?.[request.method];
    }
    if (!method) {
      sendError(request.id, -32601, 'Method not found');
      return;
    }
    if (
      pending.size >= limits.maxPendingRequests ||
      (method.lane === 'work' &&
        workCount >= limits.maxPendingRequests - limits.reservedControlRequests)
    ) {
      sendError(request.id, -32002, 'Host busy');
      return;
    }
    pending.add(request.id);
    if (method.lane === 'work') workCount++;
    // Never await handlers in the reader: control can arrive during a long prompt.
    void execute(request, method);
  }

  async function execute(request: RpcRequest, method: HostMethod): Promise<void> {
    try {
      const syncStart = process.hrtime.bigint();
      let pendingResult: ReturnType<HostMethod['handle']>;
      try { pendingResult = process.platform === 'win32'
        ? testWithRpcScope(request.method, () => method.handle(request.params, { requestId: request.id, signal: abort.signal }))
        : method.handle(request.params, { requestId: request.id, signal: abort.signal }); } finally { testRpcTiming(request.method, syncStart); }
      const result = await pendingResult;
      if (!closing)
        output.sendPriority(
          { jsonrpc: '2.0', id: request.id, result },
          hostMethodFrameLimit(request.method, options.reviewTransport)
        );
    } catch (error) {
      // Only transport owns pre-admission rejection codes. A handler can fail
      // after effects and must never manufacture a safe-to-retry busy/mismatch.
      const safeError =
        error instanceof HostRpcError &&
        Number.isSafeInteger(error.code) &&
        error.code >= -32099 &&
        error.code <= -32010;
      if (!closing)
        sendError(
          request.id,
          safeError ? error.code : -32603,
          safeError ? 'Operation failed' : 'Handler failed'
        );
    } finally {
      pending.delete(request.id);
      if (method.lane === 'work') workCount--;
    }
  }

  function onData(chunk: Buffer | string): void {
    decoder.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  function onEnd(): void {
    decoder.end();
    fail('input_eof');
  }
  function onInputError(): void {
    fail('input_error');
  }
  function onOutputError(): void {
    fail('output_error');
  }

  function prepareCleanup(reason: HostCloseReason): Promise<HostCloseResult['cleanup']> {
    if (cleanup) return cleanup;
    const deadlineMs = Date.now() + limits.disposeTimeoutMs;
    let complete!: (status: HostCloseResult['cleanup']) => void;
    cleanup = new Promise(resolve => { complete = resolve; });
    quiescing = true;
    nativeCustody?.sealInput();
    try { options.onSeal?.(); } catch { sealFailed = true; }
    abort.abort(reason);
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<HostCloseResult['cleanup']>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), Math.max(0, deadlineMs - Date.now()));
    });
    const original = Promise.resolve().then(async () => {
      await options.onDispose?.(reason, deadlineMs);
      if (sealFailed) throw new Error('Seal failed');
    }).then(() => 'completed' as const, () => 'failed' as const);
    void Promise.race([original, timeout]).then(status => { clearTimeout(timer); complete(status); });
    return cleanup; // One original budget and callback, including later EOF/failure disposal.
  }

  function dispose(reason: HostCloseReason = 'disposed'): Promise<HostCloseResult> {
    if (closing) return closed;
    closing = true;
    nativeCustody?.seal();
    const originalCleanup = prepareCleanup(reason);
    decoder.stop();
    options.input.off('data', onData).off('end', onEnd).off('error', onInputError);
    options.input.pause();
    output.stop();
    options.input.destroy();
    options.output.destroy();
    void originalCleanup.then((status) => {
      finish({ reason, cleanup: status });
    });
    return closed;
  }

  options.input.on('data', onData).on('end', onEnd).on('error', onInputError);
  options.output.on('error', onOutputError);
  return {
    handshake,
    closed,
    ...(nativeCustody ? { nativeCustody } : {}),
    notifyData: (method, params) =>
      output.sendData(
        { jsonrpc: '2.0', method, params },
        hostMethodFrameLimit(method, options.reviewTransport)
      ),
    notifyControl: (method, params) =>
      output.sendPriority(
        { jsonrpc: '2.0', method, params },
        hostMethodFrameLimit(method, options.reviewTransport)
      ),
    dispose,
  };
}
