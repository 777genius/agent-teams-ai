// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createTeamLaunchSubmitResultSchema } from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';
import { afterEach, expect, it, vi } from 'vitest';

import { captureBackendPayload } from '../../../src/features/agent-backend/main/application/backendBinding';
import { BackendOwnerRouter } from '../../../src/features/agent-backend/main/application/BackendOwnerRouter';
import { captureCreatedTeamConversation } from '../../../src/features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';
import { CapturedTeamRegistry } from '../../../src/features/agent-backend/main/infrastructure/CapturedTeamRegistry';
import { FileHandleBindingStore } from '../../../src/features/agent-backend/main/infrastructure/FileHandleBindingStore';
import { HostClientError } from '../../../src/features/agent-backend/main/infrastructure/selectedHostProfile';

import type { BackendOwnerBinding } from '../../../src/features/agent-backend/main/application/backendBinding';
import type { CapturedHostClient } from '../../../src/features/agent-backend/main/infrastructure/CapturedHostClient';

const cleanups: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function fixture(
  mode:
    | 'retained'
    | 'capture-error'
    | 'lookup-expired'
    | 'capture-expired'
    | 'lookup-transport-error'
) {
  const root = mkdtempSync(join(tmpdir(), 'TEST-creation-lookup-budget-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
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
  const input = {
    preparationId: 'TEST-preparation',
    draft: {
      contextId: 'TEST-context',
      teamName: 'TEST-team',
      savedSettings: { cwd: root, providerId: 'opencode' as const },
      members: [],
    },
  };
  const retained = createTeamLaunchSubmitResultSchema.parse({
    creation: {
      commandId: 'TEST-create',
      phase: 'published',
      record: {
        contextId: input.draft.contextId,
        teamId: 'TEST-team',
        teamName: input.draft.teamName,
        members: [],
        binding: {
          schemaVersion: 1,
          handleId: 'TEST-handle',
          scope: {
            projectId: 'TEST-project',
            workspaceId: 'TEST-workspace',
            teamId: 'TEST-team',
            runId: 'TEST-run',
            memberId: 'TEST-member',
            generation: 'TEST-generation',
          },
        },
      },
    },
    partialCreated: true,
    launch: {
      launchId: 'TEST-launch',
      rosterRevision: 'TEST-roster',
      startedAtMs: null,
      observedAtMs: 1,
      status: 'pending',
      ready: 0,
      expected: 0,
      retryCapability: 'same-binding-no-allocation-only',
      members: [],
    },
  });
  let now = 0,
    lookups = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const remaining: number[] = [],
    captureError = new Error('TEST capture response lost');
  const request = vi.fn<CapturedHostClient['request']>(async (method, _payload, options) => {
    remaining.push(options?.remainingMs?.() ?? -1);
    if (method === 'team.creation.lookup') {
      lookups++;
      now += mode === 'lookup-expired' ? 1_000 : 100;
      if (mode === 'lookup-transport-error' && lookups > 1)
        throw new HostClientError('request-timeout', 'not-dispatched');
      return {
        ok: true,
        value: mode === 'retained' || lookups > 1 ? captureBackendPayload(retained) : null,
      };
    }
    if (method === 'team.creation.capture') {
      now += mode === 'capture-expired' ? 1_000 : 200;
      throw captureError;
    }
    throw new Error('TEST unexpected native phase');
  });
  const registry = new CapturedTeamRegistry({
    owner,
    client: { request },
    start: async () => {},
    available: () => true,
  });
  const register = vi.fn(async () => {}),
    creationCapture = vi.fn(async () => {});
  const conversation = captureCreatedTeamConversation({
    client: registry,
    owner,
    router: new BackendOwnerRouter(new FileHandleBindingStore(join(root, 'bindings'))),
    contextId: input.draft.contextId,
    guard: { isCurrent: () => true },
    requestTimeoutMs: 1_000,
    refreshSources: async () => {},
    register,
    creationCapture,
  });
  return {
    input,
    retained,
    request,
    remaining,
    register,
    creationCapture,
    conversation,
    captureError,
  };
}

it('uses one decreasing selected-client budget for both original Create receipt lookups', async () => {
  const f = fixture('capture-error');
  await expect(f.conversation.submit('TEST-create', f.input)).resolves.toEqual(f.retained);
  expect(f.request.mock.calls.map(([method]) => method)).toEqual([
    'team.creation.lookup',
    'team.creation.capture',
    'team.creation.lookup',
  ]);
  expect(f.remaining).toEqual([1_000, 900, 700]);
  expect(f.request.mock.calls[0][1]).toEqual(f.request.mock.calls[2][1]);
  expect(f.creationCapture).toHaveBeenCalledOnce();
  expect(f.register).toHaveBeenCalledExactlyOnceWith(f.retained.creation.record);
});

it('returns an original receipt found before the deadline without capturing or continuing again', async () => {
  const f = fixture('retained');
  await expect(f.conversation.submit('TEST-create', f.input)).resolves.toEqual(f.retained);
  expect(f.request.mock.calls.map(([method]) => method)).toEqual(['team.creation.lookup']);
  expect(f.remaining).toEqual([1_000]);
  expect(f.creationCapture).toHaveBeenCalledOnce();
});

it('does not start a capture after the first receipt lookup exhausts the original budget', async () => {
  const f = fixture('lookup-expired');
  await expect(f.conversation.submit('TEST-create', f.input)).rejects.toMatchObject({
    code: 'hold',
    outcome: 'unknown',
  });
  expect(f.request.mock.calls.map(([method]) => method)).toEqual(['team.creation.lookup']);
  expect(f.register).not.toHaveBeenCalled();
});

it('does not renew the recovery lookup deadline after an uncertain capture exhausts it', async () => {
  const f = fixture('capture-expired');
  await expect(f.conversation.submit('TEST-create', f.input)).rejects.toBe(f.captureError);
  expect(f.request.mock.calls.map(([method]) => method)).toEqual([
    'team.creation.lookup',
    'team.creation.capture',
  ]);
  expect(f.register).not.toHaveBeenCalled();
});

it('does not downgrade an uncertain capture when its recovery lookup was not dispatched', async () => {
  const f = fixture('lookup-transport-error');
  await expect(f.conversation.submit('TEST-create', f.input)).rejects.toBe(f.captureError);
  expect(f.request.mock.calls.map(([method]) => method)).toEqual([
    'team.creation.lookup',
    'team.creation.capture',
    'team.creation.lookup',
  ]);
  expect(f.register).not.toHaveBeenCalled();
});
