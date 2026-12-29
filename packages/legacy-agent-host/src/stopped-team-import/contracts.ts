import { z } from 'zod';
import { teamRegistryRecordSchema } from '../team-registry/contracts.js';
import { memberSettingsSchema, savedTeamSettingsSchema } from '../team/rosterSchema.js';

export const importCategories = [
  'team',
  'tasks',
  'attachments',
  'task-attachments',
  'history',
  'evidence',
] as const;
export type ImportCategory = (typeof importCategories)[number];
const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !!value.trim() && !value.includes('\0'));
const segment = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const snapshotHeaderSchema = z
  .object({
    sourceOwnerId: id,
    sourceId: id,
    sourceTeamName: segment,
    sourceRevision: hash,
    /** Actual Desktop save-only metadata has no native CLI config. */
    sourceKind: z.literal('saved-draft').optional(),
    savedSettings: savedTeamSettingsSchema,
    /** Original logical policy, independent of a legacy logical Team's absent physical board. */
    reviewFlowSettings: z.object({
      reviewFlow: z.enum(['agent_approval', 'human_approval', 'lead_then_human']),
      reviewFlowPrompt: z.string().max(1000).refine(value => !value.includes('\0')),
    }).strict().nullable().optional(),
    members: z
      .array(
        z
          .object({
            memberId: segment,
            name: segment,
            role: z.enum(['lead', 'member']),
            settings: memberSettingsSchema,
          })
          .strict()
      )
      .min(1)
      .max(256),
    /** Inactive product identities only; no source delivery binding or grant is imported. */
    removedMembers: z
      .array(
        z
          .object({
            memberId: segment,
            name: segment,
            role: z.literal('member'),
            settings: memberSettingsSchema,
            removedAt: z.string().datetime(),
          })
          .strict()
      )
      .max(1024)
      .optional(),
    obligations: z
      .object({
        launch: z.literal('released'),
        bootstrap: z.literal('released'),
        lane: z.literal('released'),
        session: z.literal('released'),
        stop: z.literal('released'),
        command: z.literal('released'),
        delivery: z.literal('released'),
        custody: z.literal('released'),
        background: z.literal('released'),
      })
      .strict(),
    gaps: z
      .array(
        z
          .object({
            category: z.enum(importCategories),
            resourceId: id,
            reason: z.enum(['already-missing', 'metadata-only']),
          })
          .strict()
      )
      .max(4096),
  })
  .strict()
  .superRefine((header, context) => {
    if (header.reviewFlowSettings !== undefined && header.savedSettings.projectContextMode !== 'per_project')
      context.addIssue({ code: 'custom', message: 'Only an original logical Team has a saved project review policy' });
    if (Buffer.byteLength(JSON.stringify(header)) > 512 * 1024)
      context.addIssue({ code: 'custom', message: 'Source header too large' });
    const roster = [...header.members, ...(header.removedMembers ?? [])];
    if (
      new Set(roster.map((member) => member.memberId)).size !== roster.length ||
      new Set(roster.map((member) => member.name.toLowerCase())).size !== roster.length
    )
      context.addIssue({ code: 'custom', message: 'Source roster identity conflict' });
  });
export type SnapshotHeader = z.infer<typeof snapshotHeaderSchema>;
type SnapshotFileBase = {
  category: ImportCategory;
  path: string;
  size: number;
};
type LegacySnapshotFile = SnapshotFileBase & {
  disposition: 'product' | 'archive' | 'excluded';
  sha256: string;
  base64?: string;
};
type CopiedSnapshotFile = SnapshotFileBase & {
  disposition: 'product' | 'archive';
  sha256: string;
  base64: string;
};
type ExcludedSnapshotFile = SnapshotFileBase & {
  disposition: 'excluded';
  sha256?: never;
  base64?: never;
};
export type SnapshotFile = LegacySnapshotFile | CopiedSnapshotFile | ExcludedSnapshotFile;
interface SnapshotCommon {
  header: SnapshotHeader;
  roots: { category: ImportCategory; exists: boolean; identity: string }[];
  blobs: {
    originalPath: string;
    /** `team` is `task-attachments/**` inside the team directory, written by the controller. */
    category: 'attachments' | 'task-attachments' | 'team';
    path: string;
  }[];
  references: {
    taskId: string;
    displayId: string;
    teamName: string;
    target: 'internal' | 'source-archive' | 'unresolved';
  }[];
  digest: string;
}
export type StoppedTeamSnapshot = SnapshotCommon &
  (
    | { schemaVersion: 1; files: LegacySnapshotFile[] }
    | { schemaVersion: 2; files: (CopiedSnapshotFile | ExcludedSnapshotFile)[] }
  );
/** Private, trusted source boundary. Desktop must actually wire its existing operation fence/census. */
export interface StoppedTeamSource {
  /** `configuredPath` is the path the profile root was configured with when `path` is its real directory. */
  roots: readonly { category: ImportCategory; path: string; configuredPath?: string }[];
  fenced<T>(read: () => Promise<T>): Promise<T>;
  describe(): Promise<SnapshotHeader>;
}
export interface StoppedImportContext {
  sourceOwnerId: string;
  sourceId: string;
  sourceTeamName: string;
  snapshotDigest: string;
  reviewFlowSettings?: SnapshotHeader['reviewFlowSettings'];
  references: (StoppedTeamSnapshot['references'][number] & { canonicalTeamName: string })[];
  gaps: SnapshotHeader['gaps'];
}

export const stoppedImportFamilyEntrySchema = z.object({
  sourceId: id,
  snapshotDigest: hash,
  teamName: segment,
  workContextId: id,
  projectPath: z.string().min(1).max(8192),
}).strict();
export type StoppedImportFamilyEntry = z.infer<typeof stoppedImportFamilyEntrySchema>;

export const importRequestSchema = z
  .object({
    contextId: id,
    sourceId: id,
    snapshotDigest: hash,
    teamName: segment,
    /** Main-only captured references; no source paths or native custody cross RPC. */
    family: z.array(stoppedImportFamilyEntrySchema).min(1).max(128).optional(),
  })
  .strict();
export type StoppedTeamImportRequest = z.infer<typeof importRequestSchema>;

export const stoppedImportReceiptSchema = z
  .object({
    commandId: id,
    phase: z.enum(['held', 'published']),
    record: teamRegistryRecordSchema,
    source: z.object({ sourceId: id, snapshotDigest: hash, sourceTeamName: segment.optional() }).strict(),
    family: z.array(z.object({
      record: teamRegistryRecordSchema,
      source: z.object({ sourceId: id, snapshotDigest: hash, sourceTeamName: segment.optional() }).strict(),
    }).strict()).min(1).max(128).optional(),
  })
  .strict();
