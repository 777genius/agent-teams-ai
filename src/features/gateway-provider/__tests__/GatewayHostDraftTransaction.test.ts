// @vitest-environment node
import { join } from 'node:path';

import { CapturedRosterCommands } from '@features/agent-backend/main/infrastructure/CapturedRosterCommands';
import { ApplicationCommandRunner } from '@features/application-command-ledger';
import { NodeApplicationCommandHasher } from '@features/application-command-ledger/main';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { capturedHostTeamReadsFixture } from '../../../../test/features/agent-backend/fixtures/capturedHostTeamReadsFixture';
import { InMemoryLedgerStore } from '../../../../test/features/application-command-ledger/inMemoryLedgerStore';
import { createGatewaySavedModelReader } from '../../../main/services/gateway/GatewayDraftOwnershipReaders';
import {
  createGatewayDraftMembershipReader,
  createHostGatewayTeamOwnership,
} from '../../../main/services/gateway/HostGatewayTeamOwnership';
import { GatewayCredentialStore } from '../main/adapters/output/GatewayCredentialStore';
import { GatewayProviderService } from '../main/application/GatewayProviderService';
import { JsonGatewayProviderStore } from '../main/infrastructure/JsonGatewayProviderStore';

import type { GatewayMemberBindingDto } from '../contracts';
import type { BackendRosterReplacement } from '@features/agent-backend/contracts/roster';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

async function fixture(
  memberName: 'team-lead' | 'alice',
  rosterCommands?: CapturedRosterCommands,
  /** Creation binds under the authored name before its Host selection exists. */
  authoredSelection?: string
) {
  const host = capturedHostTeamReadsFixture(rosterCommands);
  cleanup.push(host.dispose);
  const team = host.addTeam({
    name: 'sandbox',
    savedSettings: {
      cwd: host.root,
      providerId: 'opencode',
      model: 'ordinary/lead',
      syncModelsWithLead: false,
    },
    members: [
      { memberId: 'lead', name: 'team-lead', role: 'lead' },
      {
        memberId: 'alice',
        name: 'alice',
        role: 'member',
        settings: { providerId: 'opencode', model: 'ordinary/member' },
      },
    ],
  });
  let captureHost = host.capture;
  const ownership = createHostGatewayTeamOwnership(
    () => captureHost(),
    async () => false
  );
  const selected = await ownership.resolveTeamName(team.key);
  const legacyModel = vi.fn(async (): Promise<{ saved: boolean; model?: string }> => {
    // A Host team has no legacy roster; production reports that as unsaved.
    if (authoredSelection) return { saved: false };
    throw new Error('A Host-owned transaction must never read a legacy roster.');
  });
  const getMemberModel = createGatewaySavedModelReader(ownership, legacyModel);
  let sequence = 0;
  const secrets = new Map<string, string>();
  const vault = {
    async save(input: { value: string }) {
      const id = `TEST-key-${++sequence}`;
      secrets.set(id, input.value);
      return {
        id,
        name: id,
        envVarName: 'TEST_GATEWAY_KEY',
        maskedValue: '***',
        scope: 'user' as const,
        createdAt: '2026-12-09T00:00:00.000Z',
      };
    },
    async readValueById(id: string) {
      return secrets.get(id) ?? null;
    },
    async delete(id: string) {
      secrets.delete(id);
    },
  };
  const credentials = new GatewayCredentialStore(vault, vault);
  const storePath = join(host.root, 'gateway.json');
  const create = () => {
    const store = new JsonGatewayProviderStore(storePath);
    return {
      store,
      service: new GatewayProviderService({
        store,
        credentials,
        clock: { now: () => new Date('2026-12-09T00:00:00.000Z') },
        validateManagedBinding: async () => undefined,
        drafts: {
          isMemberSaved: createGatewayDraftMembershipReader(ownership, async () => false),
          getMemberModel,
          hasSourceHistory: async () => false,
          configurationOperation: async (_team, operation) => operation(),
        },
      }),
    };
  };
  const current = create();
  const profile = await current.service.saveProfile({
    displayName: 'GetTok',
    baseUrl: 'https://gettok.example',
  });
  const bind = (
    service: GatewayProviderService,
    id: string,
    previous: GatewayMemberBindingDto | null,
    owner: string,
    ownershipSelection = selected.ownershipSelection
  ) =>
    service.bindMember(
      {
        teamName: 'sandbox',
        memberName,
        profileId: profile.id,
        apiKey: `TEST-secret-${id}`,
      },
      owner,
      {
        kind: 'gettok',
        accountId: '1',
        grantId: 'TEST-grant',
        bindingId: `TEST-binding-${id}`,
        keyId: `TEST-remote-key-${id}`,
        revision: 1,
        runtimeId: 'opencode',
        modelId: `model-${id}`,
      },
      previous,
      selected.assertCurrent,
      profile.baseUrl,
      ownershipSelection
    );
  let rosterSequence = 0;
  const persistModel = (model: string, removeMember = false) => {
    const saved = team.human.readRoster();
    return team.human.replaceRoster({
      commandId: `TEST-roster-${++rosterSequence}`,
      expectedRevision: saved.revision,
      savedSettings: {
        ...saved.savedSettings,
        cwd: saved.savedSettings!.cwd,
        ...(memberName === 'team-lead' ? { model } : {}),
      },
      members: removeMember
        ? []
        : saved.members
            .filter((member) => member.role !== 'lead')
            .map((member) => ({
              ...member.settings,
              name: member.name,
              ...(member.name === memberName ? { model } : {}),
            })),
    });
  };
  const original = await bind(
    current.service,
    'a',
    null,
    `${process.pid}-TEST-initial`,
    authoredSelection
  );
  persistModel(original.managedModelRoute!);
  await current.service.reconcileGatewayDraftBindings(
    'sandbox',
    [memberName],
    undefined,
    selected.assertCurrent,
    selected.ownershipSelection
  );
  const savedA = (await current.service.listBindings('sandbox'))[0];
  expect(savedA.managedSaved).toBe(true);
  return {
    ...current,
    host,
    team,
    selected,
    getMemberModel,
    legacyModel,
    secrets,
    create,
    bind,
    persistModel,
    savedA,
    memberName,
    selectHostReads: (capture: typeof host.capture) => {
      captureHost = capture;
    },
  };
}

