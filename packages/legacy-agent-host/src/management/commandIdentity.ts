import { z } from 'zod';
import { managementValuesEqual } from './identity.js';
import { secretFingerprintKdfSchema } from './secretFingerprint.js';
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
