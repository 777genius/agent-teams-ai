import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';

import type { TeamProviderId } from '@shared/types';

/** Tab focus is inspection. Explicit funding withdrawal uses the owning picker. */
export const GetTokOrdinaryProviderActivation = ({
  provider,
  disabled,
  onActivate,
}: Readonly<{
  provider: TeamProviderId | null;
  disabled: boolean;
  onActivate(): void;
}>) => {
  const { t } = useAppTranslation('team');
  if (provider !== 'anthropic' && provider !== 'codex' && provider !== 'opencode') return null;
  const name = provider === 'anthropic' ? 'Claude' : provider === 'codex' ? 'Codex' : 'OpenCode';
  return (
    <div
      data-testid="gettok-ordinary-provider-activation"
      className="mb-3 rounded-md border border-border p-3 text-xs"
    >
      <p className="mb-2 text-text-muted">
        {t('modelSelector.getTokOrdinaryInspection', { provider: name })}
      </p>
      <Button type="button" size="sm" variant="secondary" disabled={disabled} onClick={onActivate}>
        {t('modelSelector.getTokOrdinaryActivate', { provider: name })}
      </Button>
    </div>
  );
};
