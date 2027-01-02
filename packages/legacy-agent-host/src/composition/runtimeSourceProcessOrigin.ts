import { ManagementCommandError } from '../management/commandIdentity.js';
import { isDeepStrictEqual } from 'node:util';
import type { RuntimeSourceRecord } from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type {
  RuntimeSourceRecipeSelection,
  RuntimeSourceReference,
  RuntimeSourceTeamScope,
} from './runtimeSourceContracts.js';
import { z } from 'zod';

import { isNativeProfilePath } from '../owned-process/nativePath.js';
import { runtimeDigest } from '../runtime/identity.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { claudeConnectionReferenceSchema } from '../management/claudeConnection.js';
import { runtimeTransportReferenceSchema } from '../management/runtimeTransport.js';

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !value.includes('\0'));
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const scope = z.object({ teamId: id, projectId: id, workspaceId: id }).strict();

/** Raw original selector captured before material preparation; it grants no source authority. */
export const hostLauncherSourceSelectionSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('runtime-source'),
      sourceId: hash,
      revision: hash,
      role: z.enum(['member', 'template', 'account-template']),
      index: z.number().int().min(0).max(255),
      memberId: id,
      scope,
      projectPath: z.string().min(1).max(8192).refine(isNativeProfilePath),
    })
    .strict(),
  z
    .object({
      kind: z.literal('management-source'),
      sourceId: hash,
      revision: hash,
      index: z.number().int().min(0).max(255),
      profileId: id,
      configRevision: id,
    })
    .strict(),
]);
export type HostLauncherSourceSelection = z.infer<typeof hostLauncherSourceSelectionSchema>;

export const runtimeSourceBaseIdentitySchema = z
  .object({
    version: z.literal(1),
    fingerprintKdf: secretFingerprintKdfSchema,
  })
  .strict();

/** Private original-source selector. It carries no grant and is never a renderer/Runtime request. */
export const runtimeSourceProcessOriginSchema = z
  .object({
    sourceId: hash,
    revision: hash,
    claudeConnection: claudeConnectionReferenceSchema.optional(),
    runtimeTransport: runtimeTransportReferenceSchema.optional(),
    origin: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('management'), profileId: id, configRevision: id }).strict(),
      z
        .object({
          kind: z.literal('runtime'),
          scope,
          projectPath: z.string().min(1).max(8192).refine(isNativeProfilePath),
          teamId: id,
          memberId: id,
          recipeIdentity: hash,
          baseIdentity: runtimeSourceBaseIdentitySchema.optional(),
        })
        .strict(),
    ]),
  })
  .strict()
  .refine(
    (value) =>
      value.origin.kind !== 'runtime' ||
      !Object.hasOwn(value.origin, 'baseIdentity') ||
      value.origin.baseIdentity !== undefined
  );
export type RuntimeSourceProcessOrigin = z.infer<typeof runtimeSourceProcessOriginSchema>;

export interface SourceRecipeIdentity {
  provider: string;
  accountBinding: string;
  executable: { path: string; sha256: string };
  environment: Record<string, string>;
  windowsBroker?:
    | {
        path: string;
        sha256: string;
        arch: string;
        protocol: number;
        capability?: string | undefined;
      }
    | undefined;
  nativeGeneration?: string | undefined;
  configNamespace?: string | undefined;
}

/** Stable original recipe identity; model/run/worktree derivation cannot substitute account or code. */
export function runtimeSourceRecipeIdentity(profile: SourceRecipeIdentity): string {
  return runtimeDigest(runtimeSourceRecipeMaterial(profile));
}

/** Template recipes may derive member labels only inside their captured team scope. */
export function matchesRuntimeSourceRecipe(
  recipe: RuntimeMemberProfile,
  original: RuntimeMemberProfile,
  selection: RuntimeSourceRecipeSelection
): boolean {
  const supplied = { ...recipe },
    expected = { ...original };
  if (selection.slot.kind !== 'member') {
    if (recipe.teamId !== selection.scope.teamId) return false;
    for (const key of [
      'teamId',
      'memberId',
      'principalId',
      'sessionId',
      'generation',
      'configRevision',
    ]) {
      Reflect.deleteProperty(supplied, key);
      Reflect.deleteProperty(expected, key);
    }
  }
  return isDeepStrictEqual(supplied, expected);
}

/** The exact historical BASE subset; full raw originals are guarded separately by their owner. */
export function runtimeSourceRecipeMaterial(profile: SourceRecipeIdentity) {
  return {
    provider: profile.provider,
    accountBinding: profile.accountBinding,
    executable: profile.executable,
    environment: Object.fromEntries(
      Object.entries(profile.environment).sort(([left], [right]) =>
        left < right ? -1 : left > right ? 1 : 0
      )
    ),
    windowsBroker: profile.windowsBroker ?? null,
    nativeGeneration: profile.provider === 'opencode' ? (profile.nativeGeneration ?? 'v1') : null,
    configNamespace:
      profile.provider === 'claude' ? (profile.configNamespace ?? 'custom-directory') : null,
  };
}

/**
 * Seed selection material. A repaired OpenCode V2 support instance moves to a new directory
 * with the same pinned manifest and engine version; that directory is not part of the selection.
 */
export function runtimeSourceSeedMaterial(seed: ProviderManagementProfile): unknown {
  if (seed.provider !== 'opencode' || seed.embedded === undefined) return seed;
  const { directory: _directory, ...embedded } = seed.embedded;
  return { ...seed, embedded };
}

/** Projection after the actual legacy reference was resolved by its existing owner. */
export function legacyRuntimeSourceProcessOrigin(
  reference: RuntimeSourceReference,
  scope: RuntimeSourceTeamScope,
  projectPath: string,
  recipe: RuntimeMemberProfile,
  native: boolean
): RuntimeSourceProcessOrigin | undefined {
  if (recipe.teamId !== scope.teamId) sourceFailure('held');
  if (!native) return undefined;
  if (recipe.provider === 'opencode') sourceFailure('held');
  return runtimeSourceProcessOriginSchema.parse({
    sourceId: reference.sourceId,
    revision: reference.revision,
    ...(recipe.provider === 'claude' && recipe.claudeConnection ? { claudeConnection: recipe.claudeConnection } : {}),
    ...(recipe.runtimeTransport ? { runtimeTransport: recipe.runtimeTransport } : {}),
    origin: {
      kind: 'runtime',
      scope: { teamId: scope.teamId, projectId: scope.projectId, workspaceId: scope.workspaceId },
      projectPath,
      teamId: recipe.teamId,
      memberId: recipe.memberId,
      recipeIdentity: runtimeSourceRecipeIdentity(recipe),
    },
  });
}

/** The original base management slot is the source of these public coordinates. */
export function runtimeSourceManagementOrigin(
  record: RuntimeSourceRecord,
  seed: ProviderManagementProfile
): RuntimeSourceProcessOrigin {
  const transport = record.candidate.runtimeTransport ?? seed.runtimeTransport;
  return runtimeSourceProcessOriginSchema.parse({
    sourceId: record.grant.targetId,
    revision: record.revision,
    ...(record.candidate.claudeConnection ? { claudeConnection: record.candidate.claudeConnection } : {}),
    ...(transport ? { runtimeTransport: transport } : {}),
    origin: {
      kind: 'management',
      profileId: seed.profileId,
      configRevision: seed.configRevision,
    },
  });
}

export function sourceFailure(code: 'invalid' | 'conflict' | 'held'): never {
  throw new ManagementCommandError(code);
}
