// @vitest-environment node
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { FileHostFingerprintIdentity } from '../../../packages/legacy-agent-host/src/adapters/profile/FileHostFingerprintIdentity';
import { ClaudeAuthConversation } from '../../../packages/legacy-agent-host/src/adapters/providers/ClaudeAuthConversation';
import {
  parseClaudeAuthStatus,
  readClaudeAuthorizationUrl,
} from '../../../packages/legacy-agent-host/src/adapters/providers/claudeAuthStatus';
import { ClaudeAuthenticationCoordinator } from '../../../packages/legacy-agent-host/src/composition/ClaudeAuthenticationCoordinator';
import { captureClaudeConnectionFile, PreparedClaudeConnection } from '../../../packages/legacy-agent-host/src/management/claudeConnection';
import { storedManagementCommandSchema } from '../../../packages/legacy-agent-host/src/management/commandRecords';
import { ManagementResourceFence } from '../../../packages/legacy-agent-host/src/management/ManagementResourceFence';
import { OAuthOperationOwner } from '../../../packages/legacy-agent-host/src/management/OAuthOperationOwner';

import type { CapturedNativeProcessFactory } from '../../../packages/legacy-agent-host/src/adapters/providers/capturedNativeProcessFactory';
import type { CapturedProcessPort } from '../../../packages/legacy-agent-host/src/adapters/providers/CapturedProcess';
import type { StoredManagementCommand } from '../../../packages/legacy-agent-host/src/management/commandRecords';
import type { ClaudeManagementProfile } from '../../../packages/legacy-agent-host/src/management/profile';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});
const turn = () => new Promise<void>((done) => setImmediate(done));
async function until(check: () => boolean) {
  for (let i = 0; i < 30 && !check(); i++) await turn();
  expect(check()).toBe(true);
}

