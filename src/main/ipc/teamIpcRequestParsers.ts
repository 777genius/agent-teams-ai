import {
  isTaskCriterionVerificationStatus,
  TASK_CRITERION_STATUS_VALUES,
  type TaskAcceptanceCriterion,
  type TaskCriterionStatusProvenance,
} from '@shared/types/acceptanceCriteria';
import {
  formatEffortLevelListForProvider,
  isTeamEffortLevelForProvider,
} from '@shared/utils/effortLevels';
import { isTeamProviderBackendId, migrateProviderBackendId } from '@shared/utils/providerBackend';
import { isTeamProviderId } from '@shared/utils/teamProvider';

import type {
  EffortLevel,
  TeamFastMode,
  TeamProviderBackendId,
  TeamProviderId,
} from '@shared/types';

type ParseResult<T> = { valid: true; value: T | undefined } | { valid: false; error: string };

function parseOptionalProviderId(value: unknown, fieldName: string): ParseResult<TeamProviderId> {
  if (value === undefined || value === null || value === '') {
    return { valid: true, value: undefined };
  }
  return isTeamProviderId(value)
    ? { valid: true, value }
    : { valid: false, error: `${fieldName} must be anthropic, codex, gemini, or opencode` };
}

export function parseOptionalMemberProviderId(value: unknown): ParseResult<TeamProviderId> {
  return parseOptionalProviderId(value, 'member providerId');
}

export function parseOptionalTeamProviderId(value: unknown): ParseResult<TeamProviderId> {
  return parseOptionalProviderId(value, 'providerId');
}

export function parseOptionalProviderBackendId(
  value: unknown,
  providerId?: TeamProviderId
): ParseResult<TeamProviderBackendId> {
  if (value === undefined || value === null || value === '') {
    return { valid: true, value: undefined };
  }
  if (typeof value !== 'string') {
    return { valid: false, error: 'providerBackendId must be a string' };
  }
  const trimmed = value.trim();
  if (!trimmed) return { valid: true, value: undefined };
  if (trimmed.length > 64) {
    return { valid: false, error: 'providerBackendId too long (max 64)' };
  }
  const migratedBackendId = providerId
    ? migrateProviderBackendId(providerId, trimmed)
    : isTeamProviderBackendId(trimmed)
      ? trimmed
      : null;
  return migratedBackendId
    ? { valid: true, value: migratedBackendId }
    : {
        valid: false,
        error:
          'providerBackendId must be valid for the selected provider (auto, adapter, api, cli-sdk, codex-native, or opencode-cli)',
      };
}

export function parseOptionalLaunchProviderBackendId(
  value: unknown,
  providerId?: TeamProviderId
): ParseResult<TeamProviderBackendId> {
  if (value === undefined || value === null || value === '') {
    return { valid: true, value: undefined };
  }
  if (typeof value !== 'string') {
    return { valid: false, error: 'providerBackendId must be a string' };
  }
  const trimmed = value.trim();
  if (!trimmed) return { valid: true, value: undefined };
  if (trimmed.length > 64) {
    return { valid: false, error: 'providerBackendId too long (max 64)' };
  }
  const migratedBackendId = migrateProviderBackendId(providerId, trimmed);
  if (migratedBackendId) return { valid: true, value: migratedBackendId };
  if (isTeamProviderBackendId(trimmed)) return { valid: true, value: undefined };
  return {
    valid: false,
    error:
      'providerBackendId must be valid for the selected provider (auto, adapter, api, cli-sdk, codex-native, or opencode-cli)',
  };
}

export function parseOptionalMemberEffort(
  value: unknown,
  providerId?: TeamProviderId | null
): ParseResult<EffortLevel> {
  if (value === undefined || value === null || value === '') {
    return { valid: true, value: undefined };
  }
  return isTeamEffortLevelForProvider(value, providerId)
    ? { valid: true, value }
    : {
        valid: false,
        error: `member effort must be one of ${formatEffortLevelListForProvider(providerId)}`,
      };
}

export function parseOptionalTeamEffort(
  value: unknown,
  providerId?: TeamProviderId | null
): ParseResult<EffortLevel> {
  if (value === undefined || value === null || value === '') {
    return { valid: true, value: undefined };
  }
  return isTeamEffortLevelForProvider(value, providerId)
    ? { valid: true, value }
    : {
        valid: false,
        error: `effort must be one of ${formatEffortLevelListForProvider(providerId)}`,
      };
}

export function parseOptionalTeamFastMode(value: unknown): ParseResult<TeamFastMode> {
  if (value === undefined || value === null || value === '') {
    return { valid: true, value: undefined };
  }
  return value === 'inherit' || value === 'on' || value === 'off'
    ? { valid: true, value }
    : { valid: false, error: 'fastMode must be one of inherit, on, or off' };
}

