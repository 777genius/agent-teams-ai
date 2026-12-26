import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { TeamOwnerError } from './contracts.js';
import { LAUNCH_CAPTURE_BUDGET_MS } from '../management/readinessEpoch.js';
import {
  profileDigestIdentitySchema,
  validProfileDigestPairs,
} from '../management/commandIdentity.js';
import type { TeamMember } from './contracts.js';
import type { OwnerState } from './ownerState.js';
import type { TeamSavedSettings } from './rosterSchema.js';
import type { ProfileDigestIdentity } from '../management/commandIdentity.js';
export type { TeamSavedSettings } from './rosterSchema.js';

/** Saved application choices, never native credentials/executables/session selectors. */
export interface TeamMemberSettings {
  role?: string | undefined;
  workflow?: string | undefined;
  isolation?: 'worktree' | undefined;
  cwd?: string | undefined;
  providerId?: 'anthropic' | 'codex' | 'gemini' | 'opencode' | undefined;
  providerBackendId?:
    | 'auto'
    | 'adapter'
    | 'api'
    | 'cli-sdk'
    | 'codex-native'
    | 'opencode-cli'
    | undefined;
  model?: string | undefined;
  effort?: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'none' | 'ultra' | undefined;
  fastMode?: 'inherit' | 'on' | 'off' | undefined;
  mcpPolicy?:
    | {
        mode: 'inheritLead' | 'inheritScopes' | 'strictAllowlist' | 'appOnly';
        scopes?:
          | {
              user?: boolean | undefined;
              project?: boolean | undefined;
              local?: boolean | undefined;
            }
          | undefined;
        serverNames?: string[] | undefined;
      }
    | undefined;
}

export interface TeamMemberSettingsRelaunchIntent {
  memberName: string;
  targetKind: 'lead' | 'member';
  expectedFingerprint: string;
  expectedTeamSettingsFingerprint: string;
  baseline: { memberName: string; expectedFingerprint: string }[];
  model: string | null;
  effort: NonNullable<TeamMemberSettings['effort']> | null;
}

export interface ReplaceTeamRoster {
  commandId: string;
  expectedRevision: string;
  /** Complete teammate replacement; the existing lead is retained by the owner. */
  members: (TeamMemberSettings & { name: string })[];
  /** Full configured app choices; omit to retain them, omit an option inside to clear it. */
  savedSettings?: TeamSavedSettings | undefined;
  memberSettingsRelaunch?: TeamMemberSettingsRelaunchIntent | undefined;
}
export interface TeamRosterReceipt {
  commandId: string;
  revision: string;
  /** Original settings target token, only on payload-verified settings lookup. */
  settingsFingerprint?: string | undefined;
}
export interface TeamRosterConfiguration {
  revision: string;
  /** Absent means not captured, not effective native defaults. */
  savedSettings?: TeamSavedSettings | undefined;
  members: {
    memberId: string;
    name: string;
    role: TeamMember['role'];
    settingsFingerprint?: string;
    settings: TeamMemberSettings;
  }[];
  removedMembers: {
    memberId: string;
    name: string;
    removedAt: string;
    removalCommandId?: string;
    removalRevision?: string;
    settings: TeamMemberSettings;
  }[];
}
export interface StoredRosterReceipt extends TeamRosterReceipt {
  principalId: string;
  fingerprint: string;
  expectedRevision?: string;
  /** Original settings member identity, retained atomically with the roster decision. */
  settingsMemberId?: string;
  authored?: import('./authoredRosterChanges.js').AuthoredRosterChange;
  leadRuntime?: import('./authoredRosterChanges.js').LeadRuntimeRecord;
  nativeCreation?: import('./nativeMemberCreationContracts.js').NativeMemberCreationRecord;
  /** Private admin membership decision on this original receipt, never a public success flag. */
  liveMembership?: LiveRosterMembershipRecord;
}

type StoredRemovedMember = NonNullable<OwnerState['removedMembers']>[number];

export interface LiveRosterDelta {
  /** `update` replaces one member's settings and restarts only that member. */
  kind: 'add' | 'remove' | 'restore' | 'update';
  targetId: string;
  position: number;
  before: TeamMember | null;
  after: TeamMember | null;
  removedBefore?: StoredRemovedMember;
  removedPosition?: number;
}