function fixture(globalManagement = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-claude-auth-')));
  const home = join(root, 'home'),
    config = join(root, 'config'),
    project = join(root, 'project');
  const cwd = globalManagement ? home : project;
  for (const path of [home, config, project]) mkdirSync(path);
  const profile: ClaudeManagementProfile = {
    provider: 'claude',
    sdkRevision: '0.3.305',
    profileId: 'TEST-claude',
    configRevision: 'TEST-revision',
    accountBinding: 'TEST-account',
    configNamespace: 'custom-directory',
    executable: { path: join(root, 'TEST-no-native-executable'), sha256: 'a'.repeat(64) },
    cwd,
    environment: { HOME: home, CLAUDE_CONFIG_DIR: config, PATH: '/TEST/no-native-path' },
    timeoutMs: 1000,
  };
  let authMethod = 'claude.ai';
  let statusFields: Record<string, unknown> = {}, statusExit: number | null | undefined;
  let beforeStatus: (() => void) | undefined, afterStop: (() => void) | undefined;
  const retainedClosures: (() => Promise<unknown>)[] = [];
  let current = true,
    loggedIn = false,
    closed = false,
    closeCalls = 0;
  const launches: {
    args: string[];
    child: EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough };
    input: string[];
  }[] = [];
  const processPort: CapturedProcessPort = {
    launch(request) {
      expect(current && !closed).toBe(true);
      expect(request.command).toBe(profile.executable.path);
      expect(request.cwd).toBe(cwd);
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        stdin: new PassThrough(),
      });
      const input: string[] = [];
      child.stdin.on('data', (chunk: Buffer) => input.push(chunk.toString()));
      launches.push({ args: request.args, child, input });
      if (request.args[1] === 'status')
        queueMicrotask(() => {
          beforeStatus?.();
          child.stdout.write(
            JSON.stringify({
              loggedIn,
              authMethod: loggedIn ? authMethod : 'none',
              apiProvider: 'firstParty',
              configDirectory: config,
              ...statusFields,
            })
          );
          child.emit('close', statusExit === undefined ? (loggedIn ? 0 : 1) : statusExit);
        });
      return child as unknown as ChildProcessWithoutNullStreams;
    },
    seal() {
      closed = true;
    },
    isRunning: () => !closed,
    async confirmStopped() {
      closeCalls++;
      for (const row of launches) row.child.emit('close', null);
      afterStop?.();
      return true;
    },
  };
  let conversation: ClaudeAuthConversation | undefined;
  const records = new Map<string, StoredManagementCommand>();
  const owner = new OAuthOperationOwner({
    store: {
      read: (id) => records.get(id),
      list: () => records.values(),
      write: (record) => {
        records.set(record.commandId, storedManagementCommandSchema.parse(structuredClone(record)));
      },
    },
    fence: new ManagementResourceFence([]),
    assertWriter() {
      if (!current) throw new Error('TEST original owner revoked');
    },
    select: () => ({
      profileId: profile.profileId,
      configRevision: profile.configRevision,
      selectionDigest: 'b'.repeat(64),
      resourceId: 'c'.repeat(64),
    }),
    prepare: () => {
      conversation = new ClaudeAuthConversation(
        profile,
        () => current,
        () => processPort
      );
      return conversation;
    },
  });
  const scope = {
    operationId: 'TEST-original-auth',
    profileId: profile.profileId,
    configRevision: profile.configRevision,
  };
  const start = () => owner.start({ ...scope, providerId: 'anthropic', methodIndex: 0 });
  const login = () => launches.find((row) => row.args[1] === 'login')!;
  cleanups.push(async () => {
    current = true;
    await Promise.allSettled([owner.close(), ...retainedClosures.map(close => close())]);
    rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    project,
    config,
    profile,
    owner,
    records,
    scope,
    start,
    launches,
    login,
    processPort,
    closeCalls: () => closeCalls,
    isCurrent: () => current,
    closeWith: (close: () => Promise<unknown>) => { retainedClosures.push(close); },
    authMethod: (value: string) => { authMethod = value; },
    nativeStatus: (fields: Record<string, unknown>, exit?: number | null) => { statusFields = fields; statusExit = exit; },
    beforeStatus: (callback: () => void) => { beforeStatus = callback; },
    afterStop: (callback: () => void) => { afterStop = callback; },
    revoke: () => {
      current = false;
    },
    authorize: async () => {
      await start();
      await until(() => !!login());
      login().child.stdout.write(
        "Opening browser to sign in…\nIf the browser didn't open, visit: https://TEST.invalid/authorize?state=TEST-original\nPaste code here if prompted > "
      );
      await until(() => owner.read(scope)?.phase === 'waiting-for-code');
    },
    finish: () => {
      loggedIn = true;
      login().child.emit('close', 0);
    },
    setAuthenticated: (value: boolean) => {
      loggedIn = value;
    },
    conversation: () => conversation!,
  };
}

