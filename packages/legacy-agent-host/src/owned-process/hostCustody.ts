/** Closed private Main/Host custody transport. This module grants no native process authority. */
import { performance } from 'node:perf_hooks';
import { flushTestSyncSpans, openTestRefreshWindow, encodeTestPhysicalSummary, encodeTestFenceSummary } from '../diagnostics/testSyncSpanRing.js';
import { z } from 'zod';
export type { HostLauncherSelectionPreparation } from './retainedServiceContracts.js';
import type { HostLimits, RpcRequest } from '../contracts.js';
import {
  HOST_CUSTODY_METHOD,
  HOST_CUSTODY_READY_METHOD,
  HOST_CUSTODY_FRAME_BYTES,
  HOST_CUSTODY_MAX_ALLOCATIONS,
  HOST_CUSTODY_MAX_SEQUENCE,
  HOST_CUSTODY_MAX_CLOCK_NS,
  hostCustodyBindingSchema,
  hostCustodyCallSchema,
  hostCustodyResponseSchema,
  hostCustodyReadySchema,
  sameHostCustodyBinding,
  hostCustodyControl,
  hostCustodyCleanup,
  hostCustodyHintKey,
  validateHostCustodyResult,
  hostCustodyFrameFits,
} from './retainedServiceContracts.js';
import type {
  HostCustodyBinding,
  HostCustodySettlement,
  OwnedHostCustodyQualification,
  HostCustodyCall,
  HostCustodyReply,
  HostCustodyHint,
  HostCustodyDispatchObservation,
} from './retainedServiceContracts.js';
export {
  HOST_CUSTODY_METHOD,
  HOST_CUSTODY_BIND_METHOD,
  HOST_CUSTODY_READY_METHOD,
  HOST_CUSTODY_SHUTDOWN_METHOD,
  HOST_CUSTODY_CAPABILITY,
  HOST_CUSTODY_CHUNK_BYTES,
  HOST_CUSTODY_FRAME_BYTES,
  HOST_CUSTODY_MAX_ALLOCATIONS,
  HOST_CUSTODY_MAX_SEQUENCE,
  HOST_CUSTODY_MAX_CLOCK_NS,
  HOST_CUSTODY_LAUNCH_MS,
  hostCustodyBindingSchema,
  hostLauncherPairSchema,
  hostCustodyCallSchema,
  hostCustodyRequestSchema,
  hostCustodyResponseSchema,
  hostCustodyHintSchema,
  hostCustodyReadySchema,
  sameHostCustodyBinding,
  hostCustodyControl,
  hostCustodyCleanup,
  hostCustodyHintKey,
  hostCustodySequence,
  validateHostCustodyResult,
  hostCustodyFrameFits,
  assertProspectiveHostAllocation,
  executeAdmittedHostCustodyCall,
} from './retainedServiceContracts.js';
export type {
  HostCustodyBinding,
  HostLauncherPair,
  HostCustodySettlement,
  OwnedHostCustodyQualification,
  HostCustodyCall,
  HostCustodyResult,
  HostCustodyReply,
  HostCustodyHint,
  HostCustodyOwner,
  HostCustodyPort,
  HostCustodyRequestContext,
  HostCustodyDispatchObservation,
} from './retainedServiceContracts.js';

interface QualificationSettlement {
  readonly result: Promise<HostCustodySettlement>;
  confirm(confirmed: boolean): boolean;
}

