// GetTokModelPicker.tsx renders native model selection inside the existing GetTok provider tab.
// Profile choices come from the authorized catalog and preserve exact paid group identity through selection.
import { useEffect, useMemo, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { AppLogo } from '@renderer/components/common/AppLogo';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@renderer/components/ui/tabs';
import { LoaderCircle } from 'lucide-react';

import { GetTokSubscriptionStatus } from './GetTokSubscriptionStatus';

import type { GetTokModelOption } from '../../contracts';
import type { GetTokModelPicker } from '../hooks/useGetTokModelPicker';

export function GetTokProviderTab({
  supported,
  busy,
  className,
}: {
  readonly supported: boolean;
  readonly busy: boolean;
  /** Shared provider-list trigger style, so the subscription reads as a regular provider row. */
  readonly className: string;
}) {
  if (!supported) return null;
  return (
    <TabsTrigger
      value="gettok"
      disabled={busy}
      data-testid="team-model-selector-provider-nav-gettok"
      className={className}
    >
      <AppLogo size={20} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">Agent Teams AI</span>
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
          Preparing Agent Teams AI subscription for this participant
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
 * One authorized group is implicit for new or matching receipts; explicit profile choices
 * require unique backend labels.
 * Switching the profile only filters the catalog. The existing recipient operation persists the
 * exact group and subscription after the user explicitly chooses a model.
 */
export function GetTokModelPane({
  picker,
  disabledReason,
  visible = true,
}: {
  readonly picker: GetTokModelPicker;
  readonly disabledReason?: string | null;
  readonly visible?: boolean;
}) {
  const { snapshot } = picker;
  const { t } = useAppTranslation('team');
  const connected = snapshot.phase === 'connected';
  const profiles = useMemo(() => {
    const byIdentity = new Map<
      string,
      {
        key: string;
        groupId: string;
        subscriptionId: string;
        models: GetTokModelOption[];
      }
    >();
    for (const model of snapshot.models) {
      const key = JSON.stringify([model.groupId, model.subscriptionId]);
      const existing = byIdentity.get(key);
      if (existing) existing.models.push(model);
      else {
        byIdentity.set(key, {
          key,
          groupId: model.groupId,
          subscriptionId: model.subscriptionId,
          models: [model],
        });
      }
    }
    return Array.from(byIdentity.values(), (profile) => {
      // A missing optional row can inherit the pair's one label; conflicting
      // or invalid provided labels must remain unavailable in every row order.
      const names = new Set(
        profile.models
          .map((model) => model.groupName?.trim())
          .filter((name): name is string => name !== undefined)
      );
      return { ...profile, name: names.size === 1 ? names.values().next().value : undefined };
    });
  }, [snapshot.models]);
  const labelsAreUsable =
    profiles.every(
      (profile) =>
        typeof profile.name === 'string' &&
        profile.name.trim().length > 0 &&
        profile.name.trim().length <= 120
    ) &&
    new Set(profiles.map((profile) => profile.name!.trim().toLowerCase())).size === profiles.length;
  const preferredKey =
    picker.managedGroupId && picker.managedSubscriptionId
      ? JSON.stringify([picker.managedGroupId, picker.managedSubscriptionId])
      : undefined;
  const legacyMatches = picker.managedModelId
    ? profiles.filter((profile) =>
        profile.models.some((model) => model.id === picker.managedModelId)
      )
    : [];
  const legacyKey = legacyMatches.length === 1 ? legacyMatches[0].key : undefined;
  const managedIdentity = JSON.stringify([
    picker.participantKey,
    snapshot.accountId,
    picker.managed,
    picker.managedGroupId ?? null,
    picker.managedSubscriptionId ?? null,
    picker.managedModelId ?? null,
    picker.managedGatewayUsageRef ?? null,
    picker.managedBoundAt ?? null,
  ]);
  // Browsing is local to this participant and receipt. Catalog refreshes keep it;
  // a late or changed receipt supplies its preference without copying props to state.
  const [profileChoice, setProfileChoice] = useState<{ identity: string; key: string } | null>(
    null
  );
  useEffect(() => {
    setProfileChoice(null);
  }, [managedIdentity]);
  useEffect(() => {
    // End browsing on collapse while keeping subscription actions and feedback mounted.
    if (!visible) setProfileChoice(null);
  }, [visible]);
  const explicitKey =
    profileChoice?.identity === managedIdentity &&
    profiles.some((profile) => profile.key === profileChoice.key)
      ? profileChoice.key
      : null;
  const restoredKey = preferredKey
    ? profiles.find((profile) => profile.key === preferredKey)?.key
    : legacyKey;
  const profileReselectRequired = picker.managed && profiles.length > 0 && !restoredKey;
  const showProfileSelector = profiles.length > 1 || profileReselectRequired;
  const activeProfileKey =
    explicitKey ?? restoredKey ?? (profileReselectRequired ? null : (profiles[0]?.key ?? null));
  const visibleModels = profiles.find((profile) => profile.key === activeProfileKey)?.models ?? [];
  const profileSelectionUnavailable = showProfileSelector && !labelsAreUsable;
  const modelContent =
    profileReselectRequired && !explicitKey ? (
      <p role="status" className="text-xs text-text-muted" data-testid="gettok-profile-reselect">
        {t('modelSelector.getTokProfileReselect')}
      </p>
    ) : visibleModels.length === 0 ? (
      <p role="status" className="text-xs">
        {t('modelSelector.getTokProfileNoModels')}
      </p>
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
            disabled={
              !model.available || !picker.canChoose || picker.busy || Boolean(disabledReason)
            }
            onClick={() => {
              setProfileChoice({
                identity: managedIdentity,
                key: JSON.stringify([model.groupId, model.subscriptionId]),
              });
              void picker.choose(model);
            }}
            className="rounded-md border border-border p-3 text-left text-sm hover:bg-surface-raised disabled:opacity-50"
          >
            <span className="block font-medium">{model.displayName}</span>
            <span className="mt-1 block text-xs text-text-muted">
              {model.available
                ? 'OpenCode · Agent Teams AI subscription'
                : (model.reason ?? 'Unavailable')}
            </span>
          </button>
        ))}
      </div>
    );
  return (
    <div
      className="flex min-h-[320px] min-w-0 flex-col gap-3 p-4"
      aria-label="Agent Teams AI subscription models"
    >
      <h3 className="text-sm font-semibold">Agent Teams AI subscription models</h3>
      <p className="text-xs text-text-muted">
        Use your Agent Teams AI subscription for this participant. These models run with OpenCode.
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
          {profileSelectionUnavailable ? (
            <p
              role="alert"
              className="text-xs text-text-muted"
              data-testid="gettok-profile-unavailable"
            >
              {t('modelSelector.getTokProfileNamesUnavailable')}
            </p>
          ) : showProfileSelector ? (
            <Tabs
              value={activeProfileKey ?? ''}
              onValueChange={(value) => {
                setProfileChoice({ identity: managedIdentity, key: value });
              }}
              className="space-y-3"
            >
              <div className="space-y-1" data-testid="gettok-profile-selector">
                <p className="text-xs font-medium text-text-muted">
                  {t('modelSelector.getTokUsageMode')}
                </p>
                <TabsList
                  aria-label={t('modelSelector.getTokUsageMode')}
                  className="h-auto w-full flex-wrap justify-start gap-1"
                >
                  {profiles.map((profile) => (
                    <TabsTrigger
                      key={profile.key}
                      value={profile.key}
                      disabled={!picker.bindingsReady || picker.busy}
                      data-testid="gettok-profile-option"
                      data-group-id={profile.groupId}
                      data-subscription-id={profile.subscriptionId}
                      className="min-h-9 focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {profile.name}
                    </TabsTrigger>
                  ))}
                </TabsList>
                <p className="text-xs text-text-muted">{t('modelSelector.getTokApplyMode')}</p>
              </div>
              {profileReselectRequired && !explicitKey ? modelContent : null}
              {profiles.map((profile) => (
                <TabsContent key={profile.key} value={profile.key}>
                  {profile.key === activeProfileKey ? modelContent : null}
                </TabsContent>
              ))}
            </Tabs>
          ) : (
            modelContent
          )}
        </>
      ) : null}
    </div>
  );
}
