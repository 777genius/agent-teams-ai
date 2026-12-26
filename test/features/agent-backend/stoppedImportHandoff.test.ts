// @vitest-environment node
import { importRequestSchema } from '@agent-teams/legacy-agent-host/stopped-team-import';
import { describe, expect, it, vi } from 'vitest';

import {
  STOPPED_TEAM_IMPORT_CHANNEL,
  STOPPED_TEAM_IMPORT_ROUTE,
} from '../../../src/features/agent-backend/contracts/stoppedImport';
import { importStoppedLegacyTeam } from '../../../src/features/agent-backend/main/application/importStoppedLegacyTeam';
import { createAgentBackendBridge } from '../../../src/features/agent-backend/preload/createAgentBackendBridge';
import { createAgentBackendHttpClient } from '../../../src/features/agent-backend/renderer/adapters/http/createAgentBackendHttpClient';

import type {
  DesktopBackendFeature,
  LegacyStoppedSourceOwners,
} from '../../../src/features/agent-backend/main';
const prepared = vi.hoisted(() => vi.fn());
vi.mock(
  '../../../src/features/agent-backend/main/infrastructure/stopped-import/prepareStoppedLegacyImport',
  () => ({ prepareStoppedLegacyImport: prepared })
);
const receipt = {
  commandId: 'TEST-original',
  phase: 'published' as 'published' | 'held',
  source: { sourceId: 'TEST-source', snapshotDigest: 'a'.repeat(64) },
  record: {
    teamId: 'TEST-parent-id',
    contextId: 'TEST-context',
    teamName: 'TEST-team',
    binding: { handleId: 'TEST-handle' },
  },
};
type HandoffReceipt = typeof receipt & {
  family?: {
    source: typeof receipt.source & { sourceTeamName?: string };
    record: typeof receipt.record & {
      projectContext: {
        logicalTeamId: string;
        logicalHandleId: string;
        workContextId: string;
        projectPath: string;
      };
    };
  }[];
};
function fixture() {
  prepared.mockReset();
  prepared.mockResolvedValue({
    contextId: 'TEST-context',
    sourceId: 'TEST-source',
    snapshotDigest: 'a'.repeat(64),
    teamName: 'TEST-team',
  });
  const client = {
    list: vi.fn(async () => [] as HandoffReceipt[]),
    lookup: vi.fn(async () => null as HandoffReceipt | null),
    publish: vi.fn<
      (commandId: string, request: unknown, guard: unknown) => Promise<typeof receipt>
    >(async () => receipt),
    retry: vi.fn<(commandId: string, request: unknown, guard: unknown) => Promise<HandoffReceipt>>(
      async () => receipt
    ),
  };
  const registerPublished = vi.fn(async (_record: unknown) => {});
  const captureStoppedImport = vi.fn(async () => ({ client, authority: {}, registerPublished }));
  const source = {
    sourceOwnerId: 'TEST-legacy',
    sourceId: 'TEST-source',
    contextId: 'TEST-context',
    teamName: 'TEST-team',
    roots: [],
    isCurrent: () => true,
  };
  const captureSource = vi.fn(() => source);
  const options = {
    feature: { captureStoppedImport } as unknown as DesktopBackendFeature,
    contextId: 'TEST-context',
    guard: { isCurrent: () => true },
    owners: {} as LegacyStoppedSourceOwners,
    captureSource,
    request: { teamName: 'TEST-team', action: 'prepare' },
  };
  return { options, client, registerPublished, captureStoppedImport, captureSource, source };
}
describe('existing stopped action detached Host handoff', () => {
  it('rejects all private selectors before source access; configuration remains unchanged', async () => {
    const f = fixture();
    expect(
      await importStoppedLegacyTeam({
        ...f.options,
        request: { ...f.options.request, path: '/TEST/forbidden' },
      })
    ).toMatchObject({ ok: false, reason: 'invalid', outcome: 'not-dispatched' });
    expect(f.captureSource).not.toHaveBeenCalled();
    expect(f.captureStoppedImport).not.toHaveBeenCalled();
  });
  it('published original survives missing source and registers only the canonical saved configuration', async () => {
    const f = fixture();
    f.captureSource.mockImplementation(() => {
      throw Object.assign(new Error('TEST-gone'), { code: 'ENOENT' });
    });
    f.client.list.mockResolvedValue([receipt]);
    expect(await importStoppedLegacyTeam(f.options)).toEqual({
      ok: true,
      selection: 'host-team:TEST-handle',
    });
    expect(prepared).not.toHaveBeenCalled();
    expect(f.client.publish).not.toHaveBeenCalled();
    expect(f.registerPublished).toHaveBeenCalledWith(receipt.record);
  });
  it('source replacement and held originals refuse prepare; retry uses the immutable original map', async () => {
    const f = fixture();
    f.client.list.mockResolvedValue([{ ...receipt, phase: 'held' }]);
    expect(await importStoppedLegacyTeam(f.options)).toMatchObject({ ok: false, reason: 'held' });
    expect(prepared).not.toHaveBeenCalled();
    expect(
      await importStoppedLegacyTeam({
        ...f.options,
        request: { teamName: 'TEST-team', action: 'retry' },
      })
    ).toMatchObject({ ok: true });
    expect(f.client.retry).toHaveBeenCalledWith(
      'TEST-original',
      { contextId: 'TEST-context', teamName: 'TEST-team', ...receipt.source },
      f.options.guard
    );
    f.source.sourceId = 'TEST-replacement';
    expect(await importStoppedLegacyTeam(f.options)).toMatchObject({ ok: false, reason: 'held' });
  });
  it('names the Host import record before publication and refuses without dispatch when the note fails', async () => {
    const f = fixture();
    f.captureStoppedImport.mockResolvedValue({
      client: f.client,
      authority: { root: '/TEST/host-store' },
      registerPublished: f.registerPublished,
    } as never);
    const order: string[] = [];
    const noteHostImport = vi.fn((commandId: string, root: string) => {
      order.push(`note:${commandId}:${root}`);
      return Promise.resolve();
    });
    f.client.publish.mockImplementation((commandId) => {
      order.push(`publish:${commandId}`);
      return Promise.resolve(receipt);
    });
    expect(await importStoppedLegacyTeam({ ...f.options, noteHostImport })).toMatchObject({
      ok: true,
    });
    const commandId = f.client.publish.mock.calls[0]?.[0];
    expect(order).toEqual([`note:${commandId}:/TEST/host-store`, `publish:${commandId}`]);
    // An earlier import found by name has its own command; that record is named too.
    f.client.list.mockResolvedValue([{ ...receipt, phase: 'held' }]);
    await importStoppedLegacyTeam({
      ...f.options,
      noteHostImport,
      request: { teamName: 'TEST-team', action: 'retry' },
    });
    expect(noteHostImport).toHaveBeenLastCalledWith('TEST-original', '/TEST/host-store');
    f.client.list.mockResolvedValue([]);
    f.client.publish.mockClear();
    noteHostImport.mockRejectedValueOnce(new Error('TEST-disk-full'));
    expect(await importStoppedLegacyTeam({ ...f.options, noteHostImport })).toMatchObject({
      ok: false,
      outcome: 'not-dispatched',
    });
    expect(f.client.publish).not.toHaveBeenCalled();
  });
  it('uncertain publication queries the original command and retains UNKNOWN on absence without retry', async () => {
    const f = fixture();
    f.client.publish.mockRejectedValue(new Error('TEST-lost-ACK'));
    expect(await importStoppedLegacyTeam(f.options)).toMatchObject({
      ok: false,
      reason: 'unknown',
      outcome: 'unknown',
    });
    const commandId = f.client.publish.mock.calls[0]![0];
    expect(f.client.lookup).toHaveBeenLastCalledWith(commandId, 'TEST-context', f.options.guard);
    expect(f.client.retry).not.toHaveBeenCalled();
    expect(f.registerPublished).not.toHaveBeenCalled();
    await importStoppedLegacyTeam({
      ...f.options,
      request: { teamName: 'TEST-team', action: 'lookup' },
    });
    expect(f.client.publish).toHaveBeenCalledTimes(1);
  });
  it('family retry keeps exact ordered retained references after the source is gone', async () => {
    const f = fixture();
    const family: HandoffReceipt = {
      ...receipt,
      family: [0, 1].map((index) => ({
        source: {
          sourceId: `TEST-copy-${index}`,
          snapshotDigest: String(index + 1).repeat(64),
          sourceTeamName: `TEST-original-copy-${index}`,
        },
        record: {
          ...receipt.record,
          teamId: `TEST-child-${index}`,
          teamName: `TEST-copy-${index}`,
          binding: { handleId: `TEST-child-handle-${index}` },
          projectContext: {
            logicalTeamId: receipt.record.teamId,
            logicalHandleId: receipt.record.binding.handleId,
            workContextId: `TEST-work-context-${index}`,
            projectPath: `/TEST/project-${index}`,
          },
        },
      })),
    };
    f.captureSource.mockImplementation(() => {
      throw Object.assign(new Error('TEST-source-gone'), { code: 'ENOENT' });
    });
    f.client.list.mockResolvedValue([{ ...family, phase: 'held' }]);
    f.client.retry.mockImplementation(async (_commandId, request) => {
      importRequestSchema.parse(request);
      return family;
    });
    const captureFamily = vi.fn();
    expect(
      await importStoppedLegacyTeam({
        ...f.options,
        captureFamily,
        request: { teamName: receipt.record.teamName, action: 'retry' },
      })
    ).toEqual({
      ok: true,
      selection: 'host-team:TEST-handle',
    });
    expect(f.client.retry).toHaveBeenCalledExactlyOnceWith(
      receipt.commandId,
      {
        contextId: receipt.record.contextId,
        ...receipt.source,
        teamName: receipt.record.teamName,
        family: family.family!.map((child) => ({
          sourceId: child.source.sourceId,
          snapshotDigest: child.source.snapshotDigest,
          teamName: child.record.teamName,
          workContextId: child.record.projectContext.workContextId,
          projectPath: child.record.projectContext.projectPath,
        })),
      },
      f.options.guard
    );
    expect(captureFamily).not.toHaveBeenCalled();
    expect(prepared).not.toHaveBeenCalled();
    expect(f.registerPublished.mock.calls.map((call) => call[0])).toEqual([
      receipt.record,
      ...family.family!.map((child) => child.record),
    ]);
  });
  it('family retry refuses a retained child of a different logical owner before any RPC or registration', async () => {
    const f = fixture();
    f.client.list.mockResolvedValue([
      {
        ...receipt,
        phase: 'held',
        family: [
          {
            source: { sourceId: 'TEST-child-source', snapshotDigest: 'b'.repeat(64) },
            record: {
              ...receipt.record,
              teamId: 'TEST-child',
              teamName: 'TEST-child',
              projectContext: {
                logicalTeamId: 'TEST-other-parent',
                logicalHandleId: 'TEST-other-handle',
                workContextId: 'TEST-original-context',
                projectPath: '/TEST/original-project',
              },
            },
          },
        ],
      },
    ]);
    expect(
      await importStoppedLegacyTeam({
        ...f.options,
        request: { teamName: receipt.record.teamName, action: 'retry' },
      })
    ).toMatchObject({ ok: false, outcome: 'not-dispatched' });
    expect(f.client.retry).not.toHaveBeenCalled();
    expect(f.registerPublished).not.toHaveBeenCalled();
  });
  it('IPC and HTTP bridges carry the same finite action and never retry', async () => {
    const request = { teamName: 'TEST-team', action: 'lookup' as const },
      result = { ok: false as const, reason: 'unknown' as const, outcome: 'unknown' as const };
    const invoke = vi.fn(async () => result),
      post = vi.fn(async () => result);
    const ipc = createAgentBackendBridge({ invoke: vi.fn() } as never, undefined, { invoke });
    const http = createAgentBackendHttpClient(vi.fn(), vi.fn(), undefined, post);
    expect(await ipc.stoppedImport!(request)).toEqual(result);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(STOPPED_TEAM_IMPORT_CHANNEL, request);
    expect(await http.stoppedImport!(request)).toEqual(result);
    expect(post).toHaveBeenCalledExactlyOnceWith(STOPPED_TEAM_IMPORT_ROUTE, request);
  });
});
