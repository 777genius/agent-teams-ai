import { parseNewTeamProjectContextMode } from '@features/team-project-context/core';
import {
  validateTeammateName,
  validateTeamName,
} from '@main/services/team/TeamIdentifierValidation';
import {
  extractFlagsFromHelp,
  findInvalidUserFlags,
  findOptionMissingValue,
  findProtectedUserFlags,
} from '@shared/utils/cliArgsParser';
import {
  formatEffortLevelList,
  formatEffortLevelListForProvider,
  isTeamEffortLevel,
  isTeamEffortLevelForProvider,
} from '@shared/utils/effortLevels';
import { isTeamProviderBackendId, migrateProviderBackendId } from '@shared/utils/providerBackend';
import { normalizeTeamMemberMcpPolicy } from '@shared/utils/teamMemberMcpPolicy';
import { parseNumericSuffixName } from '@shared/utils/teamMemberName';
import { isTeamProviderId } from '@shared/utils/teamProvider';
import {
  normalizeRuntimeSelectionVersion,
  resolveTeamRuntimeSelection,
} from '@shared/utils/teamRuntimeSelection';
import { isAbsolute } from 'path';

import type {
  ApplicationCommandRequestIdentity,
  EffortLevel,
  TeamCreateConfigRequest,
  TeamCreateRequest,
  TeamFastMode,
  TeamLaunchRequest,
} from '@shared/types/team';
import type { CliArgsValidationResult } from '@shared/utils/cliArgsParser';

const PROVIDER_BACKEND_ERROR =
  'providerBackendId must be valid for the selected provider (auto, adapter, api, cli-sdk, codex-native, or opencode-cli)';

/** Preserve a client's original intent across transport retries; never mint one in a route. */
export function parseOptionalTeamCommand(
  value: unknown
): ApplicationCommandRequestIdentity | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TeamRequestValidationError(
      'command must contain one stable commandId and idempotencyKey'
    );
  const command = value as Record<string, unknown>;
  if (
    Object.keys(command).sort().join(',') !== 'commandId,idempotencyKey' ||
    typeof command.commandId !== 'string' ||
    !command.commandId.trim() ||
    command.commandId.length > 240 ||
    /[\0\r\n]/u.test(command.commandId) ||
    command.commandId !== command.idempotencyKey
  )
    throw new TeamRequestValidationError(
      'commandId and idempotencyKey must be the same stable intent'
    );
  return { commandId: command.commandId, idempotencyKey: command.commandId };
}

export class TeamRequestValidationError extends Error {
  readonly name = 'TeamRequestValidationError';
  /** A stable reason a client can act on, when the message alone is not enough. */
  constructor(
    message: string,
    readonly code?: string
  ) {
    super(message);
  }
}

/**
 * HTTP and MCP create require the history mode until their board tools and
 * trash work for a team with separate history per project. The value itself is
 * parsed by `parseCreateTeamRequest`, like for the app.
 */
export function requireExplicitProjectContextMode(body: unknown): void {
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  if (payload.projectContextMode === undefined) {
    throw new TeamRequestValidationError(
      'projectContextMode is required: "shared" (one history for every project folder) or ' +
        '"per_project" (separate tasks and chats for every project folder)',
      'PROJECT_CONTEXT_MODE_REQUIRED'
    );
  }
}

/** Reject ambiguous launch requests before admission can replay persisted work. */
export function validateBootstrapOnlyLaunchRequest(input: {
  bootstrapOnly?: unknown;
  prompt?: unknown;
}): string | null {
  if (input.bootstrapOnly !== undefined && input.bootstrapOnly !== true) {
    return 'bootstrapOnly must be true when provided';
  }
  if (input.bootstrapOnly === true && typeof input.prompt === 'string' && input.prompt.trim()) {
    return 'Bootstrap-only launch must not contain a work prompt';
  }
  return null;
}

export function assertProvisioningTeamName(value: unknown): string {
  const validated = validateTeamName(value);
  if (!validated.valid) {
    throw new TeamRequestValidationError(validated.error ?? 'Invalid teamName');
  }
  const teamName = validated.value!;
  const parts = teamName.split('-');
  if (teamName.length > 64 || !parts.every((part) => /^[a-z0-9]+$/.test(part))) {
    throw new TeamRequestValidationError('teamName must be kebab-case [a-z0-9-], max 64 chars');
  }
  return teamName;
}

