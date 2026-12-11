// @vitest-environment node
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { crossTeamTeamResourceRef } from '@agent-teams/legacy-agent-host/cross-team';
import { stableJson } from '@agent-teams/legacy-agent-host/team/command-proof';
import { toOpenCodeGatewayProviderId } from '@features/gateway-provider/main';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { capturedHostTeamReadsFixture } from '../../../../test/features/agent-backend/fixtures/capturedHostTeamReadsFixture';

import { GatewayRunMetadataStore } from './GatewayRunMetadataStore';
import { settleUncontinuedHostRoster } from './HostGatewayRosterSettlement';
import { createRosterCaptureObserver } from './HostGatewayTeamOwnership';

import type { LiveRosterCaptureView } from '@agent-teams/legacy-agent-host/team-host/readiness';
import type { HostTeamOperation } from '@features/agent-backend/main';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});
const digest = (value: unknown) => createHash('sha256').update(stableJson(value)).digest('hex');

function publishOpaqueCatalog(host: ReturnType<typeof capturedHostTeamReadsFixture>) {
  host.setSnapshot({
    state: 'ready',
    bindings: [...host.teams.values()].map(({ connection, definition }) => ({
      ...connection,
      teamResourceRef: crossTeamTeamResourceRef(connection.ownerResourceRef!, definition.scope),
    })),
  });
}

async function fixture() {
  const host = capturedHostTeamReadsFixture();
  cleanups.push(host.dispose);
  const team = host.addTeam({ name: 'sandbox', projectContextMode: 'per_project' });
  publishOpaqueCatalog(host);
  const source = { teamName: 'sandbox', memberName: 'bob', gatewayUsageRef: 'TEST-roster-source' };
  const provider = toOpenCodeGatewayProviderId(source),
    model = `${provider}/gpt-5`;
  const operation: HostTeamOperation = {
    ownerResourceRef: 'TEST-owner',
    contextId: host.scope.contextId,
    commandId: 'TEST-add-bob',
    method: 'team.roster.replace',
    handle: team.connection.handle,
    payload: {
      expectedRevision: team.human.readRoster().revision,
      members: [{ name: 'bob', providerId: 'opencode', model }],
    },
  };
  const metadata = new GatewayRunMetadataStore(join(host.root, 'gateway-runs.json'));
  const id = await metadata.snapshotHostLaunch({
    ...source,
    providerId: 'opencode',
    fundingSource: 'gettok',
    host: {
      ownerResourceRef: operation.ownerResourceRef,
      contextId: operation.contextId,
      commandId: operation.commandId,
      operation: 'launch',
      selectionFingerprint: 'TEST-selection',
      original: operation,
    },
  });
  await metadata.markHostDispatched([id]);
  const capture: LiveRosterCaptureView = {
    schemaVersion: 1,
    commandId: operation.commandId,
    teamId: team.binding.teamId,
    requestDigest: digest({ commandId: operation.commandId, payload: operation.payload }),
    expectedRevision: team.human.readRoster().revision,
    launchId: 'TEST-launch',
    sourceCaptureDigest: 'c'.repeat(64),
    captureDigest: 'd'.repeat(64),
    runtimeBinding: {
      backendId: 'TEST-backend',
      teamId: team.binding.teamId,
      runId: 'TEST-launch',
      memberId: 'bob',
      generation: 'one',
    },
    target: {
      memberId: 'bob',
      name: 'bob',
      provider: 'opencode',
      modelProviderId: provider,
      modelId: 'gpt-5',
      workspace: host.root,
      optionsDigest: 'e'.repeat(64),
      configurationDigest: 'f'.repeat(64),
    },
  };
  const readRows = () =>
    metadata.readHostOperation(
      operation.ownerResourceRef,
      operation.contextId,
      'launch',
      operation.commandId
    );
  return {
    host,
    team,
    source,
    model,
    operation,
    metadata,
    id,
    capture,
    readRows,
    deps: { captureHost: host.capture, metadata },
  };
}

