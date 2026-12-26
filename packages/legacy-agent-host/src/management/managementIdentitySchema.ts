import { z } from 'zod';

// Shared leaf contract: usable by compiled Host and source-native E2E diagnostics.
export const secretFingerprintKdfSchema = z.object({
  version: z.literal(1),
  salt: z.string().regex(/^[a-f0-9]{32}$/),
}).strict();
export type SecretFingerprintKdf = z.infer<typeof secretFingerprintKdfSchema>;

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

/** Validate the common envelope without treating a diagnostic projection as full command admission. */
export const managementCommandIdentitySchema = z.object(managementCommandIdentityShape);
