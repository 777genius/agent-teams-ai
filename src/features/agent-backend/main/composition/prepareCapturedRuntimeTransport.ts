import { isAbsolute, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import {
  replaceRosterPayloadSchema,
  runtimeSourceOriginalsInputSchema,
  runtimeSourceOriginalsViewSchema,
  teamModelProbeSelectionSchema,
} from '@agent-teams/legacy-agent-host/team-host/readiness';

import { isLaunchMemberLive } from '../../contracts/launch';
import { projectLaunchSnapshot } from '../adapters/output/projectLaunchSnapshot';
import { projectRosterConfiguration } from '../adapters/output/projectRoster';
import {
  assertBackendRequestGuard,
  BackendRoutingError,
  ownerKey,
} from '../application/backendBinding';
import {
  captureWithRefreshedRuntimeConfiguration,
  withCurrentRuntimeConfiguration,
} from '../application/refreshCapturedRuntimeConfiguration';
import { refreshRequestedRuntimeSources } from '../application/refreshRequestedRuntimeSources';
import {
  captureRequestReadinessBudget,
  readinessRemaining,
} from '../infrastructure/CapturedReadinessOrigin';
import { capturedLegacyRuntimeSourceGrant } from '../infrastructure/capturedRuntimeSourceGrant';

import {
  captureDesktopRuntimeSources,
  prepareRetainedRuntimeTransport,
} from './captureDesktopRuntimeSources';

import type { BackendHandle } from '../../contracts';
import type { BackendOwnerRouter, BoundBackendCommand } from '../application/BackendOwnerRouter';
import type { DesktopBackendDescriptor } from '../infrastructure/loadDesktopBackendDescriptor';
import type { DesktopBackendCompositionContext } from './DesktopBackendCompositionContext';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';
import type { CapturedRuntimeTransport } from '@agent-teams/legacy-agent-host/runtime-sources';
import type {
  RuntimeSourceOriginalsInput,
  RuntimeSourceOriginalsView,
} from '@agent-teams/legacy-agent-host/team-host/readiness';

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const held = (): never => {
  throw new BackendRoutingError('hold');
};
function originalInput(command: BoundBackendCommand): RuntimeSourceOriginalsInput | undefined {
  const payload = object(command.payload) ? command.payload : undefined;
  if (!payload) return undefined;
  if (['runtime.open', 'runtime.dispatch', 'runtime.restore'].includes(command.method))
    return runtimeSourceOriginalsInputSchema.parse({
      ...payload,
      kind: 'member',
      operation: command.method.slice(8),
    });
  const restart = command.method === 'team.member.action.execute' && payload.action === 'restart';
  if (
    !restart &&
    !['team.launch.start', 'team.launch.retry', 'team.launch.probe.start'].includes(command.method)
  )
    return undefined;
  // A saved draft is a fresh source selection, not a retained launch/member reference.
  if (typeof payload.launchId === 'string' && payload.launchId.startsWith('saved-model-'))
    return undefined;
  return runtimeSourceOriginalsInputSchema.parse({
    kind: 'launch',
    launchId: payload.launchId,
    ...(restart || command.method === 'team.launch.probe.start'
      ? { memberIds: [payload.memberId] }
      : {}),
    ...(command.method === 'team.launch.retry' ? { memberIds: payload.memberIds } : {}),
  });
}

/** Only exact original metadata crosses this private read; native dispatch retains its original payload. */
export async function prepareCapturedRuntimeTransport(
  context: DesktopBackendCompositionContext,
  router: BackendOwnerRouter,
  handle: BackendHandle,
  command: BoundBackendCommand,
  definition: DesktopBackendDescriptor['handles'][number]
): Promise<BoundBackendCommand> {
  if (!context.options.captureRuntimeTransport) return command;
  let input = originalInput(command);
  const payload = object(command.payload) ? command.payload : undefined;
  const fresh =
    command.method === 'team.roster.replace' ||
    (command.method === 'team.launch.probe.start' &&
      payload &&
      (payload.draft !== undefined ||
        (typeof payload.launchId === 'string' && payload.launchId.startsWith('saved-model-'))));
  if (!input && !fresh) return command;
  const descriptor = context.descriptor,
    issuer = context.retainedDescriptor;
  const owner = context.clients.get(ownerKey(definition.owner));
  if (!descriptor || !owner) return held();
  const budget =
    command.requestBudget ??
    command.localModelReadinessContext ??
    captureRequestReadinessBudget(owner.client.profile.requestTimeoutMs);
  const captures: Pick<CapturedRuntimeTransport, 'assertCurrent'>[] = [];
  const current = () => {
    assertBackendRequestGuard(command.guard);
    readinessRemaining(budget);
    if (
      context.sealed ||
      context.state !== 'ready' ||
      context.router !== router ||
      context.descriptor !== descriptor ||
      context.retainedDescriptor !== issuer ||
      context.clients.get(ownerKey(definition.owner)) !== owner ||
      !context.authorizeHandle(definition.contextId, handle)
    )
      return held();
    for (const captured of captures) captured.assertCurrent();
  };
  const guard = {
    isCurrent: () => {
      try {
        current();
        return true;
      } catch {
        return false;
      }
    },
  };
  const read = async (query: RuntimeSourceOriginalsInput) => {
    current();
    const reply = await router.request(handle, {
      commandId: command.commandId,
      method: query.kind === 'launch' ? 'team.launch.configuration.read' : 'runtime.read',
      payload:
        query.kind === 'launch' ? { launchId: query.launchId } : { memberId: query.memberId },
      control: true,
      guard,
      requestBudget: budget,
      runtimeSourceOriginals: query,
    });
    current();
    if (
      !object(reply) ||
      reply.ok !== true ||
      reply.value !== null ||
      Object.keys(reply).some((key) => !['ok', 'value', 'runtimeSourceOriginals'].includes(key))
    )
      return held();
    const view = runtimeSourceOriginalsViewSchema.parse(reply.runtimeSourceOriginals);
    if (query.kind === 'launch' && view.launchId !== query.launchId) return held();
    if (
      query.kind === 'member' &&
      (view.rows.length !== 1 || view.rows[0].memberId !== query.memberId)
    )
      return held();
    if (new Set(view.rows.map((row) => row.memberId)).size !== view.rows.length) return held();
    return view;
  };
  const admit = async (original: RuntimeSourceOriginalsView) => {
    const sourceRows = original.rows.filter((row) => row.source !== null);
    if (!sourceRows.length) return;
    const transport = context.options.captureRuntimeTransport!();
    transport.assertCurrent();
    captures.push(transport);
    const seen = new Set<string>();
    for (const row of sourceRows) {
      const reference = row.source!;
      const key = JSON.stringify([reference, row.provider, row.sourceProjectPath]);
      if (row.sourceProjectPath === null) return held();
      if (seen.has(key)) continue;
      const connection = await prepareRetainedRuntimeTransport(context, {
        definition,
        reference,
        provider: row.provider,
        projectPath: row.sourceProjectPath,
        material: transport,
        guard,
        remainingMs: () => readinessRemaining(budget),
      });
      if (connection) captures.push(connection);
      current();
      seen.add(key);
    }
  };
  const readValue = async (
    method: string,
    payload: import('@agent-teams/legacy-agent-host/contracts').JsonValue
  ) => {
    current();
    const reply = await router.request(handle, {
      commandId: command.commandId,
      method,
      payload,
      control: true,
      guard,
      requestBudget: budget,
    });
    current();
    if (!object(reply) || reply.ok !== true || !Object.hasOwn(reply, 'value')) return held();
    return reply.value;
  };
  const readRoster = async () =>
    projectRosterConfiguration(await readValue('team.roster.read', {}));
  const refresh = async (provider: string | undefined, projectPath: string | null | undefined) => {
    if (
      !provider ||
      !projectPath ||
      !isAbsolute(projectPath) ||
      resolve(projectPath) !== projectPath
    )
      return held();
    if (!['anthropic', 'claude', 'codex', 'opencode'].includes(provider)) return;
    const transport = context.options.captureRuntimeTransport!();
    transport.assertCurrent();
    captures.push(transport);
    await refreshRequestedRuntimeSources({
      management: descriptor.management ?? [],
      contextId: definition.contextId,
      owner: definition.owner,
      projectPath,
      providerIds: [provider === 'claude' ? 'anthropic' : provider],
      capture: (selected, cwd) =>
        captureDesktopRuntimeSources(
          context,
          selected,
          guard,
          cwd,
          () => readinessRemaining(budget),
          transport
        ),
    });
    current();
  };
  if (fresh) {
    const roster = await readRoster();
    const leads = roster.members.filter((row) => row.role === 'lead');
    const lead = leads.length === 1 ? leads[0] : undefined;
    if (!lead) return held();
    if (command.method === 'team.roster.replace') {
      const replacement = replaceRosterPayloadSchema.parse(command.payload);
      if (replacement.expectedRevision !== roster.revision) return held();
      const added = replacement.members.filter(
        (member) =>
          !roster.members.some(
            (original) => original.name.toLowerCase() === member.name.toLowerCase()
          )
      );
      const unchanged = replacement.members.filter((member) => !added.includes(member));
      const originalMembers = roster.members
        .filter((member) => member.role === 'member')
        .map((member) => ({ name: member.name, ...member.settings }));
      const intent = replacement.memberSettingsRelaunch;
      const edited =
        intent?.targetKind === 'member' && replacement.members.length === originalMembers.length
          ? replacement.members.findIndex((member) => member.name === intent.memberName)
          : -1;
      // Exactly one live member restarts with its edited settings.
      const updated =
        edited >= 0 &&
        originalMembers[edited].name === replacement.members[edited].name &&
        replacement.members.every(
          (member, index) =>
            (index === edited) !== isDeepStrictEqual(member, originalMembers[index])
        )
          ? replacement.members[edited]
          : undefined;
      const restored =
        added[0] && roster.removedMembers.find((member) => member.name === added[0].name);
      const joined =
        added.length === 1 &&
        isDeepStrictEqual(unchanged, originalMembers) &&
        (!restored || isDeepStrictEqual(added[0], { name: restored.name, ...restored.settings })) &&
        !intent
          ? added[0]
          : undefined;
      const target = joined ?? updated;
      // Remove and ordinary stopped edits do not prepare new native transport.
      if (
        target &&
        isDeepStrictEqual(replacement.savedSettings ?? roster.savedSettings, roster.savedSettings)
      ) {
        const raw = await readValue('team.launch.read', {});
        const launch = raw === null ? undefined : projectLaunchSnapshot(raw);
        if (launch && (joined || isLaunchMemberLive(launch, lead.memberId))) {
          const query: RuntimeSourceOriginalsInput = {
            kind: 'launch',
            launchId: launch.launchId,
            memberIds: [lead.memberId],
          };
          const original = await read(query),
            leadSource = original.rows[0];
          if (leadSource.provider !== 'opencode') {
            await admit(original);
            await refresh(
              target.providerId ?? leadSource.provider,
              target.cwd ?? leadSource.sourceProjectPath
            );
            if (!isDeepStrictEqual(await read(query), original)) return held();
          }
        }
      }
    } else {
      const selected = teamModelProbeSelectionSchema.parse(command.payload);
      const saved = selected.launchId.startsWith('saved-model-');
      if (saved && selected.rosterRevision !== roster.revision) return held();
      const member = roster.members.find((row) => row.memberId === selected.memberId);
      if (saved) {
        const view = command.localModelReadinessContext?.view;
        const observedProvider =
          view?.launch.launchId === selected.launchId &&
          view.launch.rosterRevision === selected.rosterRevision
            ? view.members.find((row) => row.memberId === selected.memberId)?.selected?.provider
            : undefined;
        const provider =
          selected.draft?.providerId ??
          (member?.role === 'lead'
            ? (roster.savedSettings?.providerId ?? lead.settings.providerId)
            : (member?.settings.providerId ??
              roster.savedSettings?.providerId ??
              lead.settings.providerId)) ??
          observedProvider;
        const baseProject = roster.savedSettings?.cwd || selected.projectPath;
        const projectPath =
          selected.draft || member?.role === 'lead'
            ? baseProject
            : (member?.settings.cwd ?? baseProject);
        await refresh(provider, projectPath);
      } else if (selected.draft) {
        const query: RuntimeSourceOriginalsInput = {
          kind: 'launch',
          launchId: selected.launchId,
          memberIds: member ? [member.memberId] : [lead.memberId],
        };
        const original = await read(query),
          source = original.rows[0];
        const provider =
          selected.draft.providerId === 'anthropic' ? 'claude' : selected.draft.providerId;
        if (!member || provider !== source.provider) {
          input = undefined;
          await refresh(provider, roster.savedSettings?.cwd || source.sourceProjectPath);
        }
        if (!isDeepStrictEqual(await read(query), original)) return held();
      }
    }
    if (!isDeepStrictEqual(await readRoster(), roster)) return held();
  }
  if (input) {
    const original = await read(input);
    await admit(original);
    if (!isDeepStrictEqual(await read(input), original)) return held();
  }
  current();
  return {
    ...command,
    guard,
    requestBudget: budget,
    // A transport budget is not an OpenCode readiness intent. Ordinary saved
    // Claude/Codex probes must retain their original (absent) readiness context.
    ...(command.localModelReadinessContext
      ? {
          localModelReadinessContext: {
            ...command.localModelReadinessContext,
            remainingMs: budget.remainingMs.bind(budget),
          },
        }
      : {}),
  };
}

/** An unprepared saved API launch prepares its original configured Claude project before guarded capture. */
export async function requestWithCurrentClaudeConfiguration(
  context: DesktopBackendCompositionContext,
  router: BackendOwnerRouter,
  handle: BackendHandle,
  command: BoundBackendCommand,
  definition: DesktopBackendDescriptor['handles'][number],
  capture: (command: BoundBackendCommand) => Promise<JsonValue>
): Promise<JsonValue> {
  if (command.method !== 'team.launch.capture') return capture(command);
  const rows = (context.descriptor?.management ?? []).filter(
    (row) =>
      row.runtimeId === 'claude' &&
      row.contextId === definition.contextId &&
      ownerKey(row.owner) === ownerKey(definition.owner)
  );
  if (rows.length === 0) return capture(command);
  const owner = context.clients.get(ownerKey(definition.owner));
  if (!owner) return held();
  const budget =
    command.requestBudget ??
    command.localModelReadinessContext ??
    captureRequestReadinessBudget(owner.client.profile.requestTimeoutMs);
  const bound = { ...command, requestBudget: budget };
  const current = () => {
    assertBackendRequestGuard(bound.guard);
    readinessRemaining(budget);
  };
  current();
  // Prepared UI intents retain their exact captured references and never refresh them here.
  if (object(command.payload) && command.payload.modelPreparation !== undefined)
    return withCurrentRuntimeConfiguration(
      rows.map((row) => capturedLegacyRuntimeSourceGrant(context.descriptor!, row).targetId),
      () => {
        current();
        return capture(bound);
      }
    );
  const raw = await router.request(handle, {
    ...bound,
    method: 'team.roster.read',
    payload: {},
    control: true,
  });
  current();
  if (!object(raw) || raw.ok !== true) return raw;
  // The saved project prepares this source only. Host capture still resolves and validates
  // every effective member recipe, retained history and original project scope itself.
  const roster = projectRosterConfiguration(raw.value);
  const cwd = roster.savedSettings?.cwd;
  if (!cwd) return capture(bound);
  if (!isAbsolute(cwd) || resolve(cwd) !== cwd) return held();
  const exact = rows.filter((row) => row.projectPath === cwd);
  const matches = exact.length ? exact : rows.filter((row) => row.projectPath === null);
  if (matches.length !== 1) return held();
  const selected = matches[0];
  const sources = await captureDesktopRuntimeSources(context, selected, bound.guard, cwd, () =>
    readinessRemaining(budget)
  );
  current();
  if (!sources) return held();
  return captureWithRefreshedRuntimeConfiguration([{ selection: selected, sources }], () => {
    current();
    return capture(bound);
  });
}
