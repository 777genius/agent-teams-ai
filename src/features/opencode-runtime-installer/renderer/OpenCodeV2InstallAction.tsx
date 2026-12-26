import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@renderer/components/ui/dialog';

import type { OpenCodeRuntimeInstallOptions } from '../contracts';
import type { OpenCodeRuntimeStatus } from '@shared/types';

/** Do not promote a major-version migration for an existing supported runtime. */
export const OpenCodeV2InstallAction = ({
  status,
  busy,
  onInstall,
}: {
  status: OpenCodeRuntimeStatus | null;
  busy: boolean;
  onInstall: (options?: OpenCodeRuntimeInstallOptions) => void;
}): React.JSX.Element | null => {
  const { t } = useAppTranslation('dashboard');
  if (busy || !status || ['checking', 'downloading', 'installing'].includes(status.state))
    return null;
  const cliMaintenance = status.cliMaintenance;
  const maintenance =
    cliMaintenance?.generation === 'v2' &&
    status.installed &&
    status.state === 'ready' &&
    status.version?.startsWith('2.') &&
    status.v2Support === 'ready' &&
    status.sourceRevision &&
    status.engineVersion &&
    cliMaintenance.engineVersion === status.engineVersion
      ? cliMaintenance
      : undefined;
  const support = maintenance
    ? maintenance.kind === 'installed'
      ? maintenance.support
      : undefined
    : status.installed && status.version?.startsWith('2.') && status.compatibleV2Version
      ? status.v2Support
      : undefined;
  if (support) {
    const installSupport = () => onInstall({ generation: 'v2', supportOnly: true });
    if (support === 'required') {
      return (
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={installSupport}
          className="h-6 px-2 text-[10px]"
        >
          {t('cliStatus.runtimeInstall.v2SupportInstall')}
        </Button>
      );
    }
    return (
      <Dialog>
        <DialogTrigger asChild>
          <Button variant="outline" size="sm" disabled={busy} className="h-6 px-2 text-[10px]">
            {t('cliStatus.runtimeInstall.v2SupportRepair')}
          </Button>
        </DialogTrigger>
        <DialogContent data-testid="opencode-v2-reinstall-dialog">
          <DialogHeader>
            <DialogTitle>{t('cliStatus.runtimeInstall.v2SupportRepair')}</DialogTitle>
            <DialogDescription>
              {t('cliStatus.runtimeInstall.v2ReinstallDescription')}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-[var(--color-text-secondary)]">
            {t('cliStatus.runtimeInstall.v2ReinstallEffect')}
          </p>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">{t('cliStatus.runtimeInstall.v2ReinstallCancel')}</Button>
            </DialogClose>
            <DialogClose asChild>
              <Button data-testid="opencode-v2-reinstall-confirm" onClick={installSupport}>
                {t('cliStatus.runtimeInstall.v2ReinstallConfirm')}
              </Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  // Offer an explicit fresh choice only when no captured native selection exists.
  const freshV2 =
    !status.installed &&
    status.source === 'missing' &&
    !status.sourceRevision &&
    !status.engineVersion &&
    Boolean(status.compatibleV2Version);
  // A captured V1 engine carries no CLI version; it is still a selected V1, not an unknown platform.
  if (
    maintenance?.kind !== 'missing' &&
    ((!status.installed && !freshV2 && status.source !== 'override') ||
      (status.installed &&
        (status.nativeGeneration === 'v1' ||
          status.version?.startsWith('1.') ||
          status.version?.startsWith('2.'))))
  )
    return null;
  if (status.source === 'override' && maintenance?.kind !== 'missing') {
    return (
      <span className="max-w-64 text-[10px] text-[var(--color-text-muted)]">
        {t('cliStatus.runtimeInstall.overrideSelection')}
      </span>
    );
  }
  if (!status.compatibleV2Version && maintenance?.kind !== 'missing') {
    return (
      <span className="max-w-64 text-[10px] text-[var(--color-text-muted)]">
        {t('cliStatus.runtimeInstall.v2Unavailable')}
      </span>
    );
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={() => onInstall({ generation: 'v2' })}
      className="h-6 px-2 text-[10px]"
    >
      {t('cliStatus.runtimeInstall.install')} V2{' '}
      {maintenance?.kind === 'missing' ? maintenance.engineVersion : status.compatibleV2Version}
    </Button>
  );
};
