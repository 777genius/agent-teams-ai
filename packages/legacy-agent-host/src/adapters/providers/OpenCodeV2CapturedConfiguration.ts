import { selectOpenCodeV2CapturedConfiguration } from './OpenCodeV2ConfigurationSelection.js';
import {
  captureOpenCodeConfigurationSource,
  OpenCodeConfigurationError,
} from './OpenCodeConfigurationSource.js';
import { bindOpenCodeV2ConfigurationKey, OpenCodeV2CredentialScope, RetainedOpenCodeProbeOriginal } from './OpenCodeV2CredentialScope.js';
import { managementDigest } from '../../management/identity.js';
import { DeferredOpenCodeV2FileKey } from './OpenCodeV2SelectedFileKey.js';

import type { OpenCodeV2EmbeddedProfile } from '../../composition/openCodeV2EmbeddedProfile.js';
import type { OpenCodeMemberProfile } from '../../composition/runtimeProfile.js';
import type { OpenCodeManagementProfile } from '../../management/profile.js';
import type { CapturedOpenCodeV2Key } from './OpenCodeV2CredentialScope.js';
import type { PreparedOpenCodeV2Credential } from './PreparedOpenCodeV2Credential.js';

type Configuration = NonNullable<OpenCodeV2EmbeddedProfile['providerConfiguration']>;
const jsonRecord = (value: Configuration[string] | undefined): Configuration =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
const invalid = (): never => {
  throw new OpenCodeConfigurationError('configuration-invalid');
};

/** One private native input. Only references belong to the profile and durable source receipt. */
export function captureOpenCodeV2Configuration(
  raw: OpenCodeManagementProfile | OpenCodeMemberProfile,
  selection: { providerId: string; modelId: string },
  ownerCurrent: () => boolean,
  purpose: 'model' | 'catalog' = 'model',
  existing?: { source: ReturnType<typeof captureOpenCodeConfigurationSource>; config: Record<string, unknown> },
  preparedAuth?: PreparedOpenCodeV2Credential,
  retained?: RetainedOpenCodeProbeOriginal
) {
  if (retained && (!RetainedOpenCodeProbeOriginal.is(retained) || purpose !== 'model' || preparedAuth)) invalid();
  const profile = structuredClone(raw),
    embedded = profile.embedded;
  if (existing && (!embedded?.configurationSource ||
      managementDigest(embedded.configurationSource) !== existing.source.digest ||
      !existing.source.matchesConfiguration(existing.config))) invalid();
  if (existing && !existing.source.isCurrent()) throw new OpenCodeConfigurationError('configuration-changed');
  const source = existing?.source ?? (embedded?.configurationSource
    ? captureOpenCodeConfigurationSource(profile, embedded.configurationSource, ownerCurrent)
    : undefined);
  const config = existing ? structuredClone(existing.config) : source?.read();
  const prepared = selectOpenCodeV2CapturedConfiguration(profile, selection, config, purpose);
  const configuration = prepared.configuration;
  let key: CapturedOpenCodeV2Key | undefined;
  let selectedFile: DeferredOpenCodeV2FileKey | undefined;
  if (prepared.apiKey !== undefined || prepared.apiKeyFile !== undefined) {
    if (!source) return invalid();
    const scope = new OpenCodeV2CredentialScope(profile, selection.providerId, ownerCurrent);
    selectedFile = scope.captureDeferredConfiguration(source, selection.modelId, profile.cwd, preparedAuth, retained);
    if (!selectedFile) key = scope.captureConfiguration(source);
    // The original explicit config key wins; only the existing native credential owner receives it.
    const settings = jsonRecord(configuration?.settings);
    if (configuration && Object.hasOwn(settings, 'apiKey')) {
      const next = { ...settings }; delete next.apiKey; configuration.settings = next;
    }
  }
  let bound = false;
  const isCurrent = () => {
    if (key && !key.isCurrent()) return false;
    if (selectedFile && !selectedFile.isCurrent()) return false;
    if (!bound && source) return source.isCurrent();
    return key !== undefined || selectedFile !== undefined || ownerCurrent();
  };
  const check = () => {
    if (!isCurrent()) throw new OpenCodeConfigurationError('configuration-changed');
  };
  check();
  return Object.freeze({
    configuration,
    isCurrent,
    ...(key ? { key: bindOpenCodeV2ConfigurationKey(key, isCurrent) } : {}),
    ...(selectedFile ? { selectedFile: DeferredOpenCodeV2FileKey.bind(selectedFile, isCurrent) } : {}),
    /** A running native child owns its private immutable config; a new file publication affects the next capture. */
    bindRunningSession() {
      check();
      bound = true;
    },
  });
}
