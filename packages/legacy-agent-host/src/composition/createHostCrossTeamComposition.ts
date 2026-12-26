import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createHostCrossTeamOutbox } from '../adapters/cross-team/createHostCrossTeamOutbox.js';
import { CascadeGuard } from '../cross-team/CascadeGuard.js';
import { inferCrossTeamReplyMetadata } from '../cross-team/CrossTeamConversationPolicy.js';
import { createHostCrossTeamCoordinator } from '../cross-team/HostCrossTeamCoordinator.js';
import { crossTeamOutboxRecord, crossTeamPublicOutboxRow } from '../cross-team/crossTeamRecords.js';
import { MAX_CROSS_TEAM_TEXT_LENGTH } from '../cross-team/contracts.js';
import { crossTeamInboundText } from '../cross-team/crossTeamInbound.js';
import { pageCrossTeamOutbox } from '../cross-team/pageCrossTeamOutbox.js';
import { runtimeInputFits } from '../runtime/runtimeDelivery.js';
import { TeamOwnerError } from '../team/contracts.js';
import { digest } from '../team/identity.js';
import { memberBinding } from '../team/DeliveryRecovery.js';
import { teamRegistryScopeSchema } from '../team-registry/contracts.js';
import { createCrossTeamPairAuthority } from './CrossTeamPairAuthority.js';
import type { HostedTeam } from './MemberEntry.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { TeamInputPreflight, TeamInputPreparation } from '../team/ports.js';
import type { HostMethod } from '../index.js';
import type { JsonValue } from '../contracts.js';
import type { CommandReceipt, ImmutableDelivery, RuntimeMemberBinding } from '../team/contracts.js';
import type { TeamMcpCrossTeamPort } from '../mcp/nativeCrossTeamContracts.js';
import type {
  BackendCrossTeamOutbox,
  BackendCrossTeamLookup,
  CapturedCrossTeamIdentity,
  CapturedCrossTeamIntent,
  HostCrossTeamSend,
} from '../cross-team/contracts.js';

const id = z.string().min(1).max(256);
const bindingSchema = z
  .object({
    schemaVersion: z.literal(1),
    handleId: id,
    owner: z.unknown(),
    scope: teamRegistryScopeSchema,
  })
  .strict();
const envelope = z.object({ commandId: id, binding: bindingSchema, payload: z.unknown() }).strict();
const sendSchema = z
  .object({
    target: z.object({ handleId: id }).strict(),
    fromMember: id,
    toMember: id.optional(),
    text: z.string().min(1).max(MAX_CROSS_TEAM_TEXT_LENGTH),
    messageId: id,
    conversationId: id.optional(),
    replyToConversationId: id.optional(),
    timestamp: id.optional(),
    summary: z.string().max(4_000).optional(),
    actionMode: z.enum(['do', 'ask', 'delegate']).optional(),
    taskRefs: z
      .array(z.object({ taskId: id, displayId: id, team: z.enum(['source', 'target']) }).strict())
      .max(100)
      .optional(),
    chainDepth: z.number().int().min(0).max(4).optional(),
  })
  .strict();