describe('Host saved roster and Gateway funding transaction', () => {
  it('resolves managed preparation inside the original roster fence and keeps ordinary reads fenced', async () => {
    const runner = new ApplicationCommandRunner({
      ledger: new InMemoryLedgerStore(),
      hasher: new NodeApplicationCommandHasher(),
    });
    const commands = new CapturedRosterCommands(() => runner);
    const entered = vi.spyOn(commands, 'invoke');
    const f = await fixture('alice', commands);
    const candidate = await f.bind(f.service, 'b', f.savedA, `${process.pid}-TEST-editor`);
    expect(candidate.managedDraftChange).toBe('replacement');
    const initial = f.team.human.readRoster();
    const payload: BackendRosterReplacement = {
      expectedRevision: initial.revision,
      savedSettings: initial.savedSettings,
      members: [{ name: 'alice', providerId: 'opencode', model: candidate.managedModelRoute }],
    };
    entered.mockClear();
    const commandId = 'TEST-original-managed-replacement';
    const result = await commands.invoke(
      { handle: f.team.connection.handle, commandId, operation: 'team.roster.replace', payload },
      undefined,
      async (original) => {
        expect(original.operation).toBe('team.roster.replace');
        // Exercise reconciliation, retained-source validation and ordinary funding
        // validation while the original command still owns the same roster fence.
        for (const selection of [
          { model: 'model-b', route: candidate.managedModelRoute, source: candidate, key: 'b' },
          { model: 'model-a', route: f.savedA.managedModelRoute, source: f.savedA, key: 'a' },
          { model: 'model-a', route: undefined, source: f.savedA, key: 'a' },
        ]) {
          await expect(
            f.service.resolveMemberConnection('sandbox', 'alice', selection.model, {
              submittedManagedRoute: selection.route,
              ownershipSelection: f.selected.ownershipSelection,
              observeCommittedRoster: true,
            })
          ).resolves.toMatchObject({
            gatewayUsageRef: selection.source.gatewayUsageRef,
            apiKey: `TEST-secret-${selection.key}`,
          });
        }
        expect(entered).toHaveBeenCalledTimes(1);
        return { ok: true, value: f.team.human.replaceRoster({ ...payload, commandId }) };
      }
    );
    expect(result).toMatchObject({ ok: true, value: { commandId } });
    await expect(
      f.getMemberModel('sandbox', 'alice', { ownershipSelection: f.selected.ownershipSelection })
    ).resolves.toMatchObject({
      saved: true,
      model: candidate.managedModelRoute,
      providerId: 'opencode',
    });
    expect(entered.mock.calls.map(([request]) => request.operation)).toEqual([
      'team.roster.replace',
      'team.roster.read',
      'team.roster.read',
    ]);
    expect(f.legacyModel).not.toHaveBeenCalled();
  }, 5_000);

  it.each(['team-lead', 'alice'] as const)(
    'preserves saved A and its exact route when %s cancels B before submitting',
    async (memberName) => {
      const f = await fixture(memberName);
      const owner = `${process.pid}-TEST-editor`;
      const candidate = await f.bind(f.service, 'b', f.savedA, owner);
      expect(candidate.managedSaved).toBeUndefined();
      expect((await f.store.read()).sources.every((source) => source.hasActiveBinding)).toBe(true);
      expect(
        await f.getMemberModel('sandbox', memberName, {
          ownershipSelection: f.selected.ownershipSelection,
        })
      ).toMatchObject({
        saved: true,
        model: f.savedA.managedModelRoute,
        providerId: 'opencode',
      });
      expect(
        await f.service.resolveMemberConnection('sandbox', memberName, 'model-a')
      ).toMatchObject({
        gatewayUsageRef: f.savedA.gatewayUsageRef,
        apiKey: 'TEST-secret-a',
      });
      const pending = await f.store.read();
      expect(
        await f.service.resolveMemberConnection('sandbox', memberName, 'model-a', {
          submittedManagedRoute: f.savedA.managedModelRoute,
          ownershipSelection: f.selected.ownershipSelection,
        })
      ).toMatchObject({ gatewayUsageRef: f.savedA.gatewayUsageRef, apiKey: 'TEST-secret-a' });
      expect(await f.store.read()).toEqual(pending);
      expect(
        await f.service.resolveMemberConnection('sandbox', memberName, 'model-b', {
          submittedManagedRoute: candidate.managedModelRoute,
          ownershipSelection: f.selected.ownershipSelection,
        })
      ).toMatchObject({ gatewayUsageRef: candidate.gatewayUsageRef, apiKey: 'TEST-secret-b' });
      await f.service.unbindMember(
        { teamName: 'sandbox', memberName, expectedBinding: candidate, discardDraft: true },
        f.selected.assertCurrent,
        f.selected.ownershipSelection,
        owner
      );
      const restored = (await f.service.listBindings('sandbox'))[0];
      expect(restored).toMatchObject({
        gatewayUsageRef: f.savedA.gatewayUsageRef,
        managedModelRoute: f.savedA.managedModelRoute,
        managedSaved: true,
      });
      expect(Date.parse(restored.boundAt)).toBeGreaterThan(Date.parse(candidate.boundAt));
      expect(restored.managedDraftChange).toBeUndefined();
      expect(
        await f.getMemberModel('sandbox', memberName, {
          ownershipSelection: f.selected.ownershipSelection,
        })
      ).toMatchObject({
        model: f.savedA.managedModelRoute,
      });
      expect(f.secrets.size).toBe(1);
      // A delayed cancellation of the original A receipt cannot remove restored A.
      await f.service.unbindMember({ teamName: 'sandbox', memberName, expectedBinding: f.savedA });
      expect(await f.service.listBindings('sandbox')).toEqual([restored]);
      expect(f.legacyModel).not.toHaveBeenCalled();
    }
  );

  it.each(['team-lead', 'alice'] as const)(
    'rejects a stale submitted A after %s saves B without restoring A',
    async (memberName) => {
      const f = await fixture(memberName);
      const candidate = await f.bind(f.service, 'b', f.savedA, `${process.pid}-TEST-editor`);
      f.persistModel(candidate.managedModelRoute!);
      await expect(
        f.service.resolveMemberConnection('sandbox', memberName, 'model-a', {
          submittedManagedRoute: f.savedA.managedModelRoute,
          ownershipSelection: f.selected.ownershipSelection,
        })
      ).rejects.toThrow('The submitted Agent Teams AI subscription lead route changed');
      const binding = (await f.service.listBindings('sandbox'))[0];
      expect(binding).toMatchObject({
        gatewayUsageRef: candidate.gatewayUsageRef,
        managedModelRoute: candidate.managedModelRoute,
        managedSaved: true,
      });
      expect(binding.managedDraftChange).toBeUndefined();
      expect(
        (await f.store.read()).sources.find(
          (source) => source.gatewayUsageRef === f.savedA.gatewayUsageRef
        )
      ).toMatchObject({ hasActiveBinding: false });
      expect(
        await f.service.resolveMemberConnection('sandbox', memberName, 'model-b', {
          submittedManagedRoute: candidate.managedModelRoute,
          ownershipSelection: f.selected.ownershipSelection,
        })
      ).toMatchObject({ gatewayUsageRef: candidate.gatewayUsageRef, apiKey: 'TEST-secret-b' });
    }
  );

  it.each([
    ['team-lead', false],
    ['team-lead', true],
    ['alice', false],
    ['alice', true],
  ] as const)(
    'recovers %s after process loss with exact B publication=%s',
    async (memberName, publishB) => {
      const f = await fixture(memberName);
      const candidate = await f.bind(f.service, 'b', f.savedA, '2147483647-TEST-crashed');
      if (publishB) f.persistModel(candidate.managedModelRoute!);
      const restarted = f.create();
      await restarted.service.recoverDraftBindings();
      const expected = publishB ? candidate : f.savedA;
      const binding = (await restarted.service.listBindings('sandbox'))[0];
      expect(binding).toMatchObject({
        gatewayUsageRef: expected.gatewayUsageRef,
        managedModelRoute: expected.managedModelRoute,
        managedSaved: true,
      });
      expect(binding.managedDraftChange).toBeUndefined();
      expect(
        await f.getMemberModel('sandbox', memberName, {
          ownershipSelection: f.selected.ownershipSelection,
        })
      ).toMatchObject({
        model: expected.managedModelRoute,
      });
      const sources = (await restarted.store.read()).sources;
      expect(
        sources.filter((source) => source.hasActiveBinding).map((source) => source.gatewayUsageRef)
      ).toEqual([expected.gatewayUsageRef]);
      expect(
        await restarted.service.resolveMemberConnection(
          'sandbox',
          memberName,
          publishB ? 'model-b' : 'model-a'
        )
      ).toMatchObject({
        apiKey: publishB ? 'TEST-secret-b' : 'TEST-secret-a',
      });
    }
  );

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ] as const)(
    'keeps a Host-saved route authored before creation after an interrupted detach (restart=%s, earlier provenance=%s)',
    async (restart, earlierProvenance) => {
      const f = await fixture('alice', undefined, 'sandbox');
      const logical = f.selected.ownershipSelection;
      if (earlierProvenance) {
        // Receipts committed by an earlier build kept the authored creation name.
        await f.store.mutate((state) => {
          state.bindings[0].ownershipSelection = 'sandbox';
          state.sources[0].ownershipSelection = 'sandbox';
        });
      } else {
        // The Host save itself commits the exact saved route under its logical owner.
        expect(await f.store.read()).toMatchObject({
          bindings: [{ ownershipSelection: logical }],
          sources: [{ ownershipSelection: logical }],
        });
      }
      f.legacyModel.mockClear();
      const owner = restart ? '2147483647-TEST-crashed' : `${process.pid}-TEST-editor`;
      // The Host editor stages an ordinary provider choice for the saved member.
      await f.service.unbindMember(
        { teamName: 'sandbox', memberName: 'alice', expectedBinding: f.savedA },
        f.selected.assertCurrent,
        logical,
        owner
      );
      expect((await f.store.read()).bindings[0]).toMatchObject({
        draftOwner: owner,
        draftChange: { kind: 'detach' },
      });
      // The editor is lost before saving; its detach is abandoned, not the saved route.
      const recovering = restart ? f.create() : f;
      await recovering.service.recoverDraftBindings(restart ? undefined : owner);
      const bindings = await recovering.service.listBindings('sandbox');
      expect(bindings).toEqual([
        expect.objectContaining({
          gatewayUsageRef: f.savedA.gatewayUsageRef,
          managedModelRoute: f.savedA.managedModelRoute,
          managedSaved: true,
        }),
      ]);
      expect(bindings[0].managedDraftChange).toBeUndefined();
      expect(await recovering.store.read()).toMatchObject({
        bindings: [{ ownershipSelection: logical }],
        sources: [{ hasActiveBinding: true, ownershipSelection: logical }],
      });
      expect(f.secrets.size).toBe(1);
      expect(f.legacyModel).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['reconcile', 'binding'],
    ['reconcile', 'source'],
    ['reconcile', 'previous'],
    ['reconcile', 'previous-source'],
    ['detach', 'binding'],
    ['detach', 'source'],
    ['detach', 'previous'],
    ['detach', 'previous-source'],
  ] as const)(
    'holds %s for a different original Host in %s provenance',
    async (operation, foreign) => {
      const f = await fixture('alice');
      const owner = `${process.pid}-TEST-foreign-owner-editor`;
      const needsDraft = operation === 'reconcile' || foreign.startsWith('previous');
      const candidate = needsDraft ? await f.bind(f.service, 'b', f.savedA, owner) : f.savedA;
      if (needsDraft) f.persistModel(candidate.managedModelRoute!);
      const originalSelection = f.selected.ownershipSelection;
      const destination = capturedHostTeamReadsFixture();
      cleanup.push(destination.dispose);
      const roster = f.team.human.readRoster();
      const other = destination.addTeam({
        name: 'sandbox',
        handleId: 'TEST-destination-handle',
        ownerResourceRef: 'TEST-destination-owner',
        savedSettings: { ...roster.savedSettings!, cwd: destination.root },
        members: roster.members.map(({ memberId, name, role, settings }) => ({
          memberId,
          name,
          role,
          settings,
        })),
      });
      f.selectHostReads(destination.capture);
      const selected = await createHostGatewayTeamOwnership(
        destination.capture,
        async () => false
      ).resolveTeamName(other.key);
      expect(selected.ownershipSelection).not.toBe(originalSelection);
      expect(
        await f.getMemberModel('sandbox', 'alice', {
          ownershipSelection: selected.ownershipSelection,
        })
      ).toMatchObject({
        saved: true,
        model: candidate.managedModelRoute,
        ownershipSelection: selected.ownershipSelection,
      });
      await f.store.mutate((state) => {
        const binding = state.bindings[0];
        const previous = binding.draftChange?.previous;
        const source = state.sources.find(
          (row) => row.gatewayUsageRef === candidate.gatewayUsageRef
        )!;
        const previousSource =
          previous && state.sources.find((row) => row.gatewayUsageRef === previous.gatewayUsageRef);
        // Isolate each retained explicit owner among the authored names accepted by Create.
        binding.ownershipSelection = 'sandbox';
        source.ownershipSelection = 'sandbox';
        if (previous) previous.ownershipSelection = 'sandbox';
        if (previousSource) previousSource.ownershipSelection = 'sandbox';
        ({ binding, source, previous, 'previous-source': previousSource })[
          foreign
        ]!.ownershipSelection = originalSelection;
      });
      const before = await f.store.read();
      const secrets = [...f.secrets];
      await expect(
        operation === 'reconcile'
          ? f.service.reconcileGatewayDraftBindings(
              'sandbox',
              ['alice'],
              owner,
              selected.assertCurrent,
              selected.ownershipSelection
            )
          : f.service.unbindMember(
              { teamName: 'sandbox', memberName: 'alice', expectedBinding: candidate },
              selected.assertCurrent,
              selected.ownershipSelection,
              owner
            )
      ).rejects.toThrow('Original Host gateway ownership changed');
      expect(await f.store.read()).toEqual(before);
      expect([...f.secrets]).toEqual(secrets);
      expect(f.legacyModel).not.toHaveBeenCalled();
    }
  );

  it('retires both current and retained funding when the saved participant was removed', async () => {
    const f = await fixture('alice');
    const owner = `${process.pid}-TEST-editor`;
    const candidate = await f.bind(f.service, 'b', f.savedA, owner);
    f.persistModel(f.savedA.managedModelRoute!, true);
    await f.service.unbindMember(
      { teamName: 'sandbox', memberName: 'alice', expectedBinding: candidate, discardDraft: true },
      f.selected.assertCurrent,
      f.selected.ownershipSelection,
      owner
    );
    expect(await f.service.listBindings('sandbox')).toEqual([]);
    expect((await f.store.read()).sources.every((source) => !source.hasActiveBinding)).toBe(true);
    expect(
      await f.getMemberModel('sandbox', 'alice', {
        ownershipSelection: f.selected.ownershipSelection,
      })
    ).toEqual({ saved: false });
  });

  it('keeps both funding owners when the captured Host context expires during cancellation', async () => {
    const f = await fixture('alice');
    const owner = `${process.pid}-TEST-editor`;
    const candidate = await f.bind(f.service, 'b', f.savedA, owner);
    const before = await f.store.read();
    f.host.afterRead((method) => {
      if (method === 'team.roster.read') f.host.revokeContext();
    });
    await expect(
      f.service.unbindMember(
        {
          teamName: 'sandbox',
          memberName: 'alice',
          expectedBinding: candidate,
          discardDraft: true,
        },
        f.selected.assertCurrent,
        f.selected.ownershipSelection,
        owner
      )
    ).rejects.toThrow('context changed');
    expect(await f.store.read()).toEqual(before);
    expect(f.secrets.size).toBe(2);
  });

  it('retires both draft generations after the exact Host purge while retaining runtime custody', async () => {
    const f = await fixture('alice');
    await f.bind(f.service, 'b', f.savedA, `${process.pid}-TEST-editor`);
    await f.service.markRuntimeArtifactActive(f.savedA.gatewayUsageRef);
    const intent = {
      teamName: 'sandbox',
      commandId: 'TEST-host-purge',
      expectedRevision: f.team.human.readRoster().revision,
      ownerResourceRef: f.team.connection.ownerResourceRef!,
      contextId: f.host.scope.contextId,
      handleId: f.team.connection.handle.handleId,
    };
    await f.service.prepareTeamPurgeRetirement(intent);
    expect((await f.store.read()).sources.every((source) => source.hasActiveBinding)).toBe(true);
    await f.service.completeTeamPurgeRetirement(intent);
    expect(await f.service.listBindings('sandbox')).toEqual([]);
    const sources = (await f.store.read()).sources;
    expect(sources).toHaveLength(2);
    expect(sources.every((source) => !source.hasActiveBinding)).toBe(true);
    expect(
      sources.find((source) => source.gatewayUsageRef === f.savedA.gatewayUsageRef)
    ).toMatchObject({
      hasRuntimeArtifact: true,
    });
    expect(f.secrets.size).toBe(2);
    expect(await f.service.listPendingTeamPurgeRetirements()).toEqual([]);
  });
});
