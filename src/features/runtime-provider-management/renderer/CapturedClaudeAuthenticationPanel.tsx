import { useCallback, useEffect, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';

import { useRuntimeProviderManagement } from './hooks/useRuntimeProviderManagement';
import { ProviderSetupFormPanel } from './ui/RuntimeProviderManagementPanelView';

/** Existing sign-in form over the captured Claude owner; native command/profile never reaches UI. */
export const CapturedClaudeAuthenticationPanel = ({
  open,
  projectPath,
  action,
  connectionContextToken,
  captureError,
  onChanged,
  onClose,
}: {
  readonly open: boolean;
  readonly projectPath: string | null;
  readonly action: 'login' | 'logout';
  readonly connectionContextToken?: string;
  readonly captureError?: string;
  readonly onChanged?: () => Promise<boolean | void> | boolean | void;
  readonly onClose?: () => void;
}) => {
  const { t } = useAppTranslation('common');
  const original = JSON.stringify([connectionContextToken, captureError, projectPath, action]);
  const [dismissedOriginal, setDismissedOriginal] = useState<string | null>(null);
  const dismissed = dismissedOriginal === original;
  const [state, actions] = useRuntimeProviderManagement({
    runtimeId: 'claude',
    enabled: open && !dismissed && !!connectionContextToken && !captureError,
    connectionContextToken,
    projectPath,
    initialProviderId: 'anthropic',
    initialProviderAction: action === 'login' ? 'connect' : 'select',
    loadViewOnEnable: false,
    searchDirectoryOnQueryChange: false,
    onProviderChanged: onChanged,
  });
  const dispatched = useRef(false);
  const forget = actions.forgetProvider;
  useEffect(() => {
    if (
      open &&
      connectionContextToken &&
      !captureError &&
      action === 'logout' &&
      !dispatched.current
    ) {
      dispatched.current = true; // Original explicit sign-out only, including uncertain results.
      void forget('anthropic');
    }
  }, [action, captureError, connectionContextToken, forget, open]);
  const { cancelConnect } = actions;
  const cancel = useRef(cancelConnect);
  cancel.current = cancelConnect;
  useEffect(() => () => cancel.current(), []);
  const close = useCallback(() => {
    cancelConnect();
    setDismissedOriginal(original);
    onClose?.();
  }, [cancelConnect, onClose, original]);
  if (!open || dismissed) return null;
  const error =
    captureError ??
    (!connectionContextToken
      ? 'Refresh the original Claude account before signing in.'
      : state.error);
  const message = error ?? state.warningMessage ?? state.successMessage;
  if (
    captureError ||
    !connectionContextToken ||
    action === 'logout' ||
    state.activeFormProviderId !== 'anthropic'
  )
    return (
      <div className="space-y-3 text-xs text-text-secondary">
        <div role={error ? 'alert' : 'status'}>
          {message ??
            (action === 'logout'
              ? 'Signing out…'
              : state.savingProviderId
                ? 'Refreshing provider status…'
                : 'Preparing sign-in…')}
        </div>
        <div className="flex justify-end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={state.savingProviderId !== null || (action === 'logout' && !message)}
            onClick={close}
          >
            {t('actions.close')}
          </Button>
        </div>
      </div>
    );
  return (
    <ProviderSetupFormPanel
      provider={{ providerId: 'anthropic', displayName: 'Claude' }}
      state={state}
      actions={{ ...actions, cancelConnect: close }}
      busy={state.savingProviderId === 'anthropic'}
      disabled={!open}
    />
  );
};