// TEST-only timings: ordinal and monotonic clock, no request contents or identities.
const allocateProbeReplies = new WeakMap<object, (event: string) => void>();
export function observeAllocateAfterAwait(reply: object): void { allocateProbeReplies.get(reply)?.('after-await'); }
let allocateProbeOrdinal = 0;
function allocateProbe(): ((event: string) => void) | undefined {
  if (process.platform !== 'win32' || allocateProbeOrdinal >= 100) return;
  const ordinal = ++allocateProbeOrdinal;
  const clock = () => Number(process.hrtime.bigint() / 1_000_000n);
  const record = (event: string) => { try { process.stderr.write('legacy-agent-host: windows-preallocation ' +
    JSON.stringify({ phase: `probe-${ordinal}-${event}`, elapsedMs: clock() }) + '\n', () => {}); } catch {} };
  const finishRefresh = openTestRefreshWindow();
  let last = clock(), lagRows = 0;
  let cpuPrevious: NodeJS.CpuUsage | undefined;
  let eluPrevious: ReturnType<typeof performance.eventLoopUtilization> | undefined;
  const threadUsage = (process as typeof process & { threadCpuUsage?: () => NodeJS.CpuUsage }).threadCpuUsage;
  let threadPrevious: NodeJS.CpuUsage | undefined;
  try { threadPrevious = threadUsage?.(); } catch { record('thread-error'); }
  let cpuOverflow = false;
  try { cpuPrevious = process.cpuUsage(); eluPrevious = performance.eventLoopUtilization(); }
  catch { cpuOverflow = true; record('cpu-error'); }
  const timer = setInterval(() => {
    const now = clock(), wall = now - last, lag = wall - 250; last = now;
    try {
      if (!cpuPrevious || !eluPrevious) return;
      const cpu = process.cpuUsage(), elu = performance.eventLoopUtilization();
      let threadValues: number[] | undefined;
      try { if (threadUsage && threadPrevious) { const next = threadUsage(); threadValues = [next.user - threadPrevious.user, next.system - threadPrevious.system]; threadPrevious = next; } } catch { threadPrevious = undefined; record('thread-error'); }
      const user = cpu.user - cpuPrevious.user, system = cpu.system - cpuPrevious.system;
      const delta = performance.eventLoopUtilization(elu, eluPrevious);
      cpuPrevious = cpu; eluPrevious = elu;
      if (lag >= 250) {
        if (lagRows++ < 32) {
          record(`lag-${Math.min(60000, lag)}`);
          if (threadValues?.every(v => Number.isSafeInteger(v) && v >= 0 && v <= 999999999999)) record(`thread-${threadValues.join('-')}`);
          else if (!threadUsage) record('thread-unavailable');
          const values = [wall, user, system, Math.round(delta.active * 1000), Math.round(delta.idle * 1000)];
          if (values.every(v => Number.isSafeInteger(v) && v >= 0 && v <= 999999999999))
            record(`cpu-${values.join('-')}`);
          else record('cpu-error');
        } else if (!cpuOverflow) { cpuOverflow = true; record('cpu-overflow'); }
      }
    } catch { if (!cpuOverflow) { cpuOverflow = true; record('cpu-error'); } }
  }, 250);
  timer.unref();
  return event => { if (event === 'settled') {
    clearInterval(timer); flushTestSyncSpans();
    const window = finishRefresh();
    const { passes, count, totalUs, maxUs, aggregates, physical } = window;
    record(`fencat-${encodeTestFenceSummary(window)}`);
    record(`attr-${encodeTestPhysicalSummary(physical)}`);
    for (const [kind, row] of aggregates) {
      const values = [row.count, row.totalUs, row.maxUs, row.crossing];
      if (values.every(v => Number.isSafeInteger(v) && v >= 0 && v <= 999999999999)) record(`agg-${kind}-${values.join('-')}`);
      else record('agg-error');
    }
    const values = [passes, count, totalUs, maxUs];
    if (values.every(v => Number.isSafeInteger(v) && v >= 0 && v <= 999999999999)) record(`refresh-${values.join('-')}`);
    else record('refresh-error');
  } record(event); };
}

interface NativeAdmission {
  readonly operation: HostCustodyCall['operation'];
  readonly probe?: (event: string) => void;
  readonly build: (deadlineMs: number) => HostCustodyCall;
  readonly deadline: number;
  readonly expiresAtNs: bigint;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly qualification?: QualificationSettlement;
  readonly dispatch?: HostCustodyDispatchObservation;
  dispatched: boolean;
  finish(reply: HostCustodyReply): void;
}

