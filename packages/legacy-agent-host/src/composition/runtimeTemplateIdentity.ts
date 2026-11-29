import { z } from 'zod';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';

export const runtimeTemplateIdentitySchema = z.object({
  version: z.literal(2),
  fingerprintKdf: secretFingerprintKdfSchema,
}).strict();
export type RuntimeTemplateIdentity = z.infer<typeof runtimeTemplateIdentitySchema>;

/** The existing capture owns this descriptor; no fresh salt is chosen while reading it. */
export function captureRuntimeTemplateIdentity(templates: RuntimeRecipeTemplateIdentity | undefined):
  RuntimeTemplateIdentity | undefined {
  if (!PreparedRuntimeRecipeTemplates.is(templates)) return undefined;
  templates.assertCurrent();
  return { version: 2, fingerprintKdf: { ...templates.fingerprintKdf } };
}

/** A protected original cannot be interpreted with a historical template digest or another Header. */
export function assertRuntimeTemplateIdentity(
  original: RuntimeTemplateIdentity | undefined, templates: RuntimeRecipeTemplateIdentity | undefined
): void {
  if (!original) return;
  if (!PreparedRuntimeRecipeTemplates.is(templates) ||
      original.fingerprintKdf.version !== templates.fingerprintKdf.version ||
      original.fingerprintKdf.salt !== templates.fingerprintKdf.salt)
    throw new TeamLaunchError('hold', 'runtime-template-original');
  templates.assertCurrent();
}
