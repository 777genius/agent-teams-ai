import { parseLiveRosterResponse } from '@agent-teams/legacy-agent-host/team-host/readiness';

import { BackendRoutingError } from '../application/backendBinding';

import {
  captureLocalModelReadinessOrigin,
  captureReadinessInputs,
  createReadinessPreparation,
  preserveCapturedDispatchBudget,
  readinessOriginDigest,
  readinessRemaining,
} from './CapturedReadinessOrigin';

import type { BackendHandle } from '../../contracts';
import type { BackendOwnerBinding } from '../application/backendBinding';
import type { BackendOwnerRouter, BoundBackendCommand } from '../application/BackendOwnerRouter';
import type {
  CapturedReadinessOrigin,
  LocalModelReadinessContext,
  ReadinessDefinition,
} from './CapturedReadinessOrigin';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';

type CaptureResponse = Extract<
  ReturnType<typeof parseLiveRosterResponse>,
  { liveRosterCapture: unknown }
>;
interface Conversation {
  router: BackendOwnerRouter;
  handle: BackendHandle;
  command: BoundBackendCommand;
  definition: ReadinessDefinition;
  payload: Record<string, unknown>;
  budget: LocalModelReadinessContext;
  owner: BackendOwnerBinding;
  current(): void;
  observe?(response: CaptureResponse): Promise<void>;
}
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const held = (): never => {
  throw new BackendRoutingError('hold', 'unknown');
};

function capturedCurrent(options: Conversation): void {
  try {
    options.current();
  } catch (error) {
    if (error instanceof BackendRoutingError && error.outcome === 'not-dispatched') held();
    throw error;
  }
}

function assertCapture(options: Conversation, response: CaptureResponse): void {
  const { capture, project } = {
    capture: response.liveRosterCapture,
    project: response.projectDefinition,
  };
  const { command, handle, definition, payload } = options;
  if (
    project
      ? project.logicalCommandId !== command.commandId ||
        project.logicalHandleId !== handle.handleId ||
        project.logicalTeamId !== definition.scope.teamId ||
        project.logicalExpectedRevision !== payload.expectedRevision ||
        project.logicalRequestDigest !==
          readinessOriginDigest({ commandId: command.commandId, payload })
      : capture.commandId !== command.commandId ||
        capture.teamId !== definition.scope.teamId ||
        capture.requestDigest !==
          readinessOriginDigest({ commandId: command.commandId, payload }) ||
        capture.expectedRevision !== payload.expectedRevision
  )
    held();
}

/** Cold lookup may settle a proven uncontinued capture, but never resumes its allocation. */
export async function settleCapturedLiveRoster(
  options: Conversation,
  response: CaptureResponse
): Promise<JsonValue> {
  assertCapture(options, response);
  capturedCurrent(options);
  const budget = preserveCapturedDispatchBudget(options.budget);
  readinessRemaining(budget, 'unknown');
  const raw = await options.router.request(options.handle, {
    ...options.command,
    method: 'team.roster.lookup',
    payload: { expected: options.payload } as JsonValue,
    control: true,
    requestBudget: budget,
    liveRoster: { phase: 'settle', captureDigest: response.liveRosterCapture.captureDigest },
  });
  capturedCurrent(options);
  const terminal = parseLiveRosterResponse(raw);
  if (
    terminal.ok ||
    terminal.outcome !== 'rejected' ||
    !terminal.uncontinuedCapture ||
    readinessOriginDigest(terminal.uncontinuedCapture) !==
      readinessOriginDigest(response.liveRosterCapture)
  )
    return held();
  assertCapture(options, {
    ok: true,
    liveRosterCapture: terminal.uncontinuedCapture,
    ...(terminal.projectDefinition ? { projectDefinition: terminal.projectDefinition } : {}),
  });
  if (
    readinessOriginDigest(terminal.projectDefinition ?? null) !==
    readinessOriginDigest(response.projectDefinition ?? null)
  )
    return held();
  return raw;
}

/** Each child capture shares the original Main owner, observer and action deadline. */
export async function continueCapturedLiveRoster(
  options: Conversation,
  initial: JsonValue
): Promise<JsonValue> {
  const budget = preserveCapturedDispatchBudget(options.budget);
  const seen = new Set<string>();
  let raw = initial;
  for (;;) {
    capturedCurrent(options);
    if (!object(raw) || !('liveRosterCapture' in raw || 'liveRosterPending' in raw)) return raw;
    const response = parseLiveRosterResponse(raw);
    if (!response.ok || !('liveRosterCapture' in response)) return held();
    assertCapture(options, response);
    const capture = response.liveRosterCapture,
      project = response.projectDefinition;
    const key = readinessOriginDigest([capture.teamId, capture.commandId, capture.captureDigest]);
    if (seen.has(key)) return held();
    seen.add(key);
    try {
      await options.observe?.(response);
    } catch (error) {
      try {
        return await settleCapturedLiveRoster(options, response);
      } catch {
        throw error;
      }
    }
    capturedCurrent(options);
    let origin: CapturedReadinessOrigin | undefined;
    if (capture.target.provider === 'opencode') {
      origin = createReadinessPreparation(
        await captureLocalModelReadinessOrigin({
          ...captureReadinessInputs(),
          kind: 'team',
          owner: options.owner,
          contextId: options.definition.contextId,
          commandId: project ? capture.commandId : options.command.commandId,
          ...(project ? { projectDefinitionSelectionDigest: project.selectionDigest } : {}),
          selection: {
            handleId: options.handle.handleId,
            scope: options.definition.scope,
            payload: options.payload,
            liveRosterCapture: capture,
          },
          workspaces: [capture.target.workspace],
          targets: [
            { workspace: capture.target.workspace, providerId: capture.target.modelProviderId },
          ],
          current: () => capturedCurrent(options),
          budget,
        }),
        budget
      );
      capturedCurrent(options);
    }
    raw = await options.router.request(options.handle, {
      ...options.command,
      requestBudget: budget,
      liveRoster: {
        phase: 'continue',
        captureDigest: capture.captureDigest,
        remainingMs: readinessRemaining(budget, 'unknown'),
      },
      ...(origin ? { localModelReadinessOrigin: origin } : {}),
    });
  }
}
