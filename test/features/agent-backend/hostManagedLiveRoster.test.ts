// @vitest-environment node
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { PassThrough } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';

import { afterEach, expect, it, vi } from 'vitest';

import { withPhysicalChecks } from '../../../packages/legacy-agent-host/dist/adapters/fs/ownerBoundaryCheck.js';
import { FileHostFingerprintIdentity } from '../../../packages/legacy-agent-host/dist/adapters/profile/FileHostFingerprintIdentity.js';
import { captureOpenCodeConfigurationSource } from '../../../packages/legacy-agent-host/dist/adapters/providers/OpenCodeConfigurationSource.js';
import * as nativeReadiness from '../../../packages/legacy-agent-host/dist/adapters/providers/OpenCodeLocalModelReadiness.js';
import { FileRuntimeStore } from '../../../packages/legacy-agent-host/dist/adapters/runtime/FileRuntimeStore.js';
import * as probeAccount from '../../../packages/legacy-agent-host/dist/composition/openCodeProbeAccount.js';
import * as runtimePreparation from '../../../packages/legacy-agent-host/dist/composition/prepareRuntimeOpenCodeMember.js';
import { createTeamHost } from '../../../packages/legacy-agent-host/dist/composition/TeamHost.js';
import { teamModelProbeProfile } from '../../../packages/legacy-agent-host/dist/composition/teamLaunchModelProbe.js';
import { ModelProbeOwner } from '../../../packages/legacy-agent-host/dist/management/ModelProbeOwner.js';
import { normalizeBinding } from '../../../packages/legacy-agent-host/dist/runtime/identity.js';
import { initialContextDigest } from '../../../packages/legacy-agent-host/dist/team-launch/context.js';
import {
  GoalSession,
  success,
} from '../../../packages/legacy-agent-host/tests/fixtures/autonomous-goal-host';
import { BackendOwnerRouter } from '../../../src/features/agent-backend/main/application/BackendOwnerRouter';
import { requestWithLocalModelReadiness } from '../../../src/features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';
import * as readiness from '../../../src/features/agent-backend/main/infrastructure/CapturedReadinessOrigin';
import { FileHandleBindingStore } from '../../../src/features/agent-backend/main/infrastructure/FileHandleBindingStore';
import { readOriginalHostTeamOperation } from '../../../src/features/agent-backend/main/infrastructure/readOriginalHostTeamOperation';
import { createGatewayProviderFeature } from '../../../src/features/gateway-provider/main';
import { OpenCodeLocalProviderConnector } from '../../../src/features/runtime-provider-management/main/infrastructure/OpenCodeLocalProviderConnector';
import { createGatewaySavedModelReader } from '../../../src/main/services/gateway/GatewayDraftOwnershipReaders';
import { GatewayRunMetadataStore } from '../../../src/main/services/gateway/GatewayRunMetadataStore';
import { createHostGatewayRuntime } from '../../../src/main/services/gateway/HostGatewayRuntime';
import {
  createGatewayDraftMembershipReader,
  createHostGatewayTeamOwnership,
} from '../../../src/main/services/gateway/HostGatewayTeamOwnership';

import { capturedHostTeamReadsFixture } from './fixtures/capturedHostTeamReadsFixture';

import type { MemberProviderContext } from '../../../packages/legacy-agent-host/dist/adapters/providers/MemberProvider.js';
import type { OpenCodeMemberProfile } from '../../../packages/legacy-agent-host/dist/composition/runtimeProfile.js';
import type { TeamHostProfile } from '../../../packages/legacy-agent-host/dist/composition/TeamHost.js';
import type {
  HostHandshake,
  JsonValue,
} from '../../../packages/legacy-agent-host/dist/contracts.js';
import type { TeamRosterConfiguration } from '../../../packages/legacy-agent-host/dist/team/rosterContracts.js';
import type { HostTeamOperation } from '../../../src/features/agent-backend/main/application/HostTeamOperations';
import type { ApiKeyEntry, ApiKeySaveRequest } from '../../../src/shared/types/extensions/apikey';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  const failures: unknown[] = [];
  try {
    for (const close of cleanup.splice(0).reverse()) {
      try {
        await close();
      } catch (error) {
        failures.push(error);
      }
    }
  } finally {
    vi.restoreAllMocks();
  }
  if (failures.length)
    throw new AggregateError(failures, 'Original E5 fixture cleanup did not complete');
});