describe('captured official Claude sign-in', () => {
  it('admits before allocation, uses exact native commands, and completes a manual code under its original command', async () => {
    const f = fixture();
    await f.authorize();
    expect(f.launches.map((row) => row.args)).toEqual([
      ['auth', 'status', '--json'],
      ['auth', 'login', '--claudeai'],
    ]);
    expect(f.owner.authorization(f.scope)).toMatchObject({ browserOwner: 'native' });
    const completing = await f.owner.complete({
      ...f.scope,
      commandId: 'TEST-original-code',
      code: 'TEST-code#TEST-original',
    });
    expect(completing.phase).toBe('completing');
    expect(f.login().input).toEqual(['TEST-code#TEST-original\n']);
    f.finish();
    await until(() => f.owner.read(f.scope)?.phase === 'completed');
    expect(
      (() => {
        const row = f.records.get(f.scope.operationId);
        return row?.kind === 'oauth' ? row.completionCommandId : undefined;
      })()
    ).toBe('TEST-original-code');
    expect(JSON.stringify([...f.records.values()])).not.toContain('TEST-code');
    expect(f.closeCalls()).toBe(1);
  });

  it('settles browser completion without requiring an empty code or a second native sign-in', async () => {
    const f = fixture();
    await f.authorize();
    f.finish();
    await until(() => f.owner.read(f.scope)?.phase === 'completed');
    expect(
      (() => {
        const row = f.records.get(f.scope.operationId);
        return row?.kind === 'oauth' ? row.completionCommandId : undefined;
      })()
    ).toMatch(/^native:[a-f0-9]{64}$/u);
    expect(f.login().input).toEqual([]);
    await f.start();
    expect(f.launches.filter((row) => row.args[1] === 'login')).toHaveLength(1);
  });

  it('cancel fences a late native success and never launches a replacement status or login', async () => {
    const f = fixture();
    await f.authorize();
    expect((await f.owner.cancel(f.scope)).phase).toBe('cancelled');
    f.finish();
    await turn();
    expect(f.owner.read(f.scope)?.phase).toBe('cancelled');
    expect(f.launches).toHaveLength(2);
    expect(f.owner.authorization(f.scope)).toBeNull();
  });

  it('revocation and config-directory replacement cannot grant or write a code', async () => {
    const f = fixture();
    await f.authorize();
    renameSync(f.config, `${f.config}-original`);
    mkdirSync(f.config);
    await expect(
      f.conversation().complete('TEST-code#TEST-original', new AbortController().signal)
    ).rejects.toThrow();
    f.revoke();
    f.finish();
    await turn();
    expect(f.login().input).toEqual([]);
    expect(f.records.get(f.scope.operationId)?.phase).not.toBe('completed');
  });

  it('refuses environment-managed auth before even reading native credentials', async () => {
    const f = fixture();
    const conversation = new ClaudeAuthConversation(
      {
        ...f.profile,
        environment: { ...f.profile.environment, ANTHROPIC_API_KEY: 'TEST-private' },
      },
      () => true,
      () => f.processPort
    );
    await expect(conversation.authorize(undefined, new AbortController().signal)).rejects.toThrow();
    expect(f.launches).toEqual([]);
    await conversation.close();
  });

  it('signs out using only the original captured native command and confirms that namespace afterward', async () => {
    const f = fixture();
    f.setAuthenticated(true);
    const conversation = new ClaudeAuthConversation(
      f.profile,
      () => true,
      () => f.processPort
    );
    const result = conversation.forget(new AbortController().signal);
    await until(() => f.launches.some((row) => row.args[1] === 'logout'));
    f.setAuthenticated(false);
    f.launches.find((row) => row.args[1] === 'logout')!.child.emit('close', 0);
    expect(await result).toBe(true);
    expect(f.launches.map((row) => row.args)).toEqual([
      ['auth', 'status', '--json'],
      ['auth', 'logout'],
      ['auth', 'status', '--json'],
    ]);
    expect(f.closeCalls()).toBe(1);
  });

  it('refuses a status from another namespace or a contradictory authentication/exit result', () => {
    const f = fixture();
    const status = {
      loggedIn: true,
      authMethod: 'claude.ai',
      apiProvider: 'firstParty',
      configDirectory: f.config,
    };
    expect(parseClaudeAuthStatus(JSON.stringify(status), 0, f.config)).toMatchObject({
      loggedIn: true,
    });
    expect(() =>
      parseClaudeAuthStatus(
        JSON.stringify({ ...status, configDirectory: f.profile.cwd }),
        0,
        f.config
      )
    ).toThrow();
    expect(() => parseClaudeAuthStatus(JSON.stringify(status), 1, f.config)).toThrow();
    expect(() =>
      parseClaudeAuthStatus(JSON.stringify({ ...status, apiProvider: 'gateway' }), 0, f.config)
    ).toThrow();
  });
});

it('recognizes only the native sign-in prompt through styling without forwarding terminal control output', () => {
  const url = 'https://TEST.invalid/authorize?state=TEST-original';
  expect(
    readClaudeAuthorizationUrl(
      `\u001b[32mIf the browser didn't open, visit: \u001b]8;;${url}\u0007${url}\u001b]8;;\u0007\u001b[0m`
    )
  ).toBe('https://test.invalid/authorize?state=TEST-original');
  expect(readClaudeAuthorizationUrl(`Diagnostic reference: ${url}`)).toBeUndefined();
  expect(() =>
    readClaudeAuthorizationUrl('Sign in at: https://user:secret@TEST.invalid/auth')
  ).toThrow();
});

