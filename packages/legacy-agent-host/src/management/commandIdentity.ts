import { modelSelectionSchema } from '../modelSelection.js';
import { READINESS_EPOCH_MAX_MS } from './readinessEpoch.js';
import { modelProbeLimitsSchema } from './modelLimits.js';
import { runtimeSourceRefusalSchema } from './runtimeSourceVerification.js';
import { openCodeV2CredentialProgressSchema } from './openCodeV2CredentialRecord.js';
import { openCodeV2NativeFileWitnessSchema } from '../adapters/providers/OpenCodeV2SelectedFileKey.js';
import {
  runtimeSourceIdentitySchema,
  validRuntimeSourceIdentityPair,
} from '../composition/runtimeSourceContracts.js';
import { z } from 'zod';
import { managementValuesEqual } from './identity.js';
import { secretFingerprintKdfSchema } from './secretFingerprint.js';
import type { SecretFingerprintKdf } from './secretFingerprint.js';
import type {
  ProviderOAuthAuthorization,
  ProviderOAuthSnapshot,
  ProviderModelProbeSnapshot,
} from './contracts.js';
const id = z.string().min(1).max(256);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const managementCommandIdentityShape = {
  schemaVersion: z.literal(1),
  commandId: id,
  profileId: id,
  configRevision: id,
  providerId: id,
  fingerprint: hash,
  selectionDigest: hash,
  selectionFingerprintKdf: secretFingerprintKdfSchema.optional(),
  resourceId: hash,
  resourceHeld: z.boolean(),
};

/** Algorithm metadata only; an actual original and prepared material still authorize use. */
export const profileDigestIdentitySchema = z
  .object({
    version: z.literal(1),
    fingerprintKdf: secretFingerprintKdfSchema,
  })
  .strict();
export type ProfileDigestIdentity = z.infer<typeof profileDigestIdentitySchema>;

const profileDigestPairs = [
  ['recipeDigest', 'recipeIdentity'],
  ['baseRecipeDigest', 'baseRecipeIdentity'],
  ['templateDigest', 'templateDigestIdentity'],
  ['configurationDigest', 'configurationIdentity'],
  ['baseConfigurationDigest', 'baseConfigurationIdentity'],
] as const;

/** Inspect the original object: own undefined is not an absent historical companion.
 * Existing record schemas remain responsible for required hashes and null Skip branches. */
export function validProfileDigestPairs(value: object): boolean {
  return profileDigestPairs.every(
    ([digest, identity]) =>
      !Object.hasOwn(value, identity) ||
      (hash.safeParse(Reflect.get(value, digest)).success &&
        profileDigestIdentitySchema.safeParse(Reflect.get(value, identity)).success)
  );
}

/** Structural equality only; callers retain their actual required-field/original checks. */
export function sameProfileDigestPair(
  leftDigest: string | null | undefined,
  leftIdentity: ProfileDigestIdentity | undefined,
  rightDigest: string | null | undefined,
  rightIdentity: ProfileDigestIdentity | undefined
): boolean {
  if (leftDigest !== rightDigest) return false;
  if (leftIdentity === undefined || rightIdentity === undefined)
    return leftIdentity === rightIdentity;
  return (
    profileDigestIdentitySchema.safeParse(leftIdentity).success &&
    profileDigestIdentitySchema.safeParse(rightIdentity).success &&
    managementValuesEqual(leftIdentity, rightIdentity)
  );
}

export interface ManagementTarget {
  profileId: string;
  configRevision: string;
  selectionDigest: string;
  selectionFingerprintKdf?: Readonly<SecretFingerprintKdf> | undefined;
  resourceId: string;
}
export class ManagementCommandError extends Error {
  constructor(readonly code: 'invalid' | 'conflict' | 'busy' | 'held') {
    super(`Provider management command ${code}`);
  }
}
export function assertManagementTarget(saved: ManagementTarget, selected: ManagementTarget): void {
  if (
    saved.profileId !== selected.profileId ||
    saved.configRevision !== selected.configRevision ||
    saved.selectionDigest !== selected.selectionDigest ||
    saved.selectionFingerprintKdf?.version !== selected.selectionFingerprintKdf?.version ||
    saved.selectionFingerprintKdf?.salt !== selected.selectionFingerprintKdf?.salt ||
    saved.resourceId !== selected.resourceId
  )
    throw new ManagementCommandError('conflict');
}

