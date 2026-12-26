import { useEffect, useState, useSyncExternalStore } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { api } from '@renderer/api';
import { Button } from '@renderer/components/ui/button';
import { useStore } from '@renderer/store';
import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
  subscribeContextScopedRequestEpoch,
} from '@renderer/store/utils/contextScopedRequestEpoch';

import type { HostUnavailableReason } from '@features/agent-backend/contracts';

/** Explains startup failures without asking users to install internal app components. */
export const HostRuntimeSetupNotice = ({
  refreshKey,
  runtimeHealthFailed = false,
}: Readonly<{
  refreshKey: string;
  runtimeHealthFailed?: boolean;
}>): React.JSX.Element | null => {
  const { t } = useAppTranslation('dashboard');
  const contextId = useStore((state) => state.activeContextId);
  const switching = useStore((state) => state.isContextSwitching);
  const epoch = useSyncExternalStore(
    subscribeContextScopedRequestEpoch,
    captureContextScopedRequestEpoch
  );
  const [observed, setObserved] = useState<{
    contextId: string;
    epoch: number;
    reason: HostUnavailableReason;
  }>();
  const [health, setHealth] = useState<{ contextId: string; epoch: number; failed: boolean }>();
  const [restarting, setRestarting] = useState(false);
  const [restartFailed, setRestartFailed] = useState(false);
  useEffect(() => {
    let current = true;
    setObserved(undefined);
    if (switching) return;
    void api.agentBackend?.getConnections().then(
      (snapshot) => {
        if (current && isContextScopedRequestEpochCurrent(epoch))
          setObserved(
            snapshot.unavailableReason
              ? { contextId, epoch, reason: snapshot.unavailableReason }
              : undefined
          );
      },
      () => {
        /* A failed read is not evidence of a missing component. */
      }
    );
    return () => {
      current = false;
    };
  }, [refreshKey, contextId, switching, epoch]);
  useEffect(() => {
    let current = true;
    setHealth(undefined);
    if (switching || !runtimeHealthFailed || !api.cliInstaller) return;
    // The global CLI snapshot can outlive its context. Confirm only its health
    // warning through a fresh scoped read; defer all provider/auth discovery.
    void api.cliInstaller.getStatus({ providerStatusMode: 'defer' }).then(
      (status) => {
        if (current && isContextScopedRequestEpochCurrent(epoch))
          setHealth({
            contextId,
            epoch,
            failed:
              !status.installed &&
              !status.supportsSelfUpdate &&
              !status.binaryPath &&
              Boolean(status.launchError),
          });
      },
      () => {
        /* An unavailable health read cannot affirm a startup failure. */
      }
    );
    return () => {
      current = false;
    };
  }, [runtimeHealthFailed, contextId, switching, epoch]);
  const currentHealthFailed =
    !switching &&
    health &&
    health.contextId === contextId &&
    health.epoch === epoch &&
    health.failed;
  const observedReason =
    !switching && observed && observed.contextId === contextId && observed.epoch === epoch
      ? observed.reason
      : undefined;
  const reason = observedReason ?? (currentHealthFailed ? 'initialization-failed' : undefined);
  if (!reason) return null;
  const missingComponent =
    reason === 'node-missing' ||
    reason === 'host-entry-missing' ||
    reason === 'providers-unavailable';
  const restart = async () => {
    if (restarting) return;
    setRestarting(true);
    setRestartFailed(false);
    try {
      await api.windowControls.relaunch();
    } catch {
      setRestartFailed(true);
    } finally {
      setRestarting(false);
    }
  };
  return (
    <div role="alert" className="mb-3 space-y-2 rounded-md border p-3 text-xs">
      <p>
        {reason === 'opencode-support-missing'
          ? t('cliStatus.hostSetup.opencodeSupportMissing', {
              defaultValue:
                'OpenCode V2 setup is missing or broken, so teams can\'t start. In the OpenCode section, click "Finish OpenCode V2 setup" or "Reinstall V2 support", then restart the app. Your teams are not affected.',
            })
          : reason === 'account-settings-changed'
            ? t('cliStatus.hostSetup.accountSettingsChanged', {
                defaultValue:
                  "Your provider accounts changed after these teams were set up, so they can't start. Sign back in with the accounts you used before, then restart the app. Your teams are not affected.",
              })
            : missingComponent
              ? t('cliStatus.hostSetup.missingComponents', {
                  defaultValue:
                    "Some app files are missing, so teams can't start. Download and install the latest version of the app to fix this. Your teams are not affected.",
                })
              : t('cliStatus.hostSetup.preparationFailed', {
                  defaultValue:
                    "Teams couldn't start. Restart the app to try again. Your teams are not affected.",
                })}
      </p>
      {missingComponent ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            void api.openExternal('https://github.com/777genius/agent-teams-ai/releases/latest')
          }
        >
          {t('cliStatus.hostSetup.downloadApp', { defaultValue: 'Download latest version' })}
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={restarting}
          onClick={() => void restart()}
        >
          {restarting
            ? t('cliStatus.hostSetup.restarting', { defaultValue: 'Restarting…' })
            : t('cliStatus.hostSetup.restartApp', { defaultValue: 'Restart app' })}
        </Button>
      )}
      {restartFailed ? (
        <p role="status">
          {t('cliStatus.hostSetup.restartFailed', {
            defaultValue: "Couldn't restart the app. Close it and open it again.",
          })}
        </p>
      ) : null}
    </div>
  );
};
