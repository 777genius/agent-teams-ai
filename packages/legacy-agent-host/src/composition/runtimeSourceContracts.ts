import { createHash } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { claudeConnectionReferenceSchema } from '../management/claudeConnection.js';
import { runtimeTransportMaterialSchema, runtimeTransportReferenceSchema } from '../management/runtimeTransport.js';
export { projectRuntimeTransportEnvironment, withoutRuntimeTransportEnvironment, runtimeTransportKeys, runtimeTransportMaterialSchema,
  runtimeTransportReferenceSchema, RuntimeTransportError, PreparedRuntimeTransport,
} from '../management/runtimeTransport.js';
export type { CapturedRuntimeTransport, RuntimeTransportMaterial, RuntimeTransportReference,
  RuntimeTransportSeed, RuntimeTransportPlatform,
} from '../management/runtimeTransport.js';
export {
  captureClaudeConnectionFile, assertClaudeConnectionFile, claudeConnectionMaterialSchema,
  claudeConnectionReferenceSchema, PreparedClaudeConnection,
} from '../management/claudeConnection.js';
export type {
  CapturedClaudeConnection, ClaudeConnectionMaterial, ClaudeConnectionReference,
} from '../management/claudeConnection.js';
export {
  getPreferredQualifiedCodexVersion,
  isQualifiedCodexVersion,
} from './qualifiedCodexVersion.js';
import { openCodeV2EmbeddedProfileSchema } from './openCodeV2EmbeddedProfile.js';
import {
  openCodeConfigurationReferenceSchema,
  openCodeConfiguredModelSchema,
} from './openCodeConfigurationReference.js';
import { openCodeManagedPreferencesSchema } from './openCodeManagedPreferences.js';
export {
  openCodeManagedPreferencesSchema,
  openCodeManagedPreferencesDigest,
} from './openCodeManagedPreferences.js';
export type { OpenCodeManagedPreferences } from './openCodeManagedPreferences.js';
import { runtimeSourceRefusalSchema } from '../management/runtimeSourceVerification.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { runtimeDigest } from '../runtime/identity.js';
import { managementDigest } from '../management/identity.js';
export { runtimeSourceRefusalSchema };
export type { RuntimeSourceRefusal } from '../management/runtimeSourceVerification.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type {
  HostLauncherSourceSelection,
  RuntimeSourceProcessOrigin,
} from './runtimeSourceProcessOrigin.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { DesktopBackendDescriptor } from '../owned-process/readCapturedProfile.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';

/** Preserve the exact historical hash preimage; presentation metadata never identifies a source. */
export function legacyDesktopRuntimeSourceTargetId(
  selected: NonNullable<DesktopBackendDescriptor['management']>[number],
  owner: DesktopBackendDescriptor['owners'][number]
): string {
  const originalSelected = Object.fromEntries(Object.entries(selected).filter(
    ([key]) => key !== 'accountLabel' && key !== 'hasSavedConnections'
  ));
  return createHash('sha256').update(JSON.stringify({ selected: originalSelected, owner })).digest('hex');
}

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !value.includes('\0'));
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const path = z
  .string()
  .min(1)
  .max(8192)
  .refine((value) => !value.includes('\0') && isAbsolute(value) && resolve(value) === value);
const executable = z.object({ path, sha256: hash }).strict();
const nativeVersion = z.string().regex(/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/);
const nativeCli = z
  .object({
    executable,
    version: nativeVersion,
    generation: z.enum(['v1', 'v2']).optional(),
  })
  .strict();
const teamScope = z.object({ teamId: id, projectId: id, workspaceId: id }).strict();
export type RuntimeSourceTeamScope = z.infer<typeof teamScope>;
const embeddedDelivery = z
  .object({
    version: openCodeV2EmbeddedProfileSchema.shape.version,
    directory: path,
    manifestSha256: hash,
    platform: openCodeV2EmbeddedProfileSchema.shape.platform,
    arch: openCodeV2EmbeddedProfileSchema.shape.arch,
  })
  .strict();

/** Main derives this from one original private descriptor entry, never a renderer payload. */
export const legacyRuntimeSourceGrantSchema = z
  .object({
    targetId: hash,
    ownerId: id,
    ownerRevision: id,
    contextId: id,
    projectPath: path.nullable(),
    runtimeId: z.enum(['claude', 'codex', 'opencode']),
    profileId: id,
    configRevision: id,
    teamScopes: z.array(teamScope).max(256),
  })
  .strict();

