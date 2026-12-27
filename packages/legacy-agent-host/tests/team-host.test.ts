import assert from 'node:assert/strict';
import childProcess, { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { createTeamHost } from '../dist/composition/TeamHost.js';
import { RuntimeSourceIndex } from '../dist/composition/RuntimeSourceIndex.js';
import { acquireProfileWriterLease, ProfileWriterUnavailable } from '../dist/adapters/profile/ProfileWriterLease.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { createProviderManagementMethods } from '../dist/composition/createProviderManagementMethods.js';
import { managementDigest } from '../dist/management/identity.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';
import { skillDigest } from '../dist/skills/skillPolicy.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { AttachmentReference } from '../dist/attachments/uploadContracts.js';
import type { ProviderManagementProfile } from '../dist/management/profile.js';
import type { StoredManagementCommand } from '../dist/management/commandRecords.js';
import type { StoredSkillCommand } from '../dist/skills/skillRecords.js';
import type { JsonValue } from '../dist/contracts.js';
import type { TestContext } from 'node:test';

const nodeExecutable = realpathSync(process.env.AGENT_BACKEND_TEST_NODE ?? process.execPath);

const sha = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');

async function originalManagementRpcFixture(
  t: TestContext,
  provider: 'claude' | 'opencode' = 'claude'
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-original-management-rpc-')));
  const config = join(root, 'config');
  mkdirSync(config);
  mkdirSync(join(config, 'skills'));
  const common = {
    profileId: 'TEST-profile',
    configRevision: 'TEST-revision',
    accountBinding: 'TEST-account',
    cwd: root,
    executable: { path: nodeExecutable, sha256: 'a'.repeat(64) },
    timeoutMs: 1000,
  };
  const profile: ProviderManagementProfile =
    provider === 'claude'
      ? {
          ...common,
          provider,
          sdkRevision: '0.3.305',
          configNamespace: 'custom-directory',
          environment: { HOME: root, CLAUDE_CONFIG_DIR: config, PATH: root },
        }
      : {
          ...common,
          provider,
          endpoint: 'http://127.0.0.1:12345',
          environment: {
            HOME: root,
            XDG_CONFIG_HOME: config,
            XDG_DATA_HOME: config,
            XDG_CACHE_HOME: config,
          },
        };
  const store = new FileManagementCommandStore(root),
    owners: ProviderManagementCoordinator[] = [];
  let material = 0,
    native = 0,
    forbidFresh = false;
  const spawnMock = t.mock.method(childProcess, 'spawn', () => {
    native++;
    return assert.fail('TEST original RPC cannot launch');
  });
  syncBuiltinESMExports();
  t.after(() => {
    spawnMock.mock.restore();
    syncBuiltinESMExports();
  });
  const open = () => {
    const identity = new ManagementFingerprintIdentity(
      root,
      { ownerId: 'TEST-owner', profileId: 'TEST-host' },
      () => {},
      store
    );
    const coordinator = new ProviderManagementCoordinator([profile], () => {}, root, {
      captureFingerprintIdentity: () => {
        material++;
        if (forbidFresh) return assert.fail('TEST original RPC cannot prepare current material');
        return identity.capture();
      },
      originalFingerprintIdentity: identity,
    });
    owners.push(coordinator);
    return coordinator;
  };
  t.after(async () => {
    await Promise.allSettled(owners.map((coordinator) => coordinator.close()));
    rmSync(root, { recursive: true, force: true });
  });
  const fresh = open(),
    prepared = await fresh.prepareProfileTarget(profile, () => {});
  const {
    rootPath: _rootPath,
    projectRoot: _projectRoot,
    ...selection
  } = fresh.skills.capture({
    profileId: profile.profileId,
    configRevision: profile.configRevision,
    scope: 'user',
    rootKind: provider === 'claude' ? 'claude' : 'agents',
  });
  const command = {
    action: 'upsert' as const,
    folderName: 'TEST-rpc-skill',
    files: [{ relativePath: 'SKILL.md', content: 'TEST original RPC' }],
  };
  const input = { ...selection, command, commandId: 'TEST-rpc-skill-command' };
  const row: StoredSkillCommand = {
    schemaVersion: 1,
    ...prepared.target,
    commandId: input.commandId,
    providerId: provider,
    kind: 'skill.mutation',
    targetId: selection.targetId,
    selectionDigest: skillDigest({
      native: prepared.target.selectionDigest,
      skills: selection.targetId,
    }),
    fingerprint: skillDigest(input),
    intentDigest: skillDigest({ ...selection, command }),
    action: command.action,
    scope: selection.scope,
    rootKind: selection.rootKind,
    phase: 'completed',
    resourceHeld: false,
  };
  return {
    root,
    config,
    store,
    fresh,
    prepared,
    profile,
    selection,
    input,
    row,
    open,
    forbid: () => {
      material = 0;
      forbidFresh = true;
    },
    counts: () => ({ material, native }),
  };
}

for (const operation of ['skills.lookup', 'skills.pending', 'skills.mutate'] as const) {
  test(
    'management RPC ' + operation + ' retains its complete request through the helper handoff',
    { timeout: 15000 },
    async (t) => {
      const f = await originalManagementRpcFixture(t);
      const command = structuredClone(f.input.command);
      const raw =
        operation === 'skills.lookup'
          ? { ...f.selection, commandId: f.input.commandId }
          : operation === 'skills.pending'
            ? { ...f.selection, command }
            : { ...f.selection, commandId: f.input.commandId, command };
      const otherCommandId = 'TEST-other-original-command';
      if (operation !== 'skills.mutate') await f.fresh.close();
      const owner =
        operation === 'skills.mutate'
          ? f.fresh
          : (() => {
              f.store.write(
                operation === 'skills.pending'
                  ? { ...f.row, phase: 'held', resourceHeld: true }
                  : f.row
              );
              if (operation === 'skills.lookup')
                f.store.write({
                  ...f.row,
                  commandId: otherCommandId,
                  fingerprint: skillDigest({ ...f.input, commandId: otherCommandId }),
                });
              return f.open();
            })();
      if (operation !== 'skills.mutate') f.forbid();
      const before = [...f.store.list()];
      const prepare = owner.prepareCommandRead;
      let handoffs = 0;
      let mutations = 0;
      if (operation === 'skills.mutate') {
        const mutate = owner.skills.mutate.bind(owner.skills);
        t.mock.method(owner.skills, 'mutate', (input: unknown) => {
          mutations++;
          return mutate(input);
        });
      }
      t.mock.method(owner, 'prepareCommandRead', async (...args: Parameters<typeof prepare>) => {
        const original = await prepare(...args);
        handoffs++;
        if (operation === 'skills.lookup') Object.assign(raw, { commandId: otherCommandId });
        else command.files[0]!.content = 'TEST changed nested request';
        return original;
      });
      const methods = createProviderManagementMethods(owner, () => false);
      const result = await methods['management.' + operation]!.handle(raw, {
        requestId: 'TEST-complete-request-handoff',
        signal: new AbortController().signal,
      });
      assert.equal(handoffs, 1);
      assert.equal(mutations, 0, 'a changed fresh payload never enters the mutation owner');
      assert.deepEqual(result, { ok: false, code: 'held' });
      assert.deepEqual([...f.store.list()], before);
      assert.equal(f.counts().native, 0);
      if (operation !== 'skills.mutate') assert.equal(f.counts().material, 0);
    }
  );
}

for (const operation of [
  'credential.lookup',
  'credential.pending',
  'skills.lookup',
  'skills.pending',
  'extension.lookup',
  'extension.pending',
] as const)
  for (const replacement of ['original', 'namespace'] as const) {
    test(
      'management RPC ' + operation + ' retains ' + replacement + ' through its read handoff',
      { timeout: 15000 },
      async (t) => {
        const credential = operation.startsWith('credential.');
        const f = await originalManagementRpcFixture(t, credential ? 'opencode' : 'claude');
        let row: StoredManagementCommand, raw: JsonValue;
        if (credential) {
          const command = {
            kind: 'credential.set' as const,
            commandId: 'TEST-read-handoff-credential',
            profileId: f.profile.profileId,
            configRevision: f.profile.configRevision,
            providerId: 'TEST-provider',
            key: 'TEST-read-handoff-key',
          };
          const fingerprint = await deriveSecretFingerprint(command);
          row = {
            schemaVersion: 1,
            ...f.prepared.target,
            ...fingerprint,
            commandId: command.commandId,
            providerId: command.providerId,
            kind: command.kind,
            phase: 'claimed',
            resourceHeld: true,
          };
          raw = {
            profileId: f.profile.profileId,
            configRevision: f.profile.configRevision,
            ...(operation.endsWith('pending')
              ? { providerId: command.providerId }
              : { commandId: command.commandId }),
          };
        } else if (operation.startsWith('skills.')) {
          row = { ...f.row, phase: 'held', resourceHeld: true };
          raw = {
            ...f.selection,
            ...(operation.endsWith('pending')
              ? { command: f.input.command }
              : { commandId: row.commandId }),
          };
        } else {
          const selection = f.fresh.extensions.capture({
            profileId: f.profile.profileId,
            configRevision: f.profile.configRevision,
            panel: 'plugins',
            scope: 'user',
          });
          const command = {
            action: 'plugin.uninstall' as const,
            qualifiedName: 'TEST-plugin@TEST-market',
            scope: 'user' as const,
          };
          const input = { ...selection, commandId: 'TEST-read-handoff-extension', command };
          row = {
            schemaVersion: 1,
            ...f.prepared.target,
            commandId: input.commandId,
            providerId: 'anthropic',
            kind: 'extension.mutation',
            targetId: selection.targetId,
            fingerprint: managementDigest(input),
            intentDigest: managementDigest({
              targetId: selection.targetId,
              panel: selection.panel,
              scope: selection.scope,
              command,
            }),
            action: command.action,
            scope: selection.scope,
            phase: 'held',
            resourceHeld: true,
          };
          raw = {
            ...selection,
            ...(operation.endsWith('pending') ? { command } : { commandId: row.commandId }),
          };
        }
        await f.fresh.close();
        if (replacement === 'original') f.store.write(row);
        const cold = f.open();
        f.forbid();
        let handoffs = 0;
        const replace = () => {
          handoffs++;
          if (replacement === 'original') f.store.write({ ...row, fingerprint: 'e'.repeat(64) });
          else {
            renameSync(f.config, f.config + '-original');
            mkdirSync(f.config);
          }
        };
        if (credential) {
          const prepare = cold.prepareCredentialRead;
          t.mock.method(
            cold,
            'prepareCredentialRead',
            async (...args: Parameters<typeof prepare>) => {
              const original = await prepare(...args);
              replace();
              return original;
            }
          );
        } else {
          const prepare = cold.prepareCommandRead;
          t.mock.method(cold, 'prepareCommandRead', async (...args: Parameters<typeof prepare>) => {
            const original = await prepare(...args);
            replace();
            return original;
          });
        }
        const methods = createProviderManagementMethods(cold, () => false);
        const result = await methods['management.' + operation]!.handle(raw, {
          requestId: 'TEST-original-read-handoff',
          signal: new AbortController().signal,
        });
        assert.equal(handoffs, 1);
        assert.deepEqual(result, { ok: false, code: 'held' });
        assert.deepEqual(f.counts(), { material: 0, native: 0 });
        assert.deepEqual(
          f.store.read(row.commandId),
          replacement === 'original' ? { ...row, fingerprint: 'e'.repeat(64) } : undefined
        );
      }
    );
  }

test(
  'management RPC original reads and normal replay use the actual receipt without fresh preparation',
  { timeout: 15000 },
  async (t) => {
    const f = await originalManagementRpcFixture(t);
    f.store.write(f.row);
    const extension = f.fresh.extensions.capture({
      profileId: f.profile.profileId,
      configRevision: f.profile.configRevision,
      panel: 'plugins',
      scope: 'user',
    });
    const extensionCommand = {
      action: 'plugin.uninstall' as const,
      qualifiedName: 'TEST-plugin@TEST-market',
      scope: 'user' as const,
    };
    const extensionInput = {
      ...extension,
      commandId: 'TEST-rpc-extension',
      command: extensionCommand,
    };
    f.store.write({
      schemaVersion: 1,
      ...f.prepared.target,
      commandId: extensionInput.commandId,
      providerId: 'anthropic',
      kind: 'extension.mutation',
      targetId: extension.targetId,
      fingerprint: managementDigest(extensionInput),
      intentDigest: managementDigest({
        targetId: extension.targetId,
        panel: extension.panel,
        scope: extension.scope,
        command: extensionCommand,
      }),
      action: extensionCommand.action,
      scope: extension.scope,
      phase: 'completed',
      resourceHeld: false,
      finishedAtMs: 1,
    });
    const credential = {
      kind: 'credential.forget' as const,
      commandId: 'TEST-rpc-credential',
      profileId: f.profile.profileId,
      configRevision: f.profile.configRevision,
      providerId: 'anthropic',
    };
    f.store.write({
      schemaVersion: 1,
      ...f.prepared.target,
      ...credential,
      fingerprint: managementDigest(credential),
      phase: 'completed',
      resourceHeld: false,
      finishedAtMs: 1,
    });
    await f.fresh.close();
    const cold = f.open(),
      methods = createProviderManagementMethods(cold, () => false);
    const rows = [...f.store.list()],
      header = readFileSync(join(f.root, '.host-fingerprint-identity.json'));
    f.forbid();
    const context = { requestId: 'TEST-original-rpc', signal: new AbortController().signal };
    const invoke = (operation: string, input: JsonValue) =>
      methods['management.' + operation]!.handle(input, context);
    const skill = cold.skills.lookup({ ...f.selection, commandId: f.input.commandId });
    assert.deepEqual(
      await invoke('skills.lookup', { ...f.selection, commandId: f.input.commandId }),
      { ok: true, value: skill }
    );
    assert.deepEqual(await invoke('skills.pending', { ...f.selection, command: f.input.command }), {
      ok: true,
      value: null,
    });
    assert.deepEqual(await invoke('skills.mutate', f.input), {
      ok: true,
      value: { receipt: skill },
    });
    assert.deepEqual(await invoke('extension.mutate', extensionInput), {
      ok: true,
      value: cold.extensions.mutations.lookup({
        ...extension,
        commandId: extensionInput.commandId,
      }),
    });
    const original = cold.credentials.lookup({
      profileId: credential.profileId,
      configRevision: credential.configRevision,
      commandId: credential.commandId,
    });
    assert.deepEqual(await invoke('credential', credential), { ok: true, value: original });
    assert.deepEqual(await invoke('credential.resume', credential), { ok: true, value: original });
    assert.deepEqual(
      await invoke('credential.lookup', {
        profileId: credential.profileId,
        configRevision: credential.configRevision,
        commandId: 'TEST-absent-rpc',
      }),
      { ok: true, value: null }
    );
    assert.deepEqual(f.counts(), { material: 0, native: 0 });
    const refused = await invoke('skills.mutate', { ...f.input, commandId: 'TEST-no-read-grant' });
    assert.deepEqual(refused, { ok: false, code: 'held' });
    assert.equal(
      f.counts().material,
      1,
      'an actually fresh mutation still enters selected preparation'
    );
    assert.equal(f.counts().native, 0);
    assert.deepEqual([...f.store.list()], rows);
    assert.deepEqual(readFileSync(join(f.root, '.host-fingerprint-identity.json')), header);
  }
);

test(
  'management RPC fresh-if-absent retains actual absence across selected preparation',
  { timeout: 15000 },
  async (t) => {
    const f = await originalManagementRpcFixture(t),
      entered = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    const prepare = f.fresh.prepareSelection.bind(f.fresh);
    t.mock.method(f.fresh, 'prepareSelection', async (...args: Parameters<typeof prepare>) => {
      entered.resolve();
      await release.promise;
      return prepare(...args);
    });
    const methods = createProviderManagementMethods(f.fresh, () => false);
    const pending = methods['management.skills.mutate']!.handle(f.input, {
      requestId: 'TEST-fresh-rpc',
      signal: new AbortController().signal,
    });
    await entered.promise;
    f.store.write(f.row);
    const path = join(f.root, 'management-commands', managementDigest(f.row.commandId) + '.json'),
      bytes = readFileSync(path);
    release.resolve();
    assert.deepEqual(await pending, { ok: false, code: 'held' });
    assert.deepEqual(
      readFileSync(path),
      bytes,
      'a concurrent original is never adopted as this fresh invocation'
    );
    assert.equal(f.counts().native, 0);
  }
);

test(
  'management RPC retains the captured absence through the final helper promise handoff',
  { timeout: 15000 },
  async (t) => {
    const f = await originalManagementRpcFixture(t),
      prepare = f.fresh.prepareCommandRead;
    let handoffs = 0;
    t.mock.method(f.fresh, 'prepareCommandRead', async (...args: Parameters<typeof prepare>) => {
      const original = await prepare(...args);
      handoffs++;
      f.store.write(f.row);
      return original;
    });
    const methods = createProviderManagementMethods(f.fresh, () => false);
    const result = await methods['management.skills.mutate']!.handle(f.input, {
      requestId: 'TEST-final-handoff',
      signal: new AbortController().signal,
    });
    assert.equal(handoffs, 1);
    assert.deepEqual(result, { ok: false, code: 'held' });
    assert.deepEqual(f.store.read(f.row.commandId), f.row);
    assert.equal(f.counts().native, 0);
  }
);

test(
  'changed private profile refuses before writer or product state creation',
  { timeout: 10000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-host-profile-refusal-')));
    const profile = join(root, 'profile.json');
    writeFileSync(
      profile,
      JSON.stringify({ schemaVersion: 1, secretMarker: 'TEST-private-marker' })
    );
    const child = spawn(
      nodeExecutable,
      [fileURLToPath(new URL('../dist/cli.js', import.meta.url))],
      {
        cwd: root,
        env: {
          HOME: root,
          PATH: dirname(nodeExecutable),
          LEGACY_AGENT_HOST_PROFILE_PATH: profile,
          LEGACY_AGENT_HOST_PROFILE_SHA256: '0'.repeat(64),
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      }
    );
    const exit = once(child, 'exit');
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    try {
      const [code] = await exit;
      assert.equal(code, 1);
      assert.equal(stdout, '');
      assert.equal(stderr.includes('TEST-private-marker'), false);
      assert.deepEqual(readdirSync(root), ['profile.json']);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exit;
      rmSync(root, { recursive: true, force: true });
    }
  }
);

test(
  'captured CLI owns canonical Team effects, frames policy diagnostics, and recovers same receipts',
  { timeout: 15000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-host-')));
    const store = join(root, 'store');
    mkdirSync(store);
    const hostEntry = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    const owner = {
      ownerId: 'TEST-backend',
      revision: 'TEST-revision',
      storageRoot: store,
      profileId: 'TEST-profile',
      protocolVersion: 1 as const,
      buildId: 'TEST-product-host',
      nodeSha256: sha(readFileSync(nodeExecutable)),
      hostEntrySha256: sha(readFileSync(hostEntry)),
    };
    const scope = {
      projectId: 'TEST-project',
      workspaceId: 'TEST-workspace',
      teamId: 'TEST-team-id',
      runId: 'TEST-run',
      memberId: 'human',
      generation: '1',
    };
    const profile: TeamHostProfile = {
      schemaVersion: 1,
      owner,
      principalId: 'captured-human',
      teams: [
        {
          scope,
          binding: { backendId: owner.ownerId, teamId: scope.teamId, teamName: 'test-team' },
          members: [{ memberId: 'alice-id', name: 'alice', role: 'member' }],
          grants: [
            {
              principalId: 'captured-human',
              memberName: 'user',
              permissions: ['read', 'task.write', 'message.write', 'admin'],
            },
          ],
        },
      ],
    };
    const profilePath = join(root, 'profile.json');
    const bytes = JSON.stringify(profile);
    writeFileSync(profilePath, bytes, { mode: 0o600 });
    const binding = { schemaVersion: 1, handleId: 'TEST-handle', owner, scope };
    let counter = 0;
    const start = () => {
      const child = spawn(nodeExecutable, [hostEntry], {
        cwd: root,
        env: {
          HOME: root,
          PATH: dirname(nodeExecutable),
          LEGACY_AGENT_HOST_PROFILE_PATH: profilePath,
          LEGACY_AGENT_HOST_PROFILE_SHA256: sha(bytes),
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const exit = once(child, 'exit');
      const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
      const iterator = lines[Symbol.asyncIterator]();
      let diagnostics = '';
      child.stderr.on('data', (chunk: Buffer) => {
        diagnostics += chunk.toString();
      });
      return {
        child,
        exit,
        diagnostics: () => diagnostics,
        async rpc(method: string, params: unknown): Promise<Record<string, unknown>> {
          const id = ++counter;
          child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
          const line = await iterator.next();
          assert.equal(line.done, false, 'host must answer through NDJSON');
          const frame = JSON.parse(line.value!) as { id: number; result: Record<string, unknown> };
          assert.equal(frame.id, id, 'legacy console output must never become a frame');
          return frame.result;
        },
        async close() {
          child.stdin.end();
          const [code, signal] = await exit;
          assert.equal(code, 0);
          assert.equal(signal, null);
          lines.close();
        },
      };
    };
    let current: ReturnType<typeof start> | undefined;
    try {
      current = start();
      const handshake = await current.rpc('host.handshake', { protocolVersion: 1 });
      assert.equal(handshake.buildId, owner.buildId);
      assert.ok((handshake.capabilities as string[]).includes('team.task'));
      assert.ok(!(handshake.capabilities as string[]).includes('runtime.session'));
      // The actual captured CLI authorizes the immutable original binding name.
      // This read must not require a full product snapshot or invent native runtime presence.
      assert.ok((handshake.capabilities as string[]).includes('team.identity.read'));
      assert.deepEqual(await current.rpc('team.identity.read', {
        commandId: 'TEST-team-identity', binding, payload: {},
      }), { ok: true, value: { kind: 'team_identity', teamName: 'test-team' } });
      assert.deepEqual(
        await current.rpc('team.launch.read', {
          commandId: 'TEST-offline-launch-read',
          binding,
          payload: {},
        }),
        { ok: true, value: null },
        'product-only Host has no invented runtime presence'
      );
      assert.deepEqual(
        await current.rpc('team.launch.start', {
          commandId: 'TEST-offline-launch-start',
          binding,
          payload: { launchId: scope.runId, rosterRevision: 'TEST-revision' },
        }),
        { ok: false, code: 'invalid', outcome: 'rejected', reason: 'runtime-unconfigured' }
      );
      const create = {
        commandId: 'TEST-create',
        binding,
        payload: { operation: 'task.create', payload: { subject: 'Host-owned task' } },
      };
      const beforeProduct = await current.rpc('team.snapshot', {
        commandId: 'TEST-before-create',
        binding,
        payload: {},
      });
      const beforePosition = (
        beforeProduct.value as { feed: { cursor: string; streamId: string; sequence: number } }
      ).feed;
      const first = await current.rpc('team.execute', create);
      assert.equal(first.ok, true);
      const feedAfterCreate = await current.rpc('team.changes.read', {
        commandId: 'TEST-after-create',
        binding,
        payload: { cursor: beforePosition.cursor },
      });
      const sourceEvents = (
        feedAfterCreate.value as { events: { sequence: number; eventId: string }[] }
      ).events;
      assert.deepEqual(
        sourceEvents.map((event) => event.sequence),
        [beforePosition.sequence + 1]
      );
      assert.equal(
        sourceEvents[0]!.eventId,
        beforePosition.streamId + ':' + (beforePosition.sequence + 1)
      );
      assert.deepEqual(await current.rpc('team.execute', create), first);
      assert.deepEqual(
        await current.rpc('team.changes.read', {
          commandId: 'TEST-same-replay',
          binding,
          payload: { cursor: beforePosition.cursor },
        }),
        feedAfterCreate,
        'completed command replay neither repeats product effects nor fabricates a new source event'
      );
      const conflict = await current.rpc('team.execute', {
        ...create,
        payload: { operation: 'task.create', payload: { subject: 'Different intent' } },
      });
      assert.deepEqual(conflict, { ok: false, code: 'conflict', outcome: 'rejected' });
      const forged = await current.rpc('team.execute', {
        ...create,
        commandId: 'TEST-forged',
        binding: { ...binding, owner: { ...owner, storageRoot: root } },
      });
      assert.deepEqual(forged, { ok: false, code: 'forbidden', outcome: 'rejected' });
      const receipt = first.value as { phase: string; effects: { taskId: string } };
      assert.equal(receipt.phase, 'completed');
      const removed = await current.rpc('team.execute', {
        commandId: 'TEST-delete',
        binding,
        payload: {
          operation: 'task.lifecycle',
          payload: { taskId: receipt.effects.taskId, action: 'delete' },
        },
      });
      assert.equal(removed.ok, true);
      assert.equal((removed.value as { phase: string }).phase, 'completed');
      await current.close();
      assert.ok(current.diagnostics().length <= 8192);
      current = start();
      await current.rpc('host.handshake', { protocolVersion: 1 });
      assert.deepEqual(
        await current.rpc('team.execute', create),
        first,
        'restart returns old receipt without recreating Task'
      );
      const listed = await current.rpc('team.tasks.list', {
        commandId: 'TEST-list',
        binding,
        payload: null,
      });
      assert.deepEqual(listed, { ok: true, value: [] });
      const trash = await current.rpc('team.tasks.list', {
        commandId: 'TEST-list-deleted',
        binding,
        payload: { deleted: true },
      });
      assert.equal(trash.ok, true);
      const deleted = trash.value as {
        kind: string;
        teamName: string;
        tasks: { id: string; status: string; deletedAt: string }[];
      };
      assert.equal(deleted.kind, 'deleted-tasks');
      assert.equal(deleted.teamName, 'test-team');
      assert.equal(deleted.tasks.length, 1);
      assert.equal(deleted.tasks[0]!.id, receipt.effects.taskId);
      assert.equal(deleted.tasks[0]!.status, 'deleted');
      assert.ok(deleted.tasks[0]!.deletedAt);
      const snapshot = await current.rpc('team.snapshot', {
        commandId: 'TEST-snapshot',
        binding,
        payload: {},
      });
      assert.equal(snapshot.ok, true);
      const product = snapshot.value as {
        teamName: string;
        members: { name: string }[];
        tasks: unknown[];
        revision: string;
      };
      const restartedFeed = await current.rpc('team.changes.read', {
        commandId: 'TEST-old-cursor-after-restart',
        binding,
        payload: { cursor: beforePosition.cursor },
      });
      assert.equal((restartedFeed.value as { gap: { reason: string } }).gap.reason, 'cursor');
      assert.notEqual(
        (restartedFeed.value as { streamId: string }).streamId,
        beforePosition.streamId
      );
      assert.deepEqual((snapshot.value as { feed: unknown }).feed, {
        cursor: (restartedFeed.value as { cursor: string }).cursor,
        streamId: (restartedFeed.value as { streamId: string }).streamId,
        sequence: (restartedFeed.value as { sequence: number }).sequence,
      });
      assert.equal(product.teamName, 'test-team');
      assert.deepEqual(product.members, [{ name: 'alice', role: 'member' }]);
      assert.deepEqual(product.tasks, []);
      assert.match(product.revision, /^[a-f0-9]{64}$/);
      const changes = await current.rpc('team.changes.read', {
        commandId: 'TEST-product-changes',
        binding,
        payload: {},
      });
      const cursor = (changes.value as { cursor: string }).cursor;
      assert.deepEqual((changes.value as { gap: unknown }).gap, { reason: 'initial' });
      assert.deepEqual(
        await current.rpc('team.changes.read', {
          commandId: 'TEST-product-unchanged',
          binding,
          payload: { cursor },
        }),
        {
          ok: true,
          value: {
            cursor,
            streamId: (changes.value as { streamId: string }).streamId,
            sequence: (changes.value as { sequence: number }).sequence,
            events: [],
          },
        }
      );
      assert.deepEqual(
        await current.rpc('team.changes.read', {
          commandId: 'TEST-forged-feed',
          binding: { ...binding, scope: { ...scope, runId: 'TEST-wrong' } },
          payload: { cursor },
        }),
        { ok: false, code: 'forbidden', outcome: 'rejected' }
      );

      assert.deepEqual(
        await current.rpc('team.snapshot', {
          commandId: 'TEST-forged-snapshot',
          binding: { ...binding, scope: { ...scope, runId: 'TEST-wrong' } },
          payload: {},
        }),
        { ok: false, code: 'forbidden', outcome: 'rejected' }
      );

      // M03: existing real CLI boundary, without SDK/model or a Runtime profile.
      const record = (value: unknown): Record<string, unknown> => {
        assert.ok(value && typeof value === 'object' && !Array.isArray(value));
        return value as Record<string, unknown>;
      };
      const accepted = (reply: Record<string, unknown>): Record<string, unknown> => {
        assert.equal(reply.ok, true, JSON.stringify(reply));
        return record(reply.value);
      };
      assert.equal(profile.runtime, undefined);
      const blobTask = accepted(
        await current.rpc('team.execute', {
          commandId: 'TEST-cold-blob-task',
          binding,
          payload: {
            operation: 'task.create',
            payload: { subject: 'TEST persisted Task/comment blobs' },
          },
        })
      );
      const blobTaskId = String(record(blobTask.effects).taskId);
      const cases = [
        { id: 'TEST-task-blob', bytes: Buffer.from('TEST Task blob survives replacement Host\n') },
        {
          id: 'TEST-comment-blob',
          bytes: Buffer.from('TEST comment blob survives replacement Host\n'),
        },
      ];
      const refs: AttachmentReference[] = [];
      for (const item of cases) {
        const uploaded = accepted(
          await current.rpc('team.attachment.upload', {
            commandId: 'TEST-upload-' + item.id,
            binding,
            payload: {
              uploadId: 'TEST-upload-' + item.id,
              purpose: { kind: 'task', taskId: blobTaskId },
              attachment: {
                id: item.id,
                filename: item.id + '.txt',
                mimeType: 'text/plain',
                size: item.bytes.length,
              },
              digest: sha(item.bytes),
              offset: 0,
              base64: item.bytes.toString('base64'),
            },
          })
        );
        assert.equal(uploaded.nextOffset, null);
        const ref = record(uploaded.reference);
        assert.equal(ref.digest, sha(item.bytes));
        assert.equal(ref.byteLength, item.bytes.length);
        assert.ok(
          typeof ref.artifactId === 'string' &&
            typeof ref.mimeType === 'string' &&
            typeof ref.byteLength === 'number' &&
            typeof ref.digest === 'string'
        );
        refs.push({
          artifactId: ref.artifactId,
          mimeType: ref.mimeType,
          byteLength: ref.byteLength,
          digest: ref.digest,
        });
      }
      accepted(
        await current.rpc('team.execute', {
          commandId: 'TEST-publish-task-blob',
          binding,
          payload: {
            operation: 'task.attachment.add',
            payload: { taskId: blobTaskId, attachment: refs[0]! },
          },
        })
      );
      accepted(
        await current.rpc('team.execute', {
          commandId: 'TEST-publish-comment-blob',
          binding,
          payload: {
            operation: 'task.comment',
            payload: { taskId: blobTaskId, text: 'TEST original comment', attachments: [refs[1]!] },
          },
        })
      );
      const warmTask = accepted(
        await current.rpc('team.task.get', {
          commandId: 'TEST-warm-blob-task',
          binding,
          payload: { taskId: blobTaskId },
        })
      );
      assert.equal((warmTask.attachments as unknown[]).length, 1);
      const warmComments = warmTask.comments as Record<string, unknown>[];
      assert.equal(warmComments.length, 1);
      assert.equal((warmComments[0]!.attachments as unknown[]).length, 1);
      const originalBlobHost = current.child;
      await current.close(); // Held original ChildProcess observes exit0 before replacement.
      current = start();
      assert.notEqual(
        current.child,
        originalBlobHost,
        'a new actual Host child, not an owner-object reopen'
      );
      const coldHandshake = await current.rpc('host.handshake', { protocolVersion: 1 });
      assert.equal(
        (coldHandshake.capabilities as string[]).includes('runtime.member-session'),
        false
      );
      assert.deepEqual(
        await current.rpc('team.launch.read', {
          commandId: 'TEST-cold-blob-no-runtime',
          binding,
          payload: {},
        }),
        { ok: true, value: null }
      );
      const coldTask = accepted(
        await current.rpc('team.task.get', {
          commandId: 'TEST-cold-blob-task-read',
          binding,
          payload: { taskId: blobTaskId },
        })
      );
      assert.deepEqual(
        coldTask,
        warmTask,
        'original Task/comment identities and attachment metadata survive actual Host replacement'
      );
      for (const item of cases) {
        const chunk = accepted(
          await current.rpc('team.task.attachment.read', {
            commandId: 'TEST-cold-read-' + item.id,
            binding,
            payload: { taskId: blobTaskId, attachmentId: item.id, offset: 0 },
          })
        );
        assert.equal(record(chunk.attachment).id, item.id);
        assert.equal(record(chunk.attachment).size, item.bytes.length);
        assert.equal(chunk.offset, 0);
        assert.equal(chunk.nextOffset, null);
        assert.equal(chunk.sha256, sha(item.bytes));
        assert.deepEqual(Buffer.from(String(chunk.base64), 'base64'), item.bytes);
      }
      assert.equal(
        readdirSync(store).includes('runtime-sessions'),
        false,
        'product-only profile creates no Runtime generation/input store'
      );

      await current.close();
      current = undefined;
    } finally {
      if (current && current.child.exitCode === null && current.child.signalCode === null) {
        current.child.kill('SIGKILL');
        await current.exit;
      }
      rmSync(root, { recursive: true, force: true });
    }
  }
);


test('Host disposal retains the real writer lease through management initialization before target or Runtime admission',
  { concurrency: false, timeout: 15_000 }, async t => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-host-preparation-drain-')));
    const release = Promise.withResolvers<void>(), entered = Promise.withResolvers<void>();
    const original = RuntimeSourceIndex.prototype.initializeMetadata;
    let preparations = 0, callbacks = 0, native = 0;
    t.mock.method(RuntimeSourceIndex.prototype, 'initializeMetadata', async function(this: RuntimeSourceIndex) {
      preparations++;
      const value = original.call(this);
      entered.resolve();
      try { await release.promise; return value; } finally { callbacks++; }
    });
    const profile: TeamHostProfile = {
      schemaVersion: 1, owner: { ownerId: 'TEST-owner', profileId: 'TEST-host', revision: 'TEST-revision',
        storageRoot: root, protocolVersion: 1, buildId: 'TEST-build',
        nodeSha256: 'b'.repeat(64), hostEntrySha256: 'c'.repeat(64) },
      principalId: 'TEST-user', teams: [], management: [{
        provider: 'opencode', profileId: 'TEST-management', configRevision: 'TEST-config',
        accountBinding: 'TEST-account', cwd: root,
        executable: { path: nodeExecutable, sha256: 'a'.repeat(64) },
        environment: { HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root },
        endpoint: 'http://127.0.0.1:12345', timeoutMs: 1000,
      }],
    };
    // Metadata initialization observes an existing Header; it cannot create one.
    const setupLease = acquireProfileWriterLease(root);
    try {
      new ManagementFingerprintIdentity(root,
        { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId },
        () => setupLease.assertCurrent(), new FileManagementCommandStore(root)).capture();
    } finally { setupLease.release(); }
    const input = new PassThrough(), output = new PassThrough();
    const returned = Promise.withResolvers<unknown>();
    let frames = '';
    output.on('data', chunk => {
      frames += String(chunk);
      let newline: number;
      while ((newline = frames.indexOf('\n')) !== -1) {
        const frame = JSON.parse(frames.slice(0, newline));
        frames = frames.slice(newline + 1);
        if (frame.id === 2) returned.resolve(frame);
      }
    });
    const host = createTeamHost(profile, { input, output }, {
      createProvider() { native++; return assert.fail('TEST read and disposal cannot allocate a provider'); },
    });
    t.after(async () => {
      release.resolve();
      await host.dispose();
      rmSync(root, { recursive: true, force: true });
    });
    input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'host.handshake', params: { protocolVersion: 1 } }) + '\n');
    input.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'management.catalog',
      params: { profileId: 'TEST-management', configRevision: 'TEST-config', includeModels: false } }) + '\n');
    await Promise.race([entered.promise, returned.promise.then(value =>
      assert.fail('TEST original initialization must reach its barrier: ' + JSON.stringify(value)))]);
    const headerPath = join(root, '.host-fingerprint-identity.json'), header = readFileSync(headerPath);
    let disposed = false;
    const closing = host.dispose().then(result => { disposed = true; return result; });
    try {
      await new Promise<void>(done => setImmediate(done));
      assert.equal(disposed, false);
      assert.equal(callbacks, 0);
      assert.throws(() => acquireProfileWriterLease(root), ProfileWriterUnavailable,
        'another writer cannot enter while the original preparation callback still runs');
      assert.deepEqual([...new FileManagementCommandStore(root).list()], []);
    } finally {
      release.resolve();
      await closing;
    }
    assert.equal(preparations, 1);
    assert.equal(callbacks, 1);
    assert.equal(native, 0);
    assert.deepEqual(readFileSync(headerPath), header);
    const replacement = acquireProfileWriterLease(root);
    replacement.assertCurrent();
    replacement.release();
  });
