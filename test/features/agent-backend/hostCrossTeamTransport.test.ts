import { expect, it, vi } from 'vitest';

import { BackendOperationsFacade } from '../../../src/features/agent-backend/main/adapters/input/BackendOperationsFacade';
import { projectTeamSnapshot } from '../../../src/features/agent-backend/main/adapters/output/projectTeamSnapshot';
import { createHostCrossTeamApi } from '../../../src/features/agent-backend/renderer/createHostCrossTeamApi';
import { hostTeamSelectionKey } from '../../../src/features/agent-backend/renderer/hostTeamRouting';
import { remapHostCrossTeamMessages } from '../../../src/features/agent-backend/renderer/remapHostCrossTeamMessages';
import { capturedCrossTeamReply } from '../../../src/renderer/components/team/messages/capturedCrossTeamReply';
import {
  buildTaskLinkHref,
  createEncodedTaskReference,
  findTaskReferenceMatches,
  parseTaskLinkHref,
} from '../../../src/renderer/utils/taskReferenceUtils';

import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections';
import type { AgentBackendApi } from '../../../src/features/agent-backend/contracts/operations';
import type { BackendTeamSnapshot } from '../../../src/features/agent-backend/contracts/teamSnapshot';
import type { BackendOwnerRouter } from '../../../src/features/agent-backend/main/application/BackendOwnerRouter';
import type { CrossTeamAPI } from '../../../src/shared/types/api';

const receipt = {
  kind: 'cross-team-receipt' as const,
  commandId: 'TEST-message',
  messageId: 'TEST-message',
  conversationId: 'TEST-original-conversation',
  toMember: 'lead',
  phase: 'completed' as const,
  deduplicated: false,
};
it('Main sends through the captured-pair router and preserves original lookup instead of another send', async () => {
  const router = {
    request: vi.fn<BackendOwnerRouter['request']>(),
    lookup: vi.fn<BackendOwnerRouter['lookup']>(),
    requestPair: vi.fn<BackendOwnerRouter['requestPair']>(),
  };
  router.requestPair.mockResolvedValue({ ok: true, value: receipt });
  const facade = new BackendOperationsFacade(router),
    handle = { handleId: 'TEST-source' },
    target = { handleId: 'TEST-target' };
  const request = {
    handle,
    commandId: 'TEST-message',
    operation: 'crossTeam.send',
    payload: { target, fromMember: 'user', messageId: 'TEST-message', text: 'TEST text' },
  };
  expect(await facade.invoke(request)).toEqual({ ok: true, value: receipt });
  expect(router.requestPair).toHaveBeenCalledWith(
    handle,
    target,
    expect.objectContaining({ method: 'team.crossTeam.send', payload: request.payload })
  );
  expect(router.request).not.toHaveBeenCalled();
  expect(
    await facade.invoke({ ...request, payload: { ...request.payload, messageId: 'TEST-other' } })
  ).toMatchObject({ ok: false, outcome: 'not-dispatched' });
  expect(
    await facade.invoke({
      ...request,
      payload: { ...request.payload, targetBinding: { teamId: 'TEST-forged' } },
    })
  ).toMatchObject({ ok: false, outcome: 'not-dispatched' });
  expect(router.requestPair).toHaveBeenCalledTimes(1);
  router.request.mockResolvedValue({
    ok: true,
    value: {
      kind: 'cross-team-lookup',
      commandId: 'TEST-message',
      phase: 'prepared',
      messageId: 'TEST-message',
      conversationId: receipt.conversationId,
      toMember: 'lead',
    },
  });
  expect(
    await facade.invoke({
      handle,
      commandId: 'TEST-message',
      operation: 'crossTeam.lookup',
      payload: {},
    })
  ).toMatchObject({ ok: true, value: { phase: 'prepared' } });
  expect(router.request).toHaveBeenCalledWith(
    handle,
    expect.objectContaining({
      method: 'team.crossTeam.lookup',
      commandId: 'TEST-message',
      payload: {},
      control: true,
    })
  );
});

