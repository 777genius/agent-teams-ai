// GetTokModelPicker.tsx renders native model selection inside the existing GetTok provider tab.
// Profile choices come from the authorized catalog and keep exact paid group identity through selection.
import { useEffect, useMemo, useState } from 'react';

import { Tabs, TabsList, TabsTrigger } from '@renderer/components/ui/tabs';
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

/**
 * GetTokModelPane presents qualified models without exposing their upstream providers.
 * One authorized group is the implicit default; multiple groups require unique backend labels.
 * Switching the profile only filters the catalog. The existing recipient operation persists the
 * exact group and subscription after the user explicitly chooses a model.
 */
export function GetTokModelPane({
  picker,
  disabledReason,
}: {
  readonly picker: GetTokModelPicker;
  readonly disabledReason?: string | null;
}) {
  const { snapshot } = picker;
  const connected = snapshot.phase === 'connected';
  const profiles = useMemo(() => {
    const byIdentity = new Map<
      string,
      { key: string; groupId: string; subscriptionId: string; name?: string; models: typeof snapshot.models }
    >();
    for (const model of snapshot.models) {
      const key = JSON.stringify([model.groupId, model.subscriptionId]);
      const existing = byIdentity.get(key);
      if (existing) existing.models.push(model);
      else
        byIdentity.set(key, {
          key,
          groupId: model.groupId,
          subscriptionId: model.subscriptionId,
          name: model.groupName,
          models: [model],
        });
    }
    return Array.from(byIdentity.values());
  }, [snapshot.models]);
  const labelsAreUsable =
    profiles.length <= 1 ||
    (profiles.every(
      (profile) =>
        typeof profile.name === 'string' &&
        profile.name.trim().length > 0 &&
        profile.name.trim().length <= 120
    ) &&
      new Set(profiles.map((profile) => profile.name!.trim().toLowerCase())).size === profiles.length);
  const preferredKey =
    picker.managedGroupId && picker.managedSubscriptionId
      ? JSON.stringify([picker.managedGroupId, picker.managedSubscriptionId])
      : undefined;
  const legacyMatches = picker.managedModelId
    ? profiles.filter((profile) => profile.models.some((model) => model.id === picker.managedModelId))
    : [];
  const legacyKey = legacyMatches.length === 1 ? legacyMatches[0].key : undefined;
  const legacyProfileAmbiguous =
    picker.managed && profiles.length > 1 && !preferredKey && !legacyKey;
  const [selectedProfileKey, setSelectedProfileKey] = useState<string | null>(
    preferredKey ?? legacyKey ?? (legacyProfileAmbiguous ? null : profiles[0]?.key ?? null)
  );
  const [profileChoiceExplicit, setProfileChoiceExplicit] = useState(false);
  useEffect(() => {
    setProfileChoiceExplicit(false);
    setSelectedProfileKey((current) => {
      if (preferredKey && profiles.some((profile) => profile.key === preferredKey)) return preferredKey;
      if (legacyKey && profiles.some((profile) => profile.key === legacyKey)) return legacyKey;
      if (legacyProfileAmbiguous) return null;
      if (current && profiles.some((profile) => profile.key === current)) return current;
      return profiles[0]?.key ?? null;
    });
  }, [profiles, preferredKey, legacyKey, legacyProfileAmbiguous]);
  const activeProfileKey =
    legacyProfileAmbiguous && !profileChoiceExplicit
      ? null
      : profiles.some((profile) => profile.key === selectedProfileKey)
        ? selectedProfileKey
        : profiles[0]?.key ?? null;
  const visibleModels = profiles.find((profile) => profile.key === activeProfileKey)?.models ?? [];
  const profileSelectionUnavailable = profiles.length > 1 && !labelsAreUsable;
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
          {disabledReason && <p role="status" className="text-xs">{disabledReason}</p>}
          {profileSelectionUnavailable ? (
            <p role="alert" className="text-xs text-text-muted" data-testid="gettok-profile-unavailable">
              GetTok did not return distinct names for the available profiles. Refresh the catalog before selecting a model.
            </p>
          ) : (
            <>
              {profiles.length > 1 && (
                <div className="space-y-1" data-testid="gettok-profile-selector">
                  <p className="text-xs font-medium text-text-muted">Usage mode</p>
                  <Tabs
                    value={activeProfileKey ?? undefined}
                    onValueChange={(value) => {
                      setProfileChoiceExplicit(true);
                      setSelectedProfileKey(value);
                    }}
                  >
                    <TabsList className="h-auto w-full flex-wrap justify-start gap-1">
                      {profiles.map((profile) => (
                        <TabsTrigger
                          key={profile.key}
                          value={profile.key}
                          data-testid="gettok-profile-option"
                          data-group-id={profile.groupId}
                          data-subscription-id={profile.subscriptionId}
                          className="min-h-9"
                        >
                          {profile.name}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                </div>
              )}
              {legacyProfileAmbiguous && !profileChoiceExplicit ? (
                <p role="status" className="text-xs text-text-muted" data-testid="gettok-profile-reselect">
                  Select the profile used for this participant before continuing. The existing model binding will remain unchanged.
                </p>
              ) : visibleModels.length === 0 ? (
                <p role="status" className="text-xs">No eligible models are available for this profile.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2" data-testid="gettok-model-list">
                  {visibleModels.map((model) => (
                    <button
                      key={`${model.groupId}:${model.subscriptionId}:${model.id}`}
                      type="button"
                      data-testid="gettok-model-option"
                      data-model-id={model.id}
                      data-group-id={model.groupId}
                      data-subscription-id={model.subscriptionId}
                      disabled={!model.available || !picker.canChoose || picker.busy || Boolean(disabledReason)}
                      onClick={() => {
                        setProfileChoiceExplicit(true);
                        setSelectedProfileKey(JSON.stringify([model.groupId, model.subscriptionId]));
                        void picker.choose(model);
                      }}
                      className="rounded-md border border-border p-3 text-left text-sm hover:bg-surface-raised disabled:opacity-50"
                    >
                      <span className="block font-medium">{model.displayName}</span>
                      <span className="mt-1 block text-xs text-text-muted">
                        {model.available ? 'OpenCode · GetTok subscription' : (model.reason ?? 'Unavailable')}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}              {visibleModels.length === 0 ? (
                <p role="status" className="text-xs">No eligible models are available for this profile.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2" data-testid="gettok-model-list">
                  {visibleModels.map((model) => (
                    <button
                      key={`${model.groupId}:${model.subscriptionId}:${model.id}`}
                      type="button"
                      data-testid="gettok-model-option"
                      data-model-id={model.id}
                      data-group-id={model.groupId}
                      data-subscription-id={model.subscriptionId}
                      disabled={!model.available || !picker.canChoose || picker.busy || Boolean(disabledReason)}
                      onClick={() => {
                        setProfileChoiceExplicit(true);
                        setSelectedProfileKey(JSON.stringify([model.groupId, model.subscriptionId]));
                        void picker.choose(model);
                      }}
                      className="rounded-md border border-border p-3 text-left text-sm hover:bg-surface-raised disabled:opacity-50"
                    >
                      <span className="block font-medium">{model.displayName}</span>
                      <span className="mt-1 block text-xs text-text-muted">
                        {model.available ? 'OpenCode · GetTok subscription' : (model.reason ?? 'Unavailable')}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