/** Structural branch metadata; only an actual installed original can issue its authority. */
export const runtimeSourceAuthoritySchema = z
  .object({
    version: z.literal(1),
    kind: z.enum(['desktop', 'host-profile']),
  })
  .strict();
export const protectedRuntimeSourceGrantSchema = legacyRuntimeSourceGrantSchema.extend({
  runtimeId: z.literal('opencode'),
  sourceAuthority: runtimeSourceAuthoritySchema,
});
export type ProtectedRuntimeSourceGrant = z.infer<typeof protectedRuntimeSourceGrantSchema>;
export const runtimeSourceGrantSchema = legacyRuntimeSourceGrantSchema;
/** Explicit additive input branch; historical grant decoding remains the same strict object. */
export const runtimeSourceInputGrantSchema = z.union([
  legacyRuntimeSourceGrantSchema,
  protectedRuntimeSourceGrantSchema,
]);
export type RuntimeSourceGrant = z.infer<typeof runtimeSourceInputGrantSchema>;

const familyOwner = z.object({ ownerId: id, profileId: id, storageRoot: path }).strict();
export const runtimeSourceFamilyAuthoritySchema = z.discriminatedUnion('kind', [
  z
    .object({
      version: z.literal(1),
      kind: z.literal('desktop'),
      owner: familyOwner,
      slot: z
        .object({ runtimeId: z.literal('opencode'), contextId: id, projectPath: path.nullable(), profileId: id.optional() })
        .strict(),
    })
    .strict(),
  z
    .object({
      version: z.literal(1),
      kind: z.literal('host-profile'),
      owner: familyOwner,
      slot: z
        .object({
          runtimeId: z.literal('opencode'),
          managementSlot: z.number().int().min(0).max(15),
          profileId: id,
        })
        .strict(),
    })
    .strict(),
]);
export type RuntimeSourceFamilyAuthority = z.infer<typeof runtimeSourceFamilyAuthoritySchema>;
// Built once: guards derive this address per record, and a fresh schema recompiles its parser.
const runtimeSourceFamilyPlacementSchema = z
  .object({ contextId: id, projectPath: path.nullable() })
  .strict();

/** Nonsecret coordinates only; the caller must independently retain its actual installed issuer. */
export function runtimeSourceFamilyAddress(
  raw: RuntimeSourceFamilyAuthority,
  placement?: Pick<RuntimeSourceGrant, 'contextId' | 'projectPath'>
) {
  const authority = runtimeSourceFamilyAuthoritySchema.parse(raw);
  const familyId = managementDigest({ domain: 'agent-teams/runtime-source-family/v1', authority });
  if (authority.kind === 'desktop') return { familyId, sourceId: familyId };
  const selected = runtimeSourceFamilyPlacementSchema.parse(placement);
  return {
    familyId,
    sourceId: managementDigest({
      domain: 'agent-teams/runtime-source-host-placement/v1',
      familyId,
      placement: selected,
    }),
  };
}

export function runtimeSourceManagementTargetId(
  sourceId: string,
  selection:
    | { kind: 'base'; profileId: string; configRevision: string }
    | {
        kind: 'source';
        sourceId: string;
        revision: string;
        profileId: string;
        configRevision: string;
      }
) {
  const selected = z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('base'), profileId: id, configRevision: id }).strict(),
      z
        .object({
          kind: z.literal('source'),
          sourceId: hash,
          revision: hash,
          profileId: id,
          configRevision: id,
        })
        .strict(),
    ])
    .parse(selection);
  return managementDigest({
    domain: 'agent-teams/main-management-target/source-family/v1',
    sourceId: hash.parse(sourceId),
    selection: selected,
  });
}

/** A source reference only: accounts, credentials, environment and native session IDs stay in the seed. */
export const runtimeSourceCandidateSchema = z
  .object({
    sourceKind: z.enum(['captured', 'bundled', 'app-managed', 'path', 'override']),
    executable,
    embedded: embeddedDelivery.optional(),
    /** The CLI selecting the runtime generation; for embedded V2 it is not the Bun executor. */
    nativeCli: nativeCli.optional(),
    openCodeConfiguration: openCodeConfigurationReferenceSchema.optional(),
    openCodeDefault: openCodeConfiguredModelSchema.optional(),
    openCodePreferences: openCodeManagedPreferencesSchema.optional(),
    claudeConnection: claudeConnectionReferenceSchema.optional(),
    runtimeTransport: runtimeTransportReferenceSchema.optional(),
  })
  .strict();