export const oauthIdentitySchema = z
  .object({ operationId: id, profileId: id, configRevision: id })
  .strict();
export const oauthStartSchema = oauthIdentitySchema
  .extend({
    providerId: id,
    methodIndex: z.number().int().min(0).max(10000),
    fields: z.record(id, z.string().max(8192)).optional(),
  })
  .strict();
export type OAuthStart = z.infer<typeof oauthStartSchema>;
export type OAuthIdentity = z.infer<typeof oauthIdentitySchema>;
export const oauthCompleteSchema = oauthIdentitySchema
  .extend({ commandId: id, code: z.string().trim().min(1).max(16384).optional() })
  .strict();
export type OAuthComplete = z.infer<typeof oauthCompleteSchema>;
export type OAuthCompletionInput = { commandId: string; code: string | null };

export function oauthStartOriginal(saved: StoredOAuthCommand) {
  const {
    phase: _phase,
    sequence: _sequence,
    reason: _reason,
    resourceHeld: _held,
    completionMethod: _method,
    completionCommandId: _command,
    completionFingerprint: _fingerprint,
    completionFingerprintKdf: _kdf,
    ...original
  } = saved;
  return structuredClone(original);
}

export function oauthCompletionOriginal(saved: StoredOAuthCommand) {
  const {
    phase: _phase,
    sequence: _sequence,
    reason: _reason,
    resourceHeld: _held,
    ...original
  } = saved;
  return structuredClone(original);
}

export function projectOAuthSnapshot(
  saved: StoredOAuthCommand,
  active: { saved: StoredOAuthCommand; retired: boolean } | undefined,
  preferLive = true
): ProviderOAuthSnapshot {
  const current = (preferLive ? active?.saved : undefined) ?? saved;
  const unavailable =
    (!active || (!preferLive && active.retired)) &&
    !['completed', 'cancelled', 'failed', 'held'].includes(current.phase);
  return {
    operationId: current.commandId,
    profileId: current.profileId,
    configRevision: current.configRevision,
    providerId: current.providerId,
    methodIndex: current.methodIndex,
    phase: unavailable ? 'held' : current.phase,
    completionMethod: current.completionMethod,
    sequence: current.sequence,
    expiresAt: current.expiresAt,
    ...(unavailable
      ? { reason: 'native-outcome-unknown' as const }
      : current.reason
        ? { reason: current.reason }
        : {}),
  };
}

export function projectOAuthPendingSnapshot(pending: {
  input: OAuthStart;
  resourceHeld: boolean;
  expiresAt: number;
  reason?: StoredOAuthCommand['reason'];
}): ProviderOAuthSnapshot {
  const input = pending.input;
  return {
    operationId: input.operationId,
    profileId: input.profileId,
    configRevision: input.configRevision,
    providerId: input.providerId,
    methodIndex: input.methodIndex,
    phase: pending.resourceHeld ? 'held' : 'cancelled',
    completionMethod: null,
    sequence: 1,
    expiresAt: pending.expiresAt,
    ...(pending.reason ? { reason: pending.reason } : {}),
  };
}

export function projectOAuthAuthorization(
  result: ProviderOAuthAuthorization & {
    completionMethod: 'auto' | 'code';
  }
): ProviderOAuthAuthorization {
  const url = new URL(result.authorizationUrl);
  if (
    url.username ||
    url.password ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    ) ||
    result.authorizationUrl.length > 16384 ||
    typeof result.instructions !== 'string' ||
    result.instructions.length > 16384 ||
    !['auto', 'code'].includes(result.completionMethod) ||
    (result.browserOwner !== undefined && result.browserOwner !== 'native') ||
    (result.userCode !== undefined &&
      (typeof result.userCode !== 'string' ||
        !result.userCode.trim() ||
        result.userCode.length > 256 ||
        Array.from(result.userCode).some((character) => {
          const code = character.charCodeAt(0);
          return code < 32 || code === 127;
        })))
  )
    throw new ManagementCommandError('invalid');
  return {
    authorizationUrl: url.href,
    instructions: result.instructions,
    ...(result.browserOwner ? { browserOwner: result.browserOwner } : {}),
    ...(result.userCode === undefined ? {} : { userCode: result.userCode }),
  };
}

