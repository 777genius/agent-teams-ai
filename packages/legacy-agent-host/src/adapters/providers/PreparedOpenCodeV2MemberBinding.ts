import { isDeepStrictEqual } from 'node:util';

import { managementValuesEqual } from '../../management/identity.js';
import {
  deriveSecretFingerprint,
  secretFingerprintKdfSchema,
  secretFingerprintsEqual,
} from '../../management/secretFingerprint.js';
import { runtimeDigest } from '../../runtime/identity.js';
import { PreparedOpenCodeV2EmbeddedCheckpoint } from './OpenCodeV2EmbeddedCheckpoint.js';

import type { RuntimeMemberProfile } from '../../composition/runtimeProfile.js';
import type { SecretFingerprintKdf } from '../../management/secretFingerprint.js';
import type { OpenConfig } from '@agent-teams/provider-session-contracts';

type MemberBinding = Readonly<{ backendId: string; teamId: string; memberId: string }>;
export interface OpenCodeV2SelectionBinding {
  readonly version: 1;
  readonly fingerprint: string;
  readonly fingerprintKdf: Readonly<SecretFingerprintKdf>;
}
function unavailable(): never { throw new Error('OpenCode V2 member binding unavailable'); }

/** Preserve the original selection and property order for retained JSON/SHA checkpoint comparisons. */
export function openCodeV2MemberBindingSelection(profile: RuntimeMemberProfile, binding: MemberBinding) {
  if (profile.provider !== 'opencode') return unavailable();
  const embedded = profile.protocolRevision === '2.1.4' ? profile.embedded : undefined;
  return {
    binding: { backendId: binding.backendId, teamId: binding.teamId, memberId: binding.memberId },
    memberId: profile.memberId,
    sessionId: profile.sessionId,
    ...(embedded ? { engine: { manifestSha256: embedded.manifestSha256,
      executableSha256: profile.executable.sha256, platform: embedded.platform, arch: embedded.arch },
      selection: { nativeOptions: profile.nativeOptions, model: profile.model,
        externalDirectory: embedded.externalDirectory,
        providerConfiguration: embedded.providerConfiguration ?? null,
        ...(profile.capturedMcpServers !== undefined ? { capturedMcpServers: profile.capturedMcpServers } : {}),
        ...(profile.capturedMcpSource !== undefined ? { capturedMcpSource: profile.capturedMcpSource } : {}),
        ...(embedded.configurationSource ? { configurationSource: embedded.configurationSource } : {}) } } : {}),
  };
}

/** Preclaim-only proof. Opening and closing consume it without deriving or changing its format. */
export class PreparedOpenCodeV2MemberBinding {
  readonly #selection: string;
  readonly #request: OpenConfig;
  readonly #value: string;
  readonly #marker: Readonly<OpenCodeV2SelectionBinding> | undefined;
  readonly #current: () => void;

  private constructor(selection: string, request: OpenConfig, value: string, marker: OpenCodeV2SelectionBinding | undefined,
    current: () => void) {
    current();
    this.#selection = selection;
    this.#request = structuredClone(request);
    this.#value = value;
    this.#marker = marker && Object.freeze({ ...marker,
      fingerprintKdf: Object.freeze({ ...marker.fingerprintKdf }) });
    this.#current = current;
    Object.freeze(this);
  }

  static is(value: unknown): value is PreparedOpenCodeV2MemberBinding {
    return value instanceof PreparedOpenCodeV2MemberBinding && #selection in value;
  }

  static async prepare(options: {
    profile: RuntimeMemberProfile;
    binding: MemberBinding;
    request: OpenConfig;
    fingerprintKdf: Readonly<SecretFingerprintKdf>;
    checkpoint?: PreparedOpenCodeV2EmbeddedCheckpoint;
    assertCurrent(): void;
    assertPreparationCurrent?(): void;
  }): Promise<PreparedOpenCodeV2MemberBinding> {
    const { checkpoint, request } = options;
    if (options.profile.provider !== 'opencode' || options.profile.protocolRevision !== '2.1.4' ||
        !options.profile.embedded || Boolean(request.checkpointRef) !== Boolean(checkpoint) ||
        checkpoint && !PreparedOpenCodeV2EmbeddedCheckpoint.is(checkpoint)) return unavailable();
    const selection = structuredClone(openCodeV2MemberBindingSelection(options.profile, options.binding));
    const serialized = JSON.stringify(selection), originalRequest = structuredClone(request);
    const descriptor = secretFingerprintKdfSchema.parse(options.fingerprintKdf);
    const retained = checkpoint?.selectionBinding;
    if (retained && !managementValuesEqual(retained.fingerprintKdf, descriptor)) return unavailable();
    let lost = false;
    const current = () => {
      if (lost) return unavailable();
      try {
        options.assertCurrent();
        if (JSON.stringify(openCodeV2MemberBindingSelection(options.profile, options.binding)) !== serialized ||
            !isDeepStrictEqual(request, originalRequest) || !managementValuesEqual(options.fingerprintKdf, descriptor))
          unavailable();
        options.assertCurrent();
      } catch (error) { lost = true; throw error; }
    };
    const preparing = () => { current(); options.assertPreparationCurrent?.(); current(); };
    preparing();
    if (checkpoint) {
      await checkpoint.readCheckpoint(request.checkpointRef!, request);
      preparing();
    }
    let marker: OpenCodeV2SelectionBinding | undefined;
    let value: string;
    if (checkpoint && !retained) {
      // Only a nominal, fully retained original can select its historical fast comparison.
      value = runtimeDigest(selection);
    } else {
      const proof = await deriveSecretFingerprint({
        domain: 'agent-teams/opencode-v2-member-binding/v1', selection,
      }, descriptor);
      preparing();
      if (retained && !secretFingerprintsEqual(proof.fingerprint, retained.fingerprint)) return unavailable();
      value = proof.fingerprint;
      marker = { version: 1, fingerprint: value, fingerprintKdf: proof.fingerprintKdf };
    }
    if (checkpoint) {
      await checkpoint.readCheckpoint(request.checkpointRef!, request);
      preparing();
    }
    const result = new PreparedOpenCodeV2MemberBinding(serialized, originalRequest, value, marker, current);
    preparing();
    return result;
  }

  assertMatches(profile: RuntimeMemberProfile, binding: MemberBinding, request: OpenConfig): void {
    if (!PreparedOpenCodeV2MemberBinding.is(this) ||
        !isDeepStrictEqual(request, this.#request) ||
        JSON.stringify(openCodeV2MemberBindingSelection(profile, binding)) !== this.#selection) unavailable();
  }

  read(profile: RuntimeMemberProfile, binding: MemberBinding, request: OpenConfig): string {
    this.#current();
    this.assertMatches(profile, binding, request);
    this.#current();
    return this.#value;
  }

  /** Pure original projection also permits the already-sealed owner's closing checkpoint. */
  checkpointMarker(): OpenCodeV2SelectionBinding | undefined {
    if (!PreparedOpenCodeV2MemberBinding.is(this)) return unavailable();
    return this.#marker && { ...this.#marker, fingerprintKdf: { ...this.#marker.fingerprintKdf } };
  }
}
