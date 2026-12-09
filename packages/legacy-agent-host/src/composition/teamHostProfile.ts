import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { hostedTeamDefinitionSchema } from '../team-registry/definition.js';
import { providerManagementProfileSchema } from '../management/profile.js';
import { processCustodyProfileSchema } from './processCustody.js';
import { runtimeProfileSchema } from './runtimeProfile.js';
import { hostOwnerSchema } from './teamHostEnvelope.js';

const id = z.string().min(1).max(256);

/** Private captured composition data, never an IPC/tool argument or renderer DTO. */
export const teamHostProfileSchema = z
  .object({
    schemaVersion: z.literal(1),
    owner: hostOwnerSchema,
    principalId: id,
    reviewTransport: z.literal('review-v1').optional(),
    /** Default off, captured per native Query/session; never auto-restarts a teammate. */
    promptSuggestions: z.object({ enabled: z.boolean() }).strict().optional(),
    runtime: runtimeProfileSchema.optional(),
    processCustody: processCustodyProfileSchema.optional(),
    management: z.array(providerManagementProfileSchema).max(16).optional(),
    creation: z
      .object({ contextIds: z.array(id).min(1).max(256) })
      .strict()
      .optional(),
    teams: z.array(hostedTeamDefinitionSchema).max(256),
  })
  .strict()
  .superRefine((value, context) => {
    for (const { profileId, template } of value.runtime?.accountTemplates ?? []) {
      const matches = value.management?.filter(row => row.profileId === profileId) ?? [];
      const selected = matches[0];
      if (matches.length !== 1 || selected?.provider !== 'opencode' ||
          selected.accountBinding !== template.accountBinding ||
          !isDeepStrictEqual(selected.executable, template.executable) ||
          !isDeepStrictEqual(selected.environment, template.environment) ||
          (selected.nativeGeneration ?? 'v1') !== (template.nativeGeneration ?? 'v1') ||
          !isDeepStrictEqual(selected.embedded, template.embedded))
        context.addIssue({ code: 'custom', message: 'Account template requires its exact captured management seed' });
    }
  });

export type TeamHostProfile = z.infer<typeof teamHostProfileSchema>;
