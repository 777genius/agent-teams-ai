import { selectOpenCodeV2CatalogConfiguration, selectOpenCodeV2ProviderConfiguration } from '../../composition/openCodeSelectedProviderConfiguration.js';
import { OpenCodeConfigurationError } from './OpenCodeConfigurationSource.js';
import type { OpenCodeV2EmbeddedProfile } from '../../composition/openCodeV2EmbeddedProfile.js';
import type { OpenCodeMemberProfile } from '../../composition/runtimeProfile.js';
import type { OpenCodeManagementProfile } from '../../management/profile.js';

type Configuration = NonNullable<OpenCodeV2EmbeddedProfile['providerConfiguration']>;
const jsonRecord = (value: Configuration[string] | undefined): Configuration =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};

/** The same pure baseline/overlay validation for fresh captures and exact retained comparisons. */
export function selectOpenCodeV2CapturedConfiguration(
  profile: OpenCodeManagementProfile | OpenCodeMemberProfile,
  selection: { providerId: string; modelId: string },
  config: Record<string, unknown> | undefined,
  purpose: 'model' | 'catalog' = 'model'
) {
  const originalProvider =
    'profileId' in profile ? profile.nativeModel?.providerId : profile.nativeOptions.providerId;
  const baseline =
    selection.providerId === originalProvider ? profile.embedded?.providerConfiguration : undefined;
  const prepared: ReturnType<typeof selectOpenCodeV2ProviderConfiguration> = config
    ? (purpose === 'catalog' ? selectOpenCodeV2CatalogConfiguration : selectOpenCodeV2ProviderConfiguration)(
        config, selection, profile.environment
      )
    : {};
  const overlay = prepared.configuration;
  const configuration: Configuration | undefined =
    baseline || overlay
      ? {
          ...baseline,
          ...overlay,
          ...(baseline?.settings || overlay?.settings
            ? {
                settings: { ...jsonRecord(baseline?.settings), ...jsonRecord(overlay?.settings) },
              }
            : {}),
          ...(baseline?.models || overlay?.models
            ? {
                models: { ...jsonRecord(baseline?.models), ...jsonRecord(overlay?.models) },
              }
            : {}),
        }
      : undefined;
  if (Buffer.byteLength(JSON.stringify(configuration ?? {})) > 256 * 1024)
    throw new OpenCodeConfigurationError('configuration-invalid');
  return { ...prepared, configuration };
}
