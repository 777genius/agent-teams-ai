import React from 'react';

import { AlertTriangle, CheckCircle2 } from 'lucide-react';

import { CodexReconnectPrompt } from './CodexReconnectPrompt';
import { ExperimentalLocalModelOverrideCheckbox } from './ExperimentalLocalModelOverride';
import { ProviderLaunchAuthorityNotice } from './ProviderLaunchAuthorityNotice';
import {
  getProvisioningFailureHint,
  ProvisioningProviderStatusList,
  shouldHideProvisioningProviderStatusList,
} from './ProvisioningProviderStatusList';
import { TeammateRuntimeCompatibilityNotice } from './TeammateRuntimeCompatibilityNotice';

import type { ProviderLaunchBlocker } from './providerLaunchAuthority';
import type { ProvisioningPrepareState } from './provisioningProviderChecks';
import type { ProvisioningProviderCheck } from './ProvisioningProviderStatusList';
import type { TeammateRuntimeCompatibility } from './teammateRuntimeCompatibility';
import type { useCodexAccountSnapshot } from '@features/codex-account/renderer';
import type { useAppTranslation } from '@features/localization/renderer';
import type { TeamProviderId } from '@shared/types';

export const CREATE_LAUNCH_AUTHORITY_BLOCKER_ID = 'create-team-launch-authority-blocker';

interface CreateTeamPreparationStatusProps {
  canCreate: boolean;
  launchTeam: boolean;
  presentedPrepareState: ProvisioningPrepareState;
  effectivePrepare: { message: string | null };
  prepareChecks: ProvisioningProviderCheck[];
  prepareWarnings: string[];
  prepareMessage: string | null;
  teammateRuntimeCompatibility: TeammateRuntimeCompatibility;
  launchAuthorityBlocked: boolean;
  launchAuthorityBlockers: readonly ProviderLaunchBlocker[];
  setProviderSettingsProviderId: (providerId: TeamProviderId) => void;
  experimentalLocalModelOverrideAvailable: boolean;
  allowExperimentalLocalModels: boolean;
  setAllowExperimentalLocalModels: (checked: boolean) => void;
  showCodexReconnectPrompt: boolean;
  codexAccount: Pick<ReturnType<typeof useCodexAccountSnapshot>, 'snapshot' | 'loading'>;
  handleCodexReconnect: (mode: 'browser' | 'device_code') => void;
  t: ReturnType<typeof useAppTranslation>['t'];
}