function fixture() {
  const bindings = ['source.with.dot', 'target', 'foreign'].map((id, index) => ({
    handle: { handleId: id },
    label: index === 0 ? 'Alpha' : index === 1 ? 'Beta' : 'Foreign',
    members: [],
    ownerResourceRef: index === 2 ? 'TEST-other-owner' : 'TEST-owner',
    teamResourceRef: `TEST-scope-${id}`,
  }));
  const snapshot = (name: string): BackendTeamSnapshot => ({
    teamName: name,
    revision: 'a'.repeat(64),
    feed: { streamId: 'TEST-stream', sequence: 0, cursor: 'TEST-cursor' },
    members: [{ name: 'lead', role: 'lead' }],
    tasks: [],
    messages: [],
    kanbanState: { teamName: name, reviewers: [], tasks: {} },
  });
  const invoke = vi.fn<AgentBackendApi['invoke']>().mockImplementation(async (request) => ({
    ok: true,
    value:
      request.operation === 'team.snapshot'
        ? snapshot(request.handle.handleId === 'target' ? 'beta' : 'alpha')
        : receipt,
  }));
  const backend: AgentBackendApi = {
    invoke,
    getConnections: vi.fn().mockResolvedValue({ state: 'ready', bindings }),
  };
  const legacy: CrossTeamAPI = {
    send: vi.fn(),
    listTargets: vi.fn().mockResolvedValue([]),
    getOutbox: vi.fn().mockResolvedValue([]),
  };
  let current = true;
  return {
    bindings,
    backend,
    invoke,
    legacy,
    api: createHostCrossTeamApi(legacy, backend, () => () => current),
    revoke() {
      current = false;
    },
  };
}
it('existing CrossTeam API lists same-owner Teams and refuses mixed/foreign ownership without legacy fallback', async () => {
  const f = fixture(),
    source = hostTeamSelectionKey('source.with.dot'),
    target = hostTeamSelectionKey('target');
  expect((await f.api.listTargets(source)).map((row) => row.teamName)).toEqual([target]);
  const request = {
    fromTeam: source,
    toTeam: target,
    fromMember: 'user',
    text: 'TEST text',
    messageId: 'TEST-message',
  };
  expect(await f.api.send(request)).toMatchObject({
    messageId: 'TEST-message',
    deliveredToInbox: true,
  });
  expect(f.invoke).toHaveBeenLastCalledWith(
    expect.objectContaining({
      operation: 'crossTeam.send',
      payload: expect.not.objectContaining({ conversationId: expect.anything() }),
    })
  );
  await expect(f.api.send({ ...request, toTeam: 'legacy-team' })).rejects.toThrow();
  await expect(
    f.api.send({ ...request, toTeam: hostTeamSelectionKey('foreign') })
  ).rejects.toThrow();
  expect(f.legacy.send).not.toHaveBeenCalled();
  await f.api.listTargets('legacy-team');
  expect(f.legacy.listTargets).toHaveBeenCalledWith('legacy-team');
  f.revoke();
  await expect(f.api.send(request)).rejects.toThrow();
  expect(
    f.invoke.mock.calls.filter(([request]) => request.operation === 'crossTeam.send')
  ).toHaveLength(1);
});

it('excludes trashed Host teams from the destination picker and restores them after recovery', async () => {
  const f = fixture();
  const source = hostTeamSelectionKey('source.with.dot');
  const target = hostTeamSelectionKey('target');
  let trashed = true;
  f.invoke.mockImplementation(async (request) => {
    if (request.operation !== 'team.snapshot') throw new Error('Unexpected TEST operation');
    const teamName = request.handle.handleId;
    return {
      ok: true,
      value: {
        teamName,
        revision: 'a'.repeat(64),
        feed: { streamId: 'TEST-stream', sequence: 0, cursor: 'TEST-cursor' },
        lifecycle: {
          kind: 'team_lifecycle' as const,
          revision: 'a'.repeat(64),
          deletedAt: teamName === 'target' && trashed ? '2026-11-09T12:00:00Z' : null,
          cleanupPending: false,
        },
        members: [{ name: 'lead', role: 'lead' as const }],
        tasks: [],
        messages: [],
        kanbanState: { teamName, reviewers: [], tasks: {} },
      },
    };
  });
  expect(await f.api.listTargets(source)).toEqual([]);
  expect(f.legacy.listTargets).not.toHaveBeenCalled();
  trashed = false;
  expect((await f.api.listTargets(source)).map((row) => row.teamName)).toEqual([target]);
});

