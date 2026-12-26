export type StoppedSourceRefusalReason =
  | 'unavailable'
  | 'not-eligible'
  | 'source-changed'
  | 'imported-to-host';

export class StoppedSourceRefusal extends Error {
  constructor(readonly reason: StoppedSourceRefusalReason) {
    super(
      reason === 'imported-to-host'
        ? 'This team was moved to Host. Restart the app without AGENT_TEAMS_BACKEND=legacy to launch it.'
        : 'Stopped Team source operation is unavailable'
    );
  }
}

/** One Main queue per physical source: detached import publication and legacy Launch never overlap. */
export class StoppedSourceOperationQueue {
  private readonly tails = new Map<string, Promise<void>>();
  private sealed = false;

  /** The caller must use the SAME physical source key for every operation on one source. */
  async run<T>(sourceKey: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(sourceKey) ?? Promise.resolve();
    let release!: () => void;
    const tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.tails.set(sourceKey, tail);
    await previous;
    try {
      if (this.sealed) throw new StoppedSourceRefusal('unavailable');
      return await operation();
    } finally {
      release();
      if (this.tails.get(sourceKey) === tail) this.tails.delete(sourceKey);
    }
  }

  /** Seals admission; queued operations settle without running. */
  async shutdown(): Promise<void> {
    this.sealed = true;
    await Promise.allSettled([...this.tails.values()]);
  }
}