export function parseOptionalBoolean(value: unknown, fieldName: string): ParseResult<boolean> {
  if (value === undefined) return { valid: true, value: undefined };
  return typeof value === 'boolean'
    ? { valid: true, value }
    : { valid: false, error: `${fieldName} must be a boolean` };
}

const TEAM_PROVISIONING_BOOLEAN_FIELDS = [
  'allowExperimentalLocalModels',
  'limitContext',
  'skipPermissions',
  'syncModelsWithLead',
] as const;

type TeamProvisioningBooleanOptions = Partial<
  Record<(typeof TEAM_PROVISIONING_BOOLEAN_FIELDS)[number], boolean>
>;

export function parseTeamProvisioningBooleanOptions(
  value: Partial<Record<keyof TeamProvisioningBooleanOptions, unknown>>
): { valid: true; value: TeamProvisioningBooleanOptions } | { valid: false; error: string } {
  const options: TeamProvisioningBooleanOptions = {};
  for (const fieldName of TEAM_PROVISIONING_BOOLEAN_FIELDS) {
    const parsed = parseOptionalBoolean(value[fieldName], fieldName);
    if (!parsed.valid) return parsed;
    options[fieldName] = parsed.value;
  }
  return { valid: true, value: options };
}

const MAX_ACCEPTANCE_CRITERIA = 100;
const MAX_CRITERION_ID_CHARS = 200;
const MAX_CRITERION_TEXT_CHARS = 4000;
const MAX_CRITERION_PROVENANCE_CHARS = 1000;
const CRITERION_PROVENANCE_FIELDS = ['recordedBy', 'recordedAt', 'evidenceReference'] as const;

/**
 * Validates an untrusted acceptance-criteria payload for task updates.
 * Character-count limits only; the serialized-record byte budget is enforced
 * later where the full task is known (see `taskAcceptanceCriteriaUpdate`).
 */
export function parseAcceptanceCriteria(value: unknown): ParseResult<TaskAcceptanceCriterion[]> {
  if (!Array.isArray(value)) {
    return { valid: false, error: 'acceptanceCriteria must be an array' };
  }
  if (value.length > MAX_ACCEPTANCE_CRITERIA) {
    return { valid: false, error: 'acceptanceCriteria must contain at most 100 entries' };
  }
  const seenCriterionIds = new Set<string>();
  const parsedCriteria: TaskAcceptanceCriterion[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') {
      return { valid: false, error: 'Each acceptance criterion must be an object' };
    }
    const criterion = entry as Record<string, unknown>;
    const criterionId = typeof criterion.id === 'string' ? criterion.id.trim() : '';
    if (!criterionId || criterionId.length > MAX_CRITERION_ID_CHARS) {
      return {
        valid: false,
        error: 'Criterion id must be a non-empty string of at most 200 characters',
      };
    }
    if (seenCriterionIds.has(criterionId)) {
      return { valid: false, error: `Duplicate acceptance criterion id: ${criterionId}` };
    }
    seenCriterionIds.add(criterionId);
    if (typeof criterion.text !== 'string' || !criterion.text.trim()) {
      return { valid: false, error: 'Criterion text must be a non-empty string' };
    }
    if (criterion.text.length > MAX_CRITERION_TEXT_CHARS) {
      return { valid: false, error: 'Criterion text must be 4000 characters or less' };
    }
    if (!isTaskCriterionVerificationStatus(criterion.status)) {
      return {
        valid: false,
        error: `Criterion status must be one of: ${TASK_CRITERION_STATUS_VALUES.join(', ')}`,
      };
    }
    const rawProvenance = criterion.provenance;
    let provenance: TaskCriterionStatusProvenance | undefined;
    if (rawProvenance !== undefined && rawProvenance !== null) {
      if (typeof rawProvenance !== 'object') {
        return { valid: false, error: 'Criterion provenance must be an object' };
      }
      const row = rawProvenance as Record<string, unknown>;
      const next: TaskCriterionStatusProvenance = {};
      for (const key of CRITERION_PROVENANCE_FIELDS) {
        const fieldValue = row[key];
        if (fieldValue === undefined || fieldValue === null) continue;
        if (typeof fieldValue !== 'string') {
          return {
            valid: false,
            error: `Criterion provenance field "${key}" must be a string`,
          };
        }
        if (fieldValue.length > MAX_CRITERION_PROVENANCE_CHARS) {
          return {
            valid: false,
            error: `Criterion provenance field "${key}" must be 1000 characters or less`,
          };
        }
        next[key] = fieldValue;
      }
      if (Object.keys(next).length > 0) provenance = next;
    }
    parsedCriteria.push({
      id: criterionId,
      text: criterion.text,
      status: criterion.status,
      ...(provenance ? { provenance } : {}),
    });
  }
  return { valid: true, value: parsedCriteria };
}
