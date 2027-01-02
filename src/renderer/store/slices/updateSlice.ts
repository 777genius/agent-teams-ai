/**
 * Update slice - manages OTA auto-update state and actions.
 */

import { api } from '@renderer/api';
import {
  isPrereleaseVersion,
  normalizeAppVersion,
  shouldOfferAppUpdate,
} from '@shared/utils/appVersion';
import { APP_VERSION } from '@shared/utils/buildMetadata';
import { createLogger } from '@shared/utils/logger';
import { classifyUpdaterFailure } from '@shared/utils/updaterRecovery';

import type { AppState } from '../types';
import type { UpdaterStatus } from '@shared/types';
import type { StateCreator } from 'zustand';

const logger = createLogger('Store:update');

const DISMISSED_VERSION_KEY = 'update:dismissed-version';
const CURRENT_APP_VERSION = normalizeAppVersion(APP_VERSION);

// =============================================================================
// Slice Interface
// =============================================================================

export interface UpdateSlice {
  // State
  updateStatus:
    | 'idle'
    | 'checking'
    | 'available'
    | 'not-available'
    | 'downloading'
    | 'downloaded'
    | 'error';
  availableVersion: string | null;
  releaseNotes: string | null;
  downloadProgress: number;
  updateError: string | null;
  updateOperation: 'check' | 'download' | 'install' | 'rollback' | null;
  showUpdateDialog: boolean;
  showUpdateBanner: boolean;
  dismissedUpdateVersion: string | null;
  rollbackInProgress: boolean;
  isPrereleaseInstall: boolean;

  // Actions
  checkForUpdates: () => void;
  downloadUpdate: () => void;
  installUpdate: () => void;
  rollbackUpdate: () => void;
  retryUpdate: () => void;
  handleUpdaterStatus: (status: UpdaterStatus) => void;
  openUpdateDialog: () => void;
  closeUpdateDialog: () => void;
  dismissUpdateDialog: () => void;
  dismissUpdateBanner: () => void;
}

// =============================================================================
// Slice Creator
// =============================================================================

