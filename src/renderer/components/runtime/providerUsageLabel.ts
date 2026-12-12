import { isAnthropicCompatibleCatalogChecking } from '@renderer/utils/anthropicCompatibleCatalogChecking';

import {
  formatProviderAuthMethodLabelForProvider,
  formatProviderStatusText,
} from './providerConnectionUi';

import type { useAppTranslation } from '@features/localization/renderer';
import type { CliProviderStatus } from '@shared/types';

export function getProviderUsageLabel(
  provider: CliProviderStatus,
  t: ReturnType<typeof useAppTranslation>['t']
): string {
  if (isAnthropicCompatibleCatalogChecking(provider))
    return t('providerRuntime.connectionUi.status.checking');
  if (
    provider.providerId === 'anthropic' &&
    (provider.backend?.kind === 'anthropic-compatible' ||
      provider.connection?.compatibleEndpoint?.enabled)
  ) {
    return t('providerRuntime.usage.compatibleEndpoint');
  }
  if (
    provider.providerId === 'anthropic' &&
    provider.connection?.configuredAuthMode === 'api_key'
  ) {
    return provider.connection.apiKeyConfigured
      ? t('providerRuntime.usage.apiKey')
      : t('providerRuntime.usage.apiKeyRequired');
  }
  return provider.authenticated
    ? t('providerRuntime.usage.usingMethod', {
        method: formatProviderAuthMethodLabelForProvider(
          provider.providerId,
          provider.authMethod,
          t
        ),
      })
    : formatProviderStatusText(provider, t);
}
