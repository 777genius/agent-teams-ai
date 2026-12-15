import {
  HostTeamOperationError,
  hostTeamSelectionKey,
  isHostTeamSelectionKey,
  matchesHostTeamRun,
  parseHostTeamRunId,
  parseHostTeamSelectionKey,
} from '@features/agent-backend/contracts';
import {
  assertMatchingConfiguration,
  BackendRoutingError,
  captureHostTeamReads,
  createConfiguredHostTeam,
  createHostTeamLaunchSubmission,
  createHostTeamLifecycle,
  parseLaunchModelPreparation,
  projectHostProjectProgress,
  projectHostProvisioningProgress,
  projectHostSavedTeamRequest,
  projectHostTeamSummaries,
  projectHostTeamView,
  readHostLaunchConfiguration,
  readHostProjectContext,
} from '@features/agent-backend/main';

import { HttpBadRequestError, parseLaunchRequest } from '../teamRouteParsers';

import { prepareHostHttpRoster, readHostHttpRoster } from './prepareHostHttpRoster';

import type { HttpAgentBackendScope } from '../agentBackend';
import type { AgentBackendApi, BackendConnectionSnapshot } from '@features/agent-backend/contracts';
import type { CapturedHostTeamReads } from '@features/agent-backend/main';
import type { TeamCreateConfigRequest, TeamSummary } from '@shared/types/team';
import type { FastifyInstance } from 'fastify';

type Connection = BackendConnectionSnapshot['bindings'][number];

export class HostTeamHttpError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 409
  ) {
    super(message);
  }
}