export const createUpdateSlice: StateCreator<AppState, [], [], UpdateSlice> = (set, get) => {
  let attempt = 0;
  let userOperation: UpdaterStatus['operation'] | null = null;

  const fail = (error: unknown, operation: number): void => {
    if (operation !== attempt) return;
    get().handleUpdaterStatus({
      type: 'error',
      operation: userOperation ?? undefined,
      error: error instanceof Error ? error.message : String(error),
    });
  };

  return {
    // Initial state
    updateStatus: 'idle',
    availableVersion: null,
    releaseNotes: null,
    downloadProgress: 0,
    updateError: null,
    updateOperation: null,
    showUpdateDialog: false,
    showUpdateBanner: false,
    dismissedUpdateVersion: localStorage.getItem(DISMISSED_VERSION_KEY),
    rollbackInProgress: false,
    isPrereleaseInstall: isPrereleaseVersion(CURRENT_APP_VERSION),

    checkForUpdates: () => {
      const current = get().updateStatus;
      if (current === 'downloading' || current === 'downloaded') return;
      const operation = ++attempt;
      userOperation = 'check';
      set({ updateStatus: 'checking', updateError: null, updateOperation: 'check' });
      void api.updater.check().catch((error: unknown) => {
        logger.error('Failed to check for updates:', error);
        fail(error, operation);
      });
    },

    rollbackUpdate: () => {
      const current = get();
      if (current.updateStatus === 'downloading' && current.rollbackInProgress) return;
      const operation = ++attempt;
      userOperation = 'rollback';
      set({
        rollbackInProgress: true,
        updateStatus: 'checking',
        updateOperation: 'rollback',
        updateError: null,
        showUpdateBanner: true,
      });
      void api.updater.rollback().catch((error: unknown) => {
        logger.error('Failed to roll back to stable:', error);
        fail(error, operation);
      });
    },

    downloadUpdate: () => {
      const current = get();
      if (!current.availableVersion || current.updateStatus !== 'available') return;
      const operation = ++attempt;
      userOperation = 'download';
      set({
        updateStatus: 'downloading',
        updateOperation: 'download',
        updateError: null,
        showUpdateDialog: false,
        showUpdateBanner: true,
        downloadProgress: 0,
      });
      void api.updater.download().catch((error: unknown) => {
        logger.error('Failed to download update:', error);
        fail(error, operation);
      });
    },

    installUpdate: () => {
      const current = get();
      if (
        current.updateStatus !== 'downloaded' ||
        current.updateError ||
        current.updateOperation === 'install'
      )
        return;
      const operation = ++attempt;
      userOperation = 'install';
      set({ updateOperation: 'install', updateError: null });
      void api.updater.install().catch((error: unknown) => {
        logger.error('Failed to install update:', error);
        fail(error, operation);
      });
    },

    retryUpdate: () => {
      const current = get();
      if (
        current.updateStatus !== 'error' ||
        !current.updateError ||
        classifyUpdaterFailure(current.updateError) !== 'network'
      )
        return;
      if (current.availableVersion && current.updateOperation === 'download') {
        set({ updateStatus: 'available' });
        get().downloadUpdate();
      } else {
        get().checkForUpdates();
      }
    },

    handleUpdaterStatus: (status) => {
      switch (status.type) {
        case 'checking': {
          const current = get().updateStatus;
          if (current !== 'downloaded' && current !== 'downloading' && current !== 'error') {
            set({ updateStatus: 'checking', updateError: null, updateOperation: 'check' });
          }
          break;
        }
        case 'available': {
          const current = get();
          if (current.updateStatus === 'downloading' || current.updateStatus === 'downloaded') {
            break;
          }

          const nextVersion = status.version ? normalizeAppVersion(status.version) : null;
          const rollback = current.rollbackInProgress;
          if (
            !nextVersion ||
            (!rollback && !shouldOfferAppUpdate(CURRENT_APP_VERSION, nextVersion))
          ) {
            break;
          }

          // A periodic check confirms availability, not recovery from a failed install.
          if (current.updateStatus === 'error' && !rollback) {
            set({
              availableVersion: nextVersion,
              releaseNotes: status.releaseNotes ?? current.releaseNotes,
            });
            break;
          }
          attempt++;
          userOperation = null;
          const isSameKnownVersion = current.availableVersion === nextVersion;
          set({
            updateStatus: 'available',
            availableVersion: nextVersion,
            releaseNotes: status.releaseNotes ?? null,
            updateError: null,
            updateOperation: null,
            showUpdateDialog: rollback ? false : nextVersion !== current.dismissedUpdateVersion,
            showUpdateBanner: rollback || !isSameKnownVersion ? true : current.showUpdateBanner,
          });
          break;
        }
        case 'not-available': {
          const current = get();
          if (current.updateStatus === 'downloading' || current.updateStatus === 'downloaded')
            break;
          // An unrelated periodic result must not hide a recovery dialog.
          if (current.updateStatus === 'error') break;
          attempt++;
          userOperation = null;
          if (current.availableVersion) {
            set({
              updateStatus: 'available',
              updateError: null,
              updateOperation: null,
              rollbackInProgress: false,
            });
          } else {
            set({
              updateStatus: 'not-available',
              availableVersion: null,
              releaseNotes: null,
              updateError: null,
              updateOperation: null,
              showUpdateDialog: false,
              showUpdateBanner: false,
              rollbackInProgress: false,
            });
          }
          break;
        }
        case 'downloading':
          set({
            updateStatus: 'downloading',
            updateOperation: 'download',
            downloadProgress: status.progress?.percent ?? 0,
            updateError: null,
            showUpdateBanner: true,
          });
          break;
        case 'downloaded': {
          const current = get();
          if (
            status.version &&
            !current.rollbackInProgress &&
            !shouldOfferAppUpdate(CURRENT_APP_VERSION, status.version)
          ) {
            break;
          }
          attempt++;
          userOperation = null;
          set({
            updateStatus: 'downloaded',
            updateOperation: null,
            downloadProgress: 100,
            updateError: null,
            showUpdateBanner: true,
            availableVersion: status.version
              ? normalizeAppVersion(status.version)
              : get().availableVersion,
          });
          break;
        }
        case 'error': {
          const current = get();
          const updateError = status.error || 'Unknown error';
          const signatureFailure = classifyUpdaterFailure(updateError) === 'signature';
          const backgroundCheck = status.operation === 'check' && userOperation !== 'check';
          // Checking the feed cannot invalidate an already verified installer.
          if (
            backgroundCheck &&
            (current.updateStatus === 'downloaded' || current.updateStatus === 'downloading') &&
            !signatureFailure
          )
            break;
          // Preserve recovery for the update that failed, including its retry operation.
          if (
            backgroundCheck &&
            current.updateStatus === 'error' &&
            (!signatureFailure || classifyUpdaterFailure(current.updateError ?? '') === 'signature')
          )
            break;
          const operation = status.operation ?? current.updateOperation;
          const showRecovery =
            userOperation !== null ||
            operation === 'download' ||
            operation === 'install' ||
            current.updateStatus === 'downloading' ||
            current.updateStatus === 'downloaded' ||
            status.operation === undefined;
          attempt++;
          userOperation = null;
          set({
            updateStatus: 'error',
            updateError,
            updateOperation: operation ?? null,
            downloadProgress: 0,
            showUpdateDialog: current.showUpdateDialog || showRecovery,
            showUpdateBanner: true,
            rollbackInProgress: false,
          });
          break;
        }
      }
    },

    openUpdateDialog: () => {
      set({ showUpdateDialog: true });
    },

    closeUpdateDialog: () => {
      set({ showUpdateDialog: false });
    },

    dismissUpdateDialog: () => {
      const version = get().availableVersion;
      if (version) {
        localStorage.setItem(DISMISSED_VERSION_KEY, version);
        set({ showUpdateDialog: false, dismissedUpdateVersion: version });
      } else {
        set({ showUpdateDialog: false });
      }
    },

    dismissUpdateBanner: () => {
      set({ showUpdateBanner: false });
    },
  };
};
