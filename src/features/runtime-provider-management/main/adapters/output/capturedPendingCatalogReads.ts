import type { CapturedProviderManagement } from '@features/agent-backend/main';

type CatalogPayload = Parameters<CapturedProviderManagement['request']>[1];
type CatalogReply = Awaited<ReturnType<CapturedProviderManagement['request']>>;

interface PendingRead {
  origin: CapturedProviderManagement;
  promise: Promise<CatalogReply>;
}

/**
 * Settings surfaces (provider panel, account choices, directory, runtime status) ask for the same
 * native catalog at once, and each read cold-starts a child. Identical reads that are still
 * pending on the same captured owner/profile/revision share one Host request. Nothing is kept
 * after a read settles. The map is process-wide because status ports are created per IPC call.
 */
const pending = new Map<string, PendingRead>();
let epoch = 0;

/**
 * Every credential, OAuth, preference or configuration write calls this before it starts and
 * after it settles: a read begun before the write is never joined by a reader that follows it.
 */
export function invalidatePendingCatalogReads(): void {
  epoch += 1;
}

export async function readPendingCatalog(
  target: CapturedProviderManagement,
  payload: CatalogPayload
): Promise<CatalogReply> {
  const key = JSON.stringify([
    epoch,
    target.targetId,
    target.profileId,
    target.configRevision,
    payload,
  ]);
  let entry = pending.get(key);
  // A retired capture must not feed a read that was started for another context.
  if (!entry || !entry.origin.isCurrent()) {
    const started: PendingRead = { origin: target, promise: target.request('catalog', payload) };
    pending.set(key, started);
    void started.promise
      .finally(() => {
        if (pending.get(key) === started) pending.delete(key);
      })
      .catch(() => undefined);
    entry = started;
  }
  try {
    return await entry.promise;
  } catch (error) {
    // The read belonged to a context that has since retired; its refusal is not ours.
    if (entry.origin !== target && !entry.origin.isCurrent() && target.isCurrent())
      return target.request('catalog', payload);
    throw error;
  }
}