it('bounds same-owner destination reads below the Host transport pending limit', async () => {
  const f = fixture();
  const extras = Array.from({ length: 40 }, (_, index) => ({
    ...f.bindings[1]!,
    handle: { handleId: `TEST-extra-${index}` },
    label: `Extra ${index}`,
  }));
  f.bindings.splice(1, 0, ...extras);
  let pending = 0;
  let maximumPending = 0;
  f.invoke.mockImplementation(async (request) => {
    if (request.operation !== 'team.snapshot') throw new Error('Unexpected TEST read');
    pending++;
    maximumPending = Math.max(maximumPending, pending);
    await Promise.resolve();
    pending--;
    return {
      ok: true,
      value: {
        teamName: request.handle.handleId,
        revision: 'a'.repeat(64),
        feed: { streamId: 'TEST-stream', sequence: 0, cursor: 'TEST-cursor' },
        members: [{ name: 'lead', role: 'lead' }],
        tasks: [],
        messages: [],
        kanbanState: { teamName: request.handle.handleId, reviewers: [], tasks: {} },
      },
    };
  });
  const targets = await f.api.listTargets(hostTeamSelectionKey('source.with.dot'));
  expect(targets).toHaveLength(41);
  expect(maximumPending).toBe(1);
  expect(targets.map((target) => target.teamName)).toContain(hostTeamSelectionKey('TEST-extra-39'));
  expect(f.legacy.listTargets).not.toHaveBeenCalled();
});

it('projects only finite cross-Team origin and maps existing opaque navigation without parsing handles as display names', () => {
  const f = fixture(),
    origin = {
      fromTeamName: 'alpha',
      toTeamName: 'beta',
      fromTeamResourceRef: 'TEST-scope-source.with.dot',
      toTeamResourceRef: 'TEST-scope-target',
    };
  const snapshot = projectTeamSnapshot({
    teamName: 'beta',
    revision: 'a'.repeat(64),
    feed: {
      streamId: '33333333-3333-4333-8333-333333333333',
      sequence: 0,
      cursor: '11111111-1111-4111-8111-111111111111',
    },
    members: [],
    tasks: [],
    kanbanState: { teamName: 'beta', reviewers: [], tasks: {} },
    messages: [
      {
        from: 'alpha.lead',
        to: 'lead',
        text: 'TEST cross',
        timestamp: 'TEST-time',
        read: false,
        source: 'cross_team',
        conversationId: 'TEST-conversation',
        crossTeamOrigin: { ...origin, principalId: 'PRIVATE' },
      },
    ],
  });
  expect(snapshot.messages[0]?.crossTeamOrigin).toEqual(origin);
  const mapped = remapHostCrossTeamMessages(
    snapshot.messages,
    'beta',
    hostTeamSelectionKey('target'),
    f.bindings
  );
  expect(mapped[0]).toMatchObject({
    from: 'alpha.lead',
    source: 'cross_team',
    conversationId: 'TEST-conversation',
    crossTeamNavigation: {
      fromTeamKey: hostTeamSelectionKey('source.with.dot'),
      toTeamKey: hostTeamSelectionKey('target'),
    },
  });
  expect(
    remapHostCrossTeamMessages(snapshot.messages, 'beta', hostTeamSelectionKey('target'), [])[0]
      ?.crossTeamNavigation?.fromTeamKey
  ).toBeUndefined();
});

