import { useEffect, useMemo, useRef, useState } from 'react';

import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { useGatewayMemberBindings } from '@features/gateway-provider/renderer';
import { useAppTranslation } from '@features/localization/renderer';
import { api } from '@renderer/api';
import { isProjectContextRecoveryError } from '@renderer/components/team/definitionEdit/projectContextRecoveryError';
import { ProjectContextRecoveryNotice } from '@renderer/components/team/definitionEdit/ProjectContextRecoveryNotice';
import { MemberDraftRow } from '@renderer/components/team/members/MemberDraftRow';
import {
  buildMembersFromDrafts,
  createMemberDraft,
  createMemberDraftsFromInputs,
  filterEditableMemberInputs,
  MembersEditorSection,
  validateMemberNameInline,
} from '@renderer/components/team/members/MembersEditorSection';
import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import { getTeamColorSet, getThemedBadge } from '@renderer/constants/teamColors';
import { useFileListCacheWarmer } from '@renderer/hooks/useFileListCacheWarmer';
import { useOpenCodePassiveStatusPrefetch } from '@renderer/hooks/useOpenCodePassiveStatusPrefetch';
import { useTheme } from '@renderer/hooks/useTheme';
import { cn } from '@renderer/lib/utils';
import { isGeminiUiFrozen } from '@renderer/utils/geminiUiFreeze';
import { isImeComposing } from '@renderer/utils/imeComposition';
import {
  agentAvatarUrl,
  buildMemberColorMap,
  displayMemberName,
} from '@renderer/utils/memberHelpers';
import { MAX_TEAM_DEFINITION_TEXT_LENGTH } from '@shared/constants/teamLimits';
import { Loader2 } from 'lucide-react';

import { createEditTeamHostSubmission } from './editTeamHostSubmission';
import {
  applyRemovedMembersToSnapshot,
  buildEditTeamMemberRosterSnapshot,
  buildEditTeamSourceSnapshot,
  buildEditTeamSubmittedSourceSnapshot,
  getEditTeamConfiguredMember,
  getLiveRosterIdentityChanges,
  getMembersRequiringRuntimeRestart,
} from './editTeamRuntimeChanges';
import { getInvalidMemberNamesError } from './editTeamValidation';

import type { ResolvedTeamMember } from '@shared/types';

const TEAM_COLOR_NAMES = [
  'blue',
  'green',
  'red',
  'yellow',
  'purple',
  'cyan',
  'orange',
  'pink',
] as const;

interface EditTeamDialogProps {
  open: boolean;
  teamName: string;
  currentName: string;
  currentDescription: string;
  currentColor: string;
  /**
   * Saved lead instructions. Only a team whose definition holds them (a team
   * with separate history per project) passes it; without it the field is hidden.
   */
  currentLeadPrompt?: string;
  currentMembers: ResolvedTeamMember[];
  leadMember?: ResolvedTeamMember | null;
  resolvedMemberColorMap?: ReadonlyMap<string, string>;
  isTeamAlive?: boolean;
  isTeamProvisioning?: boolean;
  projectPath?: string | null;
  onClose: () => void;
  onChangeLeadRuntime: () => void;
  onSaved: () => Promise<void> | void;
}

function membersToDrafts(members: ResolvedTeamMember[]) {
  return createMemberDraftsFromInputs(
    filterEditableMemberInputs(members).map(getEditTeamConfiguredMember)
  );
}

function deriveTeammateWorktreeDefault(members: readonly ResolvedTeamMember[]): boolean {
  const activeTeammates = filterEditableMemberInputs(members).filter((member) => !member.removedAt);
  return (
    activeTeammates.length > 0 && activeTeammates.every((member) => member.isolation === 'worktree')
  );
}

function useEditTeamErrorReset(
  setError: (value: string | null) => void,
  setSaveOutcomeError: (value: string | null) => void,
  setProjectContextRefused: (value: boolean) => void
): () => void {
  return () => {
    setError(null);
    setSaveOutcomeError(null);
    setProjectContextRefused(false);
  };
}