const common = managementCommandIdentityShape;
export const nativeCoordinationPurpose = 'native-local-coordination-v1' as const;
export const nativeLocalReadinessPurpose = 'native-local-readiness-v1' as const;
export type NativeModelProbePurpose =
  | typeof nativeCoordinationPurpose
  | typeof nativeLocalReadinessPurpose;

export const modelProbeIdentitySchema = z
  .object({ commandId: id, profileId: id, configRevision: id })
  .strict();
export const modelProbeInputSchema = modelProbeIdentitySchema
  .extend({
    providerId: id,
    modelId: modelSelectionSchema,
    limits: modelProbeLimitsSchema.optional(),
    effort: z
      .enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
      .optional(),
    modelContext: z.enum(['model-default', 'one-million']).optional(),
    context: hash.optional(),
  })
  .strict();
export type ModelProbeInput = z.infer<typeof modelProbeInputSchema>;
export const modelProbeCoordinationIdentitySchema = modelProbeIdentitySchema
  .extend({ context: hash })
  .strict();

/** Projection only; the existing owner selects the actual row and its uncertainty. */
export function projectModelProbeSnapshot(
  current: StoredModelProbe,
  held: boolean
): ProviderModelProbeSnapshot {
  return {
    commandId: current.commandId,
    profileId: current.profileId,
    configRevision: current.configRevision,
    providerId: current.providerId,
    modelId: current.modelId,
    ...(current.effort === undefined ? {} : { effort: current.effort }),
    ...(current.modelContext === undefined ? {} : { modelContext: current.modelContext }),
    ...(current.context === undefined ? {} : { context: current.context }),
    ...(current.limits ? { limits: current.limits } : {}),
    phase: held ? 'held' : current.phase,
    ok: !held && current.phase === 'completed' && current.ok && !current.readinessRetired,
    expiresAt: modelProbeEvidenceExpiresAt(current),
  };
}

/**
 * When a probe's result stops being usable evidence. A completed team Launch check keeps its scope's
 * evidence cutoff; anything else (and every running probe) keeps its own run deadline. The run deadline
 * itself, which bounds execution, cleanup and the fence, never changes.
 */
export function modelProbeEvidenceExpiresAt(saved: StoredModelProbe): number {
  return saved.phase === 'completed' && saved.readinessScope?.evidenceCutoff !== undefined
    ? saved.readinessScope.evidenceCutoff
    : saved.expiresAt;
}

export const storedCredentialCommandSchema = z
  .object({
    ...common,
    kind: z.enum(['credential.set', 'credential.forget', 'credential.refresh']),
    fingerprintKdf: secretFingerprintKdfSchema.optional(),
    phase: z.enum(['claimed', 'completed', 'held']),
    finishedAtMs: z.number().int().positive().safe().optional(),
    refreshCompletedAtMs: z.number().int().positive().safe().optional(),
    openCodeV2: openCodeV2CredentialProgressSchema.optional(),
    terminalRejection: z.literal(true).optional(),
  })
  .strict()
  .refine(
    (value) =>
      (value.fingerprintKdf === undefined || value.kind === 'credential.set') &&
      (value.phase === 'claimed'
        ? value.resourceHeld && value.finishedAtMs === undefined
        : value.phase !== 'completed' || !value.resourceHeld) &&
      (value.openCodeV2 === undefined ||
        (value.kind === 'credential.set' &&
          (value.phase !== 'completed' ||
            (value.openCodeV2.phase === 'probe-completed' &&
              value.openCodeV2.verification?.ok === true)))) &&
      (value.terminalRejection === undefined ||
        (value.kind === 'credential.set' &&
          value.phase === 'held' &&
          !value.resourceHeld &&
          value.finishedAtMs !== undefined)) &&
      (value.refreshCompletedAtMs === undefined ||
        (value.kind === 'credential.refresh' &&
          value.phase === 'completed' &&
          value.finishedAtMs !== undefined &&
          value.refreshCompletedAtMs <= value.finishedAtMs))
  );
