import { z } from 'zod';

/** A client retains this identity for one Host intent and every explicit retry. */
export const teamCommandSchema = z
  .object({
    commandId: z.string().min(1).max(240),
    idempotencyKey: z.string().min(1).max(240),
  })
  .strict()
  .refine(
    (value) =>
      value.commandId === value.idempotencyKey &&
      value.commandId.trim().length > 0 &&
      !/[\0\r\n]/u.test(value.commandId),
    'Use the same stable intent identity'
  );

export const taskRefSchema = z.object({
  taskId: z.string().min(1),
  displayId: z.string().min(1),
  teamName: z.string().min(1),
});

export const teamMemberMcpPolicySchema = z.object({
  mode: z.enum(['inheritLead', 'inheritScopes', 'strictAllowlist', 'appOnly']),
  scopes: z
    .object({
      user: z.boolean().optional(),
      project: z.boolean().optional(),
      local: z.boolean().optional(),
    })
    .optional(),
  serverNames: z.array(z.string().min(1).max(128)).optional(),
});
