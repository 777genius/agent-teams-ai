// @vitest-environment node
import { mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { withFileLock } from '@main/services/team/fileLock';
import { atomicWriteAsync } from '@main/utils/atomicWrite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createFilesystemTeamOwner } from '../../../packages/legacy-agent-host/src/adapters/team/createFilesystemTeamOwner';
import { TeamOwnerStore } from '../../../packages/legacy-agent-host/src/adapters/team/TeamOwnerStore';
import { CascadeGuard } from '../../../packages/legacy-agent-host/src/cross-team/CascadeGuard';
import { CrossTeamOutbox } from '../../../packages/legacy-agent-host/src/cross-team/CrossTeamOutbox';
import { createHostCrossTeamCoordinator } from '../../../packages/legacy-agent-host/src/cross-team/HostCrossTeamCoordinator';
import { teamCommandPath } from '../../../packages/legacy-agent-host/src/team/commandEntries';
import { digest } from '../../../packages/legacy-agent-host/src/team/identity';

import type {
  BackendCrossTeamSend,
  CapturedCrossTeamIdentity,
  CapturedCrossTeamIntent,
} from '../../../packages/legacy-agent-host/src/cross-team/contracts';
import type { CommandReceipt } from '../../../packages/legacy-agent-host/src/team/contracts';
import type { OwnerState } from '../../../packages/legacy-agent-host/src/team/ownerState';
import type { TeamInputPreparation } from '../../../packages/legacy-agent-host/src/team/ports';

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }));
});

