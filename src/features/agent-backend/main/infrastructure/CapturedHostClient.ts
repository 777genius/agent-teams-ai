import { type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import {
  DEFAULT_HOST_LIMITS,
  HOST_PROTOCOL_VERSION,
  type HostHandshake,
  type HostLimits,
  hostMethodFrameLimit,
  type JsonValue,
  type RpcNotification,
  type RpcRequest,
} from '@agent-teams/legacy-agent-host/contracts';
import {
  executeAdmittedHostCustodyCall,
  HOST_CUSTODY_BIND_METHOD,
  HOST_CUSTODY_CAPABILITY,
  HOST_CUSTODY_FRAME_BYTES,
  HOST_CUSTODY_METHOD,
  HOST_CUSTODY_READY_METHOD,
  HOST_CUSTODY_SHUTDOWN_METHOD,
  type HostCustodyBinding,
  hostCustodyBindingSchema,
  hostCustodyCleanup,
  hostCustodyControl,
  type HostCustodyHint,
  hostCustodyHintKey,
  hostCustodyHintSchema,
  type HostCustodyOwner,
  type HostCustodyPort,
  type HostCustodyReply,
  hostCustodyRequestSchema,
  hostCustodySequence,
  sameHostCustodyBinding,
} from '@agent-teams/legacy-agent-host/owned-process';
import { watchWriteStall, type WriteStallWatch } from '@agent-teams/legacy-agent-host/write-stall';
import {
  observeLinuxChildLaunchFailure,
  remainingLinuxChildLaunchTime,
  spawnWithLinuxChildLaunch,
} from '@main/utils/linuxChildLaunch';

import {
  acceptCapturedHostFrame,
  isHostProtocolRecord as isRecord,
} from './acceptCapturedHostFrame';
import { capturedHostEnded } from './CapturedHostClientState';
import { CapturedHostNotificationBuffer } from './CapturedHostNotificationBuffer';
import { captureNativePromptSettings } from './CapturedNativePromptOptions';
import { captureReviewFlowDefaultsEnvironment } from './CapturedReviewFlowOptions';
import {
  createCapturedHostDiagnostics,
  observeCapturedCatalogRequest,
  observeCapturedHostRpcSettled,
  observeCapturedHostStartup,
} from './createCapturedHostDiagnostics';
import { createCapturedHostExitObserver } from './observeCapturedHostExit';
import {
  captureHostLaunchEnvironment,
  captureHostLauncherSource,
  captureHostProfile,
  HostClientError,
  remainingHostStartup,
  resolveCapturedHostLaunch,
  type SelectedHostProfile,
  validateHostProfile,
} from './selectedHostProfile';
import { validateCapturedHostHandshake } from './validateCapturedHostHandshake';

import type {
  CapturedHostClientOptions,
  CapturedHostShutdown,
  NativeRequest,
  PendingRequest,
} from './CapturedHostClientState';

export type { CapturedHostClientOptions, CapturedHostShutdown } from './CapturedHostClientState';
export { observeCapturedHostStartup } from './createCapturedHostDiagnostics';

/** Main-owned transport. A new instance requires an explicit composition decision. */
export class CapturedHostClient {
  readonly profile: SelectedHostProfile;
  private child?: ChildProcessWithoutNullStreams;
  private startPromise?: Promise<HostHandshake>;
  private shutdownPromise?: Promise<CapturedHostShutdown>;
  private sealed = false;
  private quiescing = false;
  private ready = false;
  private exited = false;
  private exitPromise?: Promise<void>;
  private limits: HostLimits = { ...DEFAULT_HOST_LIMITS };
  private pending = new Map<string, PendingRequest>();
  private frame = Buffer.alloc(0);
  private frameBytes = 0;
  private readonly notifications: CapturedHostNotificationBuffer;
  private readonly launchInput: ReturnType<typeof captureHostLaunchEnvironment>;
  private writeBytes = 0;
  private writeCount = 0;
  private writeStall: WriteStallWatch | undefined;
  private readonly nativeAbort = new AbortController();
  private nativeBinding?: HostCustodyBinding;
  private nativePort?: HostCustodyPort;
  private nativeUnsubscribe?: () => void;
  // HostOutput preserves FIFO within each lane while control can overtake queued work.
  private readonly nativeHighWatermark = { work: 0n, control: 0n };
  private readonly nativePending = new Map<string, NativeRequest>();
  private nativePumping = false;
  private readonly nativeHints = new Map<string, { hint: HostCustodyHint; sent: boolean }>();
  private readonly originalLauncherSource: unknown;
  private diagnosticTail = Buffer.alloc(0);
  private readonly retainCloseDiagnostic = createCapturedHostDiagnostics(() => this.child?.pid);
  private readonly exitObserver = createCapturedHostExitObserver();
  private readonly failClosed = (): void =>
    this.fail(new HostClientError('transport-closed', 'unknown'));

  constructor(
    profile: SelectedHostProfile,
    private readonly nativeOwner?: HostCustodyOwner,
    private readonly startupRemainingMs?: () => number,
    promptOptions: CapturedHostClientOptions = {}
  ) {
    this.profile = captureHostProfile(profile);
    this.originalLauncherSource = captureHostLauncherSource(this.profile);
    this.launchInput = captureHostLaunchEnvironment(
      this.profile,
      captureNativePromptSettings(promptOptions).environment,
      captureReviewFlowDefaultsEnvironment(promptOptions.reviewFlowDefaultsDirectory),
      promptOptions.sourceInstallation
    );
    const onNativePromptSuggestion = promptOptions.onNativePromptSuggestion;
    this.notifications = new CapturedHostNotificationBuffer(
      onNativePromptSuggestion ? (raw) => onNativePromptSuggestion(raw, this) : undefined
    );
  }

  recoveryState(owner: HostCustodyOwner | undefined): 'ready' | 'closed' | 'held' {
    if (this.nativeOwner !== owner) return 'held';
    if (this.ready && !this.sealed && !this.quiescing) return 'ready';
    const ended = capturedHostEnded(this.child, !!this.startPromise, this.exited, this.quiescing);
    return ended && this.sealed && this.nativeAbort.signal.aborted ? 'closed' : 'held';
  }

  start(): Promise<HostHandshake> {
    if (this.sealed || this.quiescing)
      return Promise.reject(new HostClientError('shutting-down', 'not-dispatched'));
    this.startPromise ??= this.open();
    return this.startPromise;
  }

  private async open(): Promise<HostHandshake> {
    try {
      this.launchInput.assertOriginal();
      observeCapturedHostStartup('profile-validation-start');
      await validateHostProfile(this.profile, this.startupRemainingMs);
      this.launchInput.assertOriginal();
      observeCapturedHostStartup('profile-validation-complete');
      const launch = await resolveCapturedHostLaunch(this.profile, this.launchInput.environment);
      this.launchInput.assertOriginal();
      if (this.sealed || this.quiescing)
        throw new HostClientError('shutting-down', 'not-dispatched');
      remainingHostStartup(this.profile, this.startupRemainingMs);
      const child = spawnWithLinuxChildLaunch(launch.command, launch.args, launch.options);
      this.child = child;
      observeCapturedHostStartup('child-captured');
      this.exitPromise = new Promise<void>((resolve) => {
        child.once('close', (code, signal) => {
          this.exited = true;
          this.exitObserver.closed(code, signal, child.pid);
          this.fail(new HostClientError('transport-closed', 'unknown'));
          resolve();
        });
      });
      child.once('error', this.failClosed);
      observeLinuxChildLaunchFailure(child, this.failClosed);
      child.stdin.on('error', this.failClosed);
      child.stdout.on('error', this.failClosed);
      child.stdout.on('data', (chunk: Buffer) => this.decode(chunk));
      child.stdout.once('end', this.failClosed);
      child.stderr.on('error', () => {
        /* Diagnostics never determine command outcomes. */
      });
      child.stderr.on('data', (chunk: Buffer) => {
        // Kept private, bounded, and deliberately excluded from exceptions/public DTOs.
        this.diagnosticTail = Buffer.concat([this.diagnosticTail, chunk]).subarray(-8192);
        this.retainCloseDiagnostic(chunk);
        this.exitObserver.stderr(chunk);
      });
      const handshakeRemaining = remainingLinuxChildLaunchTime(
        child,
        remainingHostStartup(this.profile, this.startupRemainingMs)
      );
      if (handshakeRemaining <= 0) throw new HostClientError('request-timeout', 'unknown');
      const result = await this.send(
        'host.handshake',
        { protocolVersion: HOST_PROTOCOL_VERSION },
        true,
        handshakeRemaining
      );
      const { handshake, limits } = validateCapturedHostHandshake(result, this.profile);
      this.limits = limits;
      if (this.nativeOwner) await this.bindNative(handshake);
      remainingHostStartup(this.profile, this.startupRemainingMs);
      if (this.sealed || this.quiescing)
        throw new HostClientError('shutting-down', 'not-dispatched');
      this.ready = true;
      observeCapturedHostStartup('ready');
      return handshake;
    } catch (error) {
      const safe =
        error instanceof HostClientError ? error : new HostClientError('protocol-error', 'unknown');
      this.fail(safe);
      throw safe;
    }
  }

  request(
    method: string,
    params?: JsonValue,
    options: { control?: boolean; remainingMs?: () => number } = {}
  ): Promise<JsonValue> {
    if (method.startsWith(HOST_CUSTODY_METHOD))
      return Promise.reject(new HostClientError('protocol-error', 'not-dispatched'));
    if (!this.ready || this.sealed || this.quiescing) {
      return Promise.reject(
        new HostClientError(
          this.sealed || this.quiescing ? 'shutting-down' : 'transport-closed',
          'not-dispatched'
        )
      );
    }
    let timeoutMs = this.profile.requestTimeoutMs;
    if (options.remainingMs) {
      try {
        const remaining = Math.floor(options.remainingMs());
        if (!Number.isSafeInteger(remaining) || remaining <= 0) throw new Error('expired');
        timeoutMs = Math.min(timeoutMs, remaining);
      } catch {
        return Promise.reject(new HostClientError('request-timeout', 'not-dispatched'));
      }
    }
    return this.send(method, params, options.control ?? false, timeoutMs);
  }

  private send(
    method: string,
    params: JsonValue | undefined,
    control: boolean,
    timeoutMs: number
  ): Promise<JsonValue> {
    const child = this.child;
    if (
      this.sealed ||
      (this.quiescing && method !== HOST_CUSTODY_SHUTDOWN_METHOD) ||
      !child ||
      this.exited ||
      child.stdin.destroyed
    ) {
      return Promise.reject(new HostClientError('transport-closed', 'not-dispatched'));
    }
    const capacity = control
      ? this.limits.maxPendingRequests
      : this.limits.maxPendingRequests - this.limits.reservedControlRequests;
    if (this.pending.size >= capacity)
      return Promise.reject(new HostClientError('capacity-exceeded', 'not-dispatched'));
    const id = randomUUID();
    let frame: Buffer;
    try {
      if (!method || (method === 'host.handshake' && this.ready)) throw new Error('method');
      const request: RpcRequest = {
        jsonrpc: '2.0',
        id,
        method,
        ...(params === undefined ? {} : { params }),
      };
      frame = Buffer.from(`${JSON.stringify(request)}\n`);
      if (
        frame.length - 1 >
        Math.min(
          this.limits.maxFrameBytes,
          hostMethodFrameLimit(method, this.profile.reviewTransport)
        )
      )
        throw new Error('frame');
    } catch {
      return Promise.reject(new HostClientError('protocol-error', 'not-dispatched'));
    }
    if (!this.canWrite(frame.length, control)) {
      return Promise.reject(new HostClientError('capacity-exceeded', 'not-dispatched'));
    }
    const kind = method === 'host.handshake' ? 'handshake' : 'rpc';
    const admittedAt = performance.now(),
      backlog = this.pending.size;
    return new Promise<JsonValue>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        observeCapturedHostStartup('request-timeout', kind, method);
        observeCapturedHostRpcSettled(method, admittedAt, backlog, 'timeout');
        reject(new HostClientError('request-timeout', 'unknown'));
      }, timeoutMs);
      observeCapturedHostStartup('request-admitted', kind, method);
      this.pending.set(id, {
        resolve: (value) => {
          observeCapturedHostStartup('response-accepted', kind, method);
          observeCapturedHostRpcSettled(method, admittedAt, backlog, 'answered');
          resolve(value);
        },
        reject,
        timer,
        maxFrameBytes: hostMethodFrameLimit(method, this.profile.reviewTransport),
      });
      observeCapturedCatalogRequest(id, method, params);
      if (!this.writeFrame(frame, control))
        this.fail(new HostClientError('transport-closed', 'unknown'));
    });
  }

  private canWrite(bytes: number, control: boolean, consumeReservation = false): boolean {
    const count =
      this.limits.maxPriorityMessages - (control ? 0 : this.limits.reservedControlRequests);
    const budget = this.limits.maxPriorityBytes - (control ? 0 : this.limits.maxFrameBytes);
    // Waiting calls reserve no bytes. Exchange one admitted reply reservation into its original frame.
    const reserved =
      [...this.nativePending.values()].filter((entry) => entry.reserved).length -
      Number(consumeReservation);
    return (
      this.writeCount + reserved < count &&
      this.writeBytes + reserved * (HOST_CUSTODY_FRAME_BYTES + 1) + bytes <= budget
    );
  }

  private writeFrame(frame: Buffer, control: boolean): boolean {
    const child = this.child;
    if (
      this.sealed ||
      !child ||
      this.exited ||
      child.stdin.destroyed ||
      !this.canWrite(frame.length, control)
    )
      return false;
    this.writeBytes += frame.length;
    this.writeCount++;
    let completed = false;
    const finish = (error?: Error | null) => {
      if (completed) return;
      completed = true;
      this.writeBytes -= frame.length;
      this.writeCount--;
      if (error) this.fail(new HostClientError('transport-closed', 'unknown'));
      else if (this.writeCount > 0) this.writeStall?.observe(true);
      else this.stopWriteStall();
      if (!error) this.pumpNative();
    };
    try {
      child.stdin.write(frame, finish);
    } catch {
      finish(new Error('Captured Host write failed'));
      return false;
    }
    // One rule with the Host writer: a stall is no write progress in Main's responsive time.
    this.writeStall ??= watchWriteStall(child.stdin, this.profile.writeTimeoutMs, this.failClosed);
    this.writeStall.observe(false);
    return true;
  }

  private async bindNative(handshake: HostHandshake): Promise<void> {
    const owner = this.nativeOwner;
    if (!owner || !this.exitPromise || !handshake.capabilities.includes(HOST_CUSTODY_CAPABILITY))
      throw new HostClientError('profile-mismatch', 'unknown');
    const binding = hostCustodyBindingSchema.parse({
      schemaVersion: 2,
      mainEpoch: owner.mainEpoch,
      hostIncarnation: handshake.hostIncarnation,
    });
    this.nativeBinding = Object.freeze(binding);
    remainingHostStartup(this.profile, this.startupRemainingMs);
    this.nativePort = owner.attach({
      binding,
      profileId: this.profile.profileId,
      originalLauncherSource: this.originalLauncherSource,
      signal: this.nativeAbort.signal,
      hostExited: this.exitPromise,
    });
    const ack = await this.send(
      HOST_CUSTODY_BIND_METHOD,
      binding,
      true,
      remainingHostStartup(this.profile, this.startupRemainingMs)
    );
    if (!isRecord(ack) || ack.bound !== true || this.sealed)
      throw new HostClientError('profile-mismatch', 'unknown');
    this.nativeUnsubscribe = this.nativePort.onReadable((hint) => this.queueNativeHint(hint));
  }

  private queueNativeHint(value: HostCustodyHint): boolean {
    if (this.sealed) return false;
    const parsed = hostCustodyHintSchema.safeParse(value);
    if (!parsed.success) {
      this.fail(new HostClientError('protocol-error', 'unknown'));
      return false;
    }
    const hint = parsed.data;
    const key = `${hint.capability}:${hint.stream}`;
    const previous = this.nativeHints.get(key);
    if (!previous) {
      const capacity =
        this.limits.maxPendingRequests -
        (hint.stream === 'state' ? 0 : this.limits.reservedControlRequests);
      if (this.nativeHints.size >= capacity) {
        return false; // Original owner keeps this readiness pending until shared capacity is free.
      }
    }
    this.nativeHints.set(key, { hint, sent: previous?.sent ?? false });
    this.pumpNativeHints();
    return true;
  }

  private pumpNativeHints(): void {
    if (this.sealed || this.nativePumping || !this.nativeBinding) return;
    for (const hint of [...this.nativeHints.values()].sort(
      (a, b) => Number(b.hint.stream === 'state') - Number(a.hint.stream === 'state')
    )) {
      if (hint.sent) continue;
      const frame = Buffer.from(
        JSON.stringify({
          jsonrpc: '2.0',
          method: HOST_CUSTODY_READY_METHOD,
          params: { binding: this.nativeBinding, hint: hint.hint },
        }) + '\n'
      );
      const control = hint.hint.stream === 'state';
      if (!this.canWrite(frame.length, control)) return;
      hint.sent = true;
      if (!this.writeFrame(frame, control)) {
        this.fail(new HostClientError('transport-closed', 'unknown'));
        return;
      }
    }
  }

  private receiveNative(value: unknown, frameBytes: number): void {
    const receivedAt = performance.now(),
      receivedAtNs = process.hrtime.bigint();
    const parsed = hostCustodyRequestSchema.safeParse(value);
    const binding = this.nativeBinding,
      port = this.nativePort;
    if (
      !parsed.success ||
      frameBytes > HOST_CUSTODY_FRAME_BYTES ||
      !binding ||
      !port ||
      !sameHostCustodyBinding(parsed.data.params.binding, binding)
    )
      throw new Error('Native request');
    const {
      id,
      params: { call, remainingMs, expiresAtNs },
    } = parsed.data;
    const control = hostCustodyControl(call);
    const sequence = hostCustodySequence(id, binding.hostIncarnation, control);
    if (sequence === undefined) throw new Error('Native request ID');
    const lane = control ? 'control' : 'work';
    if (sequence <= this.nativeHighWatermark[lane]) {
      this.replyNative(id, { status: 'unknown' });
      return;
    }
    this.nativeHighWatermark[lane] = sequence;
    const capacity =
      this.limits.maxPendingRequests - (control ? 0 : this.limits.reservedControlRequests);
    if (
      this.nativePending.size >= capacity ||
      (call.operation === 'read' &&
        [...this.nativePending.values()].some(
          ({ call: other }) =>
            other.operation === 'read' &&
            other.capability === call.capability &&
            other.stream === call.stream
        ))
    ) {
      this.replyNative(id, { status: 'refused' });
      return;
    }
    // Sample local time first: transit or a sampling pause cannot renew the Host cutoff.
    const carried = BigInt(expiresAtNs) - receivedAtNs,
      bounded = BigInt(remainingMs) * 1_000_000n;
    if (receivedAtNs <= 0n) throw new Error('Native clock');
    const remaining = carried <= 0n ? 0 : Number(carried < bounded ? carried : bounded) / 1_000_000;
    const entry: NativeRequest = { call, deadline: receivedAt + remaining, reserved: false };
    if (process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS === '1') {
      entry.transportTiming = {
        receivedAt,
        // The Host samples whole milliseconds before sending. A sub-ms negative error is rounding.
        dispatchToReceiveMs: Math.max(0, Math.round(remainingMs - Number(carried) / 1_000_000)),
      };
    }
    this.nativePending.set(id, entry);
    entry.timer = setTimeout(
      () => {
        if (this.nativePending.get(id) === entry && !entry.reserved && !entry.reply) {
          entry.reply = { status: 'refused' };
          this.pumpNative();
        }
      },
      Math.max(0, entry.deadline - performance.now())
    );
    this.pumpNative();
  }

  /** One bounded original request map; replies own their reservation until actual output exchange. */
  private pumpNative(): void {
    if (this.sealed || this.nativePumping) return;
    this.nativePumping = true;
    try {
      for (;;) {
        let progress = false;
        for (const [id, entry] of this.nativePending) {
          if (
            !entry.reserved &&
            !entry.reply &&
            (entry.deadline <= performance.now() ||
              (this.quiescing && !hostCustodyCleanup(entry.call)))
          )
            entry.reply = { status: 'refused' };
          if (!entry.reply) continue;
          const frame = Buffer.from(
            JSON.stringify({
              jsonrpc: '2.0',
              id,
              result: { binding: this.nativeBinding, reply: entry.reply },
            }) + '\n'
          );
          if (frame.length - 1 > HOST_CUSTODY_FRAME_BYTES) throw new Error('Native reply frame');
          if (!this.canWrite(frame.length, true, entry.reserved)) continue;
          this.nativePending.delete(id);
          if (entry.timer) clearTimeout(entry.timer);
          this.finishNativeHint(entry);
          if (!this.writeFrame(frame, true)) throw new Error('Native reply unavailable');
          const read =
            entry.reply.status === 'completed' && entry.reply.value.operation === 'read'
              ? entry.reply.value
              : undefined;
          if (entry.call.operation === 'read' && read?.more)
            this.queueNativeHint({ capability: entry.call.capability, stream: entry.call.stream });
          progress = true;
        }
        for (const control of [true, false]) {
          for (const [id, entry] of this.nativePending) {
            if (entry.reserved || entry.reply || hostCustodyControl(entry.call) !== control)
              continue;
            if (!this.canWrite(HOST_CUSTODY_FRAME_BYTES + 1, control)) break;
            const reserved = [...this.nativePending.values()].filter(
              (value) => value.reserved
            ).length;
            if (
              reserved >=
              this.limits.maxPendingRequests - (control ? 0 : this.limits.reservedControlRequests)
            )
              break;
            if (
              entry.deadline <= performance.now() ||
              (this.quiescing && !hostCustodyCleanup(entry.call))
            ) {
              entry.reply = { status: 'refused' };
              progress = true;
              continue;
            }
            entry.reserved = true;
            if (entry.timer) clearTimeout(entry.timer);
            const key = hostCustodyHintKey(entry.call);
            entry.admittedHint = key ? this.nativeHints.get(key) : undefined;
            void this.executeNative(id, entry, this.nativePort!);
            progress = true;
          }
        }
        if (!progress) break;
      }
    } catch {
      this.fail(new HostClientError('transport-closed', 'unknown'));
    } finally {
      this.nativePumping = false;
      if (!this.sealed) {
        this.pumpNativeHints();
        this.nativePort?.resumeReadable?.();
      }
    }
  }

  private async executeNative(
    id: string,
    entry: NativeRequest,
    port: HostCustodyPort
  ): Promise<void> {
    const remaining = Math.floor(entry.deadline - performance.now());
    if (remaining <= 0) {
      entry.reply = { status: 'refused' };
      this.pumpNative();
      return;
    }
    const original = entry.call;
    const binding = this.nativeBinding;
    const reply = await executeAdmittedHostCustodyCall(original, remaining, port, {
      deadline: entry.deadline,
      ...(entry.transportTiming ? { transportTiming: entry.transportTiming } : {}),
      assertCurrent: () => {
        if (
          this.sealed ||
          this.quiescing ||
          this.nativePending.get(id) !== entry ||
          entry.call !== original ||
          this.nativePort !== port ||
          this.nativeBinding !== binding ||
          !entry.reserved ||
          entry.reply ||
          performance.now() >= entry.deadline
        )
          throw new Error('Original native admission unavailable');
      },
    });
    if (this.sealed || this.nativePending.get(id) !== entry) return;
    entry.reply = reply;
    this.pumpNative();
  }

  private finishNativeHint(entry: NativeRequest): void {
    if (entry.reply?.status !== 'completed') return;
    const key = hostCustodyHintKey(entry.call);
    if (key) {
      const current = this.nativeHints.get(key);
      if (current === entry.admittedHint) this.nativeHints.delete(key);
      else if (current) current.sent = false;
    }
    if (entry.reply.value.operation === 'release' && entry.reply.value.state === 'released')
      for (const key of this.nativeHints.keys())
        if (key.startsWith(`${entry.call.capability}:`)) this.nativeHints.delete(key);
  }

  private replyNative(id: string, reply: HostCustodyReply): void {
    const frame = Buffer.from(
      JSON.stringify({ jsonrpc: '2.0', id, result: { binding: this.nativeBinding, reply } }) + '\n'
    );
    // Exchange already-reserved reply bytes; completion is not a new work admission.
    if (frame.length - 1 > HOST_CUSTODY_FRAME_BYTES || !this.writeFrame(frame, true))
      this.fail(new HostClientError('transport-closed', 'unknown'));
  }

  private sealNative(): void {
    this.nativeAbort.abort();
    const unsubscribe = this.nativeUnsubscribe;
    this.nativeUnsubscribe = undefined;
    for (const entry of this.nativePending.values()) if (entry.timer) clearTimeout(entry.timer);
    this.nativePending.clear();
    this.nativeHints.clear();
    try {
      unsubscribe?.();
    } catch {
      /* Transport failure retains the independent physical owner. */
    }
    // The caller-owned physical port/receipts remain outside this transport's lifetime.
  }

  private decode(chunk: Buffer): void {
    if (this.sealed) return;
    let offset = 0;
    while (offset < chunk.length) {
      const newline = chunk.indexOf(10, offset);
      const end = newline < 0 ? chunk.length : newline;
      const part = chunk.subarray(offset, end);
      const required = this.frameBytes + part.length;
      if (required > this.limits.maxFrameBytes) {
        this.fail(new HostClientError('protocol-error', 'unknown'));
        return;
      }
      if (required > this.frame.length) {
        const capacity = Math.min(
          this.limits.maxFrameBytes,
          Math.max(required, this.frame.length * 2)
        );
        const grown = Buffer.allocUnsafe(capacity);
        this.frame.copy(grown, 0, 0, this.frameBytes);
        this.frame = grown;
      }
      part.copy(this.frame, this.frameBytes);
      this.frameBytes = required;
      if (newline < 0) return;
      const frame = this.frame.subarray(0, this.frameBytes);
      this.frame = Buffer.alloc(0);
      this.frameBytes = 0;
      if (!this.receive(frame)) return;
      offset = end + 1;
    }
  }

  private receive(frame: Buffer): boolean {
    return acceptCapturedHostFrame(frame, {
      pending: this.pending,
      notifications: this.notifications,
      limits: this.limits,
      receiveNative: (value, bytes) => this.receiveNative(value, bytes),
      fail: (error) => this.fail(error),
    });
  }

  /** Pulling keeps slow UI work out of provider response/control processing. */
  takeNotifications(): { notifications: RpcNotification[]; gap: boolean } {
    return this.notifications.take();
  }

  private fail(error: HostClientError): void {
    this.exitObserver.failed(error.code);
    this.sealed = true;
    this.sealNative();
    this.ready = false;
    this.frame = Buffer.alloc(0);
    this.frameBytes = 0;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    this.stopWriteStall();
    // Scope is exactly the ChildProcess object captured by this instance, never a persisted PID.
    if (this.child && !this.exited) this.child.stdin.end();
    void this.shutdown();
  }

  private stopWriteStall(): void {
    this.writeStall?.stop();
    this.writeStall = undefined;
  }

  shutdown(): Promise<CapturedHostShutdown> {
    this.exitObserver.shutdownRequested();
    this.quiescing = true; // Public/launch/input fence; original cleanup keeps its private channel.
    this.nativePort?.sealInput?.();
    this.pumpNative();
    this.ready = false;
    this.shutdownPromise ??= this.dispose();
    return this.shutdownPromise;
  }

  private async waitForExit(timeoutMs: number): Promise<boolean> {
    if (!this.child || this.exited) return true;
    if (timeoutMs <= 0) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.exitPromise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
    return this.exited;
  }

  private async dispose(): Promise<CapturedHostShutdown> {
    this.stopWriteStall();
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new HostClientError('shutting-down', 'unknown'));
    }
    this.pending.clear();
    const child = this.child;
    if (child && !this.exited) {
      // Enclose the captured Host's advertised finite disposal budget before escalating.
      const gracefulTimeoutMs = Math.max(
        this.profile.shutdownTimeoutMs,
        this.limits.disposeTimeoutMs + 1000
      );
      const graceEnd = performance.now() + gracefulTimeoutMs;
      const termEnd = graceEnd + this.profile.shutdownTimeoutMs;
      const killEnd = termEnd + this.profile.shutdownTimeoutMs;
      if (!this.sealed && this.nativeBinding && this.nativePort) {
        try {
          const ack = await this.send(
            HOST_CUSTODY_SHUTDOWN_METHOD,
            this.nativeBinding,
            true,
            Math.max(1, graceEnd - performance.now())
          );
          if (
            !isRecord(ack) ||
            ack.prepared !== true ||
            !['completed', 'failed', 'timeout'].includes(String(ack.cleanup))
          )
            throw new Error('Invalid private disposal receipt');
        } catch {
          /* Unknown cleanup stays with the original Main owner. */
        }
      }
      this.sealed = true;
      this.sealNative();
      child.stdin.end();
      if (!(await this.waitForExit(graceEnd - performance.now()))) {
        child.kill('SIGTERM');
        if (!(await this.waitForExit(termEnd - performance.now()))) {
          child.kill('SIGKILL');
          await this.waitForExit(killEnd - performance.now());
        }
      }
    }
    this.sealed = true;
    this.sealNative();
    return {
      childExit: !this.child || this.exited ? 'confirmed' : 'unknown',
      providerCustody: 'unresolved',
    };
  }
}
