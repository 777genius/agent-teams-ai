import { isAbsolute } from 'node:path';

import { modelSelectionSchema } from '@agent-teams/legacy-agent-host/team/contracts';
import {
  projectContextPrepareSchema,
  projectContextReadSchema,
  projectReadinessLocatorSchema,
} from '@agent-teams/legacy-agent-host/team-project-context/contracts';

import {
  readMemberActionLookup,
  readMemberActionQuery,
  readMemberActionRequest,
} from '../../../contracts/memberActions';
import { parseResumePrepare } from '../resumeValues';
import { parseRosterReplacement } from '../rosterValues';

import { InvalidBackendOperation, object, stringArray, text } from './backendOperationInput';
import { parseTeamLifecyclePayload } from './teamLifecycleValues';

import type {
  BackendLaunchConfiguration,
  BackendLaunchModelPreparation,
  BackendLaunchModelSelection,
} from '../../../contracts/launch';
import type { BackendOperationPayloads } from '../../../contracts/operations';

function launchConfiguration(value: unknown): BackendLaunchConfiguration {
  const source = object(value, ['members']);
  if (!Array.isArray(source.members) || source.members.length < 1 || source.members.length > 256)
    throw new InvalidBackendOperation();
  const members = source.members.map((value) => {
    const row = object(value, [
      'memberId',
      'model',
      'effort',
      'fastMode',
      'permissions',
      'context',
    ]);
    const result: BackendLaunchConfiguration['members'][number] = { memberId: text(row.memberId) };
    if (row.model !== undefined) {
      const model = modelSelectionSchema.safeParse(row.model);
      if (!model.success) throw new InvalidBackendOperation();
      result.model = model.data;
    }
    if (row.effort !== undefined) {
      if (
        typeof row.effort !== 'string' ||
        !['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(row.effort)
      )
        throw new InvalidBackendOperation();
      result.effort = row.effort as NonNullable<typeof result.effort>;
    }
    if (row.fastMode !== undefined) {
      if (typeof row.fastMode !== 'boolean') throw new InvalidBackendOperation();
      result.fastMode = row.fastMode;
    }
    if (row.permissions !== undefined) {
      if (row.permissions !== 'manual' && row.permissions !== 'bypass')
        throw new InvalidBackendOperation();
      result.permissions = row.permissions;
    }
    if (row.context !== undefined) {
      if (row.context !== 'model-default' && row.context !== 'one-million')
        throw new InvalidBackendOperation();
      result.context = row.context;
    }
    return result;
  });
  if (new Set(members.map((member) => member.memberId)).size !== members.length)
    throw new InvalidBackendOperation();
  return { members };
}

function workspacePath(value: unknown): string {
  const path = text(value, 8192);
  if (!isAbsolute(path) || /[\r\n]/u.test(path)) throw new InvalidBackendOperation();
  return path;
}

function launchModelSelection(value: unknown): BackendLaunchModelSelection {
  const p = object(value, [
    'launchId',
    'rosterRevision',
    'projectPath',
    'memberId',
    'model',
    'effort',
    'context',
    'draft',
  ]);
  const member = launchConfiguration({
    members: [
      {
        memberId: p.memberId,
        model: p.model,
        ...(p.effort === undefined ? {} : { effort: p.effort }),
        ...(p.context === undefined ? {} : { context: p.context }),
      },
    ],
  }).members[0];
  if (/[\r\n]/u.test(member.model!)) throw new InvalidBackendOperation();
  let draft: BackendLaunchModelSelection['draft'];
  if (p.draft !== undefined) {
    const raw = object(p.draft, ['providerId', 'target', 'workspace']);
    if (!['anthropic', 'codex', 'opencode'].includes(String(raw.providerId)))
      throw new InvalidBackendOperation();
    const target = object(raw.target, ['kind', 'name', 'originalName']);
    if (target.kind !== 'lead' && target.kind !== 'member') throw new InvalidBackendOperation();
    if (target.kind === 'lead' && (target.name !== undefined || target.originalName !== undefined))
      throw new InvalidBackendOperation();
    const workspace = raw.workspace === undefined ? undefined : workspacePath(raw.workspace);
    draft = {
      providerId: raw.providerId as NonNullable<typeof draft>['providerId'],
      target:
        target.kind === 'lead'
          ? { kind: 'lead' }
          : {
              kind: 'member',
              name: text(target.name),
              ...(target.originalName === undefined
                ? {}
                : { originalName: text(target.originalName) }),
            },
      ...(workspace === undefined ? {} : { workspace }),
    };
  }
  const selection: BackendLaunchModelSelection = {
    launchId: text(p.launchId),
    rosterRevision: text(p.rosterRevision),
    ...(p.projectPath === undefined ? {} : { projectPath: workspacePath(p.projectPath) }),
    memberId: member.memberId,
    model: member.model!,
    ...(draft === undefined ? {} : { draft }),
    ...(member.effort === undefined ? {} : { effort: member.effort }),
    ...(member.context === undefined ? {} : { context: member.context }),
  };
  return selection;
}

export function parseLaunchModelPreparation(value: unknown): BackendLaunchModelPreparation {
  const source = object(value, ['preparationId', 'selections', 'projectContext']);
  const preparationId = text(source.preparationId);
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(preparationId) ||
    !Array.isArray(source.selections) ||
    !source.selections.length ||
    source.selections.length > 256 ||
    Buffer.byteLength(JSON.stringify(source)) > 256 * 1024
  )
    throw new InvalidBackendOperation();
  const selections = source.selections.map(launchModelSelection);
  if (new Set(selections.map((selection) => JSON.stringify(selection))).size !== selections.length)
    throw new InvalidBackendOperation();
  return {
    preparationId,
    selections,
    ...(source.projectContext === undefined
      ? {}
      : {
          projectContext: projectReadinessLocatorSchema.parse(source.projectContext),
        }),
  };
}