export type RuntimeSourceCandidate = z.infer<typeof runtimeSourceCandidateSchema>;

/** Private read projection only; source publication and retained identity bytes stay unchanged. */
export function runtimeSourceNativeExecutableDigest(
  value: RuntimeSourceCandidate['executable']
): string {
  const selected = executable.parse(value);
  return runtimeDigest({ path: selected.path, sha256: selected.sha256 });
}

/** Installer selection without access to the Host's private execution paths. */
export const runtimeSourceNativeSelectionSchema = z
  .object({
    sourceKind: z.enum(['bundled', 'app-managed', 'path', 'override']),
    nativeCli,
    embedded: embeddedDelivery.optional(),
  })
  .strict();
export type RuntimeSourceNativeSelection = z.infer<typeof runtimeSourceNativeSelectionSchema>;
export type RuntimeSourcePublishIntent = { commandId: string; expectedRevision: string } & (
  | { candidate: RuntimeSourceCandidate; nativeSelection?: never }
  | { nativeSelection: RuntimeSourceNativeSelection; candidate?: never }
);

export const runtimeSourceReferenceSchema = z.object({ sourceId: hash, revision: hash }).strict();
export type RuntimeSourceReference = z.infer<typeof runtimeSourceReferenceSchema>;

/** Trusted raw slot and explicit source choice, captured before selected preparation. */
export const runtimeSourceRecipeSelectionSchema = z
  .object({
    slot: z.discriminatedUnion('kind', [
      z.object({ kind: z.enum(['member', 'template']), index: z.number().int().nonnegative() }).strict(),
      z.object({ kind: z.literal('account-template'), index: z.number().int().min(0).max(15), profileId: id }).strict(),
    ]),
    scope: teamScope,
    projectPath: path,
    selection: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('current') }).strict(),
      z.object({ kind: z.literal('reference'), reference: runtimeSourceReferenceSchema }).strict(),
      z.object({ kind: z.literal('absent') }).strict(),
    ]),
  })
  .strict();
export type RuntimeSourceRecipeSelection = z.infer<typeof runtimeSourceRecipeSelectionSchema>;
/** Metadata surface only; the preparation owner requires its actual private issued object. */
export interface RuntimeSourceRecipeOriginal {
  readonly reference: RuntimeSourceReference | undefined;
  assertCurrent(): void;
}
export type RuntimeSourcePreparationFlight<T> = Readonly<{
  result: Promise<T>;
  /** Resolves only after the existing preparation owner's operation has been removed. */
  settlement: Promise<Readonly<{ confirmed: true }>>;
}>;
export interface PreparedRuntimeSourceManagement {
  readonly profile: ProviderManagementProfile;
  readonly processOrigin: RuntimeSourceProcessOrigin | undefined;
  assertCurrent(): void;
}
export interface PreparedRuntimeSourceLauncher {
  assertCurrent(): void;
  readProcessOrigin(): RuntimeSourceProcessOrigin | undefined;
}
/** A captured private original. Its labels alone cannot recreate a selected source. */
export interface RuntimeSourceManagementOriginal {
  readonly selection:
    | Extract<HostLauncherSourceSelection, { kind: 'management-source' }>
    | undefined;
  assertCurrent(): void;
  prepare(
    assertOperation: () => void
  ): RuntimeSourcePreparationFlight<PreparedRuntimeSourceManagement>;
}
/** Finite UI metadata only; this projection carries no prepared profile or launch authority. */
export type RuntimeRecipeConfiguration = ReturnType<
  typeof import('./launchConfiguration.js').selectedLaunchConfiguration
