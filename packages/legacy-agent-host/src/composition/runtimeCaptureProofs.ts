import { canonicalManagementValue, managementValuesEqual } from '../management/identity.js';
import type { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

export interface RuntimeCaptureProof {
  profile: RuntimeMemberProfile;
  identity: PreparedRuntimeProfileIdentity;
}

/**
 * Profile proofs retained by one capture preparation and published as `rows`. A lookup returns the
 * current identity of the first row whose profile has the requested canonical form, exactly like a
 * linear managementValuesEqual() scan over `rows`, so a row identity replaced later is still seen.
 * Retained profiles are frozen clones canonicalized once; if rows or their profiles were replaced,
 * added or reordered, the lookup is that linear scan itself.
 */
export class RuntimeCaptureProofs {
  readonly rows: RuntimeCaptureProof[] = [];
  readonly #retained: { row: RuntimeCaptureProof; profile: RuntimeMemberProfile }[] = [];
  readonly #first = new Map<string, number>();

  retain(profile: RuntimeMemberProfile, identity: PreparedRuntimeProfileIdentity): void {
    const retained = deepFreeze(structuredClone(profile)),
      key = canonicalManagementValue(retained),
      row = { profile: retained, identity };
    if (!this.#first.has(key)) this.#first.set(key, this.#retained.length);
    this.#retained.push({ row, profile: retained });
    this.rows.push(row);
  }

  find(profile: RuntimeMemberProfile): PreparedRuntimeProfileIdentity | undefined {
    if (!this.rows.length) return undefined;
    if (!this.#intact())
      return this.rows.find((row) => managementValuesEqual(row.profile, profile))?.identity;
    const index = this.#first.get(canonicalManagementValue(profile));
    return index === undefined ? undefined : this.rows[index]!.identity;
  }

  #intact(): boolean {
    return (
      this.rows.length === this.#retained.length &&
      this.#retained.every(
        ({ row, profile }, index) => this.rows[index] === row && row.profile === profile
      )
    );
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
  }
  return value;
}