export function parseBackendTeamOperation(
  operation: string,
  value: unknown
): BackendOperationPayloads[keyof BackendOperationPayloads] {
  switch (operation) {
    case 'team.project-context.read':
      return projectContextReadSchema.parse(value);
    case 'team.project-context.prepare':
      return projectContextPrepareSchema.parse(value);
    case 'team.project-context.launch-source.read':
      return projectReadinessLocatorSchema.parse(value);
    case 'team.identity.read':
    case 'team.review-flow.read':
    case 'team.lead.activity.read':
    case 'team.lead.context.read':
    case 'team.roster.read':
      object(value, []);
      return {};
    case 'team.launch.model.configuration.read': {
      const p = object(value, ['projectPath']);
      return p.projectPath === undefined ? {} : { projectPath: workspacePath(p.projectPath) };
    }
    case 'team.snapshot': {
      const p = object(value, ['cursor']);
      return p.cursor === undefined ? {} : { cursor: text(p.cursor) };
    }
    case 'team.activity.logs.read': {
      if (value !== null && typeof value === 'object' && 'scope' in value) {
        const p = object(value, ['scope', 'sessionId', 'stream', 'cursor']);
        if (p.scope === 'sessions' && Object.keys(p).length === 1) return { scope: 'sessions' };
        if (
          p.scope !== 'session' ||
          !/^host-session-[a-f0-9]{64}$/u.test(text(p.sessionId)) ||
          (p.stream !== 'activity' && p.stream !== 'conversation' && p.stream !== 'inputs')
        )
          throw new InvalidBackendOperation();
        return {
          scope: 'session',
          sessionId: text(p.sessionId),
          stream: p.stream,
          ...(p.cursor === undefined ? {} : { cursor: text(p.cursor, 2048) }),
        };
      }
      const p = object(value, ['memberName', 'taskId']);
      if (Object.hasOwn(p, 'memberName') === Object.hasOwn(p, 'taskId'))
        throw new InvalidBackendOperation();
      return Object.hasOwn(p, 'memberName')
        ? { memberName: text(p.memberName) }
        : { taskId: text(p.taskId) };
    }
    case 'team.activity.stats.read': {
      const p = object(value, ['memberName']);
      return { memberName: text(p.memberName) };
    }
    case 'team.lifecycle.read':
    case 'team.lifecycle.change':
    case 'team.lifecycle.lookup':
    case 'team.lifecycle.purge':
    case 'team.lifecycle.purge.lookup':
    case 'team.queue.read':
    case 'team.queue.discard':
    case 'team.queue.lookup':
      return parseTeamLifecyclePayload(operation, value);
    case 'team.member.action.prepare':
    case 'team.member.action.execute':
      return readMemberActionRequest(value);
    case 'team.member.actions.read':
      return readMemberActionQuery(value);
    case 'team.member.action.lookup':
      return readMemberActionLookup(value);
    case 'team.launch.resume.prepare':
      return parseResumePrepare(value);
    case 'team.launch.restorations.read': {
      const p = object(value, ['launchId']);
      return { launchId: text(p.launchId) };
    }
    case 'team.roster.lookup': {
      const p = object(value, ['expected']);
      return !Object.hasOwn(p, 'expected') ? {} : { expected: parseRosterReplacement(p.expected) };
    }
    case 'team.roster.replace':
      return parseRosterReplacement(value);
    case 'team.launch.probe.start':
    case 'team.launch.probe.read':
    case 'team.launch.probe.cancel':
    case 'team.launch.probe.status': {
      return launchModelSelection(value);
    }
    case 'team.launch.read': {
      const p = object(value, ['launchId', 'requireReleased']);
      if (Object.hasOwn(p, 'requireReleased')) {
        if (p.requireReleased !== true || Object.hasOwn(p, 'launchId'))
          throw new InvalidBackendOperation();
        return { requireReleased: true };
      }
      return p.launchId === undefined ? {} : { launchId: text(p.launchId) };
    }
    case 'team.launch.configuration.read': {
      const p = object(value, ['launchId']);
      return p.launchId === undefined ? {} : { launchId: text(p.launchId) };
    }
    case 'team.launch.capture': {
      const p = object(value, ['initial', 'rosterCommandId', 'modelPreparation']);
      if (Object.hasOwn(p, 'initial')) {
        object(value, ['initial']);
        if (p.initial !== true) throw new InvalidBackendOperation();
        return { initial: true };
      }
      return {
        rosterCommandId: text(p.rosterCommandId),
        ...(p.modelPreparation === undefined
          ? {}
          : { modelPreparation: parseLaunchModelPreparation(p.modelPreparation) }),
      };
    }
    case 'team.launch.start': {
      const p = object(value, [
        'launchId',
        'rosterRevision',
        'configuration',
        'initialPrompt',
        'modelPreparation',
      ]);
      if (
        p.initialPrompt !== undefined &&
        p.initialPrompt !== null &&
        (typeof p.initialPrompt !== 'string' ||
          !p.initialPrompt.trim() ||
          p.initialPrompt.includes('\0') ||
          p.initialPrompt.length > 100_000)
      )
        throw new InvalidBackendOperation();
      return {
        launchId: text(p.launchId),
        rosterRevision: text(p.rosterRevision),
        ...(p.modelPreparation === undefined
          ? {}
          : { modelPreparation: parseLaunchModelPreparation(p.modelPreparation) }),
        ...(p.initialPrompt === undefined ? {} : { initialPrompt: p.initialPrompt }),
        ...(p.configuration === undefined
          ? {}
          : { configuration: launchConfiguration(p.configuration) }),
      };
    }
    case 'team.launch.retry': {
      const p = object(value, [
        'launchId',
        'rosterRevision',
        'attemptId',
        'memberIds',
        'expectedAttemptId',
      ]);
      const memberIds = stringArray(p.memberIds);
      if (
        !memberIds.length ||
        new Set(memberIds).size !== memberIds.length ||
        (p.expectedAttemptId !== undefined && memberIds.length !== 1)
      )
        throw new InvalidBackendOperation();
      return {
        launchId: text(p.launchId),
        rosterRevision: text(p.rosterRevision),
        attemptId: text(p.attemptId),
        memberIds,
        ...(p.expectedAttemptId === undefined
          ? {}
          : { expectedAttemptId: text(p.expectedAttemptId) }),
      };
    }
    case 'team.messages.page': {
      const p = object(value, ['cursor', 'limit', 'groupChatId']);
      if (
        p.limit !== undefined &&
        (!Number.isSafeInteger(p.limit) || (p.limit as number) < 1 || (p.limit as number) > 100)
      )
        throw new InvalidBackendOperation();
      return {
        ...(p.cursor === undefined ? {} : { cursor: text(p.cursor, 128) }),
        ...(p.limit === undefined ? {} : { limit: p.limit as number }),
        ...(p.groupChatId === undefined ? {} : { groupChatId: text(p.groupChatId, 128) }),
      };
    }
    case 'team.changes.read': {
      const p = object(value, ['cursor']);
      return p.cursor === undefined ? {} : { cursor: text(p.cursor, 128) };
    }
    default:
      throw new InvalidBackendOperation();
  }
}