/** Only the closed operation family is available. There is no arbitrary reverse RPC method. */
export class HostCustodyClient {
  private binding?: HostCustodyBinding;
  private sealed = false;
  private inputSealed = false;
  private next = 1n;
  private admitting = false;
  private readonly admissions: { work: NativeAdmission[]; control: NativeAdmission[] } = {
    work: [],
    control: [],
  };
  private readonly pending = new Map<
    string,
    {
      call: HostCustodyCall;
      finish: (reply: HostCustodyReply) => void;
      timer: ReturnType<typeof setTimeout>;
      qualification?: QualificationSettlement;
      probe?: (event: string) => void;
    }
  >();
  private readonly observers = new Set<(hint: HostCustodyHint) => void>();
  private readonly hints = new Map<string, HostCustodyHint>();

  constructor(
    private readonly options: {
      hostIncarnation: string;
      limits: HostLimits;
      timeoutMs: number;
      send(frame: RpcRequest, control: boolean): boolean;
      canSend?(control: boolean): boolean;
    }
  ) {
    if (
      !Number.isSafeInteger(options.timeoutMs) ||
      options.timeoutMs <= 0 ||
      options.timeoutMs > 30_000
    )
      throw new Error('Invalid private custody timeout');
  }

  bind(value: unknown): boolean {
    const parsed = hostCustodyBindingSchema.safeParse(value);
    if (
      this.sealed ||
      this.binding ||
      !parsed.success ||
      parsed.data.hostIncarnation !== this.options.hostIncarnation
    )
      return false;
    this.binding = Object.freeze(parsed.data);
    this.resumeAdmission();
    return true;
  }

  matchesBinding(value: unknown): boolean {
    const parsed = hostCustodyBindingSchema.safeParse(value);
    return (
      !this.sealed &&
      !!this.binding &&
      parsed.success &&
      sameHostCustodyBinding(this.binding, parsed.data)
    );
  }

  /** Private immutable metadata only; native authority stays with the original Main owner. */
  originalBinding(): Readonly<HostCustodyBinding> {
    if (this.sealed || !this.binding)
      throw new Error('Original private custody binding unavailable');
    return this.binding;
  }

  request(value: HostCustodyCall, deadlineMs?: number): Promise<HostCustodyReply> {
    const parsed = hostCustodyCallSchema.safeParse(value);
    return parsed.success
      ? this.requestWhenReady(parsed.data.operation, () => parsed.data, deadlineMs)
      : Promise.resolve({ status: 'refused' });
  }

  /** Only references wait here. The builder receives the fixed deadline after queueing and timeout clamping. */
  requestWhenReady(
    operation: HostCustodyCall['operation'],
    build: (deadlineMs: number) => HostCustodyCall,
    deadlineMs?: number,
    dispatch?: HostCustodyDispatchObservation
  ): Promise<HostCustodyReply> {
    if (operation === 'qualify-launcher') return this.qualifyLauncher(build, deadlineMs).result;
    return this.admit(operation, build, deadlineMs, undefined, dispatch);
  }

  /** The same admission/pending entry owns settlement after result timeout or generic unknown. */
  qualifyLauncher(
    build: (deadlineMs: number) => HostCustodyCall,
    deadlineMs?: number
  ): OwnedHostCustodyQualification {
    const settled = Promise.withResolvers<HostCustodySettlement>();
    let outcome: boolean | undefined;
    const qualification: QualificationSettlement = {
      result: settled.promise,
      confirm: (confirmed) => {
        if (outcome !== undefined) return outcome;
        outcome = confirmed;
        settled.resolve(confirmed ? { confirmed: true } : { confirmed: false });
        return confirmed;
      },
    };
    return Object.freeze({
      result: this.admit('qualify-launcher', build, deadlineMs, qualification),
      settlement: settled.promise,
    });
  }

