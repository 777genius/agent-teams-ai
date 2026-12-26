// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ApplicationCommandRunner } from '@features/application-command-ledger';
import { afterEach, expect, it, vi } from 'vitest';

import { projectBackendResult } from '../../../src/features/agent-backend/main/adapters/output/projectBackendResult';
import { captureBackendPayload } from '../../../src/features/agent-backend/main/application/backendBinding';
import { BackendOwnerRouter } from '../../../src/features/agent-backend/main/application/BackendOwnerRouter';
import { requestWithLocalModelReadiness } from '../../../src/features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';
import { readinessOriginDigest } from '../../../src/features/agent-backend/main/infrastructure/CapturedReadinessOrigin';
import { CapturedRosterCommands } from '../../../src/features/agent-backend/main/infrastructure/CapturedRosterCommands';
import { FileHandleBindingStore } from '../../../src/features/agent-backend/main/infrastructure/FileHandleBindingStore';
import { InMemoryLedgerStore } from '../application-command-ledger/inMemoryLedgerStore';

import type { LiveRosterCaptureView } from '../../../packages/legacy-agent-host/dist/team/liveRosterMembership.js';
import type { BackendOperationRequest } from '../../../src/features/agent-backend/contracts';
import type { BackendOwnerBinding } from '../../../src/features/agent-backend/main/application/backendBinding';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';

const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0)) close();
});