>;
export const runtimeRecipeConfigurationSchema = z
  .object({
    provider: z.enum(['claude', 'codex', 'opencode']),
    workspace: path,
    workspaceInherited: z.boolean().optional(),
    model: id,
    qualifiedModel: z
      .string()
      .min(1)
      .max(513)
      .refine((value) => !value.includes('\0'))
      .optional(),
    capabilities: z
      .array(z.enum(['model', 'effort', 'fastMode', 'permissions', 'context']))
      .max(5)
      .refine((value) => new Set(value).size === value.length),
    effort: id.optional(),
    fastMode: z.boolean().optional(),
    permissions: z.enum(['manual', 'bypass']).optional(),
    context: z.enum(['model-default', 'one-million']).optional(),
  })
  .strict();
export const runtimeSourceSummarySchema = z
  .object({
    ...runtimeSourceReferenceSchema.shape,
    profileId: id,
    configRevision: id,
    sourceKind: z.enum(['captured', 'bundled', 'app-managed', 'path', 'override']),
    nativeGeneration: z.enum(['v1', 'v2']).optional(),
    cliVersion: id.optional(),
    /** Codex native executable identity for the original Main resolver join; never a public status field. */
    nativeExecutableDigest: hash.optional(),
    engineVersion: id.optional(),
    /** Read-only freshness check; no source paths, contents or credentials leave the Host. */
    configurationCurrent: z.boolean().optional(),
    /** Safe preference values remain private to the captured recipe. */
    preferencesDigest: hash.optional(),
    claudeConnection: claudeConnectionReferenceSchema.optional(),
    runtimeTransport: runtimeTransportReferenceSchema.optional(),
  })
  .strict();
export type RuntimeSourceSummary = z.infer<typeof runtimeSourceSummarySchema>;
export const runtimeSourcePublicationSchema = z
  .object({
    commandId: id,
    phase: z.enum(['prepared', 'verifying', 'verified', 'held', 'published']),
    selection: runtimeSourceSummarySchema.optional(),
    reason: runtimeSourceRefusalSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      (value.phase === 'published') === (value.selection !== undefined) &&
      (value.reason === undefined || value.phase === 'held')
  );
export type RuntimeSourcePublication = z.infer<typeof runtimeSourcePublicationSchema>;

export const legacyPublishRuntimeSourceSchema = z
  .object({
    grant: legacyRuntimeSourceGrantSchema,
    commandId: id,
    expectedRevision: hash,
    candidate: runtimeSourceCandidateSchema,
    intent: z.literal('configuration').optional(),
  })
  .strict();
export const publishRuntimeSourceSchema = legacyPublishRuntimeSourceSchema;
export const runtimeSourcePublicationInputSchema = publishRuntimeSourceSchema.extend({
  grant: runtimeSourceInputGrantSchema,
});
export type PublishRuntimeSource = z.infer<typeof runtimeSourcePublicationInputSchema>;

/** These values describe the actual selected strict seed; parsing does not qualify that seed. */
export const runtimeSourceSeedMetadataSchema = z
  .object({
    nativeGeneration: z.enum(['v1', 'v2']),
    engineVersion: openCodeV2EmbeddedProfileSchema.shape.version.nullable(),
  })
  .strict();
export const runtimeSourceIdentitySchema = z
  .object({
    version: z.literal(1),
    selectionDigest: hash,
    fingerprintKdf: secretFingerprintKdfSchema,
    candidateFingerprint: hash,
    seedMetadata: runtimeSourceSeedMetadataSchema,
  })
  .strict();
export type RuntimeSourceIdentity = z.infer<typeof runtimeSourceIdentitySchema>;
export const runtimeSourcePredecessorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('seed') }).strict(),
  z
    .object({
      kind: z.literal('protected'),
      sourceId: hash,
      revision: hash,
      commandId: id,
    })
    .strict(),
  z
    .object({
      kind: z.literal('legacy'),
      sourceId: hash,
      revision: hash,
      commandId: z.string().min(1).max(256),
      algorithm: z.enum(['raw-seed-v1', 'protected-seed-v2']),
    })
    .strict(),
]);

/** Private complete publication only; existing RPC request codecs remain closed. */
export const protectedRuntimeSourceInputSchema = publishRuntimeSourceSchema.extend({
  grant: protectedRuntimeSourceGrantSchema,
  sourceIdentity: runtimeSourceIdentitySchema,
  predecessor: runtimeSourcePredecessorSchema,
});
export type ProtectedRuntimeSourceInput = z.infer<typeof protectedRuntimeSourceInputSchema>;
export const protectedRuntimeSourceRecordSchema = z
  .object({
    revision: hash,
    previousRevision: hash,
    commandId: id,
    grant: protectedRuntimeSourceGrantSchema,
    candidate: runtimeSourceCandidateSchema,
    intent: publishRuntimeSourceSchema.shape.intent,
    sourceIdentity: runtimeSourceIdentitySchema,
    predecessor: runtimeSourcePredecessorSchema,
  })
  .strict();
