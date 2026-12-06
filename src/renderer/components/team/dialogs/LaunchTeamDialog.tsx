import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import {
  RetainedLegacyLaunchScope,
  useRetainedLegacyLaunch,
  useRetainedLegacyRuntimeStatus,
} from '@features/agent-backend/renderer';
import {
  reconcileAnthropicRuntimeSelections,
  resolveAnthropicFastMode,
  resolveAnthropicRuntimeSelection,
} from '@features/anthropic-runtime-profile/renderer';
import {
  isCodexAccountSnapshotPending,
  useCodexAccountSnapshot,
} from '@features/codex-account/renderer';
import {
  buildCodexFastModeArgs,
  reconcileCodexRuntimeSelections,
  resolveCodexFastMode,
  resolveCodexRuntimeSelection,
} from '@features/codex-runtime-profile/renderer';
import { useAppTranslation } from '@features/localization/renderer';
import { applyMemberSettingsRelaunch } from '@features/team-provisioning/renderer';
import {
  useWorkspaceTrustStatus,
  WorkspaceTrustLaunchControl,
} from '@features/workspace-trust/renderer';
import { api } from '@renderer/api';
import { ProviderActivityStatusStrip } from '@renderer/components/common/ProviderActivityStatusStrip';
import { SkipPermissionsCheckbox } from '@renderer/components/team/dialogs/SkipPermissionsCheckbox';
import {
  buildMemberDraftColorMap,
  buildMemberDraftSuggestions,
  filterEditableMemberInputs,
  normalizeLeadProviderForMode,
  normalizeMemberDraftForProviderMode,
  validateMemberNameInline,
} from '@renderer/components/team/members/MembersEditorSection';
import { TeamRosterEditorSection } from '@renderer/components/team/members/TeamRosterEditorSection';
import { Combobox } from '@renderer/components/ui/combobox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import { Label } from '@renderer/components/ui/label';
import { MentionableTextarea } from '@renderer/components/ui/MentionableTextarea';
import { getTeamColorSet } from '@renderer/constants/teamColors';
import { useChipDraftPersistence } from '@renderer/hooks/useChipDraftPersistence';
import { useFileListCacheWarmer } from '@renderer/hooks/useFileListCacheWarmer';
import { useProviderReadinessRevalidation } from '@renderer/hooks/useProviderReadinessRevalidation';
import { useTaskSuggestions } from '@renderer/hooks/useTaskSuggestions';
import { useTeamSuggestions } from '@renderer/hooks/useTeamSuggestions';
import { useTheme } from '@renderer/hooks/useTheme';
import { useStore } from '@renderer/store';
import { createLoadingMultimodelCliStatus } from '@renderer/store/slices/cliInstallerSlice';
import {
  isTeamProvisioningActive,
  selectResolvedMembersForTeamName,
} from '@renderer/store/slices/teamSlice';
import { resolveAnthropicProviderRuntimeSelection } from '@renderer/utils/anthropicRuntimeSelection';
import { isGeminiUiFrozen } from '@renderer/utils/geminiUiFreeze';
import { describeMemberLaunchFailureReason } from '@renderer/utils/memberLaunchFailureReasonText';
import { normalizePath } from '@renderer/utils/pathNormalize';
import { nameColorSet } from '@renderer/utils/projectColor';
import { getAvailableTeamEffortValue } from '@renderer/utils/teamEffortOptions';
import { normalizeExplicitTeamModelForUi } from '@renderer/utils/teamModelAvailability';
import { isTeamProviderRuntimeStatusLoading } from '@renderer/utils/teamProviderRuntimeStatusLoading';
import { isEphemeralProjectPath } from '@shared/utils/ephemeralProjectPath';
import { getAnthropicRuntimeDefaultLaunchModel } from '@shared/utils/providerDefaultModel';
import { supportsScheduleExecutionLimits } from '@shared/utils/scheduleLimits';
import { isTeamProviderId, normalizeOptionalTeamProviderId } from '@shared/utils/teamProvider';
import { bindTeamProvisioningContext } from '@shared/utils/teamProvisioningContext';
import { AlertTriangle, Check, Info, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { HistoricalPromptReview } from '../schedule/HistoricalPromptReview';
import {
  markScheduleProviderSwitch,
  resolveScheduleLaunchConfig,
} from '../schedule/resolveScheduleLaunchConfig';
import { ScheduleExecutionLimits } from '../schedule/ScheduleExecutionLimits';
import { SmartScheduleFields } from '../schedule/SmartScheduleFields';
import { useSavedPromptReview } from '../schedule/useSavedPromptReview';
import { scheduleCwd, scheduleScope, validateScheduleForm } from '../schedule/validateScheduleForm';

import { AdvancedCliSection } from './AdvancedCliSection';
import { AnthropicFastModeSelector } from './AnthropicFastModeSelector';
import { buildLaunchDialogSubmission } from './buildLaunchDialogSubmission';
import { CodexFastModeSelector } from './CodexFastModeSelector';
import { shouldShowCodexReconnectPrompt } from './CodexReconnectPrompt';
import { collectDialogMemberProviderIds } from './defaultModelSelection';
import { EffortLevelSelector } from './EffortLevelSelector';
import { resolveExperimentalLocalModelOverride } from './experimentalLocalModelOverrideState';
import { HostTeamResumeSection } from './HostTeamResumeSection';
import {
  isHostSavedRequest,
  normalizeSavedBackendId,
  resolveLaunchDialogPrefill,
  resolveLaunchDialogRoster,
  resolveLaunchProviderBackendId,
} from './launchDialogPrefill';
import { migrateLegacyLaunchDialogStorage } from './launchDialogStorageMigration';
import {
  getLaunchDialogActionLabels,
  getLocalTimezone,
  getProviderLabel,
  getStoredTeamFastMode,
  getStoredTeamModel,
  getStoredTeamProvider,
  normalizeOneShotProviderForMode,
  resolveMemberDraftRuntime,
  resolveResolvedMemberRuntime,
} from './launchTeamDialogHelpers';
import { LaunchTeamPreparationStatus } from './LaunchTeamPreparationStatus';
import { LaunchTeamProjectSelector } from './LaunchTeamProjectSelector';
import {
  clearInheritedMemberModelsUnavailableForProvider,
  getDialogMemberModelIssues,
  getDialogTeamModelValidationError,
} from './memberModelScope';
import { shouldLoadOpenCodeDialogCatalog } from './openCodeDialogCatalogGate';
import { OpenCodeProviderScopedDialogCatalogLoaders as ScopedCatalogLoaders } from './OpenCodeProviderScopedDialogCatalogLoaders';
import { OpenCodeSourceDirectoryProvider } from './OpenCodeSourceDirectoryProvider';
import * as optionalPreflight from './optionalProviderPreflight';
import { OptionalSettingsSection } from './OptionalSettingsSection';
import { resolvePersistedTeamModel } from './persistedTeamModel';
import {
  isDeletedProjectPathSelection,
  isLaunchPreflightProjectSelectionReady,
  isLaunchProjectMissing,
  resolvePreferredProjectPathSelection,
} from './projectPathOptions';
import { loadProjectPathProjects, syntheticProjectFromPath } from './projectPathProjects';
import { createLaunchGuard, useAuthorityGatedCliStatus } from './providerLaunchAuthority';
import { isSameProviderPrepareAttempt } from './providerPrepareAttemptIdentity';
import {
  mergeReusableProviderPrepareModelResults,
  type ProviderPrepareDiagnosticsModelResult,
} from './providerPrepareDiagnostics';
import { buildProviderPreparePlans, type ProviderPreparePlan } from './providerPreparePlans';
import { buildProviderPrepareModelChecksSignature } from './providerPrepareRequestSignature';
import { storeShortLivedProviderPrepareModelResults } from './providerPrepareShortLivedCache';
import { getProvisioningModelIssue } from './provisioningModelIssues';
import { alignProvisioningChecks } from './provisioningProviderChecks';
import { ProvisioningProviderRuntimeSettingsDialog } from './ProvisioningProviderRuntimeSettingsDialog';
import {
  deriveEffectiveProvisioningPrepareState,
  getPrimaryProvisioningFailureDetail,
  getProvisioningProviderBackendSummary,
  getProvisioningProviderProgressMessage,
  getProvisioningProviderReadyById,
  type ProvisioningProviderCheck,
  updateProviderCheck,
} from './ProvisioningProviderStatusList';
import { readLaunchPrepareModelIssues } from './readLaunchPrepareModelIssues';
import {
  analyzeTeammateRuntimeCompatibility,
  useTmuxRuntimeReadiness,
} from './teammateRuntimeCompatibility';
import { TeammateRuntimeCompatibilityNotice } from './TeammateRuntimeCompatibilityNotice';
import {
  computeEffectiveTeamModel,
  formatTeamModelSummary,
  OPENCODE_ONE_SHOT_DISABLED_BADGE_LABEL,
  OPENCODE_ONE_SHOT_DISABLED_REASON,
  TeamModelSelector,
} from './TeamModelSelector';
import { useCapturedTeamLaunchReadiness } from './useCapturedTeamLaunchReadiness';
import { useCustomProjectFolder } from './useCustomProjectFolder';
import { useDialogMemberModelScope } from './useDialogMemberModelScope';
import { useHostTeamResume } from './useHostTeamResume';
import {
  useLaunchDialogAdvancedSettings,
  useLaunchDialogPrompt,
} from './useLaunchDialogAdvancedSettings';
import { useLaunchDialogRosterSubmission } from './useLaunchDialogRosterSubmission';
import { useLaunchDialogSavedRequest } from './useLaunchDialogSavedRequest';
import { useMemberWorkspaceInfo } from './useMemberWorkspaceInfo';
import { useOpenCodeProviderScopedDialogModelState } from './useOpenCodeProviderScopedModelAuthority';
import { useProjectScopedRuntimeProviderStatuses } from './useProjectScopedRuntimeProviderStatuses';
import { useProviderModelChecks } from './useProviderModelChecks';
import { useProvisioningPreparePresentationState } from './useProvisioningPreparePresentationState';
import { useQueuedSubmit } from './useQueuedSubmit';
import {
  getWorktreeGitBlockingMessage,
  getWorktreeGitControlDisabledReason,
  useWorktreeGitReadiness,
  WorktreeGitReadinessBanner,
} from './WorktreeGitReadinessBanner';

import type { LaunchTeamDialogProps } from './LaunchTeamDialog.types';
import type { ProjectPathProject } from './projectPathProjects';
import type { QueuedSubmitState } from './useQueuedSubmit';
import type { MemberDraft } from '@renderer/components/team/members/membersEditorTypes';
import type { MentionSuggestion } from '@renderer/types/mention';
import type {
  CliProviderId,
  CreateScheduleInput,
  EffortLevel,
  TeamCreateRequest,
  TeamFastMode,
  TeamProviderId,
  UpdateSchedulePatch,
} from '@shared/types';

const APP_TEAM_RUNTIME_DISALLOWED_TOOLS = 'TeamDelete,TodoWrite,TaskCreate,TaskUpdate';
const LAUNCH_AUTHORITY_BLOCKER_ID = 'launch-team-launch-authority-blocker';

export type { LaunchTeamDialogProps, TeamLaunchDialogMode } from './LaunchTeamDialog.types';

export const LaunchTeamDialog = (props: LaunchTeamDialogProps): React.JSX.Element => (
  <RetainedLegacyLaunchScope
    choice={props.mode === 'schedule' ? undefined : props.retainedLegacyLaunch}
  >
    <LaunchTeamDialogContent {...props} />
  </RetainedLegacyLaunchScope>
);
const LaunchTeamDialogContent = (props: LaunchTeamDialogProps): React.JSX.Element => {
  const { open, onClose } = props;
  const retained = useRetainedLegacyLaunch();
  const originalStatus = useRetainedLegacyRuntimeStatus(
    retained?.choice.projectPath ?? (props.mode === 'schedule' ? null : props.defaultProjectPath),
    open
  );
  const { isLight } = useTheme();
  const { t } = useAppTranslation('team');
  const multimodelEnabled = useStore((s) => s.appConfig?.general?.multimodelEnabled ?? true);
  const anthropicProviderFastModeDefault = useStore(
    (s) => s.appConfig?.providerConnections?.anthropic.fastModeDefault ?? false
  );
  const storedCliStatus = useStore((s) => s.cliStatus);
  const cliStatus = retained ? originalStatus.status : storedCliStatus;
  const storedCliStatusLoading = useStore((s) => s.cliStatusLoading);
  const cliStatusLoading = retained ? originalStatus.loading : storedCliStatusLoading;
  const storedProviderLoading = useStore((s) => s.cliProviderStatusLoading);
  const cliProviderStatusLoading = useMemo(
    () => (retained ? {} : storedProviderLoading),
    [retained, storedProviderLoading]
  );
  const isLaunchMode = props.mode === 'launch' || props.mode === 'relaunch';
  const isRelaunch = props.mode === 'relaunch';
  const loadingCliStatus = useMemo(
    () =>
      !cliStatus && cliStatusLoading && multimodelEnabled
        ? createLoadingMultimodelCliStatus()
        : cliStatus,
    [cliStatus, cliStatusLoading, multimodelEnabled]
  );
  const isSchedule = props.mode === 'schedule';
  const schedule = isSchedule ? (props.schedule ?? null) : null;
  const isEditing = isSchedule && !!schedule;
  // Team name: always present for launch mode, may be absent in schedule mode (standalone page)
  const propsTeamName = props.teamName ?? '';
  const [selectedTeamName, setSelectedTeamName] = useState('');
  const { teamByName, openDashboard } = useStore(
    useShallow((s) => ({
      teamByName: s.teamByName,
      openDashboard: s.openDashboard,
    }))
  );
  const openTeamTab = useStore((s) => s.openTeamTab);
  const teamOptions = useMemo(
    () =>
      Object.values(teamByName)
        .sort((a, b) => a.teamName.localeCompare(b.teamName))
        .map((team) => ({
          value: team.teamName,
          label: team.displayName || team.teamName,
          description: team.description || undefined,
          meta: { color: team.color },
        })),
    [teamByName]
  );
  const effectiveTeamName = propsTeamName || selectedTeamName;
  const hydrationSourceRevision = useRef<string | undefined>(undefined);
  const projectPermissionTeamName =
    props.mode === 'schedule' ? undefined : props.projectPermissionTeamName;
  const { projectScope, defaultProjectPath } = scheduleScope(props, teamByName[effectiveTeamName]);
  const [launchHydratedTeamName, setLaunchHydratedTeamName] = useState<string | null>(null);
  const savedLaunchSource = useLaunchDialogSavedRequest(
    open,
    isLaunchMode,
    effectiveTeamName,
    projectPermissionTeamName
  );
  const launchHydrationKey = savedLaunchSource.key;
  const ownerHydrationPending =
    savedLaunchSource.host &&
    (!savedLaunchSource.ready || launchHydratedTeamName !== savedLaunchSource.key);
  const needsTeamSelector = isSchedule && !propsTeamName;

  const [cwdMode, setCwdMode] = useState<'project' | 'custom'>('project');
  const [selectedProjectPath, setSelectedProjectPath] = useState('');
  const [customCwd, setCustomCwd] = useState('');
  const hydrationRef = useRef({ key: null as string | null, dirty: false, rosterDirty: false });
  const markLaunchEdited = (): void => {
    hydrationRef.current.dirty = true;
  };
  const { hydrate: hydrateOwnerPrompt, ...promptDraft } = useLaunchDialogPrompt(
    `launchTeam:${effectiveTeamName || 'standalone'}:${props.mode}:prompt`,
    markLaunchEdited
  );
  const chipDraft = useChipDraftPersistence(
    `launchTeam:${effectiveTeamName || 'standalone'}:${props.mode}:chips`
  );
  const [projects, setProjects] = useState<ProjectPathProject[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [projectsLoadRequested, setProjectsLoadRequested] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [continuationMode, setContinuationMode] = useState<'fresh' | 'resume'>('fresh');
  const [submissionFence] = useState(optionalPreflight.createProviderSubmissionFence);
  const { captureSource, submit: submitTeam } = useLaunchDialogRosterSubmission(
    effectiveTeamName,
    open,
    submissionFence.preparationId
  );

  const resumeSource = useHostTeamResume({
    open,
    enabled: isLaunchMode,
    teamName: effectiveTeamName,
    mode: continuationMode,
    onModeChange: setContinuationMode,
  });
  const [selectedProviderId, setSelectedProviderIdRaw] = useState<TeamProviderId>(() =>
    isLaunchMode
      ? normalizeLeadProviderForMode(getStoredTeamProvider(), multimodelEnabled)
      : normalizeOneShotProviderForMode(getStoredTeamProvider(), multimodelEnabled)
  );
  const [selectedModel, setSelectedModelRaw] = useState(() =>
    getStoredTeamModel(
      isLaunchMode
        ? normalizeLeadProviderForMode(getStoredTeamProvider(), multimodelEnabled)
        : normalizeOneShotProviderForMode(getStoredTeamProvider(), multimodelEnabled)
    )
  );
  const [membersDrafts, setMembersDrafts] = useState<MemberDraft[]>([]);
  const [teammateWorktreeDefault, setTeammateWorktreeDefault] = useState(false);
  const [syncModelsWithLead, setSyncModelsWithLead] = useState(false);
  // Unlock explicit drafts without changing the persisted default of inherited siblings.
  const [relaunchInheritedSync, setRelaunchInheritedSync] = useState<boolean | undefined>();
  const relaunchSyncEditedRef = useRef(false);
  const [skipPermissions, setSkipPermissionsRaw] = useState(
    () => localStorage.getItem('team:lastSkipPermissions') !== 'false'
  );
  const [selectedEffort, setSelectedEffortRaw] = useState(() => {
    const stored = localStorage.getItem('team:lastSelectedEffort');
    return stored === null ? '' : stored;
  });
  const [selectedFastMode, setSelectedFastModeRaw] = useState<TeamFastMode>(getStoredTeamFastMode);
  const [anthropicRuntimeNotice, setAnthropicRuntimeNotice] = useState<string | null>(null);
  const [limitContext, setLimitContextRaw] = useState(
    () => localStorage.getItem('team:lastLimitContext') === 'true'
  );
  const [conflictDismissed, setConflictDismissed] = useState(false);
  const [prepareState, setPrepareState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [prepareMessage, setPrepareMessage] = useState<string | null>(null);
  const [prepareWarnings, setPrepareWarnings] = useState<string[]>([]);
  const [prepareChecks, setPrepareChecks] = useState<ProvisioningProviderCheck[]>([]);
  const [allowExperimentalLocalModels, setAllowExperimentalLocalModels] = useState(false);
  const providerReadyById = useMemo(
    () => getProvisioningProviderReadyById(prepareChecks),
    [prepareChecks]
  );
  const [prepareProviderInvalidationEpochById, setPrepareProviderInvalidationEpochById] = useState<
    Partial<Record<TeamProviderId, number>>
  >({});
  const [providerSettingsProviderId, setProviderSettingsProviderId] =
    useState<TeamProviderId | null>(null);
  const prepareRequestSeqRef = useRef(0);
  const prepareQueueRef = useRef({ key: '', tail: Promise.resolve() });
  const appliedDefaultProjectPathRef = useRef<string | null>(null);
  const preserveHydratedLocalOverride = useRef(false);
  const [localOverrideHydration, setLocalOverrideHydration] = useState(0);
  const storeMembers = useStore((s) => selectResolvedMembersForTeamName(s, effectiveTeamName));
  const previousLaunchParams = useStore((s) =>
    effectiveTeamName ? s.launchParamsByTeam[effectiveTeamName] : undefined
  );
  const sourceMembers = isLaunchMode ? props.members : storeMembers;
  const memberSettingsDraft = isLaunchMode ? props.memberSettingsDraft : undefined;
  const members = useMemo(
    () => applyMemberSettingsRelaunch(sourceMembers, memberSettingsDraft),
    [sourceMembers, memberSettingsDraft]
  );
  const [runtimeSelectionVersion, setRuntimeSelectionVersion] = useState<1 | undefined>();
  const [runtimeSelectionUnresolved, setRuntimeSelectionUnresolved] = useState(false);
  const [savedLaunchProviderId, setSavedLaunchProviderId] = useState<TeamProviderId | null>(null);
  const [savedLaunchProviderBackendId, setSavedLaunchProviderBackendId] = useState<string | null>(
    null
  );
  useEffect(() => {
    if (!open) {
      setProviderSettingsProviderId(null);
      hydrationRef.current = { key: null, dirty: false, rosterDirty: false };
      relaunchSyncEditedRef.current = false;
      setRelaunchInheritedSync(undefined);
      setLaunchHydratedTeamName(null);
    }
  }, [open]);
  const {
    worktreeEnabled,
    worktreeName,
    customArgs,
    setWorktreeEnabled,
    setWorktreeName,
    setCustomArgs,
    hydrate: hydrateAdvancedSettings,
  } = useLaunchDialogAdvancedSettings(effectiveTeamName, markLaunchEdited);
  // “legacy” is an edit-only state. Missing fields in an old JSON schedule
  // must never be silently upgraded by changing its time or prompt.
  const [scheduleExecutionMode, setScheduleExecutionMode] = useState<'legacy' | 'agent' | 'team'>(
    'agent'
  );
  const [scheduleTargetMember, setScheduleTargetMember] = useState('');
  const [scheduleFormTouched, setScheduleFormTouched] = useState(false);
  const isTeamSchedule = isSchedule && scheduleExecutionMode === 'team';
  const isTaskFirstSchedule = isSchedule && (schedule?.taskFirst === true || !isEditing);
  const usesSavedTeamRuntime = isTeamSchedule || isTaskFirstSchedule;
  const supportsScheduleLimits = supportsScheduleExecutionLimits(
    isHostTeamSelectionKey(effectiveTeamName),
    selectedProviderId
  );
  const scheduleRuntimeEditedRef = useRef({
    provider: false,
    model: false,
    effort: false,
    fastMode: false,
    skipPermissions: false,
  });
  const [savedPromptReview, setSavedPromptReview] = useSavedPromptReview({
    open,
    enabled: isTaskFirstSchedule,
    teamName: effectiveTeamName,
    scheduleId: schedule?.id,
    reviewed: schedule?.reviewedSavedPrompt === true,
  });
  // A newly selected team must not inherit the former team's target member.
  useEffect(() => {
    if (isSchedule && !isEditing) setScheduleTargetMember('');
  }, [effectiveTeamName, isEditing, isSchedule]);
  const [schedLabel, setSchedLabel] = useState('');
  const [schedExpanded, setSchedExpanded] = useState(true);
  const [cronExpression, setCronExpression] = useState('0 9 * * 1-5');
  const [timezone, setTimezone] = useState(getLocalTimezone);
  const [warmUpMinutes, setWarmUpMinutes] = useState(15);
  const [maxTurns, setMaxTurns] = useState(50);
  const [maxBudgetUsd, setMaxBudgetUsd] = useState('');
  const [scheduleHydrationKey, setScheduleHydrationKey] = useState<string | null>(null);
  const [workspaceSourceMembers, setWorkspaceSourceMembers] = useState<
    TeamCreateRequest['members']
  >([]);
  const [worktreePathByMemberName, setWorktreePathByMemberName] = useState<Record<string, string>>(
    {}
  );
  const selectedProjectPathDeleted = useMemo(
    () =>
      cwdMode === 'project' &&
      selectedProjectPath.length > 0 &&
      isDeletedProjectPathSelection(projects, selectedProjectPath),
    [cwdMode, projects, selectedProjectPath]
  );
  const selectedProjectCwd =
    isEphemeralProjectPath(selectedProjectPath) || selectedProjectPathDeleted
      ? ''
      : selectedProjectPath.trim();
  const effectiveCwd = cwdMode === 'project' ? selectedProjectCwd : customCwd.trim();
  const launchPreflightSelectionReady = isLaunchPreflightProjectSelectionReady({
    draftLoaded:
      !isLaunchMode || (!ownerHydrationPending && launchHydratedTeamName === savedLaunchSource.key),
    effectiveCwd,
    cwdMode,
    projectsLoading,
    projects,
    selectedProjectPath,
    defaultProjectPath,
    appliedDefaultProjectPath: appliedDefaultProjectPathRef.current,
  });
  const providerControlsReady = !retained || (open && launchPreflightSelectionReady);
  const { scope: openCodeLocalModelScope, gatewayBindings } = useDialogMemberModelScope({
    enabled: open,
    teamName: isLaunchMode ? effectiveTeamName : undefined,
    projectPath: effectiveCwd,
    selectedProviderId,
    members: membersDrafts,
  });
  const requestedMemberProviders = useMemo<TeamProviderId[]>(
    () =>
      collectDialogMemberProviderIds(
        multimodelEnabled,
        selectedProviderId,
        syncModelsWithLead ? [] : membersDrafts
      ),
    [membersDrafts, multimodelEnabled, selectedProviderId, syncModelsWithLead]
  );
  const codexAccount = useCodexAccountSnapshot({
    enabled:
      multimodelEnabled &&
      (!retained || (providerControlsReady && requestedMemberProviders.includes('codex'))) &&
      loadingCliStatus?.flavor === 'agent_teams_orchestrator' &&
      Boolean(loadingCliStatus?.providers.some((provider) => provider.providerId === 'codex')),
  });
  const effectiveCliStatus = useAuthorityGatedCliStatus(loadingCliStatus, codexAccount.snapshot);
  const codexSnapshotPending =
    isCodexAccountSnapshotPending(
      codexAccount.loading,
      codexAccount.snapshot,
      codexAccount.error
    ) && Boolean(loadingCliStatus?.providers.some((provider) => provider.providerId === 'codex'));
  const globalRuntimeProviderStatusById = useMemo(
    () =>
      new Map(
        (effectiveCliStatus?.providers ?? []).map(
          (provider) => [provider.providerId, provider] as const
        )
      ),
    [effectiveCliStatus?.providers]
  );
  const memberModelNormalizationDeferredProviderIds = useMemo<ReadonlySet<TeamProviderId>>(
    () => (codexSnapshotPending ? new Set<TeamProviderId>(['codex']) : new Set()),
    [codexSnapshotPending]
  );
  const { projectScopedCliStatus, projectScopedOpenCodeStatus, runtimeProviderStatusById } =
    useProjectScopedRuntimeProviderStatuses(
      globalRuntimeProviderStatusById,
      effectiveCwd,
      open && launchPreflightSelectionReady && requestedMemberProviders.includes('anthropic')
    );
  const openCodeCatalogEnabled = shouldLoadOpenCodeDialogCatalog(
    open,
    isLaunchMode,
    multimodelEnabled,
    requestedMemberProviders
  );
  const {
    effectiveMemberDrafts,
    effectiveSelectedModel,
    openCodeDefaultSelectionError,
    handleOpenCodeProviderScopedStatusChange,
    openCodeCatalogLoaderConfiguration,
    openCodePreparationEvidence,
    openCodeProviderScopedStatusBySourceId,
  } = useOpenCodeProviderScopedDialogModelState({
    projectPath: effectiveCwd,
    catalogEnabled: openCodeCatalogEnabled,
    passiveStatusPrefetchEnabled: openCodeCatalogEnabled && launchPreflightSelectionReady,
    passiveProviderStatus: projectScopedOpenCodeStatus,
    members: membersDrafts,
    syncModelsWithLead,
    // Main inherits the lead model unless the saved roster opted out.
    inheritsLeadModel: relaunchInheritedSync !== false,
    selectedProviderId,
    selectedModel,
    runtimeProviderStatusById,
    deferredProviderIds: memberModelNormalizationDeferredProviderIds,
    ...openCodeLocalModelScope,
  });
  const selectedMemberProviders = useMemo<TeamProviderId[]>(
    () =>
      runtimeSelectionUnresolved
        ? []
        : collectDialogMemberProviderIds(
            multimodelEnabled,
            selectedProviderId,
            gatewayBindings.pending ? [] : effectiveMemberDrafts,
            gatewayBindings.boundMemberNames
          ),
    [
      runtimeSelectionUnresolved,
      effectiveMemberDrafts,
      multimodelEnabled,
      selectedProviderId,
      gatewayBindings,
    ]
  );
  const tmuxRuntime = useTmuxRuntimeReadiness(open && isLaunchMode);
  const workspaceTrustStatus = useWorkspaceTrustStatus({
    enabled: open && isLaunchMode,
    projectPath: effectiveCwd || null,
    providerIds: selectedMemberProviders,
  });
  const hasSelectedAnthropicRuntime = isLaunchMode && selectedMemberProviders.includes('anthropic');
  const effectiveAnthropicRuntimeLimitContext =
    hasSelectedAnthropicRuntime && !isSchedule ? limitContext : false;
  const runtimeBackendSummaryByProvider = useMemo(() => {
    const entries: (readonly [TeamProviderId, string | null])[] = (
      projectScopedCliStatus?.providers ?? []
    ).map(
      (provider) =>
        [
          provider.providerId as TeamProviderId,
          getProvisioningProviderBackendSummary(provider),
        ] as const
    );
    return new Map<TeamProviderId, string | null>(entries);
  }, [projectScopedCliStatus?.providers]);
  const runtimeBackendSummaryByProviderRef = useRef(runtimeBackendSummaryByProvider);
  const prepareChecksRef = useRef<ProvisioningProviderCheck[]>([]);
  const prepareMessageRef = useRef<string | null>(null);
  const prepareModelResultsCacheRef = useRef(
    new Map<string, Record<string, ProviderPrepareDiagnosticsModelResult>>()
  );
  const lastPrepareProviderSignatureByIdRef = useRef(new Map<TeamProviderId, string>());
  const prepareProviderRequestSeqByIdRef = useRef(new Map<TeamProviderId, number>());
  const prepareWarningsByProviderIdRef = useRef(new Map<TeamProviderId, string[]>());
  useEffect(() => {
    runtimeBackendSummaryByProviderRef.current = runtimeBackendSummaryByProvider;
  }, [runtimeBackendSummaryByProvider]);
  useEffect(() => {
    prepareMessageRef.current = prepareMessage;
  }, [prepareMessage]);
  const invalidatePrepareProvider = useCallback(
    (providerId: CliProviderId): void => {
      if (!isTeamProviderId(providerId)) {
        return;
      }
      submissionFence.refreshPreparation();
      lastPrepareProviderSignatureByIdRef.current.delete(providerId);
      optionalPreflight.advanceRequest(prepareProviderRequestSeqByIdRef.current, providerId);
      prepareWarningsByProviderIdRef.current.delete(providerId);
      setPrepareProviderInvalidationEpochById((current) => ({
        ...current,
        [providerId]: (current[providerId] ?? 0) + 1,
      }));
    },
    [submissionFence]
  );
  const customProjectFolder = useCustomProjectFolder({
    enabled: open && cwdMode === 'custom',
    path: customCwd,
    createsMissingOnSubmit: false,
    providerIds: selectedMemberProviders,
    invalidatePrepareProvider,
  });
  useEffect(() => {
    return () => {
      prepareRequestSeqRef.current += 1;
      lastPrepareProviderSignatureByIdRef.current.clear();
      prepareProviderRequestSeqByIdRef.current.clear();
      prepareWarningsByProviderIdRef.current.clear();
    };
  }, [open]);
  const runtimeProviderLoadingById = useMemo(
    () =>
      new Map(
        selectedMemberProviders.map(
          (providerId) =>
            [
              providerId,
              isTeamProviderRuntimeStatusLoading(
                providerId,
                runtimeProviderStatusById.get(providerId),
                cliProviderStatusLoading[providerId] === true ||
                  (providerId === 'codex' && codexSnapshotPending),
                providerId === 'opencode' ? openCodePreparationEvidence : undefined
              ),
            ] as const
        )
      ),
    [
      cliProviderStatusLoading,
      codexSnapshotPending,
      openCodePreparationEvidence,
      runtimeProviderStatusById,
      selectedMemberProviders,
    ]
  );
  useEffect(() => {
    if (!open) {
      return;
    }
    setMembersDrafts((prev) => {
      const sanitized = clearInheritedMemberModelsUnavailableForProvider({
        members: prev,
        selectedProviderId,
        runtimeProviderStatusById,
        deferredProviderIds: memberModelNormalizationDeferredProviderIds,
        ...openCodeLocalModelScope,
        openCodeProviderScopedStatusBySourceId,
      });
      return sanitized.changed ? sanitized.members : prev;
    });
  }, [
    memberModelNormalizationDeferredProviderIds,
    membersDrafts,
    openCodeLocalModelScope,
    openCodeProviderScopedStatusBySourceId,
    open,
    runtimeProviderStatusById,
    selectedProviderId,
  ]);
  useEffect(() => {
    if (multimodelEnabled) {
      return;
    }
    if (selectedProviderId !== 'anthropic') {
      setSelectedProviderIdRaw('anthropic');
      setSelectedModelRaw(getStoredTeamModel('anthropic'));
    }
    setMembersDrafts((prev) => {
      let changed = false;
      const next = prev.map((member) => {
        const normalized = normalizeMemberDraftForProviderMode(member, false);
        if (normalized !== member) changed = true;
        return normalized;
      });
      return changed ? next : prev;
    });
  }, [multimodelEnabled, selectedProviderId]);
  useProviderReadinessRevalidation(open, selectedMemberProviders, cliStatus);
  const handleCodexReconnect = React.useCallback(
    (mode: 'browser' | 'device_code' = 'browser') => {
      void (async () => {
        await codexAccount.startChatgptLogin(mode);
      })();
    },
    [codexAccount]
  );
  const createSchedule = useStore((s) => s.createSchedule);
  const updateSchedule = useStore((s) => s.updateSchedule);
  // A hidden legacy runtime (e.g. Gemini) is displayed using the supported
  // one-shot picker. Selecting a model/effort/fast mode is an explicit switch
  // to that displayed provider, not a cross-provider model override.
  const markDisplayedProviderAsEdited = (): void => {
    if (isSchedule && isEditing) {
      markScheduleProviderSwitch(
        scheduleRuntimeEditedRef.current,
        schedule?.launchConfig.providerId,
        selectedProviderId
      );
    }
  };
  const setSelectedProviderId = (value: TeamProviderId): void => {
    hydrationRef.current.dirty = true;
    if (isSchedule)
      Object.assign(scheduleRuntimeEditedRef.current, {
        provider: true,
        model: true,
        effort: true,
        fastMode: true,
      });
    setRuntimeSelectionUnresolved(false);
    const normalizedValue = isLaunchMode
      ? normalizeLeadProviderForMode(value, multimodelEnabled)
      : normalizeOneShotProviderForMode(value, multimodelEnabled);
    const nextModel = runtimeSelectionVersion === 1 ? '' : getStoredTeamModel(normalizedValue);
    const nextEffort = getAvailableTeamEffortValue({
      providerId: normalizedValue,
      model: nextModel,
      limitContext: normalizedValue === 'anthropic' ? limitContext : false,
      providerStatus: runtimeProviderStatusById.get(normalizedValue),
      value: selectedEffort,
    });
    setSelectedProviderIdRaw(normalizedValue);
    localStorage.setItem('team:lastSelectedProvider', normalizedValue);
    setSelectedModelRaw(nextModel);
    if (nextEffort !== selectedEffort) {
      setSelectedEffortRaw(nextEffort);
      localStorage.setItem('team:lastSelectedEffort', nextEffort);
    }
  };
  const setSelectedModel = (value: string): void => {
    markDisplayedProviderAsEdited();
    hydrationRef.current.dirty = true;
    if (isSchedule) Object.assign(scheduleRuntimeEditedRef.current, { model: true, effort: true });
    const normalizedValue = normalizeExplicitTeamModelForUi(selectedProviderId, value);
    const nextEffort = getAvailableTeamEffortValue({
      providerId: selectedProviderId,
      model: normalizedValue,
      limitContext: effectiveAnthropicRuntimeLimitContext,
      providerStatus: runtimeProviderStatusById.get(selectedProviderId),
      value: selectedEffort,
    });
    setSelectedModelRaw(normalizedValue);
    localStorage.setItem(`team:lastSelectedModel:${selectedProviderId}`, normalizedValue);
    if (nextEffort !== selectedEffort) {
      setSelectedEffortRaw(nextEffort);
      localStorage.setItem('team:lastSelectedEffort', nextEffort);
    }
  };
  const setLimitContext = (value: boolean): void => {
    hydrationRef.current.dirty = true;
    setLimitContextRaw(value);
    localStorage.setItem('team:lastLimitContext', String(value));
  };
  const setSkipPermissions = (value: boolean): void => {
    if (isSchedule) scheduleRuntimeEditedRef.current.skipPermissions = true;
    hydrationRef.current.dirty = true;
    setSkipPermissionsRaw(value);
    localStorage.setItem('team:lastSkipPermissions', String(value));
  };
  const requireExplicitPermissionsForOtherProject = (path: string): void => {
    // Never carry auto-approval from an owned runtime into a different project.
    if (
      projectPermissionTeamName !== undefined &&
      normalizePath(path) !== normalizePath(defaultProjectPath ?? '')
    ) {
      setSkipPermissions(false);
    }
  };
  const setSelectedEffort = (value: string): void => {
    // Always an explicit user choice, including Default (''); programmatic clears
    // go through autoResetSelectedEffort instead.
    markDisplayedProviderAsEdited();
    if (isSchedule) scheduleRuntimeEditedRef.current.effort = true;
    hydrationRef.current.dirty = true;
    setSelectedEffortRaw(value);
    localStorage.setItem('team:lastSelectedEffort', value);
  };
  const autoResetSelectedEffort = (): void => {
    // EffortLevelSelector clears an unavailable effort through this callback. That
    // programmatic reset is not a user edit: no hydration cancel, no dirty mark.
    setSelectedEffortRaw('');
    localStorage.setItem('team:lastSelectedEffort', '');
  };
  const setSelectedFastMode = (value: TeamFastMode): void => {
    markDisplayedProviderAsEdited();
    if (isSchedule) scheduleRuntimeEditedRef.current.fastMode = true;
    hydrationRef.current.dirty = true;
    setSelectedFastModeRaw(value);
    localStorage.setItem('team:lastSelectedFastMode', value);
  };
  const setMembersDraftsFromUser = (nextMembers: MemberDraft[]): void => {
    hydrationRef.current.dirty = true;
    hydrationRef.current.rosterDirty = true;
    setMembersDrafts(nextMembers);
  };
  const setSyncModelsWithLeadFromUser = (value: boolean): void => {
    setRelaunchInheritedSync(value);
    relaunchSyncEditedRef.current = true;
    hydrationRef.current.dirty = true;
    setSyncModelsWithLead(value);
  };
  const setTeammateWorktreeDefaultFromUser = (value: boolean): void => {
    hydrationRef.current.dirty = true;
    setTeammateWorktreeDefault(value);
  };
  useEffect(() => {
    migrateLegacyLaunchDialogStorage();
  }, []);
  const resetFormState = (): void => {
    submissionFence.refreshPreparation(prepareRequestSeqRef);
    savedLaunchSource.reset();
    hydrationRef.current = { key: null, dirty: false, rosterDirty: false };
    setLocalError(null);
    setIsSubmitting(false);
    setContinuationMode('fresh');
    setPrepareState('idle');
    setPrepareMessage(null);
    setPrepareWarnings([]);
    prepareChecksRef.current = [];
    setPrepareChecks([]);
    setAllowExperimentalLocalModels(false);
    setCwdMode('project');
    setSelectedProjectPath('');
    setCustomCwd('');
    setConflictDismissed(false);
    setMembersDrafts([]);
    setSyncModelsWithLead(false);
    chipDraft.clearChipDraft();
    setSelectedTeamName('');
    setSchedLabel('');
    setCronExpression('0 9 * * 1-5');
    setTimezone(getLocalTimezone());
    setWarmUpMinutes(15);
    setMaxTurns(50);
    setMaxBudgetUsd('');
  };
  const closeDialog = (): void => {
    if (isLaunchMode) {
      resetFormState();
    }
    onClose();
  };

  // Populate form in schedule edit mode
  useEffect(() => {
    if (!open || !isSchedule) return;
    scheduleRuntimeEditedRef.current = {
      provider: false,
      model: false,
      effort: false,
      fastMode: false,
      skipPermissions: false,
    };
    if (schedule) {
      // Edit mode — preserve the missing mode of existing schedules on Save.
      setScheduleExecutionMode(schedule.executionMode ?? 'legacy');
      setScheduleTargetMember(schedule.targetMember ?? '');
      setSchedLabel(schedule.label ?? '');
      setCronExpression(schedule.cronExpression);
      setTimezone(schedule.timezone);
      setWarmUpMinutes(schedule.warmUpMinutes);
      setMaxTurns(schedule.maxTurns ?? 50);
      setMaxBudgetUsd(schedule.maxBudgetUsd != null ? String(schedule.maxBudgetUsd) : '');
      promptDraft.setValueRaw(schedule.launchConfig.prompt);
      setCustomCwd(schedule.launchConfig.cwd);
      setCwdMode('custom');
      const scheduleProviderId = normalizeOneShotProviderForMode(
        schedule.launchConfig.providerId,
        multimodelEnabled
      );
      const scheduleSourceProviderId = normalizeOptionalTeamProviderId(
        schedule.launchConfig.providerId
      );
      setSelectedProviderIdRaw(scheduleProviderId);
      setSelectedModelRaw(
        scheduleSourceProviderId !== 'gemini' &&
          scheduleSourceProviderId !== 'opencode' &&
          scheduleProviderId ===
            normalizeOneShotProviderForMode(schedule.launchConfig.providerId, true)
          ? (schedule.launchConfig.model ?? '')
          : getStoredTeamModel('anthropic')
      );
      setSkipPermissionsRaw(schedule.launchConfig.skipPermissions !== false);
      setSelectedEffortRaw(schedule.launchConfig.effort ?? '');
      setSelectedFastModeRaw(schedule.launchConfig.fastMode ?? getStoredTeamFastMode());
      setSavedLaunchProviderBackendId(schedule.launchConfig.providerBackendId ?? null);
      setScheduleHydrationKey(`${schedule.id}:${schedule.updatedAt ?? ''}`);
    } else {
      // Create mode — the new default is a smart one-agent schedule.
      setScheduleExecutionMode('agent');
      setScheduleTargetMember('');
      setSchedLabel('');
      setCronExpression('0 9 * * 1-5');
      setTimezone(getLocalTimezone());
      setWarmUpMinutes(15);
      setMaxTurns(50);
      setMaxBudgetUsd('');
      promptDraft.setValueRaw('');
      setCwdMode('project');
      setSelectedProjectPath('');
      setCustomCwd('');
      const storedProviderId = normalizeOneShotProviderForMode(
        getStoredTeamProvider(),
        multimodelEnabled
      );
      setSelectedProviderIdRaw(storedProviderId);
      setSelectedModelRaw(getStoredTeamModel(storedProviderId));
      setSelectedEffortRaw('');
      setSelectedFastModeRaw(getStoredTeamFastMode());
      setSavedLaunchProviderBackendId(null);
      setScheduleHydrationKey(null);
    }
    setLocalError(null);
    setScheduleFormTouched(false);
    setIsSubmitting(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isSchedule, schedule?.id]);

  useEffect(() => {
    if (!open || !isLaunchMode) return;
    // Hydrate at most once per open dialog, and never on top of user edits.
    if (
      (!savedLaunchSource.host && hydrationRef.current.dirty && !savedLaunchSource.ready) ||
      hydrationRef.current.key === savedLaunchSource.key
    ) {
      setLaunchHydratedTeamName(savedLaunchSource.key);
      return;
    }
    if (memberSettingsDraft?.targetKind === 'lead') {
      setSelectedModelRaw(memberSettingsDraft.settings.model ?? '');
      setSelectedEffortRaw(memberSettingsDraft.settings.effort ?? '');
    }
    const applyEditableRoster = (
      savedMembers?: TeamCreateRequest['members'],
      savedSyncModelsWithLead?: boolean
    ): void => {
      const roster = resolveLaunchDialogRoster({
        members,
        memberSettingsDraft: !!memberSettingsDraft,
        savedMembers,
        savedSyncModelsWithLead,
        multimodelEnabled,
      });
      setMembersDrafts(roster.drafts);
      setWorktreePathByMemberName(roster.worktreePaths);
      setWorkspaceSourceMembers(roster.inputs);
      if (!hydrationRef.current.dirty || savedLaunchSource.host) {
        setTeammateWorktreeDefault(roster.worktreeDefault);
        setRelaunchInheritedSync(savedSyncModelsWithLead);
        setSyncModelsWithLead(roster.syncModelsWithLead);
      }
    };
    if (memberSettingsDraft ? members.length > 0 : filterEditableMemberInputs(members).length > 0)
      applyEditableRoster();

    if (savedLaunchSource.error) {
      setRuntimeSelectionUnresolved(
        savedLaunchSource.error.includes('RUNTIME_SELECTION_UNSUPPORTED')
      );
      setLocalError(savedLaunchSource.error);
      return;
    }
    if (!savedLaunchSource.ready) return;
    const savedRequest = savedLaunchSource.request;
    captureSource(savedRequest);
    hydrationSourceRevision.current = savedRequest?.savedSettingsFingerprint;
    setLaunchHydratedTeamName(savedLaunchSource.key);
    if (!relaunchSyncEditedRef.current) {
      setRelaunchInheritedSync(savedRequest?.syncModelsWithLead);
    }
    if (!hydrationRef.current.rosterDirty) {
      applyEditableRoster(savedRequest?.members, savedRequest?.syncModelsWithLead);
    }
    if (!savedLaunchSource.host && hydrationRef.current.dirty) return;

    const storedEffort = localStorage.getItem('team:lastSelectedEffort');
    const launchPrefill = resolveLaunchDialogPrefill({
      members,
      savedRequest,
      previousLaunchParams,
      multimodelEnabled,
      storedProviderId: normalizeLeadProviderForMode(getStoredTeamProvider(), multimodelEnabled),
      storedEffort: storedEffort === null ? '' : storedEffort,
      storedFastMode: getStoredTeamFastMode(),
      storedLimitContext: localStorage.getItem('team:lastLimitContext') === 'true',
      getStoredModel: getStoredTeamModel,
    });
    setRuntimeSelectionVersion(savedRequest?.runtimeSelectionVersion);
    setRuntimeSelectionUnresolved(launchPrefill.runtimeSelectionUnresolved === true);
    setSavedLaunchProviderId(normalizeOptionalTeamProviderId(savedRequest?.providerId) ?? null);
    const savedBackendId = normalizeSavedBackendId(savedRequest?.providerBackendId);
    setSavedLaunchProviderBackendId(launchPrefill.providerBackendId ?? savedBackendId);

    const leadProviderId = normalizeLeadProviderForMode(
      launchPrefill.providerId,
      multimodelEnabled
    );
    setSelectedProviderIdRaw(leadProviderId);
    setSelectedModelRaw(
      memberSettingsDraft?.targetKind === 'lead'
        ? (memberSettingsDraft.settings.model ?? '')
        : leadProviderId === launchPrefill.providerId
          ? launchPrefill.model
          : ''
    );
    setSelectedEffortRaw(
      memberSettingsDraft?.targetKind === 'lead'
        ? (memberSettingsDraft.settings.effort ?? '')
        : launchPrefill.effort
    );
    setSelectedFastModeRaw(launchPrefill.fastMode);
    setLimitContextRaw(launchPrefill.limitContext);
    const storedSkipPermissions = localStorage.getItem('team:lastSkipPermissions') !== 'false';
    setSkipPermissionsRaw(
      savedLaunchSource.projectSkipPermissions ??
        savedRequest?.skipPermissions ??
        (isHostSavedRequest(savedRequest) ? true : storedSkipPermissions)
    );
    if (savedRequest && savedLaunchSource.host) {
      hydrateOwnerPrompt(savedRequest.prompt ?? '');
      hydrateAdvancedSettings(savedRequest);
      setCustomCwd(
        projectPermissionTeamName !== undefined
          ? (defaultProjectPath ?? savedRequest.cwd)
          : savedRequest.cwd
      );
      setCwdMode('custom');
      preserveHydratedLocalOverride.current = true;
      setLocalOverrideHydration((revision) => revision + 1);
      setAllowExperimentalLocalModels(savedRequest.allowExperimentalLocalModels ?? false);
    }
    hydrationRef.current.key = savedLaunchSource.key;
  }, [
    open,
    isLaunchMode,
    effectiveTeamName,
    launchHydrationKey,
    projectPermissionTeamName,
    members,
    multimodelEnabled,
    previousLaunchParams,
    memberSettingsDraft,
    hydrateAdvancedSettings,
    hydrateOwnerPrompt,
    captureSource,
    savedLaunchSource,
  ]);
  const previousProviderId = useMemo<TeamProviderId | null>(() => {
    if (!isLaunchMode) {
      return null;
    }
    return (
      normalizeOptionalTeamProviderId(previousLaunchParams?.providerId) ?? savedLaunchProviderId
    );
  }, [isLaunchMode, previousLaunchParams?.providerId, savedLaunchProviderId]);

  const providerChangeForcesFreshLeadContext = useMemo(() => {
    if (!isLaunchMode || !previousProviderId) {
      return false;
    }
    return previousProviderId !== selectedProviderId;
  }, [isLaunchMode, previousProviderId, selectedProviderId]);
  const effectiveLeadRuntimeModel = useMemo(
    () =>
      computeEffectiveTeamModel(
        effectiveSelectedModel,
        effectiveAnthropicRuntimeLimitContext,
        selectedProviderId,
        runtimeProviderStatusById.get(selectedProviderId)
      ) ?? '',
    [
      effectiveAnthropicRuntimeLimitContext,
      effectiveSelectedModel,
      runtimeProviderStatusById,
      selectedProviderId,
    ]
  );
  const selectedProviderBackendId = useMemo(
    () =>
      resolveLaunchProviderBackendId(
        selectedProviderId,
        runtimeProviderStatusById.get(selectedProviderId),
        previousLaunchParams?.providerBackendId ?? savedLaunchProviderBackendId
      ),
    [
      previousLaunchParams?.providerBackendId,
      runtimeProviderStatusById,
      savedLaunchProviderBackendId,
      selectedProviderId,
    ]
  );
  const teammateRuntimeCompatibility = useMemo(
    () =>
      analyzeTeammateRuntimeCompatibility({
        leadProviderId: selectedProviderId,
        leadProviderBackendId: selectedProviderBackendId,
        members: isLaunchMode ? effectiveMemberDrafts : [],
        extraCliArgs: isLaunchMode ? customArgs : undefined,
        tmuxStatus: tmuxRuntime.status,
        tmuxStatusLoading: tmuxRuntime.loading,
        tmuxStatusError: tmuxRuntime.error,
      }),
    [
      customArgs,
      effectiveMemberDrafts,
      isLaunchMode,
      selectedProviderBackendId,
      selectedProviderId,
      tmuxRuntime.error,
      tmuxRuntime.loading,
      tmuxRuntime.status,
    ]
  );
  const showRosterTeammateRuntimeCompatibility =
    teammateRuntimeCompatibility.visible && !teammateRuntimeCompatibility.providerNoticeProviderId;
  const anthropicRuntimeSelection = useMemo(
    () =>
      selectedProviderId === 'anthropic'
        ? resolveAnthropicProviderRuntimeSelection(
            runtimeProviderStatusById.get('anthropic'),
            selectedModel,
            effectiveAnthropicRuntimeLimitContext
          )
        : null,
    [
      effectiveAnthropicRuntimeLimitContext,
      runtimeProviderStatusById,
      selectedModel,
      selectedProviderId,
    ]
  );
  const anthropicFastModeResolution = useMemo(
    () =>
      selectedProviderId === 'anthropic' && anthropicRuntimeSelection
        ? resolveAnthropicFastMode({
            selection: anthropicRuntimeSelection,
            selectedFastMode,
            providerFastModeDefault: anthropicProviderFastModeDefault,
          })
        : null,
    [
      anthropicProviderFastModeDefault,
      anthropicRuntimeSelection,
      selectedFastMode,
      selectedProviderId,
    ]
  );
  const codexRuntimeSelection = useMemo(
    () =>
      selectedProviderId === 'codex'
        ? resolveCodexRuntimeSelection({
            source: {
              providerStatus: runtimeProviderStatusById.get('codex'),
              providerBackendId: resolveLaunchProviderBackendId(
                'codex',
                runtimeProviderStatusById.get('codex'),
                previousLaunchParams?.providerBackendId ?? savedLaunchProviderBackendId
              ),
            },
            selectedModel,
          })
        : null,
    [
      previousLaunchParams?.providerBackendId,
      runtimeProviderStatusById,
      savedLaunchProviderBackendId,
      selectedModel,
      selectedProviderId,
    ]
  );
  const codexFastModeResolution = useMemo(
    () =>
      selectedProviderId === 'codex' && codexRuntimeSelection
        ? resolveCodexFastMode({
            selection: codexRuntimeSelection,
            selectedFastMode,
          })
        : null,
    [codexRuntimeSelection, selectedFastMode, selectedProviderId]
  );

  const selectedEffortForCurrentSelection = useMemo(
    () =>
      getAvailableTeamEffortValue({
        providerId: selectedProviderId,
        model: selectedModel,
        limitContext: effectiveAnthropicRuntimeLimitContext,
        providerStatus: runtimeProviderStatusById.get(selectedProviderId),
        value: selectedEffort,
      }),
    [
      effectiveAnthropicRuntimeLimitContext,
      runtimeProviderStatusById,
      selectedEffort,
      selectedModel,
      selectedProviderId,
    ]
  );

  useEffect(() => {
    if (isSchedule && schedule) {
      const nextHydrationKey = `${schedule.id}:${schedule.updatedAt ?? ''}`;
      if (scheduleHydrationKey !== nextHydrationKey) {
        return;
      }
    }
    if (selectedProviderId !== 'anthropic' && selectedProviderId !== 'codex') {
      setAnthropicRuntimeNotice(null);
      return;
    }
    if (selectedProviderId === 'codex' && codexSnapshotPending) {
      setAnthropicRuntimeNotice(null);
      return;
    }
    const reconciliation =
      selectedProviderId === 'anthropic'
        ? reconcileAnthropicRuntimeSelections({
            selection:
              anthropicRuntimeSelection ??
              resolveAnthropicRuntimeSelection({
                source: {},
                selectedModel,
                limitContext: effectiveAnthropicRuntimeLimitContext,
                defaultLaunchModel: getAnthropicRuntimeDefaultLaunchModel(
                  runtimeProviderStatusById.get('anthropic')
                ),
              }),
            selectedEffort: selectedEffortForCurrentSelection,
            selectedFastMode,
            providerFastModeDefault: anthropicProviderFastModeDefault,
            runtimeCapabilities: runtimeProviderStatusById.get('anthropic')?.runtimeCapabilities,
          })
        : {
            nextEffort: selectedEffortForCurrentSelection,
            effortResetReason: null,
            ...reconcileCodexRuntimeSelections({
              selection:
                codexRuntimeSelection ??
                resolveCodexRuntimeSelection({
                  source: {
                    providerStatus: runtimeProviderStatusById.get('codex'),
                    providerBackendId: resolveLaunchProviderBackendId(
                      'codex',
                      runtimeProviderStatusById.get('codex'),
                      previousLaunchParams?.providerBackendId ?? savedLaunchProviderBackendId
                    ),
                  },
                  selectedModel,
                }),
              selectedFastMode,
            }),
          };
    const notices: string[] = [];
    if (selectedEffortForCurrentSelection !== selectedEffort) {
      setSelectedEffortRaw(selectedEffortForCurrentSelection);
      localStorage.setItem('team:lastSelectedEffort', selectedEffortForCurrentSelection);
    }
    if (reconciliation.nextEffort !== selectedEffortForCurrentSelection) {
      setSelectedEffortRaw(reconciliation.nextEffort);
      localStorage.setItem('team:lastSelectedEffort', reconciliation.nextEffort);
      if (reconciliation.effortResetReason) {
        notices.push(reconciliation.effortResetReason);
      }
    }
    if (reconciliation.nextFastMode !== selectedFastMode) {
      setSelectedFastModeRaw(reconciliation.nextFastMode);
      localStorage.setItem('team:lastSelectedFastMode', reconciliation.nextFastMode);
      if (reconciliation.fastModeResetReason) {
        notices.push(reconciliation.fastModeResetReason);
      }
    }
    setAnthropicRuntimeNotice(notices.length > 0 ? notices.join(' ') : null);
  }, [
    anthropicProviderFastModeDefault,
    anthropicRuntimeSelection,
    codexRuntimeSelection,
    codexSnapshotPending,
    effectiveAnthropicRuntimeLimitContext,
    previousLaunchParams?.providerBackendId,
    runtimeProviderStatusById,
    savedLaunchProviderBackendId,
    selectedEffort,
    selectedEffortForCurrentSelection,
    selectedFastMode,
    selectedModel,
    selectedProviderId,
    schedule,
    scheduleHydrationKey,
    isSchedule,
  ]);

  const selectedModelChecksByProvider = useProviderModelChecks({
    teamName: effectiveTeamName,
    syncModelsWithLead: relaunchInheritedSync,
    leadProviderId: selectedProviderId,
    leadModel: effectiveSelectedModel.trim() ? effectiveLeadRuntimeModel : '',
    leadEffort: (selectedEffortForCurrentSelection as EffortLevel | '') || undefined,
    members: effectiveMemberDrafts,
    scopeContext: {
      runtimeProviderStatusById,
      ...openCodeLocalModelScope,
      openCodeProviderScopedStatusBySourceId,
    },
  });

  const runtimeChangeNotes = useMemo(() => {
    if (!isLaunchMode) {
      return [] as { key: string; memberName: string; message: string }[];
    }
    const notes: { key: string; memberName: string; message: string }[] = [];
    const previousLeadModel = previousLaunchParams?.model?.trim() || '';
    const previousLeadEffort = previousLaunchParams?.effort;
    const currentLeadDisplayModel = selectedModel.trim() || effectiveLeadRuntimeModel;
    if (
      previousProviderId &&
      (previousProviderId !== selectedProviderId ||
        previousLeadModel !== currentLeadDisplayModel ||
        (previousLeadEffort ?? '') !==
          ((selectedEffortForCurrentSelection as EffortLevel | '') || ''))
    ) {
      notes.push({
        key: 'lead',
        memberName: 'lead',
        message: `${formatTeamModelSummary(
          selectedProviderId,
          currentLeadDisplayModel,
          (selectedEffortForCurrentSelection as EffortLevel) || undefined
        )} instead of ${formatTeamModelSummary(
          previousProviderId,
          previousLeadModel,
          previousLeadEffort
        )}`,
      });
    }
    const previousMembersByName = new Map(
      members.map((member) => [member.name.trim().toLowerCase(), member] as const)
    );
    for (const member of effectiveMemberDrafts) {
      if (member.removedAt) {
        continue;
      }
      const name = member.name.trim();
      if (!name) {
        continue;
      }
      const previousMember = previousMembersByName.get(name.toLowerCase());
      if (!previousMember) {
        continue;
      }
      const {
        providerId: currentProviderId,
        model: currentModel,
        effort: currentEffort,
      } = resolveMemberDraftRuntime(
        member,
        selectedProviderId,
        currentLeadDisplayModel,
        (selectedEffortForCurrentSelection as EffortLevel) || undefined
      );
      const {
        providerId: previousProvider,
        model: previousModel,
        effort: previousEffort,
      } = resolveResolvedMemberRuntime(
        previousMember,
        previousProviderId ?? 'anthropic',
        previousLeadModel,
        previousLeadEffort
      );
      if (
        previousProvider === currentProviderId &&
        previousModel === currentModel &&
        (previousEffort ?? '') === (currentEffort ?? '') &&
        (previousMember.isolation ?? '') === (member.isolation ?? '')
      ) {
        continue;
      }
      const runtimeMessage =
        previousProvider !== currentProviderId ||
        previousModel !== currentModel ||
        (previousEffort ?? '') !== (currentEffort ?? '')
          ? `${formatTeamModelSummary(
              currentProviderId,
              currentModel,
              currentEffort
            )} instead of ${formatTeamModelSummary(previousProvider, previousModel, previousEffort)}`
          : null;
      const isolationMessage =
        previousMember.isolation !== member.isolation
          ? `${member.isolation === 'worktree' ? 'separate worktree' : 'shared workspace'} instead of ${
              previousMember.isolation === 'worktree' ? 'separate worktree' : 'shared workspace'
            }`
          : null;
      notes.push({
        key: `member:${name.toLowerCase()}`,
        memberName: name,
        message: [runtimeMessage, isolationMessage]
          .filter((part): part is string => Boolean(part))
          .join('; '),
      });
    }
    return notes;
  }, [
    isLaunchMode,
    previousLaunchParams?.effort,
    previousLaunchParams?.model,
    previousProviderId,
    selectedProviderId,
    selectedModel,
    effectiveLeadRuntimeModel,
    selectedEffortForCurrentSelection,
    members,
    effectiveMemberDrafts,
  ]);

  const runtimeChangeNoteByKey = useMemo(
    () => new Map(runtimeChangeNotes.map((note) => [note.key, note.message] as const)),
    [runtimeChangeNotes]
  );

  const leadRuntimeWarningText = useMemo(() => {
    const parts: string[] = [];
    if (providerChangeForcesFreshLeadContext && previousProviderId) {
      parts.push(
        `Provider changed from ${getProviderLabel(previousProviderId)} to ${getProviderLabel(selectedProviderId)}. The previous lead session will not be resumed and lead will start with a fresh context.`
      );
    }
    const runtimeChange = runtimeChangeNoteByKey.get('lead');
    if (runtimeChange) {
      parts.push(`Next launch will use ${runtimeChange}.`);
    }
    return parts.length > 0 ? parts.join(' ') : null;
  }, [
    providerChangeForcesFreshLeadContext,
    previousProviderId,
    selectedProviderId,
    runtimeChangeNoteByKey,
  ]);

  const memberRuntimeWarningById = useMemo(() => {
    const warnings: Record<string, string> = {};
    for (const member of effectiveMemberDrafts) {
      const name = member.name.trim();
      if (!name || member.removedAt) {
        continue;
      }
      const note = runtimeChangeNoteByKey.get(`member:${name.toLowerCase()}`);
      if (note) {
        warnings[member.id] = `Next launch will use ${note}.`;
      }
    }
    return warnings;
  }, [effectiveMemberDrafts, runtimeChangeNoteByKey]);
  const combinedMemberRuntimeWarningById = useMemo(() => {
    const warnings: Record<string, string> = { ...memberRuntimeWarningById };
    for (const [memberId, warning] of Object.entries(
      teammateRuntimeCompatibility.memberWarningById
    )) {
      warnings[memberId] = warnings[memberId] ? `${warnings[memberId]} ${warning}` : warning;
    }
    return warnings;
  }, [memberRuntimeWarningById, teammateRuntimeCompatibility.memberWarningById]);

  const memberWorktreeContinuationInfoById = useMemberWorkspaceInfo({
    open: open && isLaunchMode,
    members: effectiveMemberDrafts,
    projectPath: effectiveCwd,
    worktreePaths: worktreePathByMemberName,
    previousProjectPath: isLaunchMode ? props.defaultProjectPath : undefined,
    previousMembers: workspaceSourceMembers,
    inheritedProviderId: selectedProviderId,
    hasLeadWorktree: worktreeEnabled && Boolean(worktreeName.trim()),
  });

  const hasSelectedWorktreeIsolation =
    isLaunchMode &&
    effectiveMemberDrafts.some((member) => !member.removedAt && member.isolation === 'worktree');
  const worktreeGitReadiness = useWorktreeGitReadiness(
    effectiveCwd || null,
    open && hasSelectedWorktreeIsolation
  );
  const worktreeIsolationDisabledReason = isLaunchMode
    ? getWorktreeGitControlDisabledReason(worktreeGitReadiness)
    : null;
  const worktreeGitBlockingMessage = getWorktreeGitBlockingMessage(
    worktreeGitReadiness,
    hasSelectedWorktreeIsolation
  );
  const selectedModelChecksByProviderSignature = useMemo(
    () => buildProviderPrepareModelChecksSignature(selectedModelChecksByProvider),
    [selectedModelChecksByProvider]
  );
  useEffect(() => {
    if (preserveHydratedLocalOverride.current) preserveHydratedLocalOverride.current = false;
    else setAllowExperimentalLocalModels(false);
  }, [effectiveCwd, selectedModelChecksByProviderSignature, localOverrideHydration]);
  const shortLivedModelIssueReasons = useMemo(() => {
    void prepareChecks;
    void selectedModelChecksByProviderSignature;
    return readLaunchPrepareModelIssues({
      context: { kind: 'team', teamName: effectiveTeamName },
      isLaunchMode,
      selectedMemberProviders,
      runtimeBackendSummaryByProvider,
      runtimeProviderStatusById,
      selectedModelChecksByProvider,
      cwd: effectiveCwd,
      limitContext: effectiveAnthropicRuntimeLimitContext,
      invalidationEpochByProviderId: prepareProviderInvalidationEpochById,
    });
  }, [
    effectiveAnthropicRuntimeLimitContext,
    effectiveCwd,
    effectiveTeamName,
    isLaunchMode,
    prepareChecks,
    prepareProviderInvalidationEpochById,
    runtimeBackendSummaryByProvider,
    runtimeProviderStatusById,
    selectedModelChecksByProvider,
    selectedModelChecksByProviderSignature,
    selectedMemberProviders,
  ]);

  const capturedReadiness = useCapturedTeamLaunchReadiness({
    sourceRevision: hydrationSourceRevision.current,
    open,
    teamName: effectiveTeamName,
    preparationId: submissionFence.preparationId,
    fence: submissionFence,
    cwd: effectiveCwd,
    selectedModelChecks: [...selectedModelChecksByProvider.values()].flat(),
    limitContext: effectiveAnthropicRuntimeLimitContext,
    draft: [
      membersDrafts,
      selectedProviderId,
      selectedModel,
      selectedEffort,
      selectedFastMode,
      skipPermissions,
      relaunchInheritedSync,
      promptDraft.value,
      worktreeEnabled,
      worktreeName,
      customArgs,
      allowExperimentalLocalModels,
    ],
    checks: prepareChecks,
  });
  const launchGuard = createLaunchGuard(
    selectedMemberProviders,
    runtimeProviderStatusById,
    openCodePreparationEvidence,
    capturedReadiness
  );
  const { draftSignature, queueKey, qualifyPlan, runPreflight } = capturedReadiness;
  const launchAuthorityBlockers = launchGuard.blockers(isLaunchMode);
  const launchAuthorityBlocked = launchAuthorityBlockers.length > 0;
  useEffect(() => {
    if (!open || !isLaunchMode) return;
    props.clearProvisioningError?.(effectiveTeamName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isLaunchMode, effectiveTeamName]);

  useEffect(() => {
    if (submissionFence.busy) return;
    if (
      !open ||
      !isLaunchMode ||
      !resumeSource.canFreshPreflight ||
      continuationMode === 'resume' ||
      !launchPreflightSelectionReady
    ) {
      prepareRequestSeqRef.current += 1;
      lastPrepareProviderSignatureByIdRef.current.clear();
      prepareProviderRequestSeqByIdRef.current.clear();
      prepareWarningsByProviderIdRef.current.clear();
      if (prepareState !== 'idle') {
        setPrepareState('idle');
        setPrepareMessage(null);
        setPrepareWarnings([]);
        prepareChecksRef.current = [];
        setPrepareChecks([]);
      }
      return;
    }
    if (prepareState === 'idle') {
      setPrepareState('loading');
      setPrepareMessage(t('launch.prepare.checkingProviders'));
      return;
    }

    if (typeof (retained?.prepareProvisioning ?? api.teams.prepareProvisioning) !== 'function') {
      prepareRequestSeqRef.current += 1;
      lastPrepareProviderSignatureByIdRef.current.clear();
      prepareProviderRequestSeqByIdRef.current.clear();
      prepareWarningsByProviderIdRef.current.clear();
      setPrepareState('failed');
      setPrepareWarnings([]);
      prepareChecksRef.current = [];
      setPrepareChecks([]);
      setPrepareMessage(t('launch.prepare.unsupportedPreload'));
      return;
    }
    const selectedProviderIdSet = new Set(selectedMemberProviders);
    for (const providerId of Array.from(lastPrepareProviderSignatureByIdRef.current.keys())) {
      if (!selectedProviderIdSet.has(providerId)) {
        lastPrepareProviderSignatureByIdRef.current.delete(providerId);
        prepareProviderRequestSeqByIdRef.current.delete(providerId);
        prepareWarningsByProviderIdRef.current.delete(providerId);
      }
    }
    const loadingProviderIds = selectedMemberProviders.filter((providerId) =>
      runtimeProviderLoadingById.get(providerId)
    );
    const providerPlans = buildProviderPreparePlans({
      context: { kind: 'team', teamName: effectiveTeamName },
      cwd: effectiveCwd,
      providerIds: selectedMemberProviders,
      selectedModelChecksByProvider,
      backendSummaryByProvider: runtimeBackendSummaryByProviderRef.current,
      limitContext: effectiveAnthropicRuntimeLimitContext,
      runtimeProviderStatusById,
      cachedModelResultsByCacheKey: prepareModelResultsCacheRef.current,
      invalidationEpochByProviderId: prepareProviderInvalidationEpochById,
    }).map(qualifyPlan);
    const changedPlans = providerPlans.filter(
      (plan) =>
        !runtimeProviderLoadingById.get(plan.providerId) &&
        lastPrepareProviderSignatureByIdRef.current.get(plan.providerId) !== plan.requestSignature
    );
    const loadingMessage = getProvisioningProviderProgressMessage(
      [...loadingProviderIds, ...changedPlans.map((plan) => plan.providerId)],
      selectedMemberProviders.length,
      t
    );
    const commitChecks = (nextChecks: ProvisioningProviderCheck[]): void => {
      prepareChecksRef.current = nextChecks;
      setPrepareChecks(nextChecks);
    };
    const applyPrepareOutcome = (
      nextChecks: ProvisioningProviderCheck[],
      pendingMessage: string | null
    ): void => {
      const selectedWarnings = selectedMemberProviders.flatMap(
        (providerId) => prepareWarningsByProviderIdRef.current.get(providerId) ?? []
      );
      setPrepareWarnings(selectedWarnings);
      if (nextChecks.some((check) => check.status === 'pending' || check.status === 'checking')) {
        setPrepareState('loading');
        setPrepareMessage(pendingMessage);
        return;
      }
      const anyFailure = nextChecks.some((check) => check.status === 'failed');
      const anyNotes =
        selectedWarnings.length > 0 || nextChecks.some((check) => check.status === 'notes');
      const failureMessage =
        getPrimaryProvisioningFailureDetail(nextChecks) ??
        t('launch.prepare.someProvidersNeedAttention');
      setPrepareState(anyFailure ? 'failed' : 'ready');
      setPrepareMessage(
        anyFailure
          ? failureMessage
          : anyNotes
            ? t('launch.prepare.readyWithNotes')
            : t('launch.prepare.ready')
      );
    };
    let checks = alignProvisioningChecks(prepareChecksRef.current, selectedMemberProviders);
    for (const providerId of loadingProviderIds) {
      const current = providerPlans.find(
        (plan) => plan.providerId === providerId
      )?.requestSignature;
      const previous = lastPrepareProviderSignatureByIdRef.current.get(providerId);
      if (isSameProviderPrepareAttempt(previous, current)) continue;
      lastPrepareProviderSignatureByIdRef.current.delete(providerId);
      prepareProviderRequestSeqByIdRef.current.delete(providerId);
      prepareWarningsByProviderIdRef.current.delete(providerId);
      checks = updateProviderCheck(checks, providerId, {
        status: 'checking',
        backendSummary: runtimeBackendSummaryByProviderRef.current.get(providerId) ?? null,
        details: [
          `${getProviderLabel(providerId)} provider status is still loading. Model checks will start automatically.`,
        ],
        supportDiagnostics: undefined,
      });
    }
    for (const plan of changedPlans) {
      checks = updateProviderCheck(checks, plan.providerId, {
        status: plan.selectedModelIds.length > 0 ? plan.cachedSnapshot.status : 'checking',
        backendSummary: plan.backendSummary,
        details: plan.cachedSnapshot.details,
        supportDiagnostics: undefined,
      });
      prepareWarningsByProviderIdRef.current.delete(plan.providerId);
    }
    commitChecks(checks);
    applyPrepareOutcome(
      checks,
      changedPlans.length > 0
        ? loadingMessage
        : (prepareMessageRef.current ??
            getProvisioningProviderProgressMessage([], selectedMemberProviders.length, t))
    );
    if (changedPlans.length === 0) {
      return;
    }
    const generation = prepareRequestSeqRef.current;
    const runningPlans = changedPlans.map((plan) => {
      const requestSeq = (prepareProviderRequestSeqByIdRef.current.get(plan.providerId) ?? 0) + 1;
      prepareProviderRequestSeqByIdRef.current.set(plan.providerId, requestSeq);
      lastPrepareProviderSignatureByIdRef.current.set(plan.providerId, plan.requestSignature);
      return { ...plan, requestSeq, preparationId: submissionFence.preparationId };
    });
    const isPlanCurrent = (plan: ProviderPreparePlan & { requestSeq: number }): boolean =>
      prepareRequestSeqRef.current === generation &&
      lastPrepareProviderSignatureByIdRef.current.get(plan.providerId) === plan.requestSignature &&
      prepareProviderRequestSeqByIdRef.current.get(plan.providerId) === plan.requestSeq;
    if (prepareQueueRef.current.key !== queueKey)
      prepareQueueRef.current = { key: queueKey, tail: Promise.resolve() };
    const capturedQueue = prepareQueueRef.current;
    void (async () => {
      await Promise.all(
        runningPlans.map(async (plan) => {
          let finishCapturedCheck: (() => void) | undefined;
          if (isHostTeamSelectionKey(effectiveTeamName)) {
            // Main's foreground check owns cleanup before the next provider admission.
            const previous = capturedQueue.tail;
            capturedQueue.tail = new Promise<void>((resolve) => {
              finishCapturedCheck = resolve;
            });
            await previous;
          }
          try {
            if (!isPlanCurrent(plan)) return;
            const prepResult = await runPreflight(plan, {
              cwd: effectiveCwd,
              providerId: plan.providerId,
              selectedModelIds: plan.selectedModelIds,
              selectedModelChecks: plan.selectedModelChecks,
              prepareProvisioning: bindTeamProvisioningContext(
                retained?.prepareProvisioning ?? api.teams.prepareProvisioning,
                {
                  kind: 'team',
                  teamName: effectiveTeamName,
                  selectedModelChecks: plan.selectedModelChecks,
                  preparationId: plan.preparationId,
                }
              ),
              limitContext: effectiveAnthropicRuntimeLimitContext,
              cachedModelResultsById: plan.cachedModelResultsById,
              onModelProgress: ({ status, details }) => {
                if (!isPlanCurrent(plan)) {
                  return;
                }
                const nextChecks = updateProviderCheck(prepareChecksRef.current, plan.providerId, {
                  status,
                  backendSummary: plan.backendSummary,
                  details,
                  supportDiagnostics: undefined,
                });
                commitChecks(nextChecks);
                applyPrepareOutcome(nextChecks, loadingMessage);
              },
            });
            if (!isPlanCurrent(plan)) {
              return;
            }
            prepareWarningsByProviderIdRef.current.set(
              plan.providerId,
              prepResult.warnings.map(
                (warning) => `${getProviderLabel(plan.providerId)}: ${warning}`
              )
            );
            prepareModelResultsCacheRef.current.set(
              plan.cacheKey,
              mergeReusableProviderPrepareModelResults(
                prepareModelResultsCacheRef.current.get(plan.cacheKey),
                prepResult.modelResultsById
              )
            );
            storeShortLivedProviderPrepareModelResults({
              providerId: plan.providerId,
              cacheKey: plan.cacheKey,
              modelResultsById: prepResult.modelResultsById,
            });
            const nextChecks = updateProviderCheck(prepareChecksRef.current, plan.providerId, {
              status: prepResult.status,
              capturedTeamReadiness: prepResult.capturedTeamReadiness,
              capturedTeamDraftSignature: prepResult.capturedTeamDraftSignature,
              backendSummary: plan.backendSummary,
              details: prepResult.details,
              experimentalOverrideAvailable: prepResult.experimentalOverrideAvailable === true,
              supportDiagnostics: prepResult.supportDiagnostics,
            });
            commitChecks(nextChecks);
            applyPrepareOutcome(nextChecks, loadingMessage);
          } catch (error) {
            if (!isPlanCurrent(plan)) {
              return;
            }
            const failureMessage =
              error instanceof Error ? error.message : t('launch.prepare.failed');
            const nextChecks = updateProviderCheck(prepareChecksRef.current, plan.providerId, {
              status: 'failed',
              backendSummary: plan.backendSummary,
              details: [failureMessage],
              supportDiagnostics: undefined,
            });
            prepareWarningsByProviderIdRef.current.delete(plan.providerId);
            commitChecks(nextChecks);
            applyPrepareOutcome(nextChecks, failureMessage);
          } finally {
            finishCapturedCheck?.();
          }
        })
      );
    })();
  }, [
    retained,
    open,
    isLaunchMode,
    continuationMode,
    resumeSource.canFreshPreflight,
    prepareState,
    launchPreflightSelectionReady,
    isSubmitting,
    submissionFence,
    effectiveCwd,
    effectiveTeamName,
    effectiveAnthropicRuntimeLimitContext,
    prepareProviderInvalidationEpochById,
    draftSignature,
    queueKey,
    qualifyPlan,
    runPreflight,
    runtimeProviderLoadingById,
    runtimeProviderStatusById,
    selectedMemberProviders,
    selectedModelChecksByProvider,
    selectedModelChecksByProviderSignature,
    t,
  ]);

  // Shared effects: projects
  const repositoryGroups = useStore(useShallow((s) => s.repositoryGroups));
  const shouldDeferProjectListLoad =
    isLaunchMode &&
    !projectsLoadRequested &&
    typeof defaultProjectPath === 'string' &&
    defaultProjectPath.length > 0 &&
    !isEphemeralProjectPath(defaultProjectPath);
  const requestProjectListLoad = useCallback(() => {
    setProjectsLoadRequested(true);
  }, []);

  useEffect(() => {
    if (!open) {
      setProjectsLoadRequested(false);
      return;
    }
    if (shouldDeferProjectListLoad && defaultProjectPath) {
      setProjects([syntheticProjectFromPath(defaultProjectPath)]);
      setProjectsLoading(false);
      setProjectsError(null);
      return;
    }
    setProjectsLoading(true);
    setProjectsError(null);
    let cancelled = false;
    void (async () => {
      try {
        const nextProjects = await loadProjectPathProjects({
          defaultProjectPath,
          repositoryGroups,
        });
        if (cancelled) return;
        setProjects(nextProjects);
      } catch (error) {
        if (cancelled) return;
        setProjectsError(
          error instanceof Error ? error.message : t('launch.errors.loadProjectsFailed')
        );
        setProjects([]);
      } finally {
        if (!cancelled) setProjectsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, repositoryGroups, defaultProjectPath, shouldDeferProjectListLoad, t]);

  // Pre-select defaultProjectPath (launch mode) or first project

  useEffect(() => {
    if (!open) {
      appliedDefaultProjectPathRef.current = null;
      return;
    }
    if (cwdMode !== 'project') return;
    const nextSelection = resolvePreferredProjectPathSelection({
      projects,
      selectedProjectPath,
      defaultProjectPath,
      appliedDefaultProjectPath: appliedDefaultProjectPathRef.current,
    });
    if (!nextSelection) return;
    appliedDefaultProjectPathRef.current = nextSelection.appliedDefaultProjectPath;
    if (normalizePath(selectedProjectPath) !== normalizePath(nextSelection.selectedProjectPath)) {
      setSelectedProjectPath(nextSelection.selectedProjectPath);
    }
  }, [open, cwdMode, projects, selectedProjectPath, defaultProjectPath, setSelectedProjectPath]);

  // Ephemeral paths are cleared; a deleted project stays selected so the picker can
  // mark it and explain why launch is blocked instead of silently switching projects.
  useEffect(() => {
    if (open && cwdMode === 'project' && isEphemeralProjectPath(selectedProjectPath)) {
      setSelectedProjectPath('');
    }
  }, [open, cwdMode, selectedProjectPath, setSelectedProjectPath]);

  // Pre-warm file list cache so @-mention file search is instant
  useFileListCacheWarmer(effectiveCwd || null);

  // Launch-only: conflict detection

  const activeTeams = isLaunchMode ? props.activeTeams : undefined;

  const conflictingTeam = useMemo(() => {
    if (!isLaunchMode || !activeTeams?.length || !effectiveCwd) return null;
    const norm = normalizePath(effectiveCwd);
    return (
      activeTeams.find(
        (t) => t.teamName !== effectiveTeamName && normalizePath(t.projectPath) === norm
      ) ?? null
    );
  }, [isLaunchMode, activeTeams, effectiveCwd, effectiveTeamName]);

  useEffect(() => {
    setConflictDismissed(false);
  }, [conflictingTeam?.teamName, effectiveCwd]);

  // Mention suggestions (shared — from props in launch, from store in schedule)

  const { suggestions: taskSuggestions } = useTaskSuggestions(null);
  const { suggestions: teamMentionSuggestions } = useTeamSuggestions(null);
  const memberColorMap = useMemo(
    () => buildMemberDraftColorMap(membersDrafts, members),
    [membersDrafts, members]
  );
  const mentionSuggestions = useMemo<MentionSuggestion[]>(
    () => buildMemberDraftSuggestions(membersDrafts, memberColorMap),
    [memberColorMap, membersDrafts]
  );

  // Launch-only: internal args preview
  const internalArgs = useMemo(() => {
    if (!isLaunchMode) return [];
    const args: string[] = [];
    args.push('--input-format', 'stream-json', '--output-format', 'stream-json');
    args.push('--verbose', '--setting-sources', 'user,project,local');
    args.push('--mcp-config', '<auto>', '--disallowedTools', APP_TEAM_RUNTIME_DISALLOWED_TOOLS);
    if (skipPermissions) args.push('--dangerously-skip-permissions');
    const model = computeEffectiveTeamModel(
      effectiveSelectedModel,
      effectiveAnthropicRuntimeLimitContext,
      selectedProviderId,
      runtimeProviderStatusById.get(selectedProviderId)
    );
    if (model) args.push('--model', model);
    const effectiveEffort =
      selectedProviderId === 'anthropic'
        ? selectedEffortForCurrentSelection || anthropicRuntimeSelection?.defaultEffort || ''
        : selectedEffortForCurrentSelection;
    if (effectiveEffort) args.push('--effort', effectiveEffort);
    if (selectedProviderId === 'anthropic') {
      const fastSettings = anthropicFastModeResolution?.resolvedFastMode
        ? { fastMode: true, fastModePerSessionOptIn: false }
        : { fastMode: false };
      args.push('--settings', JSON.stringify(fastSettings));
    } else if (selectedProviderId === 'codex') {
      args.push(...buildCodexFastModeArgs(codexFastModeResolution?.resolvedFastMode));
    }
    return args;
  }, [
    anthropicFastModeResolution?.resolvedFastMode,
    anthropicRuntimeSelection?.defaultEffort,
    codexFastModeResolution?.resolvedFastMode,
    isLaunchMode,
    skipPermissions,
    effectiveSelectedModel,
    effectiveAnthropicRuntimeLimitContext,
    selectedEffortForCurrentSelection,
    selectedProviderId,
    runtimeProviderStatusById,
  ]);

  const launchOptionalSummary = useMemo(() => {
    if (!isLaunchMode) return [];
    const summary: string[] = [];
    if (promptDraft.value.trim()) summary.push('Lead prompt');
    const worktreeMemberCount = effectiveMemberDrafts.filter(
      (member) => !member.removedAt && member.isolation === 'worktree'
    ).length;
    if (worktreeMemberCount > 0) {
      summary.push(
        `${worktreeMemberCount} teammate worktree${worktreeMemberCount === 1 ? '' : 's'}`
      );
    }
    summary.push(`Provider: ${getProviderLabel(selectedProviderId)}`);
    if (selectedModel) summary.push(`Model: ${selectedModel}`);
    if (selectedEffortForCurrentSelection) {
      summary.push(`Effort: ${selectedEffortForCurrentSelection}`);
    }
    if (selectedProviderId === 'anthropic' || selectedProviderId === 'codex') {
      if (selectedFastMode === 'on') summary.push('Fast mode');
      else if (selectedFastMode === 'off') summary.push('Fast disabled');
      else if (selectedProviderId === 'anthropic' && anthropicProviderFastModeDefault) {
        summary.push('Fast default');
      }
    }
    if (effectiveAnthropicRuntimeLimitContext) {
      summary.push('Anthropic limited to 200K context');
    }
    if (skipPermissions) summary.push('Auto-approve tools');
    summary.push('Fresh lead session');
    if (worktreeEnabled && worktreeName.trim()) summary.push(`Worktree: ${worktreeName.trim()}`);
    if (customArgs.trim()) summary.push('Custom CLI args');
    return summary;
  }, [
    isLaunchMode,
    effectiveMemberDrafts,
    promptDraft.value,
    selectedModel,
    selectedProviderId,
    selectedEffortForCurrentSelection,
    selectedFastMode,
    anthropicProviderFastModeDefault,
    effectiveAnthropicRuntimeLimitContext,
    skipPermissions,
    worktreeEnabled,
    worktreeName,
    customArgs,
  ]);

  // Validation

  const validationErrors = validateScheduleForm({
    isSchedule,
    usesSavedTeamRuntime: usesSavedTeamRuntime && !(projectScope && !isEditing),
    mode: scheduleExecutionMode,
    targetMember: scheduleTargetMember,
    team: teamByName[effectiveTeamName],
    teamName: effectiveTeamName,
    prompt: promptDraft.value,
    cronExpression,
    timezone,
    cwd: effectiveCwd,
    selectedProjectPathDeleted,
    isCustomCwd: cwdMode === 'custom',
    customFolderBlocksSubmit: customProjectFolder.blocksSubmit,
    worktreeGitBlockingMessage,
    rosterUnavailable: t('members.list.unavailable'),
    recipientUnavailable: t('messages.manualQueue.recipientUnavailable'),
  });
  // On the Host path the captured Host checks every selected model itself (pending or proven), and the
  // launch guard stays blocked until that proof exists. The status-based availability check cannot know
  // model availability there, so it must not be shown or enforced.
  const hostVerifiedSelection = isLaunchMode && isHostTeamSelectionKey(effectiveTeamName);
  const modelValidationError = useMemo(
    () =>
      gatewayBindings.error ??
      (isLaunchMode ? openCodeDefaultSelectionError : null) ??
      getDialogTeamModelValidationError({
        selectedProviderId,
        selectedModel,
        members: effectiveMemberDrafts,
        validateMembers: isLaunchMode,
        runtimeProviderStatusById,
        runtimeProviderLoadingById,
        ...openCodeLocalModelScope,
        openCodeProviderScopedStatusBySourceId,
      }),
    [
      gatewayBindings,
      effectiveMemberDrafts,
      isLaunchMode,
      openCodeDefaultSelectionError,
      openCodeLocalModelScope,
      openCodeProviderScopedStatusBySourceId,
      runtimeProviderLoadingById,
      runtimeProviderStatusById,
      selectedModel,
      selectedProviderId,
    ]
  );
  const leadModelIssueText = useMemo(() => {
    const issue = getProvisioningModelIssue(
      prepareChecks,
      selectedProviderId,
      effectiveLeadRuntimeModel || selectedModel
    );
    return issue?.reason ?? issue?.detail ?? null;
  }, [effectiveLeadRuntimeModel, prepareChecks, selectedModel, selectedProviderId]);
  const memberModelIssueById = getDialogMemberModelIssues({
    members: effectiveMemberDrafts,
    selectedProviderId,
    prepareChecks,
    syncModelsWithLead,
    leadModelIssueText,
    gatewayBoundMemberNames: gatewayBindings.boundMemberNames,
    validateMembers: isLaunchMode,
  });
  const hasInvalidLaunchMemberNames = useMemo(
    () =>
      isLaunchMode &&
      membersDrafts.some(
        (member) => !member.name.trim() || validateMemberNameInline(member.name.trim()) !== null
      ),
    [isLaunchMode, membersDrafts]
  );
  const hasDuplicateLaunchMemberNames = useMemo(() => {
    if (!isLaunchMode) return false;
    const activeNames = membersDrafts
      .map((member) => member.name.trim().toLowerCase())
      .filter(Boolean);
    return new Set(activeNames).size !== activeNames.length;
  }, [isLaunchMode, membersDrafts]);

  const provisioningError = isLaunchMode ? props.provisioningError : null;
  const activeError =
    localError ??
    (!isSchedule || isEditing || scheduleFormTouched ? validationErrors[0] : null) ??
    (usesSavedTeamRuntime || hostVerifiedSelection ? null : modelValidationError) ??
    provisioningError;
  const effectivePrepare = useMemo(
    () =>
      deriveEffectiveProvisioningPrepareState({
        state: prepareState,
        message: prepareMessage,
        warnings: prepareWarnings,
        checks: prepareChecks,
        t,
      }),
    [prepareChecks, prepareMessage, prepareState, prepareWarnings, t]
  );
  const presentedPrepareState = useProvisioningPreparePresentationState(
    effectivePrepare.state,
    open
  );
  const {
    available: experimentalLocalModelOverrideAvailable,
    enabled: experimentalLocalModelOverrideEnabled,
  } = resolveExperimentalLocalModelOverride({
    active: isLaunchMode && effectivePrepare.state === 'failed',
    checks: prepareChecks,
    checked: allowExperimentalLocalModels,
  });
  const prepareBlocksLaunch =
    isLaunchMode && effectivePrepare.state === 'failed' && !experimentalLocalModelOverrideEnabled;
  const canSkipPreflight = () =>
    isLaunchMode &&
    optionalPreflight.canSkipProviderPreflight(
      prepareState,
      selectedMemberProviders,
      runtimeProviderStatusById,
      runtimeProviderLoadingById,
      prepareChecksRef.current,
      Date.now(),
      loadingCliStatus?.providers
    );
  const rejectProviderLaunch = () => setLocalError(t('launch.prepare.failed'));
  const showCodexReconnectPrompt = shouldShowCodexReconnectPrompt({
    effectiveCliStatus,
    selectedProviderIds: selectedMemberProviders,
    prepareMessage: effectivePrepare.message,
    prepareChecks,
  });
  const launchInFlight = useStore((s) =>
    isLaunchMode && effectiveTeamName ? isTeamProvisioningActive(s, effectiveTeamName) : false
  );

  useEffect(() => {
    if (!open || !effectiveTeamName || !launchInFlight) return;
    if (continuationMode === 'resume' || !resumeSource.canFreshPreflight) return;

    openTeamTab(effectiveTeamName, effectiveCwd || defaultProjectPath);
    closeDialog();
  }, [
    closeDialog,
    continuationMode,
    defaultProjectPath,
    effectiveCwd,
    effectiveTeamName,
    launchInFlight,
    open,
    openTeamTab,
    resumeSource.canFreshPreflight,
  ]);

  const launchSubmission = buildLaunchDialogSubmission({
    runtimeSelectionVersion,
    teamName: effectiveTeamName,
    cwd: effectiveCwd,
    prompt: promptDraft.value,
    providerId: selectedProviderId,
    providerBackendId: selectedProviderBackendId,
    providerStatus: runtimeProviderStatusById.get(selectedProviderId),
    model: effectiveSelectedModel,
    effort: selectedEffortForCurrentSelection,
    fastMode: selectedFastMode,
    syncModelsWithLead: relaunchInheritedSync,
    limitContext: effectiveAnthropicRuntimeLimitContext,
    skipPermissions,
    allowExperimentalLocalModels: experimentalLocalModelOverrideEnabled,
    worktreeEnabled,
    worktreeName,
    customArgs,
    members: effectiveMemberDrafts,
  });
  const resume = resumeSource.qualify({
    hydrated: !ownerHydrationPending && hydrationRef.current.key === savedLaunchSource.key,
    sourceRevision: hydrationSourceRevision.current,
    edited: hydrationRef.current.dirty,
    formSignature: JSON.stringify(launchSubmission),
    onReady: closeDialog,
  });

  const handleSubmit = (): void => {
    if (gatewayBindings.pending) return;
    if (ownerHydrationPending) return;
    if (resume.selected) {
      void resume
        .submit()
        .catch((error: unknown) =>
          setLocalError(
            error instanceof Error ? error.message : 'Original Resume status unavailable.'
          )
        );
      return;
    }
    if (submissionFence.busy || isSubmitting || launchInFlight) return;
    if (runtimeSelectionUnresolved && !usesSavedTeamRuntime) {
      setLocalError('Choose a team provider before launching');
      return;
    }
    if (prepareState === 'loading' && !canSkipPreflight()) return;
    if (validationErrors.length > 0) {
      setLocalError(validationErrors[0]);
      return;
    }
    if (modelValidationError && !usesSavedTeamRuntime && !hostVerifiedSelection) {
      setLocalError(modelValidationError);
      return;
    }
    if (prepareBlocksLaunch) {
      setLocalError(effectivePrepare.message ?? t('launch.prepare.failed'));
      return;
    }
    if (isLaunchMode && teammateRuntimeCompatibility.blocksSubmission) {
      setLocalError(teammateRuntimeCompatibility.message);
      return;
    }
    if (isLaunchMode && !effectiveCwd) {
      setLocalError(t('launch.validation.selectWorkingDirectory'));
      return;
    }
    if (
      isLaunchMode &&
      membersDrafts.some(
        (member) => !member.name.trim() || validateMemberNameInline(member.name.trim()) !== null
      )
    ) {
      setLocalError(t('launch.validation.fixMemberNames'));
      return;
    }
    if (isLaunchMode) {
      const activeNames = membersDrafts
        .map((member) => member.name.trim().toLowerCase())
        .filter(Boolean);
      if (new Set(activeNames).size !== activeNames.length) {
        setLocalError(t('launch.validation.memberNamesUnique'));
        return;
      }
    }
    if (isLaunchMode && (prepareState === 'idle' || !launchPreflightSelectionReady)) return;
    if (launchGuard.reject(isLaunchMode && !canSkipPreflight(), rejectProviderLaunch)) return;
    if (!submissionFence.acquire(prepareRequestSeqRef)) return;
    setLocalError(null);
    setIsSubmitting(true);

    void (async () => {
      try {
        if (isLaunchMode) {
          await gatewayBindings.run(
            () =>
              submitTeam(
                props,
                capturedReadiness.captureForSubmit(launchSubmission.request),
                launchSubmission.members,
                effectiveSelectedModel,
                api.teams.replaceMembers,
                () =>
                  gatewayBindings.markSaved(launchSubmission.members.map((member) => member.name))
              ),
            []
          );
          openTeamTab(effectiveTeamName, effectiveCwd || defaultProjectPath);
          closeDialog();
        } else {
          // Whole-team schedules must use the saved team launch profile, never
          // a legacy one-shot cwd or unsaved renderer project selection.
          const savedTeam = usesSavedTeamRuntime
            ? await api.teams.getSavedRequest(effectiveTeamName)
            : null;
          if (usesSavedTeamRuntime && (!savedTeam?.cwd?.trim() || !savedTeam.providerId)) {
            throw new Error(t('launch.schedule.teamPathMissing'));
          }
          const oldPrompt = savedTeam?.prompt?.trim() ?? '';
          const reviewedSavedPrompt = Boolean(
            oldPrompt &&
            (schedule?.reviewedSavedPrompt === true ||
              (savedPromptReview?.teamName === effectiveTeamName &&
                savedPromptReview.prompt === oldPrompt &&
                savedPromptReview.confirmed))
          );
          if (isTaskFirstSchedule && oldPrompt && !reviewedSavedPrompt) {
            setSavedPromptReview({
              teamName: effectiveTeamName,
              prompt: oldPrompt,
              confirmed: false,
            });
            return;
          }
          const parsedBudget = maxBudgetUsd ? parseFloat(maxBudgetUsd) : undefined;
          const scheduleModel = resolvePersistedTeamModel({
            model: computeEffectiveTeamModel(
              effectiveSelectedModel,
              false,
              selectedProviderId,
              runtimeProviderStatusById.get(selectedProviderId)
            ),
            selectedModel: effectiveSelectedModel,
            providerId: selectedProviderId,
            globalStatus: globalRuntimeProviderStatusById.get('anthropic'),
            scopedStatus: runtimeProviderStatusById.get(selectedProviderId),
            projectSelectionReady: launchPreflightSelectionReady,
            probedCwd: effectiveCwd,
            persistedCwd: effectiveCwd,
            limitContext: false,
          });
          const explicitScheduleEffort = selectedEffortForCurrentSelection
            ? (selectedEffortForCurrentSelection as EffortLevel)
            : undefined;
          const scheduleEffort =
            selectedProviderId === 'anthropic'
              ? (explicitScheduleEffort ?? anthropicRuntimeSelection?.defaultEffort ?? undefined)
              : explicitScheduleEffort;
          // Preserve unchanged legacy runtime fields, including omitted options.
          const launchConfig = resolveScheduleLaunchConfig({
            schedule,
            mode: scheduleExecutionMode,
            taskFirst: isTaskFirstSchedule,
            savedTeam,
            edited: scheduleRuntimeEditedRef.current,
            proposed: {
              cwd: scheduleCwd(savedTeam, schedule, effectiveCwd, projectScope),
              prompt: promptDraft.value.trim(),
              providerId: selectedProviderId,
              providerBackendId: selectedProviderBackendId,
              model: scheduleModel,
              effort: scheduleEffort,
              fastMode:
                selectedProviderId === 'anthropic' || selectedProviderId === 'codex'
                  ? selectedFastMode
                  : undefined,
              resolvedFastMode:
                selectedProviderId === 'anthropic'
                  ? (anthropicFastModeResolution?.resolvedFastMode ?? false)
                  : selectedProviderId === 'codex'
                    ? (codexFastModeResolution?.resolvedFastMode ?? false)
                    : undefined,
              skipPermissions,
            },
          });

          if (!usesSavedTeamRuntime && !supportsScheduleLimits) {
            launchConfig.allowedTools = [];
            launchConfig.disallowedTools = [];
          }

          if (isEditing && schedule) {
            const patch: UpdateSchedulePatch = {
              ...(scheduleExecutionMode !== 'legacy'
                ? { executionMode: scheduleExecutionMode, targetMember: scheduleTargetMember }
                : {}),
              label: schedLabel.trim() || undefined,
              cronExpression: cronExpression.trim(),
              timezone,
              warmUpMinutes: scheduleExecutionMode === 'legacy' ? warmUpMinutes : 0,
              maxTurns: usesSavedTeamRuntime
                ? schedule.maxTurns
                : supportsScheduleLimits
                  ? maxTurns
                  : null,
              maxBudgetUsd: usesSavedTeamRuntime
                ? schedule.maxBudgetUsd
                : supportsScheduleLimits
                  ? (parsedBudget ?? null)
                  : null,
              launchConfig,
              ...(reviewedSavedPrompt && { reviewedSavedPrompt: true as const }),
            };
            await updateSchedule(schedule.id, patch);
          } else {
            const input: CreateScheduleInput = {
              teamName: effectiveTeamName,
              executionMode: scheduleExecutionMode === 'team' ? 'team' : 'agent',
              ...(isTaskFirstSchedule ? { taskFirst: true as const } : {}),
              ...(reviewedSavedPrompt && { reviewedSavedPrompt: true as const }),
              targetMember: scheduleTargetMember,
              label: schedLabel.trim() || undefined,
              cronExpression: cronExpression.trim(),
              timezone,
              warmUpMinutes: scheduleExecutionMode === 'legacy' ? warmUpMinutes : 0,
              maxTurns: isTaskFirstSchedule ? 50 : supportsScheduleLimits ? maxTurns : undefined,
              maxBudgetUsd:
                isTaskFirstSchedule || !supportsScheduleLimits ? undefined : parsedBudget,
              launchConfig,
            };
            await createSchedule(input);
          }
          closeDialog();
        }
      } catch (err) {
        optionalPreflight.resumeInterruptedProviderPreflight(
          prepareChecksRef.current,
          lastPrepareProviderSignatureByIdRef.current
        );
        const message =
          err instanceof Error
            ? err.message
            : isSchedule
              ? t('launch.errors.saveScheduleFailed')
              : isRelaunch
                ? t('launch.errors.relaunchFailed')
                : t('launch.errors.launchFailed');
        setLocalError(message);
        if (isLaunchMode) {
          console.error(
            isRelaunch
              ? 'Failed to relaunch team from dialog:'
              : 'Failed to launch team from dialog:',
            err
          );
        }
      } finally {
        submissionFence.release();
        setIsSubmitting(false);
      }
    })();
  };

  const isDisabled =
    gatewayBindings.pending ||
    (runtimeSelectionUnresolved && !isTeamSchedule) ||
    ownerHydrationPending ||
    (resume.selected
      ? resume.disabled
      : isLaunchMode
        ? !resumeSource.canFreshPreflight ||
          !launchPreflightSelectionReady ||
          isSubmitting ||
          launchInFlight ||
          (prepareState === 'loading' && !canSkipPreflight()) ||
          validationErrors.length > 0 ||
          (!!modelValidationError && !hostVerifiedSelection) ||
          (prepareState !== 'idle' && !canSkipPreflight() && launchGuard.blocked(isLaunchMode)) ||
          hasInvalidLaunchMemberNames ||
          hasDuplicateLaunchMemberNames ||
          prepareBlocksLaunch ||
          teammateRuntimeCompatibility.blocksSubmission
        : isSubmitting ||
          ((isEditing || scheduleFormTouched) && validationErrors.length > 0) ||
          (!usesSavedTeamRuntime && !!modelValidationError));
  const { dialogTitle, submitLabel, submittingLabel } = getLaunchDialogActionLabels(
    props.mode,
    isEditing,
    t
  );
  // Same disabled condition as before, split into "only checks are still running" (a click queues the
  // launch for this exact draft) and a definitive block (a click is not possible).
  const launchQueueable = isLaunchMode && !resume.selected;
  // No project to launch in is a definitive block, not something a queued click could wait out.
  const launchProjectMissing = isLaunchProjectMissing({
    effectiveCwd,
    cwdMode,
    projectsLoading,
    defaultProjectPath,
    appliedDefaultProjectPath: appliedDefaultProjectPathRef.current,
  });
  const launchDefinitelyBlocked =
    launchProjectMissing ||
    gatewayBindings.pending ||
    (runtimeSelectionUnresolved && !isTeamSchedule) ||
    ownerHydrationPending ||
    !resumeSource.canFreshPreflight ||
    isSubmitting ||
    launchInFlight ||
    validationErrors.length > 0 ||
    (!!modelValidationError && !hostVerifiedSelection) ||
    hasInvalidLaunchMemberNames ||
    hasDuplicateLaunchMemberNames ||
    prepareBlocksLaunch ||
    teammateRuntimeCompatibility.blocksSubmission;
  const launchSubmitState: QueuedSubmitState = !launchQueueable
    ? isDisabled
      ? 'blocked'
      : 'ready'
    : launchDefinitelyBlocked
      ? 'blocked'
      : !isDisabled && prepareState !== 'idle'
        ? 'ready'
        : 'pending';
  const queuedLaunch = useQueuedSubmit({
    enabled: open && launchQueueable,
    draftKey: JSON.stringify([
      effectiveTeamName,
      effectiveCwd,
      membersDrafts,
      selectedProviderId,
      selectedModel,
      selectedEffort,
      selectedFastMode,
      skipPermissions,
      relaunchInheritedSync,
      promptDraft.value,
      worktreeEnabled,
      worktreeName,
      customArgs,
      allowExperimentalLocalModels,
    ]),
    state: launchSubmitState,
    submit: handleSubmit,
    onCancel: (reason) =>
      setLocalError(
        reason === 'blocked'
          ? (effectivePrepare.message ?? t('launch.prepare.failed'))
          : reason === 'timeout'
            ? t('queuedSubmit.timeout')
            : t('queuedSubmit.draftChanged')
      ),
  });
  const handleSubmitClick = (): void => {
    if (queuedLaunch.queued) {
      queuedLaunch.cancel();
      return;
    }
    if (launchSubmitState !== 'pending') {
      handleSubmit();
      return;
    }
    setLocalError(null);
    queuedLaunch.request();
  };
  const queuedLaunchLabel =
    props.mode === 'relaunch'
      ? t('launch.actions.queuedRelaunch')
      : t('launch.actions.queuedLaunch');

  const dialogDescription = isLaunchMode ? (
    isRelaunch ? (
      <>
        {t('launch.description.relaunchPrefix')}{' '}
        <span className="font-mono font-medium">{effectiveTeamName}</span>{' '}
        {t('launch.description.relaunchSuffix')}
      </>
    ) : (
      <>
        {t('launch.description.launchPrefix')}{' '}
        <span className="font-mono font-medium">{effectiveTeamName}</span>{' '}
        {t('launch.description.launchSuffix')}
      </>
    )
  ) : isEditing ? (
    t('launch.description.editSchedule', { team: effectiveTeamName })
  ) : effectiveTeamName ? (
    t('launch.description.createScheduleForTeam', { team: effectiveTeamName })
  ) : (
    t('launch.description.createSchedule')
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          closeDialog();
        }
      }}
    >
      <OpenCodeSourceDirectoryProvider
        deferDiscovery
        enabled={open && isLaunchMode && multimodelEnabled}
        projectPath={effectiveCwd}
      >
        <DialogContent
          className={isSchedule ? 'max-h-[90vh] max-w-[52rem] overflow-y-auto' : 'max-w-[52rem]'}
        >
          <ScopedCatalogLoaders configuration={openCodeCatalogLoaderConfiguration} />
          <DialogHeader>
            <DialogTitle className="text-sm">{dialogTitle}</DialogTitle>
            <DialogDescription className="text-xs">{dialogDescription}</DialogDescription>
          </DialogHeader>
          {isRelaunch ? (
            <div
              className="rounded-md border p-3 text-xs"
              style={{
                backgroundColor: 'var(--warning-bg)',
                borderColor: 'var(--warning-border)',
                color: 'var(--warning-text)',
              }}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium">{t('launch.relaunchWarning.title')}</p>
                  <p className="opacity-80">{t('launch.relaunchWarning.description')}</p>
                </div>
              </div>
            </div>
          ) : null}
          <HostTeamResumeSection controls={resume.controls} />

          {/* Launch-only: Conflict warning */}
          {isLaunchMode && conflictingTeam && !conflictDismissed ? (
            <div
              className="rounded-md border p-3 text-xs"
              style={{
                backgroundColor: 'var(--warning-bg)',
                borderColor: 'var(--warning-border)',
                color: 'var(--warning-text)',
              }}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium">
                    {t('launch.conflict.title', { team: conflictingTeam.displayName })}
                  </p>
                  <p className="opacity-80">{t('launch.conflict.description')}</p>
                  <p className="text-[11px] opacity-70">
                    {t('launch.conflict.workingDirectory')}{' '}
                    <span className="font-mono">{effectiveCwd}</span>
                  </p>
                </div>
                <button
                  type="button"
                  className="shrink-0 rounded p-0.5 opacity-60 transition-colors hover:opacity-100"
                  onClick={() => setConflictDismissed(true)}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>
          ) : null}
          <fieldset
            disabled={ownerHydrationPending}
            aria-busy={ownerHydrationPending}
            className="space-y-4"
          >
            {needsTeamSelector ? (
              <div className="space-y-1.5">
                <Label className="text-xs">{t('launch.schedule.team')}</Label>
                <Combobox
                  options={teamOptions}
                  value={selectedTeamName}
                  onValueChange={(name) => {
                    setSelectedTeamName(name);
                    setScheduleFormTouched(true);
                    setLocalError(null);
                  }}
                  placeholder={t('launch.schedule.selectTeam')}
                  searchPlaceholder={t('launch.schedule.searchTeams')}
                  emptyMessage={
                    teamOptions.length === 0
                      ? t('launch.schedule.noTeams')
                      : t('launch.schedule.noMatches')
                  }
                  disabled={teamOptions.length === 0}
                  renderOption={(option, isSelected) => {
                    const colorName = option.meta?.color as string | undefined;
                    const colorSet = colorName
                      ? getTeamColorSet(colorName)
                      : nameColorSet(option.label);
                    return (
                      <>
                        {isSelected ? (
                          <Check className="mr-2 size-3.5 shrink-0 text-[var(--color-text)]" />
                        ) : (
                          <span
                            className="mr-2 size-3.5 shrink-0 rounded-full"
                            style={{ backgroundColor: colorSet.text }}
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {isSelected ? (
                              <span
                                className="size-2 shrink-0 rounded-full"
                                style={{ backgroundColor: colorSet.text }}
                              />
                            ) : null}
                            <p className="truncate font-medium text-[var(--color-text)]">
                              {option.label}
                            </p>
                          </div>
                          {option.description ? (
                            <p className="truncate text-[var(--color-text-muted)]">
                              {option.description}
                            </p>
                          ) : null}
                        </div>
                      </>
                    );
                  }}
                />
              </div>
            ) : null}

            {isSchedule ? (
              <SmartScheduleFields
                isLight={isLight}
                expanded={schedExpanded}
                onToggle={() => setSchedExpanded((value) => !value)}
                mode={scheduleExecutionMode}
                taskFirst={isTaskFirstSchedule}
                onModeChange={(mode) => {
                  setScheduleExecutionMode(mode);
                  setScheduleFormTouched(true);
                  setLocalError(null);
                }}
                targetMember={scheduleTargetMember}
                onTargetMemberChange={(name) => {
                  setScheduleTargetMember(name);
                  setScheduleFormTouched(true);
                  setLocalError(null);
                }}
                team={teamByName[effectiveTeamName]}
                label={schedLabel}
                onLabelChange={setSchedLabel}
                cronExpression={cronExpression}
                onCronExpressionChange={(expression) => {
                  setCronExpression(expression);
                  setScheduleFormTouched(true);
                  setLocalError(null);
                }}
                timezone={timezone}
                onTimezoneChange={(zone) => {
                  setTimezone(zone);
                  setScheduleFormTouched(true);
                  setLocalError(null);
                }}
                warmUpMinutes={warmUpMinutes}
                onWarmUpMinutesChange={setWarmUpMinutes}
              />
            ) : null}

            {isTaskFirstSchedule && savedPromptReview?.teamName === effectiveTeamName ? (
              <HistoricalPromptReview
                prompt={savedPromptReview.prompt}
                confirmed={savedPromptReview.confirmed}
                onConfirmedChange={(confirmed) =>
                  setSavedPromptReview((current) => current && { ...current, confirmed })
                }
              />
            ) : null}

            {!usesSavedTeamRuntime || (projectScope && !isEditing) ? (
              <LaunchTeamProjectSelector
                cwdMode={cwdMode}
                onCwdModeChange={(mode) => {
                  if (projectPermissionTeamName !== undefined && mode !== cwdMode)
                    setSkipPermissions(false);
                  setCwdMode(mode);
                }}
                selectedProjectPath={selectedProjectPath}
                onSelectedProjectPathChange={(path) => {
                  requireExplicitPermissionsForOtherProject(path);
                  setSelectedProjectPath(path);
                }}
                customCwd={customCwd}
                onCustomCwdChange={(path) => {
                  requireExplicitPermissionsForOtherProject(path);
                  setCustomCwd(path);
                }}
                markEdited={markLaunchEdited}
                projects={projects}
                projectsLoading={projectsLoading}
                projectsError={projectsError}
                onProjectsDropdownOpen={requestProjectListLoad}
                customFolder={customProjectFolder}
              />
            ) : null}

            {isLaunchMode ? (
              <OptionalSettingsSection
                title={
                  isRelaunch
                    ? t('launch.optionalSettings.relaunchTitle')
                    : t('launch.optionalSettings.title')
                }
                description={
                  isRelaunch
                    ? t('launch.optionalSettings.relaunchDescription')
                    : t('launch.optionalSettings.description')
                }
                summary={launchOptionalSummary}
              >
                <div className="space-y-4">
                  {providerControlsReady && selectedProviderId === 'anthropic' ? (
                    <div className="space-y-2">
                      <AnthropicFastModeSelector
                        value={selectedFastMode}
                        onValueChange={setSelectedFastMode}
                        providerFastModeDefault={anthropicProviderFastModeDefault}
                        model={selectedModel}
                        projectPath={effectiveCwd}
                        limitContext={effectiveAnthropicRuntimeLimitContext}
                        id="launch-fast-mode"
                      />
                      {anthropicRuntimeNotice ? (
                        <div className="bg-amber-500/8 flex items-start gap-2 rounded-md border border-amber-500/25 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
                          <Info className="mt-0.5 size-3.5 shrink-0 text-amber-300" />
                          <p>{anthropicRuntimeNotice}</p>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {providerControlsReady && selectedProviderId === 'codex' ? (
                    <div className="space-y-2">
                      <CodexFastModeSelector
                        value={selectedFastMode}
                        onValueChange={setSelectedFastMode}
                        model={selectedModel}
                        providerBackendId={resolveLaunchProviderBackendId(
                          'codex',
                          runtimeProviderStatusById.get('codex'),
                          previousLaunchParams?.providerBackendId ?? savedLaunchProviderBackendId
                        )}
                        id="launch-fast-mode"
                      />
                      {anthropicRuntimeNotice ? (
                        <div className="bg-amber-500/8 flex items-start gap-2 rounded-md border border-amber-500/25 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
                          <Info className="mt-0.5 size-3.5 shrink-0 text-amber-300" />
                          <p>{anthropicRuntimeNotice}</p>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {props.rosterReadOnly && (
                    <p className="text-xs text-text-muted">
                      {t('launch.projectScopedRosterReadOnly')}
                    </p>
                  )}
                  {providerControlsReady && !props.rosterReadOnly ? (
                    <TeamRosterEditorSection
                      runtimeSelectionUnresolved={runtimeSelectionUnresolved}
                      members={membersDrafts}
                      onMembersChange={setMembersDraftsFromUser}
                      teamName={effectiveTeamName}
                      gatewayBindings={gatewayBindings}
                      validateMemberName={validateMemberNameInline}
                      showWorkflow
                      showJsonEditor
                      draftKeyPrefix={`launchTeam:${effectiveTeamName}`}
                      projectPath={effectiveCwd || null}
                      taskSuggestions={taskSuggestions}
                      teamSuggestions={teamMentionSuggestions}
                      existingMembers={members}
                      defaultProviderId={selectedProviderId}
                      inheritedProviderId={selectedProviderId}
                      inheritedModel={selectedModel}
                      inheritedEffort={
                        (selectedEffortForCurrentSelection as EffortLevel) || undefined
                      }
                      inheritModelSettingsByDefault
                      lockProviderModel={runtimeSelectionUnresolved || syncModelsWithLead}
                      forceInheritedModelSettings={runtimeSelectionUnresolved || syncModelsWithLead}
                      teammatesInheritLeadModel={relaunchInheritedSync !== false}
                      modelLockReason="This teammate is synced with the lead model. Turn off sync to set a custom provider, model, or effort."
                      providerId={selectedProviderId}
                      model={selectedModel}
                      effort={(selectedEffortForCurrentSelection as EffortLevel) || undefined}
                      limitContext={effectiveAnthropicRuntimeLimitContext}
                      runtimeProviderStatusById={runtimeProviderStatusById}
                      onOpenCodeProviderScopedStatusChange={
                        handleOpenCodeProviderScopedStatusChange
                      }
                      onOpenProviderSettings={setProviderSettingsProviderId}
                      providerReadyById={providerReadyById}
                      onProviderChange={setSelectedProviderId}
                      onModelChange={setSelectedModel}
                      preserveSelectedModel
                      onEffortChange={setSelectedEffort}
                      onEffortAutoReset={autoResetSelectedEffort}
                      onLimitContextChange={setLimitContext}
                      syncModelsWithTeammates={syncModelsWithLead}
                      onSyncModelsWithTeammatesChange={setSyncModelsWithLeadFromUser}
                      showWorktreeIsolationControls
                      teammateWorktreeDefault={teammateWorktreeDefault}
                      worktreeIsolationDisabledReason={worktreeIsolationDisabledReason}
                      onTeammateWorktreeDefaultChange={setTeammateWorktreeDefaultFromUser}
                      leadWarningText={leadRuntimeWarningText}
                      memberWarningById={combinedMemberRuntimeWarningById}
                      memberErrorById={teammateRuntimeCompatibility.memberErrorById}
                      memberInfoById={memberWorktreeContinuationInfoById}
                      leadModelIssueText={leadModelIssueText}
                      memberModelIssueById={memberModelIssueById}
                      modelAdvisoryReasonByProvider={
                        shortLivedModelIssueReasons.modelAdvisoryReasonByProvider
                      }
                      modelIssueReasonByProvider={
                        shortLivedModelIssueReasons.modelIssueReasonByProvider
                      }
                      modelUnavailableReasonByProvider={
                        shortLivedModelIssueReasons.modelUnavailableReasonByProvider
                      }
                      softDeleteMembers
                      disableGeminiOption={isGeminiUiFrozen()}
                      headerBottom={
                        showRosterTeammateRuntimeCompatibility || hasSelectedWorktreeIsolation ? (
                          <div className="space-y-2">
                            {showRosterTeammateRuntimeCompatibility ? (
                              <TeammateRuntimeCompatibilityNotice
                                analysis={teammateRuntimeCompatibility}
                                onOpenDashboard={() => {
                                  closeDialog();
                                  openDashboard();
                                }}
                              />
                            ) : null}
                            {hasSelectedWorktreeIsolation ? (
                              <WorktreeGitReadinessBanner state={worktreeGitReadiness} />
                            ) : null}
                          </div>
                        ) : null
                      }
                    />
                  ) : null}

                  <div className="space-y-1.5">
                    <Label htmlFor="dialog-prompt">{t('launch.prompt.teamLeadOptional')}</Label>
                    <MentionableTextarea
                      id="dialog-prompt"
                      className="min-h-[100px] text-xs"
                      minRows={4}
                      maxRows={12}
                      value={promptDraft.value}
                      onValueChange={promptDraft.setValue}
                      suggestions={mentionSuggestions}
                      projectPath={effectiveCwd || null}
                      chips={chipDraft.chips}
                      onChipRemove={chipDraft.removeChip}
                      onFileChipInsert={chipDraft.addChip}
                      placeholder={t('launch.prompt.teamLeadPlaceholder')}
                      footerRight={
                        promptDraft.isSaved ? (
                          <span className="text-[10px] text-[var(--color-text-muted)]">
                            {t('launch.prompt.saved')}
                          </span>
                        ) : null
                      }
                    />
                  </div>

                  <div>
                    <SkipPermissionsCheckbox
                      id="dialog-skip-permissions"
                      checked={skipPermissions}
                      onCheckedChange={setSkipPermissions}
                    />
                  </div>

                  <div className="space-y-2">
                    {providerChangeForcesFreshLeadContext ? (
                      <div
                        className="rounded-md border px-3 py-2 text-xs"
                        style={{
                          backgroundColor: 'var(--warning-bg)',
                          borderColor: 'var(--warning-border)',
                          color: 'var(--warning-text)',
                        }}
                      >
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                          <p>
                            {t('launch.providerChanged', {
                              from: getProviderLabel(previousProviderId!),
                              to: getProviderLabel(selectedProviderId),
                            })}
                          </p>
                        </div>
                      </div>
                    ) : null}
                    <div
                      className="rounded-md border px-3 py-2 text-xs"
                      style={{
                        backgroundColor: 'var(--warning-bg)',
                        borderColor: 'var(--warning-border)',
                        color: 'var(--warning-text)',
                      }}
                    >
                      <div className="flex items-start gap-2">
                        <Info className="mt-0.5 size-3.5 shrink-0" />
                        <p>{t('launch.relaunchFreshSession')}</p>
                      </div>
                    </div>
                  </div>

                  <AdvancedCliSection
                    teamName={effectiveTeamName}
                    internalArgs={internalArgs}
                    worktreeEnabled={worktreeEnabled}
                    onWorktreeEnabledChange={setWorktreeEnabled}
                    worktreeName={worktreeName}
                    onWorktreeNameChange={setWorktreeName}
                    customArgs={customArgs}
                    onCustomArgsChange={setCustomArgs}
                  />
                </div>
              </OptionalSettingsSection>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="dialog-prompt">{t('launch.prompt.label')}</Label>
                  <MentionableTextarea
                    id="dialog-prompt"
                    className="min-h-[100px] text-xs"
                    minRows={4}
                    maxRows={12}
                    value={promptDraft.value}
                    onValueChange={(value) => {
                      promptDraft.setValue(value);
                      setScheduleFormTouched(true);
                      setLocalError(null);
                    }}
                    suggestions={mentionSuggestions}
                    projectPath={
                      usesSavedTeamRuntime && !projectScope
                        ? teamByName[effectiveTeamName]?.projectPath ||
                          schedule?.launchConfig.cwd ||
                          null
                        : effectiveCwd || null
                    }
                    chips={chipDraft.chips}
                    onChipRemove={chipDraft.removeChip}
                    onFileChipInsert={chipDraft.addChip}
                    placeholder={t('launch.prompt.schedulePlaceholder')}
                    footerRight={
                      promptDraft.isSaved ? (
                        <span className="text-[10px] text-[var(--color-text-muted)]">
                          {t('launch.prompt.saved')}
                        </span>
                      ) : null
                    }
                  />
                </div>
                {!usesSavedTeamRuntime ? (
                  <div>
                    <TeamModelSelector
                      providerId={selectedProviderId}
                      onProviderChange={setSelectedProviderId}
                      value={selectedModel}
                      limitContext={effectiveAnthropicRuntimeLimitContext}
                      onValueChange={setSelectedModel}
                      onNormalizedValueChange={setSelectedModelRaw}
                      projectPath={effectiveCwd || null}
                      id="dialog-model"
                      disableGeminiOption={isGeminiUiFrozen()}
                      providerDisabledReasonById={{
                        opencode: OPENCODE_ONE_SHOT_DISABLED_REASON,
                      }}
                      providerDisabledBadgeLabelById={{
                        opencode: OPENCODE_ONE_SHOT_DISABLED_BADGE_LABEL,
                      }}
                    />
                    <EffortLevelSelector
                      value={selectedEffortForCurrentSelection}
                      onValueChange={setSelectedEffort}
                      onAutoReset={autoResetSelectedEffort}
                      id="dialog-effort"
                      providerId={selectedProviderId}
                      model={selectedModel}
                      projectPath={effectiveCwd}
                      limitContext={effectiveAnthropicRuntimeLimitContext}
                    />
                    {selectedProviderId === 'anthropic' ? (
                      <div className="mt-2">
                        <AnthropicFastModeSelector
                          value={selectedFastMode}
                          onValueChange={setSelectedFastMode}
                          providerFastModeDefault={anthropicProviderFastModeDefault}
                          model={selectedModel}
                          projectPath={effectiveCwd}
                          limitContext={effectiveAnthropicRuntimeLimitContext}
                          id="dialog-fast-mode"
                        />
                        {anthropicRuntimeNotice ? (
                          <div className="bg-amber-500/8 mt-2 rounded-md border border-amber-500/25 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
                            {anthropicRuntimeNotice}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    {selectedProviderId === 'codex' ? (
                      <div className="mt-2">
                        <CodexFastModeSelector
                          value={selectedFastMode}
                          onValueChange={setSelectedFastMode}
                          model={selectedModel}
                          providerBackendId={resolveLaunchProviderBackendId(
                            'codex',
                            runtimeProviderStatusById.get('codex'),
                            previousLaunchParams?.providerBackendId ?? savedLaunchProviderBackendId
                          )}
                          id="dialog-fast-mode"
                        />
                        {anthropicRuntimeNotice ? (
                          <div className="bg-amber-500/8 mt-2 rounded-md border border-amber-500/25 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
                            {anthropicRuntimeNotice}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    <SkipPermissionsCheckbox
                      id="dialog-skip-permissions"
                      checked={skipPermissions}
                      onCheckedChange={setSkipPermissions}
                    />
                  </div>
                ) : null}
              </>
            )}

            {isSchedule && !usesSavedTeamRuntime ? (
              <ScheduleExecutionLimits
                supported={supportsScheduleLimits}
                maxTurns={maxTurns}
                maxBudgetUsd={maxBudgetUsd}
                onMaxTurns={setMaxTurns}
                onMaxBudgetUsd={setMaxBudgetUsd}
              />
            ) : null}
          </fieldset>
          {/* Error display */}
          {activeError ? (
            <div className="flex items-start gap-2 rounded border border-red-500/40 bg-red-500/10 p-2 text-xs text-red-300">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>{describeMemberLaunchFailureReason(activeError, t)}</span>
            </div>
          ) : null}
          <DialogFooter
            className={
              isLaunchMode
                ? '-mx-6 -mb-6 -mt-4 border-t border-[var(--color-border)] bg-[var(--color-surface-sidebar)] px-6 pb-5 pt-4 sm:justify-between'
                : '-mx-6 -mb-6 -mt-4 border-t border-[var(--color-border)] bg-[var(--color-surface-sidebar)] px-6 pb-5 pt-4'
            }
          >
            {/* Launch-only: CLI warm-up status */}
            {isLaunchMode ? (
              <div className="min-w-0">
                <ProviderActivityStatusStrip
                  cliStatus={effectiveCliStatus}
                  providerStatusOverride={effectiveCwd ? projectScopedOpenCodeStatus : null}
                  sourceCliStatus={loadingCliStatus}
                  cliStatusLoading={cliStatusLoading}
                  cliProviderStatusLoading={cliProviderStatusLoading}
                  multimodelEnabled={multimodelEnabled}
                  codexSnapshotPending={codexSnapshotPending}
                  hasCapturedTeamReadiness={capturedReadiness.permits}
                  openCodePreparationEvidence={openCodePreparationEvidence}
                  providerIds={selectedMemberProviders}
                  label="Selected providers"
                  layout="stacked"
                  forceLoadingProviderIds={optionalPreflight.getPendingProviderPreflightIds(
                    prepareState,
                    selectedMemberProviders,
                    prepareChecks
                  )}
                  showReadyProviders
                  readyStatusText="Ready"
                  className="mb-2"
                />
                <LaunchTeamPreparationStatus
                  t={t}
                  presentedPrepareState={presentedPrepareState}
                  effectivePrepare={effectivePrepare}
                  isRelaunch={isRelaunch}
                  prepareChecks={prepareChecks}
                  prepareWarnings={prepareWarnings}
                  setProviderSettingsProviderId={setProviderSettingsProviderId}
                  teammateRuntimeCompatibility={teammateRuntimeCompatibility}
                  launchAuthorityBlocked={launchAuthorityBlocked}
                  launchAuthorityBlockers={launchAuthorityBlockers}
                  experimentalLocalModelOverrideAvailable={experimentalLocalModelOverrideAvailable}
                  allowExperimentalLocalModels={allowExperimentalLocalModels}
                  markLaunchEdited={markLaunchEdited}
                  setAllowExperimentalLocalModels={setAllowExperimentalLocalModels}
                  showCodexReconnectPrompt={showCodexReconnectPrompt}
                  codexAccount={codexAccount}
                  handleCodexReconnect={handleCodexReconnect}
                  closeDialog={closeDialog}
                  openDashboard={openDashboard}
                  launchAuthorityBlockerId={LAUNCH_AUTHORITY_BLOCKER_ID}
                />
              </div>
            ) : null}

            <WorkspaceTrustLaunchControl
              status={workspaceTrustStatus}
              isLaunchMode={isLaunchMode}
              disabled={launchSubmitState === 'blocked' && (isDisabled || gatewayBindings.pending)}
              describedBy={
                isLaunchMode &&
                prepareState !== 'idle' &&
                launchAuthorityBlocked &&
                effectivePrepare.state === 'ready'
                  ? LAUNCH_AUTHORITY_BLOCKER_ID
                  : undefined
              }
              busy={
                isSubmitting ||
                queuedLaunch.queued ||
                (resume.selected ? resume.controls.loading : launchInFlight)
              }
              submittingLabel={queuedLaunch.queued ? queuedLaunchLabel : submittingLabel}
              submitLabel={
                resume.selected
                  ? resume.label
                  : canSkipPreflight()
                    ? t('launch.actions.skipPreflightAndLaunch')
                    : submitLabel
              }
              onClick={handleSubmitClick}
            />
          </DialogFooter>
        </DialogContent>
      </OpenCodeSourceDirectoryProvider>
      <ProvisioningProviderRuntimeSettingsDialog
        openProviderId={retained ? null : providerSettingsProviderId}
        onOpenProviderIdChange={(providerId) => setProviderSettingsProviderId(providerId)}
        providers={effectiveCliStatus?.providers ?? []}
        projectPath={effectiveCwd || null}
        disabled={isSubmitting || launchInFlight}
        onProviderRuntimeChanged={invalidatePrepareProvider}
      />
    </Dialog>
  );
};