it.each([
  ['resource-only', true],
  ['explicit handle', true],
  ['other project scope', true],
  ['explicit project alias', true],
  ['missing selection', false],
  ['ambiguous selection', false],
  ['missing selected owner', false],
  ['foreign owner', false],
  ['foreign explicit owner', false],
  ['changed resource', false],
  ['missing endpoint', false],
  ['unknown explicit handle', false],
  ['ambiguous resource', false],
  ['ambiguous explicit handle', false],
] as const)(
  'keeps message navigation bound to its original owner and resource: %s',
  (scenario, allowed) => {
    const bindings: BackendConnectionSnapshot['bindings'] = fixture().bindings;
    const [source, selected] = bindings;
    const selection = hostTeamSelectionKey(selected.handle.handleId);
    const origin: NonNullable<BackendTeamSnapshot['messages'][number]['crossTeamOrigin']> = {
      fromTeamName: 'alpha',
      toTeamName: 'beta',
      fromTeamResourceRef: source.teamResourceRef!,
      toTeamResourceRef: selected.teamResourceRef!,
    };
    const alias = {
      ...source,
      handle: { handleId: 'TEST-source-alias' },
      projectContext: {
        logicalHandleId: 'TEST-logical',
        projectPath: '/TEST/project-a',
        workContextId: 'TEST-work-a',
      },
    };
    switch (scenario) {
      case 'explicit handle':
        origin.fromHandleId = source.handle.handleId;
        origin.toHandleId = selected.handle.handleId;
        break;
      case 'other project scope':
        bindings.unshift({
          ...alias,
          teamResourceRef: 'TEST-other-project-resource',
          projectContext: {
            ...alias.projectContext,
            projectPath: '/TEST/project-b',
            workContextId: 'TEST-work-b',
          },
        });
        break;
      case 'explicit project alias':
        source.projectContext = { ...alias.projectContext };
        bindings.unshift(alias);
        origin.fromHandleId = alias.handle.handleId;
        break;
      case 'missing selection':
        bindings.splice(1, 1);
        break;
      case 'ambiguous selection':
        bindings.push({ ...selected });
        break;
      case 'missing selected owner':
        delete selected.ownerResourceRef;
        break;
      case 'foreign owner':
        source.ownerResourceRef = 'TEST-other-owner';
        break;
      case 'foreign explicit owner':
        origin.fromHandleId = source.handle.handleId;
        source.ownerResourceRef = 'TEST-other-owner';
        break;
      case 'changed resource':
        origin.fromHandleId = source.handle.handleId;
        source.teamResourceRef = 'TEST-replaced-resource';
        break;
      case 'missing endpoint':
        bindings.splice(0, 1);
        break;
      case 'unknown explicit handle':
        origin.fromHandleId = 'TEST-unavailable';
        break;
      case 'ambiguous resource':
        bindings.unshift(alias);
        break;
      case 'ambiguous explicit handle':
        origin.fromHandleId = source.handle.handleId;
        bindings.push({ ...source });
        break;
    }
    const reference = { taskId: 'TEST-task', displayId: '1', teamName: 'alpha' };
    const message: BackendTeamSnapshot['messages'][number] = {
      from: 'alpha.lead',
      to: 'lead',
      source: 'cross_team',
      messageId: 'TEST-original-message',
      conversationId: 'TEST-original-conversation',
      timestamp: 'TEST-original-time',
      read: false,
      text: buildTaskLinkHref(reference),
      summary: createEncodedTaskReference(
        reference.displayId,
        reference.taskId,
        reference.teamName
      ),
      taskRefs: [reference],
      crossTeamOrigin: origin,
    };
    const before = structuredClone(message);
    const [mapped] = remapHostCrossTeamMessages([message], 'beta', selection, bindings);
    const expectedKey = allowed
      ? hostTeamSelectionKey(origin.fromHandleId ?? source.handle.handleId)
      : undefined;
    const referenceTeam = expectedKey ?? `${selection}:unbound:alpha`;
    expect(mapped.crossTeamNavigation?.fromTeamKey).toBe(expectedKey);
    if (['missing selection', 'ambiguous selection', 'missing selected owner'].includes(scenario))
      expect(mapped.crossTeamNavigation?.toTeamKey).toBeUndefined();
    expect(parseTaskLinkHref(mapped.text)).toEqual({ ...reference, teamName: referenceTeam });
    expect(findTaskReferenceMatches(mapped.summary!, [])[0]?.suggestion.teamName).toBe(
      referenceTeam
    );
    expect(mapped.taskRefs).toEqual([{ ...reference, teamName: referenceTeam }]);
    expect(capturedCrossTeamReply(mapped)).toEqual(
      allowed
        ? {
            toTeam: expectedKey,
            toMember: 'lead',
            conversationId: 'TEST-original-conversation',
          }
        : undefined
    );
    expect(mapped).toMatchObject({
      from: message.from,
      to: message.to,
      source: message.source,
      messageId: message.messageId,
      timestamp: message.timestamp,
      conversationId: message.conversationId,
    });
    expect(message).toEqual(before);
    const targetReference = { ...reference, teamName: 'beta' };
    const targetMessage = {
      ...before,
      text: buildTaskLinkHref(targetReference),
      summary: createEncodedTaskReference(
        targetReference.displayId,
        targetReference.taskId,
        targetReference.teamName
      ),
      taskRefs: [targetReference],
    };
    const targetBefore = structuredClone(targetMessage);
    const [targetMapped] = remapHostCrossTeamMessages([targetMessage], 'beta', selection, bindings);
    const targetKey = [
      'missing selection',
      'ambiguous selection',
      'missing selected owner',
    ].includes(scenario)
      ? undefined
      : selection;
    const targetReferenceTeam = targetKey ?? `${selection}:unbound:beta`;
    expect(targetMapped.crossTeamNavigation?.toTeamKey).toBe(targetKey);
    expect(parseTaskLinkHref(targetMapped.text)).toEqual({
      ...targetReference,
      teamName: targetReferenceTeam,
    });
    expect(findTaskReferenceMatches(targetMapped.summary ?? '', [])[0]?.suggestion.teamName).toBe(
      targetReferenceTeam
    );
    expect(targetMapped.taskRefs).toEqual([{ ...targetReference, teamName: targetReferenceTeam }]);
    expect(targetMapped).toMatchObject({
      messageId: targetMessage.messageId,
      conversationId: targetMessage.conversationId,
      timestamp: targetMessage.timestamp,
      crossTeamOrigin: origin,
    });
    expect(targetMessage).toEqual(targetBefore);
  }
);

