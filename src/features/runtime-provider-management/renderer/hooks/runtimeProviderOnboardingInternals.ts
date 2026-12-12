import {
  type AnalyticsOnboardingStep,
  type AnalyticsOnboardingStepOutcome,
  classifyAnalyticsError,
  elapsedMsSince,
  recordProviderOnboardingStepEnd,
} from '@renderer/analytics/productAnalytics';

import {
  findRuntimeProviderOnboardingPlanEntry,
  getOpenCodeV2PlanLimitation,
  getRuntimeProviderOnboardingCredentialUrls,
  getRuntimeProviderOnboardingPlanProviderIds,
  isRuntimeProviderOnboardingPlanRoutable,
  OPENCODE_V2_ROUTE_INTEGRATIONS_SERVED,
  resolveRuntimeProviderOnboardingRouteGeneration,
  RUNTIME_PROVIDER_ONBOARDING_PLANS,
} from '../../core/domain';

import type { RuntimeProviderDirectoryEntryDto, RuntimeProviderModelDto } from '../../contracts';
import type {
  OpenCodeGeneration,
  RuntimeProviderOnboardingPlan,
  RuntimeProviderOnboardingPlanId,
  RuntimeProviderOnboardingProgress,
  RuntimeProviderOnboardingStage,
  RuntimeProviderQuickConnectGate,
} from '../../core/domain';
import type { RuntimeProviderOnboardingProgressRepository } from '../adapters/runtimeProviderOnboardingProgressRepository';
import type {
  RuntimeProviderManagementActions,
  RuntimeProviderManagementState,
} from './runtimeProviderManagementTypes';

export type RuntimeProviderOnboardingMode = 'provider' | 'wizard';
export interface RuntimeProviderOnboardingPlanStatus {
  readonly plan: RuntimeProviderOnboardingPlan;
  readonly state: 'pending' | 'connected' | 'active' | 'ready';
}

export interface RuntimeProviderOnboardingState {
  readonly mode: RuntimeProviderOnboardingMode;
  readonly plans: readonly RuntimeProviderOnboardingPlan[];
  readonly selectedPlanIds: readonly RuntimeProviderOnboardingPlanId[];
  readonly wizardStarted: boolean;
  readonly resumable: boolean;
  readonly progress: RuntimeProviderOnboardingProgress | null;
  readonly openCodeGeneration: OpenCodeGeneration;
  readonly activePlan: RuntimeProviderOnboardingPlan | null;
  readonly planStatuses: readonly RuntimeProviderOnboardingPlanStatus[];
  readonly stage: RuntimeProviderOnboardingStage;
  readonly stageError: string | null;
  readonly recommendedModel: RuntimeProviderModelDto | null;
  readonly verifiedModelId: string | null;
  readonly runtimeGate: RuntimeProviderQuickConnectGate;
  readonly runtimeUpdateRequired: boolean;
  readonly runtimePreparing: boolean;
  readonly management: RuntimeProviderManagementState;
}

export interface RuntimeProviderOnboardingActions {
  readonly management: RuntimeProviderManagementActions;
  togglePlan(planId: RuntimeProviderOnboardingPlanId): void;
  startWizard(): Promise<void>;
  restartWizard(): void;
  installOrUpdateRuntime(): Promise<void>;
  beginConnect(): void;
  beginVerification(): void;
  submitConnect(): Promise<boolean>;
  verifyModel(modelId: string): Promise<void>;
  acceptVerifiedModel(): void;
  /** Opens the given key page of the active plan, or its primary page. */
  openCredentialPage(url?: string): Promise<void>;
  /** Picks the V2 integration for one console domain of the active plan. */
  chooseRoute(v2ProviderId: string): void;
  clearCompletedWizard(): void;
}

export interface UseRuntimeProviderOnboardingOptions {
  readonly enabled: boolean;
  readonly mode: RuntimeProviderOnboardingMode;
  readonly providerId?: string | null;
  readonly projectPath?: string | null;
  readonly runtimeGate: RuntimeProviderQuickConnectGate;
  /** Plans with routes connect per route on V2; defaults to V1. */
  readonly openCodeGeneration?: OpenCodeGeneration;
  readonly runtimeUpdateRequired?: boolean;
  readonly onInstallOrUpdateRuntime: () => Promise<void> | void;
  readonly onProviderChanged?: () => Promise<void> | void;
  readonly progressRepository?: RuntimeProviderOnboardingProgressRepository;
}

