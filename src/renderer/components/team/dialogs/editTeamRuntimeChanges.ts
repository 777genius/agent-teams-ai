import {
  createMemberDraftsFromInputs,
  filterEditableMemberInputs,
} from '@renderer/components/team/members/membersEditorUtils';
import { isTeamEffortLevel } from '@shared/utils/effortLevels';
import { migrateProviderBackendId } from '@shared/utils/providerBackend';
import { getConfiguredTeamMember as getEditTeamConfiguredMember } from '@shared/utils/teamMemberConfiguredSettings';
import { normalizeTeamMemberMcpPolicy } from '@shared/utils/teamMemberMcpPolicy';
import { normalizeOptionalTeamProviderId } from '@shared/utils/teamProvider';

import type { MemberDraft } from '@renderer/components/team/members/membersEditorTypes';
import type {
  EffortLevel,
  ResolvedTeamMember,
  TeamFastMode,
  TeamProviderBackendId,
  TeamProviderId,
  TeamProvisioningMemberInput,
} from '@shared/types';

export { getEditTeamConfiguredMember };

export function membersToDrafts(members: ResolvedTeamMember[]) {
  return createMemberDraftsFromInputs(
    filterEditableMemberInputs(members).map(getEditTeamConfiguredMember)
  );
}

export function deriveTeammateWorktreeDefault(members: readonly ResolvedTeamMember[]): boolean {
  const activeTeammates = filterEditableMemberInputs(members).filter((member) => !member.removedAt);
  return (
    activeTeammates.length > 0 && activeTeammates.every((member) => member.isolation === 'worktree')
  );
}

function normalizeRestartSensitiveMemberContract(member: {
  role?: string;
  workflow?: string;
  isolation?: string;
  providerId?: string;
  providerBackendId?: string;
  model?: string;
  effort?: string;
  fastMode?: string;
  mcpPolicy?: unknown;
}): {
  role?: string;
  workflow?: string;
  providerId?: TeamProviderId;
  providerBackendId?: TeamProviderBackendId;
  fastMode?: TeamFastMode;
  model?: string;
  effort?: EffortLevel;
  isolation?: 'worktree';
  mcpPolicy?: ReturnType<typeof normalizeTeamMemberMcpPolicy>;
} {
  const role = member.role?.trim() || undefined;
  const workflow = member.workflow?.trim() || undefined;
  const providerId = normalizeOptionalTeamProviderId(member.providerId);
  const model = member.model?.trim() || undefined;
  const effort = isTeamEffortLevel(member.effort) ? member.effort : undefined;
  const isolation = member.isolation === 'worktree' ? 'worktree' : undefined;
  const mcpPolicy = normalizeTeamMemberMcpPolicy(member.mcpPolicy);
  const providerBackendId = migrateProviderBackendId(providerId, member.providerBackendId);
  const fastMode =
    member.fastMode === 'inherit' || member.fastMode === 'on' || member.fastMode === 'off'
      ? member.fastMode
      : undefined;
  return {
    role,
    workflow,
    providerId,
    providerBackendId,
    model,
    effort,
    fastMode,
    isolation,
    mcpPolicy,
  };
}

export function getMemberRuntimeContractKey(member: {
  role?: string;
  workflow?: string;
  providerId?: string;
  providerBackendId?: string;
  model?: string;
  effort?: string;
  fastMode?: string;
  isolation?: string;
  mcpPolicy?: unknown;
}): string {
  return JSON.stringify(normalizeRestartSensitiveMemberContract(member));
}

export function getMembersRequiringRuntimeRestart(params: {
  previousMembers: readonly ResolvedTeamMember[];
  nextMembers: readonly TeamProvisioningMemberInput[];
}): string[] {
  const previousByName = new Map(
    params.previousMembers
      .filter((member) => !member.removedAt)
      .map((member) => [member.name.trim().toLowerCase(), member] as const)
  );

  const membersToRestart: string[] = [];
  for (const nextMember of params.nextMembers) {
    const normalizedName = nextMember.name.trim().toLowerCase();
    if (!normalizedName) {
      continue;
    }
    const previousMember = previousByName.get(normalizedName);
    if (!previousMember) {
      continue;
    }

    const previousRuntime = normalizeRestartSensitiveMemberContract(
      getEditTeamConfiguredMember(previousMember)
    );
    const nextRuntime = normalizeRestartSensitiveMemberContract(nextMember);
    if (
      previousRuntime.role !== nextRuntime.role ||
      previousRuntime.workflow !== nextRuntime.workflow ||
      previousRuntime.providerId !== nextRuntime.providerId ||
      previousRuntime.model !== nextRuntime.model ||
      previousRuntime.effort !== nextRuntime.effort ||
      previousRuntime.fastMode !== nextRuntime.fastMode ||
      previousRuntime.providerBackendId !== nextRuntime.providerBackendId ||
      previousRuntime.isolation !== nextRuntime.isolation ||
      JSON.stringify(previousRuntime.mcpPolicy) !== JSON.stringify(nextRuntime.mcpPolicy)
    ) {
      membersToRestart.push(previousMember.name);
    }
  }

  return membersToRestart;
}

