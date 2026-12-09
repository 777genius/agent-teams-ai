import { TabsTrigger } from '@renderer/components/ui/tabs';
import { LoaderCircle } from 'lucide-react';

import { GetTokSubscriptionStatus } from './GetTokSubscriptionStatus';

import type { GetTokModelPicker } from '../hooks/useGetTokModelPicker';

export function GetTokProviderTab({
  supported,
  busy,
}: {
  readonly supported: boolean;
  readonly busy: boolean;
}) {
  if (!supported) return null;
  return (
    <TabsTrigger
      value="gettok"
      disabled={busy}
      data-testid="team-model-selector-provider-nav-gettok"
      className="mb-1 h-10 w-full justify-start gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2.5 text-left text-sm font-medium text-text data-[state=active]:bg-emerald-500/20"
    >
      <span
        aria-hidden="true"
        className="flex size-5 items-center justify-center rounded-full border border-current text-xs"
      >
        G
      </span>
      GetTok
    </TabsTrigger>
  );
}

export function GetTokPickerFeedback({ picker }: { readonly picker: GetTokModelPicker }) {
  if (!picker.busy && !picker.error) return null;
  return (
    <div className="space-y-2 p-3 text-xs">
      {picker.busy && (
        <p role="status" className="flex items-center gap-2">
          <LoaderCircle className="size-3 animate-spin" />
          Preparing GetTok for this participant
        </p>
      )}
      {picker.error && (
        <>
          <p role="alert" className="text-red-500">
            {picker.error}
          </p>
          <button
            type="button"
            disabled={picker.busy}
            onClick={() => void picker.refresh()}
            className="rounded border border-border px-2 py-1 disabled:opacity-50"
          >
            Refresh participant funding
          </button>
        </>
      )}
    </div>
  );
}

export function GetTokModelPane({
  picker,
  disabledReason,
}: {
  readonly picker: GetTokModelPicker;
  readonly disabledReason?: string | null;
}) {
  const { snapshot } = picker;
  const connected = snapshot.phase === 'connected';
  return (
    <div className="flex min-h-[320px] min-w-0 flex-col gap-3 p-4" aria-label="GetTok models">
      <h3 className="text-sm font-semibold">GetTok models</h3>
      <p className="text-xs text-text-muted">
        Use your GetTok subscription for this participant. These models run with OpenCode.
      </p>
      <GetTokSubscriptionStatus
        snapshot={snapshot}
        onSignIn={picker.signIn}
        onCancel={picker.cancel}
        onDisconnect={picker.disconnect}
        onRefresh={picker.refresh}
        onPortal={picker.openPortal}
      />
      {connected ? (
        <>
          {!picker.bindingsReady ? (
            <p role="status" className="text-xs">
              Participant funding must be checked before selecting a model. Refresh and retry.
            </p>
          ) : !picker.canChoose && !disabledReason ? (
            <p role="status" className="text-xs">
              Name this team and participant before selecting a model.
            </p>
          ) : null}
          {disabledReason && (
            <p role="status" className="text-xs">
              {disabledReason}
            </p>
          )}
          {snapshot.models.length === 0 && (
            <p role="status" className="text-xs">
              No eligible models are available for this subscription.
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            {snapshot.models.map((model) => (
              <button
                key={`${model.groupId}:${model.subscriptionId}:${model.id}`}
                type="button"
                data-testid="gettok-model-option"
                data-model-id={model.id}
                data-group-id={model.groupId}
                disabled={
                  !model.available || !picker.canChoose || picker.busy || Boolean(disabledReason)
                }
                onClick={() => void picker.choose(model)}
                className="rounded-md border border-border p-3 text-left text-sm hover:bg-surface-raised disabled:opacity-50"
              >
                <span className="block font-medium">{model.displayName}</span>
                <span className="mt-1 block text-xs text-text-muted">
                  {model.available
                    ? 'OpenCode · GetTok subscription'
                    : (model.reason ?? 'Unavailable')}
                </span>
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