/** The existing HTTP server captures the app owner once; request data never selects another one. */
export function createHostTeamHttp(
  app: FastifyInstance,
  supplied: HttpAgentBackendScope | undefined
) {
  if (supplied?.selected !== true) return undefined;
  const feature = supplied.feature,
    contextId = supplied.contextId;
  const originalCurrent = supplied.isCurrent.bind(supplied);
  let closed = false;
  const current = () => !closed && originalCurrent();
  const check = () => {
    if (!current())
      throw new HostTeamHttpError('APP_CONTEXT_MISMATCH', 'The captured app context changed.');
  };
  const scope = { feature, contextId, isCurrent: current };
  app.addHook('preClose', async () => {
    closed = true;
  });
  const backend: AgentBackendApi = {
    async getConnections() {
      check();
      await feature.initialize();
      check();
      const snapshot = await feature.discoverBindings(contextId, { isCurrent: current });
      check();
      if (snapshot.state !== 'ready')
        throw new HostTeamHttpError('HOST_UNAVAILABLE', 'The selected Host is unavailable.', 503);
      return snapshot;
    },
    async invoke(request) {
      check();
      const guard = {
        isCurrent: () => current() && feature.authorizeHandle(contextId, request.handle),
      };
      if (!guard.isCurrent())
        throw new HostTeamHttpError(
          'HOST_TARGET_UNAVAILABLE',
          'The original Host target is unavailable.'
        );
      const result = await feature.facade.invoke(request, guard);
      if (!guard.isCurrent())
        throw new HostTeamOperationError('APP_CONTEXT_MISMATCH', 'unknown', request.commandId);
      return result;
    },
  };
  const lifecycle = createHostTeamLifecycle(backend);
  async function reads(): Promise<CapturedHostTeamReads> {
    check();
    const captured = await captureHostTeamReads(scope);
    if (!captured || captured.unavailableOwners.length)
      throw new HostTeamHttpError(
        'HOST_UNAVAILABLE',
        'The original Host catalog is incomplete.',
        503
      );
    return captured;
  }
  async function resolve(
    captured: CapturedHostTeamReads,
    name: string
  ): Promise<Connection | undefined> {
    if (isHostTeamSelectionKey(name)) {
      let handleId: string;
      try {
        handleId = parseHostTeamSelectionKey(name);
      } catch {
        throw new HttpBadRequestError('Invalid Host team key.');
      }
      if (!captured.bindings.some((row) => row.handle.handleId === handleId))
        throw new HostTeamHttpError(
          'HOST_TARGET_UNAVAILABLE',
          'The original Host team is unavailable.',
          404
        );
      return captured.connection(name);
    }
    // Compatibility names come from owner-issued product identity, never the editable display label.
    const matches: Connection[] = [];
    for (const connection of captured.bindings) {
      const product = await captured.product(hostTeamSelectionKey(connection.handle.handleId));
      if (product.data.teamName === name) matches.push(connection);
    }
    captured.assertCurrent();
    if (matches.length > 1)
      throw new HostTeamHttpError('HOST_TARGET_AMBIGUOUS', 'Use the exact Host team key.');
    return matches[0];
  }
  async function required(name: string) {
    const captured = await reads(),
      connection = await resolve(captured, name);
    if (!connection)
      throw new HostTeamHttpError(
        'HOST_TARGET_UNAVAILABLE',
        'The selected Host does not own this team.',
        404
      );
    return { captured, connection, key: hostTeamSelectionKey(connection.handle.handleId) };
  }
  const submit = createHostTeamLaunchSubmission({
    backend,
    captureScope: () => current,
    invalidateReads: () => undefined,
  });
  return {
    async create(request: TeamCreateConfigRequest) {
      if (!request.command)
        throw new HttpBadRequestError(
          'Host Create requires one stable commandId and idempotencyKey.'
        );
      check();
      try {
        const result = await createConfiguredHostTeam({
          feature,
          contextId,
          request,
          guard: { isCurrent: current },
        });
        if (!current())
          throw new HostTeamOperationError(
            'APP_CONTEXT_MISMATCH',
            'unknown',
            request.command.commandId
          );
        return result;
      } catch (error) {
        if (error instanceof BackendRoutingError)
          throw new HostTeamOperationError(error.code, error.outcome, request.command.commandId);
        throw error;
      }
    },
    async list(legacy: TeamSummary[]) {
      const captured = await reads(),
        rows: TeamSummary[] = [];
      for (const connection of captured.bindings) {
        const key = hostTeamSelectionKey(connection.handle.handleId);
        const { data } = await captured.product(key);
        const { configuration } = await captured.savedConfiguration(key);
        assertMatchingConfiguration(data, configuration);
        const saved = configuration.savedSettings;
        rows.push({
          teamName: key,
          budgetTeamName: data.teamName,
          ownerResourceRef: connection.ownerResourceRef,
          projectContextMode: connection.projectContextMode,
          displayName: saved?.displayName ?? connection.label,
          description: saved?.description ?? '',
          ...(saved?.color === undefined ? {} : { color: saved.color }),
          ...(saved?.cwd ? { projectPath: saved.cwd } : {}),
          ...(data.lifecycle?.deletedAt ? { deletedAt: data.lifecycle.deletedAt } : {}),
          memberCount: data.members.filter((member) => member.role === 'member').length,
          members: data.members,
          leadName: data.members.find((member) => member.role === 'lead')?.name,
          taskCount: data.tasks.filter((task) => task.status !== 'deleted').length,
          lastActivity: data.messages.reduce<string | null>(
            (latest, message) =>
              latest === null || message.timestamp > latest ? message.timestamp : latest,
            null
          ),
        });
      }
      captured.assertCurrent();
      return [
        ...legacy.filter((row) => !isHostTeamSelectionKey(row.teamName)),
        ...projectHostTeamSummaries(rows, [...captured.bindings]),
      ];
    },
    async detail(name: string, configurationOnly: boolean) {
      const captured = await reads(),
        connection = await resolve(captured, name);
      if (!connection) return undefined;
      const key = hostTeamSelectionKey(connection.handle.handleId);
      const { data, assertCurrent } = await captured.product(key);
      const { configuration } = await captured.savedConfiguration(key);
      assertMatchingConfiguration(data, configuration);
      const savedRequest = projectHostSavedTeamRequest(key, configuration);
      const result = projectHostTeamView(
        { ...data, teamName: key, kanbanState: { ...data.kanbanState, teamName: key } },
        connection
      );
      const config = savedRequest
        ? {
            ...result.config,
            name: savedRequest.displayName ?? connection.label,
            description: savedRequest.description,
            color: savedRequest.color,
            projectPath: savedRequest.cwd,
            projectContextMode: savedRequest.projectContextMode,
          }
        : result.config;
      assertCurrent();
      return {
        ...result,
        config,
        savedRequest,
        configurationRevision: configuration.revision,
        roster: {
          expectedRevision: configuration.revision,
          members: configuration.members
            .filter((member) => member.role !== 'lead')
            .map((member) => ({ name: member.name, ...structuredClone(member.settings) })),
          ...(configuration.savedSettings
            ? { savedSettings: structuredClone(configuration.savedSettings) }
            : {}),
        },
        ...(configurationOnly ? {} : { pendingCreate: data.runtimeNeverLaunched === true }),
      };
    },
    async launch(name: string, body: unknown) {
      if (!isHostTeamSelectionKey(name))
        throw new HttpBadRequestError(
          'Host Launch requires the exact teamName returned by Create or Get.'
        );
      const { captured, connection, key } = await required(name);
      if (connection.projectContext)
        throw new HostTeamHttpError(
          'PROJECT_COPY_NOT_LAUNCHABLE',
          'Launch the logical team with this project as cwd.'
        );
      const raw = body as Record<string, unknown> | undefined;
      const originalRoster = raw?.roster === undefined ? undefined : readHostHttpRoster(raw.roster);
      const request = parseLaunchRequest(
        key,
        body,
        originalRoster?.savedSettings?.providerId,
        connection.projectContextMode === 'per_project'
          ? { inheritedEffortFromHostSource: true }
          : undefined
      );
      if (!request.command)
        throw new HttpBadRequestError(
          'Host Launch requires the original stable commandId and idempotencyKey.'
        );
      if (raw?.modelPreparation !== undefined)
        request.modelPreparation = parseLaunchModelPreparation(raw.modelPreparation);
      // Existing per-project owner admission remains authoritative. This read only preserves the public running-family refusal.
      for (const sibling of captured.bindings.filter(
        (row) =>
          row.projectContext?.logicalHandleId === connection.handle.handleId &&
          row.projectContext.projectPath !== request.cwd
      )) {
        const state = await lifecycle.read(sibling, current);
        captured.assertCurrent();
        if (
          state?.alive ||
          state?.launch.members.some((member) =>
            ['pending-bootstrap', 'pending-human'].includes(member.status)
          )
        )
          throw new HostTeamHttpError(
            'TEAM_PROJECT_CONTEXT_RUNNING',
            'This team is running in another project. Stop it first.'
          );
      }
      captured.assertCurrent();
      if (!request.savedRosterCommandId) {
        const source = await readHostProjectContext(backend, connection, current, request.cwd);
        captured.assertCurrent();
        if (source.view.mode === 'shared')
          request.savedRosterCommandId = await prepareHostHttpRoster({
            backend,
            handle: connection.handle,
            current,
            request,
            body: raw ?? {},
          });
        else if (raw?.roster !== undefined)
          throw new HttpBadRequestError(
            'Project Launch uses the original savedSettingsFingerprint, without a shared roster override.'
          );
      } else if (raw?.roster !== undefined)
        throw new HttpBadRequestError(
          'Use either the original roster object or its confirmed savedRosterCommandId.'
        );
      try {
        return await submit(request);
      } catch (error) {
        if (!current())
          throw new HostTeamOperationError(
            'APP_CONTEXT_MISMATCH',
            'unknown',
            request.command.commandId
          );
        throw error;
      }
    },
    async provisioning(runId: string) {
      let run: ReturnType<typeof parseHostTeamRunId>;
      try {
        run = parseHostTeamRunId(runId);
      } catch {
        throw new HttpBadRequestError('Invalid Host runId.');
      }
      const { captured, connection } = await required(hostTeamSelectionKey(run.handleId));
      const view = await readHostLaunchConfiguration(backend, connection.handle, run.launchId);
      captured.assertCurrent();
      if (!view || !matchesHostTeamRun(run, view.launch))
        throw new HostTeamHttpError('UNKNOWN_RUN', 'Unknown runId', 404);
      const snapshot: BackendConnectionSnapshot = {
        state: 'ready',
        bindings: [...captured.bindings],
      };
      return projectHostProjectProgress(
        projectHostProvisioningProgress(run.handleId, view),
        snapshot,
        () => captured.assertCurrent()
      );
    },
    async board(name: string, projectPath?: string) {
      const captured = await reads(),
        connection = await resolve(captured, name);
      if (!connection) return undefined;
      const logical = captured.logicalConnection(connection),
        logicalKey = hostTeamSelectionKey(logical.handle.handleId);
      const relation = connection.projectContext;
      if (relation && projectPath && relation.projectPath !== projectPath)
        throw new HostTeamHttpError(
          'PROJECT_MISMATCH',
          `This history belongs to ${relation.projectPath}.`
        );
      const context = await readHostProjectContext(
        backend,
        logical,
        current,
        projectPath ?? relation?.projectPath,
        true
      );
      captured.assertCurrent();
      const view = context.view;
      if (view.state === 'needs_project')
        throw new HostTeamHttpError(
          'PROJECT_REQUIRED',
          `Pass projectPath: ${context.histories.map((row) => row.projectPath).join(', ')}.`
        );
      if (view.state === 'empty')
        throw new HostTeamHttpError('NO_PROJECT_HISTORY', 'Launch this team in the project first.');
      if (view.state === 'pending' || (view.mode === 'per_project' && context.boardReady !== true))
        throw new HostTeamHttpError(
          'PROJECT_LAUNCH_INCOMPLETE',
          'The original project launch is incomplete.'
        );
      if (view.state !== 'ready')
        throw new HostTeamHttpError('HOST_TARGET_UNAVAILABLE', 'Project target changed.');
      if (view.mode === 'shared') return { teamName: view.executionTeamName };
      const execution = captured.connection(view.executionTeamName);
      if (relation && execution.handle.handleId !== connection.handle.handleId)
        throw new HostTeamHttpError('PROJECT_MISMATCH', 'The original project history changed.');
      return {
        teamName: view.executionTeamName,
        logicalTeamName: logicalKey,
        projectPath: view.projectPath,
      };
    },
  };
}

export type HostTeamHttp = NonNullable<ReturnType<typeof createHostTeamHttp>>;

export function hostTeamHttpFailure(
  error: unknown
):
  | { code: string; statusCode: number; error: string; outcome?: string; commandId?: string }
  | undefined {
  if (error instanceof HostTeamHttpError)
    return { code: error.code, statusCode: error.statusCode, error: error.message };
  if (error instanceof HostTeamOperationError)
    return {
      code: error.code,
      // Invalid input with an authoritative refusal is not a conflict or an uncertain effect.
      statusCode:
        error.outcome === 'unknown'
          ? 503
          : error.code === 'invalid' && error.outcome === 'rejected'
            ? 400
            : 409,
      error: error.message,
      outcome: error.outcome,
      ...(error.commandId ? { commandId: error.commandId } : {}),
    };
  return undefined;
}
