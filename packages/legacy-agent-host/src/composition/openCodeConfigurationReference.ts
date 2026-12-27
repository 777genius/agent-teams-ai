import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) =>
    [...value].every(
      (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127
    )
  );
export const openCodeConfiguredModelSchema = z
  .object({
    providerId: id.refine((value) => !value.includes('/') && !value.includes('#')),
    modelId: id.refine((value) => !value.includes('#')),
    variant: id.refine((value) => !value.includes('#')).optional(),
  })
  .strict();
export type OpenCodeConfiguredModel = z.infer<typeof openCodeConfiguredModelSchema>;
/** Private source identities only. Raw configuration and credential bytes never enter a receipt. */
export const legacyOpenCodeConfigurationReferenceSchema = z
  .object({
    scope: z.enum(['global', 'project']),
    files: z
      .array(
        z
          .object({
            path: z
              .string()
              .min(1)
              .max(8192)
              .refine(
                (value) => !value.includes('\0') && isAbsolute(value) && resolve(value) === value
              ),
            digest,
          })
          .strict()
      )
      .max(7),
    inlineDigest: digest.nullable(),
  })
  .strict();
export const protectedOpenCodeConfigurationReferenceSchema = z
  .object({
    version: z.literal(2),
    scope: z.enum(['global', 'project']),
    fingerprint: digest,
    fingerprintKdf: secretFingerprintKdfSchema,
  })
  .strict();
export const openCodeConfigurationReferenceSchema = z.union([
  legacyOpenCodeConfigurationReferenceSchema,
  protectedOpenCodeConfigurationReferenceSchema,
]);
export type LegacyOpenCodeConfigurationReference = z.infer<
  typeof legacyOpenCodeConfigurationReferenceSchema
>;
export type ProtectedOpenCodeConfigurationReference = z.infer<
  typeof protectedOpenCodeConfigurationReferenceSchema
>;
export type OpenCodeConfigurationReference = z.infer<typeof openCodeConfigurationReferenceSchema>;