export type ProtectedRuntimeSourceRecord = z.infer<typeof protectedRuntimeSourceRecordSchema>;

/** Validate the required pair on its original container, before any projection can drop a field. */
export function validRuntimeSourceIdentityPair(value: object): boolean {
  if (
    !value ||
    ['selectionDigest', 'selectionFingerprintKdf', 'sourceIdentity'].some(
      (field) => !Object.hasOwn(value, field)
    )
  )
    return false;
  const digest = hash.safeParse(Reflect.get(value, 'selectionDigest'));
  const descriptor = secretFingerprintKdfSchema.safeParse(
    Reflect.get(value, 'selectionFingerprintKdf')
  );
  const identity = runtimeSourceIdentitySchema.safeParse(Reflect.get(value, 'sourceIdentity'));
  return (
    digest.success &&
    descriptor.success &&
    identity.success &&
    digest.data === identity.data.selectionDigest &&
    descriptor.data.version === identity.data.fingerprintKdf.version &&
    descriptor.data.salt === identity.data.fingerprintKdf.salt
  );
}

export const refreshRuntimeConfigurationSchema = z
  .object({
    grant: runtimeSourceGrantSchema,
    commandId: id,
    expectedRevision: hash,
    openCodePreferences: openCodeManagedPreferencesSchema.optional(),
    claudeConnection: claudeConnectionReferenceSchema.nullable().optional(),
    runtimeTransport: runtimeTransportReferenceSchema.optional(),
  })
  .strict();
export const refreshRuntimeConfigurationInputSchema = refreshRuntimeConfigurationSchema.extend({
  grant: runtimeSourceInputGrantSchema,
});
export type RuntimeConfigurationRefreshIntent = Omit<
  z.infer<typeof refreshRuntimeConfigurationSchema>,
  'grant'
>;
const nativePublicationRequestSchema = z
  .object({
    grant: runtimeSourceGrantSchema,
    commandId: id,
    expectedRevision: hash,
    nativeSelection: runtimeSourceNativeSelectionSchema,
  })
  .strict();
export const publishRuntimeSourceRequestSchema = z.union([
  publishRuntimeSourceSchema,
  nativePublicationRequestSchema,
]);
export const runtimeSourcePublishInputSchema = z.union([
  runtimeSourcePublicationInputSchema,
  nativePublicationRequestSchema.extend({ grant: runtimeSourceInputGrantSchema }),
]);
export const runtimeSourceReadSchema = z.object({ grant: runtimeSourceGrantSchema }).strict();
export const runtimeSourceInputReadSchema = runtimeSourceReadSchema.extend({
  grant: runtimeSourceInputGrantSchema,
});
export const runtimeSourceTransportCaptureSchema = z.object({
  grant: runtimeSourceInputGrantSchema,
  material: runtimeTransportMaterialSchema,
  original: runtimeSourceReferenceSchema.optional(),
}).strict();
export type RuntimeSourceTransportCapture = z.infer<typeof runtimeSourceTransportCaptureSchema>;
export const runtimeSourceLookupSchema = z
  .object({
    grant: runtimeSourceGrantSchema,
    commandId: id,
  })
  .strict();
export const runtimeSourceInputLookupSchema = runtimeSourceLookupSchema.extend({
  grant: runtimeSourceInputGrantSchema,
});
export const runtimeSourceManagementOriginalRequestSchema = z
  .object({
    grant: runtimeSourceInputGrantSchema,
    operationId: id,
    purpose: z.literal('cancel').optional(),
  })
  .strict();