function fixture(options: {
  failOutbox?: boolean;
  prepare?(intent: CapturedCrossTeamIntent, assertOriginal: () => void): ReturnType<TeamInputPreparation>;
  resolveConversation?: Parameters<typeof createHostCrossTeamCoordinator>[0]['resolveConversation'];
} = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-host-cross-team-')));
  roots.push(root);
  const names = ['alpha', 'beta', 'gamma'];
  const definitions = names.map((name) => {
    const binding = { backendId: 'TEST-host', teamId: name, teamName: name };
    return {
      root,
      binding,
      members: [
        {
          name: 'lead',
          memberId: 'lead',
          role: 'lead' as const,
          delivery: { ...binding, runId: `${name}-run`, generation: '1', memberId: 'lead' },
        },
      ],
      grants: [
        {
          principalId: 'human',
          memberName: 'user',
          permissions: ['read', 'message.write', 'admin'] as ('read' | 'message.write' | 'admin')[],
        },
        {
          principalId: 'lead-native',
          memberName: 'lead',
          permissions: ['read', 'message.write'] as ('read' | 'message.write')[],
        },
      ],
    };
  });
  let teams = new Map<string, ReturnType<typeof createFilesystemTeamOwner>>();
  const owners = () =>
    new Map(
      definitions.map((definition) => [
        definition.binding.teamName,
        createFilesystemTeamOwner({
          ...definition,
          crossTeamSourceAuthority(intent) {
            try {
              const commands = teams
                .get(intent.pair.source.teamId)!
                .crossTeamCommands(intent.pair.source.principalId);
              const original = commands.lookup(intent.commandId);
              if (!original || digest(original.intent) !== digest(intent)) return false;
              commands.assertCurrent(original);
              return true;
            } catch {
              return false;
            }
          },
        }),
      ])
    );
  teams = owners();
  let failOutbox = options.failOutbox ?? true;
  let captures = 0, receives = 0;
  const outbox = new CrossTeamOutbox({
    filePath: (name) => join(root, 'teams', name, 'sent-cross-team.json'),
    withFileLock,
    async atomicWrite(path, text, options) {
      if (failOutbox) {
        failOutbox = false;
        throw new Error('TEST source outbox publication failed after target effect');
      }
      await atomicWriteAsync(path, text, options);
    },
  });
  const request: BackendCrossTeamSend = {
    target: { handleId: 'beta' },
    fromMember: 'user',
    text: 'TEST original message',
    messageId: 'TEST-message',
    conversationId: 'TEST-conversation',
  };
  const coordinator = () =>
    createHostCrossTeamCoordinator({
      commands: teams.get('alpha')!.crossTeamCommands('human'),
      outbox,
      cascade: new CascadeGuard(),
      ...(options.resolveConversation ? { resolveConversation: options.resolveConversation } : {}),
      appendSenderCopy(intent) {
        const commands = teams.get('alpha')!.crossTeamCommands('human');
        commands.appendSenderCopy(commands.lookup(intent.commandId)!);
      },
      assertCurrent() {},
      captureOriginal(input): CapturedCrossTeamIdentity {
      captures++;
      if (!('handleId' in input.target)) throw new Error('TEST fixture requires its captured Desktop handle');
        return {
          ownerId: 'TEST-host',
          ownerRevision: '1',
          ownerFingerprint: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          contextId: 'TEST-context',
          source: {
            resourceRef: 'TEST-alpha-resource',
            teamResourceRef: 'TEST-alpha-team-resource',
            scope: {
              projectId: 'TEST-project',
              workspaceId: 'TEST-workspace',
              teamId: 'alpha',
              runId: 'alpha-run',
              memberId: null,
              generation: null,
            },
            handleId: 'alpha',
            teamId: 'alpha',
            teamName: 'alpha',
            principalId: 'human',
            grantRevision: 1,
            actor: 'user',
            runId: 'alpha-run',
          },
          target: {
            resourceRef: `TEST-${input.target.handleId}-resource`,
            teamResourceRef: `TEST-${input.target.handleId}-team-resource`,
            scope: {
              projectId: 'TEST-project',
              workspaceId: 'TEST-workspace',
              teamId: input.target.handleId,
              runId: `${input.target.handleId}-run`,
              memberId: null,
              generation: null,
            },
            handleId: input.target.handleId,
            teamId: input.target.handleId,
            teamName: input.target.handleId,
            principalId: 'human',
            grantRevision: 1,
            actor: 'user',
            recipient: {
              name: 'lead',
              memberId: 'lead',
              runId: `${input.target.handleId}-run`,
              generation: '1',
            },
          },
        };
      },
      target(original) {
        const owner = teams.get(original.teamId)!;
        const connection = owner.connect('human');
        const project = (receipt: CommandReceipt | undefined) => {
          if (!receipt) return undefined;
          const intent = receipt.crossTeam;
          if (!intent) throw new Error('TEST missing private target receipt context');
          if (
            receipt.command.operation !== 'message.send' ||
            receipt.command.payload.text !== intent.request.text
          )
            throw new Error('TEST exact target receipt mismatch');
          return {
            commandId: receipt.commandId,
            messageId: receipt.effects.messageId,
            authorityFingerprint: intent.authorityFingerprint,
            phase: receipt.phase,
          };
        };
        return {
          ...(options.prepare ? { prepare: options.prepare } : {}),
          assertCaptured() {
            owner.withLaunchAuthority('human', 'read', () => {});
          },
          preflight() {
            owner.withLaunchAuthority('human', 'read', () => {});
          },
          assertOriginal() {
            owner.withLaunchAuthority('human', 'read', () => {});
          },
          lookup: (id) => project(connection.lookup(id)),
          receive(intent) {
            receives++;
            return project(owner.receiveCrossTeam('human', intent))!;
          },
        };
      },
    });
  const inbox = (name: string) => {
    try {
      return JSON.parse(
        readFileSync(join(root, 'teams', name, 'inboxes', 'lead.json'), 'utf8')
      ) as unknown[];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  };
  return {
    root,
    request,
    coordinator,
    inbox,
    outbox,
    teams: () => teams,
    restart: () => {
      teams = owners();
    },
    source: () => teams.get('alpha')!.crossTeamCommands('human'),
    counts: () => ({ captures, receives }),
  };
}

function preparationQueue() {
  const calls: { intent: CapturedCrossTeamIntent; assertOriginal(): void; release(): void }[] = [];
  const prepare = (intent: CapturedCrossTeamIntent, assertOriginal: () => void) => {
    const result = Promise.withResolvers<{ assertCurrent(): void }>();
    const settlement = Promise.withResolvers<{ confirmed: true } | { confirmed: false }>();
    calls.push({ intent: structuredClone(intent), assertOriginal,
      release() { result.resolve({ assertCurrent: assertOriginal }); settlement.resolve({ confirmed: true }); } });
    assertOriginal();
    return { result: result.promise, settlement: settlement.promise };
  };
  return { calls, prepare };
}

it('separate Cross-Team coordinators accept only the exact completed original winner', async () => {
  const preparation = preparationQueue(), f = fixture({ failOutbox: false, prepare: preparation.prepare });
  const request = { ...f.request, timestamp: '2026-01-01T00:00:00.000Z' };
  const first = f.coordinator().send(request.messageId, digest(request), request);
  const second = f.coordinator().send(request.messageId, digest(request), request);
  try {
    expect(preparation.calls).toHaveLength(2);
    expect(f.source().lookup(request.messageId)).toBeUndefined();
    preparation.calls[0]!.release();
    await expect(first).resolves.toMatchObject({ phase: 'completed', deduplicated: false });
    preparation.calls[1]!.release();
    await expect(second).resolves.toMatchObject({ phase: 'completed', deduplicated: true });
    expect(f.counts()).toEqual({ captures: 2, receives: 1 });
    expect(f.inbox('beta')).toHaveLength(1);
    expect(await f.outbox.read('alpha')).toHaveLength(1);
    expect(f.source().history()).toHaveLength(1);
    expect(() => preparation.calls[1]!.assertOriginal()).not.toThrow();
  } finally {
    preparation.calls.forEach(call => call.release());
    await Promise.allSettled([first, second]);
  }
});

it('a suspended Cross-Team candidate cannot adopt an unfinished winner; a later retry recovers without preparation or target replay', async () => {
  const preparation = preparationQueue(), f = fixture({ prepare: preparation.prepare });
  const request = { ...f.request, timestamp: '2026-01-01T00:00:00.000Z' };
  const first = f.coordinator().send(request.messageId, digest(request), request);
  const second = f.coordinator().send(request.messageId, digest(request), request);
  try {
    expect(preparation.calls).toHaveLength(2);
    const firstFailure = expect(first).rejects.toThrow('TEST source outbox');
    preparation.calls[0]!.release();
    await firstFailure;
    const original = f.source().lookup(request.messageId)!;
    expect(original.phase).toBe('prepared');
    const held = expect(second).rejects.toMatchObject({ code: 'hold' });
    preparation.calls[1]!.release();
    await held;
    expect(f.source().lookup(request.messageId)).toEqual(original);
    expect(f.coordinator().lookup(request.messageId)?.target?.phase).toBe('completed');
    await expect(f.coordinator().send(request.messageId, digest(request), request))
      .resolves.toMatchObject({ phase: 'completed' });
    expect(preparation.calls).toHaveLength(2);
    expect(f.counts()).toEqual({ captures: 2, receives: 1 });
    expect(f.inbox('beta')).toHaveLength(1);
    expect(await f.outbox.read('alpha')).toHaveLength(1);
    await expect(f.coordinator().send(request.messageId, digest(request), request))
      .resolves.toMatchObject({ phase: 'completed', deduplicated: true });
    expect(preparation.calls).toHaveLength(2);
    expect(f.counts()).toEqual({ captures: 2, receives: 1 });
  } finally {
    preparation.calls.forEach(call => call.release());
    await Promise.allSettled([first, second]);
  }
});

it.each(['conversation', 'timestamp'] as const)('a completed winner cannot replace a suspended candidate\'s generated %s', async field => {
  const preparation = preparationQueue();
  let conversations = 0;
  const f = fixture({ failOutbox: false, prepare: preparation.prepare,
    ...(field === 'conversation' ? { resolveConversation: () => ({ conversationId: 'TEST-generated-' + conversations++ }) } : {}) });
  const request = { ...f.request, ...(field === 'conversation' ? { timestamp: '2026-01-01T00:00:00.000Z' } : {}) };
  if (field === 'conversation') delete request.conversationId;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  const first = f.coordinator().send(request.messageId, digest(request), request);
  vi.setSystemTime(new Date('2026-01-01T00:00:00.001Z'));
  const second = f.coordinator().send(request.messageId, digest(request), request);
  try {
    expect(preparation.calls).toHaveLength(2);
    preparation.calls[0]!.release();
    await first;
    const winner = f.source().lookup(request.messageId)!;
    const held = expect(second).rejects.toMatchObject({ code: 'hold' });
    preparation.calls[1]!.release();
    await held;
    expect(f.source().lookup(request.messageId)).toEqual(winner);
    expect(f.coordinator().lookup(request.messageId)?.source).toEqual(winner);
    expect(f.inbox('beta')).toHaveLength(1);
    expect(await f.outbox.read('alpha')).toHaveLength(1);
    expect(f.counts()).toEqual({ captures: 2, receives: 1 });
    await expect(f.coordinator().send(request.messageId, digest(request), request))
      .resolves.toMatchObject({ phase: 'completed', conversationId: winner.intent.request.conversationId });
    expect(preparation.calls).toHaveLength(2);
    expect(f.counts()).toEqual({ captures: 2, receives: 1 });
  } finally {
    preparation.calls.forEach(call => call.release());
    await Promise.allSettled([first, second]);
  }
});

it('an orphan completed target cannot authorize a fresh source receipt or material preparation', async () => {
  const preparation = preparationQueue(), f = fixture({ prepare: preparation.prepare });
  const request = { ...f.request, timestamp: '2026-01-01T00:00:00.000Z' };
  const first = f.coordinator().send(request.messageId, digest(request), request);
  const failed = expect(first).rejects.toThrow('TEST source outbox');
  preparation.calls[0]!.release();
  await failed;
  const path = join(f.root, 'teams/alpha/.host-owner', teamCommandPath(request.messageId));
  rmSync(path);
  await expect(f.coordinator().send(request.messageId, digest(request), request))
    .rejects.toMatchObject({ code: 'hold' });
  expect(f.source().lookup(request.messageId)).toBeUndefined();
  expect(preparation.calls).toHaveLength(1);
  expect(f.inbox('beta')).toHaveLength(1);
  expect(await f.outbox.read('alpha')).toEqual([]);
  expect(f.counts().receives).toBe(1);
});

it.each(['receipt', 'owner-directory'] as const)(
  'captured source authority keeps observed physical %s loss sticky after exact restoration', async loss => {
    const f = fixture(), request = f.request;
    await expect(f.coordinator().send(request.messageId, digest(request), request)).rejects.toThrow('TEST source outbox');
    const saved = f.source().lookup(request.messageId)!;
    const capture = f.source().capture(request.messageId, digest(request), () => {
      throw new Error('TEST original intent must not be regenerated');
    });
    const directory = join(f.root, 'teams/alpha/.host-owner');
    const path = join(directory, teamCommandPath(request.messageId)), bytes = readFileSync(path);
    if (loss === 'receipt') rmSync(path);
    else renameSync(directory, directory + '-TEST-held');
    try { expect(() => capture.assertCurrent()).toThrow(); }
    finally {
      if (loss === 'receipt') writeFileSync(path, bytes);
      else renameSync(directory + '-TEST-held', directory);
    }
    expect(() => capture.assertCurrent()).toThrow();
    expect(() => capture.publish(() => {})).toThrow();
    expect(f.source().lookup(request.messageId)).toEqual(saved);
    expect(f.inbox('beta')).toHaveLength(1);
    expect(await f.outbox.read('alpha')).toEqual([]);
  }
);

it.each(['missing-readback', 'write-throws'] as const)(
  'source %s cannot qualify its own transition or release target effects', async failure => {
    const preparation = preparationQueue(), f = fixture({ failOutbox: false, prepare: preparation.prepare });
    const request = f.request, name = teamCommandPath(request.messageId);
    const directory = join(f.root, 'teams/alpha/.host-owner'), path = join(directory, name);
    const originalWrite = TeamOwnerStore.prototype.write;
    let written: Buffer | undefined, writes = 0;
    vi.spyOn(TeamOwnerStore.prototype, 'write').mockImplementation(function (this: TeamOwnerStore, relative, value) {
      originalWrite.call(this, relative, value);
      if (this.directory === directory && relative === name) {
        writes++;
        written = readFileSync(path);
        if (failure === 'missing-readback') rmSync(path);
        else throw new Error('TEST source write lost acknowledgement');
      }
    });
    const sent = f.coordinator().send(request.messageId, digest(request), request);
    const held = expect(sent).rejects.toThrow();
    preparation.calls[0]!.release();
    await held;
    expect(writes).toBe(1);
    expect(written).toBeDefined();
    if (failure === 'missing-readback') writeFileSync(path, written!);
    expect(() => preparation.calls[0]!.assertOriginal()).toThrow();
    expect(f.source().lookup(request.messageId)?.phase).toBe('prepared');
    expect(f.inbox('beta')).toEqual([]);
    expect(f.teams().get('beta')!.connect('human').pendingDeliveries()).toEqual([]);
    expect(await f.outbox.read('alpha')).toEqual([]);
    expect(f.counts().receives).toBe(0);
  }
);

describe('original source cross-Team command authority', () => {
  it.each(['conversationId', 'replyToConversationId'] as const)(
    'rejects NUL in %s before recording a cross-Team command or delivery',
    async (field) => {
      const f = fixture();
      const request = { ...f.request, [field]: 'TEST-thread\u0000id' };
      await expect(
        f.coordinator().send(request.messageId, digest(request), request)
      ).rejects.toMatchObject({ code: 'hold' });
      expect(f.source().lookup(request.messageId)).toBeUndefined();
      expect(f.inbox('beta')).toEqual([]);
      expect(f.teams().get('beta')!.connect('human').pendingDeliveries()).toEqual([]);
      expect(await f.outbox.read('alpha')).toEqual([]);
    }
  );

  it('persists original pair before a real target inbox effect and rejects changed target after missing source outbox', async () => {
    const f = fixture();
    await expect(
      f.coordinator().send('TEST-message', digest(f.request), f.request)
    ).rejects.toThrow('TEST source outbox');
    expect(f.inbox('beta')).toHaveLength(1);
    expect(await f.outbox.read('alpha')).toEqual([]);
    expect(f.source().lookup('TEST-message')?.intent.pair.target.teamId).toBe('beta');
    f.restart();
    const changed = { ...f.request, target: { handleId: 'gamma' } };
    await expect(f.coordinator().send('TEST-message', digest(changed), changed)).rejects.toThrow();
    expect(f.inbox('gamma')).toEqual([]);
    await expect(
      f.coordinator().send('TEST-message', digest(f.request), f.request)
    ).resolves.toMatchObject({ phase: 'completed' });
    expect(f.inbox('beta')).toHaveLength(1);
    expect(f.teams().get('beta')!.connect('human').pendingDeliveries()).toHaveLength(1);
    expect(await f.outbox.read('alpha')).toHaveLength(1);
  });

  it('rejects changed bytes under the original identity and keeps the original source intent inspectable', async () => {
    const f = fixture();
    await expect(
      f.coordinator().send('TEST-message', digest(f.request), f.request)
    ).rejects.toThrow();
    const changed = { ...f.request, text: 'TEST changed bytes' };
    await expect(f.coordinator().send('TEST-message', digest(changed), changed)).rejects.toThrow();
    expect(f.inbox('beta')).toHaveLength(1);
    const original = f.source().lookup('TEST-message');
    expect(original?.phase).toBe('prepared');
    expect(original?.intent.request.text).toBe(f.request.text);
  });

  it('does not require a new write grant to look up the original partial command', async () => {
    const f = fixture();
    await expect(
      f.coordinator().send('TEST-message', digest(f.request), f.request)
    ).rejects.toThrow();
    const path = join(f.root, 'teams', 'alpha', '.host-owner', 'state.json');
    const state: OwnerState = JSON.parse(readFileSync(path, 'utf8'));
    for (const grant of state.grants) {
      if (grant.principalId === 'human') {
        grant.permissions = ['read', 'admin'];
        grant.revision = (grant.revision ?? 1) + 1;
      }
    }
    writeFileSync(path, JSON.stringify(state, null, 2));
    const original = f.coordinator().lookup('TEST-message');
    expect(original?.source.intent.pair.target.teamId).toBe('beta');
    expect(original?.source.authorityRevision).toBe(1);
    await expect(
      f.coordinator().send('TEST-message', digest(f.request), f.request)
    ).rejects.toThrow();
    expect(await f.outbox.read('alpha')).toEqual([]);
  });
  it('keeps ordinary callers unable to forge or replay private cross-Team provenance', async () => {
    const f = fixture();
    await expect(
      f.coordinator().send('TEST-message', digest(f.request), f.request)
    ).rejects.toThrow();
    const original = f.source().lookup('TEST-message')!.intent;
    const target = f.teams().get('beta')!.connect('human');
    const receipt = target.lookup(original.targetCommandId)!;
    expect(receipt.crossTeam?.authorityFingerprint).toBe(original.authorityFingerprint);
    expect(receipt.command.operation).toBe('message.send');
    expect(() => target.execute(receipt.command)).toThrow('conflict');
    if (receipt.command.operation !== 'message.send') throw new Error('TEST wrong command');
    expect(receipt.command.payload.messageId).toBe(original.targetCommandId);
    expect(() =>
      target.execute({
        ...receipt.command,
        commandId: 'TEST-forged',
        payload: { ...receipt.command.payload, messageId: 'TEST-forged', crossTeam: original },
      } as never)
    ).toThrow();
    expect(f.inbox('beta')).toHaveLength(1);
    expect(f.inbox('beta')[0]).toMatchObject({
      from: 'alpha.user',
      source: 'cross_team',
      messageId: 'TEST-message',
    });
  });

  it('revokes pending native target admission when original source write authority is revoked', async () => {
    const f = fixture();
    await expect(
      f.coordinator().send('TEST-message', digest(f.request), f.request)
    ).rejects.toThrow();
    const target = f.teams().get('beta')!;
    const pending = target.connect('human').pendingDeliveries()[0]!;
    expect(target.authorizeDeliveryIntent(pending, 'admit')).toBe(true);
    const path = join(f.root, 'teams', 'alpha', '.host-owner', 'state.json');
    const state: OwnerState = JSON.parse(readFileSync(path, 'utf8'));
    for (const grant of state.grants)
      if (grant.principalId === 'human') {
        grant.permissions = ['read', 'admin'];
        grant.revision = (grant.revision ?? 1) + 1;
      }
    writeFileSync(path, JSON.stringify(state, null, 2));
    expect(target.authorizeDeliveryIntent(pending, 'admit')).toBe(false);
    expect(target.authorizeDeliveryIntent(pending, 'dispatch')).toBe(false);
    expect(f.inbox('beta')).toHaveLength(1);
  });
});
