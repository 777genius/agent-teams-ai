/**
 * CliInstallWarningBanner — Global warning strip shown below the tab bar
 * when the configured runtime is unavailable.
 *
 * Hidden on Dashboard pages (which have their own detailed CliStatusBanner).
 * Only rendered in Electron mode.
 */

import { useAppTranslation } from '@features/localization/renderer';
import { isElectronMode } from '@renderer/api';
import { HostRuntimeSetupNotice } from '@renderer/components/runtime/HostRuntimeSetupNotice';
import { useStore } from '@renderer/store';
import { AlertTriangle } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

const ConfiguredCliInstallWarningBanner = (): React.JSX.Element | null => {
  const { t } = useAppTranslation('common');
  const cliStatus = useStore(useShallow((s) => s.cliStatus));
  const cliStatusLoading = useStore((s) => s.cliStatusLoading);
  const openDashboard = useStore((s) => s.openDashboard);

  // Returns a primitive boolean — minimizes re-renders
  const isDashboardFocused = useStore((s) => {
    const fp = s.paneLayout.panes.find((p) => p.id === s.paneLayout.focusedPaneId);
    if (!fp) return false;
    if (fp.tabs.length === 0) return true; // empty pane = default DashboardView
    return fp.tabs.find((t) => t.id === fp.activeTabId)?.type === 'dashboard';
  });

  // Hide when: not Electron, status not loaded yet, CLI installed, or dashboard is focused
  if (
    !isElectronMode() ||
    cliStatusLoading ||
    !cliStatus ||
    cliStatus.installed ||
    (!cliStatus.supportsSelfUpdate && !cliStatus.binaryPath) ||
    isDashboardFocused
  ) {
    return null;
  }

  return (
    <div
      className="flex items-center gap-2 border-b px-4 py-2"
      style={{
        backgroundColor: 'var(--warning-bg)',
        borderColor: 'var(--warning-border)',
        color: 'var(--warning-text)',
      }}
    >
      <AlertTriangle className="size-3.5 shrink-0" />
      <span className="text-xs">
        {cliStatus.binaryPath && cliStatus.launchError
          ? `The configured ${cliStatus.displayName} runtime was found but failed to start. Open the Dashboard to repair or reinstall it.`
          : `The configured ${cliStatus.displayName} runtime is not installed. Install it from the Dashboard to enable all features.`}
      </span>
      <button
        onClick={openDashboard}
        className="ml-auto shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-white/5"
        style={{
          borderColor: 'var(--warning-border)',
          color: 'var(--warning-text)',
        }}
      >
        {t('actions.goToDashboard')}
      </button>
    </div>
  );
};

/** Startup repair remains visible even when provider status cannot load on the Dashboard. */
export const CliInstallWarningBanner = (): React.JSX.Element | null => {
  const runtimeHealthFailed = useStore(
    (state) =>
      !state.cliStatusLoading &&
      state.cliStatus?.installed === false &&
      !state.cliStatus.supportsSelfUpdate &&
      !state.cliStatus.binaryPath &&
      Boolean(state.cliStatus.launchError)
  );
  if (!isElectronMode()) return null;
  return (
    <>
      <HostRuntimeSetupNotice
        refreshKey="application-startup"
        runtimeHealthFailed={runtimeHealthFailed}
      />
      <ConfiguredCliInstallWarningBanner />
    </>
  );
};
