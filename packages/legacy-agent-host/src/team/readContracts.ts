import { z } from 'zod';

const id = z.string().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
const cursor = z.string().regex(/^[1-9][0-9]{0,8}\.[a-f0-9]{64}$/);

/** The existing canonical inventory query, shared by native MCP and the captured Desktop bridge. */
export const taskInventorySchema = z.strictObject({
  owner: z.string().min(1).max(128).optional(),
  status: z.enum(['pending', 'in_progress', 'completed']).optional(),
  reviewState: z.enum(['none', 'review', 'needsFix', 'reviewed', 'approved']).optional(),
  kanbanColumn: z.enum(['review', 'approved']).optional(),
  relatedTo: id.optional(),
  blockedBy: id.optional(),
  limit: z.number().int().min(1).max(200).optional(),
  cursor: cursor.optional(),
});
