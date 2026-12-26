import { createHostTeamRoster, parseRosterReplacement } from '@features/agent-backend/main';

import { HttpBadRequestError, parseDraftLaunchCreateRequest } from '../teamRouteParsers';

import type { AgentBackendApi, BackendHandle } from '@features/agent-backend/contracts';
import type { TeamCreateRequest, TeamLaunchRequest } from '@shared/types/team';

export function readHostHttpRoster(value: unknown): ReturnType<typeof parseRosterReplacement> {
  try {
    return parseRosterReplacement(value);
  } catch {
    throw new HttpBadRequestError(
      'Shared Host Launch requires the original roster object from Get.'
    );
  }
}

/** A shared first launch consumes the caller's original snapshot, never newly read defaults. */
export async function prepareHostHttpRoster(options: {
  backend: AgentBackendApi;
  handle: BackendHandle;
  current(): boolean;
  request: TeamLaunchRequest;
  body: Record<string, unknown>;
}): Promise<string> {
  const { request, body } = options;
  const source = readHostHttpRoster(body.roster);
  if (
    !request.command ||
    !source.savedSettings ||
    source.memberSettingsRelaunch ||
    source.savedSettings.projectContextMode === 'per_project' ||
    (request.savedSettingsFingerprint &&
      request.savedSettingsFingerprint !== source.expectedRevision)
  )
    throw new HttpBadRequestError(
      'Host Launch roster must match the original shared configuration.'
    );
  const captured: TeamCreateRequest = {
    ...source.savedSettings,
    teamName: request.teamName,
    members: source.members,
  };
  // Preserve the existing HTTP override and provider-change rules against this original object.
  const { teamName: _caller, roster: _roster, ...overrides } = body;
  const {
    teamName: _target,
    members: _members,
    ...settings
  } = parseDraftLaunchCreateRequest(captured, overrides);
  const savedSettings = { ...source.savedSettings, ...settings };
  for (const key of ['providerBackendId', 'effort', 'fastMode', 'extraCliArgs'] as const)
    if (!Object.hasOwn(settings, key)) delete savedSettings[key];
  const commandId = `${request.command.commandId}:roster`;
  const roster = createHostTeamRoster({
    backend: options.backend,
    captureScope: () => options.current,
    resolve: async () => ({ handle: { ...options.handle } }),
    invalidateReads: () => undefined,
  });
  await roster.replaceMembers(request.teamName, {
    command: { commandId, idempotencyKey: commandId },
    members: source.members,
    configuration: { expectedRevision: source.expectedRevision, savedSettings },
  });
  return commandId;
}
