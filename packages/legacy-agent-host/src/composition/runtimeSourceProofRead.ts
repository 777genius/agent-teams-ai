import { ManagementCommandError } from '../management/commandRecords.js';

export function held(): never {
  throw new ManagementCommandError('held');
}

export const originalReadToken = Symbol('prepared-runtime-source-original-read');

/** Issued only for one pure identity tuple read; never passed to an original/user callback. */
export class OriginalProofRead {
  #live = true;
  constructor(readonly parents: ReadonlySet<() => void>) {}
  static includes(read: OriginalProofRead | undefined, parent: () => void): boolean {
    return this.live(read) && read.parents.has(parent);
  }
  static live(read: OriginalProofRead | undefined): read is OriginalProofRead {
    return typeof read === 'object' && read !== null && #live in read && read.#live;
  }
  close(): void { this.#live = false; }
}
export function checkOriginal(parent: () => void, read?: OriginalProofRead): void {
  if (read !== undefined) {
    if (!OriginalProofRead.includes(read, parent)) held();
  } else checkVoid(parent);
}

export function checkVoid(check: () => void): void {
  const result: unknown = check();
  if (result !== undefined) {
    void Promise.resolve(result).catch(() => {});
    held();
  }
}