it('records only an allowlisted private cleanup refusal while retaining the original held result', async () => {
  const f = fixture();
  f.processPort.confirmStopped = async () => false;
  const lines: string[] = [];
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(chunk => { lines.push(String(chunk)); return true; });
  try {
    const conversation = new ClaudeAuthConversation(f.profile, () => true, () => f.processPort);
    await expect(conversation.read(new AbortController().signal)).rejects.toMatchObject({ code: 'held' });
    expect(f.launches.map(row => row.args)).toEqual([['auth', 'status', '--json']]);
    const prefix = 'legacy-agent-host: claude-management ';
    const retained = lines.filter(line => line.startsWith(prefix)).map(line => JSON.parse(line.slice(prefix.length)));
    expect(retained).toEqual([{ profileHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      namespaceHash: expect.stringMatching(/^[a-f0-9]{64}$/), commandHash: null, stage: 'auth-cleanup', code: 'cleanup-unconfirmed' }]);
    expect(JSON.stringify(retained)).not.toContain(f.root);
    expect(JSON.stringify(retained)).not.toContain(f.profile.profileId);
  } finally { stderr.mockRestore(); }
});


async function directConnectionFixture(mode: 'api_key' | 'compatible' = 'api_key') {
  const f = fixture(true), configFile = join(f.root, 'TEST-app-settings'), keyFile = join(f.root, 'TEST-app-vault');
  writeFileSync(configFile, 'TEST exact selected API-key settings');
  writeFileSync(keyFile, 'TEST encrypted original API-key bytes');
  const current = () => { if (!f.isCurrent()) throw new Error('TEST original owner revoked'); };
  const identity = new FileHostFingerprintIdentity(f.root,
    { ownerId: 'TEST-auth-owner', profileId: 'TEST-auth-host' }, current).createInitial(current);
  const common = { version: 1, projectPath: f.project,
    credential: { source: 'app-vault', id: 'TEST-original-user-key' },
    configFile: captureClaudeConnectionFile(configFile), keyFile: captureClaudeConnectionFile(keyFile) };
  const connection = await PreparedClaudeConnection.prepare(mode === 'api_key'
    ? { ...common, mode, apiKey: 'TEST-private-selected-key' }
    : { ...common, mode, baseUrl: 'http://127.0.0.1:18439', authToken: 'TEST-compatible-token' },
    identity, current);
  const profile = { ...f.profile, claudeConnection: connection.reference };
  const createProcess = vi.fn<CapturedNativeProcessFactory>((selected, canAllocate) => {
    expect(canAllocate()).toBe(true);
    expect(selected.environment).toEqual({ ...f.profile.environment, ANTHROPIC_API_KEY: 'TEST-private-selected-key' });
    expect(selected).toMatchObject({ claudeConnection: connection.reference });
    return f.processPort;
  });
  const readInput = { profileId: profile.profileId, configRevision: profile.configRevision };
  const target = { ...readInput, selectionDigest: 'b'.repeat(64), resourceId: 'c'.repeat(64) };
  const coordinator = new ClaudeAuthenticationCoordinator([profile], () => target, current, createProcess);
  f.closeWith(() => coordinator.close());
  f.authMethod('api_key');
  return { ...f, profile, connection, coordinator, createProcess, target, readInput,
    rotate: () => writeFileSync(keyFile, 'TEST encrypted rotated API-key bytes'),
    read: () => coordinator.read(readInput, createProcess, connection) };
}

it.each([true, false])('reads actual direct-key native status loggedIn=%s without offering subscription mutations', async loggedIn => {
  const f = await directConnectionFixture();
  f.setAuthenticated(loggedIn);
  expect(await f.read()).toEqual({ profileId: f.profile.profileId, configRevision: f.profile.configRevision,
    loggedIn, authMethod: loggedIn ? 'api_key' : 'none', canLogin: false, canLogout: false });
  expect(f.profile.cwd).not.toBe(f.connection.reference.projectPath);
  expect(f.connection.reference.projectPath).toBe(f.project);
  expect(f.createProcess).toHaveBeenCalledTimes(1);
  expect(f.launches.map(row => row.args)).toEqual([['auth', 'status', '--json']]);
  expect(f.closeCalls()).toBe(1);
  expect(JSON.stringify(f.profile)).not.toContain('TEST-private-selected-key');
});

