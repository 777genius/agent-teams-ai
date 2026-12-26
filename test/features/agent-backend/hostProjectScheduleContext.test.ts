// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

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

  it('does not reinterpret another invalid request for an existing directory as a folder refusal', async () => {
    const f = fixture({ ok: false, code: 'invalid', outcome: 'rejected' });
    await expect(f.capture(resolve('.'))).rejects.toThrow(
      'Scheduled project admission is unavailable'
    );
  });

  it('preserves the folder refusal for a missing absolute path and a regular file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'TEST-schedule-folder-'));
    try {
      const file = join(root, 'not-a-directory');
      await writeFile(file, 'TEST');
      for (const target of [join(root, 'absent'), file]) {
        const f = fixture({ ok: false, code: 'invalid', outcome: 'rejected' });
        await expect(f.capture(target)).rejects.toThrow('project folder does not exist');
        expect(f.invoke).toHaveBeenCalledTimes(1);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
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
