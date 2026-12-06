import {
  isCanonicalOpenCodeV1Version,
  MINIMUM_AGENT_TEAMS_OPENCODE_VERSION,
  normalizeOpenCodeVersionText,
  parseOpenCodeSemver,
} from '@agent-teams/legacy-agent-host/runtime-compatibility';

import {
  getOpenCodeV2EngineVersion,
  isOpenCodeV2RangeVersion,
  pinnedRuntimeShipsOpenCodeV2,
} from './pinnedOpenCodeV2Contract';

import type { OpenCodeSemver } from '@agent-teams/legacy-agent-host/runtime-compatibility';
import type { NativeKey } from '../../contracts';

export { MINIMUM_AGENT_TEAMS_OPENCODE_VERSION, parseOpenCodeSemver };
export type { OpenCodeSemver };

export type NativeVersionClassification =
  | (NativeKey & { kind: 'recognized'; version: string; productionEligible: boolean })
  | { kind: 'blocked'; reason: 'invalid' | 'prerelease' | 'too_old' | 'unknown_generation' };

export function classifyNativeVersion(raw: string): NativeVersionClassification {
  const parsed = parseOpenCodeSemver(raw);
  if (!parsed) return { kind: 'blocked', reason: 'invalid' };
  if (parsed.prerelease.length) return { kind: 'blocked', reason: 'prerelease' };
  const version = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  if (parsed.major === 1) {
    if (!isCanonicalOpenCodeV1Version(version)) return { kind: 'blocked', reason: 'too_old' };
    return {
      kind: 'recognized',
      generation: 'v1',
      apiDialect: 'v1',
      version,
      productionEligible: true,
    };
  }
  // V2 is recognized by the pinned runtime's range rule; build metadata cannot
  // establish an exact dialect. Eligibility follows the runtime's qualification data.
  if (normalizeOpenCodeVersionText(raw) === version && isOpenCodeV2RangeVersion(version)) {
    const engine = getOpenCodeV2EngineVersion(version);
    return {
      kind: 'recognized',
      generation: 'v2',
      apiDialect: `v2-${engine ?? version}`,
      version,
      productionEligible: engine !== null,
    };
  }
  return { kind: 'blocked', reason: parsed.major === 0 ? 'too_old' : 'unknown_generation' };
}

/** Native discovery recognizes reviewed dialects; launch eligibility still requires runtime evidence. */
export function isRecognizedOpenCodeRuntimeVersion(raw: string | null | undefined): boolean {
  return Boolean(raw && classifyNativeVersion(raw).kind === 'recognized');
}

/**
 * Whether the pinned runtime can serve this native version at all: any recognized V1, or a
 * recognized V2 when the runtime ships OpenCode V2. A runtime released without V2 cannot read
 * or launch V2, so the app treats such a binary like an unsupported one.
 */
export function isOpenCodeVersionServedByRuntime(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const classification = classifyNativeVersion(raw);
  return (
    classification.kind === 'recognized' &&
    (classification.generation === 'v1' || pinnedRuntimeShipsOpenCodeV2())
  );
}

/** Stable V1, or a V2 release the pinned runtime qualified for team launch on this platform. */
export function isOpenCodeVersionProductionEligible(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const classification = classifyNativeVersion(raw);
  return classification.kind === 'recognized' && classification.productionEligible;
}

export function semverCoreLt(left: OpenCodeSemver, right: string | OpenCodeSemver): boolean {
  const parsedRight = typeof right === 'string' ? parseOpenCodeSemver(right) : right;
  if (!parsedRight) return true;
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (left[key] < parsedRight[key]) return true;
    if (left[key] > parsedRight[key]) return false;
  }
  return false;
}

export function semverLt(left: OpenCodeSemver, right: string | OpenCodeSemver): boolean {
  const parsedRight = typeof right === 'string' ? parseOpenCodeSemver(right) : right;
  if (!parsedRight) return true;
  if (semverCoreLt(left, parsedRight)) return true;
  if (semverCoreLt(parsedRight, left)) return false;
  return left.prerelease.length > 0 && parsedRight.prerelease.length === 0;
}

export interface OpenCodeSupportedVersionPolicy {
  minimumVersion: string;
  allowedPrerelease: boolean;
  requireCapabilities: boolean;
}
export type OpenCodeSupportLevel =
  | 'unsupported_too_old'
  | 'unsupported_prerelease'
  | 'supported_capabilities_pending'
  | 'production_supported';
export interface OpenCodeSupportDecision {
  supported: boolean;
  supportLevel: OpenCodeSupportLevel;
  semver: OpenCodeSemver | null;
  diagnostics: string[];
}

/** Capability evidence is obtained only after admitting stable legacy V1. */
export function evaluateLegacyOpenCodeSupport(input: {
  version: string;
  policy: OpenCodeSupportedVersionPolicy;
  capabilities: () => { ready: boolean; missing: string[] };
}): OpenCodeSupportDecision {
  const parsed = parseOpenCodeSemver(input.version);
  const { policy } = input;
  if (
    !parsed ||
    semverCoreLt(parsed, policy.minimumVersion) ||
    (parsed.major === 1 && semverCoreLt(parsed, MINIMUM_AGENT_TEAMS_OPENCODE_VERSION))
  ) {
    return {
      supported: false,
      supportLevel: 'unsupported_too_old',
      semver: parsed,
      diagnostics: [
        `OpenCode ${input.version} is below supported minimum ${policy.minimumVersion}`,
      ],
    };
  }
  if (parsed.prerelease.length) {
    return {
      supported: false,
      supportLevel: 'unsupported_prerelease',
      semver: parsed,
      diagnostics: [
        `OpenCode prerelease ${input.version} is not enabled for production team launch`,
      ],
    };
  }
  const classification = classifyNativeVersion(input.version);
  if (classification.kind !== 'recognized' || classification.generation !== 'v1') {
    return {
      supported: false,
      supportLevel:
        classification.kind === 'recognized'
          ? 'supported_capabilities_pending'
          : 'unsupported_too_old',
      semver: parsed,
      diagnostics: [
        classification.kind === 'recognized'
          ? `OpenCode ${input.version} native V2 is unqualified for production team launch`
          : `OpenCode ${input.version} has an unsupported native generation`,
      ],
    };
  }
  if (policy.requireCapabilities) {
    const capabilities = input.capabilities();
    if (!capabilities.ready)
      return {
        supported: false,
        supportLevel: 'supported_capabilities_pending',
        semver: parsed,
        diagnostics: capabilities.missing,
      };
  }
  return { supported: true, supportLevel: 'production_supported', semver: parsed, diagnostics: [] };
}