/** One exact target publication/inverse, with the original peer and Team setting commitments. */
export interface LiveRosterEdge {
  beforeRevision: string;
  afterRevision: string;
  beforeVersion: number;
  afterVersion: number;
  before: TeamMember | null;
  after: TeamMember | null;
  position: number;
  removedBefore?: StoredRemovedMember;
  removedAfter?: StoredRemovedMember;
}

export interface LiveRosterSelection {
  principalId: string;
  delivery: import('./contracts.js').DeliveryBinding;
  configurationDigest: string;
  configurationIdentity?: ProfileDigestIdentity;
}

export interface LiveRosterMembershipRecord {
  schemaVersion: 1;
  phase:
    | 'pending'
    | 'captured'
    | 'preparing'
    | 'published'
    | 'compensating'
    | 'held'
    | 'completed'
    | 'rejected';
  input: ReplaceTeamRoster;
  requestDigest: string;
  authorityRevision: number;
  launchId: string;
  sourceCaptureDigest: string;
  hostIncarnation: string;
  /** Original first Host admission; metadata reads and continuations never extend it. */
  cutoff: number;
  beforeVersion: number;
  delta: LiveRosterDelta;
  peerDigest: string;
  savedSettingsDigest: string;
  capture?: LiveRosterCaptureView;
  selection?: LiveRosterSelection;
  publication?: LiveRosterEdge;
  compensation?: LiveRosterEdge;
  rejection?: import('./contracts.js').TeamOwnerErrorCode;
}

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !value.includes('\0'));
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const memberId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);
const remainingMs = z.number().int().min(1).max(LAUNCH_CAPTURE_BUDGET_MS);

/** Private Main/Host conversation; never a Renderer operation or a new command. */
export const liveRosterPrivateInputSchema = z.discriminatedUnion('phase', [
  z.object({ phase: z.literal('capture'), remainingMs }).strict(),
  z.object({ phase: z.literal('continue'), captureDigest: hash, remainingMs }).strict(),
  z.object({ phase: z.literal('read') }).strict(),
  z.object({ phase: z.literal('settle'), captureDigest: hash }).strict(),
]);
export type LiveRosterPrivateInput = z.infer<typeof liveRosterPrivateInputSchema>;

export const liveRosterCaptureViewSchema = z
  .object({
    schemaVersion: z.literal(1),
    commandId: id,
    teamId: id,
    requestDigest: hash,
    expectedRevision: hash,
    launchId: id,
    sourceCaptureDigest: hash,
    captureDigest: hash,
    // Private Main continuation evidence, already committed by the launch owner.
    runtimeBinding: z
      .object({ backendId: id, teamId: id, runId: id, memberId: id, generation: id })
      .strict()
      .optional(),
    target: z
      .object({
        memberId,
        name: memberId,
        provider: z.enum(['claude', 'codex', 'opencode']),
        modelProviderId: id.nullable(),
        modelId: id,
        workspace: z
          .string()
          .min(1)
          .max(8192)
          .refine((value) => !value.includes('\0') && isAbsolute(value)),
        optionsDigest: hash,
        configurationDigest: hash,
        configurationIdentity: profileDigestIdentitySchema.optional(),
      })
      .strict()
      .refine(validProfileDigestPairs),
  })
  .strict()
  .refine((value) =>
    value.target.provider === 'opencode'
      ? value.target.modelProviderId !== null
      : value.target.modelProviderId === null
  )
  .refine(
    (value) =>
      !value.runtimeBinding ||
      (value.runtimeBinding.teamId === value.teamId &&
        value.runtimeBinding.runId === value.launchId &&
        value.runtimeBinding.memberId === value.target.memberId)
  );
export type LiveRosterCaptureView = z.infer<typeof liveRosterCaptureViewSchema>;

export const liveRosterPendingViewSchema = z
  .object({
    commandId: id,
    requestDigest: hash,
    phase: z.enum(['pending', 'captured', 'preparing', 'published', 'compensating', 'held']),
    captureDigest: hash.nullable(),
  })
  .strict();
