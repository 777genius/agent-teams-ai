import { runtimeSourceOriginalsInputSchema } from './runtimeSourceOriginalsSchema.js';
import { READINESS_EPOCH_MAX_MS } from '../management/readinessEpoch.js';
import { boundProductCommandReceipt } from '../team/boundProductCommandReceipt.js';
import { parseMessagesPageQuery } from './parseMessagesPageQuery.js';
import type { createHostProjectContextComposition } from './createHostProjectContextComposition.js';
import type { RuntimeTeamCoordinator } from './RuntimeTeamCoordinator.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { TeamOwnerError, taskInventorySchema } from '../team/contracts.js';
import { replaceRosterPayloadSchema } from '../team/rosterSchema.js';
import type { TeamHostProfile } from './teamHostProfile.js';
import type { HostMethod } from '../index.js';
import { z } from 'zod';
import { hostOwnerSchema } from '../owned-process/readCapturedProfile.js';
export { hostOwnerSchema } from '../owned-process/readCapturedProfile.js';
import { localModelReadinessPreparationSchema } from '../management/commandRecords.js';
import { localModelReadinessTransferSchema } from './prepareTeamModelReadiness.js';
import { localModelReadinessCaptureSchema } from '../team-launch/launchReadiness.js';
import {
  liveRosterPrivateInputSchema,
  parseLiveRosterPrivateInput,
} from '../team/liveRosterMembership.js';
import type { HostedTeam } from './MemberEntry.js';
import { withDisplayRead } from './displayReadCache.js';
import { teamRegistryScopeSchema } from '../team-registry/contracts.js';
import type { JsonValue } from '../contracts.js';

const id = z.string().min(1).max(256);
const commandId = id.refine((value) => !value.includes('\0'));
const segment = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);
export const envelopeSchema = z
  .object({
    commandId,
    binding: z
      .object({
        schemaVersion: z.literal(1),
        handleId: id,
        owner: hostOwnerSchema,
        scope: teamRegistryScopeSchema,
      })
      .strict(),
    payload: z.unknown(),
  })
  .strict();
export const preparationEnvelopeSchema = envelopeSchema
  .extend({
    localModelReadinessOrigin: localModelReadinessPreparationSchema.optional(),
    localModelReadinessTransfer: localModelReadinessTransferSchema.optional(),
    localModelReadinessCapture: localModelReadinessCaptureSchema.optional(),
    liveRoster: liveRosterPrivateInputSchema.optional(),
    runtimeSourceOriginals: runtimeSourceOriginalsInputSchema.optional(),
  })
  .strict();
export const creationEnvelopeSchema = z
  .object({
    owner: hostOwnerSchema,
    commandId,
    payload: z.unknown(),
  })
  .strict();
export const creationPreparationEnvelopeSchema = creationEnvelopeSchema
  .extend({
    localModelReadinessOrigin: localModelReadinessPreparationSchema.optional(),
    localModelReadinessRemainingMs: z.number().int().min(1).max(READINESS_EPOCH_MAX_MS).optional(),
    localModelReadinessCapture: localModelReadinessCaptureSchema.optional(),
  })
  .strict();
