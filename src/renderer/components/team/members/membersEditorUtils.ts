import { CUSTOM_ROLE, NO_ROLE, PRESET_ROLES } from '@renderer/constants/teamRoles';
import { serializeChipsWithText } from '@renderer/types/inlineChip';
import { normalizeCreateLaunchProviderForUi } from '@renderer/utils/geminiUiFreeze';
import { normalizeExplicitTeamModelForUi } from '@renderer/utils/teamModelAvailability';
import { getTeammateParticipantIdentityColor } from '@shared/constants/memberColors';
import { isTeamEffortLevel, isTeamEffortLevelForProvider } from '@shared/utils/effortLevels';
import { isLeadMember } from '@shared/utils/leadDetection';
import { migrateProviderBackendId } from '@shared/utils/providerBackend';
import { normalizeTeamMemberMcpPolicy } from '@shared/utils/teamMemberMcpPolicy';
import { validateTeamMemberNameFormat } from '@shared/utils/teamMemberName';
import {
  inferTeamProviderIdFromModel,
  normalizeOptionalTeamProviderId,
} from '@shared/utils/teamProvider';

import type { MemberDraft } from './membersEditorTypes';
import type { GatewayMemberBindingsState } from '@features/gateway-provider/renderer';
import type { MentionSuggestion } from '@renderer/types/mention';
import type {
  EffortLevel,
  TeamFastMode,
  TeamProviderBackendId,
  TeamProviderId,
  TeamProvisioningMemberInput,
} from '@shared/types';

export function forceActiveMembersToAgentTeamsMcp(drafts: MemberDraft[]): MemberDraft[] {
  return drafts.map((member) =>
    member.removedAt ? member : { ...member, mcpPolicy: { mode: 'appOnly' as const } }
  );
}

export function validateMemberNameInline(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  return validateTeamMemberNameFormat(trimmed);
}

