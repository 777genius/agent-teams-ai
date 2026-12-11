import type { ProviderManagementProfile } from '../management/profile.js';
import type { RuntimeProfile } from './runtimeProfile.js';

/**
 * Version of the OpenCode V1 binary the Host captured itself, for a selection that carries no
 * native CLI version of its own (no published record, or a record without one). The provider
 * template keeps the revision that the default selection qualified for this exact executable;
 * `executable` is the one the selection actually uses, and a record's own version stays authoritative.
 */
export function capturedOpenCodeCliVersion(
  runtime: RuntimeProfile | undefined,
  seed: ProviderManagementProfile,
  executable: { path: string; sha256: string } = seed.executable
): string | undefined {
  if (seed.provider !== 'opencode' || (seed.nativeGeneration ?? 'v1') !== 'v1') return undefined;
  const templates = runtime?.providerTemplates?.filter(
    (row) =>
      row.provider === 'opencode' &&
      row.accountBinding === seed.accountBinding &&
      row.executable.path === executable.path &&
      row.executable.sha256 === executable.sha256
  );
  const template = templates?.length === 1 ? templates[0] : undefined;
  return template?.provider === 'opencode' && template.nativeGeneration !== 'v2'
    ? template.protocolRevision
    : undefined;
}
