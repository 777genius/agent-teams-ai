import { useCallback, useEffect, useRef } from 'react';

import { api } from '@renderer/api';
import { useStore } from '@renderer/store';
import { getCliProviderStatusScopeKey } from '@renderer/store/slices/cliInstallerSlice';
import { hasEffectiveProviderLaunchAuthority } from '@renderer/utils/providerReadiness';
import { refreshCliStatusForCurrentMode } from '@renderer/utils/refreshCliStatus';
import { isProviderModelCatalogExactReady } from '@shared/utils/providerStatusAuthority';

import type { CliInstallationStatus, CliProviderId } from '@shared/types';

/** One automatic attempt per unhealthy episode, reset only by fresh evidence or close.
 * Store requests are deduplicated; failures require manual refresh or reopening.
 * This never grants authority and never replaces project-scoped preparation.
 */
export function useProviderReadinessRevalidation(
  enabled: boolean,
  providerIds: readonly CliProviderId[],
  cliStatus: CliInstallationStatus | null,
  options?: { projectPath?: string | null }
): void {
  const projectPath = options?.projectPath?.trim() || null;
  const scopedStatuses = useStore((s) => (projectPath ? s.cliProviderStatusByScope : null));
  const fetchProvider = useStore((s) => s.fetchCliProviderStatus);
  const providerLoading = useStore((s) => s.cliProviderStatusLoading);
  const statusLoading = useStore((s) => s.cliStatusLoading);
  const bootstrapCliStatus = useStore((s) => s.bootstrapCliStatus);
  const fetchCliStatus = useStore((s) => s.fetchCliStatus);
  const multimodelEnabled = useStore((s) => s.appConfig?.general?.multimodelEnabled ?? true);
  const refreshProvider = useCallback(
    (providerId: CliProviderId) =>
      projectPath
        ? fetchProvider(providerId, { projectPath, silent: true, checkReason: 'launch_preflight' })
        : fetchProvider(providerId),
    [fetchProvider, projectPath]
  );
  const attempted = useRef(new Set<CliProviderId>());
  // An attempt whose refreshed catalog later expires ends that episode (catalog evidence aged out).
  const freshAfterAttempt = useRef(new Set<CliProviderId>());
  const bootstrapAttempted = useRef(false);
  // When a Codex sign-in completes outside the app after failed preflight,
  // revalidate once on the account event without a hidden dashboard poll.
  const codexAuthRechecked = useRef(false);
  const pendingCodexAuthRecheck = useRef(false);
  useEffect(() => {
    attempted.current.clear();
    freshAfterAttempt.current.clear();
    codexAuthRechecked.current = false;
    pendingCodexAuthRecheck.current = false;
  }, [projectPath]);
  useEffect(() => {
    if (!enabled || !providerIds.includes('codex')) {
      codexAuthRechecked.current = false;
      pendingCodexAuthRecheck.current = false;
      return;
    }
    return api.onCodexAccountSnapshotChanged?.((_event, snapshot) => {
      const signedIn =
        snapshot.managedAccount?.type === 'chatgpt' && snapshot.login.status === 'idle';
      if (!signedIn) {
        codexAuthRechecked.current = false;
        pendingCodexAuthRecheck.current = false;
        return;
      }
      const codex = projectPath
        ? scopedStatuses?.[getCliProviderStatusScopeKey('codex', projectPath)]
        : cliStatus?.providers.find((provider) => provider.providerId === 'codex');
      if (
        codexAuthRechecked.current ||
        !attempted.current.has('codex') ||
        hasEffectiveProviderLaunchAuthority(codex)
      )
        return;
      if (statusLoading || providerLoading.codex || codex?.modelCatalogRefreshState === 'loading') {
        pendingCodexAuthRecheck.current = true;
        return;
      }
      pendingCodexAuthRecheck.current = false;
      codexAuthRechecked.current = true;
      void refreshProvider('codex').catch(() => undefined);
    });
  }, [
    cliStatus,
    enabled,
    projectPath,
    providerIds,
    providerLoading.codex,
    refreshProvider,
    scopedStatuses,
    statusLoading,
  ]);

  useEffect(() => {
    if (
      !pendingCodexAuthRecheck.current ||
      !enabled ||
      !providerIds.includes('codex') ||
      statusLoading ||
      providerLoading.codex
    )
      return;
    const codex = projectPath
      ? scopedStatuses?.[getCliProviderStatusScopeKey('codex', projectPath)]
      : cliStatus?.providers.find((provider) => provider.providerId === 'codex');
    if (codex?.modelCatalogRefreshState === 'loading') return;
    pendingCodexAuthRecheck.current = false;
    if (
      codexAuthRechecked.current ||
      !attempted.current.has('codex') ||
      hasEffectiveProviderLaunchAuthority(codex)
    )
      return;
    codexAuthRechecked.current = true;
    void refreshProvider('codex').catch(() => undefined);
  }, [
    cliStatus,
    enabled,
    projectPath,
    providerIds,
    providerLoading.codex,
    refreshProvider,
    scopedStatuses,
    statusLoading,
  ]);

  useEffect(() => {
    if (!enabled) {
      attempted.current.clear();
      freshAfterAttempt.current.clear();
      bootstrapAttempted.current = false;
      return;
    }
    if (!cliStatus && !statusLoading && !bootstrapAttempted.current) {
      bootstrapAttempted.current = true;
      void refreshCliStatusForCurrentMode({
        multimodelEnabled,
        bootstrapCliStatus,
        fetchCliStatus,
      });
    }
    if (!multimodelEnabled || !cliStatus?.installed || statusLoading) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = (): void => {
      const now = Date.now();
      let nextExpiry = Infinity;
      for (const providerId of providerIds) {
        const provider = projectPath
          ? scopedStatuses?.[getCliProviderStatusScopeKey(providerId, projectPath)]
          : cliStatus.providers.find((item) => item.providerId === providerId);
        if (provider && hasEffectiveProviderLaunchAuthority(provider, now)) {
          attempted.current.delete(providerId);
          nextExpiry = Math.min(nextExpiry, Date.parse(provider.modelCatalog!.staleAt));
          continue;
        }
        // A provider without launch authority (e.g. a compatible model not yet tested) still keeps a
        // fresh catalog after its attempt; revalidate at that catalog's expiry instead of never again.
        if (attempted.current.has(providerId)) {
          if (provider && isProviderModelCatalogExactReady(provider, now)) {
            freshAfterAttempt.current.add(providerId);
            nextExpiry = Math.min(nextExpiry, Date.parse(provider.modelCatalog!.staleAt));
            continue;
          }
          // A refresh in flight is not an expired catalog: ending the episode here re-requested the
          // status as soon as it settled, in a loop.
          if (providerLoading[providerId] || provider?.modelCatalogRefreshState === 'loading')
            continue;
          if (freshAfterAttempt.current.delete(providerId)) attempted.current.delete(providerId);
        }
        if (
          providerLoading[providerId] ||
          provider?.modelCatalogRefreshState === 'loading' ||
          attempted.current.has(providerId)
        )
          continue;
        attempted.current.add(providerId);
        void refreshProvider(providerId).catch(() => {
          // The store owns visible errors. Do not turn failure into an automatic loop.
        });
      }
      if (Number.isFinite(nextExpiry)) {
        timer = setTimeout(check, Math.min(Math.max(1, nextExpiry - now), 2_147_483_647));
      }
    };
    check();
    return () => clearTimeout(timer);
  }, [
    bootstrapCliStatus,
    cliStatus,
    enabled,
    fetchCliStatus,
    fetchProvider,
    multimodelEnabled,
    providerIds,
    providerLoading,
    projectPath,
    refreshProvider,
    scopedStatuses,
    statusLoading,
  ]);
}
