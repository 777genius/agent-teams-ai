import type {
  CapturedTeamReadiness,
  CreatedTeamReadiness,
  TeamProvisioningPrepareResult,
  TeamProvisioningSupportDiagnostic,
} from '@shared/types';

export type ProviderPrepareCheckStatus = 'ready' | 'notes' | 'failed';

/**
 * The local model answered its check, but the dialog has no evidence that team tools were
 * verified. A renderer note only; distinct from the Main issue code `local_team_tools_unverified`.
 */
export const LOCAL_TEAM_TOOLS_UNCONFIRMED = 'local-team-tools-unconfirmed';

export interface ProviderPrepareDiagnosticsModelResult {
  status: ProviderPrepareCheckStatus;
  line: string;
  warningLine?: string | null;
  experimentalOverrideAvailable?: boolean;
  /** Why a model has notes. Only the local-model success path sets it. */
  noteCode?: typeof LOCAL_TEAM_TOOLS_UNCONFIRMED;
}

export interface ProviderPrepareDiagnosticsCachedSnapshot {
  status: ProviderPrepareCheckStatus | 'checking';
  details: string[];
  completedCount: number;
  totalCount: number;
}

export interface ProviderPrepareDiagnosticsResult {
  createdTeamReadiness?: CreatedTeamReadiness;
  createdTeamDraftSignature?: string;
  capturedTeamReadiness?: CapturedTeamReadiness;
  capturedTeamDraftSignature?: string;
  status: ProviderPrepareCheckStatus;
  details: string[];
  warnings: string[];
  modelResultsById: Record<string, ProviderPrepareDiagnosticsModelResult>;
  experimentalOverrideAvailable?: boolean;
  supportDiagnostics?: TeamProvisioningSupportDiagnostic[];
}

export function buildReusableProviderPrepareModelResults(
  modelResultsById: Record<string, ProviderPrepareDiagnosticsModelResult>
): Record<string, ProviderPrepareDiagnosticsModelResult> {
  return Object.fromEntries(
    Object.entries(modelResultsById).filter(([, result]) => result.status !== 'notes')
  );
}

export function mergeReusableProviderPrepareModelResults(
  existingModelResultsById:
    | Record<string, ProviderPrepareDiagnosticsModelResult>
    | null
    | undefined,
  modelResultsById: Record<string, ProviderPrepareDiagnosticsModelResult>
): Record<string, ProviderPrepareDiagnosticsModelResult> {
  const mergedModelResultsById = { ...(existingModelResultsById ?? {}) };
  for (const [modelId, result] of Object.entries(modelResultsById)) {
    if (result.status === 'notes') {
      delete mergedModelResultsById[modelId];
      continue;
    }
    mergedModelResultsById[modelId] = result;
  }
  return mergedModelResultsById;
}

export function hasExperimentalLocalModelOverride(
  modelId: string,
  result: TeamProvisioningPrepareResult
): boolean {
  return (result.issues ?? []).some(
    (issue) =>
      issue.scope === 'model' &&
      issue.modelId === modelId &&
      issue.experimentalOverrideAvailable === true
  );
}