function fixture(
  options: { failSettlement?: boolean; foreignCapture?: boolean; changedOwner?: boolean } = {}
) {
  const root = mkdtempSync(join(tmpdir(), 'TEST-roster-observer-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const owner: BackendOwnerBinding = {
    ownerId: 'TEST-owner',
    revision: '1',
    profileId: 'TEST-profile',
    protocolVersion: 1,
    buildId: 'TEST-build',
    storageRoot: root,
    nodeSha256: 'a'.repeat(64),
    hostEntrySha256: 'b'.repeat(64),
  };
  const scope = {
    projectId: 'TEST-project',
    workspaceId: 'TEST-workspace',
    teamId: 'TEST-team',
    runId: 'TEST-run',
    memberId: 'TEST-member',
    generation: 'TEST-generation',
  };
  const replacement: Extract<BackendOperationRequest, { operation: 'team.roster.replace' }> = {
    handle: { handleId: 'TEST-handle' },
    commandId: 'TEST-add',
    operation: 'team.roster.replace',
    payload: {
      expectedRevision: 'a'.repeat(64),
      members: [{ name: 'bob', providerId: 'opencode', model: 'test-local/TEST-model' }],
    },
  };
  const read: BackendOperationRequest = {
    handle: replacement.handle,
    commandId: 'TEST-read',
    operation: 'team.roster.read',
    payload: {},
  };
  const capture: LiveRosterCaptureView = {
    schemaVersion: 1,
    commandId: options.foreignCapture ? 'TEST-other-add' : replacement.commandId,
    teamId: scope.teamId,
    requestDigest: readinessOriginDigest({
      commandId: replacement.commandId,
      payload: replacement.payload,
    }),
    expectedRevision: replacement.payload.expectedRevision,
    launchId: scope.runId,
    sourceCaptureDigest: 'b'.repeat(64),
    captureDigest: 'c'.repeat(64),
    runtimeBinding: {
      backendId: owner.ownerId,
      teamId: scope.teamId,
      runId: scope.runId,
      memberId: 'TEST-bob',
      generation: 'TEST-next',
    },
    target: {
      memberId: 'TEST-bob',
      name: 'bob',
      provider: 'opencode',
      modelProviderId: 'test-local',
      modelId: 'TEST-model',
      workspace: root,
      optionsDigest: 'd'.repeat(64),
      configurationDigest: 'e'.repeat(64),
    },
  };
  const response = { ok: true as const, liveRosterCapture: capture };
  const rejected = {
    ok: false as const,
    code: 'hold' as const,
    outcome: 'rejected' as const,
    uncontinuedCapture: capture,
  };
  let selectedOwner = owner,
    settled = false,
    settlements = 0,
    continuations = 0;
  const router = new BackendOwnerRouter(new FileHandleBindingStore(join(root, 'bindings')));
  vi.spyOn(router, 'ownerBinding').mockImplementation(() => selectedOwner);
  const wire = vi
    .spyOn(router, 'request')
    .mockImplementation(async (_handle, command): Promise<JsonValue> => {
      if (command.method === 'team.roster.read')
        return { ok: true, value: { revision: 'a'.repeat(64), members: [], removedMembers: [] } };
      if (command.method === 'team.roster.replace' && command.commandId !== replacement.commandId)
        return { ok: true, value: { commandId: command.commandId, revision: 'f'.repeat(64) } };
      if (command.liveRoster?.phase === 'capture') {
        if (options.changedOwner) selectedOwner = { ...owner, revision: '2' };
        return captureBackendPayload(response);
      }
      if (command.liveRoster?.phase === 'read')
        return captureBackendPayload(settled ? rejected : response);
      if (command.liveRoster?.phase === 'settle') {
        expect(command.method).toBe('team.roster.lookup');
        expect(command.commandId).toBe(replacement.commandId);
        expect(command.payload).toEqual({ expected: replacement.payload });
        expect(command.liveRoster.captureDigest).toBe(capture.captureDigest);
        settlements++;
        if (options.failSettlement && settlements === 1)
          throw new Error('TEST settlement publication lost');
        settled = true;
        return captureBackendPayload(rejected);
      }
      if (command.liveRoster?.phase === 'continue') continuations++;
      throw new Error('TEST unexpected continuation');
    });
  const observe = vi.fn(async () => {
    throw new Error('TEST capture association failed');
  });
  const ledger = new InMemoryLedgerStore();
  let clock = 1_800_000_000_000;
  const runner = new ApplicationCommandRunner({
    ledger,
    hasher: { hashJson: readinessOriginDigest, hashString: readinessOriginDigest },
    clock: () => new Date((clock += 1_000)),
  });
  const commands = () => new CapturedRosterCommands(() => runner);
  const dispatch = async (request: BackendOperationRequest) => {
    const raw = await requestWithLocalModelReadiness(
      async () => router,
      request.handle,
      {
        commandId: request.commandId,
        method: request.operation,
        payload: captureBackendPayload(request.payload),
      },
      { owner, contextId: 'TEST-context', scope },
      { requestTimeoutMs: 1_000, rosterCommands: commands(), observeLiveRosterCapture: observe }
    );
    return projectBackendResult(request, raw);
  };
  return {
    replacement,
    read,
    commands,
    dispatch,
    observe,
    wire,
    continuations: () => continuations,
    phases: () =>
      wire.mock.calls.flatMap(([, command]) =>
        command.liveRoster && command.commandId === replacement.commandId
          ? [command.liveRoster.phase]
          : []
      ),
  };
}

it('settles the exact uncontinued capture when its Main association fails and releases the original ledger hold', async () => {
  const f = fixture();
  await expect(f.commands().invoke(f.replacement, undefined, f.dispatch)).resolves.toEqual({
    ok: false,
    code: 'hold',
    outcome: 'rejected',
  });
  await expect(f.commands().invoke(f.read, undefined, f.dispatch)).resolves.toMatchObject({
    ok: true,
  });
  await expect(
    f
      .commands()
      .invoke({ ...f.replacement, commandId: 'TEST-new-confirmed' }, undefined, f.dispatch)
  ).resolves.toMatchObject({ ok: true });
  expect(f.phases()).toEqual(['capture', 'settle']);
  expect(f.observe).toHaveBeenCalledOnce();
  expect(f.continuations()).toBe(0);
});

it('reconciles a lost settlement through exact lookup after Main reconstruction without capture or allocation', async () => {
  const f = fixture({ failSettlement: true });
  await expect(f.commands().invoke(f.replacement, undefined, f.dispatch)).rejects.toMatchObject({
    code: 'hold',
    outcome: 'unknown',
  });
  await expect(f.commands().invoke(f.read, undefined, f.dispatch)).resolves.toMatchObject({
    ok: true,
  });
  await expect(
    f.commands().invoke({ ...f.replacement, commandId: 'TEST-next-intent' }, undefined, f.dispatch)
  ).resolves.toMatchObject({ ok: true });
  expect(f.phases()).toEqual(['capture', 'settle', 'read', 'settle']);
  expect(f.observe).toHaveBeenCalledOnce();
  expect(f.continuations()).toBe(0);
});

it('keeps an unrelated capture unknown instead of settling it under the original command', async () => {
  const f = fixture({ foreignCapture: true });
  await expect(f.commands().invoke(f.replacement, undefined, f.dispatch)).rejects.toMatchObject({
    code: 'hold',
    outcome: 'unknown',
  });
  expect(f.phases()).toEqual(['capture']);
  expect(f.observe).not.toHaveBeenCalled();
  expect(f.continuations()).toBe(0);
});

it('retains the owner captured before the first reply and refuses its replacement before observing or settling', async () => {
  const f = fixture({ changedOwner: true });
  await expect(f.commands().invoke(f.replacement, undefined, f.dispatch)).rejects.toMatchObject({
    code: 'hold',
    outcome: 'unknown',
  });
  expect(f.phases()).toEqual(['capture']);
  expect(f.observe).not.toHaveBeenCalled();
  expect(f.continuations()).toBe(0);
});