  private admit(
    operation: HostCustodyCall['operation'],
    build: (deadlineMs: number) => HostCustodyCall,
    deadlineMs?: number,
    qualification?: QualificationSettlement,
    dispatch?: HostCustodyDispatchObservation
  ): Promise<HostCustodyReply> {
    // Direct child and Main share the same boot/time namespace's Node/libuv hrtime clock.
    // Anchor before the process-local sample; a sampling pause can only shorten the cutoff.
    const startedAtNs = process.hrtime.bigint();
    const now = performance.now();
    const probe = operation === 'allocate' ? allocateProbe() : undefined;
    probe?.('admit');
    const deadline = Math.min(
      deadlineMs ?? now + this.options.timeoutMs,
      now + this.options.timeoutMs
    );
    const remaining = Math.floor(deadline - now);
    const queued = this.admissions.control.length + this.admissions.work.length;
    const refused = () => {
      probe?.('settled');
      qualification?.confirm(true);
      return Promise.resolve<HostCustodyReply>({ status: 'refused' });
    };
    if (
      this.sealed ||
      (!this.binding && operation !== 'qualify-launcher') ||
      this.next > HOST_CUSTODY_MAX_SEQUENCE ||
      (this.inputSealed && !hostCustodyCleanup({ operation })) ||
      !Number.isFinite(deadline) ||
      remaining <= 0 ||
      queued + this.pending.size >= 6 * 256
    )
      return refused();
    const expiresAtNs = startedAtNs + BigInt(Math.floor((deadline - now) * 1_000_000));
    if (startedAtNs <= 0n || expiresAtNs > HOST_CUSTODY_MAX_CLOCK_NS) return refused();
    const lane = hostCustodyControl({ operation }) ? this.admissions.control : this.admissions.work;
    return new Promise((resolve) => {
      let settled = false;
      const admission: NativeAdmission = {
        operation,
        ...(probe ? { probe } : {}),
        build,
        deadline,
        expiresAtNs,
        dispatched: false,
        ...(qualification ? { qualification } : {}),
        ...(dispatch ? { dispatch } : {}),
        timer: setTimeout(() => admission.finish({ status: 'refused' }), deadline - now),
        finish: (reply) => {
          if (settled) return;
          probe?.('settled');
          if (probe) allocateProbeReplies.set(reply, probe);
          settled = true;
          clearTimeout(admission.timer);
          const index = lane.indexOf(admission);
          if (index >= 0) lane.splice(index, 1);
          if (!admission.dispatched) qualification?.confirm(true);
          resolve(reply);
          this.resumeAdmission();
        },
      };
      lane.push(admission);
      this.resumeAdmission();
    });
  }

  /** Called when the original output write frees shared bytes, or a reply frees a request slot. */
  resumeAdmission(): void {
    if (this.admitting || this.sealed || !this.binding) return;
    this.admitting = true;
    try {
      for (;;) {
        const lane = this.admissions.control.length
          ? this.admissions.control
          : this.admissions.work;
        const admission = lane[0];
        if (!admission) return;
        const control = hostCustodyControl(admission);
        const capacity =
          this.options.limits.maxPendingRequests -
          (control ? 0 : this.options.limits.reservedControlRequests);
        if (
          admission.deadline <= performance.now() ||
          admission.expiresAtNs <= process.hrtime.bigint() ||
          (this.inputSealed && !hostCustodyCleanup(admission))
        ) {
          admission.finish({ status: 'refused' });
          continue;
        }
        if (this.pending.size >= capacity || this.options.canSend?.(control) === false) return;
        lane.shift();
        admission.probe?.('dequeue');
        clearTimeout(admission.timer);
        let parsed: ReturnType<typeof hostCustodyCallSchema.safeParse>;
        try {
          admission.probe?.('build-start');
          parsed = hostCustodyCallSchema.safeParse(admission.build(admission.deadline));
          admission.probe?.('build-end');
        } catch {
          admission.finish({ status: 'refused' });
          continue;
        }
        if (!parsed.success || parsed.data.operation !== admission.operation) {
          admission.finish({ status: 'refused' });
          continue;
        }
        // dispatch rechecks the original deadline after the lazy builder, without extending it.
        admission.dispatched = true;
        void this.dispatch(
          parsed.data,
          admission.deadline,
          admission.expiresAtNs,
          admission.qualification,
          admission.dispatch,
          admission.probe
        ).then(admission.finish);
      }
    } finally {
      this.admitting = false;
    }
  }