function json(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

/** Same-Host routing only. Both message writers remain the original Team owners. */
export function createHostCrossTeamComposition(options: {
  profile: Pick<TeamHostProfile, 'owner' | 'principalId'>;
  teams: ReadonlyMap<string, HostedTeam>;
  assertCurrent(): void;
  activeInputs(binding: RuntimeMemberBinding): readonly ImmutableDelivery[];
  inputPreflight?: TeamInputPreflight;
  prepareInput?: TeamInputPreparation;
  resolveTarget?(source: HostedTeam, requested: HostedTeam, sourceHandle?: string,
    targetHandle?: string, visibleOnly?: boolean): { team: HostedTeam; handleId?: string };
  assertPair?(source: HostedTeam, target: HostedTeam): void;
}) {
  const authority = createCrossTeamPairAuthority(options),
    outbox = createHostCrossTeamOutbox(options.profile.owner.storageRoot);
  const cascade = new CascadeGuard();
  const outboxPageKey = randomUUID();
  function select(binding: z.infer<typeof bindingSchema>): HostedTeam {
    options.assertCurrent();
    const team = options.teams.get(binding.scope.teamId);
    if (
      !team ||
      digest(binding.owner) !== digest(options.profile.owner) ||
      digest(binding.scope) !== digest(team.definition.scope)
    )
      throw new TeamOwnerError('forbidden');
    return team;
  }
  function targetPort(original: CapturedCrossTeamIdentity['target']) {
    const team = authority.selected(original),
      owner = team.owner, originalConnection = team.connection,
      binding = structuredClone(team.definition.binding), prepareInput = options.prepareInput,
      connection = owner.connect(original.principalId);
    const assertCaptured = (intent: CapturedCrossTeamIntent) => {
      authority.assertPair(intent);
      const source = authority.selected(intent.pair.source);
      if (authority.selected(original) !== team || team.owner !== owner ||
          team.connection !== originalConnection ||
          digest(team.definition.binding) !== digest(binding) ||
          digest(authority.source(source, intent.pair.source.principalId,
            intent.pair.source.handleId)) !== digest(intent.pair.source) ||
          digest(authority.target(team, original.principalId, original.recipient.name,
            original.handleId)) !== digest(original)) throw new TeamOwnerError('hold');
      options.assertPair?.(source, team);
    };
    const capturedInput = (intent: CapturedCrossTeamIntent) => ({
      binding: memberBinding({ ...binding, ...original.recipient }),
      content: crossTeamInboundText(intent),
    });
    const project = (receipt: CommandReceipt | undefined) => {
      if (!receipt) return undefined;
      if (!receipt.crossTeam) throw new TeamOwnerError('conflict');
      return {
        commandId: receipt.commandId,
        messageId: receipt.effects.messageId,
        authorityFingerprint: receipt.crossTeam.authorityFingerprint,
        phase: receipt.phase,
      };
    };
    return {
      assertCaptured,
      ...(prepareInput ? {
        prepare(intent: CapturedCrossTeamIntent, assertOriginal: () => void) {
          assertOriginal();
          return prepareInput(capturedInput(intent), assertOriginal);
        },
      } : {}),
      preflight(intent: CapturedCrossTeamIntent) {
        assertCaptured(intent);
        const input = capturedInput(intent);
        if (!(options.inputPreflight?.(input) ?? runtimeInputFits(input.content)))
          throw new TeamOwnerError('invalid');
      },
      lookup: (commandId: string) => project(connection.lookup(commandId)),
      receive: (intent: CapturedCrossTeamIntent) =>
        project(owner.receiveCrossTeam(original.principalId, intent))!,
      assertOriginal: (intent: CapturedCrossTeamIntent) => {
        assertCaptured(intent);
        authority.assertTarget(intent);
      },
    };
  }
  function coordinator(
    source: HostedTeam,
    principalId: string,
    guard: () => void,
    target: (request: HostCrossTeamSend) => CapturedCrossTeamIdentity['target'],
    handleId?: string
  ) {
    const owner = source.owner, connection = source.connection,
      binding = digest(source.definition.binding),
      commands = owner.crossTeamCommands(principalId);
    const assertCurrent = () => {
      guard();
      if (options.teams.get(source.definition.binding.teamId) !== source ||
          digest(source.definition.binding) !== binding ||
          source.owner !== owner || source.connection !== connection) throw new TeamOwnerError('hold');
    };
    return createHostCrossTeamCoordinator({
      commands,
      outbox,
      cascade,
      assertCurrent,
      captureOriginal(request) {
        assertCurrent();
        const originalSource = authority.source(source, principalId, handleId);
        if (request.fromMember !== originalSource.actor) throw new TeamOwnerError('forbidden');
        return {
          ownerId: options.profile.owner.ownerId,
          ownerRevision: options.profile.owner.revision,
          ownerFingerprint: authority.ownerFingerprint,
          source: originalSource,
          target: target(request),
        };
      },
      target: targetPort,
      appendSenderCopy(intent) {
        const receipt = commands.lookup(intent.commandId);
        if (!receipt) throw new TeamOwnerError('hold');
        commands.appendSenderCopy(receipt);
      },
      resolveConversation(request, pair) {
        if (request.conversationId !== undefined || request.replyToConversationId !== undefined)
          return {
            conversationId: request.conversationId ?? request.replyToConversationId!,
            ...(request.replyToConversationId === undefined
              ? {}
              : { replyToConversationId: request.replyToConversationId }),
          };
        const sender = pair.source.sender;
        const active = sender
          ? options.activeInputs({ backendId: pair.ownerId, teamId: pair.source.teamId, ...sender })
          : [];
        const hints = source.owner.readCrossTeamReplyHints(principalId, active);
        return (
          inferCrossTeamReplyMetadata(hints, pair.target.teamId) ?? { conversationId: randomUUID() }
        );
      },
    });
  }
  async function history(
    source: HostedTeam,
    principalId: string,
    guard: () => void,
    cursor?: string
  ): Promise<BackendCrossTeamOutbox> {
    guard();
    const readIdentity = () => digest({
      owner: authority.ownerFingerprint, principalId,
      binding: source.definition.binding, scope: source.definition.scope,
      authority: source.owner.crossTeamIdentity(principalId),
    });
    const originalAuthority = readIdentity();
    const receipts = source.owner.crossTeamCommands(principalId).history();
    const byFingerprint = new Map<string, CapturedCrossTeamIntent | null>();
    for (const receipt of receipts) {
      const fingerprint = receipt.intent.authorityFingerprint;
      byFingerprint.set(fingerprint, byFingerprint.has(fingerprint) ? null : receipt.intent);
    }
    const rows = await outbox.read(source.definition.binding.teamName);
    guard();
    if (readIdentity() !== originalAuthority) throw new TeamOwnerError('hold');
    const projected = rows.map((row) => {
        const intent = row.authorityFingerprint && byFingerprint.get(row.authorityFingerprint);
        if (!intent) throw new TeamOwnerError('hold');
        if (digest(row) !== digest(crossTeamOutboxRecord(intent))) throw new TeamOwnerError('hold');
        authority.assertPair(intent);
        return crossTeamPublicOutboxRow(intent);
      });
    const page = pageCrossTeamOutbox({ key: outboxPageKey, authorityFingerprint: originalAuthority,
      rows: projected, ...(cursor === undefined ? {} : { cursor }) });
    guard();
    if (readIdentity() !== originalAuthority) throw new TeamOwnerError('hold');
    return page;
  }
  function lookup(
    source: HostedTeam,
    principalId: string,
    commandId: string,
    guard: () => void
  ): BackendCrossTeamLookup {
    const original = coordinator(source, principalId, guard, () => {
      throw new TeamOwnerError('hold');
    }).lookup(commandId);
    if (!original) return { kind: 'cross-team-lookup', commandId, phase: 'absent' };
    const intent = original.source.intent;
    return {
      kind: 'cross-team-lookup',
      commandId,
      messageId: intent.request.messageId,
      conversationId: intent.request.conversationId,
      toMember: intent.pair.target.recipient.name,
      phase:
        original.source.phase === 'completed'
          ? 'completed'
          : original.target && ['held', 'rejected'].includes(original.target.phase)
            ? 'held'
            : 'prepared',
    };
  }
  const methods: Record<string, HostMethod> = {};
  for (const operation of ['send', 'lookup', 'outbox.read'] as const)
    methods['team.crossTeam.' + operation] = {
      lane: operation === 'send' ? 'work' : 'control',
      async handle(raw): Promise<JsonValue> {
        try {
          options.assertCurrent();
          const input = envelope.parse(raw),
            source = select(input.binding);
          if (operation === 'outbox.read') {
            const query = z.object({ cursor: z.string().regex(/^[1-9][0-9]{0,8}\.[a-f0-9]{64}$/).optional() }).strict().parse(input.payload);
            return {
              ok: true,
              value: json(
                await history(source, options.profile.principalId, options.assertCurrent, query.cursor)
              ),
            };
          }
          if (operation === 'lookup') {
            z.object({}).strict().parse(input.payload);
            return {
              ok: true,
              value: json(
                lookup(source, options.profile.principalId, input.commandId, options.assertCurrent)
              ),
            };
          }
          const paired = z
            .object({ request: sendSchema, targetBinding: bindingSchema })
            .strict()
            .parse(input.payload);
          const target = select(paired.targetBinding);
          if (paired.request.target.handleId !== paired.targetBinding.handleId || source === target)
            throw new TeamOwnerError('forbidden');
          const request = JSON.parse(JSON.stringify(paired.request)) as HostCrossTeamSend;
          const service = coordinator(
            source,
            options.profile.principalId,
            options.assertCurrent,
            () => {
              const selected = options.resolveTarget?.(source, target, input.binding.handleId,
                paired.targetBinding.handleId) ?? { team: target, handleId: paired.targetBinding.handleId };
              options.assertPair?.(source, selected.team);
              return authority.target(
                selected.team,
                options.profile.principalId,
                request.toMember,
                selected.handleId
              );
            },
            input.binding.handleId
          );
          return {
            ok: true,
            value: json(await service.send(input.commandId, digest(request), request)),
          };
        } catch (error) {
          const code =
            error instanceof TeamOwnerError
              ? error.code
              : error instanceof z.ZodError
                ? 'invalid'
                : 'hold';
          return { ok: false, code, outcome: code === 'hold' ? 'unknown' : 'rejected' };
        }
      },
    };
  function memberPort(
    source: HostedTeam,
    principalId: string,
    binding: RuntimeMemberBinding,
    isCurrent: () => boolean
  ): TeamMcpCrossTeamPort {
    const captured = structuredClone(binding),
      teamId = captured.teamId,
      backendId = captured.backendId,
      canonical = options.teams.get(teamId),
      owner = source.owner,
      connection = source.connection,
      teamBinding = digest(source.definition.binding);
    const guard = () => {
      options.assertCurrent();
      if (
        !isCurrent() ||
        !canonical ||
        options.teams.get(teamId) !== canonical ||
        source.definition.binding.teamId !== teamId ||
        source.definition.binding.backendId !== backendId ||
        digest(source.definition.binding) !== teamBinding ||
        digest(canonical.definition.binding) !== teamBinding ||
        source.owner !== owner ||
        canonical.owner !== owner ||
        source.connection !== connection ||
        canonical.connection !== connection ||
        !owner.authorizeRuntimeAccess(principalId, captured, 'read')
      )
        throw new TeamOwnerError('forbidden');
      const actor = owner.crossTeamIdentity(principalId);
      const member = actor.members.find((row) => row.name === actor.actor);
      if (
        !member?.delivery ||
        digest(memberBinding(member.delivery)) !== digest(memberBinding(captured))
      )
        throw new TeamOwnerError('forbidden');
    };
    const hint = (teamName?: string) => {
      guard();
      if (teamName !== undefined && teamName !== source.definition.binding.teamName)
        throw new TeamOwnerError('forbidden');
    };
    const catalog = (includePhysical = false) => {
      guard();
      return [...options.teams.values()]
        .filter((team) => team !== canonical)
        .flatMap((team) => {
          try {
            const selected = options.resolveTarget?.(canonical!, team, undefined, undefined,
              !includePhysical) ?? { team };
            options.assertPair?.(canonical!, selected.team);
            return [{ team, side: authority.target(selected.team, options.profile.principalId,
              undefined, selected.handleId) }];
          } catch {
            return [];
          }
        });
    };
    return {
      listTargets(input) {
        hint(input?.teamName);
        return catalog()
          .filter(
            (row) =>
              input?.excludeTeam !== row.side.resourceRef &&
              input?.excludeTeam !== row.side.teamName
          )
          .map(({ team, side }) => ({
            resourceRef: side.resourceRef,
            teamResourceRef: side.teamResourceRef,
            teamName: team.definition.binding.teamName,
            recipientName: side.recipient.name,
          }));
      },
      async send(raw) {
        hint(raw.teamName);
        const input = structuredClone(raw),
          actor = owner.crossTeamIdentity(principalId).actor;
        if (input.fromMember !== undefined && input.fromMember !== actor)
          throw new TeamOwnerError('forbidden');
        const old = owner.crossTeamCommands(principalId).lookup(input.commandId);
        const selected = old
          ? { side: old.intent.pair.target }
          : catalog(true).find((row) => row.side.resourceRef === input.toTeam);
        if (!selected) throw new TeamOwnerError('hold');
        const taskRefs = old ? structuredClone(old.intent.request.taskRefs) : input.taskRefs?.map((ref) => {
          const team: 'source' | 'target' | undefined =
            ref.teamName === source.definition.binding.teamName
              ? 'source'
              : ref.teamName === selected.side.teamName ||
                  'team' in selected && ref.teamName === selected.team.definition.binding.teamName
                ? 'target'
                : undefined;
          if (!team) throw new TeamOwnerError('invalid');
          return { taskId: ref.taskId, displayId: ref.displayId, team };
        });
        const request: HostCrossTeamSend = {
          target: { resourceRef: input.toTeam },
          fromMember: actor,
          messageId: input.commandId,
          text: input.text,
          ...(input.summary === undefined ? {} : { summary: input.summary }),
          ...(input.conversationId === undefined ? {} : { conversationId: input.conversationId }),
          ...(input.replyToConversationId === undefined
            ? {}
            : { replyToConversationId: input.replyToConversationId }),
          ...(input.chainDepth === undefined ? {} : { chainDepth: input.chainDepth }),
          ...(taskRefs === undefined ? {} : { taskRefs }),
        };
        const service = coordinator(canonical!, principalId, guard, () => {
          guard();
          const target = authority.selected(selected.side);
          options.assertPair?.(canonical!, target);
          if (digest(authority.target(target, selected.side.principalId,
            selected.side.recipient.name, selected.side.handleId)) !== digest(selected.side))
            throw new TeamOwnerError('hold');
          return selected.side;
        });
        return service.send(input.commandId, digest(json(input)), request);
      },
      lookup(commandId) {
        guard();
        return lookup(canonical!, principalId, commandId, guard);
      },
      getOutbox(input) {
        hint(input?.teamName);
        return history(canonical!, principalId, guard, input?.cursor);
      },
    };
  }
  return { methods, sourceAuthorized: authority.sourceAuthorized, memberPort };
}
