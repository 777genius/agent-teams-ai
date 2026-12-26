import { isDeepStrictEqual } from 'node:util';
import { runtimeDigest } from '../runtime/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

const held = (): never => { throw new TeamLaunchError('hold', 'runtime-template-retained-original'); };

/**
 * Readonly compatibility for an actual retained capture or pre-Team ModelProbe.
 * Trusted composition supplies its real reader and retains its existing recipe/profile comparison.
 */
export class RetainedRuntimeRecipeOriginal {
  readonly #teamId: string;
  readonly #memberIds: ReadonlySet<string>;
  readonly #original: unknown;
  readonly #current: () => void;

  private constructor(teamId: string, memberIds: readonly string[], original: unknown, current: () => void) {
    current();
    this.#teamId = teamId;
    this.#memberIds = new Set(memberIds);
    this.#original = original;
    this.#current = current;
    Object.freeze(this);
  }

  static capture(options: {
    teamId: string;
    memberIds: readonly string[];
    original: unknown;
    readOriginal(): unknown;
    assertCurrent(): void;
  }): RetainedRuntimeRecipeOriginal {
    const { teamId, memberIds, readOriginal, assertCurrent } = options;
    if (!teamId || teamId.length > 256 || memberIds.length < 1 || memberIds.length > 256 ||
        new Set(memberIds).size !== memberIds.length ||
        memberIds.some(value => !value || value.length > 256)) held();
    const original = structuredClone(options.original);
    if (original === null || typeof original !== 'object' || Array.isArray(original) ||
        'templateIdentity' in original && original.templateIdentity !== undefined ||
        'templateIdentityVersion' in original && original.templateIdentityVersion !== undefined ||
        'selectionFingerprintKdf' in original && original.selectionFingerprintKdf !== undefined) held();
    let lost = false;
    const current = () => {
      if (lost) held();
      try {
        assertCurrent();
        if (!isDeepStrictEqual(options.original, original) || !isDeepStrictEqual(readOriginal(), original)) held();
      } catch (error) { lost = true; throw error; }
    };
    current();
    return new RetainedRuntimeRecipeOriginal(teamId, [...memberIds], original, current);
  }

  static is(value: unknown): value is RetainedRuntimeRecipeOriginal {
    return value instanceof RetainedRuntimeRecipeOriginal && #teamId in value;
  }

  assertCurrent(): void { this.#current(); }

  assertOriginal(value: unknown): void {
    this.#current();
    if (!isDeepStrictEqual(value, this.#original)) held();
    this.#current();
  }

  /** No fresh caller receives this historical identity; the enclosing original is checked again. */
  fingerprint(teamId: string, memberId: string, template: RuntimeMemberProfile): string {
    this.#current();
    if (teamId !== this.#teamId || !this.#memberIds.has(memberId)) held();
    const value = runtimeDigest(template);
    this.#current();
    return value;
  }
}
