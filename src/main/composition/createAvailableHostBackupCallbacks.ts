import type { DesktopBackendFeature } from '@features/agent-backend/main';

/** An unavailable Host must keep source-write policy closed without blocking app startup. */
export function createAvailableHostBackupCallbacks(
  feature: Pick<DesktopBackendFeature, 'initialize' | 'listBindings'>,
  contextId: () => string,
  isCurrent: () => boolean,
  run: (mode: 'reconcile' | 'snapshot') => Promise<void>
) {
  const ready = () => isCurrent() && feature.listBindings(contextId()).state === 'ready';
  const hostUnavailable = (error: unknown): boolean =>
    error instanceof Error &&
    error.name === 'BackendRoutingError' &&
    'code' in error &&
    error.code === 'unavailable' &&
    'outcome' in error &&
    error.outcome === 'not-dispatched';
  let reconciliationDeferred = false;
  const reconcile = async (): Promise<boolean> => {
    try {
      await run('reconcile');
      reconciliationDeferred = false;
      return true;
    } catch (error) {
      if (!hostUnavailable(error)) throw error;
      reconciliationDeferred = true;
      return false;
    }
  };
  return {
    async startup(): Promise<void> {
      await feature.initialize();
      if (ready()) await reconcile();
    },
    async tick(): Promise<void> {
      if (!ready()) return;
      if (reconciliationDeferred && !(await reconcile())) return;
      await run('snapshot');
    },
  };
}