it.each(['claude.ai', 'oauth_token', 'api_key_helper', 'third_party']) (
  'a selected direct key cannot publish native %s authentication from another account method', async method => {
    const f = await directConnectionFixture();
    f.setAuthenticated(true); f.authMethod(method);
    await expect(f.read()).rejects.toMatchObject({ code: 'held' });
    expect(f.launches.map(row => row.args)).toEqual([['auth', 'status', '--json']]);
    expect(f.closeCalls()).toBe(1);
  }
);

it.each(['namespace', 'exit', 'provider'])('direct-key status retains the original native %s guard', async invalid => {
  const f = await directConnectionFixture(); f.setAuthenticated(true);
  f.nativeStatus(invalid === 'namespace' ? { configDirectory: f.profile.cwd }
    : invalid === 'provider' ? { apiProvider: 'gateway' } : {}, invalid === 'exit' ? 1 : undefined);
  await expect(f.read()).rejects.toMatchObject({ code: 'held' });
  expect(f.closeCalls()).toBe(1);
});

it.each(['status', 'cleanup'])('rotation during direct-key %s refuses the result and retains original custody', async phase => {
  const f = await directConnectionFixture(); f.setAuthenticated(true);
  if (phase === 'status') f.beforeStatus(f.rotate); else f.afterStop(f.rotate);
  await expect(f.read()).rejects.toMatchObject({ code: 'held' });
  expect(f.launches).toHaveLength(1);
  expect(f.closeCalls()).toBe(1);
});

it.each(['missing', 'mismatch', 'scope', 'compatible'])('native auth refuses a %s direct attachment before process construction', async invalid => {
  const f = await directConnectionFixture(invalid === 'compatible' ? 'compatible' : 'api_key');
  if (invalid === 'missing') await expect(f.coordinator.read(f.readInput, f.createProcess)).rejects.toMatchObject({ code: 'held' });
  else {
    const profile = invalid === 'mismatch' ? { ...f.profile,
      claudeConnection: { ...f.connection.reference, fingerprint: 'd'.repeat(64) } }
      : invalid === 'scope' ? { ...f.profile, claudeConnection: { ...f.connection.reference,
        projectPath: join(f.root, 'TEST-other-project') } } : f.profile;
    expect(() => new ClaudeAuthConversation(profile, f.isCurrent, f.createProcess, f.connection)).toThrow();
  }
  expect(f.createProcess).not.toHaveBeenCalled();
  expect(f.launches).toEqual([]);
});

it.each(['login', 'logout'])('connection-bearing profiles cannot enter original native %s by falling back to base environment', async action => {
  const f = await directConnectionFixture();
  if (action === 'login') expect(() => f.coordinator.prepare({ ...f.scope, providerId: 'anthropic', methodIndex: 0 }))
    .toThrow();
  else await expect(f.coordinator.forget({ ...f.scope, providerId: 'anthropic' }, f.target)).rejects.toMatchObject({ code: 'held' });
  expect(f.createProcess).not.toHaveBeenCalled();
  expect(f.launches).toEqual([]);
});

it.each(['login', 'logout'])('a prepared direct read conversation cannot perform native %s', async action => {
  const f = await directConnectionFixture();
  const conversation = new ClaudeAuthConversation(f.profile, f.isCurrent, f.createProcess, f.connection);
  f.closeWith(() => conversation.close());
  const signal = new AbortController().signal;
  await expect(action === 'login' ? conversation.authorize(undefined, signal) : conversation.forget(signal))
    .rejects.toMatchObject({ code: 'invalid' });
  expect(f.launches).toEqual([]);
  expect(await conversation.close()).toBe(true);
});