export type StoredCredentialCommand = z.infer<typeof storedCredentialCommandSchema>;

export const storedOAuthCommandSchema = z
  .object({
    ...common,
    kind: z.literal('oauth'),
    fingerprintKdf: secretFingerprintKdfSchema.optional(),
    methodIndex: z.number().int().min(0).max(10000),
    phase: z.enum([
      'authorizing',
      'waiting-for-code',
      'waiting-for-browser',
      'completing',
      'cancelling',
      'completed',
      'cancelled',
      'failed',
      'held',
    ]),
    completionMethod: z.enum(['auto', 'code']).nullable(),
    completionCommandId: id.optional(),
    completionFingerprint: hash.optional(),
    completionFingerprintKdf: secretFingerprintKdfSchema.optional(),
    sequence: z.number().int().min(1),
    expiresAt: z.number().int().positive(),
    reason: z
      .enum(['cancelled', 'expired', 'native-rejected', 'native-outcome-unknown', 'owner-changed'])
      .optional(),
  })
  .strict()
  .refine((value) => {
    if (['completed', 'cancelled', 'failed'].includes(value.phase) && value.resourceHeld)
      return false;
    if (!['completed', 'cancelled', 'failed', 'held'].includes(value.phase) && !value.resourceHeld)
      return false;
    if (value.phase === 'failed' && value.reason !== 'native-rejected') return false;
    if (
      value.reason === 'native-rejected' &&
      !['cancelling', 'failed', 'held'].includes(value.phase)
    )
      return false;
    if ((value.completionCommandId === undefined) !== (value.completionFingerprint === undefined))
      return false;
    if (
      value.completionFingerprintKdf !== undefined &&
      (value.completionMethod !== 'code' ||
        !value.completionCommandId ||
        !value.completionFingerprint)
    )
      return false;
    if (
      ['completing', 'completed'].includes(value.phase) &&
      (!value.completionCommandId || !value.completionMethod)
    )
      return false;
    return true;
  });
export type StoredOAuthCommand = z.infer<typeof storedOAuthCommandSchema>;

const originPath = z
  .string()
  .min(1)
  .max(8192)
  .refine((value) => !/[\0\r\n]/u.test(value));
const readinessSourceReferenceFields = {
    root: originPath,
    path: originPath,
    present: z.boolean(),
    digest: hash,
};
// A present malformed marker cannot be interpreted as historical metadata.
export const readinessSourceReferenceSchema = z.union([
  z.object(readinessSourceReferenceFields).strict(),
  z.object({ ...readinessSourceReferenceFields, present: z.literal(true),
    fingerprintKdf: secretFingerprintKdfSchema }).strict(),
]);
const readinessProviderPolicySchema = z
  .object({
    providerId: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
    baseUrl: z.string().min(1).max(2048),
    preset: z.enum(['ollama', 'opendesign-go', 'lm-studio', 'atomic-chat', 'llama.cpp', 'custom']),
    hasConfiguredApiKey: z.boolean(),
  })
  .strict();
const readinessPolicyScopeFields = {
  sources: z.array(readinessSourceReferenceSchema).min(2).max(4),
  providers: z.array(readinessProviderPolicySchema).max(256),
};
const readinessPolicyScopeSchema = z
  .union([
    z
      .object({ ...readinessPolicyScopeFields, selectedPath: originPath, invalid: z.boolean() })
      .strict(),
    z
      .object({
        ...readinessPolicyScopeFields,
        selectedPath: z.null(),
        invalid: z.literal(true),
        selectorFailure: z.enum(['config-conflict', 'config-invalid', 'project-required']),
        providers: z.array(readinessProviderPolicySchema).max(0),
      })
      .strict(),
  ])
  .refine(
    (value) =>
      new Set(value.sources.map((row) => row.path)).size === value.sources.length &&
      new Set(value.providers.map((row) => row.providerId)).size === value.providers.length &&
      (!value.invalid || value.providers.length === 0)
  );
