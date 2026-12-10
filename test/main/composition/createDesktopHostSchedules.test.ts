// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { captureLegacyStoppedSource } from '@features/agent-backend/main';
import { createDesktopHostSchedules } from '@main/composition/createDesktopHostSchedules';
import { afterEach, expect, it, vi } from 'vitest';

import type { DesktopBackendFeature } from '@features/agent-backend/main';
import type { Schedule } from '@shared/types';
import type { IpcMainInvokeEvent } from 'electron';

const captured = vi.hoisted(() => ({
  root: '/TEST-not-configured',
  target: vi.fn(),
  family: vi.fn(),
}));
vi.mock('@main/utils/pathDecoder', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/main/utils/pathDecoder')>()),
  getTeamsBasePath: () => join(captured.root, 'teams'),
  getTasksBasePath: () => join(captured.root, 'tasks'),
  getAppDataPath: () => join(captured.root, 'app'),
}));
vi.mock('@features/agent-backend/main', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../../src/features/agent-backend/main')>();
  captured.family.mockImplementation(original.captureLegacyStoppedProjectFamily);
  return {
    ...original,
    captureHostScheduleTarget: captured.target,
    captureLegacyStoppedProjectFamily: captured.family,
  };
});
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.clearAllMocks();
});

function fixture() {
  captured.root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-imported-schedule-')));
  roots.push(captured.root);
  const teamName = 'TEST-original-family',
    sourcePath = join(captured.root, 'teams', teamName);
  mkdirSync(sourcePath, { recursive: true });
  const contextId = 'TEST-context';
  const source = captureLegacyStoppedSource(teamName, contextId, () => true);
  const target = {
    kind: 'host' as const,
    contextId,
    handleId: 'TEST-original-handle',
    ownerResourceRef: 'TEST-original-owner',
    teamResourceRef: 'TEST-original-team',
  };
  captured.target.mockResolvedValue(target);
  const receipt = {
    commandId: 'TEST-original-import',
    phase: 'published',
    source: { sourceId: source.sourceId, snapshotDigest: 'a'.repeat(64) },
    record: { contextId, teamName, binding: { handleId: target.handleId } },
  };
  const list = vi.fn(async () => [receipt]);
  const feature = {
    captureStoppedImport: vi.fn(async () => ({ client: { list } })),
  } as unknown as DesktopBackendFeature;
  let selectedContext = contextId;
  const scope = {
    feature,
    selected: true,
    captureSelection: () => ({ contextId, isCurrent: () => selectedContext === contextId }),
    captureSender: () => selectedContext,
  };
  const host = createDesktopHostSchedules(() => scope);
  const schedule: Schedule = {
    id: 'TEST-original-schedule',
    teamName,
    executionMode: 'team',
    cronExpression: '0 9 * * 1-5',
    timezone: 'UTC',
    status: 'active',
    warmUpMinutes: 0,
    maxConsecutiveFailures: 3,
    consecutiveFailures: 0,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
    launchConfig: { cwd: '/TEST/original-project', prompt: 'TEST original task' },
  };
  const capture = () => host.capture({} as IpcMainInvokeEvent, teamName, schedule);
  return {
    host,
    capture,
    feature,
    list,
    receipt,
    scope,
    schedule,
    target,
    source,
    sourcePath,
    replaceSource() {
      renameSync(sourcePath, `${sourcePath}-retired`);
      mkdirSync(sourcePath);
    },
    changeContext() {
      selectedContext = 'TEST-other-context';
    },
  };
}

it('explicit Update captures the original full schedule and existing published import without publishing or choosing another team', async () => {
  const f = fixture(),
    expected = structuredClone(f.schedule);
  f.list.mockImplementation(async () => {
    f.schedule.label = 'TEST caller mutation after capture';
    return [f.receipt];
  });
  const admission = await f.capture();
  expect(admission).toMatchObject({ target: f.target, stoppedImport: { original: expected } });
  expect(admission?.stoppedImport?.original).not.toBe(f.schedule);
  expect(admission?.isCurrent()).toBe(true);
  expect(captured.target).toHaveBeenCalledExactlyOnceWith(
    f.feature,
    'TEST-context',
    'host-team:TEST-original-handle',
    expect.objectContaining({ isCurrent: expect.any(Function) })
  );
});

it('a replacement source directory with the same legacy name cannot adopt its predecessor import', async () => {
  const f = fixture();
  f.replaceSource();
  await expect(f.capture()).rejects.toThrow('Original stopped import');
  expect(captured.target).not.toHaveBeenCalled();
});

it('source replacement during the original receipt await refuses before Host target capture', async () => {
  const f = fixture();
  f.list.mockImplementation(async () => {
    f.replaceSource();
    return [f.receipt];
  });
  await expect(f.capture()).rejects.toThrow('Original stopped import');
  expect(captured.target).not.toHaveBeenCalled();
});

it('a legacy schedule without its original source cannot adopt a same-name historical receipt', async () => {
  const f = fixture();
  rmSync(f.sourcePath, { recursive: true });
  await expect(f.capture()).rejects.toThrow('Original stopped source');
  expect(f.list).not.toHaveBeenCalled();
  expect(captured.target).not.toHaveBeenCalled();
});

it('held or ambiguous original imports do not acquire a different target', async () => {
  const f = fixture();
  f.list.mockResolvedValue([{ ...f.receipt, phase: 'held' }]);
  await expect(f.capture()).rejects.toThrow('Original stopped import');
  f.list.mockResolvedValue([f.receipt, { ...f.receipt, commandId: 'TEST-other-import' }]);
  await expect(f.capture()).rejects.toThrow('Original stopped import');
  expect(captured.target).not.toHaveBeenCalled();
});

it('the original foreground is required again after target discovery', async () => {
  const f = fixture();
  captured.target.mockImplementationOnce(async () => {
    f.changeContext();
    return f.target;
  });
  await expect(f.capture()).rejects.toThrow('Captured Host schedule context changed');
});

it('an original single-team import cannot silently replace a later captured source family on Update', async () => {
  const f = fixture();
  captured.family.mockResolvedValueOnce({
    entries: [
      {
        source: f.source,
        workContextId: 'TEST-retained-context',
        projectPath: '/TEST/original-project',
      },
    ],
    isCurrent: () => true,
  });
  await expect(f.capture()).rejects.toThrow(
    'Original single-team import cannot replace this project family'
  );
  expect(captured.target).not.toHaveBeenCalled();
});
