import { taskInventorySchema } from '@agent-teams/legacy-agent-host/team/contracts';
import { z } from 'zod';

export type BackendTaskInventoryQuery = z.infer<typeof taskInventorySchema>;
export { taskInventorySchema };

const text = z.string();
export const taskInventoryRowsSchema = z
  .array(
    z.strictObject({
      id: text.min(1),
      displayId: text.optional(),
      subject: text,
      status: z.enum(['pending', 'in_progress', 'completed']),
      owner: text.optional(),
      reviewState: z.enum(['none', 'review', 'needsFix', 'reviewed', 'approved']),
      groupChatId: z.string().uuid().optional(),
      kanbanColumn: z.enum(['review', 'approved']).optional(),
      needsClarification: z.enum(['lead', 'user']).optional(),
      blockedBy: z.array(text).optional(),
      blocks: z.array(text).optional(),
      related: z.array(text).optional(),
      commentCount: z.number().int().nonnegative(),
      createdAt: text.optional(),
      updatedAt: text.optional(),
    })
  )
  .max(200);

const chunkSchema = z
  .strictObject({
    kind: z.literal('task-inventory-chunk'),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    part: z.number().int().nonnegative(),
    total: z.number().int().min(2).max(128),
    chunk: z
      .string()
      .min(1)
      .max(128 * 1024),
    nextCursor: z
      .string()
      .regex(/^[1-9][0-9]{0,8}\.[a-f0-9]{64}$/)
      .nullable(),
  })
  .refine(
    (value) =>
      value.part < value.total &&
      (value.part + 1 === value.total
        ? value.nextCursor === null
        : value.nextCursor?.startsWith(`${value.part + 1}.`) === true)
  );

export type BackendTaskInventory =
  | { kind: 'task-inventory'; rows: z.infer<typeof taskInventoryRowsSchema> }
  | z.infer<typeof chunkSchema>;

/** Only canonical inventory fields or the original signed continuation leave Main. */
export function projectTaskInventory(value: unknown): BackendTaskInventory {
  return Array.isArray(value)
    ? { kind: 'task-inventory', rows: taskInventoryRowsSchema.parse(value) }
    : chunkSchema.parse(value);
}