it.each(['current', 'missing selection', 'ambiguous selection', 'missing selected owner'] as const)(
  'keeps a resource task reference bound to one selected original owner: %s',
  (scenario) => {
    const bindings: BackendConnectionSnapshot['bindings'] = fixture().bindings;
    const [source, target] = bindings;
    source.teamResourceRef = '11111111-1111-4111-8111-111111111111';
    const selection = hostTeamSelectionKey(target.handle.handleId);
    if (scenario === 'missing selection') bindings.splice(1, 1);
    if (scenario === 'ambiguous selection') bindings.push({ ...target });
    if (scenario === 'missing selected owner') delete target.ownerResourceRef;
    const reference = {
      taskId: 'TEST-original-resource-task',
      displayId: '1',
      teamName: `host-ref:${source.teamResourceRef}`,
    };
    const message: BackendTeamSnapshot['messages'][number] = {
      from: 'user',
      to: 'lead',
      messageId: 'TEST-resource-message',
      conversationId: 'TEST-resource-conversation',
      timestamp: 'TEST-original-time',
      read: false,
      text: buildTaskLinkHref(reference),
      summary: createEncodedTaskReference(
        reference.displayId,
        reference.taskId,
        reference.teamName
      ),
      taskRefs: [reference],
    };
    const before = structuredClone(message);
    const [mapped] = remapHostCrossTeamMessages([message], 'beta', selection, bindings);
    const expected =
      scenario === 'current'
        ? hostTeamSelectionKey(source.handle.handleId)
        : `${selection}:unbound:${encodeURIComponent(reference.teamName)}`;
    expect(parseTaskLinkHref(mapped.text)).toEqual({ ...reference, teamName: expected });
    expect(findTaskReferenceMatches(mapped.summary ?? '', [])[0]?.suggestion.teamName).toBe(
      expected
    );
    expect(mapped.taskRefs).toEqual([{ ...reference, teamName: expected }]);
    expect(mapped).toMatchObject({
      messageId: message.messageId,
      conversationId: message.conversationId,
      timestamp: message.timestamp,
    });
    expect(message).toEqual(before);
  }
);

