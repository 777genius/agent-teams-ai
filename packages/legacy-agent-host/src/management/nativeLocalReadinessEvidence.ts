import { z } from 'zod';

const hash = z.string().regex(/^[a-f0-9]{64}$/);

/** Shared closed evidence contract; importable by the Host and native strip-only diagnostics. */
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
