import { atomicWriteSync as writeSync } from '@agent-teams/legacy-agent-host/lifecycle';
import {
  atomicWriteAsync as writeAsync,
  type AtomicWriteOptions,
} from '@agent-teams/task-change-ledger/review-io';

export * from './durablePathOperations';
export { renamePathWithRetrySync } from '@agent-teams/legacy-agent-host/lifecycle';
export type {
  AtomicCreateResult,
  ExpectedTextFileIdentity,
  ReviewFileTransactionDescriptor,
  ReviewFileTransactionKind,
} from '@agent-teams/task-change-ledger/review-io';
export type { AtomicWriteOptions } from '@agent-teams/task-change-ledger/review-io';
export {
  atomicCreateAsync,
  cleanupAtomicCreateTempLinks,
  executeReviewFileTransaction,
  finalizePreparedReviewFileTransaction,
  finalizeReviewFileTransaction,
  inspectReviewFileTransaction,
  isOwnedReviewFileTransactionHardlink,
  prepareReviewFileTransaction,
  resumePreparedReviewFileTransaction,
} from '@agent-teams/task-change-ledger/review-io';
export {
  renamePathWithRetry,
  syncDirectoryDurably,
  unlinkPathDurably,
} from '@agent-teams/task-change-ledger/review-io';

export async function atomicWriteAsync(
  targetPath: string,
  data: string | Buffer,
  options: AtomicWriteOptions = {}
): Promise<void> {
  return writeAsync(targetPath, data, options);
}

export function atomicWriteSync(
  targetPath: string,
  data: string | Buffer,
  options: { mode?: number } = {}
): void {
  writeSync(targetPath, data, options);
}