const readinessGlobalPolicyScopeSchema = z.union([
  readinessPolicyScopeSchema,
  z.object({ notConsulted: z.literal('project-precedence') }).strict(),
]);
const readinessApprovalSchema = z.union([
  z
    .object({
      source: readinessSourceReferenceSchema,
      approved: z
        .array(
          z
            .object({
              configPath: originPath,
              providerId: id,
              baseUrl: z.string().min(1).max(2048),
            })
            .strict()
        )
        .max(256),
    })
    .strict(),
  z.object({ notConsulted: z.literal('no-private-target') }).strict(),
]);
export const localModelReadinessOriginSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.enum(['create', 'team']),
    ownerDigest: hash,
    contextId: id,
    commandId: id,
    selectionDigest: hash,
    workspaces: z
      .array(
        z
          .object({
            path: originPath,
            project: readinessPolicyScopeSchema,
            global: readinessGlobalPolicyScopeSchema,
          })
          .strict()
      )
      .min(1)
      .max(256),
    approval: readinessApprovalSchema,
  })
  .strict()
  .refine(
    (value) =>
      new Set(value.workspaces.map((row) => row.path)).size === value.workspaces.length &&
      value.workspaces.every(
        (row) =>
          row.project.sources.length === 4 &&
          ('notConsulted' in row.global || row.global.sources.length === 2)
      ) &&
      value.workspaces.reduce(
        (count, row) =>
          count +
          row.project.providers.length +
          ('notConsulted' in row.global ? 0 : row.global.providers.length),
        0
      ) <= 256 &&
      Buffer.byteLength(JSON.stringify(value)) <= 256 * 1024
  );
export type LocalModelReadinessOrigin = z.infer<typeof localModelReadinessOriginSchema>;
export type ReadinessSourceReference = z.infer<typeof readinessSourceReferenceSchema>;
export const localModelReadinessPreparationSchema = z
  .object({
    origin: localModelReadinessOriginSchema,
    remainingMs: z.number().int().min(1).max(READINESS_EPOCH_MAX_MS),
  })
  .strict();
export type LocalModelReadinessPreparation = z.infer<typeof localModelReadinessPreparationSchema>;

const readinessPreparationAnchorSchema = z
  .object({
    originDigest: hash,
    ownerDigest: hash,
    contextId: id,
    commandId: id,
    selectionDigest: hash,
    anchorCommandId: id,
    expiresAt: z.number().int().positive().safe(),
  })
  .strict();
export type ReadinessPreparationAnchor = z.infer<typeof readinessPreparationAnchorSchema>;

export const nativeLocalReadinessEvidenceSchema = z
  .object({
    schemaVersion: z.literal(1),
    ordinary: z.enum(['confirmed', 'unconfirmed']),
    coordination: z.enum(['compatible', 'incompatible', 'unavailable', 'not-applicable']),
    decision: z.enum(['allow', 'block']),
    reasons: z
      .array(
        z.enum([
          'ordinary-unconfirmed',
          'model-missing',
          'tools-unsupported',
          'context-too-small',
          'request-rejected',
          'coordination-failed',
          'coordination-unavailable',
          'managed-configuration',
          'metadata-unavailable',
          'context-unknown',
          'capabilities-unknown',
          'not-applicable',
          'provider-unavailable',
          'small-model',
          'context-below-recommended',
        ])
      )
      .max(8),
    routeDigest: hash,
    configurationDigest: hash,
    accountDigest: hash,
    metadata: z
      .object({
        provider: z.enum(['ollama', 'lmstudio', 'llamacpp', 'custom']),
        tools: z.boolean().nullable(),
        modelListed: z.boolean().nullable(),
        contextTokens: z.number().int().positive().safe().nullable(),
        parameterCount: z.number().int().positive().safe().nullable(),
        configuredContextTokens: z.number().int().positive().safe().nullable(),
        trainedContextTokens: z.number().int().positive().safe().nullable(),
        contextSource: z.enum(['ollama-loaded', 'local-metadata', 'unknown']),
      })
      .strict(),
  })
  .strict()
  .refine(
    (value) =>
      new Set(value.reasons).size === value.reasons.length &&
      (value.metadata.contextSource === 'unknown') === (value.metadata.contextTokens === null) &&
      (value.decision !== 'allow' ||
        (value.ordinary === 'confirmed' &&
          value.coordination !== 'incompatible' &&
          value.metadata.tools !== false &&
          value.metadata.modelListed !== false &&
          !value.reasons.includes('provider-unavailable') &&
          !value.reasons.includes('model-missing') &&
          (value.metadata.contextTokens === null || value.metadata.contextTokens >= 16384)))
  );