describe('original uncontinued Host roster settlement', () => {
  it('settles a durable preparation whose first capture association was never published', async () => {
    const f = await fixture();
    expect(f.host.snapshot().bindings[0]!.teamResourceRef).not.toBe(f.capture.teamId);
    expect(
      await settleUncontinuedHostRoster(
        f.operation,
        { ok: false, code: 'hold', outcome: 'rejected', uncontinuedCapture: f.capture },
        await f.readRows(),
        f.deps
      )
    ).toBe(true);
    expect(await f.metadata.readPendingHostLaunches()).toEqual([]);
    expect((await f.readRows())[0].runs).toEqual([]);
  });
  it.each(['projectId', 'workspaceId', 'teamId', 'runId', 'memberId', 'generation'] as const)(
    'retains custody when the private native scope changes (%s)',
    async (field) => {
      const f = await fixture();
      f.team.definition.scope = { ...f.team.definition.scope, [field]: `TEST-other-${field}` };
      expect(
        await settleUncontinuedHostRoster(
          f.operation,
          { ok: false, code: 'hold', outcome: 'rejected', uncontinuedCapture: f.capture },
          await f.readRows(),
          f.deps
        )
      ).toBe(false);
      expect(await f.metadata.readPendingHostLaunches()).toHaveLength(1);
      expect(f.host.router.request).not.toHaveBeenCalled();
    }
  );
  it.each(['native-team', 'context', 'private-owner'] as const)(
    'retains custody without the original native authority (%s)',
    async (change) => {
      const f = await fixture(),
        capture = structuredClone(f.capture);
      if (change === 'native-team') {
        capture.teamId = 'TEST-foreign-native-team';
        capture.runtimeBinding!.teamId = capture.teamId;
      } else if (change === 'context') {
        f.team.definition.contextId = 'TEST-other-context';
      } else {
        const foreign = f.host.addTeam({ name: 'foreign', ownerResourceRef: 'TEST-foreign-owner' });
        f.team.definition.owner = foreign.definition.owner;
        publishOpaqueCatalog(f.host);
      }
      expect(
        await settleUncontinuedHostRoster(
          f.operation,
          { ok: false, code: 'hold', outcome: 'rejected', uncontinuedCapture: capture },
          await f.readRows(),
          f.deps
        )
      ).toBe(false);
      expect(await f.metadata.readPendingHostLaunches()).toHaveLength(1);
      expect(f.host.router.request).not.toHaveBeenCalled();
    }
  );
  it('retains custody when another child in the original family matches the same native team', async () => {
    const f = await fixture();
    const child = f.host.addTeam({
      name: 'ambiguous-child',
      projectContext: {
        logicalHandleId: f.team.connection.handle.handleId,
        projectPath: join(f.host.root, 'TEST-child'),
        workContextId: 'TEST-child-context',
      },
    });
    child.definition.scope = { ...child.definition.scope, teamId: f.capture.teamId };
    publishOpaqueCatalog(f.host);
    expect(
      await settleUncontinuedHostRoster(
        f.operation,
        { ok: false, code: 'hold', outcome: 'rejected', uncontinuedCapture: f.capture },
        await f.readRows(),
        f.deps
      )
    ).toBe(false);
    expect(await f.metadata.readPendingHostLaunches()).toHaveLength(1);
    expect(f.host.router.request).not.toHaveBeenCalled();
  });
  it.each(['context', 'catalog', 'authorization'] as const)(
    'retains custody when the captured read loses current authority (%s)',
    async (change) => {
      const f = await fixture(),
        reads = await f.host.capture();
      if (change === 'context') f.host.revokeContext();
      else if (change === 'authorization')
        vi.mocked(f.host.feature.authorizeHandle).mockReturnValue(false);
      else f.host.setSnapshot({ state: 'ready', bindings: [] });
      await expect(
        settleUncontinuedHostRoster(
          f.operation,
          { ok: false, code: 'hold', outcome: 'rejected', uncontinuedCapture: f.capture },
          await f.readRows(),
          { ...f.deps, captureHost: async () => reads }
        )
      ).rejects.toThrow(
        change === 'authorization' ? 'Host source binding revoked' : 'Host source context changed'
      );
      expect(await f.metadata.readPendingHostLaunches()).toHaveLength(1);
      expect(f.host.router.request).not.toHaveBeenCalled();
    }
  );
  it('fences a stale uncaptured snapshot when another exact binding was published meanwhile', async () => {
    const f = await fixture(),
      stale = await f.readRows();
    const concurrent = { ...f.capture.runtimeBinding!, generation: 'concurrent-capture' };
    await f.metadata.recordHostCapture(f.id, concurrent, f.team.connection.handle.handleId);
    await settleUncontinuedHostRoster(
      f.operation,
      { ok: false, code: 'hold', outcome: 'rejected', uncontinuedCapture: f.capture },
      stale,
      f.deps
    );
    expect(await f.metadata.readPendingHostLaunches()).toEqual([
      expect.objectContaining({ id: f.id, hostCapturedBinding: concurrent }),
    ]);
  });
  it.each(['unknown', 'command', 'payload', 'owner', 'provider', 'generation'] as const)(
    'retains custody without the exact original settlement proof (%s)',
    async (change) => {
      const f = await fixture(),
        capture = structuredClone(f.capture);
      if (change === 'command') capture.commandId = 'TEST-another-command';
      if (change === 'payload') capture.requestDigest = '0'.repeat(64);
      if (change === 'provider') capture.target.modelProviderId = 'gateway-other-0123456789ab';
      if (change === 'generation') {
        await f.metadata.recordHostCapture(
          f.id,
          f.capture.runtimeBinding!,
          f.team.connection.handle.handleId
        );
        capture.runtimeBinding!.generation = 'another';
      }
      const operation =
        change === 'owner' ? { ...f.operation, ownerResourceRef: 'TEST-other-owner' } : f.operation;
      await settleUncontinuedHostRoster(
        operation,
        {
          ok: false,
          code: 'hold',
          outcome: change === 'unknown' ? 'unknown' : 'rejected',
          uncontinuedCapture: capture,
        },
        await f.readRows(),
        f.deps
      );
      expect(await f.metadata.readPendingHostLaunches()).toHaveLength(1);
    }
  );
  it.each([true, false])(
    'records each project child and settles only the rejected child (association published=%s)',
    async (published) => {
      const f = await fixture();
      const children = ['one', 'two'].map((key) =>
        f.host.addTeam({
          name: `sandbox-${key}`,
          projectContext: {
            logicalHandleId: f.team.connection.handle.handleId,
            projectPath: join(f.host.root, key),
            workContextId: `TEST-${key}`,
          },
        })
      );
      publishOpaqueCatalog(f.host);
      const captures = children.map(
        (child, i): LiveRosterCaptureView => ({
          ...f.capture,
          commandId: `TEST-child-${i}`,
          teamId: child.binding.teamId,
          expectedRevision: child.human.readRoster().revision,
          runtimeBinding: {
            ...f.capture.runtimeBinding!,
            teamId: child.binding.teamId,
            memberId: `bob-${i}`,
          },
          target: { ...f.capture.target, memberId: `bob-${i}` },
        })
      );
      const observe = createRosterCaptureObserver(
        [{ name: 'bob', provider: 'opencode', model: f.model }],
        f.readRows,
        f.metadata,
        () => undefined
      );
      await observe(captures[0], children[0].connection.handle);
      if (published) await observe(captures[1], children[1].connection.handle);
      const before = await f.readRows();
      expect(before).toHaveLength(published ? 2 : 1);
      const projectDefinition = {
        logicalCommandId: f.operation.commandId,
        logicalHandleId: f.team.connection.handle.handleId,
        logicalTeamId: f.team.binding.teamId,
        logicalExpectedRevision: f.team.human.readRoster().revision,
        logicalRequestDigest: digest({
          commandId: f.operation.commandId,
          payload: f.operation.payload,
        }),
        selectionDigest: 'a'.repeat(64),
      };
      expect(
        await settleUncontinuedHostRoster(
          f.operation,
          {
            ok: false,
            code: 'hold',
            outcome: 'rejected',
            uncontinuedCapture: captures[1],
            projectDefinition: { ...projectDefinition, logicalCommandId: 'TEST-later-command' },
          },
          before,
          f.deps
        )
      ).toBe(false);
      expect(await f.metadata.readPendingHostLaunches()).toHaveLength(before.length);
      expect(
        await settleUncontinuedHostRoster(
          f.operation,
          {
            ok: false,
            code: 'hold',
            outcome: 'rejected',
            uncontinuedCapture: captures[1],
            projectDefinition,
          },
          await f.readRows(),
          f.deps
        )
      ).toBe(true);
      expect(await f.metadata.readPendingHostLaunches()).toEqual([
        expect.objectContaining({
          id: before[0].id,
          hostCapturedBinding: captures[0].runtimeBinding,
          gatewayUsageRef: f.source.gatewayUsageRef,
        }),
      ]);
      expect(await f.metadata.hasUnfinishedRuns(f.source.gatewayUsageRef)).toBe(true);
    }
  );
});