export const EditTeamDialog = ({
  open,
  teamName,
  currentName,
  currentDescription,
  currentColor,
  currentLeadPrompt,
  currentMembers,
  leadMember = null,
  resolvedMemberColorMap,
  isTeamAlive = false,
  isTeamProvisioning = false,
  projectPath,
  onClose,
  onChangeLeadRuntime,
  onSaved,
}: EditTeamDialogProps): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  const { isLight } = useTheme();
  const [name, setName] = useState(currentName);
  const [description, setDescription] = useState(currentDescription);
  const [color, setColor] = useState(currentColor);
  const [leadPrompt, setLeadPrompt] = useState(currentLeadPrompt ?? '');
  const [members, setMembers] = useState(() => membersToDrafts(currentMembers));
  const [teammateWorktreeDefault, setTeammateWorktreeDefault] = useState(() =>
    deriveTeammateWorktreeDefault(currentMembers)
  );
  const gatewayBindings = useGatewayMemberBindings(open ? teamName : undefined, {
    memberNames: members.filter((member) => !member.removedAt).map((member) => member.name),
    mode: 'roster',
  });
  const [saving, setSaving] = useState(false);
  const [pendingSave, setPendingSave] = useState<{
    phase: 'funding' | 'refresh';
    rosterChanged: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveOutcomeError, setSaveOutcomeError] = useState<string | null>(null);
  const [projectContextRefused, setProjectContextRefused] = useState(false);
  const wasOpenRef = useRef(false);
  const initializedTeamNameRef = useRef<string | null>(null);
  const baselineSourceSnapshotRef = useRef<string | null>(null);
  const pendingCommittedSourceSnapshotRef = useRef<string | null>(null);
  const hostSubmissionRef = useRef<ReturnType<typeof createEditTeamHostSubmission> | null>(null);
  const dialogActiveRef = useRef(false);
  useEffect(() => {
    dialogActiveRef.current = true;
    return () => {
      dialogActiveRef.current = false;
    };
  }, []);

  useFileListCacheWarmer(projectPath ?? null);
  useOpenCodePassiveStatusPrefetch({
    enabled: open && Boolean(projectPath?.trim()),
    projectPath,
  });
  const clearTransientErrors = useEditTeamErrorReset(
    setError,
    setSaveOutcomeError,
    setProjectContextRefused
  );
  const effectiveResolvedMemberColorMap = useMemo(
    () => resolvedMemberColorMap ?? buildMemberColorMap(currentMembers),
    [currentMembers, resolvedMemberColorMap]
  );
  const leadDraft = useMemo(() => {
    if (!leadMember) return null;
    return createMemberDraft({
      id: `lead:${leadMember.name}`,
      name: displayMemberName(leadMember.name),
      originalName: leadMember.name,
      roleSelection: '',
      customRole: t('editTeam.teamLead.role'),
      workflow: leadMember.workflow,
      providerId: leadMember.providerId,
      model: leadMember.model ?? '',
      effort: leadMember.effort,
    });
  }, [leadMember, t]);

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    if (open) {
      const shouldInitialize = !wasOpen || initializedTeamNameRef.current !== teamName;
      if (shouldInitialize) {
        const submission: ReturnType<typeof createEditTeamHostSubmission> | null =
          isHostTeamSelectionKey(teamName)
            ? createEditTeamHostSubmission({
                teams: api.teams,
                teamName,
                baseline: {
                  name: currentName,
                  description: currentDescription,
                  color: currentColor,
                  prompt: currentLeadPrompt,
                  members: currentMembers,
                },
                isCurrent: () =>
                  dialogActiveRef.current && hostSubmissionRef.current === submission,
              })
            : null;
        hostSubmissionRef.current = submission;
        setName(currentName);
        setDescription(currentDescription);
        setColor(currentColor);
        setLeadPrompt(currentLeadPrompt ?? '');
        setMembers(membersToDrafts(currentMembers));
        setTeammateWorktreeDefault(deriveTeammateWorktreeDefault(currentMembers));
        setError(null);
        setSaveOutcomeError(null);
        setProjectContextRefused(false);
        setPendingSave(null);
        setSaving(false);
        initializedTeamNameRef.current = teamName;
        baselineSourceSnapshotRef.current = buildEditTeamSourceSnapshot({
          name: currentName,
          description: currentDescription,
          color: currentColor,
          members: currentMembers,
        });
        pendingCommittedSourceSnapshotRef.current = null;
      } else if (pendingCommittedSourceSnapshotRef.current !== null) {
        const latestSourceSnapshot = buildEditTeamSourceSnapshot({
          name: currentName,
          description: currentDescription,
          color: currentColor,
          members: currentMembers,
        });
        if (latestSourceSnapshot === pendingCommittedSourceSnapshotRef.current) {
          baselineSourceSnapshotRef.current = latestSourceSnapshot;
          pendingCommittedSourceSnapshotRef.current = null;
        }
      }
    } else if (wasOpen) {
      hostSubmissionRef.current = null;
      setPendingSave(null);
      initializedTeamNameRef.current = null;
      baselineSourceSnapshotRef.current = null;
      pendingCommittedSourceSnapshotRef.current = null;
    }
    wasOpenRef.current = open;
  }, [
    open,
    teamName,
    currentName,
    currentDescription,
    currentColor,
    currentLeadPrompt,
    currentMembers,
  ]);

  const leadPromptChanged =
    currentLeadPrompt !== undefined && leadPrompt.trim() !== currentLeadPrompt.trim();
  const builtMembers = useMemo(
    () => buildMembersFromDrafts(members, { gatewayBindings }),
    [members, gatewayBindings]
  );
  const invalidMemberNamesError = useMemo(
    () =>
      getInvalidMemberNamesError(members, {
        empty: t('editTeam.errors.memberNameEmpty'),
        invalid: t('editTeam.errors.memberNameInvalid'),
        reserved: (memberName) => t('editTeam.errors.memberNameReserved', { name: memberName }),
        numericSuffix: (memberName, base) =>
          t('editTeam.errors.memberNameNumericSuffix', { name: memberName, base }),
      }),
    [members, t]
  );
  const hasDuplicateMembers = useMemo(() => {
    const names = members
      .filter((member) => !member.removedAt)
      .map((member) => member.name.trim().toLowerCase())
      .filter(Boolean);
    return new Set(names).size !== names.length;
  }, [members]);
  const membersToRestart = useMemo(
    () =>
      isTeamAlive
        ? getMembersRequiringRuntimeRestart({
            previousMembers: currentMembers,
            nextMembers: builtMembers,
          })
        : [],
    [builtMembers, currentMembers, isTeamAlive]
  );
  const builtMembersByName = useMemo(
    () =>
      new Map(builtMembers.map((member) => [member.name.trim().toLowerCase(), member] as const)),
    [builtMembers]
  );
  const currentMemberRosterSnapshot = useMemo(
    () => buildEditTeamMemberRosterSnapshot(currentMembers),
    [currentMembers]
  );
  const nextMemberRosterSnapshot = useMemo(
    () => buildEditTeamMemberRosterSnapshot(builtMembers),
    [builtMembers]
  );
  const hasMemberRosterChanges = currentMemberRosterSnapshot !== nextMemberRosterSnapshot;
  const currentMembersByName = useMemo(
    () =>
      new Map(currentMembers.map((member) => [member.name.trim().toLowerCase(), member] as const)),
    [currentMembers]
  );
  const isLiveMixedOpenCodeSideLaneTeam = useMemo(
    () =>
      isTeamAlive &&
      leadMember?.providerId !== 'opencode' &&
      currentMembers.some((member) => !member.removedAt && member.providerId === 'opencode'),
    [currentMembers, isTeamAlive, leadMember?.providerId]
  );
  const liveRuntimeRefreshMemberNames = useMemo(
    () =>
      Array.from(new Set(membersToRestart.map((memberName) => memberName.trim()).filter(Boolean))),
    [membersToRestart]
  );
  const liveIdentityChanges = useMemo(
    () =>
      isTeamAlive
        ? getLiveRosterIdentityChanges({
            previousMembers: currentMembers,
            nextDrafts: members,
          })
        : { renamed: [], removed: [] },
    [currentMembers, isTeamAlive, members]
  );
  const hasBlockedLiveIdentityChanges = liveIdentityChanges.renamed.length > 0;
  const liveRemovedExistingMembers = useMemo(
    () => (isTeamAlive ? liveIdentityChanges.removed : []),
    [isTeamAlive, liveIdentityChanges.removed]
  );
  const unsupportedLiveMixedPrimaryRuntimeChangeNames = useMemo(() => {
    if (!isLiveMixedOpenCodeSideLaneTeam) {
      return [];
    }
    return membersToRestart.filter((memberName) => {
      const nextMember = builtMembersByName.get(memberName.trim().toLowerCase());
      return nextMember?.providerId !== 'opencode';
    });
  }, [builtMembersByName, isLiveMixedOpenCodeSideLaneTeam, membersToRestart]);
  const unsupportedLiveMixedPrimaryRemovalNames = useMemo(() => {
    if (!isLiveMixedOpenCodeSideLaneTeam) {
      return [];
    }
    return liveRemovedExistingMembers.filter((memberName) => {
      const currentMember = currentMembersByName.get(memberName.trim().toLowerCase());
      return currentMember?.providerId !== 'opencode';
    });
  }, [currentMembersByName, isLiveMixedOpenCodeSideLaneTeam, liveRemovedExistingMembers]);
  const unsupportedLiveMixedPrimaryMutationNames = useMemo(
    () =>
      Array.from(
        new Set([
          ...unsupportedLiveMixedPrimaryRuntimeChangeNames,
          ...unsupportedLiveMixedPrimaryRemovalNames,
        ])
      ),
    [unsupportedLiveMixedPrimaryRemovalNames, unsupportedLiveMixedPrimaryRuntimeChangeNames]
  );
  const hasNewLiveTeammates = useMemo(
    () =>
      isTeamAlive && members.some((member) => !member.removedAt && !member.originalName?.trim()),
    [isTeamAlive, members]
  );
  const memberWarningById = useMemo(() => {
    const restartNames = new Set(
      liveRuntimeRefreshMemberNames.map((memberName) => memberName.trim().toLowerCase())
    );
    if (restartNames.size === 0) {
      return undefined;
    }
    return Object.fromEntries(
      members.map((member) => [
        member.id,
        restartNames.has(member.name.trim().toLowerCase())
          ? t('editTeam.memberRestartWarning')
          : null,
      ])
    );
  }, [liveRuntimeRefreshMemberNames, members, t]);

  const handleSave = (): void => {
    if (saving || gatewayBindings.pending) return;
    setProjectContextRefused(false);
    if (!pendingSave) {
      if (!name.trim()) {
        setError(t('editTeam.errors.teamNameEmpty'));
        return;
      }
      if (invalidMemberNamesError) {
        setError(invalidMemberNamesError);
        return;
      }
      if (hasDuplicateMembers) {
        setError(t('editTeam.errors.memberNamesUnique'));
        return;
      }
      const latestSourceSnapshot = buildEditTeamSourceSnapshot({
        name: currentName,
        description: currentDescription,
        color: currentColor,
        members: currentMembers,
      });
      const allowedSourceSnapshots = new Set(
        [baselineSourceSnapshotRef.current, pendingCommittedSourceSnapshotRef.current].filter(
          (value): value is string => value !== null
        )
      );
      if (allowedSourceSnapshots.size > 0 && !allowedSourceSnapshots.has(latestSourceSnapshot)) {
        setError(t('editTeam.errors.settingsChanged'));
        return;
      }
      if (hasBlockedLiveIdentityChanges) {
        setError(
          t('editTeam.errors.liveRenameBlocked', {
            names: liveIdentityChanges.renamed.join(', '),
          })
        );
        return;
      }
      if (isTeamProvisioning) {
        setError(t('editTeam.errors.provisioning'));
        return;
      }
      if (hasNewLiveTeammates) {
        setError(t('editTeam.errors.newLiveTeammates'));
        return;
      }
      if (unsupportedLiveMixedPrimaryMutationNames.length > 0) {
        setError(
          t('editTeam.errors.unsupportedMixedPrimaryMutation', {
            names: unsupportedLiveMixedPrimaryMutationNames.join(', '),
          })
        );
        return;
      }
    }
    setSaving(true);
    setError(null);
    setSaveOutcomeError(null);
    const submission = isHostTeamSelectionKey(teamName) ? hostSubmissionRef.current : null;
    const ownsDialog = () =>
      !submission || (dialogActiveRef.current && hostSubmissionRef.current === submission);
    const completeSave = async (): Promise<void> => {
      let configSaved = false;
      let membersSaved = pendingSave?.rosterChanged ?? false;
      let committed = pendingSave !== null;
      let committedMembersForSnapshot: ResolvedTeamMember[] = currentMembers;
      try {
        if (isHostTeamSelectionKey(teamName) && !submission)
          throw new Error('Saved team configuration unavailable.');
        submission?.assertCurrent();
        if (pendingSave?.phase !== 'refresh') {
          // Retain the accepted write checkpoint if its final funding reconciliation fails.
          await gatewayBindings.run(async () => {
            if (committed) return;
            if (submission) {
              const prompt = currentLeadPrompt !== undefined ? leadPrompt.trim() : undefined;
              await submission.submit({ name, description, color, members: builtMembers, prompt });
              configSaved = true;
              membersSaved = true;
            } else {
              await api.teams.updateConfig(teamName, {
                name: name.trim(),
                description: description.trim(),
                color,
                // Only a changed prompt is written, so a prompt edited elsewhere is never overwritten.
                ...(leadPromptChanged ? { prompt: leadPrompt.trim() } : {}),
              });
              configSaved = true;
              if (hasMemberRosterChanges) {
                for (const removedMemberName of liveRemovedExistingMembers) {
                  await api.teams.removeMember(teamName, removedMemberName);
                  committedMembersForSnapshot = applyRemovedMembersToSnapshot(
                    committedMembersForSnapshot,
                    [removedMemberName]
                  );
                }
                await api.teams.replaceMembers(teamName, { members: builtMembers });
                membersSaved = true;
              }
            }
            pendingCommittedSourceSnapshotRef.current = buildEditTeamSubmittedSourceSnapshot({
              name,
              description,
              color,
              members: builtMembers,
            });
            committed = true;
            setPendingSave({ phase: 'funding', rosterChanged: membersSaved });
          });
          submission?.assertCurrent();
          setPendingSave({ phase: 'refresh', rosterChanged: membersSaved });
        }
        await Promise.resolve(onSaved());
        submission?.assertCurrent();
        onClose();
      } catch (e) {
        if (!ownsDialog()) return;
        setProjectContextRefused(isProjectContextRecoveryError(e));
        const message = e instanceof Error ? e.message : t('editTeam.errors.saveFailed');
        if (committed) {
          setSaveOutcomeError(
            t(
              membersSaved
                ? 'editTeam.errors.changesSavedRefreshFailed'
                : 'editTeam.errors.settingsSavedRefreshFailed',
              { message }
            )
          );
        } else if (configSaved) {
          pendingCommittedSourceSnapshotRef.current = buildEditTeamSourceSnapshot({
            name: name.trim(),
            description: description.trim(),
            color: color.trim(),
            members: committedMembersForSnapshot,
          });
          let refreshErrorDetail: string | null = null;
          try {
            await Promise.resolve(onSaved());
          } catch (refreshError) {
            refreshErrorDetail =
              refreshError instanceof Error ? refreshError.message : String(refreshError);
          }
          setSaveOutcomeError(
            refreshErrorDetail
              ? t('editTeam.errors.settingsSavedMembersAndRefreshFailed', {
                  message,
                  refreshError: refreshErrorDetail,
                })
              : t('editTeam.errors.settingsSavedMembersFailed', { message })
          );
        } else {
          setError(message);
        }
      } finally {
        if (ownsDialog()) setSaving(false);
      }
    };
    void completeSave();
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('editTeam.title')}</DialogTitle>
          <DialogDescription>{t('editTeam.description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3" inert={saving || pendingSave !== null}>
          <div>
            <label htmlFor="edit-team-name" className="mb-1 block text-xs font-medium text-text">
              {t('editTeam.fields.name')}
            </label>
            <input
              id="edit-team-name"
              type="text"
              value={name}
              onChange={(e) => {
                clearTransientErrors();
                setName(e.target.value);
              }}
              onKeyDown={(e) => {
                if (!isImeComposing(e) && e.key === 'Enter' && !saving && name.trim()) handleSave();
              }}
              className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-form-control-bg)] px-3 py-1.5 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-border-emphasis)]"
              placeholder={t('editTeam.placeholders.teamName')}
            />
          </div>
          <div>
            <label
              htmlFor="edit-team-description"
              className="mb-1 block text-xs font-medium text-text"
            >
              {t('editTeam.fields.description')}
            </label>
            <textarea
              id="edit-team-description"
              value={description}
              onChange={(e) => {
                clearTransientErrors();
                setDescription(e.target.value);
              }}
              rows={3}
              className="w-full resize-none rounded-md border border-[var(--color-border)] bg-[var(--color-form-control-bg)] px-3 py-1.5 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-border-emphasis)]"
              placeholder={t('editTeam.placeholders.description')}
            />
          </div>
          {currentLeadPrompt !== undefined ? (
            <div>
              <label
                htmlFor="edit-team-lead-prompt"
                className="mb-1 block text-xs font-medium text-text"
              >
                {t('editTeam.fields.leadPrompt')}
              </label>
              <textarea
                id="edit-team-lead-prompt"
                value={leadPrompt}
                onChange={(e) => {
                  clearTransientErrors();
                  setLeadPrompt(e.target.value);
                }}
                rows={4}
                maxLength={MAX_TEAM_DEFINITION_TEXT_LENGTH}
                aria-describedby="edit-team-lead-prompt-hint"
                className="w-full resize-none rounded-md border border-[var(--color-border)] bg-[var(--color-form-control-bg)] px-3 py-1.5 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-border-emphasis)]"
                placeholder={t('editTeam.placeholders.leadPrompt')}
              />
              <p
                id="edit-team-lead-prompt-hint"
                className="mt-1 text-xs text-[var(--color-text-muted)]"
              >
                {t('editTeam.leadPromptHint')}
              </p>
            </div>
          ) : null}
          <div>
            <MembersEditorSection
              members={members}
              onChange={(nextMembers) => {
                if (saving || pendingSave) return;
                clearTransientErrors();
                setMembers(nextMembers);
              }}
              teamName={teamName}
              gatewayBindings={gatewayBindings}
              fieldError={invalidMemberNamesError ?? undefined}
              validateMemberName={validateMemberNameInline}
              showWorkflow
              showJsonEditor={!isTeamAlive}
              draftKeyPrefix={`editTeam:${teamName}`}
              projectPath={projectPath ?? null}
              headerExtra={
                leadDraft ? (
                  <div className="space-y-2">
                    <MemberDraftRow
                      gatewayBindings={gatewayBindings}
                      member={leadDraft}
                      index={0}
                      avatarSrc={agentAvatarUrl('team-lead', 32)}
                      resolvedColor={effectiveResolvedMemberColorMap.get(
                        leadDraft.originalName ?? leadDraft.name
                      )}
                      nameError={null}
                      onNameChange={() => undefined}
                      onRoleChange={() => undefined}
                      onCustomRoleChange={() => undefined}
                      onRemove={() => undefined}
                      onProviderChange={() => undefined}
                      onModelChange={() => undefined}
                      onEffortChange={() => undefined}
                      projectPath={projectPath ?? null}
                      lockProviderModel
                      lockRole
                      lockedRoleLabel={t('editTeam.teamLead.role')}
                      lockIdentity
                      hideActionButton
                      modelLockReason={t('editTeam.teamLead.modelLockReason')}
                      lockedModelAction={{
                        label: t('editTeam.teamLead.changeRuntime'),
                        description: t('editTeam.teamLead.changeRuntimeDescription'),
                        onClick: () => onChangeLeadRuntime(),
                        disabled: isTeamProvisioning,
                      }}
                    />
                    <p className="text-[11px] text-[var(--color-text-muted)]">
                      {t('editTeam.teamLead.readOnlyHint')}
                    </p>
                  </div>
                ) : null
              }
              existingMembers={currentMembers}
              existingMemberColorMap={effectiveResolvedMemberColorMap}
              showWorktreeIsolationControls
              teammateWorktreeDefault={teammateWorktreeDefault}
              onTeammateWorktreeDefaultChange={setTeammateWorktreeDefault}
              lockProviderModel={false}
              lockExistingMemberIdentity={isTeamAlive}
              identityLockReason={undefined}
              disableAddMember={isTeamAlive}
              addMemberLockReason={t('editTeam.addMemberLockReason')}
              memberWarningById={memberWarningById}
              disableGeminiOption={isGeminiUiFrozen()}
            />
          </div>
          {isTeamProvisioning ? (
            <p className="text-xs text-amber-300">{t('editTeam.notices.provisioning')}</p>
          ) : null}
          {isTeamAlive && hasNewLiveTeammates ? (
            <p className="text-xs text-red-300">{t('editTeam.notices.newLiveTeammates')}</p>
          ) : null}
          {isTeamAlive && hasBlockedLiveIdentityChanges ? (
            <p className="text-xs text-red-300">{t('editTeam.notices.liveRenameBlocked')}</p>
          ) : null}
          {unsupportedLiveMixedPrimaryMutationNames.length > 0 ? (
            <p className="text-xs text-red-300">
              {t('editTeam.notices.unsupportedMixedPrimaryMutation', {
                names: unsupportedLiveMixedPrimaryMutationNames.join(', '),
              })}
            </p>
          ) : null}
          {isTeamAlive && liveRuntimeRefreshMemberNames.length > 0 ? (
            <p className="text-xs text-amber-300">
              {liveRuntimeRefreshMemberNames.length === 1
                ? t('editTeam.notices.restartOne', {
                    names: liveRuntimeRefreshMemberNames.join(', '),
                  })
                : t('editTeam.notices.restartMany', {
                    names: liveRuntimeRefreshMemberNames.join(', '),
                  })}
            </p>
          ) : null}
          <div>
            {/* eslint-disable-next-line jsx-a11y/label-has-associated-control -- Color picker is a group of buttons, not a single input */}
            <label className="mb-1 block text-xs font-medium text-text">
              {t('editTeam.fields.colorOptional')}
            </label>
            <div className="flex flex-wrap gap-2">
              {TEAM_COLOR_NAMES.map((colorName) => {
                const colorSet = getTeamColorSet(colorName);
                const isSelected = color === colorName;
                return (
                  <button
                    key={colorName}
                    type="button"
                    className={cn(
                      'flex size-7 items-center justify-center rounded-full border-2 transition-all',
                      isSelected ? 'scale-110' : 'opacity-70 hover:opacity-100'
                    )}
                    style={{
                      backgroundColor: getThemedBadge(colorSet, isLight),
                      borderColor: isSelected ? colorSet.border : 'transparent',
                    }}
                    title={colorName}
                    onClick={() => {
                      clearTransientErrors();
                      setColor(isSelected ? '' : colorName);
                    }}
                  >
                    <span
                      className="size-3.5 rounded-full"
                      style={{ backgroundColor: colorSet.border }}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        {(error || saveOutcomeError || gatewayBindings.error) && (
          <p className="text-xs text-red-400">
            {error ?? saveOutcomeError ?? gatewayBindings.error}
          </p>
        )}

        {projectContextRefused && (
          <ProjectContextRecoveryNotice teamName={teamName} onNavigate={onClose} />
        )}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose} disabled={saving}>
            {t('editTeam.actions.cancel')}
          </Button>
          <Button
            size="sm"
            onClick={handleSave}
            disabled={
              saving ||
              gatewayBindings.pending ||
              (!pendingSave &&
                (isTeamProvisioning ||
                  !name.trim() ||
                  hasDuplicateMembers ||
                  Boolean(invalidMemberNamesError) ||
                  unsupportedLiveMixedPrimaryMutationNames.length > 0))
            }
          >
            {saving && <Loader2 size={14} className="mr-1.5 animate-spin" />}
            {t('editTeam.actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
