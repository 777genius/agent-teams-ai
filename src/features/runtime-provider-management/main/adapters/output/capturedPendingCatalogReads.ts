import type { CapturedProviderManagement } from '@features/agent-backend/main';

type CatalogPayload = Parameters<CapturedProviderManagement['request']>[1];

/**
 * Concurrent UI surfaces (provider panel, account choices, runtime status) ask for the same
 * native catalog at once. Each read cold-starts a child, so identical reads that are still
 * pending on the same captured owner/profile/revision share one Host request. Nothing is kept
 * after it settles: the next read always asks the Host again.
 */
export function createPendingCatalogReads() {
  const pending = new Map<
    string,
    { origin: CapturedProviderManagement; promise: Promise<unknown> }
  >();
  return async function readCatalog(
    target: CapturedProviderManagement,
    payload: CatalogPayload
  ): Promise<Awaited<ReturnType<CapturedProviderManagement['request']>>> {
    const key = JSON.stringify([target.targetId, target.profileId, target.configRevision, payload]);
    let entry = pending.get(key);
    // A retired capture must not feed a read that was started for another context.
    if (!entry || !entry.origin.isCurrent()) {
      entry = { origin: target, promise: target.request('catalog', payload) };
      pending.set(key, entry);
      const started = entry;
      void started.promise
        .finally(() => {
          if (pending.get(key) === started) pending.delete(key);
        })
        .catch(() => undefined);
    }
    // Callers keep their own currentness checks after the read, exactly as before.
    return (await entry.promise) as Awaited<ReturnType<CapturedProviderManagement['request']>>;
  };
}