export type NativeLocalReadinessEvidence = z.infer<typeof nativeLocalReadinessEvidenceSchema>;

/** Original preparation provenance and exact cleanup scope; never a public selection. */
export const modelReadinessProbeScopeSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.enum(['create', 'team', 'native']),
    teamBindingDigest: hash.optional(),
    actionDigest: hash,
    selectionDigest: hash,
    sourceRevision: id,
    rosterRevision: id,
    mechanismDigest: hash,
    workspace: originPath,
    accountDigest: hash.optional(),
    cutoff: z.number().int().positive().safe(),
    /** Team Launch checks only: end of the capture epoch the completed evidence stays usable in. */
    evidenceCutoff: z.number().int().positive().safe().optional(),
    destinationKeys: z.array(id).min(1).max(256),
  })
  .strict()
  .refine(
    (value) =>
      new Set(value.destinationKeys).size === value.destinationKeys.length &&
      (value.kind === 'create' || value.teamBindingDigest !== undefined) &&
      (value.evidenceCutoff === undefined ||
        (value.kind === 'team' && value.evidenceCutoff >= value.cutoff))
  );
export type ModelReadinessProbeScope = z.infer<typeof modelReadinessProbeScopeSchema>;

/** A private reference to one immutable released management receipt, not a cached outcome. */
export const modelReadinessReferenceSchema = z
  .object({
    commandId: id,
    profileId: id,
    configRevision: id,
    context: hash,
    fingerprint: hash,
    selectionDigest: hash,
    resourceId: hash,
    purpose: z.enum(['ordinary', 'native-local-readiness-v1']),
    expiresAt: z.number().int().positive().safe(),
    preparationDigest: hash,
    mechanismDigest: hash,
  })
  .strict();
export type ModelReadinessReference = z.infer<typeof modelReadinessReferenceSchema>;

const storedLocalReadinessSchema = z
  .object({
    context: hash,
    selectionDigest: hash,
    evidence: nativeLocalReadinessEvidenceSchema,
  })
  .strict();