  private dispatch(
    call: HostCustodyCall,
    deadline: number,
    expiresAtNs: bigint,
    qualification?: QualificationSettlement,
    observation?: HostCustodyDispatchObservation,
    probe?: (event: string) => void
  ): Promise<HostCustodyReply> {
    const refused = () => {
      qualification?.confirm(true);
      return Promise.resolve<HostCustodyReply>({ status: 'refused' });
    };
    if (
      this.sealed ||
      !this.binding ||
      this.next > HOST_CUSTODY_MAX_SEQUENCE ||
      (this.inputSealed && !hostCustodyCleanup(call))
    )
      return refused();
    const remaining = Math.min(
      Math.floor(deadline - performance.now()),
      Number((expiresAtNs - process.hrtime.bigint()) / 1_000_000n)
    );
    if (!Number.isFinite(remaining) || remaining <= 0) return refused();
    const control = hostCustodyControl(call);
    if (
      call.operation === 'read' &&
      [...this.pending.values()].some(
        ({ call: other }) =>
          other.operation === 'read' &&
          other.capability === call.capability &&
          other.stream === call.stream
      )
    )
      return refused();
    const id = `custody:${this.binding.hostIncarnation}:${control ? 'control' : 'work'}:${this.next++}`;
    const hintKey = hostCustodyHintKey(call);
    const admittedHint = hintKey ? this.hints.get(hintKey) : undefined;
    const wireCall =
      call.operation === 'allocate'
        ? (() => {
            const { runtimeSourceOrigin, ...original } = call;
            return runtimeSourceOrigin === undefined
              ? original
              : { ...original, runtimeSourceOrigin };
          })()
        : call;
    const frame: RpcRequest = {
      jsonrpc: '2.0',
      id,
      method: HOST_CUSTODY_METHOD,
      params: {
        binding: this.binding,
        call: z.json().parse(wireCall),
        remainingMs: remaining,
        expiresAtNs: expiresAtNs.toString(),
      },
    };
    if (!hostCustodyFrameFits(frame)) return refused();
    return new Promise((resolve) => {
      let returned = false;
      const settle = (reply: HostCustodyReply) => {
        if (!returned) {
          returned = true;
          resolve(
            reply.status === 'completed' && process.hrtime.bigint() >= expiresAtNs
              ? { status: 'unknown' }
              : reply
          );
        }
      };
      const finish = (reply: HostCustodyReply) => {
        probe?.('reply');
        const pending = this.pending.get(id);
        if (!pending) return;
        if (
          qualification &&
          (this.sealed || reply.status === 'unknown' || !qualification.confirm(true))
        ) {
          if (this.sealed) qualification.confirm(false);
          settle({ status: 'unknown' });
          return;
        }
        clearTimeout(pending.timer);
        this.pending.delete(id);
        qualification?.confirm(true);
        if (reply.status === 'completed' && hintKey) {
          const current = this.hints.get(hintKey);
          if (current === admittedHint) this.hints.delete(hintKey);
          else if (current) for (const observer of this.observers) observer(current);
        }
        if (
          reply.status === 'completed' &&
          reply.value.operation === 'release' &&
          reply.value.state === 'released'
        )
          for (const key of this.hints.keys())
            if (key.startsWith(`${call.capability}:`)) this.hints.delete(key);
        settle(reply);
        this.resumeAdmission();
      };
      // A caller timeout is not an ACK: retain its slot, ID and marker until the original reply.
      const expire = () => {
        probe?.('timeout');
        const pending = this.pending.get(id);
        if (!pending) return;
        const left = expiresAtNs - process.hrtime.bigint();
        if (left > 0n) {
          pending.timer = setTimeout(expire, Number((left + 999_999n) / 1_000_000n));
          return;
        }
        settle({ status: 'unknown' });
      };
      const timer = setTimeout(expire, remaining);
      this.pending.set(id, { call, finish, timer, ...(qualification ? { qualification } : {}), ...(probe ? { probe } : {}) });
      try {
        probe?.('guard-start');
        observation?.beforeSend();
        probe?.('guard-end');
      } catch {
        finish({ status: 'refused' });
        return;
      }
      try {
        probe?.('send-start');
        const sent = this.options.send(frame, control);
        probe?.('send-end');
        if (!sent) {
          observation?.notSent();
          finish({ status: 'refused' });
        }
      } catch {
        settle({ status: 'unknown' });
      }
    });
  }