it.each(['different originals', 'one unavailable original', 'same exact original'] as const)(
  'does not choose the first matching label for two origin endpoints: %s',
  (scenario) => {
    const bindings: BackendConnectionSnapshot['bindings'] = fixture().bindings;
    const [source, target] = bindings;
    const fromResource = source.teamResourceRef;
    const targetResource = target.teamResourceRef;
    if (typeof fromResource !== 'string' || typeof targetResource !== 'string')
      throw new Error('TEST expected original endpoint resources');
    const selection = hostTeamSelectionKey(target.handle.handleId);
    const origin: NonNullable<BackendTeamSnapshot['messages'][number]['crossTeamOrigin']> = {
      fromTeamName: 'alpha',
      toTeamName: 'alpha',
      fromTeamResourceRef: fromResource,
      fromHandleId: source.handle.handleId,
      toTeamResourceRef: scenario === 'same exact original' ? fromResource : targetResource,
      toHandleId:
        scenario === 'same exact original' ? source.handle.handleId : target.handle.handleId,
    };
    if (scenario === 'one unavailable original') origin.toHandleId = 'TEST-original-unavailable';
    const reference = { taskId: 'TEST-original-task', displayId: '1', teamName: 'alpha' };
    const message: BackendTeamSnapshot['messages'][number] = {
      from: 'alpha.lead',
      to: 'lead',
      source: 'cross_team',
      messageId: 'TEST-equal-name-message',
      conversationId: 'TEST-equal-name-conversation',
      timestamp: 'TEST-original-time',
      read: false,
      text: buildTaskLinkHref(reference),
      summary: createEncodedTaskReference(
        reference.displayId,
        reference.taskId,
        reference.teamName
      ),
      taskRefs: [reference],
      crossTeamOrigin: origin,
    };
    const before = structuredClone(message);
    const snapshot = projectTeamSnapshot({
      teamName: 'alpha',
      revision: 'a'.repeat(64),
      feed: {
        streamId: '33333333-3333-4333-8333-333333333333',
        sequence: 0,
        cursor: '11111111-1111-4111-8111-111111111111',
      },
      members: [{ name: 'lead', role: 'lead' }],
      tasks: [],
      messages: [message],
      kanbanState: { teamName: 'alpha', reviewers: [], tasks: {} },
    });
    expect(snapshot.messages[0]?.crossTeamOrigin).toEqual(origin);
    const [mapped] = remapHostCrossTeamMessages(
      snapshot.messages,
      snapshot.teamName,
      selection,
      bindings
    );
    const sourceKey = hostTeamSelectionKey(source.handle.handleId);
    const expected = scenario === 'same exact original' ? sourceKey : `${selection}:unbound:alpha`;
    expect(parseTaskLinkHref(mapped.text)).toEqual({ ...reference, teamName: expected });
    expect(findTaskReferenceMatches(mapped.summary ?? '', [])[0]?.suggestion.teamName).toBe(
      expected
    );
    expect(mapped.taskRefs).toEqual([{ ...reference, teamName: expected }]);
    expect(mapped.crossTeamNavigation?.fromTeamKey).toBe(sourceKey);
    expect(mapped.crossTeamNavigation?.toTeamKey).toBe(
      scenario === 'one unavailable original'
        ? undefined
        : scenario === 'same exact original'
          ? sourceKey
          : selection
    );
    expect(mapped).toMatchObject({
      messageId: message.messageId,
      conversationId: message.conversationId,
      timestamp: message.timestamp,
      crossTeamOrigin: origin,
    });
    expect(message).toEqual(before);
  }
);