export function assertAbsoluteCwd(cwd: unknown): string {
  if (typeof cwd !== 'string' || cwd.trim().length === 0) {
    throw new TeamRequestValidationError('cwd must be a non-empty string');
  }

  const normalized = cwd.trim();
  if (!isAbsolute(normalized)) {
    throw new TeamRequestValidationError('cwd must be an absolute path');
  }

  return normalized;
}

export function assertOptionalString(value: unknown, fieldName: string): string | undefined {
  if (value == null) {
    return undefined;
  }

  if (typeof value !== 'string') {
    throw new TeamRequestValidationError(`${fieldName} must be a string`);
  }

  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

export function assertOptionalBoolean(value: unknown, fieldName: string): boolean | undefined {
  if (value == null) {
    return undefined;
  }

  if (typeof value !== 'boolean') {
    throw new TeamRequestValidationError(`${fieldName} must be a boolean`);
  }

  return value;
}

export function assertOptionalCwd(value: unknown): string | undefined {
  if (value == null) {
    return undefined;
  }
  const cwd = assertOptionalString(value, 'cwd');
  if (!cwd) {
    return undefined;
  }
  if (!isAbsolute(cwd)) {
    throw new TeamRequestValidationError('cwd must be an absolute path');
  }
  return cwd;
}

export function assertOptionalExtraCliArgs(value: unknown): string | undefined {
  const extraCliArgs = assertOptionalString(value, 'extraCliArgs');
  if (!extraCliArgs) {
    return undefined;
  }
  if (extraCliArgs.length > 1024) {
    throw new TeamRequestValidationError('extraCliArgs too long (max 1024)');
  }

  const protectedFlags = findProtectedUserFlags(extraCliArgs);
  if (protectedFlags.length > 0) {
    throw new TeamRequestValidationError(
      `extraCliArgs contains app-managed flags: ${[...new Set(protectedFlags)].join(', ')}`
    );
  }
  const missingValue = findOptionMissingValue(extraCliArgs);
  if (missingValue) {
    throw new TeamRequestValidationError(`extraCliArgs ends with ${missingValue} but no value`);
  }
  return extraCliArgs;
}

/**
 * The same fail-closed guard as assertOptionalExtraCliArgs, for desktop IPC handlers
 * that return an error result instead of throwing.
 */
export function checkOptionalExtraCliArgs(
  value: unknown
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  try {
    return { ok: true, value: assertOptionalExtraCliArgs(value) };
  } catch (error) {
    if (error instanceof TeamRequestValidationError) return { ok: false, error: error.message };
    throw error;
  }
}

/** Avoid CLI lookup only when it cannot change the authoritative parser's result. */
export async function validateTeamCliArgs(
  rawArgs: string,
  getCliHelpOutput: () => Promise<string>
): Promise<CliArgsValidationResult> {
  const withoutHelp = findInvalidUserFlags(rawArgs, new Set());
  if (withoutHelp.invalidFlags === undefined) return withoutHelp;
  return findInvalidUserFlags(rawArgs, extractFlagsFromHelp(await getCliHelpOutput()));
}

export function assertOptionalEffort(
  value: unknown,
  providerId: TeamLaunchRequest['providerId']
): EffortLevel | undefined {
  // An empty value is no explicit effort, for HTTP as for the app.
  if (value == null || value === '') {
    return undefined;
  }

  if (!isTeamEffortLevelForProvider(value, providerId)) {
    throw new TeamRequestValidationError(
      `effort must be one of: ${formatEffortLevelListForProvider(providerId)}`
    );
  }

  return value;
}

export function assertOptionalFastMode(value: unknown): TeamFastMode | undefined {
  if (value == null || value === '') {
    return undefined;
  }

  if (value !== 'inherit' && value !== 'on' && value !== 'off') {
    throw new TeamRequestValidationError('fastMode must be one of: inherit, on, off');
  }

  return value;
}

export function parseProviderId(value: unknown): TeamLaunchRequest['providerId'] {
  if (value == null) {
    return 'anthropic';
  }
  if (isTeamProviderId(value)) {
    return value;
  }
  throw new TeamRequestValidationError('providerId must be anthropic, codex, gemini, or opencode');
}

export function parseProviderBackendId(
  providerId: TeamLaunchRequest['providerId'],
  value: unknown
): TeamLaunchRequest['providerBackendId'] | undefined {
  const rawProviderBackendId = assertOptionalString(value, 'providerBackendId');
  const providerBackendId = migrateProviderBackendId(providerId, rawProviderBackendId);
  if (rawProviderBackendId && !providerBackendId) {
    throw new TeamRequestValidationError(PROVIDER_BACKEND_ERROR);
  }
  return providerBackendId;
}

export function parseLaunchProviderBackendId(
  providerId: TeamLaunchRequest['providerId'],
  value: unknown
): TeamLaunchRequest['providerBackendId'] | undefined {
  const rawProviderBackendId = assertOptionalString(value, 'providerBackendId');
  const providerBackendId = migrateProviderBackendId(providerId, rawProviderBackendId);
  if (providerBackendId || !rawProviderBackendId) {
    return providerBackendId;
  }
  if (isTeamProviderBackendId(rawProviderBackendId)) {
    return undefined;
  }
  throw new TeamRequestValidationError(PROVIDER_BACKEND_ERROR);
}

export function parseCreateMembers(
  payloadMembers: unknown,
  defaultProviderId: TeamLaunchRequest['providerId']
): TeamCreateConfigRequest['members'] {
  if (payloadMembers === undefined) {
    return [];
  }
  if (!Array.isArray(payloadMembers)) {
    throw new TeamRequestValidationError('members must be an array');
  }

  const seenNames = new Set<string>();
  return payloadMembers.map((member) => {
    if (!member || typeof member !== 'object') {
      throw new TeamRequestValidationError('member must be object');
    }
    const rawMember = member as Record<string, unknown>;
    const nameValidation = validateTeammateName(rawMember.name);
    if (!nameValidation.valid) {
      throw new TeamRequestValidationError(nameValidation.error ?? 'Invalid member name');
    }
    const name = nameValidation.value!;
    const suffix = parseNumericSuffixName(name);
    if (suffix && suffix.suffix >= 2)
      throw new TeamRequestValidationError(
        'Member name is reserved for runtime-managed numeric suffixes'
      );
    const normalizedName = name.toLowerCase();
    if (seenNames.has(normalizedName)) {
      throw new TeamRequestValidationError('member names must be unique');
    }
    seenNames.add(normalizedName);

    const role = assertOptionalString(rawMember.role, 'member role');
    const workflow = assertOptionalString(rawMember.workflow, 'member workflow');
    if (rawMember.isolation !== undefined && rawMember.isolation !== 'worktree') {
      throw new TeamRequestValidationError('member isolation must be "worktree" when provided');
    }
    const providerId =
      rawMember.providerId == null ? undefined : parseProviderId(rawMember.providerId);
    const providerBackendId = parseProviderBackendId(
      providerId ?? defaultProviderId,
      rawMember.providerBackendId
    );
    const model = assertOptionalString(rawMember.model, 'member model');
    const effort = assertOptionalEffort(rawMember.effort, providerId ?? defaultProviderId);
    const fastMode = assertOptionalFastMode(rawMember.fastMode);
    const mcpPolicy = normalizeTeamMemberMcpPolicy(rawMember.mcpPolicy);

    return {
      name,
      ...(role ? { role } : {}),
      ...(workflow ? { workflow } : {}),
      ...(rawMember.isolation === 'worktree' ? { isolation: 'worktree' as const } : {}),
      ...(providerId ? { providerId } : {}),
      ...(providerBackendId ? { providerBackendId } : {}),
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
      ...(fastMode ? { fastMode } : {}),
      ...(mcpPolicy ? { mcpPolicy } : {}),
    };
  });
}

/**
 * `savedProviderId` is the provider the team has saved: an explicit effort is
 * checked against it when the request names no provider (the launch inherits it).
 */
export function parseLaunchRequest(
  teamName: string,
  body: unknown,
  savedProviderId?: TeamLaunchRequest['providerId'],
  options?: { inheritedEffortFromHostSource?: true }
): TeamLaunchRequest {
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const command = parseOptionalTeamCommand(payload.command);
  const bootstrapError = validateBootstrapOnlyLaunchRequest(payload);
  if (bootstrapError) throw new TeamRequestValidationError(bootstrapError);
  const providerId = payload.providerId == null ? undefined : parseProviderId(payload.providerId);
  const prompt = assertOptionalString(payload.prompt, 'prompt');
  const providerBackendId = parseLaunchProviderBackendId(providerId, payload.providerBackendId);
  const model = assertOptionalString(payload.model, 'model');
  let effort: EffortLevel | undefined;
  if (options?.inheritedEffortFromHostSource && !providerId && !savedProviderId) {
    if (payload.effort != null && payload.effort !== '') {
      if (!isTeamEffortLevel(payload.effort))
        throw new TeamRequestValidationError(`effort must be one of: ${formatEffortLevelList()}`);
      effort = payload.effort;
    }
  } else
    effort = assertOptionalEffort(payload.effort, providerId ?? savedProviderId ?? 'anthropic');
  const fastMode = assertOptionalFastMode(payload.fastMode);
  const limitContext = assertOptionalBoolean(payload.limitContext, 'limitContext');
  const clearContext = assertOptionalBoolean(payload.clearContext, 'clearContext');
  const skipPermissions = assertOptionalBoolean(payload.skipPermissions, 'skipPermissions');
  const worktree = assertOptionalString(payload.worktree, 'worktree');
  const extraCliArgs = assertOptionalExtraCliArgs(payload.extraCliArgs);
  const allowExperimentalLocalModels = assertOptionalBoolean(
    payload.allowExperimentalLocalModels,
    'allowExperimentalLocalModels'
  );

  return {
    teamName,
    ...(command ? { command } : {}),
    ...(payload.savedSettingsFingerprint !== undefined
      ? {
          savedSettingsFingerprint: assertOptionalString(
            payload.savedSettingsFingerprint,
            'savedSettingsFingerprint'
          ),
        }
      : {}),
    ...(payload.savedRosterCommandId !== undefined
      ? {
          savedRosterCommandId: assertOptionalString(
            payload.savedRosterCommandId,
            'savedRosterCommandId'
          ),
        }
      : {}),
    runtimeSelectionVersion: normalizeRuntimeSelectionVersion(payload.runtimeSelectionVersion),
    cwd: assertAbsoluteCwd(payload.cwd),
    providerId,
    ...(providerBackendId && {
      providerBackendId,
    }),
    ...(prompt && {
      prompt,
    }),
    ...(payload.bootstrapOnly === true ? { bootstrapOnly: true as const } : {}),
    ...(model && {
      model,
    }),
    ...(effort && {
      effort,
    }),
    ...(fastMode && {
      fastMode,
    }),
    ...(limitContext !== undefined && {
      limitContext,
    }),
    ...(clearContext !== undefined && {
      clearContext,
    }),
    ...(skipPermissions !== undefined && {
      skipPermissions,
    }),
    ...(worktree && {
      worktree,
    }),
    ...(extraCliArgs && {
      extraCliArgs,
    }),
    ...(allowExperimentalLocalModels !== undefined && {
      allowExperimentalLocalModels,
    }),
  };
}

export function parseCreateTeamRequest(body: unknown): TeamCreateConfigRequest {
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const command = parseOptionalTeamCommand(payload.command);
  const runtimeSelectionVersion = normalizeRuntimeSelectionVersion(payload.runtimeSelectionVersion);
  if (
    runtimeSelectionVersion === 1 &&
    !payload.providerId &&
    (payload.model || payload.providerBackendId)
  ) {
    throw new TeamRequestValidationError('Explicit model/backend requires a provider');
  }
  const teamName = assertProvisioningTeamName(payload.teamName);
  const providerId = payload.providerId == null ? undefined : parseProviderId(payload.providerId);
  const providerBackendId = parseLaunchProviderBackendId(providerId, payload.providerBackendId);
  const displayName = assertOptionalString(payload.displayName, 'displayName');
  const description = assertOptionalString(payload.description, 'description');
  const color = assertOptionalString(payload.color, 'color');
  const cwd = assertOptionalCwd(payload.cwd);
  const prompt = assertOptionalString(payload.prompt, 'prompt');
  const model = assertOptionalString(payload.model, 'model');
  const effort = assertOptionalEffort(payload.effort, providerId ?? 'anthropic');
  const fastMode = assertOptionalFastMode(payload.fastMode);
  const limitContext = assertOptionalBoolean(payload.limitContext, 'limitContext');
  const skipPermissions = assertOptionalBoolean(payload.skipPermissions, 'skipPermissions');
  const worktree = assertOptionalString(payload.worktree, 'worktree');
  const extraCliArgs = assertOptionalExtraCliArgs(payload.extraCliArgs);

  let projectContextMode: TeamCreateConfigRequest['projectContextMode'];
  try {
    projectContextMode = parseNewTeamProjectContextMode(payload.projectContextMode);
  } catch {
    throw new TeamRequestValidationError('projectContextMode must be shared or per_project');
  }
  const request: TeamCreateConfigRequest = {
    teamName,
    ...(command ? { command } : {}),
    projectContextMode,
    runtimeSelectionVersion,
    members: parseCreateMembers(payload.members, providerId ?? 'anthropic'),
    ...(displayName ? { displayName } : {}),
    ...(description ? { description } : {}),
    ...(color ? { color } : {}),
    ...(cwd ? { cwd } : {}),
    ...(prompt ? { prompt } : {}),
    ...(providerId ? { providerId } : {}),
    ...(providerBackendId ? { providerBackendId } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(fastMode ? { fastMode } : {}),
    ...(assertOptionalBoolean(payload.syncModelsWithLead, 'syncModelsWithLead') !== undefined
      ? { syncModelsWithLead: payload.syncModelsWithLead as boolean }
      : {}),
    ...(limitContext !== undefined ? { limitContext } : {}),
    ...(skipPermissions !== undefined ? { skipPermissions } : {}),
    ...(worktree ? { worktree } : {}),
    ...(extraCliArgs ? { extraCliArgs } : {}),
  };
  if (runtimeSelectionVersion === 1) {
    for (const runtime of [request, ...request.members]) {
      const provider = runtime.providerId ?? request.providerId;
      if (!provider && (runtime.model || runtime.providerBackendId)) {
        throw new TeamRequestValidationError('Explicit model/backend requires a provider');
      }
    }
  }
  // Each persisted metadata file has a 256 KiB reader ceiling. Reserve room for
  // generated member colors/agentType/timestamps rather than writing unreadable drafts.
  if (request.members.length > 100 || Buffer.byteLength(JSON.stringify(request)) > 240 * 1024) {
    throw new TeamRequestValidationError('Draft exceeds metadata persistence limits');
  }
  return request;
}

function getObjectPayload(body: unknown): Record<string, unknown> {
  if (body === undefined) {
    return {};
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new TeamRequestValidationError('draft launch body must be an object');
  }
  return body as Record<string, unknown>;
}

function pickOptionalString(
  payload: Record<string, unknown>,
  key: string,
  fallback: string | undefined,
  fieldName: string
): string | undefined {
  return Object.hasOwn(payload, key) ? assertOptionalString(payload[key], fieldName) : fallback;
}

function pickOptionalBoolean(
  payload: Record<string, unknown>,
  key: string,
  fallback: boolean | undefined,
  fieldName: string
): boolean | undefined {
  return Object.hasOwn(payload, key) ? assertOptionalBoolean(payload[key], fieldName) : fallback;
}

export function parseDraftLaunchCreateRequest(
  savedRequest: TeamCreateRequest,
  body: unknown
): TeamCreateRequest {
  const payload = getObjectPayload(body);
  const bootstrapError = validateBootstrapOnlyLaunchRequest(payload);
  if (bootstrapError) throw new TeamRequestValidationError(bootstrapError);
  if (payload.bootstrapOnly) throw new TeamRequestValidationError('Finish team setup first');
  normalizeRuntimeSelectionVersion(payload.runtimeSelectionVersion);
  const teamName = Object.hasOwn(payload, 'teamName')
    ? assertProvisioningTeamName(payload.teamName)
    : savedRequest.teamName;
  const cwd = Object.hasOwn(payload, 'cwd') ? assertAbsoluteCwd(payload.cwd) : savedRequest.cwd;
  if (!cwd) {
    throw new TeamRequestValidationError('cwd is required');
  }

  const savedSelection = resolveTeamRuntimeSelection(savedRequest);
  const explicitProviderId =
    payload.providerId == null ? undefined : parseProviderId(payload.providerId);
  const providerId =
    explicitProviderId ??
    (savedSelection.status === 'selected' ? savedSelection.providerId : undefined);
  const providerChangedFromSaved =
    explicitProviderId != null &&
    (savedSelection.status === 'unresolved' || explicitProviderId !== savedSelection.providerId);
  const providerBackendId = parseLaunchProviderBackendId(
    providerId,
    Object.hasOwn(payload, 'providerBackendId')
      ? payload.providerBackendId
      : providerChangedFromSaved
        ? undefined
        : savedRequest.providerBackendId
  );
  const effort = assertOptionalEffort(
    Object.hasOwn(payload, 'effort')
      ? payload.effort
      : providerChangedFromSaved
        ? undefined
        : savedRequest.effort,
    providerId
  );
  const fastMode = Object.hasOwn(payload, 'fastMode')
    ? assertOptionalFastMode(payload.fastMode)
    : providerChangedFromSaved
      ? undefined
      : savedRequest.fastMode;
  const extraCliArgs = Object.hasOwn(payload, 'extraCliArgs')
    ? assertOptionalExtraCliArgs(payload.extraCliArgs)
    : savedRequest.extraCliArgs;
  if (extraCliArgs) {
    assertOptionalExtraCliArgs(extraCliArgs);
  }

  return {
    teamName,
    // An HTTP draft is an existing persisted team, never a new create request.
    // Missing legacy mode remains shared and overrides cannot silently migrate it.
    projectContextMode: savedRequest.projectContextMode ?? 'shared',
    runtimeSelectionVersion: normalizeRuntimeSelectionVersion(savedRequest.runtimeSelectionVersion),
    displayName: savedRequest.displayName,
    description: savedRequest.description,
    color: savedRequest.color,
    members: savedRequest.members,
    cwd,
    prompt: pickOptionalString(payload, 'prompt', savedRequest.prompt, 'prompt'),
    providerId,
    ...(providerBackendId ? { providerBackendId } : {}),
    model: pickOptionalString(
      payload,
      'model',
      providerChangedFromSaved ? undefined : savedRequest.model,
      'model'
    ),
    ...(effort ? { effort } : {}),
    ...(fastMode ? { fastMode } : {}),
    limitContext: pickOptionalBoolean(
      payload,
      'limitContext',
      providerChangedFromSaved ? undefined : savedRequest.limitContext,
      'limitContext'
    ),
    skipPermissions: pickOptionalBoolean(
      payload,
      'skipPermissions',
      savedRequest.skipPermissions,
      'skipPermissions'
    ),
    worktree: pickOptionalString(payload, 'worktree', savedRequest.worktree, 'worktree'),
    allowExperimentalLocalModels: pickOptionalBoolean(
      payload,
      'allowExperimentalLocalModels',
      undefined,
      'allowExperimentalLocalModels'
    ),
    ...(extraCliArgs ? { extraCliArgs } : {}),
  };
}

export function withRuntimeTeamName(teamName: string, body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new TeamRequestValidationError('runtime body must be an object');
  }
  const payload = body as Record<string, unknown>;
  const bodyTeamName = typeof payload.teamName === 'string' ? payload.teamName.trim() : '';
  if (bodyTeamName && bodyTeamName !== teamName) {
    throw new TeamRequestValidationError('runtime body teamName must match route teamName');
  }
  return { ...payload, teamName };
}