export function parsePreparationEnvelope(
  raw: unknown,
  operation: string | boolean
): z.infer<typeof preparationEnvelopeSchema> {
  const method =
    operation === true ? 'team.launch.probe.start' : operation === false ? '' : operation;
  const input = preparationEnvelopeSchema.parse(raw);
  const {
    localModelReadinessOrigin: origin,
    localModelReadinessTransfer: transfer,
    localModelReadinessCapture: capture,
    liveRoster,
    runtimeSourceOriginals: sourceOriginals,
  } = input;
  if (
    (origin &&
      ![
        'team.launch.probe.start',
        'team.launch.start',
        'runtime.open',
        'team.member.action.execute',
        'team.roster.replace',
      ].includes(method)) ||
    (transfer && method !== 'team.launch.capture') ||
    (capture && method !== 'team.launch.configuration.read') ||
    (origin &&
      method === 'team.member.action.execute' &&
      !(
        input.payload &&
        typeof input.payload === 'object' &&
        'action' in input.payload &&
        input.payload.action === 'restart'
      )) ||
    (origin && (transfer || capture)) ||
    (liveRoster && (transfer || capture)) ||
    (sourceOriginals && (origin || transfer || capture || liveRoster ||
      (sourceOriginals.kind === 'launch' ? method !== 'team.launch.configuration.read' : method !== 'runtime.read')))
  )
    throw new z.ZodError([{ code: 'custom', path: [], message: 'Unexpected private preparation' }]);
  if (sourceOriginals) {
    const selected = sourceOriginals.kind === 'launch'
      ? z.object({ launchId: id }).strict().parse(input.payload).launchId
      : z.object({ memberId: id }).strict().parse(input.payload).memberId;
    if (selected !== (sourceOriginals.kind === 'launch' ? sourceOriginals.launchId : sourceOriginals.memberId))
      throw new z.ZodError([{ code: 'custom', path: [], message: 'Mismatched original source selection' }]);
  }
  if (liveRoster) {
    if (method !== 'team.roster.replace' && method !== 'team.roster.lookup')
      throw new z.ZodError([{ code: 'custom', path: [], message: 'Unexpected roster phase' }]);
    parseLiveRosterPrivateInput(method, liveRoster, origin);
  } else if (origin && method === 'team.roster.replace')
    throw new z.ZodError([{ code: 'custom', path: [], message: 'Missing original roster phase' }]);
  return input;
}
export function parseCreationEnvelope(
  raw: unknown,
  operation: string | boolean
): z.infer<typeof creationPreparationEnvelopeSchema> {
  const method =
    operation === true ? 'team.creation.prepare' : operation === false ? '' : operation;
  const input = creationPreparationEnvelopeSchema.parse(raw);
  if (
    (input.localModelReadinessOrigin && method !== 'team.creation.prepare') ||
    (input.localModelReadinessRemainingMs !== undefined && method !== 'team.creation.capture') ||
    (input.localModelReadinessCapture && method !== 'team.creation.submit') ||
    (method === 'team.creation.capture' && input.localModelReadinessRemainingMs === undefined)
  )
    throw new z.ZodError([
      { code: 'custom', path: [], message: 'Unexpected creation preparation' },
    ]);
  return input;
}
/** Same original Team/owner/scope join shared by the existing finite Host routes. */
export function selectBoundHostTeam(
  input: z.infer<typeof envelopeSchema>,
  owner: z.infer<typeof hostOwnerSchema>,
  teams: ReadonlyMap<string, HostedTeam>
): HostedTeam | undefined {
  const selected = teams.get(input.binding.scope.teamId);
  return selected &&
    equalFields(input.binding.owner, owner) &&
    equalFields(input.binding.scope, selected.definition.scope)
    ? selected
    : undefined;
}
export function json(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}
export function equalFields(a: object, b: object): boolean {
  const left = Object.entries(a).sort(([x], [y]) => x.localeCompare(y));
  const right = Object.entries(b).sort(([x], [y]) => x.localeCompare(y));
  return JSON.stringify(left) === JSON.stringify(right);
}

