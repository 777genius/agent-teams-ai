import { HOST_GAP_METHOD } from './contracts.js';

import type {
  HostCloseReason,
  HostLimits,
  HostTransportFailure,
  RpcNotification,
  RpcRequest,
  RpcResponse,
} from './contracts.js';
import type { Writable } from 'node:stream';

/** Upper bound of Host event-loop time one stall check may charge to the reader. */
const READER_STALL_TICK_MS = 250;

/** One in-flight write; bounded priority/data budgets never await a producer. */
export class HostOutput {
  private priority: { frame: Buffer; control: boolean }[] = [];
  private data: Buffer[] = [];
  private priorityBytes = 0;
  private dataBytes = 0;
  private dropped = 0;
  private writing = false;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly output: Writable,
    private readonly limits: HostLimits,
    private readonly fail: (reason: HostCloseReason, failure?: HostTransportFailure) => void,
    private readonly privateCapacity?: () => void
  ) {}

  sendPriority(
    message: RpcResponse | RpcNotification,
    maxFrameBytes = this.limits.maxFrameBytes
  ): boolean {
    if (this.stopped) return false;
    const frame = this.encode(message, maxFrameBytes);
    if (
      !frame ||
      this.priority.length >= this.limits.maxPriorityMessages ||
      this.priorityBytes + frame.length > this.limits.maxPriorityBytes
    ) {
      this.failPriority(frame);
      return false;
    }
    this.priority.push({ frame, control: true });
    this.priorityBytes += frame.length;
    this.pump();
    return true;
  }

  /** Conservative admission for one private frame; the following send is synchronous. */
  canSendPrivate(control: boolean, maxFrameBytes: number): boolean {
    const count = this.limits.maxPriorityMessages -
      (control ? 0 : this.limits.reservedControlRequests);
    const budget = this.limits.maxPriorityBytes - (control ? 0 : this.limits.maxFrameBytes);
    const bytes = Math.min(maxFrameBytes, this.limits.maxFrameBytes) + 1;
    return !this.stopped && this.priority.length < count && this.priorityBytes + bytes <= budget;
  }

  /** Private work shares the existing priority budget and leaves the original control reserve. */
  sendPrivate(message: RpcRequest, control: boolean, maxFrameBytes: number): boolean {
    if (this.stopped) return false;
    const frame = this.encode(message, maxFrameBytes);
    const count =
      this.limits.maxPriorityMessages - (control ? 0 : this.limits.reservedControlRequests);
    const bytes = this.limits.maxPriorityBytes - (control ? 0 : this.limits.maxFrameBytes);
    if (!frame || this.priority.length >= count || this.priorityBytes + frame.length > bytes) {
      if (control) this.failPriority(frame);
      return false;
    }
    this.priority.push({ frame, control });
    this.priorityBytes += frame.length;
    this.pump();
    return true;
  }

  sendData(message: RpcNotification, maxFrameBytes = this.limits.maxFrameBytes): boolean {
    if (this.stopped) return false;
    const frame = this.encode(message, maxFrameBytes);
    if (
      !frame ||
      this.data.length >= this.limits.maxDataNotifications ||
      this.dataBytes + frame.length > this.limits.maxDataBytes
    ) {
      this.dropped = Math.min(Number.MAX_SAFE_INTEGER, this.dropped + this.data.length + 1);
      this.data = [];
      this.dataBytes = 0;
      this.pump();
      return false;
    }
    this.data.push(frame);
    this.dataBytes += frame.length;
    this.pump();
    return true;
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.priority = [];
    this.data = [];
    this.priorityBytes = this.dataBytes = this.dropped = 0;
  }

  private encode(
    message: RpcResponse | RpcNotification | RpcRequest,
    maxFrameBytes = this.limits.maxFrameBytes
  ): Buffer | undefined {
    try {
      const text = JSON.stringify(message);
      if (Buffer.byteLength(text) > Math.min(maxFrameBytes, this.limits.maxFrameBytes))
        return undefined;
      return Buffer.from(`${text}\n`);
    } catch {
      return undefined;
    }
  }

  private failPriority(frame: Buffer | undefined): void {
    this.failWith('priority_overflow', !frame ? 'unencodable-frame'
      : this.priority.length >= this.limits.maxPriorityMessages ? 'priority-count' : 'priority-bytes',
    frame ? { frameBytes: frame.length } : {});
  }

  private failWith(reason: HostTransportFailure['reason'], cause: HostTransportFailure['cause'],
    extra: Pick<HostTransportFailure, 'frameBytes' | 'stalledMs'> = {}): void {
    this.fail(reason, { reason, cause, queuedFrames: this.priority.length + this.data.length,
      queuedBytes: this.priorityBytes + this.dataBytes, ...extra });
  }

  /**
   * A reader stall is charged only in this Host's own responsive time. A late tick means our
   * event loop was blocked (synchronous durable I/O), and the libuv write could not progress
   * meanwhile, so that block must never close the Host as if the reader had stopped.
   */
  private watchReaderStall(frameBytes: number): void {
    // One late tick charges at most a quarter of the budget, never the whole timeout.
    const tickMs = Math.max(1, Math.min(READER_STALL_TICK_MS, Math.floor(this.limits.writeTimeoutMs / 4)));
    let last = performance.now();
    let stalledMs = 0;
    const check = (): void => {
      this.timer = undefined;
      if (this.stopped || !this.writing) return;
      const now = performance.now();
      stalledMs += Math.min(now - last, tickMs);
      last = now;
      if (stalledMs >= this.limits.writeTimeoutMs)
        this.failWith('write_timeout', 'reader-stalled', { frameBytes, stalledMs: Math.round(stalledMs) });
      else this.timer = setTimeout(check, tickMs);
    };
    this.timer = setTimeout(check, tickMs);
  }

  private pump(): void {
    if (this.stopped || this.writing) return;
    const control = this.priority.findIndex((entry) => entry.control);
    let frame: Buffer | undefined = this.priority.splice(control < 0 ? 0 : control, 1)[0]?.frame;
    if (frame) this.priorityBytes -= frame.length;
    else if (this.dropped > 0) {
      frame = this.encode({
        jsonrpc: '2.0',
        method: HOST_GAP_METHOD,
        params: { dropped: this.dropped },
      });
      this.dropped = 0;
    } else {
      frame = this.data.shift();
      if (frame) this.dataBytes -= frame.length;
    }
    if (!frame) return;
    this.writing = true;
    this.watchReaderStall(frame.length);
    try {
      this.output.write(frame, (error) => {
        if (this.timer) clearTimeout(this.timer);
        this.timer = undefined;
        this.writing = false;
        if (this.stopped) return;
        if (error) this.failWith('output_error', 'stream-error');
        else {
          this.pump();
          this.privateCapacity?.();
        }
      });
    } catch {
      this.failWith('output_error', 'stream-error');
    }
  }
}
