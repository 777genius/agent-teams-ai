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
import { traceOpenCodeInstallStage } from './openCodeInstallTrace';
import { beginOpenCodeRuntimeReplacement } from './openCodeMetadataPublication';

import type { CliInstallerSlice } from './cliInstallerSlice';
import type { OpenCodeRuntimeStatus } from '@shared/types';

/** True while one UI-owned install/repair and its follow-up refresh run; background reads never set it. */
export interface OpenCodeInstallFlag {
  openCodeRuntimeInstallInFlight?: boolean;
}
type RuntimeState = Pick<
  CliInstallerSlice,
  | 'openCodeRuntimeStatus'
  | 'openCodeRuntimeStatusLoading'
  | 'openCodeRuntimeError'
  | 'cliStatus'
  | 'cliProviderStatusByScope'
  | 'cliProviderStatusScopeRevision'
  | 'cliProviderStatusLoading'
> &
  OpenCodeInstallFlag;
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
  /** `attempts` bounds the provider model refresh; omitted means the default retry budget. */
  refreshProviderStatus: (attempts?: number) => Promise<void>,
  detachProviderReads: () => void
): RuntimeActions {
  let revision = 0;
  let statusInFlight: Promise<void> | null = null;
  let installInFlight: Promise<void> | null = null;
  interface InstallEvidence {
    install: Promise<void>;
    revision: number;
    epoch: number;
    status: OpenCodeRuntimeStatus;
  }
  let installEvidence: InstallEvidence | null = null;
  let recovery: (InstallEvidence & { continuation?: Promise<void> }) | null = null;
  const invalidateReads = (preserveInstallEvidence = false): number => {
    statusInFlight = null;
    recovery = null;
    if (!preserveInstallEvidence) installEvidence = null;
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
      openCodeRuntimeInstallInFlight: isInstalling(status) || installInFlight !== null,
    });
  };
  const sameIdentity = (
    status: OpenCodeRuntimeStatus,
    value: OpenCodeRuntimeStatus | null | undefined
  ): boolean =>
    Boolean(
      value &&
      value.state === 'ready' &&
      status.installed &&
      status.sourceRevision &&
      status.version &&
      status.engineVersion &&
      status.v2Support === 'ready' &&
      value.installed === status.installed &&
      value.sourceRevision === status.sourceRevision &&
      value.source === status.source &&
      value.version === status.version &&
      value.engineVersion === status.engineVersion &&
      value.v2Support === status.v2Support
    );
  const startOptionalStatus = async (
    status: OpenCodeRuntimeStatus,
    confirmedRevision: number,
    contextEpoch: number,
    strict = false
  ): Promise<void> => {
    if (confirmedRevision !== revision || !isContextScopedRequestEpochCurrent(contextEpoch)) return;
    if (strict && !sameIdentity(status, get().openCodeRuntimeStatus)) return;
    const sourceRevision = status.sourceRevision;
    if (
      status.state === 'ready' &&
      sourceRevision &&
      isContextScopedRequestEpochCurrent(contextEpoch)
    ) {
      // A direct read avoids joining the installation promise from inside itself.
      await Promise.resolve()
        .then(() => {
          const current = get().openCodeRuntimeStatus;
          if (
            confirmedRevision !== revision ||
            !isContextScopedRequestEpochCurrent(contextEpoch) ||
            (strict && !sameIdentity(status, current))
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
            (strict && (!sameIdentity(status, current) || !sameIdentity(status, refreshed)))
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
      if (recovery) {
        const selected = recovery;
        if (
          selected.revision === revision &&
          isContextScopedRequestEpochCurrent(selected.epoch) &&
          sameIdentity(selected.status, get().openCodeRuntimeStatus)
        ) {
          if (!selected.continuation && selected.install === installInFlight) {
            selected.continuation = selected.install
              .then(async () => {
                if (installInFlight !== null) return;
                await startOptionalStatus(selected.status, selected.revision, selected.epoch, true);
              })
              .finally(() => {
                if (recovery === selected) recovery = null;
              });
          }
          if (selected.continuation) return selected.continuation;
        } else recovery = null;
      }
      if (installInFlight) return installInFlight;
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
            traceOpenCodeInstallStage('install-requested');
            status = await api.openCodeRuntime.install(options);
          } catch (error) {
            const message =
              error instanceof Error ? error.message : 'Failed to install OpenCode runtime';
            logger.error('Failed to install OpenCode runtime:', error);
            status = failedStatus(get().openCodeRuntimeStatus, message, options?.supportOnly);
          }
          traceOpenCodeInstallStage('install-returned');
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
            const installStatusRevision = revision;
            try {
              await api.openCodeRuntime.invalidateStatus();
              traceOpenCodeInstallStage('invalidate-returned');
              const confirmedRevision = revision;
              if (
                installStatusRevision === revision &&
                installInFlight === request &&
                isContextScopedRequestEpochCurrent(contextEpoch) &&
                status.state === 'ready' &&
                status.installed &&
                status.sourceRevision &&
                status.version &&
                status.engineVersion &&
                status.v2Support === 'ready'
              )
                installEvidence = { install: request, revision, epoch: contextEpoch, status };
              // A verified V2 support repair of the same ready source needs the provider
              // catalog first; optional registry metadata follows it.
              const repairReadySource =
                options?.supportOnly === true &&
                previous?.state === 'ready' &&
                previous.installed &&
                previous.version?.startsWith('2.') &&
                previous.v2Support === 'ready' &&
                Boolean(status.sourceRevision) &&
                previous.sourceRevision === status.sourceRevision &&
                status.state === 'ready' &&
                status.version?.startsWith('2.') &&
                status.v2Support === 'ready';
              if (!repairReadySource)
                void startOptionalStatus(status, confirmedRevision, contextEpoch);
              try {
                traceOpenCodeInstallStage('provider-refresh-started');
                // The same ready source keeps its models: one read confirms it, retrying only waits.
                await refreshProviderStatus(repairReadySource ? 1 : undefined);
                traceOpenCodeInstallStage('provider-refresh-returned');
              } catch (error) {
                traceOpenCodeInstallStage('provider-refresh-failed');
                throw error;
              } finally {
                if (repairReadySource)
                  void startOptionalStatus(status, confirmedRevision, contextEpoch);
              }
            } catch (error) {
              // A catalog refresh cannot turn a completed native installation into a failure.
              logger.warn('OpenCode provider refresh after installation failed:', error);
            }
          }
        })
        .finally(() => {
          if (installInFlight === request) installInFlight = null;
          if (recovery?.install === request && !recovery.continuation) recovery = null;
          if (installEvidence?.install === request) installEvidence = null;
          traceOpenCodeInstallStage('install-settled');
          finishReplacement();
          // Notify once after the bounded follow-up settles, including failure,
          // so selected projects read the installed runtime after all retries.
          invalidateProjectScopes(true);
          set({
            openCodeRuntimeStatusLoading: isInstalling(get().openCodeRuntimeStatus),
            openCodeRuntimeInstallInFlight: isInstalling(get().openCodeRuntimeStatus),
          });
        });
      installInFlight = request;
      return request;
    },
    invalidateOpenCodeRuntimeStatus: async (mode) => {
      const eligible = installEvidence;
      const current = invalidateReads(mode === 'cache-only');
      const installing = installInFlight;
      const epoch = captureContextScopedRequestEpoch();
      await (mode === undefined
        ? api.openCodeRuntime?.invalidateStatus()
        : api.openCodeRuntime?.invalidateStatus(mode));
      if (
        mode === 'cache-only' &&
        eligible &&
        installing === eligible.install &&
        installing === installInFlight &&
        current === revision &&
        epoch === eligible.epoch &&
        isContextScopedRequestEpochCurrent(epoch)
      ) {
        installEvidence = { ...eligible, revision: current };
        recovery = { ...installEvidence };
      }
      if (current === revision && !installInFlight)
        set({ openCodeRuntimeStatus: null, openCodeRuntimeStatusLoading: false });
    },
  };
}
