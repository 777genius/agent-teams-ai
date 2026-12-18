import assert from 'node:assert/strict';
import childProcess, { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { createClaudeMemberProvider } from '../dist/adapters/providers/ClaudeMemberProvider.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { startTeamMcpEndpoint } from '../dist/mcp/endpoint.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import type { MemberProvider } from '../dist/adapters/providers/MemberProvider.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { RuntimeBinding } from '../dist/runtime/contracts.js';
import type { DriverFactory, Event, OpenConfig, Session } from '@agent-teams/provider-session-contracts';

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const binding = (generation = 'generation-1'): RuntimeBinding => ({
  backendId: 'TEST-backend', teamId: 'TEST-team', runId: 'TEST-run', memberId: 'alice', generation,
});
const config = (generation = 1): OpenConfig => ({
  tenantId: 'TEST-tenant', projectId: 'TEST-project', sessionId: 'TEST-session', generation,
  configRevision: 'TEST-revision', requiredCapabilities: ['session.conversation'],
});

/** The original lead: native-ready, never given a turn, checkpointed at Stop. */
class TurnlessSession implements Session {
  private ended: (() => void) | undefined;
  readonly sessionRef: string;
  private readonly nativeSession: string;
  constructor(sessionRef: string, nativeSession: string) {
    this.sessionRef = sessionRef;
    this.nativeSession = nativeSession;
  }
  submit: Session['submit'] = async () => { throw new Error('TEST turnless lead never accepts a turn'); };
  async *observe(): AsyncIterable<Event> {
    await new Promise<void>((resolve) => { this.ended = resolve; });
  }
  respondToInteraction: Session['respondToInteraction'] = async () => ({ ok: true, value: undefined });
  interrupt: Session['interrupt'] = async () => ({ ok: true, value: { requested: true, terminal: 'unconfirmed' } });
  checkReadiness: Session['checkReadiness'] = async () => ({ ok: true, value: undefined });
  checkpoint: Session['checkpoint'] = () => ({ ok: true, value: {
    version: 1, engine: '0.3.305', nativeSession: this.nativeSession, compatibility: sha('TEST-original-config'),
  } });
  close: Session['close'] = async () => {
    this.ended?.();
    return { logicallyClosed: true, cleanup: 'confirmed' };
  };
}

async function setup(t: { after(fn: () => Promise<void>): void }, options: {
  transcript: boolean; turnless: boolean;
}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-claude-turnless-')));
  const executable = join(root, 'claude');
  const source = `#!${process.execPath}\nprocess.exit(7);\n`;
  await writeFile(executable, source, { mode: 0o700 });
  await chmod(executable, 0o700);
  const nativeSession = randomUUID();
  // The lead's native project directory exists (SessionStart ran) but holds no transcript.
  const project = join(root, 'projects', '-TEST-workspace');
  await mkdir(join(project, nativeSession, 'tool-results'), { recursive: true });
  if (options.transcript) await writeFile(join(project, `${nativeSession}.jsonl`), '{}\n');
  const profile: RuntimeMemberProfile = {
    provider: 'claude', teamId: 'TEST-team', memberId: 'alice', principalId: 'alice-session',
    sessionId: 'TEST-session', generation: 2, configRevision: 'TEST-revision', cwd: root,
    model: 'TEST-model', accountBinding: 'TEST-account',
    executable: { path: executable, sha256: sha(source) },
    environment: { HOME: root, CLAUDE_CONFIG_DIR: root, PATH: '/usr/bin:/bin' },
    nativeTools: [], autoAllowedTools: [],
    limits: { queuedInputs: 1, inputBytes: 1024, outputBytes: 1024, outputEvents: 10,
      pendingInteractions: 1, timeoutMs: 2000 },
  };
  const teamBinding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-turnless' };
  const delivery = { ...teamBinding, runId: 'TEST-run', memberId: 'alice', generation: 'generation-2' };
  const owner = createFilesystemTeamOwner({
    root: join(root, 'team'), binding: teamBinding,
    members: [{ memberId: 'alice', name: 'team-lead', role: 'lead', delivery }],
    grants: [{ principalId: profile.principalId, memberName: 'team-lead',
      permissions: ['read', 'task.write', 'message.write'] }],
  });
  const connection = owner.connect(profile.principalId);
  const endpoint = await startTeamMcpEndpoint({ connection, binding: delivery,
    expiresAtMs: Date.now() + 60_000, isCurrentBinding: () => true });
  const spawned: string[][] = [];
  const providers: MemberProvider[] = [];
  const store = new FileRuntimeStore(join(root, 'runtime'));
  const driverFactory: DriverFactory = {
    async open(request) {
      if (request.checkpointRef === undefined)
        return { driver: new TurnlessSession(request.sessionId, nativeSession), capabilities: ['session.conversation'] };
      const provider = createClaudeMemberProvider({
        profile, request, endpoint, connection, instructions: 'TEST lead instructions',
        isCurrent: () => true, canAllocate: () => true,
        readCheckpoint: (reference, selected) => runtime.readCheckpoint(reference, selected),
        ...(options.turnless ? { proveTurnlessCheckpoint: () => true } : {}),
        onProgress: () => {},
      });
      providers.push(provider);
      return provider.factory.open(request);
    },
  };
  const runtime = new RuntimeOwner({ store, checkpoints: store, driverFactory, profileId: 'TEST-profile',
    hostIncarnation: 'TEST-host', authorize: () => true, canDispatch: () => true });
  const originalSpawn = childProcess.spawn;
  t.after(async () => {
    for (const provider of providers) { provider.seal(); await provider.cleanup(); }
    await endpoint.close();
    await tick();
    await rm(root, { recursive: true, force: true });
  });
  return {
    runtime, providers, spawned, nativeSession,
    mockSpawn(context: { mock: { method: typeof import('node:test').mock.method } }) {
      context.mock.method(childProcess, 'spawn', ((...args: Parameters<typeof spawn>) => {
        spawned.push([...(args[1] as readonly string[])]);
        return originalSpawn(...args);
      }) as typeof spawn);
      syncBuiltinESMExports();
    },
  };
}

async function stoppedCheckpoint(runtime: RuntimeOwner): Promise<string> {
  await runtime.openSession({ binding: binding(), config: config() });
  const stopped = await runtime.stopSession(binding());
  assert.equal(stopped.phase, 'closed');
  assert.equal(stopped.custody, 'released');
  assert.deepEqual(stopped.inputs, [], 'the original lead never accepted a turn');
  const reference = stopped.checkpoints?.find((item) => item.status === 'published')?.reference;
  assert.ok(reference, 'Stop published the turnless lead checkpoint');
  return reference;
}

const restore = (reference: string) => ({
  sourceBinding: binding(), reference, binding: binding('generation-2'), config: config(2),
});

test('a pre-allocation Claude restore refusal settles released, so Stop and its retry confirm without manual cleanup',
  { skip: process.platform === 'win32', timeout: 30_000 }, async (t) => {
    const f = await setup(t, { transcript: false, turnless: false });
    f.mockSpawn(t);
    try {
      const reference = await stoppedCheckpoint(f.runtime);
      const refused = await f.runtime.restoreSession(restore(reference));
      assert.equal(f.spawned.length, 0, 'the refused restore never launched a native process');
      assert.equal(refused.phase, 'closed', 'a proved refusal is not unknown custody');
      assert.equal(refused.custody, 'released');
      assert.equal(refused.sealed, true);
      assert.equal(refused.nativeReady, false);
      assert.equal(refused.diagnostic, 'open-refused');
      for (const attempt of [1, 2]) {
        const stopped = await f.runtime.stopSession(binding('generation-2'), undefined, `TEST-stop-${attempt}`);
        assert.equal(stopped.phase, 'closed', `Stop ${attempt} confirms`);
        assert.equal(stopped.custody, 'released');
      }
      assert.equal(await f.providers[0]!.cleanup(), true);
    } finally {
      t.mock.restoreAll(); syncBuiltinESMExports();
    }
  });

test('a turnless lead checkpoint without native history resumes as a fresh native session, never --resume',
  { skip: process.platform === 'win32', timeout: 30_000 }, async (t) => {
    const f = await setup(t, { transcript: false, turnless: true });
    f.mockSpawn(t);
    try {
      const reference = await stoppedCheckpoint(f.runtime);
      await f.runtime.restoreSession(restore(reference));
      assert.equal(f.spawned.length, 1, 'the restore launched one native session');
      const args = f.spawned[0]!;
      assert.equal(args.some((arg) => arg.startsWith('--resume')), false, 'no history exists to resume');
      const fresh = args.filter((arg) => arg.startsWith('--session-id='));
      assert.equal(fresh.length, 1, 'a fresh native session was requested');
      assert.notEqual(fresh[0], `--session-id=${f.nativeSession}`, 'the turnless native session id is not reused');
    } finally {
      t.mock.restoreAll(); syncBuiltinESMExports();
    }
  });

test('a turnless Host source with an existing native transcript never opens fresh',
  { skip: process.platform === 'win32', timeout: 30_000 }, async (t) => {
    const f = await setup(t, { transcript: true, turnless: true });
    f.mockSpawn(t);
    try {
      const reference = await stoppedCheckpoint(f.runtime);
      const restored = await f.runtime.restoreSession(restore(reference));
      assert.equal(f.spawned.some((args) => !args.some((arg) => arg.startsWith('--resume'))), false,
        'native history present: only the original checkpoint path may open');
      assert.notEqual(restored.diagnostic, undefined);
    } finally {
      t.mock.restoreAll(); syncBuiltinESMExports();
    }
  });