export function projectTeamHostCapabilities(options: {
  profile: Pick<TeamHostProfile, 'reviewTransport' | 'management'>;
  registry: boolean;
  imports: boolean;
  creationLaunch: boolean;
  sources: boolean;
  scheduledRuns: boolean;
  runtime: boolean;
  management: boolean;
  groups: Readonly<Record<string, HostMethod>>;
  crossTeam: Readonly<Record<string, HostMethod>>;
  processes: Readonly<Record<string, HostMethod>>;
  lifecycle: Readonly<Record<string, HostMethod>>;
}): string[] {
  const {
    profile,
    registry,
    imports,
    creationLaunch,
    sources,
    scheduledRuns,
    runtime,
    management,
    groups,
    crossTeam,
    processes,
    lifecycle,
  } = options;
  return [
    'team.task',
    'team.snapshot',
    'team.identity.read',
    'team.review-flow.read',
    'team.messages.page',
    'team.roster',
    'team.project-context',
    'team.product-changes',
    'team.message',
    'team.goal',
    'team.command-outcome',
    ...(registry ? ['team.registry'] : []),
    ...(imports ? ['team.import'] : []),
    'team.attachments',
    ...(profile.reviewTransport ? ['team.review'] : []),
    ...(creationLaunch ? ['team.creation'] : []),
    ...(sources ? ['runtime.sources'] : []),
    ...(scheduledRuns ? ['schedule.run'] : []),
    ...(profile.management?.length
      ? [
          'management.catalog',
          'management.skills',
          ...(profile.management?.some((entry) => entry.provider === 'claude')
            ? ['management.claude.metadata', 'management.claude.auth', 'management.extensions']
            : []),
          ...(profile.management?.some((entry) => entry.provider === 'codex')
            ? ['management.codex.metadata']
            : []),
          'management.credentials',
          'management.oauth',
          'management.model-probe',
        ]
      : []),
    ...(runtime
      ? ['runtime.member-session', 'runtime.checkpoint', 'runtime.activity', 'team.launch']
      : []),
    ...(runtime && management ? ['team.launch.model-probe'] : []),
    ...Object.keys(groups),
    ...Object.keys(crossTeam),
    ...Object.keys(processes),
    ...Object.keys(lifecycle),
  ];
}

export function parseRuntimeHostEnvelope(
  raw: unknown,
  method: string,
  owner: z.infer<typeof hostOwnerSchema>,
  teams: ReadonlyMap<string, HostedTeam>
) {
  const input = parsePreparationEnvelope(raw, method);
  const selected = selectBoundHostTeam(input, owner, teams);
  if (!selected) throw new RuntimeOwnerError('forbidden');
  return {
    teamId: selected.definition.binding.teamId,
    commandId: input.commandId,
    payload: input.payload,
    ...(input.runtimeSourceOriginals ? { runtimeSourceOriginals: input.runtimeSourceOriginals } : {}),
    ...(input.localModelReadinessOrigin
      ? {
          readiness: {
            preparation: input.localModelReadinessOrigin,
            owner: owner,
            handleId: input.binding.handleId,
            scope: input.binding.scope,
          },
        }
      : {}),
  };
}

export function parseTeamTaskListQuery(raw: unknown) {
  const query = z
    .strictObject({
      deleted: z.literal(true).optional(),
      cursor: z
        .string()
        .regex(/^[1-9][0-9]{0,8}\.[a-f0-9]{64}$/)
        .optional(),
    })
    .parse(raw ?? {});
  if (query.cursor !== undefined && query.deleted !== true) throw new TeamOwnerError('invalid');
  return query;
}

/** Read projections are display reads: recent custody verdicts may be reused (displayReadCache). */
export function projectTeamHostRead(
  ...args: Parameters<typeof projectTeamHostReadNow>
): JsonValue | undefined {
  // Ownership resolution requires a fresh owner/read-grant observation, rather
  // than a display-cache verdict retained from an earlier product read.
  if (args[0] === 'identity.read') return projectTeamHostReadNow(...args);
  return withDisplayRead(() => projectTeamHostReadNow(...args));
}