function newDraftId(): string {
  // eslint-disable-next-line sonarjs/pseudo-random -- Used for generating unique UI keys, not security
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createMemberDraft(initial?: Partial<MemberDraft>): MemberDraft {
  const providerId = initial?.providerId;
  return {
    id: initial?.id ?? newDraftId(),
    name: initial?.name ?? '',
    originalName: initial?.originalName,
    roleSelection: initial?.roleSelection ?? '',
    customRole: initial?.customRole ?? '',
    workflow: initial?.workflow,
    isolation: initial?.isolation === 'worktree' ? 'worktree' : undefined,
    providerId,
    providerBackendId: initial?.providerBackendId,
    model: normalizeExplicitTeamModelForUi(providerId, initial?.model ?? ''),
    effort: initial?.effort,
    fastMode: initial?.fastMode,
    mcpPolicy: normalizeTeamMemberMcpPolicy(initial?.mcpPolicy),
    removedAt: initial?.removedAt,
  };
}

// Deterministic id per member name: rebuilding drafts from the same inputs
// (e.g. dialog hydration refires) must not change ids, or roster rows remount
// and lose focus/local edit state. Unnamed rows have no name to key on, so they
// fall back to their position; the shared dedupe keeps that from colliding with
// a member literally named `unnamed-<n>`.
function deterministicMemberDraftId(name: string, index: number, usedIds: Set<string>): string {
  const base = name.trim().toLowerCase() || `unnamed-${index}`;
  let candidate = base;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

export function createMemberDraftsFromInputs(
  members: readonly {
    name: string;
    agentType?: string;
    role?: string;
    workflow?: string;
    providerId?: TeamProviderId;
    providerBackendId?: TeamProviderBackendId;
    model?: string;
    effort?: EffortLevel;
    fastMode?: TeamFastMode;
    mcpPolicy?: unknown;
    isolation?: 'worktree';
    removedAt?: number | string | null;
  }[]
): MemberDraft[] {
  const usedIds = new Set<string>();
  return members
    .filter((member) => !member.removedAt)
    .map((member, index) => {
      const role = typeof member.role === 'string' ? member.role.trim() : '';
      const presetRoles: readonly string[] = PRESET_ROLES;
      const isPreset = presetRoles.includes(role);
      return createMemberDraft({
        id: deterministicMemberDraftId(member.name, index, usedIds),
        name: member.name,
        originalName: member.name,
        roleSelection: role ? (isPreset ? role : CUSTOM_ROLE) : '',
        customRole: role && !isPreset ? role : '',
        workflow: member.workflow,
        isolation: member.isolation === 'worktree' ? 'worktree' : undefined,
        providerId: normalizeOptionalTeamProviderId(member.providerId),
        providerBackendId: member.providerBackendId,
        model: member.model ?? '',
        effort: normalizeDraftEffort(member.effort),
        fastMode: member.fastMode,
        mcpPolicy: normalizeTeamMemberMcpPolicy(member.mcpPolicy),
        removedAt: member.removedAt,
      });
    });
}

export function filterEditableMemberInputs<T extends { name?: unknown; agentType?: unknown }>(
  members: readonly T[]
): T[] {
  return members.filter((member) => !isLeadMember(member));
}

export function clearMemberModelOverrides(member: MemberDraft): MemberDraft {
  return {
    ...member,
    providerId: undefined,
    providerBackendId: undefined,
    model: '',
    effort: undefined,
    fastMode: undefined,
  };
}

export function normalizeProviderForMode(
  providerId: TeamProviderId | undefined,
  multimodelEnabled: boolean
): TeamProviderId {
  return normalizeCreateLaunchProviderForUi(providerId, multimodelEnabled);
}

export function normalizeLeadProviderForMode(
  providerId: TeamProviderId | undefined,
  multimodelEnabled: boolean
): TeamProviderId {
  return normalizeProviderForMode(providerId, multimodelEnabled);
}

export function normalizeMemberDraftForProviderMode(
  member: MemberDraft,
  multimodelEnabled: boolean
): MemberDraft {
  const normalizedProviderId =
    member.providerId == null
      ? undefined
      : normalizeCreateLaunchProviderForUi(member.providerId, multimodelEnabled);

  if (normalizedProviderId === member.providerId) {
    return member;
  }

  if (
    member.providerId === 'codex' ||
    member.providerId === 'gemini' ||
    normalizedProviderId !== member.providerId
  ) {
    return {
      ...member,
      providerId: normalizedProviderId,
      providerBackendId: undefined,
      model: '',
      fastMode: undefined,
    };
  }
  return member;
}

function normalizeDraftEffort(value: string | undefined): EffortLevel | undefined {
  return isTeamEffortLevel(value) ? value : undefined;
}

function normalizeDraftEffortForProvider(
  value: string | undefined,
  providerId: TeamProviderId | undefined
): EffortLevel | undefined {
  if (!providerId) {
    return normalizeDraftEffort(value);
  }
  return isTeamEffortLevelForProvider(value, providerId) ? value : undefined;
}

function normalizeDraftModelForProvider(
  value: string | undefined,
  providerId: TeamProviderId | undefined,
  managedModelId?: string,
  managedModelRoute?: string
): string | undefined {
  const normalized = normalizeExplicitTeamModelForUi(providerId, value?.trim() ?? '');
  if (!normalized) {
    return undefined;
  }
  if (normalized === managedModelRoute) return normalized;
  if (normalized === managedModelId) return managedModelRoute;

  const inferredProviderId =
    inferTeamProviderIdFromModel(normalized) ?? inferTeamProviderIdFromModel(value);
  if (providerId && inferredProviderId && inferredProviderId !== providerId) {
    return undefined;
  }

  return normalized;
}

function normalizeDraftProviderBackendForProvider(
  value: TeamProviderBackendId | undefined,
  providerId: TeamProviderId | undefined
): TeamProviderBackendId | undefined {
  if (!value) {
    return undefined;
  }
  return providerId ? migrateProviderBackendId(providerId, value) : value;
}

interface ExistingMemberColorInput {
  name: string;
  color?: string;
  removedAt?: number | string | null;
}

export function buildMemberDraftColorMap(
  members: readonly Pick<MemberDraft, 'id' | 'name' | 'originalName' | 'removedAt'>[],
  _existingMembers?: readonly ExistingMemberColorInput[],
  _existingColorMap?: ReadonlyMap<string, string>
): Map<string, string> {
  // Keep the compatibility parameters while deriving canonical colors from the
  // exact active-then-removed order used to assign avatars in the editor.
  const draftMap = new Map<string, string>();
  const activeMembers = members.filter((member) => !member.removedAt);
  const removedMembers = members.filter((member) => member.removedAt);

  for (const [index, member] of [...activeMembers, ...removedMembers].entries()) {
    draftMap.set(member.id, getTeammateParticipantIdentityColor(index));
  }
  return draftMap;
}

/** Resolves a MemberDraft's role selection to a display string. */
export function getMemberDraftRole(member: MemberDraft): string | undefined {
  return member.roleSelection === CUSTOM_ROLE
    ? member.customRole.trim() || undefined
    : member.roleSelection === NO_ROLE
      ? undefined
      : member.roleSelection.trim() || undefined;
}

/** Builds MentionSuggestion[] from MemberDraft[], reusing color map and role resolution. */
export function buildMemberDraftSuggestions(
  members: MemberDraft[],
  colorMap: Map<string, string>
): MentionSuggestion[] {
  return members
    .filter((m) => m.name.trim())
    .map((m) => ({
      id: m.id,
      name: m.name.trim(),
      subtitle: getMemberDraftRole(m),
      color: colorMap.get(m.id) ?? undefined,
    }));
}

/** Resolves workflow for export (JSON or API): serializes chips when present. */
export function getWorkflowForExport(member: MemberDraft): string | undefined {
  const workflowRaw = member.workflow?.trim();
  if (!workflowRaw) return undefined;
  const chips = member.workflowChips ?? [];
  return chips.length > 0 ? serializeChipsWithText(workflowRaw, chips) : workflowRaw;
}

export function buildMembersFromDrafts(
  members: MemberDraft[],
  options?: {
    inheritedProviderId?: TeamProviderId;
    gatewayBindings?: Pick<
      GatewayMemberBindingsState,
      'teamName' | 'bindings' | 'pending' | 'error'
    >;
  }
): TeamProvisioningMemberInput[] {
  return members
    .map((member) => {
      if (member.removedAt) {
        return null;
      }
      const name = member.name.trim();
      if (!name) {
        return null;
      }

      const role = getMemberDraftRole(member);
      const result: TeamProvisioningMemberInput = { name, role };
      const workflow = getWorkflowForExport(member);
      if (workflow) result.workflow = workflow;
      if (member.isolation === 'worktree') result.isolation = 'worktree';
      const providerId = normalizeOptionalTeamProviderId(member.providerId);
      if (providerId) {
        result.providerId = providerId;
      }
      const providerBackendId = normalizeDraftProviderBackendForProvider(
        member.providerBackendId,
        providerId ?? options?.inheritedProviderId
      );
      if (providerBackendId) {
        result.providerBackendId = providerBackendId;
      }
      const model = member.model?.trim();
      if (model) {
        const scope = options?.gatewayBindings;
        // Native catalog IDs do not identify the execution runtime. Preserve
        // only this participant's current receipt; main still validates custody.
        const managedBinding =
          providerId === 'opencode' && scope && !scope.pending && !scope.error
            ? scope.bindings?.find(
                (binding) =>
                  binding.teamName === scope.teamName &&
                  binding.memberName === name &&
                  binding.managed?.kind === 'gettok' &&
                  binding.managed.runtimeId === providerId
              )
            : undefined;
        const normalizedModel = normalizeDraftModelForProvider(
          model,
          providerId ?? options?.inheritedProviderId,
          managedBinding?.managed?.modelId,
          managedBinding?.managedModelRoute
        );
        if (normalizedModel) {
          result.model = normalizedModel;
        }
      }
      const effort = normalizeDraftEffortForProvider(
        member.effort,
        providerId ?? options?.inheritedProviderId
      );
      if (effort) {
        result.effort = effort;
      }
      if (member.fastMode) {
        result.fastMode = member.fastMode;
      }
      const mcpPolicy = normalizeTeamMemberMcpPolicy(member.mcpPolicy);
      if (mcpPolicy) {
        result.mcpPolicy = mcpPolicy;
      }
      return result;
    })
    .filter((member): member is NonNullable<typeof member> => member !== null);
}