export const DEFAULT_WIZARD_PLAN_IDS: readonly RuntimeProviderOnboardingPlanId[] = [
  'supergrok',
  'zai-coding-plan',
  'minimax-token-plan',
  'github-copilot',
  'kimi-code-membership',
];

export function getAutomaticModelProbeLimit(plan: RuntimeProviderOnboardingPlan): number {
  // Unsupported Copilot routes fail before generation. Walk the current live
  // catalog until one works, while the probe loop below stops on any other
  // failure so it cannot burn through quota after a real request starts.
  return plan.id === 'github-copilot' ? Number.POSITIVE_INFINITY : 1;
}

export function isCopilotExplicitModelUnsupported(message: string): boolean {
  const normalized = message.trim().toLowerCase();
  return (
    normalized.includes('requested model is not supported') ||
    normalized.includes('selected model is not supported') ||
    normalized.includes('model is unsupported for this copilot account') ||
    normalized.includes('model is not supported for this copilot account') ||
    normalized.includes('model is not available for integrator')
  );
}

export function findDirectoryEntry(
  state: RuntimeProviderManagementState,
  providerId: string
): RuntimeProviderDirectoryEntryDto | null {
  return (
    state.directoryEntries.find(
      (entry) => entry.providerId.toLowerCase() === providerId.toLowerCase()
    ) ?? null
  );
}

/**
 * The generation a plan's routes use (see resolveRuntimeProviderOnboardingRouteGeneration) and
 * the route already connected, which is the account region in use.
 */
export function getOnboardingRouteState(
  plan: RuntimeProviderOnboardingPlan | null,
  generation: OpenCodeGeneration,
  state: RuntimeProviderManagementState
): { routeGeneration: OpenCodeGeneration; connectedRouteProviderId: string | null } {
  if (!plan) return { routeGeneration: 'v1', connectedRouteProviderId: null };
  const routeGeneration = resolveRuntimeProviderOnboardingRouteGeneration(
    plan,
    generation,
    OPENCODE_V2_ROUTE_INTEGRATIONS_SERVED
  );
  const connectedRouteProviderId =
    getRuntimeProviderOnboardingPlanProviderIds(plan, routeGeneration).find(
      (id) => findDirectoryEntry(state, id)?.state === 'connected'
    ) ?? null;
  return { routeGeneration, connectedRouteProviderId };
}

export function getOnboardingV2ConnectionMessage(
  plan: RuntimeProviderOnboardingPlan | null,
  generation: OpenCodeGeneration
): string | null {
  return plan && getOpenCodeV2PlanLimitation(plan.id, generation)
    ? `${plan.displayName} cannot be connected through Agent Teams on OpenCode V2 yet. Use OpenCode V1 for this plan; the existing V2 installation is unchanged.`
    : null;
}

export function getOnboardingPlanStatuses(
  activePlan: RuntimeProviderOnboardingPlan | null,
  progress: RuntimeProviderOnboardingProgress | null,
  wizardStarted: boolean,
  generation: OpenCodeGeneration,
  management: RuntimeProviderManagementState
): readonly RuntimeProviderOnboardingPlanStatus[] {
  return RUNTIME_PROVIDER_ONBOARDING_PLANS.map((plan) => {
    if (getOpenCodeV2PlanLimitation(plan.id, generation)) return { plan, state: 'pending' };
    if (progress?.completedPlanIds.includes(plan.id)) return { plan, state: 'ready' };
    if (activePlan?.id === plan.id && wizardStarted) return { plan, state: 'active' };
    const entry = findRuntimeProviderOnboardingPlanEntry(
      plan.id,
      generation,
      management.directoryEntries
    );
    return {
      plan,
      state: isRuntimeProviderOnboardingPlanRoutable(plan, entry) ? 'connected' : 'pending',
    };
  });
}

/** Wizard selections are capabilities, not evidence that an account is connected. */
export function getSupportedWizardPlanIds(
  ids: readonly RuntimeProviderOnboardingPlanId[],
  generation: OpenCodeGeneration
): RuntimeProviderOnboardingPlanId[] {
  return ids.filter((id) => !getOpenCodeV2PlanLimitation(id, generation));
}