/** Present the existing Create preflight state without owning preparation or submission. */
export const CreateTeamPreparationStatus = ({
  canCreate,
  launchTeam,
  presentedPrepareState,
  effectivePrepare,
  prepareChecks,
  prepareWarnings,
  prepareMessage,
  teammateRuntimeCompatibility,
  launchAuthorityBlocked,
  launchAuthorityBlockers,
  setProviderSettingsProviderId,
  experimentalLocalModelOverrideAvailable,
  allowExperimentalLocalModels,
  setAllowExperimentalLocalModels,
  showCodexReconnectPrompt,
  codexAccount,
  handleCodexReconnect,
  t,
}: CreateTeamPreparationStatusProps): React.JSX.Element => (
  <>
    {canCreate && launchTeam && presentedPrepareState === 'loading' ? (
      <>
        <div className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
          <span className="inline-block size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
          <div>
            <span>
              {effectivePrepare.message ?? t('create.prepare.preparingEnvironment')}
            </span>
            <p className="mt-0.5 text-[10px] text-[var(--color-text-muted)] opacity-70">
              {t('launch.prepare.preflight', {
                action: t('launch.prepare.action.launch'),
              })}
            </p>
          </div>
        </div>
        <ProvisioningProviderStatusList
          checks={prepareChecks}
          className="mt-2"
          onOpenProviderSettings={(providerId) =>
            setProviderSettingsProviderId(providerId)
          }
        />
      </>
    ) : null}
    {canCreate && launchTeam ? (
      <TeammateRuntimeCompatibilityNotice
        analysis={teammateRuntimeCompatibility}
        showMemberErrors
      />
    ) : null}
    {canCreate &&
    launchTeam &&
    presentedPrepareState === 'ready' &&
    !teammateRuntimeCompatibility.blocksSubmission &&
    !launchAuthorityBlocked ? (
      <div>
        <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="size-3.5 shrink-0" />
          <span>
            {prepareChecks.some((check) => check.status === 'notes') ||
            prepareWarnings.length > 0
              ? t('create.prepare.selectedProvidersReadyWithNotes')
              : t('create.prepare.selectedProvidersReady')}
          </span>
        </div>
        {effectivePrepare.message ? (
          <p className="mt-0.5 pl-5 text-[11px] text-[var(--color-text-muted)]">
            {effectivePrepare.message}
          </p>
        ) : null}
        <ProvisioningProviderStatusList
          checks={prepareChecks}
          className="mt-1"
          onOpenProviderSettings={(providerId) =>
            setProviderSettingsProviderId(providerId)
          }
        />
        {prepareWarnings.length > 0 && prepareChecks.length === 0 ? (
          <div className="mt-0.5 space-y-0.5 pl-5">
            {prepareWarnings.map((warning, index) => (
              <p
                key={`${index}:${warning}`}
                className="text-[11px] text-sky-700 dark:text-sky-300"
              >
                {warning}
              </p>
            ))}
          </div>
        ) : null}
      </div>
    ) : null}
    {canCreate &&
    launchTeam &&
    presentedPrepareState !== 'idle' &&
    presentedPrepareState !== 'loading' &&
    launchAuthorityBlocked ? (
      <ProviderLaunchAuthorityNotice
        id={CREATE_LAUNCH_AUTHORITY_BLOCKER_ID}
        action={t('launch.prepare.action.launch')}
        blockers={launchAuthorityBlockers}
        onOpenProviderSettings={setProviderSettingsProviderId}
      />
    ) : null}
    {canCreate && launchTeam && presentedPrepareState === 'failed' ? (
      <div className="text-xs">
        <div className="flex items-start gap-2 text-red-700 dark:text-red-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0">
            <p className="font-medium">
              {t('launch.prepare.blocked', {
                action: t('launch.prepare.action.launch'),
              })}
            </p>
            <p className="mt-0.5 text-red-700/80 dark:text-red-300/80">
              {effectivePrepare.message ?? t('launch.prepare.failed')}
            </p>
            <p className="mt-0.5 text-[10px] text-[var(--color-text-muted)] opacity-70">
              {t('launch.prepare.preflight', {
                action: t('launch.prepare.action.launch'),
              })}
            </p>
          </div>
        </div>
        {!shouldHideProvisioningProviderStatusList(prepareChecks, prepareMessage) ? (
          <ProvisioningProviderStatusList
            checks={prepareChecks}
            className="mt-2"
            suppressDetailsMatching={prepareMessage}
            onOpenProviderSettings={(providerId) =>
              setProviderSettingsProviderId(providerId)
            }
          />
        ) : null}
        {prepareWarnings.length > 0 && prepareChecks.length === 0 ? (
          <div className="mt-1 space-y-0.5 pl-6">
            {prepareWarnings.map((warning, index) => (
              <p
                key={`${index}:${warning}`}
                className="text-[11px]"
                style={{ color: 'var(--warning-text)' }}
              >
                {warning}
              </p>
            ))}
          </div>
        ) : null}
        <p className="mt-1 pl-6 text-[11px] text-[var(--color-text-muted)]">
          {getProvisioningFailureHint(effectivePrepare.message, prepareChecks, t)}
        </p>
        {experimentalLocalModelOverrideAvailable ? (
          <ExperimentalLocalModelOverrideCheckbox
            id="create-experimental-local-model"
            checked={allowExperimentalLocalModels}
            onCheckedChange={setAllowExperimentalLocalModels}
            label={t('launch.prepare.experimentalLocalModelOverride')}
            hint={t('launch.prepare.experimentalLocalModelOverrideHint')}
          />
        ) : null}
        {showCodexReconnectPrompt ? (
          <div className="pl-6">
            <CodexReconnectPrompt
              authUrl={codexAccount.snapshot?.login.authUrl ?? null}
              userCode={codexAccount.snapshot?.login.userCode ?? null}
              reconnectBusy={codexAccount.loading}
              onReconnect={() => handleCodexReconnect('browser')}
              onDeviceCodeReconnect={() => handleCodexReconnect('device_code')}
            />
          </div>
        ) : null}
      </div>
    ) : null}
  </>
);
