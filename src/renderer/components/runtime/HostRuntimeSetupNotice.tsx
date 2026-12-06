import { useEffect, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { api } from '@renderer/api';
import { Button } from '@renderer/components/ui/button';

import type { HostUnavailableReason } from '@features/agent-backend/contracts';

/** Explains startup failures without asking users to install internal app components. */
export function HostRuntimeSetupNotice({
  refreshKey,
}: {
  refreshKey: string;
}): React.JSX.Element | null {
  const { t } = useAppTranslation('dashboard');
  const [reason, setReason] = useState<HostUnavailableReason>();
  const [restarting, setRestarting] = useState(false);
  const [restartFailed, setRestartFailed] = useState(false);
  useEffect(() => {
    let current = true;
    setReason(undefined);
    void api.agentBackend?.getConnections().then(
      (snapshot) => {
        if (current) setReason(snapshot.unavailableReason);
      },
      () => {
        /* A failed read is not evidence of a missing component. */
      }
    );
    return () => {
      current = false;
    };
  }, [refreshKey]);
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
        {missingComponent
          ? t('cliStatus.hostSetup.missingComponents', {
              defaultValue:
                'Team startup is unavailable because app components are missing. Reinstall the app to restore them; your saved teams remain unchanged.',
            })
          : t('cliStatus.hostSetup.preparationFailed', {
              defaultValue:
                'Team startup could not be prepared. Restart the app to retry. Your saved teams remain unchanged.',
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
          {t('cliStatus.hostSetup.downloadApp', { defaultValue: 'Download the app' })}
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
            : t('cliStatus.hostSetup.restartApp', { defaultValue: 'Restart the app' })}
        </Button>
      )}
      {restartFailed ? (
        <p role="status">
          {t('cliStatus.hostSetup.restartFailed', {
            defaultValue: 'Could not restart the app. Close it and open it again to retry.',
          })}
        </p>
      ) : null}
    </div>
  );
}
