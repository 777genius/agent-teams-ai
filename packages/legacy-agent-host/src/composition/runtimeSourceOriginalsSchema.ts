import { savedModelProjectPathSchema } from './savedTeamModelProject.js';
import { z } from 'zod';
import { runtimeControlId, runtimeMember } from './runtimeControlValues.js';
import { runtimeSourceReferenceSchema } from './runtimeSourceContracts.js';

const launchOriginal = z.object({ kind: z.literal('launch'), launchId: runtimeControlId,
  memberIds: runtimeControlId.array().min(1).max(256).optional() }).strict();
const memberOriginal = runtimeMember.extend({ kind: z.literal('member'),
  operation: z.enum(['open', 'dispatch']) }).strict();
const restoreOriginal = runtimeMember.extend({ kind: z.literal('member'), operation: z.literal('restore'),
  expectedGeneration: runtimeControlId, reference: z.string().regex(/^cp1-[a-f0-9]{64}$/),
  resumeId: runtimeControlId.optional() }).strict();
/** Trusted Main-only read selector. These fields are never accepted on a public runtime mutation. */
export const runtimeSourceOriginalsInputSchema = z.union([launchOriginal, memberOriginal, restoreOriginal]);
export type RuntimeSourceOriginalsInput = z.infer<typeof runtimeSourceOriginalsInputSchema>;
export const runtimeSourceOriginalsViewSchema = z.object({
  launchId: runtimeControlId, rosterRevision: runtimeControlId,
  rows: z.object({ memberId: runtimeControlId, generation: runtimeControlId,
    provider: z.enum(['claude', 'codex', 'opencode']),
    source: runtimeSourceReferenceSchema.nullable(), sourceProjectPath: savedModelProjectPathSchema.nullable() }).strict().array().min(1).max(256),
}).strict();
export type RuntimeSourceOriginalsView = z.infer<typeof runtimeSourceOriginalsViewSchema>;
