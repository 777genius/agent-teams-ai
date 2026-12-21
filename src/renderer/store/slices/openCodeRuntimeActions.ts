import { isOpenCodeRuntimeUsable } from '@features/runtime-provider-management';
import {
  classifyAnalyticsError,
  elapsedMsSince,
  recordRuntimeInstallEnd,
} from '@renderer/analytics/productAnalytics';
import { api } from '@renderer/api';
import { createLogger } from '@shared/utils/logger';

import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
} from '../utils/contextScopedRequestEpoch';

import { revokeProviderLaunchAuthority } from './cliInstallerStatusReconciliation';
import { beginOpenCodeRuntimeReplacement } from './openCodeMetadataPublication';

import type { CliInstallerSlice } from './cliInstallerSlice';
import type { OpenCodeRuntimeStatus } from '@shared/types';

type RuntimeState = Pick<
  CliInstallerSlice,
  | 'openCodeRuntimeStatus'
  | 'openCodeRuntimeStatusLoading'
  | 'openCodeRuntimeError'
  | 'cliStatus'
  | 'cliProviderStatusByScope'
  | 'cliProviderStatusScopeRevision'
  | 'cliProviderStatusLoading'
>;
type RuntimeActions = Pick<
  CliInstallerSlice,
  | 'fetchOpenCodeRuntimeStatus'
  | 'installOpenCodeRuntime'
  | 'invalidateOpenCodeRuntimeStatus'
  | 'applyOpenCodeRuntimeProgress'
>;
const logger = createLogger('Store:openCodeRuntime');

function isInstalling(status: OpenCodeRuntimeStatus | null): boolean {
  return (
    status?.state === 'checking' ||
    status?.state === 'downloading' ||
    status?.state === 'installing'
  );
}

function failedStatus(
  previous: OpenCodeRuntimeStatus | null,
  message: string,
  supportOnly = false
): OpenCodeRuntimeStatus {
  return {
    ...previous,
    installed: previous?.installed ?? false,
    source: previous?.source ?? 'missing',
    state: 'failed',
    progress: {
      phase: 'failed',
      detail: supportOnly ? `OpenCode V2 support: ${message}` : message,
    },
    error: message,
  };
}