export type LiveRosterPendingView = z.infer<typeof liveRosterPendingViewSchema>;

const projectDefinitionCaptureSchema = z
  .object({
    logicalCommandId: id,
    logicalHandleId: id,
    logicalTeamId: id,
    logicalExpectedRevision: hash,
    logicalRequestDigest: hash,
    selectionDigest: hash,
  })
  .strict();
export const liveRosterResponseSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      liveRosterCapture: liveRosterCaptureViewSchema,
      /** Host-issued projection of the original logical command; never accepted from a renderer. */
      projectDefinition: projectDefinitionCaptureSchema.optional(),
    })
    .strict(),
  z.object({ ok: z.literal(true), liveRosterPending: liveRosterPendingViewSchema }).strict(),
  z
    .object({
      ok: z.literal(true),
      value: z
        .object({ commandId: id, revision: hash, settingsFingerprint: hash.optional() })
        .strict(),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      /** `stop-required`: refused before any write because this change only applies to a stopped team.
       * `lead-busy`: the lead has work, nothing changed. `lead-restart-rolled-back`: the earlier settings stay. */
      code: z.enum(['invalid', 'conflict', 'forbidden', 'hold', 'stop-required', 'lead-busy', 'lead-restart-rolled-back']),
      outcome: z.enum(['rejected', 'unknown']),
      uncontinuedCapture: liveRosterCaptureViewSchema.optional(),
      projectDefinition: projectDefinitionCaptureSchema.optional(),
    })
    .strict()
    .refine((value) => !value.uncontinuedCapture || value.outcome === 'rejected')
    .refine((value) => !value.projectDefinition || !!value.uncontinuedCapture),
]);
export type LiveRosterResponse = z.infer<typeof liveRosterResponseSchema>;

/** The existing envelope owns binding/lease/origin parsing; this checks its finite phase join. */
export function parseLiveRosterPrivateInput(
  method: 'team.roster.replace' | 'team.roster.lookup',
  raw: unknown,
  origin?: { remainingMs: number }
): LiveRosterPrivateInput {
  const input = liveRosterPrivateInputSchema.parse(raw);
  if (
    !['team.roster.replace', 'team.roster.lookup'].includes(method) ||
    (method === 'team.roster.lookup') !== (input.phase === 'read' || input.phase === 'settle') ||
    (origin !== undefined &&
      (input.phase !== 'continue' || origin.remainingMs !== input.remainingMs))
  )
    throw new TeamOwnerError('invalid');
  return input;
}

/** No raw recipe, key, executable, option object or public readiness flag crosses this boundary. */
export function parseLiveRosterResponse(raw: unknown): LiveRosterResponse {
  const result = liveRosterResponseSchema.parse(raw);
  if (Buffer.byteLength(JSON.stringify(result)) > 64 * 1024) throw new TeamOwnerError('hold');
  return result;
}

export {
  id as liveRosterIdSchema,
  hash as liveRosterHashSchema,
  memberId as liveRosterMemberIdSchema,
};

/** Project only the original live membership receipt through the public response schema. */
export function projectLiveRosterReceipt(
  row: StoredRosterReceipt & { liveMembership: LiveRosterMembershipRecord }
): LiveRosterResponse {
  const record = row.liveMembership;
  if (record.capture && (record.phase === 'captured' || record.phase === 'preparing'))
    return parseLiveRosterResponse({ ok: true, liveRosterCapture: record.capture });
  return parseLiveRosterResponse(
    record.phase === 'completed'
      ? { ok: true, value: { commandId: row.commandId, revision: row.revision } }
      : record.phase === 'rejected'
        ? {
            ok: false,
            code: record.rejection!,
            outcome: 'rejected',
            ...(record.capture && !record.publication
              ? { uncontinuedCapture: record.capture }
              : {}),
          }
        : {
            ok: true,
            liveRosterPending: {
              commandId: row.commandId,
              requestDigest: record.requestDigest,
              phase: record.phase,
              captureDigest: record.capture?.captureDigest ?? null,
            },
          }
  );
}