export function getLiveRosterIdentityChanges(params: {
  previousMembers: readonly ResolvedTeamMember[];
  nextDrafts: readonly MemberDraft[];
}): {
  renamed: string[];
  removed: string[];
} {
  const previousMembers = params.previousMembers
    .filter((member) => !member.removedAt)
    .filter((member) => member.name.trim().toLowerCase() !== 'team-lead');

  const previousNamesByKey = new Map(
    previousMembers.map((member) => [member.name.trim().toLowerCase(), member.name.trim()] as const)
  );

  const nextExistingOriginalKeys = new Set(
    params.nextDrafts
      .map((member) => member.originalName?.trim().toLowerCase())
      .filter((value): value is string => Boolean(value))
  );

  const renamed = params.nextDrafts
    .flatMap((member) => {
      const originalName = member.originalName?.trim();
      const nextName = member.name.trim();
      if (!originalName || !nextName) {
        return [];
      }
      return originalName.toLowerCase() === nextName.toLowerCase() ? [] : [originalName];
    })
    .sort((a, b) => a.localeCompare(b));

  const removed = Array.from(previousNamesByKey.entries())
    .filter(([normalizedName]) => !nextExistingOriginalKeys.has(normalizedName))
    .map(([, displayName]) => displayName)
    .sort((a, b) => a.localeCompare(b));

  return { renamed, removed };
}

function normalizeEditableMemberSnapshot(member: {
  name: string;
  role?: string;
  workflow?: string;
  providerId?: string;
  providerBackendId?: string;
  model?: string;
  effort?: string;
  isolation?: string;
  fastMode?: string;
  mcpPolicy?: unknown;
  removedAt?: number | string | null;
}): {
  name: string;
  role?: string;
  workflow?: string;
  providerId?: TeamProviderId;
  providerBackendId?: TeamProviderBackendId;
  model?: string;
  effort?: EffortLevel;
  isolation?: 'worktree';
  fastMode?: TeamFastMode;
  mcpPolicy?: ReturnType<typeof normalizeTeamMemberMcpPolicy>;
} | null {
  if (member.removedAt) {
    return null;
  }
  const name = member.name.trim();
  if (!name || name.toLowerCase() === 'team-lead') {
    return null;
  }
  const runtime = normalizeRestartSensitiveMemberContract(member);
  return {
    name,
    role: member.role?.trim() || undefined,
    workflow: member.workflow?.trim() || undefined,
    ...runtime,
  };
}

export function buildEditTeamMemberRosterSnapshot(members: readonly ResolvedTeamMember[]): string;
export function buildEditTeamMemberRosterSnapshot(
  members: readonly TeamProvisioningMemberInput[]
): string;
export function buildEditTeamMemberRosterSnapshot(
  members: readonly (ResolvedTeamMember | TeamProvisioningMemberInput)[]
): string {
  const normalizedMembers = members
    .map((member) =>
      normalizeEditableMemberSnapshot(
        'configuredRuntimeSettings' in member ? getEditTeamConfiguredMember(member) : member
      )
    )
    .filter((member): member is NonNullable<typeof member> => member !== null)
    .sort((a, b) => a.name.localeCompare(b.name));

  return JSON.stringify(normalizedMembers);
}

function serializeEditTeamSourceSnapshot(
  params: { name: string; description: string; color: string },
  memberRosterSnapshot: string
): string {
  const members = JSON.parse(memberRosterSnapshot) as unknown;
  return JSON.stringify({
    name: params.name.trim(),
    description: params.description.trim(),
    color: params.color.trim(),
    members,
  });
}

export function buildEditTeamSourceSnapshot(params: {
  name: string;
  description: string;
  color: string;
  members: readonly ResolvedTeamMember[];
}): string {
  return serializeEditTeamSourceSnapshot(params, buildEditTeamMemberRosterSnapshot(params.members));
}

export function applyRemovedMembersToSnapshot(
  members: readonly ResolvedTeamMember[],
  removedMemberNames: readonly string[]
): ResolvedTeamMember[] {
  if (removedMemberNames.length === 0) {
    return [...members];
  }
  const removedKeys = new Set(removedMemberNames.map((name) => name.trim().toLowerCase()));
  const removedAt = Date.now();
  return members.map((member) =>
    removedKeys.has(member.name.trim().toLowerCase()) ? { ...member, removedAt } : member
  );
}

/** Capture the same configured member projection as the accepted Edit write. */
export function buildEditTeamSubmittedSourceSnapshot(params: {
  name: string;
  description: string;
  color: string;
  members: readonly TeamProvisioningMemberInput[];
}): string {
  return serializeEditTeamSourceSnapshot(params, buildEditTeamMemberRosterSnapshot(params.members));
}

/** Teammates of a live mixed OpenCode team whose change or removal needs a full relaunch. */
export function getUnsupportedLiveMixedPrimaryMutationNames(params: {
  membersToRestart: readonly string[];
  liveRemovedExistingMembers: readonly string[];
  builtMembersByName: ReadonlyMap<string, TeamProvisioningMemberInput>;
  currentMembersByName: ReadonlyMap<string, ResolvedTeamMember>;
}): string[] {
  const changed = params.membersToRestart.filter(
    (name) => params.builtMembersByName.get(name.trim().toLowerCase())?.providerId !== 'opencode'
  );
  const removed = params.liveRemovedExistingMembers.filter(
    (name) => params.currentMembersByName.get(name.trim().toLowerCase())?.providerId !== 'opencode'
  );
  return Array.from(new Set([...changed, ...removed]));
}