  onReadable(observer: (hint: HostCustodyHint) => void): () => void {
    if (this.sealed || this.observers.size >= this.options.limits.maxPendingRequests)
      throw new Error('Private custody observer unavailable');
    this.observers.add(observer);
    for (const hint of this.hints.values()) observer(hint);
    return () => {
      this.observers.delete(observer);
    };
  }

  /** Returns false only for an ordinary Host request. Malformed private frames fail the transport. */
  receive(value: unknown, frameBytes: number): boolean {
    const candidate = value as { id?: unknown; method?: unknown } | null;
    if (candidate?.method === HOST_CUSTODY_READY_METHOD) {
      const ready = hostCustodyReadySchema.safeParse(value);
      if (frameBytes > HOST_CUSTODY_FRAME_BYTES || !ready.success)
        throw new Error('Invalid private custody readiness');
      if (
        !this.sealed &&
        this.binding &&
        sameHostCustodyBinding(this.binding, ready.data.params.binding)
      ) {
        const hint = ready.data.params.hint;
        const key = `${hint.capability}:${hint.stream}`;
        const previous = this.hints.get(key);
        if (!previous) {
          if (this.hints.size >= HOST_CUSTODY_MAX_ALLOCATIONS * 3)
            throw new Error('Private custody readiness capacity');
        }
        // A pending read can acknowledge only the marker it actually observed.
        this.hints.set(key, hint);
        if (!previous) for (const observer of this.observers) observer(hint);
      }
      return true;
    }
    if (typeof candidate?.id !== 'string' || !candidate.id.startsWith('custody:')) return false;
    const pending = this.pending.get(candidate.id);
    if (!pending) return true; // Old, retired or timed-out reply cannot finish a different request/epoch.
    pending.probe?.('receive');
    const response = hostCustodyResponseSchema.safeParse(value);
    if (
      frameBytes > HOST_CUSTODY_FRAME_BYTES ||
      !response.success ||
      !this.binding ||
      !sameHostCustodyBinding(this.binding, response.data.result.binding)
    )
      throw new Error('Invalid private custody response');
    const reply = response.data.result.reply;
    if (reply.status === 'completed') validateHostCustodyResult(pending.call, reply.value);
    pending.finish(reply);
    return true;
  }

  seal(): void {
    if (this.sealed) return;
    this.sealed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.qualification?.confirm(false);
      pending.finish({ status: 'unknown' });
    }
    for (const admission of [...this.admissions.control, ...this.admissions.work])
      admission.finish({ status: 'refused' });
    this.observers.clear();
    this.hints.clear();
  }

  sealInput(): void {
    this.inputSealed = true;
    for (const admission of [...this.admissions.control, ...this.admissions.work])
      if (!hostCustodyCleanup(admission)) admission.finish({ status: 'refused' });
    this.resumeAdmission();
  }

  /** Input must already be sealed. The caller supplies its original epoch cutoff without renewal. */
  async drainQualifications(parentDeadlineMs: number): Promise<HostCustodySettlement> {
    if ((!this.inputSealed && !this.sealed) || !Number.isFinite(parentDeadlineMs))
      return { confirmed: false };
    const originals = [
      ...this.admissions.work.flatMap((value) =>
        value.qualification ? [value.qualification] : []
      ),
      ...[...this.pending.values()].flatMap((value) =>
        value.qualification ? [value.qualification] : []
      ),
    ];
    if (!originals.length) return { confirmed: true };
    const remaining = Math.max(0, parentDeadlineMs - Date.now());
    const expired = Promise.withResolvers<HostCustodySettlement>();
    const timer = setTimeout(() => {
      for (const original of originals) original.confirm(false);
      expired.resolve({ confirmed: false });
    }, remaining);
    try {
      return await Promise.race([
        expired.promise,
        Promise.all(originals.map((value) => value.result)).then((values) =>
          values.every((value) => value.confirmed)
            ? { confirmed: true as const }
            : { confirmed: false as const }
        ),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