export const storedModelProbeSchema = z
  .object({
    ...common,
    kind: z.literal('model.probe'),
    preparationContext: hash.optional(),
    purpose: z.enum(['native-local-coordination-v1', 'native-local-readiness-v1']).optional(),
    readiness: storedLocalReadinessSchema.optional(),
    localModelReadinessOrigin: localModelReadinessOriginSchema.optional(),
    localModelReadinessPreparation: readinessPreparationAnchorSchema.optional(),
    readinessScope: modelReadinessProbeScopeSchema.optional(),
    nativeFileKeyWitness: openCodeV2NativeFileWitnessSchema.optional(),
    readinessRetired: z.literal(true).optional(),
    modelId: modelSelectionSchema,
    effort: z
      .enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
      .optional(),
    modelContext: z.enum(['model-default', 'one-million']).optional(),
    context: hash.optional(),
    limits: modelProbeLimitsSchema.optional(),
    phase: z.enum(['running', 'completed', 'cancelled', 'held']),
    expiresAt: z.number().int().positive(),
    ok: z.boolean(),
  })
  .strict()
  .refine((value) => value.preparationContext === undefined || value.context !== undefined)
  .refine((value) => value.readinessScope === undefined || value.context !== undefined)
  .refine(
    (value) =>
      value.nativeFileKeyWitness === undefined ||
      (value.phase === 'completed' &&
        value.ok &&
        !value.resourceHeld &&
        value.context !== undefined &&
        ((value.purpose === 'native-local-readiness-v1' &&
          value.readiness?.evidence.ordinary === 'confirmed' &&
          value.readiness.evidence.decision === 'allow') ||
          (value.purpose === undefined && value.readinessScope?.kind === 'native')))
  )
  .refine((value) => value.purpose === undefined || value.context !== undefined)
  .refine(
    (value) =>
      value.localModelReadinessOrigin === undefined ||
      (value.purpose === 'native-local-readiness-v1' &&
        value.localModelReadinessPreparation !== undefined &&
        value.localModelReadinessOrigin.ownerDigest ===
          value.localModelReadinessPreparation.ownerDigest &&
        value.localModelReadinessOrigin.contextId ===
          value.localModelReadinessPreparation.contextId &&
        value.localModelReadinessOrigin.commandId ===
          value.localModelReadinessPreparation.commandId &&
        value.localModelReadinessOrigin.selectionDigest ===
          value.localModelReadinessPreparation.selectionDigest &&
        Buffer.byteLength(JSON.stringify(value.localModelReadinessOrigin)) <= 64 * 1024)
  )
  .refine(
    (value) =>
      value.readiness === undefined ||
      (value.purpose === 'native-local-readiness-v1' &&
        value.phase === 'completed' &&
        !value.resourceHeld &&
        value.readiness.context === value.context &&
        value.readiness.selectionDigest === value.selectionDigest &&
        value.ok === (value.readiness.evidence.decision === 'allow'))
  )
  .refine(
    (value) =>
      value.purpose !== 'native-local-readiness-v1' ||
      value.phase !== 'completed' ||
      value.readiness !== undefined
  )
  .refine((value) =>
    value.phase === 'running'
      ? value.resourceHeld && !value.ok
      : value.phase === 'completed'
        ? !value.resourceHeld
        : !value.ok && (value.phase !== 'cancelled' || !value.resourceHeld)
  );
export type StoredModelProbe = z.infer<typeof storedModelProbeSchema>;

/** Publication owns only its finite source verification; native auth fences remain separate. */
export const legacyStoredRuntimeSourceCommandSchema = z
  .object({
    ...common,
    kind: z.literal('runtime.source'),
    phase: z.enum(['prepared', 'verifying', 'verified', 'held', 'published']),
    sourceId: hash,
    revision: hash,
    expectedRevision: hash,
    resourceHeld: z.boolean(),
    nativeVersion: id.optional(),
    seedNativeVersion: id.optional(),
    // Exact private source input for recovery; credentials/environment are not part of this contract.
    publicationJson: z
      .string()
      .max(2 * 1024 * 1024)
      .refine((value) => Buffer.byteLength(value) <= 2 * 1024 * 1024)
      .optional(),
    reason: runtimeSourceRefusalSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      (value.phase === 'verifying'
        ? value.resourceHeld
        : value.phase === 'held' || !value.resourceHeld) &&
      (value.phase !== 'verified' || value.nativeVersion !== undefined) &&
      (value.reason === undefined || value.phase === 'held')
  );
export const protectedStoredRuntimeSourceCommandSchema = legacyStoredRuntimeSourceCommandSchema
  .safeExtend({
    providerId: z.literal('opencode'),
    selectionFingerprintKdf: secretFingerprintKdfSchema,
    sourceIdentity: runtimeSourceIdentitySchema,
    publicationJson: legacyStoredRuntimeSourceCommandSchema.shape.publicationJson.unwrap(),
  })
  .strict()
  .refine(validRuntimeSourceIdentityPair);
export const storedRuntimeSourceCommandSchema = z.union([
  legacyStoredRuntimeSourceCommandSchema,
  protectedStoredRuntimeSourceCommandSchema,
]);
export type StoredRuntimeSourceCommand = z.infer<typeof storedRuntimeSourceCommandSchema>;