export function getSupportedWizardProgress(
  progress: RuntimeProviderOnboardingProgress | null,
  generation: OpenCodeGeneration
): RuntimeProviderOnboardingProgress | null {
  if (!progress) return null;
  const selectedPlanIds = getSupportedWizardPlanIds(progress.selectedPlanIds, generation);
  if (!selectedPlanIds.length) return null;
  const completedPlanIds = progress.completedPlanIds.filter((id) => selectedPlanIds.includes(id));
  const currentPlanId =
    progress.currentPlanId &&
    selectedPlanIds.includes(progress.currentPlanId) &&
    !completedPlanIds.includes(progress.currentPlanId)
      ? progress.currentPlanId
      : (selectedPlanIds.find((id) => !completedPlanIds.includes(id)) ?? null);
  const selectedModels = Object.fromEntries(
    Object.entries(progress.selectedModels).filter(([id]) =>
      selectedPlanIds.includes(id as RuntimeProviderOnboardingPlanId)
    )
  ) as RuntimeProviderOnboardingProgress['selectedModels'];
  return { ...progress, selectedPlanIds, completedPlanIds, currentPlanId, selectedModels };
}

export function toggleSupportedWizardPlan(
  current: readonly RuntimeProviderOnboardingPlanId[],
  planId: RuntimeProviderOnboardingPlanId,
  generation: OpenCodeGeneration
): readonly RuntimeProviderOnboardingPlanId[] {
  if (getOpenCodeV2PlanLimitation(planId, generation))
    return getSupportedWizardPlanIds(current, generation);
  const toggled = current.includes(planId)
    ? current.filter((id) => id !== planId)
    : RUNTIME_PROVIDER_ONBOARDING_PLANS.filter(
        (plan) => current.includes(plan.id) || plan.id === planId
      ).map((plan) => plan.id);
  return getSupportedWizardPlanIds(toggled, generation);
}

export type RecordOnboardingStep = (
  step: AnalyticsOnboardingStep,
  success: boolean,
  startedAtMs: number,
  error?: unknown,
  providerOverride?: string | null,
  outcomeOverride?: AnalyticsOnboardingStepOutcome
) => void;
export async function openOnboardingCredentialPage(
  activePlan: RuntimeProviderOnboardingPlan | null,
  url: string | undefined,
  selectRoute: (planId: RuntimeProviderOnboardingPlanId, providerId: string) => void,
  openExternal: (url: string) => Promise<unknown>,
  recordStep: RecordOnboardingStep
): Promise<void> {
  const startedAtMs = Date.now();
  const credentialUrls = activePlan ? getRuntimeProviderOnboardingCredentialUrls(activePlan) : [];
  // Only the plan's own pages may be opened.
  const credentialUrl =
    url === undefined ? credentialUrls[0] : credentialUrls.find((item) => item === url);
  if (!activePlan || !credentialUrl) {
    return;
  }
  // On V2, the key page the user opens picks the integration for that account region.
  const route = activePlan.routeChoices?.find((item) => item.credentialUrl === credentialUrl);
  if (route) {
    selectRoute(activePlan.id, route.v2ProviderId);
  }
  try {
    await openExternal(credentialUrl);
    recordStep('credential_open', true, startedAtMs, null, activePlan.providerId);
  } catch (error) {
    recordStep('credential_open', false, startedAtMs, error, activePlan.providerId);
    throw error;
  }
}

export function recordOnboardingStepResult(
  providerId: string | null,
  step: AnalyticsOnboardingStep,
  success: boolean,
  startedAtMs: number,
  error: unknown,
  providerOverride: string | null,
  outcomeOverride?: AnalyticsOnboardingStepOutcome
): void {
  const outcome = outcomeOverride ?? (success ? 'completed' : 'failed');
  recordProviderOnboardingStepEnd({
    provider: providerOverride ?? providerId,
    step,
    outcome,
    durationMs: elapsedMsSince(startedAtMs),
    errorClass: outcome === 'failed' ? classifyAnalyticsError(error) : 'none',
  });
}

export function createOnboardingStepRecorder(providerId: string | null): RecordOnboardingStep {
  return (step, success, startedAtMs, error = null, providerOverride = null, outcomeOverride) =>
    recordOnboardingStepResult(
      providerId,
      step,
      success,
      startedAtMs,
      error,
      providerOverride,
      outcomeOverride
    );
}