export const runtimeSourceManagementOriginalResponseSchema = z
  .object({
    operationId: id,
    sourceId: hash,
    revision: hash,
    commandId: id,
    profileId: id,
    configRevision: id,
    runtimeTransport: runtimeTransportReferenceSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.profileId === `runtime-source:${value.revision}` &&
      value.configRevision === value.profileId
  );
export type RuntimeSourceManagementOriginalResponse = z.infer<
  typeof runtimeSourceManagementOriginalResponseSchema
>;

/** Selection is captured before asynchronous launch preparation; replay resolves only this reference. */
export interface RuntimeRecipeSources {
  /** Exact retained grant metadata only; never consults the current source pointer. */
  accountTemplateProfileId?(reference: RuntimeSourceReference): string | undefined;
  /** Closed selected-source preparation; implementations must retain the actual original. */
  captureRecipeSelection?(selection: RuntimeSourceRecipeSelection): RuntimeSourceRecipeOriginal;
  assertRecipeSelection?(
    original: RuntimeSourceRecipeOriginal,
    selection: RuntimeSourceRecipeSelection
  ): void;
  assertRecipeOriginal?(
    original: RuntimeSourceRecipeOriginal,
    selection: RuntimeSourceRecipeSelection
  ): void;
  prepareRecipeSelection?(
    original: RuntimeSourceRecipeOriginal,
    assertOperation: () => void
  ): Readonly<{
    result: Promise<Readonly<{ assertCurrent(): void }>>;
    settlement: Promise<Readonly<{ confirmed: true }>>;
  }>;
  prepareLauncherRecipeSelection?(
    original: RuntimeSourceRecipeOriginal,
    recipe: RuntimeMemberProfile,
    identity: CapturedHostFingerprintIdentity,
    assertOperation: () => void
  ): RuntimeSourcePreparationFlight<PreparedRuntimeSourceLauncher>;
  resolvePreparedRecipe?(
    original: RuntimeSourceRecipeOriginal,
    recipe: RuntimeMemberProfile
  ): RuntimeMemberProfile;
  projectRecipeConfiguration?(
    original: RuntimeSourceRecipeOriginal,
    project: (recipe: RuntimeMemberProfile) => RuntimeRecipeConfiguration
  ): RuntimeRecipeConfiguration;
  preparedProcessOrigin?(
    original: RuntimeSourceRecipeOriginal,
    recipe: RuntimeMemberProfile
  ): RuntimeSourceProcessOrigin | undefined;
  /** Optional private process witness; no returned recipe or persisted capture contains it. */
  processOrigin?(
    reference: RuntimeSourceReference,
    scope: RuntimeSourceTeamScope,
    projectPath: string,
    recipe: RuntimeMemberProfile
  ): RuntimeSourceProcessOrigin | undefined;
  /** Restore may establish original-reference eligibility before resolving any current template. */
  assertReferenceAvailable?(
    reference: RuntimeSourceReference,
    scope: RuntimeSourceTeamScope,
    projectPath: string
  ): void;
  currentForRecipe(
    scope: RuntimeSourceTeamScope,
    projectPath: string,
    recipe: RuntimeMemberProfile
  ): RuntimeSourceReference | undefined;
  resolveRecipe(
    reference: RuntimeSourceReference,
    scope: RuntimeSourceTeamScope,
    projectPath: string,
    recipe: RuntimeMemberProfile
  ): RuntimeMemberProfile;
}

/** An empty-address revision is metadata; actual absence and family debt remain owner checks. */
export function emptyRuntimeSourceRevision(sourceId: string): string {
  return managementDigest({
    domain: 'agent-teams/runtime-source-empty/v1',
    sourceId: runtimeSourceReferenceSchema.shape.sourceId.parse(sourceId),
  });
}

function protectedPublicationIdentity(input: ProtectedRuntimeSourceInput) {
  return {
    commandId: input.commandId,
    grant: input.grant,
    sourceIdentity: input.sourceIdentity,
    predecessor: input.predecessor,
    intent: input.intent ?? null,
  };
}

/** The complete raw candidate is separately slow-protected, never fast-hashed here. */
export function protectedRuntimeSourceFingerprint(raw: unknown): string {
  const input = protectedRuntimeSourceInputSchema.parse(raw);
  return managementDigest({
    domain: 'agent-teams/runtime-source-command/v3',
    expectedRevision: input.expectedRevision,
    ...protectedPublicationIdentity(input),
  });
}

export function protectedRuntimeSourceRevision(raw: unknown): string {
  const input = protectedRuntimeSourceInputSchema.parse(raw);
  return managementDigest({
    domain: 'agent-teams/runtime-source-revision/v3',
    previousRevision: input.expectedRevision,
    ...protectedPublicationIdentity(input),
  });
}
