import type { CapturedProcessPort } from './CapturedProcess.js';

/** Reconcile only the same Windows allocation under its existing four-attempt custody policy. */
export async function confirmManagedProcessStopped(
  custody: Pick<CapturedProcessPort, 'confirmStopped'>,
  reconcileWindows: boolean,
  deadline?: number
): Promise<boolean> {
  const attempts = reconcileWindows ? 4 : 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    // The original cleanup is still requested even if the caller's deadline has
    // elapsed; no additional reconciliation may start after that deadline.
    if (attempt > 0 && deadline !== undefined && Date.now() >= deadline) return false;
    if (await custody.confirmStopped()) return true;
  }
  return false;
}
