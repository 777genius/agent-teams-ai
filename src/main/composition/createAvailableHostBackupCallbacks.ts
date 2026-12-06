import type { DesktopBackendFeature } from '@features/agent-backend/main';

/** An unavailable Host must keep source-write policy closed without blocking app startup. */
export function createAvailableHostBackupCallbacks(
  feature: Pick<DesktopBackendFeature, 'initialize' | 'listBindings'>,
  contextId: () => string,
  isCurrent: () => boolean,
  run: (mode: 'reconcile' | 'snapshot') => Promise<void>
) {
  const ready = () => isCurrent() && feature.listBindings(contextId()).state === 'ready';
  return {
    async startup(): Promise<void> {
      await feature.initialize();
      if (ready()) await run('reconcile');
    },
    async tick(): Promise<void> {
      if (ready()) await run('snapshot');
    },
  };
}
