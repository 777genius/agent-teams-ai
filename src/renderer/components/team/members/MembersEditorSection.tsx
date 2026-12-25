import React, { useEffect, useId, useMemo, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu';
import { Label } from '@renderer/components/ui/label';
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip';
import { CUSTOM_ROLE, NO_ROLE } from '@renderer/constants/teamRoles';
import { cn } from '@renderer/lib/utils';
import { getParticipantAvatarUrlByIndex } from '@renderer/utils/memberAvatarCatalog';
import { getAvailableTeamEffortValue } from '@renderer/utils/teamEffortOptions';
import { isTeamEffortLevel } from '@shared/utils/effortLevels';
import { migrateProviderBackendId } from '@shared/utils/providerBackend';
import { normalizeTeamMemberMcpPolicy } from '@shared/utils/teamMemberMcpPolicy';
import { Pencil, Plus, Settings2 } from 'lucide-react';

import { MembersJsonEditor } from '../dialogs/MembersJsonEditor';

import { MemberDraftRow } from './MemberDraftRow';
import { getNextSuggestedMemberName } from './memberNameSets';
import { membersToJsonText, parseJsonToDrafts } from './membersEditorJson';
import {
  buildMemberDraftColorMap,
  buildMemberDraftSuggestions,
  createMemberDraft,
  forceActiveMembersToAgentTeamsMcp,
} from './membersEditorUtils';

import type { MemberDraft } from './membersEditorTypes';
import type { GatewayMemberBindingsState } from '@features/gateway-provider/renderer';
import type { TeamModelSelectorProps } from '@renderer/components/team/dialogs/TeamModelSelector';
import type { InlineChip } from '@renderer/types/inlineChip';
import type { MentionSuggestion } from '@renderer/types/mention';
import type { CliProviderStatus, EffortLevel, TeamProviderId } from '@shared/types';

function cloneMcpPolicy(policy: MemberDraft['mcpPolicy']): MemberDraft['mcpPolicy'] {
  const normalized = normalizeTeamMemberMcpPolicy(policy);
  if (!normalized) {
    return undefined;
  }
  return {
    mode: normalized.mode,
    ...(normalized.scopes ? { scopes: { ...normalized.scopes } } : {}),
    ...(normalized.serverNames ? { serverNames: [...normalized.serverNames] } : {}),
  };
}

export interface MembersEditorSectionProps {
  members: MemberDraft[];
  onChange: (members: MemberDraft[]) => void;
  /** Team name used for per-teammate gateway bindings on the member row. */
  teamName?: string;
  gatewayBindings?: GatewayMemberBindingsState;
  fieldError?: string;
  /** Host refusal behind fieldError, exposed as data attributes for automated checks. */
  fieldErrorRefusal?: { code: string; outcome: string };
  validateMemberName?: (name: string) => string | null;
  showWorkflow?: boolean;
  showJsonEditor?: boolean;
  /** Prefix for draft persistence keys (e.g. 'createTeam' or 'editTeam:team-alpha') */
  draftKeyPrefix?: string;
  /** Project path for @file mentions in workflow */
  projectPath?: string | null;
  /** Task suggestions for #task references in workflow */
  taskSuggestions?: MentionSuggestion[];
  /** Team suggestions for @@team mentions in workflow */
  teamSuggestions?: MentionSuggestion[];
  /** Called before workflow mention suggestions are needed. */
  onWorkflowSuggestionsNeeded?: () => void;
  /** Extra content rendered right below the "Members" label row */
  headerExtra?: React.ReactNode;
  /** Content rendered at the start of the flat roster toolbar. */
  toolbarLeading?: React.ReactNode;
  /** Visual treatment for the shared create/launch roster. */
  layoutVariant?: 'default' | 'flat';
  /** When true, hides member rows and action buttons (label + headerExtra still visible) */
  hideContent?: boolean;
  /** Existing team members — used to reserve their colors so drafts get the next available ones */
  existingMembers?: readonly { name: string; color?: string; removedAt?: number | string | null }[];
  /** Pre-resolved member colors from the live Team view. */
  existingMemberColorMap?: ReadonlyMap<string, string>;
  /** Default provider to use for newly added member rows. */
  defaultProviderId?: TeamProviderId;
  /** When true, provider/model controls stay read-only for existing rows. */
  runtimeSelectionUnresolved?: boolean;
  lockProviderModel?: boolean;
  /** When true, existing teammate names stay read-only while the team is live. */
  lockExistingMemberIdentity?: boolean;
  identityLockReason?: string;
  inheritedProviderId?: TeamProviderId;
  inheritedModel?: string;
  preserveSelectedModel?: boolean;
  inheritedEffort?: EffortLevel;
  limitContext?: boolean;
  onLimitContextChange?: (value: boolean) => void;
  runtimeProviderStatusById?: ReadonlyMap<TeamProviderId, CliProviderStatus | null | undefined>;
  providerReadyById?: Partial<Record<TeamProviderId, boolean>>;
  inheritModelSettingsByDefault?: boolean;
  forceInheritedModelSettings?: boolean;
  modelLockReason?: string;
  softDeleteMembers?: boolean;
  memberWarningById?: Record<string, string | null | undefined>;
  memberErrorById?: Record<string, string | null | undefined>;
  memberInfoById?: Record<string, string | null | undefined>;
  disableGeminiOption?: boolean;
  memberModelIssueById?: Record<string, string | null | undefined>;
  modelAdvisoryReasonByProvider?: Partial<
    Record<TeamProviderId, Partial<Record<string, string | null | undefined>>>
  >;
  modelIssueReasonByProvider?: Partial<
    Record<TeamProviderId, Partial<Record<string, string | null | undefined>>>
  >;
  modelUnavailableReasonByProvider?: Partial<
    Record<TeamProviderId, Partial<Record<string, string | null | undefined>>>
  >;
  onOpenCodeProviderScopedStatusChange?: TeamModelSelectorProps['onOpenCodeProviderScopedStatusChange'];
  onOpenProviderSettings?: TeamModelSelectorProps['onOpenProviderSettings'];
  onManageProviders?: TeamModelSelectorProps['onManageProviders'];
  disableAddMember?: boolean;
  addMemberLockReason?: string;
  showWorktreeIsolationControls?: boolean;
  teammateWorktreeDefault?: boolean;
  worktreeIsolationDisabledReason?: string | null;
  onTeammateWorktreeDefaultChange?: (enabled: boolean) => void;
  /** Restricts the editor to one existing member and locks roster-level mutations. */
  singleMemberMode?: boolean;
  /** Restricts an existing lead row to model/effort changes. */
  leadRuntimeSettingsOnly?: boolean;
}

export const MembersEditorSection = ({
  members,
  onChange,
  teamName,
  gatewayBindings,
  fieldError,
  fieldErrorRefusal,
  validateMemberName,
  showWorkflow = false,
  showJsonEditor = true,
  draftKeyPrefix,
  projectPath,
  taskSuggestions,
  teamSuggestions,
  onWorkflowSuggestionsNeeded,
  headerExtra,
  toolbarLeading,
  layoutVariant = 'default',
  hideContent = false,
  existingMembers,
  existingMemberColorMap,
  defaultProviderId = 'anthropic',
  runtimeSelectionUnresolved = false,
  lockProviderModel = false,
  lockExistingMemberIdentity = false,
  identityLockReason,
  inheritedProviderId,
  inheritedModel,
  preserveSelectedModel = false,
  inheritedEffort,
  limitContext = false,
  onLimitContextChange,
  runtimeProviderStatusById,
  providerReadyById,
  inheritModelSettingsByDefault = false,
  forceInheritedModelSettings = false,
  modelLockReason,
  softDeleteMembers = false,
  memberWarningById,
  memberErrorById,
  memberInfoById,
  disableGeminiOption = false,
  memberModelIssueById,
  modelAdvisoryReasonByProvider,
  modelIssueReasonByProvider,
  modelUnavailableReasonByProvider,
  onOpenCodeProviderScopedStatusChange,
  onOpenProviderSettings,
  onManageProviders,
  disableAddMember = false,
  addMemberLockReason,
  showWorktreeIsolationControls = false,
  teammateWorktreeDefault = false,
  worktreeIsolationDisabledReason,
  onTeammateWorktreeDefaultChange,
  singleMemberMode = false,
  leadRuntimeSettingsOnly = false,
}: MembersEditorSectionProps): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  const [jsonEditorOpen, setJsonEditorOpen] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [agentTeamsMcpLockedForAll, setAgentTeamsMcpLockedForAll] = useState(false);
  const previousMcpPolicyByMemberIdRef = useRef<Map<string, MemberDraft['mcpPolicy']>>(new Map());
  const membersRef = useRef(members);
  membersRef.current = members;
  const fallbackProviderId = inheritedProviderId ?? defaultProviderId;
  const selectionRef = useRef({ fallbackProviderId, gatewayBindings });
  selectionRef.current = { fallbackProviderId, gatewayBindings };

  const emitMembersChange = (nextMembers: MemberDraft[]): void => {
    const committed = agentTeamsMcpLockedForAll
      ? forceActiveMembersToAgentTeamsMcp(nextMembers)
      : nextMembers;
    // Keep same-commit callbacks composable: concurrent picker restoration
    // effects must apply against the latest emitted roster, not a stale render.
    membersRef.current = committed;
    onChange(committed);
  };

  const toggleJsonEditor = (): void => {
    if (!jsonEditorOpen) {
      setJsonText(membersToJsonText(members));
      setJsonError(null);
    }
    setJsonEditorOpen((prev) => !prev);
  };

  function getCompatibleMemberEffort(
    providerId: TeamProviderId,
    model: string | undefined,
    effort: EffortLevel | undefined
  ): EffortLevel | undefined {
    if (!effort) {
      return undefined;
    }
    const nextEffort = getAvailableTeamEffortValue({
      providerId,
      model,
      limitContext: providerId === 'anthropic' ? limitContext : false,
      providerStatus: runtimeProviderStatusById?.get(providerId) ?? null,
      value: effort,
    });
    return isTeamEffortLevel(nextEffort) ? nextEffort : undefined;
  }

  useEffect(() => {
    if (!jsonEditorOpen || jsonError !== null) return;
    queueMicrotask(() => setJsonText(membersToJsonText(members)));
  }, [members, jsonEditorOpen, jsonError]);

  const handleJsonChange = (text: string): void => {
    setJsonText(text);
    try {
      const drafts = parseJsonToDrafts(text).map((draft) => {
        const providerId = draft.providerId ?? inheritedProviderId ?? defaultProviderId;
        if (providerId === 'gemini' && gatewayBindings?.boundMemberNames.has(draft.name.trim())) {
          throw new Error('Unbind the gateway before switching this teammate to Gemini.');
        }
        const effort = getCompatibleMemberEffort(providerId, draft.model, draft.effort);
        return effort === draft.effort ? draft : { ...draft, effort };
      });
      emitMembersChange(drafts);
      setJsonError(null);
    } catch (e) {
      setJsonError(e instanceof Error ? e.message : 'Invalid JSON');
    }
  };

  const updateMemberName = (memberId: string, name: string): void => {
    emitMembersChange(members.map((c) => (c.id === memberId ? { ...c, name } : c)));
  };

  const updateMemberRole = (memberId: string, roleSelection: string): void => {
    const resolvedRole = roleSelection === NO_ROLE ? '' : roleSelection;
    emitMembersChange(
      members.map((c) =>
        c.id === memberId
          ? {
              ...c,
              roleSelection: resolvedRole,
              customRole: resolvedRole === CUSTOM_ROLE ? c.customRole : '',
            }
          : c
      )
    );
  };

  const updateMemberCustomRole = (memberId: string, customRole: string): void => {
    emitMembersChange(members.map((c) => (c.id === memberId ? { ...c, customRole } : c)));
  };

  const updateMemberWorkflow = (memberId: string, workflow: string): void => {
    emitMembersChange(members.map((c) => (c.id === memberId ? { ...c, workflow } : c)));
  };

  const updateMemberWorkflowChips = (memberId: string, workflowChips: InlineChip[]): void => {
    emitMembersChange(members.map((c) => (c.id === memberId ? { ...c, workflowChips } : c)));
  };

  const updateMemberProvider = (
    memberId: string,
    providerId: TeamProviderId,
    model?: string
  ): void => {
    emitMembersChange(
      membersRef.current.map((c) =>
        c.id === memberId
          ? (() => {
              const previousProviderId = c.providerId ?? selectionRef.current.fallbackProviderId;
              const providerChanged = previousProviderId !== providerId;
              const gatewayBound = selectionRef.current.gatewayBindings?.boundMemberNames.has(
                c.name.trim()
              );
              const nextModel = model ?? (providerChanged && !gatewayBound ? '' : c.model);
              const nextEffort = providerChanged
                ? undefined
                : getCompatibleMemberEffort(providerId, nextModel, c.effort);
              return {
                ...c,
                providerId,
                providerBackendId: migrateProviderBackendId(providerId, c.providerBackendId),
                model: nextModel,
                effort: nextEffort,
                fastMode: providerChanged ? undefined : c.fastMode,
              };
            })()
          : c
      )
    );
  };

  const updateMemberModel = (memberId: string, model: string): void => {
    emitMembersChange(
      membersRef.current.map((c) =>
        c.id === memberId
          ? {
              ...c,
              model,
              effort: getCompatibleMemberEffort(
                c.providerId ?? selectionRef.current.fallbackProviderId,
                model,
                c.effort
              ),
            }
          : c
      )
    );
  };

  const updateMemberEffort = (memberId: string, effort: string): void => {
    emitMembersChange(
      members.map((c) =>
        c.id === memberId
          ? {
              ...c,
              effort: isTeamEffortLevel(effort) ? effort : undefined,
            }
          : c
      )
    );
  };

  const updateMemberIsolation = (memberId: string, enabled: boolean): void => {
    if (enabled && worktreeIsolationDisabledReason) {
      return;
    }
    emitMembersChange(
      members.map((c) =>
        c.id === memberId ? { ...c, isolation: enabled ? 'worktree' : undefined } : c
      )
    );
  };

  const updateMemberMcpPolicy = (memberId: string, mcpPolicy: MemberDraft['mcpPolicy']): void => {
    if (agentTeamsMcpLockedForAll) {
      return;
    }
    emitMembersChange(
      members.map((c) =>
        c.id === memberId ? { ...c, mcpPolicy: normalizeTeamMemberMcpPolicy(mcpPolicy) } : c
      )
    );
  };

  const updateAgentTeamsMcpLock = (enabled: boolean): void => {
    if (enabled) {
      const previous = new Map<string, MemberDraft['mcpPolicy']>();
      for (const member of members) {
        previous.set(member.id, cloneMcpPolicy(member.mcpPolicy));
      }
      previousMcpPolicyByMemberIdRef.current = previous;
      setAgentTeamsMcpLockedForAll(true);
      onChange(forceActiveMembersToAgentTeamsMcp(members));
      return;
    }

    setAgentTeamsMcpLockedForAll(false);
    const previous = previousMcpPolicyByMemberIdRef.current;
    onChange(
      members.map((member) => ({
        ...member,
        mcpPolicy: cloneMcpPolicy(previous.get(member.id)),
      }))
    );
    previous.clear();
  };

  const updateTeammateWorktreeDefault = (enabled: boolean): void => {
    if (enabled && worktreeIsolationDisabledReason) {
      return;
    }
    onTeammateWorktreeDefaultChange?.(enabled);
    emitMembersChange(
      members.map((member) =>
        member.removedAt ? member : { ...member, isolation: enabled ? 'worktree' : undefined }
      )
    );
  };

  const removeMember = (memberId: string): void => {
    if (!softDeleteMembers) {
      emitMembersChange(members.filter((c) => c.id !== memberId));
      return;
    }
    emitMembersChange(
      members.map((member) =>
        member.id === memberId ? { ...member, removedAt: member.removedAt ?? Date.now() } : member
      )
    );
  };

  const restoreMember = (memberId: string): void => {
    emitMembersChange(
      members.map((member) => (member.id === memberId ? { ...member, removedAt: null } : member))
    );
  };

  const activeMembers = members.filter((member) => !member.removedAt);
  const removedMembers = members.filter((member) => member.removedAt);
  const activeWorktreeMemberCount = activeMembers.filter(
    (member) => member.isolation === 'worktree'
  ).length;
  const allActiveMembersUseWorktrees =
    activeMembers.length > 0 && activeWorktreeMemberCount === activeMembers.length;
  const someActiveMembersUseWorktrees = activeWorktreeMemberCount > 0;
  const teammateWorktreeDefaultChecked: boolean | 'indeterminate' = allActiveMembersUseWorktrees
    ? true
    : someActiveMembersUseWorktrees
      ? 'indeterminate'
      : false;
  const newMemberUsesWorktree =
    allActiveMembersUseWorktrees || (activeMembers.length === 0 && teammateWorktreeDefault);
  const worktreeDefaultDisabled = Boolean(
    worktreeIsolationDisabledReason && !someActiveMembersUseWorktrees
  );

  const addMember = (): void => {
    const suggestedName = getNextSuggestedMemberName(members.map((member) => member.name));
    emitMembersChange([
      ...members,
      createMemberDraft(
        inheritModelSettingsByDefault
          ? {
              name: suggestedName,
              isolation: newMemberUsesWorktree ? 'worktree' : undefined,
            }
          : {
              name: suggestedName,
              providerId: defaultProviderId,
              isolation: newMemberUsesWorktree ? 'worktree' : undefined,
            }
      ),
    ]);
  };

  const names = activeMembers.map((m) => m.name.trim().toLowerCase()).filter(Boolean);
  const hasDuplicates = new Set(names).size !== names.length;
  const memberColorMap = useMemo(
    () => buildMemberDraftColorMap(members, existingMembers, existingMemberColorMap),
    [members, existingMembers, existingMemberColorMap]
  );
  const worktreeDescriptionId = useId();

  const mentionSuggestions = useMemo(
    () => buildMemberDraftSuggestions(members, memberColorMap),
    [members, memberColorMap]
  );
  const isFlatRoster = layoutVariant === 'flat';
  const editorActions =
    !hideContent && !singleMemberMode ? (
      <div className="flex gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="size-8 p-0"
                onClick={addMember}
                disabled={disableAddMember}
                aria-label={t('members.editor.addMember')}
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {disableAddMember && addMemberLockReason
              ? addMemberLockReason
              : t('members.editor.addMember')}
          </TooltipContent>
        </Tooltip>
        {showJsonEditor && !jsonEditorOpen ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="size-8 p-0"
                onClick={toggleJsonEditor}
                aria-label={t('members.editor.editAsJson')}
              >
                <Pencil className="size-3.5" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('members.editor.editAsJson')}</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
    ) : null;
  const memberSettingsLabel = `${t('members.editor.title')}: ${t('toolApproval.settings')}`;
  const masterRosterControls =
    showWorktreeIsolationControls && !singleMemberMode ? (
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="size-8 p-0"
                aria-label={memberSettingsLabel}
              >
                <Settings2 className="size-3.5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{memberSettingsLabel}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="start" className="max-w-sm">
          {activeMembers.length > 0 ? (
            <>
              <DropdownMenuCheckboxItem
                checked={teammateWorktreeDefaultChecked}
                aria-disabled={worktreeDefaultDisabled}
                aria-describedby={worktreeDescriptionId}
                className={worktreeDefaultDisabled ? 'cursor-not-allowed opacity-50' : undefined}
                onCheckedChange={(checked) => {
                  if (worktreeDefaultDisabled) return;
                  updateTeammateWorktreeDefault(
                    worktreeIsolationDisabledReason ? false : checked === true
                  );
                }}
                onSelect={(event) => event.preventDefault()}
              >
                {t('members.editor.runInSeparateWorktrees')}
              </DropdownMenuCheckboxItem>
              <p
                id={worktreeDescriptionId}
                className="px-2 pb-1 pl-8 text-xs text-[var(--color-text-secondary)]"
              >
                {worktreeIsolationDisabledReason ?? t('members.editor.worktreeDescription')}
              </p>
            </>
          ) : null}
          <DropdownMenuCheckboxItem
            checked={agentTeamsMcpLockedForAll}
            onCheckedChange={(checked) => updateAgentTeamsMcpLock(checked === true)}
            onSelect={(event) => event.preventDefault()}
          >
            {t('members.editor.agentTeamsMcpOnly')}
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;

  return (
    <div className="space-y-1.5" data-layout={isFlatRoster ? 'flat-roster' : undefined}>
      {!singleMemberMode ? (
        <div className="flex items-center justify-between">
          <Label>{t('members.editor.title')}</Label>
          {!isFlatRoster ? editorActions : null}
        </div>
      ) : null}
      {isFlatRoster ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-3">
            {toolbarLeading}
            {masterRosterControls}
          </div>
          {editorActions}
        </div>
      ) : (
        toolbarLeading
      )}
      {headerExtra}
      {!hideContent && (
        <>
          {disableAddMember && addMemberLockReason ? (
            <p className="text-[11px] text-[var(--color-text-muted)]">{addMemberLockReason}</p>
          ) : null}
          {jsonEditorOpen && showJsonEditor ? (
            <MembersJsonEditor
              value={jsonText}
              onChange={handleJsonChange}
              error={jsonError}
              onClose={toggleJsonEditor}
            />
          ) : null}
          <div
            className={
              showWorktreeIsolationControls && !isFlatRoster && !singleMemberMode
                ? 'overflow-hidden rounded-md border border-[var(--color-border)] bg-[var(--color-surface)]'
                : undefined
            }
          >
            {showWorktreeIsolationControls && !isFlatRoster && !singleMemberMode ? (
              <div className="flex items-center justify-between gap-3 border-b border-[var(--color-border)] px-2.5 py-2">
                {masterRosterControls}
              </div>
            ) : null}
            <div
              className={cn(
                isFlatRoster ? 'space-y-1' : 'space-y-2',
                showWorktreeIsolationControls && !isFlatRoster && !singleMemberMode && 'p-2'
              )}
            >
              {activeMembers.map((member, index) => (
                <MemberDraftRow
                  runtimeSelectionUnresolved={runtimeSelectionUnresolved}
                  key={member.id}
                  member={member}
                  teamName={teamName}
                  index={index}
                  avatarSrc={getParticipantAvatarUrlByIndex(index + 1)}
                  resolvedColor={memberColorMap.get(member.id)}
                  nameError={validateMemberName?.(member.name) ?? null}
                  onNameChange={updateMemberName}
                  onRoleChange={updateMemberRole}
                  onCustomRoleChange={updateMemberCustomRole}
                  onRemove={removeMember}
                  hideActionButton={singleMemberMode}
                  showWorkflow={showWorkflow}
                  onWorkflowChange={showWorkflow ? updateMemberWorkflow : undefined}
                  onWorkflowChipsChange={showWorkflow ? updateMemberWorkflowChips : undefined}
                  onProviderChange={updateMemberProvider}
                  onRuntimeSelectionChange={updateMemberProvider}
                  onModelChange={updateMemberModel}
                  gatewayBindings={gatewayBindings}
                  onEffortChange={updateMemberEffort}
                  onLimitContextChange={onLimitContextChange}
                  showWorktreeIsolationControls={showWorktreeIsolationControls}
                  worktreeIsolationDisabledReason={worktreeIsolationDisabledReason}
                  onWorktreeIsolationChange={updateMemberIsolation}
                  onMcpPolicyChange={leadRuntimeSettingsOnly ? undefined : updateMemberMcpPolicy}
                  agentTeamsMcpLocked={agentTeamsMcpLockedForAll}
                  inheritedProviderId={inheritedProviderId}
                  inheritedModel={inheritedModel}
                  preserveSelectedModel={preserveSelectedModel}
                  inheritedEffort={inheritedEffort}
                  limitContext={limitContext}
                  forceInheritedModelSettings={forceInheritedModelSettings}
                  draftKeyPrefix={draftKeyPrefix}
                  projectPath={projectPath}
                  mentionSuggestions={mentionSuggestions}
                  taskSuggestions={taskSuggestions}
                  teamSuggestions={teamSuggestions}
                  onWorkflowSuggestionsNeeded={onWorkflowSuggestionsNeeded}
                  lockProviderModel={lockProviderModel}
                  providerDisabledReasonById={
                    leadRuntimeSettingsOnly
                      ? Object.fromEntries(
                          (['anthropic', 'codex', 'gemini', 'opencode'] as const)
                            .filter(
                              (providerId) =>
                                providerId !==
                                (member.providerId ?? inheritedProviderId ?? defaultProviderId)
                            )
                            .map((providerId) => [providerId, identityLockReason])
                        )
                      : undefined
                  }
                  lockRole={leadRuntimeSettingsOnly}
                  lockIdentity={
                    (singleMemberMode || lockExistingMemberIdentity) &&
                    Boolean(member.originalName?.trim())
                  }
                  identityLockReason={identityLockReason}
                  modelLockReason={modelLockReason}
                  warningText={memberWarningById?.[member.id] ?? null}
                  errorText={memberErrorById?.[member.id] ?? null}
                  infoText={memberInfoById?.[member.id] ?? null}
                  disableGeminiOption={disableGeminiOption}
                  modelIssueText={memberModelIssueById?.[member.id] ?? null}
                  modelAdvisoryReasonByProvider={modelAdvisoryReasonByProvider}
                  modelIssueReasonByProvider={modelIssueReasonByProvider}
                  modelUnavailableReasonByProvider={modelUnavailableReasonByProvider}
                  onOpenCodeProviderScopedStatusChange={onOpenCodeProviderScopedStatusChange}
                  onOpenProviderSettings={onOpenProviderSettings}
                  onManageProviders={onManageProviders}
                  providerReadyById={providerReadyById}
                  layoutVariant={layoutVariant}
                />
              ))}
              {softDeleteMembers && removedMembers.length > 0 ? (
                <div className="pt-2">
                  <div className="mb-2 text-[10px] text-[var(--color-text-muted)]">
                    {t('members.editor.removedCount', { count: removedMembers.length })}
                  </div>
                  <div className="space-y-2">
                    {removedMembers.map((member, index) => (
                      <MemberDraftRow
                        runtimeSelectionUnresolved={runtimeSelectionUnresolved}
                        key={member.id}
                        member={member}
                        index={activeMembers.length + index}
                        avatarSrc={getParticipantAvatarUrlByIndex(activeMembers.length + index + 1)}
                        resolvedColor={memberColorMap.get(member.id)}
                        nameError={null}
                        onNameChange={updateMemberName}
                        onRoleChange={updateMemberRole}
                        onCustomRoleChange={updateMemberCustomRole}
                        onRemove={removeMember}
                        onRestore={restoreMember}
                        showWorkflow={showWorkflow}
                        onWorkflowChange={showWorkflow ? updateMemberWorkflow : undefined}
                        onWorkflowChipsChange={showWorkflow ? updateMemberWorkflowChips : undefined}
                        onProviderChange={updateMemberProvider}
                        onRuntimeSelectionChange={updateMemberProvider}
                        onModelChange={updateMemberModel}
                        onEffortChange={updateMemberEffort}
                        onLimitContextChange={onLimitContextChange}
                        showWorktreeIsolationControls={showWorktreeIsolationControls}
                        onWorktreeIsolationChange={updateMemberIsolation}
                        onMcpPolicyChange={updateMemberMcpPolicy}
                        agentTeamsMcpLocked={agentTeamsMcpLockedForAll}
                        inheritedProviderId={inheritedProviderId}
                        inheritedModel={inheritedModel}
                        inheritedEffort={inheritedEffort}
                        limitContext={limitContext}
                        forceInheritedModelSettings={forceInheritedModelSettings}
                        draftKeyPrefix={draftKeyPrefix}
                        projectPath={projectPath}
                        mentionSuggestions={mentionSuggestions}
                        taskSuggestions={taskSuggestions}
                        teamSuggestions={teamSuggestions}
                        onWorkflowSuggestionsNeeded={onWorkflowSuggestionsNeeded}
                        lockProviderModel
                        modelLockReason={t('members.editor.removedModelLockReason')}
                        isRemoved
                        warningText={null}
                        disableGeminiOption={disableGeminiOption}
                        modelIssueText={null}
                        layoutVariant={layoutVariant}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
          {hasDuplicates ? (
            <p className="text-[11px]" style={{ color: 'var(--field-error-text)' }}>
              {t('members.editor.memberNamesUnique')}
            </p>
          ) : fieldError ? (
            <p
              className="text-[11px]"
              style={{ color: 'var(--field-error-text)' }}
              data-host-code={fieldErrorRefusal?.code}
              data-host-outcome={fieldErrorRefusal?.outcome}
            >
              {fieldError}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
};

export type { MemberDraft } from './membersEditorTypes';
export {
  buildMemberDraftColorMap,
  buildMemberDraftSuggestions,
  buildMembersFromDrafts,
  clearMemberModelOverrides,
  createMemberDraft,
  createMemberDraftsFromInputs,
  filterEditableMemberInputs,
  getMemberDraftRole,
  normalizeLeadProviderForMode,
  normalizeMemberDraftForProviderMode,
  normalizeProviderForMode,
  validateMemberNameInline,
} from './membersEditorUtils';
