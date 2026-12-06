import { Button } from '@renderer/components/ui/button';

import type { TeamProviderId } from '@shared/types';

/** Tab focus is inspection. Explicit funding withdrawal uses the owning picker. */
export function GetTokOrdinaryProviderActivation({
  provider,
  disabled,
  onActivate,
}: {
  provider: TeamProviderId | null;
  disabled: boolean;
  onActivate(): void;
}) {
  if (provider !== 'anthropic' && provider !== 'codex') return null;
  const name = provider === 'anthropic' ? 'Claude' : 'Codex';
  return (
    <div
      data-testid="gettok-ordinary-provider-activation"
      className="mb-3 rounded-md border border-border p-3 text-xs"
    >
      <p className="mb-2 text-text-muted">
        Inspecting {name} does not remove GetTok funding. Confirm to switch providers.
      </p>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={disabled}
        onClick={onActivate}
      >
        Use {name}
      </Button>
    </div>
  );
}
