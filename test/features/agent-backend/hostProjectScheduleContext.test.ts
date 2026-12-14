// @vitest-environment node
import { resolve } from 'node:path';

import { captureHostProjectScheduleContext } from '@features/agent-backend/main';
import { describe, expect, it, vi } from 'vitest';

import type { BackendOperationResult } from '../../../src/features/agent-backend/contracts/operations';
import type { CapturedHostScheduleTarget } from '../../../src/features/agent-backend/main/application/captureHostScheduleTarget';
import type { DesktopBackendFeature } from '@features/agent-backend/main';

function fixture(result: BackendOperationResult) {
  const invoke = vi.fn(async () => result);
  const isCurrent = vi.fn(() => true);
  const logical = {
    target: {
      kind: 'host',
      contextId: 'TEST-context',
      handleId: 'TEST-handle',
      ownerResourceRef: 'TEST-owner',
      teamResourceRef: 'TEST-team',
    },
    invoke,
    isCurrent,
    prepareModels: vi.fn(),
  } satisfies CapturedHostScheduleTarget;
  const feature = {} as DesktopBackendFeature;
  return {
    invoke,
    isCurrent,
    capture: (projectPath: string) =>
      captureHostProjectScheduleContext({ feature, logical, projectPath }),
  };
}

describe('captured scheduled project folder refusal', () => {
  it('preserves the absolute-folder refusal only after the original Host rejects a relative path', async () => {
    const f = fixture({ ok: false, code: 'invalid', outcome: 'rejected' });
    await expect(f.capture('project-a')).rejects.toThrow('absolute folder');
    expect(f.invoke).toHaveBeenCalledExactlyOnceWith({
      operation: 'team.project-context.read',
      commandId: expect.any(String),
      payload: { projectPath: 'project-a', scheduleAdmission: true },
    });
  });

  it('does not reinterpret an invalid absolute path as a relative-path refusal', async () => {
    const f = fixture({ ok: false, code: 'invalid', outcome: 'rejected' });
    await expect(f.capture(resolve('TEST-project'))).rejects.toThrow(
      'Scheduled project admission is unavailable'
    );
  });

  it.each([
    { code: 'hold', outcome: 'unknown' },
    { code: 'forbidden', outcome: 'rejected' },
    { code: 'invalid', outcome: 'not-dispatched' },
  ] as const)('preserves an unrelated refusal: $code/$outcome', async (refusal) => {
    const f = fixture({ ok: false, ...refusal });
    await expect(f.capture('project-a')).rejects.toThrow(
      'Scheduled project admission is unavailable'
    );
  });

  it('does not impose per-project folder validation on a shared team', async () => {
    const f = fixture({
      ok: true,
      value: {
        kind: 'team-project-context',
        histories: [],
        view: { mode: 'shared', state: 'ready', executionTeamName: 'host-team:TEST-handle' },
      },
    });
    await expect(f.capture('project-a')).resolves.toBeUndefined();
    expect(f.invoke).toHaveBeenCalledTimes(1);
  });

  it('does not publish a folder diagnostic after original authority is lost', async () => {
    const f = fixture({ ok: false, code: 'invalid', outcome: 'rejected' });
    f.isCurrent.mockReturnValueOnce(true).mockReturnValueOnce(false);
    await expect(f.capture('project-a')).rejects.toThrow(
      'Original scheduled project owner is unavailable'
    );
  });
});