/** Read projections consume the exact Team/connection selected by the already-authorized Host route. */
function projectTeamHostReadNow(
  operation: string,
  input: z.infer<typeof preparationEnvelopeSchema>,
  context: {
    profile: Pick<TeamHostProfile, 'principalId'>;
    selected: HostedTeam;
    connection: HostedTeam['connection'];
    target: { team: HostedTeam; handleId: string };
    projects: ReturnType<typeof createHostProjectContextComposition>;
    runtime: RuntimeTeamCoordinator | undefined;
  }
): JsonValue | undefined {
  const { profile, selected, connection, target, projects, runtime } = context;
  if (operation === 'identity.read') {
    z.object({}).strict().parse(input.payload);
    return { ok: true, value: json(connection.readIdentity()) };
  }
  if (operation === 'review-flow.read') {
    z.object({}).strict().parse(input.payload);
    return { ok: true, value: json(projects!.review.read(target)) };
  }
  if (operation === 'roster.read' || operation === 'roster.lookup') {
    if (operation === 'roster.read') {
      z.object({}).strict().parse(input.payload);
      return { ok: true, value: json(connection.readRoster()) };
    }
    const payload = z
      .object({ expected: replaceRosterPayloadSchema.optional() })
      .strict()
      .parse(input.payload);
    const project = projects!.definitions.lookup(target, input.commandId, payload.expected);
    return {
      ok: true,
      value: json(
        project === undefined
          ? (connection.lookupRoster(input.commandId, payload.expected) ?? null)
          : project
      ),
    };
  }
  if (operation === 'changes') {
    const payload = z
      .object({ cursor: z.string().min(1).max(128).optional() })
      .strict()
      .parse(input.payload);
    return {
      ok: true,
      value: connection.readChanges(payload.cursor),
    };
  }
  if (operation === 'snapshot') {
    const query = z
      .object({ cursor: z.string().min(1).max(128).optional() })
      .strict()
      .parse(input.payload);
    const snapshot = connection.readSnapshot(query.cursor ? { cursor: query.cursor } : {});
    const goal = selected.owner.goals.publicStatus(profile.principalId);
    return {
      ok: true,
      value: json({
        ...(snapshot as object),
        ...(goal
          ? {
              autonomousGoal: {
                ...goal,
                canResume:
                  goal.canResume === true &&
                  !!runtime?.goalReadyFor(selected.definition.binding.teamId, 'resume', selected.owner.goals),
              },
            }
          : {}),
        autonomousGoalAvailable:
          runtime?.goalAvailable(selected.definition.binding.teamId) ?? false,
      }),
    };
  }
  if (operation === 'messages.page')
    return {
      ok: true,
      value: connection.readMessagesPage(parseMessagesPageQuery(input.payload)),
    };
  if (operation === 'lead.activity' || operation === 'lead.context') {
    z.object({}).strict().parse(input.payload);
    if (!runtime) throw new TeamOwnerError('hold');
    return {
      ok: true,
      value: runtime.readLead(
        selected.definition.binding.teamId,
        operation === 'lead.activity' ? 'activity' : 'context'
      ),
    };
  }
  if (operation === 'activity.logs' || operation === 'activity.stats') {
    if (!runtime) throw new TeamOwnerError('hold');
    return {
      ok: true,
      value: runtime.readTeamActivity(
        selected.definition.binding.teamId,
        operation === 'activity.logs' ? 'logs' : 'stats',
        input.payload
      ),
    };
  }
  if (operation === 'lookup') {
    const project = projects!.review.lookup(target, input.commandId);
    const receipt = project === undefined ? connection.lookup(input.commandId) : project;
    if (!receipt) return { ok: true, value: null };
    const transferredBinding = project === undefined && connection.transferredBinding(input.commandId);
    return { ok: true, value: { ...(boundProductCommandReceipt(receipt) as Record<string, JsonValue>),
      ...(transferredBinding ? { transferredBinding: { ...transferredBinding } } : {}) } };
  }
  if (operation === 'listTasks') {
    if (input.payload && typeof input.payload === 'object' && 'inventory' in input.payload) {
      const { inventory } = z.strictObject({ inventory: taskInventorySchema }).parse(input.payload);
      const { cursor, ...filters } = inventory;
      if (!connection.readQueries) throw new TeamOwnerError('hold');
      return { ok: true, value: json(connection.readQueries.listTaskInventory({
        ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== undefined)),
        limit: filters.limit ?? 50,
      }, cursor)) };
    }
    const query = parseTeamTaskListQuery(input.payload);
    return {
      ok: true,
      value: query.deleted
        ? connection.readDeletedTasks(query.cursor ? { cursor: query.cursor } : {})
        : json(connection.listTasks()),
    };
  }
  if (operation === 'getTask') {
    const payload = z.object({ taskId: segment }).strict().parse(input.payload);
    return { ok: true, value: json(connection.getTask(payload.taskId)) };
  }
  return undefined;
}

export function parseRegistryEnvelope(raw: unknown) {
  return z
    .object({ owner: hostOwnerSchema, commandId, payload: z.unknown() })
    .strict()
    .parse(raw);
}
