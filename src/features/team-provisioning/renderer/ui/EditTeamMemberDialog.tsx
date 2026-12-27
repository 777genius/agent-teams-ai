import { useEffect, useMemo, useState } from 'react';

import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { HostTeamOperationError } from '@features/agent-backend/renderer';
import { useAppTranslation } from '@features/localization/renderer';
import { ProjectContextRecoveryNotice } from '@renderer/components/team/definitionEdit/ProjectContextRecoveryNotice';
import { describeHostTeamOperationError } from '@renderer/components/team/dialogs/hostTeamOperationErrorMessage';
import { formatTeamModelSummary } from '@renderer/components/team/dialogs/teamModelSummary';
import {
  createMemberDraftsFromInputs,
  MembersEditorSection,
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
import { isForbiddenTeamRole } from '@renderer/constants/teamRoles';
import { migrateProviderBackendId } from '@shared/utils/providerBackend';

import { useSavedLaunchSettings } from '../hooks/useSavedLaunchSettings';
import { useUpdateMemberSettings } from '../hooks/useUpdateMemberSettings';
import {
  deriveMemberSettingsSaveImpact,
  draftToEditableSettings,
  fingerprintResolvedMember,
  hasEditableMemberSettingsValueChanges,
} from '../utils/memberSettingsPresentation';
import { MEMBER_SETTINGS_REFUSAL_KEYS } from '../utils/memberSettingsRefusal';

import type { MemberSettingsRelaunchDraft } from '../utils/memberSettingsRelaunch';
import type { MemberDraft } from '@renderer/components/team/members/MembersEditorSection';
import type {
  EffortLevel,
  ResolvedTeamMember,
  TeamFastMode,
  TeamProviderBackendId,
  TeamProviderId,
} from '@shared/types';

export interface EditTeamMemberDialogProps {
  open: boolean;
  teamName: string;
  member: ResolvedTeamMember;
  isTeamAlive: boolean;
  isTeamProvisioning: boolean;
  projectDefinition?: boolean;
  isMixedTeam: boolean;
  leadProviderId?: TeamProviderId;
  leadProviderBackendId?: TeamProviderBackendId;
  leadModel?: string;
  leadEffort?: EffortLevel;
  leadFastMode?: TeamFastMode;
  projectPath?: string | null;
  targetAvailable?: boolean;
  isLead?: boolean;
  onClose: () => void;
  onRefresh: (settings?: {
    model: string | null;
    effort: EffortLevel | null;
  }) => Promise<void> | void;
  onRelaunchRequired: (draft: MemberSettingsRelaunchDraft) => void;
}

function createDraft(member: ResolvedTeamMember, isLead: boolean): MemberDraft {
  const configured = member.configuredRuntimeSettings;
  const savedModel = configured ? configured.model : member.model;
  const draft = createMemberDraftsFromInputs([
    {
      ...member,
      providerId: configured?.providerId ?? (isLead || !configured ? member.providerId : undefined),
      providerBackendId:
        configured?.providerBackendId ??
        (isLead || !configured ? member.providerBackendId : undefined),
      model: savedModel,
      effort: configured ? configured.effort : member.effort,
      fastMode: configured ? configured.fastMode : member.selectedFastMode,
    },
  ])[0];
  // Existing settings must survive draft creation even if today's catalog rejects the model.
  return { ...draft, model: savedModel ?? '' };
}

export const EditTeamMemberDialog = ({
  open,
  teamName,
  member,
  isTeamAlive,
  isTeamProvisioning,
  projectDefinition = false,
  isMixedTeam,
  leadProviderId,
  leadProviderBackendId,
  leadModel,
  leadEffort,
  leadFastMode,
  projectPath,
  targetAvailable = true,
  isLead = false,
  onClose,
  onRefresh,
  onRelaunchRequired,
}: EditTeamMemberDialogProps): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  const [baseline, setBaseline] = useState(member);
  const savedLaunchSettings = useSavedLaunchSettings(teamName);
  const teamSettingsFingerprint = savedLaunchSettings.fingerprint;
  const [draft, setDraft] = useState(() => createDraft(member, isLead));
  const [error, setError] = useState<string | null>(null);
  const [projectContextRefused, setProjectContextRefused] = useState(false);
  const [acceptRefreshedTarget, setAcceptRefreshedTarget] = useState(false);
  const { saving, save, resetIdentity } = useUpdateMemberSettings();
  const incomingFingerprint = useMemo(() => fingerprintResolvedMember(member), [member]);
  const fingerprint = useMemo(() => fingerprintResolvedMember(baseline), [baseline]);
  const settings = useMemo(() => draftToEditableSettings(draft), [draft]);
  const initialSettings = useMemo(
    () => draftToEditableSettings(createDraft(baseline, isLead)),
    [baseline, isLead]
  );
  const displayedRuntime = baseline.providerId
    ? formatTeamModelSummary(baseline.providerId, baseline.model ?? '', baseline.effort)
    : null;
  const usesLeadProvider =
    !initialSettings.providerId || initialSettings.providerId === leadProviderId;
  const inheritsLeadModel = savedLaunchSettings.syncModelsWithLead !== false && usesLeadProvider;
  const savedProviderId = initialSettings.providerId ?? leadProviderId;
  const savedBackendId = migrateProviderBackendId(
    savedProviderId ?? undefined,
    initialSettings.providerBackendId ?? (usesLeadProvider ? leadProviderBackendId : undefined)
  );
  const savedModel = initialSettings.model ?? (inheritsLeadModel ? leadModel : undefined);
  const savedEffort =
    initialSettings.effort ??
    (inheritsLeadModel && !initialSettings.model ? leadEffort : undefined);
  const savedFastMode = initialSettings.fastMode ?? (usesLeadProvider ? leadFastMode : undefined);
  const displayedRuntimeDiffers =
    !isLead &&
    !!baseline.providerId &&
    savedLaunchSettings.syncModelsWithLead !== null &&
    (baseline.providerId !== savedProviderId ||
      (baseline.providerBackendId ?? null) !== (savedBackendId ?? null) ||
      (!!savedModel?.trim() && (baseline.model ?? '') !== savedModel) ||
      (baseline.effort ?? null) !== (savedEffort ?? null) ||
      (baseline.selectedFastMode ?? null) !== (savedFastMode ?? null));
  const isHostTeam = isHostTeamSelectionKey(teamName);
  const impact = deriveMemberSettingsSaveImpact({
    member: baseline,
    proposedProviderId: settings.providerId,
    proposedModel: settings.model,
    isTeamAlive,
    leadProviderId,
    isMixedTeam,
    isHostTeam,
  });
  const hasChanges = hasEditableMemberSettingsValueChanges(initialSettings, settings);
  const hasInvalidRole = !isLead && settings.role ? isForbiddenTeamRole(settings.role) : false;
  const relaunchWarning = isHostTeam
    ? t(isLead ? 'editTeam.leadTeamRelaunchWarning' : 'editTeam.memberTeamRelaunchWarning')
    : t('editTeam.notices.unsupportedMixedPrimaryMutation', { names: baseline.name });
  const restartWarning = isLead
    ? t('editTeam.leadRestartWarning')
    : t('editTeam.memberRestartWarning');
  const saveWarning = impact === 'relaunch' ? relaunchWarning : restartWarning;
  // One notice: the current task, when there is one, only prefixes the same text.
  const taskPrefix =
    isTeamAlive && member.currentTaskId
      ? `${t('detail.actions.task')}: ${member.currentTaskId}. `
      : '';
  const warningText = impact !== 'offline' || taskPrefix ? `${taskPrefix}${saveWarning}` : null;

  useEffect(() => {
    if (acceptRefreshedTarget && !saving) {
      setBaseline(member);
      setDraft(createDraft(member, isLead));
      setAcceptRefreshedTarget(false);
    }
  }, [acceptRefreshedTarget, incomingFingerprint, isLead, member, saving]);

  const close = (): void => {
    if (saving) return;
    resetIdentity();
    setError(null);
    setProjectContextRefused(false);
    onClose();
  };

  const handleSave = async (): Promise<void> => {
    setProjectContextRefused(false);
    if (!targetAvailable) return;
    if (incomingFingerprint !== fingerprint) {
      setError(t('editTeam.errors.settingsChanged'));
      return;
    }
    setError(null);
    if (impact === 'relaunch') {
      if (!teamSettingsFingerprint) {
        setError(t('editTeam.errors.settingsChanged'));
        return;
      }
      resetIdentity();
      onRelaunchRequired({
        teamName,
        memberName: baseline.name,
        targetKind: isLead ? 'lead' : 'member',
        expectedFingerprint: fingerprint,
        expectedTeamSettingsFingerprint: teamSettingsFingerprint,
        settings,
      });
      return;
    }
    let result: Awaited<ReturnType<typeof save>>;
    try {
      result = await save({
        teamName,
        memberName: baseline.name,
        expectedFingerprint: fingerprint,
        ...(isLead
          ? { targetKind: 'lead', leadRuntime: { model: settings.model, effort: settings.effort } }
          : { targetKind: 'member', settings }),
      });
    } catch (saveError) {
      try {
        await onRefresh();
      } catch {
        // Preserve the mutation failure while still attempting current-truth refresh.
      }
      // A definite refusal is over: the same edit later is a new command against the current team.
      if (saveError instanceof HostTeamOperationError && saveError.outcome === 'rejected')
        resetIdentity();
      setError(describeHostTeamOperationError(t, saveError) ?? t('editTeam.errors.saveFailed'));
      return;
    }
    setProjectContextRefused(
      (result.outcome === 'refused' && result.reason === 'project_unreconciled') ||
        (projectDefinition &&
          result.outcome === 'completed' &&
          result.effect === 'recovery_required')
    );
    const committedLeadRuntime =
      isLead &&
      result.outcome === 'completed' &&
      (result.effect === 'lead_restart_started' || result.effect === 'persisted_only')
        ? { model: settings.model, effort: settings.effort }
        : undefined;
    try {
      await onRefresh(committedLeadRuntime);
    } catch (refreshError) {
      const message = refreshError instanceof Error ? refreshError.message : String(refreshError);
      const persistenceCompleted =
        result.outcome === 'completed' &&
        (result.effect === 'persisted_only' ||
          result.effect === 'member_restart_started' ||
          result.effect === 'lead_restart_started' ||
          result.effect === 'opencode_lane_restart_started');
      setError(
        persistenceCompleted
          ? t('editTeam.errors.changesSavedRefreshFailed', { message })
          : t('editTeam.errors.saveFailed')
      );
      return;
    }
    if (result.outcome === 'busy') {
      resetIdentity();
      setError(t('editTeam.errors.saveFailed'));
      return;
    }
    if (result.outcome === 'refused') {
      // Nothing was written; the main process said why with a code.
      resetIdentity();
      setError(t(MEMBER_SETTINGS_REFUSAL_KEYS[result.reason]));
      return;
    }
    if (result.outcome === 'target_conflict') {
      resetIdentity();
      setAcceptRefreshedTarget(true);
      setError(t('editTeam.errors.settingsChanged'));
      return;
    }
    if (result.effect === 'team_relaunch_required') {
      if (!teamSettingsFingerprint) {
        setError(t('editTeam.errors.settingsChanged'));
        return;
      }
      resetIdentity();
      onRelaunchRequired({
        teamName,
        memberName: baseline.name,
        targetKind: isLead ? 'lead' : 'member',
        expectedFingerprint: fingerprint,
        expectedTeamSettingsFingerprint: teamSettingsFingerprint,
        settings,
      });
      return;
    }
    if (result.effect === 'recovery_required') {
      setError(
        t(
          projectDefinition
            ? 'detail.tooltips.editUnavailableRunningProject'
            : 'editTeam.errors.saveFailed'
        )
      );
      return;
    }
    if (result.effect === 'lead_restart_rolled_back') {
      resetIdentity();
      setError(t('editTeam.hostErrors.leadRestartRolledBack'));
      return;
    }
    resetIdentity();
    close();
  };

  const restartLabel = `${t('editTeam.actions.save')} + ${t('members.detail.restart')}`;
  const laneRestartLabel = `${restartLabel} (${t('liveRuntimeStatus.lane', { lane: baseline.laneId ?? 'OpenCode' })})`;
  const saveLabel =
    impact === 'offline'
      ? t('editTeam.actions.save')
      : impact === 'opencode_restart'
        ? laneRestartLabel
        : impact === 'relaunch'
          ? t('activity.actions.restartTeam')
          : restartLabel;

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && close()}>
      <DialogContent
        className="max-w-3xl"
        onEscapeKeyDown={(event) => saving && event.preventDefault()}
        onPointerDownOutside={(event) => saving && event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{`${t('toolApproval.settings')}: ${baseline.name}`}</DialogTitle>
          <DialogDescription>{baseline.role?.trim() || t('memberDraft.noRole')}</DialogDescription>
        </DialogHeader>
        {displayedRuntimeDiffers && displayedRuntime ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-600/25 bg-sky-500/10 px-3 py-2 text-xs text-sky-800 dark:border-sky-400/25 dark:text-sky-100">
            <span>{t('editTeam.displayedRuntimeHint', { runtime: displayedRuntime })}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={saving || isTeamProvisioning || !targetAvailable}
              onClick={() =>
                setDraft({
                  ...draft,
                  providerId: baseline.providerId,
                  providerBackendId: baseline.providerBackendId,
                  model: baseline.model ?? '',
                  effort: baseline.effort,
                  fastMode: baseline.selectedFastMode,
                })
              }
            >
              {t('editTeam.useDisplayedRuntime')}
            </Button>
          </div>
        ) : null}
        <MembersEditorSection
          members={[draft]}
          onChange={(members) => members[0] && setDraft(members[0])}
          preserveSelectedModel
          singleMemberMode
          showWorkflow={!isLead}
          showJsonEditor={false}
          showWorktreeIsolationControls={!isLead}
          lockExistingMemberIdentity
          identityLockReason={t('editTeam.notices.liveRenameBlocked')}
          leadRuntimeSettingsOnly={isLead}
          draftKeyPrefix={`editMember:${teamName}:${member.name}`}
          projectPath={projectPath}
          defaultProviderId={leadProviderId}
          inheritedProviderId={leadProviderId}
          inheritedModel={leadModel}
          inheritedEffort={leadEffort}
        />
        {warningText ? <p className="text-xs text-amber-300">{warningText}</p> : null}
        {error || !targetAvailable ? (
          <p role="alert" className="text-xs text-red-300">
            {error ?? t('editTeam.errors.settingsChanged')}
          </p>
        ) : null}
        {projectContextRefused && projectDefinition && (
          <ProjectContextRecoveryNotice teamName={teamName} onNavigate={onClose} />
        )}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={close}>
            {t('editTeam.actions.cancel')}
          </Button>
          <Button
            disabled={
              saving ||
              isTeamProvisioning ||
              !targetAvailable ||
              !hasChanges ||
              hasInvalidRole ||
              (impact === 'relaunch' && !teamSettingsFingerprint)
            }
            onClick={() => void handleSave()}
          >
            {saveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