/** Install/progress observations supersede reads begun under the previous runtime state. */
export function createOpenCodeRuntimeActions(
  set: (state: Partial<RuntimeState>) => void,
  get: () => RuntimeState,
  refreshProviderStatus: () => Promise<void>,
  detachProviderReads: () => void
): RuntimeActions {
  let revision = 0;
  let statusInFlight: Promise<void> | null = null;
  let installInFlight: Promise<void> | null = null;
  let recovery: {
    install: Promise<void>;
    revision: number;
    epoch: number;
    status: OpenCodeRuntimeStatus;
    requested: boolean;
  } | null = null;
  const invalidateReads = (): number => {
    statusInFlight = null;
    recovery = null;
    return ++revision;
  };
  const invalidateProjectScopes = (notify: boolean): void => {
    detachProviderReads();
    const state = get();
    set({
      cliProviderStatusByScope: Object.fromEntries(
        Object.entries(state.cliProviderStatusByScope).filter(
          ([key]) => !key.startsWith('opencode\0')
        )
      ),
      cliProviderStatusLoading: { ...state.cliProviderStatusLoading, opencode: false },
      cliProviderStatusScopeRevision: state.cliProviderStatusScopeRevision + (notify ? 1 : 0),
    });
  };
  const applyProgress = (status: OpenCodeRuntimeStatus): void => {
    invalidateReads();
    set({
      openCodeRuntimeStatus: status,
      openCodeRuntimeError: status.error ?? null,
      openCodeRuntimeStatusLoading: isInstalling(status) || installInFlight !== null,
    });
  };
  const startOptionalStatus = (
    status: OpenCodeRuntimeStatus,
    confirmedRevision: number,
    contextEpoch: number,
    strict = false
  ): void => {
    if (confirmedRevision !== revision || !isContextScopedRequestEpochCurrent(contextEpoch)) return;
    const before = get().openCodeRuntimeStatus;
    if (
      strict &&
      (!before ||
        before.state !== 'ready' ||
        !status.sourceRevision ||
        before.sourceRevision !== status.sourceRevision ||
        before.source !== status.source ||
        !status.installed ||
        !status.version ||
        !status.engineVersion ||
        status.v2Support !== 'ready' ||
        before.installed !== status.installed ||
        before.version !== status.version ||
        before.engineVersion !== status.engineVersion ||
        before.v2Support !== status.v2Support)
    )
      return;
    const sourceRevision = status.sourceRevision;
    if (
      status.state === 'ready' &&
      sourceRevision &&
      isContextScopedRequestEpochCurrent(contextEpoch)
    ) {
      // A direct read avoids joining the installation promise from inside itself.
      void Promise.resolve()
        .then(() => {
          const current = get().openCodeRuntimeStatus;
          if (
            confirmedRevision !== revision ||
            !isContextScopedRequestEpochCurrent(contextEpoch) ||
            (strict &&
              (!current ||
                current.state !== 'ready' ||
                current.sourceRevision !== status.sourceRevision ||
                current.source !== status.source ||
                current.installed !== status.installed ||
                current.version !== status.version ||
                current.engineVersion !== status.engineVersion ||
                current.v2Support !== status.v2Support))
          )
            return null;
          return api.openCodeRuntime.getStatus();
        })
        .then((refreshed) => {
          const current = get().openCodeRuntimeStatus;
          if (
            confirmedRevision !== revision ||
            !isContextScopedRequestEpochCurrent(contextEpoch) ||
            current?.state !== 'ready' ||
            current.sourceRevision !== sourceRevision ||
            !refreshed ||
            refreshed.state !== 'ready' ||
            refreshed.sourceRevision !== sourceRevision ||
            (strict &&
              (!status.installed ||
                !status.version ||
                !status.engineVersion ||
                status.v2Support !== 'ready' ||
                current.source !== status.source ||
                refreshed.source !== status.source ||
                current.installed !== status.installed ||
                current.version !== status.version ||
                current.engineVersion !== status.engineVersion ||
                current.v2Support !== status.v2Support ||
                refreshed.installed !== status.installed ||
                refreshed.version !== status.version ||
                refreshed.engineVersion !== status.engineVersion ||
                refreshed.v2Support !== status.v2Support))
          )
            return;
          const latest =
            refreshed.latestVersion && typeof refreshed.updateAvailable === 'boolean'
              ? {
                  latestVersion: refreshed.latestVersion,
                  updateAvailable: refreshed.updateAvailable,
                }
              : {};
          const compatible =
            status.version &&
            status.engineVersion &&
            status.v2Support === 'ready' &&
            current.version === status.version &&
            current.engineVersion === status.engineVersion &&
            current.v2Support === status.v2Support &&
            refreshed.version === status.version &&
            refreshed.engineVersion === status.engineVersion &&
            refreshed.v2Support === status.v2Support &&
            refreshed.compatibleV2Version
              ? { compatibleV2Version: refreshed.compatibleV2Version }
              : {};
          set({ openCodeRuntimeStatus: { ...current, ...latest, ...compatible } });
        })
        .catch(() => {
          // Optional registry metadata must not change the confirmed installation.
        });
    }
  };
  return {
    applyOpenCodeRuntimeProgress: (status) =>
      applyProgress(
        installInFlight && status.state === 'ready'
          ? {
              ...status,
              state: 'checking',
              progress: {
                phase: 'checking',
                detail: 'Confirming the selected OpenCode runtime...',
              },
            }
          : status
      ),
    fetchOpenCodeRuntimeStatus: async () => {
      if (!api.openCodeRuntime) return;
      if (installInFlight) {
        if (
          recovery &&
          recovery.install === installInFlight &&
          recovery.revision === revision &&
          isContextScopedRequestEpochCurrent(recovery.epoch)
        )
          recovery.requested = true;
        return installInFlight;
      }
      if (statusInFlight) return statusInFlight;
      const current = ++revision;
      set({ openCodeRuntimeStatusLoading: true, openCodeRuntimeError: null });
      const request = Promise.resolve().then(async () => {
        try {
          const status = await api.openCodeRuntime.getStatus();
          if (current !== revision) return;
          set({ openCodeRuntimeStatus: status, openCodeRuntimeError: status.error ?? null });
        } catch (error) {
          if (current !== revision) return;
          const message =
            error instanceof Error ? error.message : 'Failed to check OpenCode runtime status';
          logger.error('Failed to fetch OpenCode runtime status:', error);
          set({
            openCodeRuntimeStatus: failedStatus(get().openCodeRuntimeStatus, message),
            openCodeRuntimeError: message,
          });
        } finally {
          if (current === revision)
            set({ openCodeRuntimeStatusLoading: isInstalling(get().openCodeRuntimeStatus) });
          if (statusInFlight === request) statusInFlight = null;
        }
      });
      statusInFlight = request;
      return request;
    },
    installOpenCodeRuntime: async (options) => {
      if (!api.openCodeRuntime) return;
      // One UI operation owns installation and its follow-up refresh.
      if (installInFlight) return installInFlight;
      const startedAt = Date.now();
      const contextEpoch = captureContextScopedRequestEpoch();
      const previous = get().openCodeRuntimeStatus;
      const finishReplacement = beginOpenCodeRuntimeReplacement(get);
      // Both project and global launch evidence belongs to the previous executable.
      invalidateProjectScopes(false);
      const cliStatus = get().cliStatus;
      if (cliStatus) {
        set({
          cliStatus: {
            ...cliStatus,
            providers: cliStatus.providers.map((provider) =>
              provider.providerId === 'opencode'
                ? revokeProviderLaunchAuthority(provider)
                : provider
            ),
          },
        });
      }
      applyProgress({
        ...previous,
        installed: previous?.installed ?? false,
        source: previous?.source ?? 'missing',
        state: 'checking',
        error: undefined,
        progress: {
          phase: 'checking',
          detail: options?.supportOnly
            ? 'Checking OpenCode V2 support files...'
            : 'Resolving latest OpenCode package...',
        },
      });
      const request = Promise.resolve()
        .then(async () => {
          let status: OpenCodeRuntimeStatus;
          try {
            status = await api.openCodeRuntime.install(options);
          } catch (error) {
            const message =
              error instanceof Error ? error.message : 'Failed to install OpenCode runtime';
            logger.error('Failed to install OpenCode runtime:', error);
            status = failedStatus(get().openCodeRuntimeStatus, message, options?.supportOnly);
          }
          applyProgress(status);
          const success =
            status.installed && status.state === 'ready' && status.v2Support !== 'required';
          recordRuntimeInstallEnd({
            runtime: 'opencode',
            success,
            source: status.source,
            errorClass: success ? 'none' : classifyAnalyticsError(status.error),
            durationMs: elapsedMsSince(startedAt),
          });
          if (isOpenCodeRuntimeUsable(status)) {
            try {
              await api.openCodeRuntime.invalidateStatus();
              const confirmedRevision = revision;
              startOptionalStatus(status, confirmedRevision, contextEpoch);
              await refreshProviderStatus();
            } catch (error) {
              // A catalog refresh cannot turn a completed native installation into a failure.
              logger.warn('OpenCode provider refresh after installation failed:', error);
            }
          }
        })
        .finally(() => {
          const pendingRecovery = recovery?.install === request ? recovery : null;
          if (installInFlight === request) installInFlight = null;
          if (pendingRecovery) recovery = null;
          finishReplacement();
          // Notify once after the bounded follow-up settles, including failure,
          // so selected projects read the installed runtime after all retries.
          invalidateProjectScopes(true);
          set({ openCodeRuntimeStatusLoading: isInstalling(get().openCodeRuntimeStatus) });
          if (pendingRecovery?.requested)
            startOptionalStatus(
              pendingRecovery.status,
              pendingRecovery.revision,
              pendingRecovery.epoch,
              true
            );
        });
      installInFlight = request;
      return request;
    },
    invalidateOpenCodeRuntimeStatus: async (mode) => {
      const current = invalidateReads();
      const installing = installInFlight;
      const epoch = captureContextScopedRequestEpoch();
      await (mode === undefined
        ? api.openCodeRuntime?.invalidateStatus()
        : api.openCodeRuntime?.invalidateStatus(mode));
      if (
        mode === 'cache-only' &&
        installing &&
        installing === installInFlight &&
        current === revision &&
        isContextScopedRequestEpochCurrent(epoch)
      ) {
        const status = get().openCodeRuntimeStatus;
        if (
          status?.state === 'ready' &&
          status.installed &&
          status.sourceRevision &&
          status.version &&
          status.engineVersion &&
          status.v2Support === 'ready'
        )
          recovery = { install: installing, revision: current, epoch, status, requested: false };
      }
      if (current === revision && !installInFlight)
        set({ openCodeRuntimeStatus: null, openCodeRuntimeStatusLoading: false });
    },
  };
}
