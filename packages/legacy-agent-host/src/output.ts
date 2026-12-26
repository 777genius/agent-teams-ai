import { HOST_GAP_METHOD } from './contracts.js';
import { watchWriteStall } from './writeStall.js';

import type {
  HostCloseReason,
  HostLimits,
  HostTransportFailure,
  RpcNotification,
  RpcRequest,
  RpcResponse,
} from './contracts.js';
import type { WriteStallWatch } from './writeStall.js';
import type { Writable } from 'node:stream';

interface ResponseTicket {
  wake: () => void;
}

/** One in-flight write; control/data budgets never await a producer; only completed responses wait FIFO for space. */
export class HostOutput {
  private priority: { frame: Buffer; control: boolean }[] = [];
  private data: Buffer[] = [];
  private priorityBytes = 0;
  private dataBytes = 0;
  private dropped = 0;
  private writing = false;
  private stopped = false;
  private stall: WriteStallWatch | undefined;
  private responseQueue: ResponseTicket[] = [];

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

  /**
   * Response admission. A completed handler result waits for queue space instead of failing the
   * Host: a slow reader is still fail-closed by the write-stall watchdog, but a brief reader delay
   * must not turn several finite replies into `priority_overflow`. A reply that can never be
   * encoded still fails closed immediately. Known limit: many in-flight large replies can hold work-lane
   * slots while the reader is slow; callers then see a deadline refusal (fail-closed), not a Host close.
   */
  async sendResponse(message: RpcResponse, maxFrameBytes = this.limits.maxFrameBytes): Promise<boolean> {
    const frame = this.encode(message, maxFrameBytes);
    if (!frame || frame.length > this.limits.maxPriorityBytes) {
      // A frame above the whole budget could never be admitted: fail closed instead of waiting forever.
      this.failPriority(frame);
      return false;
    }
    const fits = (): boolean =>
      this.priority.length < this.limits.maxPriorityMessages &&
      this.priorityBytes + frame.length <= this.limits.maxPriorityBytes;
    if (!this.stopped && (this.responseQueue.length > 0 || !fits())) {
      // Strict FIFO: only the queue head is admitted, so a large reply is never starved by small ones.
      const ticket: ResponseTicket = { wake: () => undefined };
      this.responseQueue.push(ticket);
      while (!this.stopped && (this.responseQueue[0] !== ticket || !fits()))
        await new Promise<void>((resolve) => { ticket.wake = resolve; });
      this.responseQueue = this.responseQueue.filter((entry) => entry !== ticket);
      if (this.stopped) return false;
      this.priority.push({ frame, control: true });
      this.priorityBytes += frame.length;
      this.pump();
      this.responseQueue[0]?.wake();
      return true;
    }
    if (this.stopped) return false;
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
    this.stall?.stop();
    this.priority = [];
    this.data = [];
    this.priorityBytes = this.dataBytes = this.dropped = 0;
    for (const ticket of this.responseQueue) ticket.wake();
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

  private pump(): void {
    if (this.stopped || this.writing) return;
    const control = this.priority.findIndex((entry) => entry.control);
    let frame: Buffer | undefined = this.priority.splice(control < 0 ? 0 : control, 1)[0]?.frame;
    if (frame) {
      this.priorityBytes -= frame.length;
      this.responseQueue[0]?.wake();
    } else if (this.dropped > 0) {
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
    const frameBytes = frame.length;
    try {
      this.output.write(frame, (error) => {
        this.stall?.stop();
        this.stall = undefined;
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
      return;
    }
    // Same rule as the Desktop writer: only a lack of write progress in our responsive time.
    if (!this.stopped && this.writing)
      this.stall = watchWriteStall(this.output, this.limits.writeTimeoutMs, (stalledMs) =>
        this.failWith('write_timeout', 'reader-stalled', { frameBytes, stalledMs })
      );
  }
}
