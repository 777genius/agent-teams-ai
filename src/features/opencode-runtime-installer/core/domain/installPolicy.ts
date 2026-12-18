import { isCanonicalOpenCodeV1Version } from '@agent-teams/legacy-agent-host/runtime-compatibility';

import { DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION } from './hostBootstrapVersion';

import type { OpenCodeInstallGeneration, OpenCodeRuntimeInstallOptions } from '../../contracts';

/** A first V1 install gets the qualified pin, as on main; updates of an installed V1 follow latest. */
export const DEFAULT_OPENCODE_V1_INSTALL_VERSION = DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION;

/** Main captures this target; it is never accepted in renderer install options. */
export type OpenCodeInstallTarget =
  | 'legacy-runtime'
  | 'captured-host'
  | 'desktop-bootstrap'
  | 'desktop-support';

export { DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION } from './hostBootstrapVersion';
export const isSupportedDefaultHostOpenCodeVersion = isCanonicalOpenCodeV1Version;

/** The bundled legacy runtime qualified an exact CLI; the Host qualifies its own native selection. */
export function requestedOpenCodeInstallVersion(
  generation: OpenCodeInstallGeneration,
  qualifiedV2Version: string | null,
  target: OpenCodeInstallTarget,
  /** The selection being replaced; a missing one makes this a first install. Omitted for update checks. */
  previous?: { installed: boolean }
): string {
  if (target === 'desktop-support')
    throw new Error('Support-only repair cannot select or download a native OpenCode CLI.');
  if (target === 'desktop-bootstrap' && generation === 'v1') {
    return DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION;
  }
  // Not exact parity with main: a direct IPC call with generation 'v1' and no installed CLI now
  // gets the pinned release, where main resolved latest for an explicit generation. The renderer
  // never passes a generation (CliStatusBanner), so only that direct path differs, conservatively.
  if (generation === 'v1')
    return previous?.installed === false ? DEFAULT_OPENCODE_V1_INSTALL_VERSION : 'latest';
  if (target === 'captured-host') return 'latest';
  if (!qualifiedV2Version)
    throw new Error(
      'No compatible OpenCode V2 is qualified for this platform. Install V1 instead.'
    );
  return qualifiedV2Version;
}

/** Keep updates in their installed generation; fresh installs default to stable V1. */
export function chooseOpenCodeInstallGeneration(
  requested: OpenCodeInstallGeneration | undefined,
  installedVersion: string | undefined,
  _qualifiedV2Version: string | null
): OpenCodeInstallGeneration {
  if (requested) return requested;
  if (installedVersion?.startsWith('2.')) return 'v2';
  if (installedVersion?.startsWith('1.')) return 'v1';
  return 'v1';
}

export function parseOpenCodeInstallOptions(value: unknown): OpenCodeRuntimeInstallOptions {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid OpenCode install options');
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).some((key) => key !== 'generation' && key !== 'supportOnly') ||
    (record.supportOnly !== undefined && typeof record.supportOnly !== 'boolean') ||
    (record.supportOnly === true && record.generation === 'v1') ||
    (record.generation !== undefined && record.generation !== 'v1' && record.generation !== 'v2')
  )
    throw new Error('Invalid OpenCode install generation');
  return {
    ...(record.generation === undefined ? {} : { generation: record.generation }),
    ...(record.supportOnly === undefined ? {} : { supportOnly: record.supportOnly }),
  };
}