it.each(['admitted', 'missing', 'foreign', 'stale'] as const)(
  'joins Main funding to actual Host V1 live membership with %s origin',
  async (originState) => {
    // Only the provider Session and inference boundary are controlled. The same
    // production Main adapters, Host RPC, Team/Runtime owners and disk stores run.
    const reads = capturedHostTeamReadsFixture();
    cleanup.push(reads.dispose);
    const root = reads.root,
      home = join(root, 'home');
    const environment = {
      HOME: home,
      XDG_CONFIG_HOME: join(home, '.config'),
      XDG_DATA_HOME: join(home, '.local/share'),
      XDG_CACHE_HOME: join(home, '.cache'),
    };
    for (const directory of Object.values(environment)) mkdirSync(directory, { recursive: true });
    const binding = { backendId: 'TEST-backend', teamId: 'TEST-id-sandbox', teamName: 'sandbox' };
    const scope = {
      projectId: 'TEST-project',
      workspaceId: 'TEST-workspace',
      teamId: binding.teamId,
      runId: 'TEST-live-run',
      memberId: 'human',
      generation: '1',
    };
    const members = ['lead', 'peer'].map((memberId) => ({
      memberId,
      name: memberId === 'lead' ? 'team-lead' : 'peer',
      role: memberId === 'lead' ? ('lead' as const) : ('member' as const),
      delivery: { ...binding, runId: scope.runId, memberId, generation: '1' },
    }));
    const grants = [
      {
        principalId: 'human',
        memberName: 'user',
        permissions: ['read', 'admin', 'task.write', 'message.write'] as const,
      },
      ...members.map((member) => ({
        principalId: `TEST-${member.memberId}`,
        memberName: member.name,
        permissions: ['read', 'task.write', 'message.write'] as const,
      })),
    ].map((grant) => ({ ...grant, permissions: [...grant.permissions] }));
    const team = reads.addTeam({
      name: binding.teamName,
      members,
      grants,
      savedSettings: {
        cwd: root,
        providerId: 'anthropic',
        model: 'TEST-ordinary-model',
        syncModelsWithLead: false,
      },
    });
    assert(team.connection.ownerResourceRef);
    const ownerResourceRef = team.connection.ownerResourceRef;
    const metadata = new GatewayRunMetadataStore(join(root, 'gateway-runs.json'));
    const ownership = createHostGatewayTeamOwnership(reads.capture, async () => false);
    const secrets = new Map<string, string>();
    const keys = {
      async save(input: ApiKeySaveRequest): Promise<ApiKeyEntry> {
        const id = `TEST-key-${secrets.size + 1}`;
        secrets.set(id, input.value);
        return {
          id,
          name: input.name,
          envVarName: input.envVarName,
          scope: input.scope,
          maskedValue: '***',
          createdAt: new Date().toISOString(),
        };
      },
      readValueById: vi.fn(async (id: string) => secrets.get(id) ?? null),
      delete: vi.fn(async (id: string) => {
        secrets.delete(id);
      }),
    };
    const feature = createGatewayProviderFeature({
      storePath: join(root, 'gateway.json'),
      apiKeys: keys,
      managedKeys: keys,
      validateManagedBinding: async () => undefined,
      drafts: {
        isMemberSaved: createGatewayDraftMembershipReader(ownership, async () => false),
        getMemberModel: createGatewaySavedModelReader(ownership, async () => {
          throw new Error('No legacy roster');
        }),
        hasSourceHistory: (ref) => metadata.hasSourceHistory(ref),
        configurationOperation: async (_team, work) => work(),
      },
    });
    const profile = await feature.saveGatewayProfile({
      displayName: 'TEST GetTok',
      baseUrl: 'https://gateway.test',
    });
    const source = await feature.bindManagedGetTokMember(
      {
        teamName: 'sandbox',
        memberName: 'added',
        profileId: profile.id,
        apiKey: 'TEST-owned-added-key',
      },
      {
        kind: 'gettok',
        accountId: '1',
        grantId: 'TEST-grant',
        bindingId: 'TEST-binding-added',
        keyId: '1',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'TEST-managed-model',
      },
      `${process.pid}-TEST-live-add`,
      null,
      undefined,
      profile.baseUrl,
      team.key
    );
    assert(source.managedModelRoute);
    const [providerId, modelId] = source.managedModelRoute.split('/');
    const ordinary = members.map((member) => ({
      provider: 'claude' as const,
      teamId: binding.teamId,
      memberId: member.memberId,
      principalId: `TEST-${member.memberId}`,
      sessionId: `TEST-session-${member.memberId}`,
      generation: 1,
      configRevision: `TEST-config-${member.memberId}`,
      cwd: root,
      model: 'TEST-ordinary-model',
      accountBinding: `TEST-account-${member.memberId}`,
      environment: { HOME: home, PATH: '/TEST/no-native-execution', CLAUDE_CONFIG_DIR: home },
      executable: { path: join(root, 'TEST-never-executed'), sha256: 'c'.repeat(64) },
      nativeTools: [],
      autoAllowedTools: [],
      capturedMcpServers: {},
      limits: {
        queuedInputs: 8,
        inputBytes: 65536,
        outputBytes: 65536,
        outputEvents: 256,
        pendingInteractions: 8,
        timeoutMs: 90000,
      },
    }));
    const template: OpenCodeMemberProfile = {
      provider: 'opencode',
      protocolRevision: '1.19.4',
      teamId: binding.teamId,
      memberId: 'TEST-template',
      principalId: 'TEST-template',
      sessionId: 'TEST-template',
      generation: 1,
      configRevision: 'TEST-opencode-template',
      cwd: root,
      model: modelId,
      accountBinding: 'TEST-managed-account',
      environment,
      executable: { path: join(root, 'TEST-never-executed'), sha256: 'd'.repeat(64) },
      endpoint: 'http://127.0.0.1:19001',
      nativeOptions: { providerId, agent: 'build' },
      capturedMcpServers: {},
      limits: { ...ordinary[0].limits },
    };
    const selected: TeamHostProfile = {
      schemaVersion: 1,
      owner: {
        ownerId: binding.backendId,
        revision: '1',
        storageRoot: root,
        profileId: 'TEST-live-profile',
        protocolVersion: 1,
        buildId: 'TEST-live-host',
        nodeSha256: 'a'.repeat(64),
        hostEntrySha256: 'b'.repeat(64),
      },
      principalId: 'human',
      teams: [
        { binding, scope, members, grants, savedSettings: team.human.readRoster().savedSettings },
      ],
      runtime: { members: ordinary, providerTemplates: [structuredClone(ordinary[0]), template] },
    };
    const identity = new FileHostFingerprintIdentity(
      root,
      { ownerId: selected.owner.ownerId, profileId: selected.owner.profileId },
      () => {}
    ).createInitial(() => {});
    selected.management = [await teamModelProbeProfile(template, identity, identity.assertCurrent)];
    const createReadiness = nativeReadiness.createOpenCodeLocalModelReadiness;
    let probes = 0,
      ordinaryProbeCloses = 0;
    vi.spyOn(nativeReadiness, 'createOpenCodeLocalModelReadiness').mockImplementation(
      (selected, input, ownerCurrent, _adapters, origin, prepared) => {
        expect(input.providerId).toBe(providerId);
        expect(input.modelId).toBe(source.managedModelRoute);
        expect(origin?.workspaces[0]?.path).toBe(root);
        // The existing production producer derives readiness from its original
        // account/configuration/policy. Only ordinary inference is controlled.
        return createReadiness(
          selected,
          input,
          ownerCurrent,
          {
            ordinary(observe, current) {
              return {
                timeoutMs: 90000,
                run: async () => {
                  expect(current()).toBe(true);
                  const config = captureOpenCodeConfigurationSource(
                    selected,
                    undefined,
                    current
                  ).read();
                  const provider = (
                    config.provider as Record<string, { options: Record<string, unknown> }>
                  )[providerId];
                  const reference = provider.options.apiKey;
                  assert(typeof reference === 'string');
                  const match = /^\{file:(.+)\}$/.exec(reference);
                  assert(match && match[1].startsWith(home + sep));
                  const key = readFileSync(match[1], 'utf8');
                  expect(key).toBe('TEST-owned-added-key');
                  observe({
                    ...provider,
                    id: providerId,
                    options: { ...provider.options, apiKey: key },
                  });
                  probes++;
                  return true;
                },
                close: async () => {
                  ordinaryProbeCloses++;
                  return true;
                },
              };
            },
            coordination: () => {
              throw new Error('A keyed managed route cannot use authless coordination');
            },
            fetchImpl: async () => {
              throw new Error('A keyed managed route cannot discover local metadata');
            },
          },
          origin,
          prepared
        );
      }
    );
    vi.spyOn(readiness, 'captureReadinessInputs').mockReturnValue({
      home,
      environment,
      readApprovals: async () => {
        throw new Error('Public synthetic target needs no private-network approval');
      },
    });
    let verifiedLosses = 0;
    if (originState !== 'admitted') {
      let preparingRuntime = false,
        corruptProbe = false;
      const prepareRuntime = runtimePreparation.prepareRuntimeOpenCodeMember;
      vi.spyOn(runtimePreparation, 'prepareRuntimeOpenCodeMember').mockImplementation((...args) => {
        const entry = [...args[0].entries.values()].find((row) =>
          isDeepStrictEqual(row.binding, args[2].binding)
        );
        if (entry?.profile.provider !== 'opencode') return prepareRuntime(...args);
        preparingRuntime = true;
        try {
          return prepareRuntime(...args)?.finally(() => {
            preparingRuntime = false;
          });
        } catch (error) {
          preparingRuntime = false;
          throw error;
        }
      });
      const readProbe = ModelProbeOwner.prototype.readRetainedProbe;
      vi.spyOn(ModelProbeOwner.prototype, 'readRetainedProbe').mockImplementation(function (
        this: ModelProbeOwner,
        ...args
      ) {
        const saved = readProbe.apply(this, args);
        if (!corruptProbe) return saved;
        expect(saved.providerId).toBe(providerId);
        const changed = { ...structuredClone(saved) };
        const origin = changed.localModelReadinessOrigin;
        assert(origin);
        if (originState === 'missing') delete changed.localModelReadinessOrigin;
        if (originState === 'foreign') origin.ownerDigest = '0'.repeat(64);
        if (originState === 'stale')
          changed.expiresAt = Math.min(Date.now() - 1, changed.expiresAt - 1);
        return changed;
      });
      const prepareAccount = probeAccount.prepareOpenCodeProbeAccount;
      vi.spyOn(probeAccount, 'prepareOpenCodeProbeAccount').mockImplementation(async (options) => {
        if (!preparingRuntime) return prepareAccount(options);
        expect(options.capturedOrigin).toBeDefined();
        // Alter only the observed receipt after its source was qualified. Restore it
        // immediately: cleanup still owns the actual unchanged persisted receipt.
        let failure: unknown;
        corruptProbe = true;
        try {
          try {
            await prepareAccount(options);
          } catch (error) {
            failure = error;
          }
          // Nested checks compare only in-memory state (simple-owner-checks-plan.md); the
          // physical closing check rereads the altered receipt and loses the preparation.
          expect(() => withPhysicalChecks(options.assertOperationOriginal)).toThrow();
        } finally {
          corruptProbe = false;
        }
        expect(failure).toBeInstanceOf(Error);
        // The original preparation has observed loss; restoration cannot revive it.
        expect(() => options.assertOperationOriginal()).toThrow();
        expect(() => withPhysicalChecks(options.assertOperationOriginal)).toThrow();
        verifiedLosses++;
        throw failure;
      });
    }
    const input = new PassThrough(),
      output = new PassThrough();
    const sessions = new Map<
      string,
      { context: MemberProviderContext; session: GoalSession; close: ReturnType<typeof vi.spyOn> }
    >();
    let opens = 0;
    const host = createTeamHost(
      selected,
      { input, output, limits: { disposeTimeoutMs: 30000 } },
      {
        createProvider(context) {
          const session = new GoalSession(
            `TEST-native-${context.profile.memberId}`,
            context.onProgress
          );
          const close = vi.spyOn(session, 'close');
          sessions.set(context.profile.memberId, { context, session, close });
          const current = () => session.ready && !session.sealed && context.isCurrent();
          return {
            factory: {
              open: async () => {
                opens++;
                return { driver: session, capabilities: [...context.request.requiredCapabilities] };
              },
            },
            isReady: current,
            initialContextEvidence: () =>
              current()
                ? {
                    kind: 'native-configuration',
                    contextDigest: initialContextDigest(context.instructions),
                    generation: context.endpoint.binding.generation,
                    configRevision: context.request.configRevision,
                  }
                : undefined,
            seal: () => {
              session.sealed = true;
            },
            cleanup: async () => true,
          };
        },
      }
    );
    const runtimeStore = new FileRuntimeStore(root);
    const finishInputs = async () => {
      for (const { context, session } of sessions.values()) {
        if (session.sealed) continue;
        const original = runtimeStore.fenced(context.endpoint.binding, (tx) => tx.get());
        session.submits.forEach((submitted, index) => {
          if (
            original?.inputs.some(
              (row) => row.intent.inputId === submitted.inputId && row.phase !== 'terminal'
            )
          )
            session.finish(index);
        });
      }
      await vi.waitFor(
        () => {
          for (const { context } of sessions.values())
            expect(
              runtimeStore.fenced(
                context.endpoint.binding,
                (tx) => tx.get()?.inputs.every((row) => row.phase === 'terminal') ?? true
              )
            ).toBe(true);
        },
        { timeout: 10000 }
      );
    };
    cleanup.push(async () => {
      await finishInputs();
      expect((await host.dispose()).cleanup).toBe('completed');
    });
    let sequence = 0,
      tail = '';
    const pending = new Map<number, (value: { result?: JsonValue; error?: unknown }) => void>();
    output.on('data', (chunk: Buffer) => {
      tail += chunk.toString();
      let end: number;
      while ((end = tail.indexOf('\n')) >= 0) {
        const frame = JSON.parse(tail.slice(0, end));
        tail = tail.slice(end + 1);
        pending.get(frame.id)?.(frame);
        pending.delete(frame.id);
      }
    });
    const wire = (method: string, params: unknown): Promise<JsonValue> =>
      new Promise((resolve, reject) => {
        const id = ++sequence;
        pending.set(id, (frame) => (frame.error ? reject(frame.error) : resolve(frame.result!)));
        input.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });
    const handshake = await wire('host.handshake', { protocolVersion: 1 });
    const handle = team.connection.handle;
    const envelope = { schemaVersion: 1, handleId: handle.handleId, owner: selected.owner, scope };
    const rpc = (
      method: string,
      payload: unknown,
      commandId = `TEST-read-${sequence + 1}`,
      extra = {}
    ) => wire(method, { binding: envelope, commandId, payload, ...extra });
    const roster = (): TeamRosterConfiguration => team.human.readRoster();
    expect(
      success<{ launch: { launchId: string } }>(await rpc('team.launch.capture', { initial: true }))
        .launch.launchId
    ).toBe(scope.runId);
    for (const member of members)
      expect(await rpc('runtime.open', { memberId: member.memberId })).toMatchObject({
        ok: true,
        value: { attached: true, nativeReady: true },
      });
    const peers = [...sessions.values()].map(({ context, close }) => ({
      binding: structuredClone(context.endpoint.binding),
      close,
    }));
    const assertPeers = async () => {
      for (const peer of peers) {
        expect(peer.close).not.toHaveBeenCalled();
        expect(sessions.get(peer.binding.memberId)?.context.endpoint.binding).toEqual(peer.binding);
        expect(
          await rpc('runtime.read', {
            memberId: peer.binding.memberId,
            expectedGeneration: peer.binding.generation,
          })
        ).toMatchObject({
          ok: true,
          value: {
            generation: peer.binding.generation,
            phase: 'allocated',
            custody: 'owned',
            attached: true,
          },
        });
      }
    };
    expect(opens).toBe(2);
    const router = new BackendOwnerRouter(
      new FileHandleBindingStore(join(root, 'TEST-main-bindings'))
    );
    vi.spyOn(router, 'ownerBinding').mockReturnValue(selected.owner);
    vi.spyOn(router, 'ownerDisplayRef').mockReturnValue(ownerResourceRef);
    vi.spyOn(router, 'startOwner').mockResolvedValue(handshake as unknown as HostHandshake);
    const phases: string[] = [];
    vi.spyOn(router, 'request').mockImplementation(async (_handle, command) => {
      expect(_handle).toEqual(handle);
      if (command.liveRoster) phases.push(command.liveRoster.phase);
      return rpc(command.method, command.payload, command.commandId, {
        ...(command.liveRoster ? { liveRoster: command.liveRoster } : {}),
        ...(command.localModelReadinessOrigin
          ? {
              localModelReadinessOrigin: {
                origin: command.localModelReadinessOrigin.origin,
                remainingMs:
                  command.liveRoster &&
                  (command.liveRoster.phase === 'capture' || command.liveRoster.phase === 'continue')
                    ? command.liveRoster.remainingMs
                    : command.localModelReadinessOrigin.budget.remainingMs(),
              },
            }
          : {}),
      });
    });
    const definition = {
      handleId: handle.handleId,
      owner: selected.owner,
      contextId: reads.scope.contextId,
      label: team.connection.label,
      members: team.connection.members,
      scope,
    };
    const recoveryFailure = vi.fn();
    const connector = new OpenCodeLocalProviderConnector({
      homePath: home,
      environment,
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ data: [{ id: modelId }] }))),
    });
    const configured = vi.spyOn(connector, 'configureGatewayProvider');
    const runtime = createHostGatewayRuntime({
      feature,
      connector,
      metadata,
      captureHost: reads.capture,
      configurationOperation: async (_team, work) => work(),
      onRecoveryFailure: recoveryFailure,
      readOperation: (operation) =>
        readOriginalHostTeamOperation(operation, undefined, {
          router,
          definitions: [definition],
          authorize: (selectedHandle) => selectedHandle.handleId === handle.handleId,
          registry: async () => {
            throw new Error('No replacement registry owner');
          },
        }),
    });
    const operate = (commandId: string, payload: JsonValue) => {
      const operation: HostTeamOperation = {
        handle,
        commandId,
        method: 'team.roster.replace',
        payload,
        ownerResourceRef,
        contextId: reads.scope.contextId,
      };
      return runtime.operations(operation, (observe) =>
        requestWithLocalModelReadiness(
          async () => router,
          handle,
          { commandId, method: operation.method, payload },
          definition,
          {
            requestTimeoutMs: 100000,
            rosterCommands: {
              readOriginalIntent: async () => {
                throw new Error('Live Add cannot recapture a saved intent');
              },
            },
            ...(observe
              ? {
                  observeLiveRosterCapture: async ({ liveRosterCapture }) => {
                    expect(configured).toHaveBeenCalledTimes(1);
                    expect(liveRosterCapture.target.modelProviderId).toBe(providerId);
                    await observe(liveRosterCapture, handle);
                  },
                }
              : {}),
          }
        )
      );
    };
    const before = roster();
    const add: JsonValue = {
      expectedRevision: before.revision,
      members: [
        { name: 'peer' },
        { name: 'added', providerId: 'opencode', model: source.managedModelRoute },
      ],
    };
    const added = await operate('TEST-live-add', add);
    if (originState !== 'admitted') {
      expect(verifiedLosses).toBe(1);
      expect(added).toMatchObject({ ok: false, code: 'hold', outcome: 'rejected' });
      expect(opens).toBe(2);
      expect(probes).toBe(1);
      expect(ordinaryProbeCloses).toBe(1);
      expect(roster().members.map((row) => row.name)).toEqual(
        before.members.map((row) => row.name)
      );
      // A restored receipt cannot make an exact replay allocate the rejected member.
      expect(await operate('TEST-live-add', add)).toEqual(added);
      expect(verifiedLosses).toBe(1);
      expect(opens).toBe(2);
      expect(probes).toBe(1);
      await assertPeers();
      expect(recoveryFailure).not.toHaveBeenCalled();
      return;
    }
    expect(added).toMatchObject({ ok: true, value: { commandId: 'TEST-live-add' } });
    expect(phases.slice(0, 2)).toEqual(['capture', 'continue']);
    expect(probes).toBe(1);
    expect(ordinaryProbeCloses).toBe(1);
    expect(opens).toBe(3);
    await feature.reconcileGatewayDraftBindings('sandbox', ['added']);
    const member = roster().members.find((row) => row.name === 'added');
    assert(member);
    const target = sessions.get(member.memberId);
    assert(target);
    const targetBinding = target.context.endpoint.binding;
    expect(target.context.profile.provider).toBe('opencode');
    expect(target.context.profile.model).toBe(modelId);
    expect(
      target.context.profile.provider === 'opencode' &&
        target.context.profile.nativeOptions.providerId
    ).toBe(providerId);
    expect((await feature.listGatewayBindings('sandbox'))[0]).toMatchObject({
      gatewayUsageRef: source.gatewayUsageRef,
      managedSaved: true,
    });
    const rows = await metadata.readHostOperation(
      ownerResourceRef,
      reads.scope.contextId,
      'launch',
      'TEST-live-add'
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      gatewayUsageRef: source.gatewayUsageRef,
      fundingSource: 'gettok',
      hostCapturedBinding: normalizeBinding(targetBinding),
      hostHandleId: handle.handleId,
    });
    expect(
      await rpc('team.execute', {
        operation: 'message.send',
        payload: { to: 'added', text: 'TEST actual target input' },
      })
    ).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(target.session.submits.length).toBeGreaterThan(0), {
      timeout: 10000,
    });
    await finishInputs();
    const removed = await operate('TEST-live-remove', {
      expectedRevision: roster().revision,
      members: [{ name: 'peer' }],
    });
    expect(removed).toMatchObject({ ok: true, value: { commandId: 'TEST-live-remove' } });
    expect(
      await rpc('runtime.read', {
        memberId: member.memberId,
        expectedGeneration: targetBinding.generation,
      })
    ).toMatchObject({
      ok: true,
      value: {
        generation: targetBinding.generation,
        phase: 'closed',
        custody: 'released',
        attached: false,
      },
    });
    expect(target.close).toHaveBeenCalledTimes(1);
    expect(opens).toBe(3);
    expect(probes).toBe(1);
    expect(roster().members.map((row) => row.name)).toEqual(before.members.map((row) => row.name));
    await assertPeers();
    expect(await feature.listGatewayBindings('sandbox')).toEqual([]);
    expect(await metadata.hasUnfinishedRuns(source.gatewayUsageRef)).toBe(false);
    expect(recoveryFailure).not.toHaveBeenCalled();
  },
  180000
);
