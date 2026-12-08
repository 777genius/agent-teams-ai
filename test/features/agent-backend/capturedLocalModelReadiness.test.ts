import { describe, expect, it, vi } from 'vitest';

import { requestWithLocalModelReadiness } from '@features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';

describe('captured local readiness roster lookup', () => {
  it('returns the original pending receipt without continuing or publishing a capture', async () => {
    const response = {
      ok: true,
      liveRosterPending: {
        commandId: 'TEST-command',
        requestDigest: 'b'.repeat(64),
        phase: 'captured',
        captureDigest: null,
      },
    };
    const request = vi.fn(async (..._args: unknown[]) => response);
    const observer = vi.fn(async () => undefined);
    const router = {
      ownerBinding: vi.fn(() => ({ ownerId: 'TEST-owner', revision: 'TEST-revision' })),
      request,
    };
    const command = {
      commandId: 'TEST-command',
      method: 'team.roster.lookup',
      payload: {
        expected: {
          expectedRevision: 'a'.repeat(64),
          members: [{ name: 'alice', providerId: 'opencode', model: 'fixture/model' }],
        },
      },
      guard: { isCurrent: () => true },
    };

    const result = await requestWithLocalModelReadiness(
      async () => router as never,
      { handleId: 'TEST-handle' },
      command as never,
      {
        owner: { ownerId: 'TEST-owner', revision: 'TEST-revision' },
        contextId: 'TEST-context',
        scope: {
          teamId: 'TEST-team',
          projectId: 'TEST-project',
          workspaceId: 'TEST-workspace',
        },
      } as never,
      { requestTimeoutMs: 1_000, observeLiveRosterCapture: observer }
    );

    expect(result).toEqual(response);
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]?.[1]).toMatchObject({
      method: 'team.roster.lookup',
      liveRoster: { phase: 'read' },
    });
    expect(observer).not.toHaveBeenCalled();
  });
});
