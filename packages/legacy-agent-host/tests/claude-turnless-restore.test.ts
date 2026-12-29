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
import { turnlessRuntimeLineage } from '../dist/composition/turnlessRuntimeLineage.js';
import { startTeamMcpEndpoint } from '../dist/mcp/endpoint.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import type { MemberProvider } from '../dist/adapters/providers/MemberProvider.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { RuntimeBinding } from '../dist/runtime/contracts.js';
import type {
  DriverFactory,
  Event,
  OpenConfig,
  Session,
} from '@agent-teams/provider-session-contracts';

// Windows is skipped: the fake native CLI is a POSIX shebang script and Windows Claude custody
// requires the owned service broker, which this provider-level fixture cannot start.
const POSIX_ONLY = { skip: process.platform === 'win32', timeout: 60_000 };
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const binding = (generation = 'generation-1'): RuntimeBinding => ({
  backendId: 'TEST-backend',
  teamId: 'TEST-team',
  runId: 'TEST-run',
  memberId: 'alice',
  generation,
});
const config = (generation = 1): OpenConfig => ({
  tenantId: 'TEST-tenant',
  projectId: 'TEST-project',
  sessionId: 'TEST-session',
  generation,
  configRevision: 'TEST-revision',
  requiredCapabilities: ['session.conversation'],
});

/** Minimal stream-json peer: answers SDK control requests so the native session becomes ready. */
const FAKE_CLAUDE = `#!${process.execPath}
const readline = require('node:readline');
const arg = process.argv.find((value) => value.startsWith('--allowedTools=')) || '';
const tools = arg.slice('--allowedTools='.length).split(',').filter(Boolean)
  .map((name) => ({ name: name.replace(/^mcp__team__/, '') }));
const out = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  if (message.type !== 'control_request') return;
  const subtype = message.request && message.request.subtype;
  const response = subtype === 'initialize'
    ? { commands: [], output_style: 'default', available_output_styles: ['default'], models: [], account: {} }
    : subtype === 'mcp_status' ? { mcpServers: [{ name: 'team', status: 'connected', tools }] } : {};
  out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response } });
}).on('close', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
`;

/** The original member generation; it completes every admitted input immediately. */
class SourceSession implements Session {
  private readonly queue: Event[] = [];
  private wake: (() => void) | undefined;
  private ended = false;
  readonly sessionRef: string;
  private readonly nativeSession: string;
  constructor(sessionRef: string, nativeSession: string) {
    this.sessionRef = sessionRef;
    this.nativeSession = nativeSession;
  }
  submit: Session['submit'] = async (input) => {
    this.queue.push({
      sessionRef: this.sessionRef,
      inputId: input.inputId,
      operationRef: input.operationRef,
      kind: 'result',
      outcome: 'succeeded',
    });
    this.wake?.();
    return {
      ok: true,
      value: {
        inputId: input.inputId,
        operationRef: input.operationRef,
        delivery: 'client-consumed',
        providerAcceptance: 'unknown',
      },
    };
  };
  async *observe(): AsyncIterable<Event> {
    for (;;) {
      const event = this.queue.shift();
      if (event) {
        yield event;
        continue;
      }
      if (this.ended) return;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }
  respondToInteraction: Session['respondToInteraction'] = async () => ({
    ok: true,
    value: undefined,
  });
  interrupt: Session['interrupt'] = async () => ({
    ok: true,
    value: { requested: true, terminal: 'unconfirmed' },
  });
  checkReadiness: Session['checkReadiness'] = async () => ({ ok: true, value: undefined });
  checkpoint: Session['checkpoint'] = () => ({
    ok: true,
    value: {
      version: 1,
      engine: '0.3.305',
      nativeSession: this.nativeSession,
      compatibility: sha('TEST-original-config'),
    },
  });
  close: Session['close'] = async () => {
    this.ended = true;
    this.wake?.();
    return { logicallyClosed: true, cleanup: 'confirmed' };
  };
}

type Transcript = 'absent' | 'selected-cwd' | 'foreign-cwd';

async function setup(
  t: { after(fn: () => Promise<void>): void },
  transcript: Transcript,
  /** This restore generation simulates a native --resume that reported a new session id. */
  nativeResumeAt?: { generation: number; nativeSession: string },
  /** Every generation is the real provider; later ones select this profile. */
  selection?: { next(base: RuntimeMemberProfile): RuntimeMemberProfile; proven: boolean }
) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-claude-turnless-')));
  const executable = join(root, 'claude');
  await writeFile(executable, FAKE_CLAUDE, { mode: 0o700 });
  await chmod(executable, 0o700);
  const nativeSession = randomUUID();
  // The lead's native project directory exists (SessionStart ran) but may hold no transcript.
  const project = join(root, 'projects', '-TEST-workspace');
  await mkdir(join(project, nativeSession, 'tool-results'), { recursive: true });
  if (transcript !== 'absent')
    await writeFile(
      join(project, `${nativeSession}.jsonl`),
      JSON.stringify({
        type: 'user',
        sessionId: nativeSession,
        isSidechain: false,
        cwd: transcript === 'selected-cwd' ? root : '/TEST-foreign-cwd',
        message: { role: 'user', content: 'TEST' },
      }) + '\n'
    );
  const base: RuntimeMemberProfile = {
    provider: 'claude',
    teamId: 'TEST-team',
    memberId: 'alice',
    principalId: 'alice-session',
    sessionId: 'TEST-session',
    generation: 1,
    configRevision: 'TEST-revision',
    cwd: root,
    model: 'TEST-model',
    accountBinding: 'TEST-account',
    executable: { path: executable, sha256: sha(FAKE_CLAUDE) },
    environment: { HOME: root, CLAUDE_CONFIG_DIR: root, PATH: '/usr/bin:/bin' },
    nativeTools: [],
    autoAllowedTools: [],
    limits: {
      queuedInputs: 1,
      inputBytes: 1024,
      outputBytes: 1024,
      outputEvents: 10,
      pendingInteractions: 1,
      timeoutMs: 5000,
    },
  };
  const teamBinding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-turnless' };
  const delivery = {
    ...teamBinding,
    runId: 'TEST-run',
    memberId: 'alice',
    generation: 'generation-2',
  };
  const owner = createFilesystemTeamOwner({
    root: join(root, 'team'),
    binding: teamBinding,
    members: [{ memberId: 'alice', name: 'team-lead', role: 'lead', delivery }],
    grants: [
      {
        principalId: base.principalId,
        memberName: 'team-lead',
        permissions: ['read', 'task.write', 'message.write'],
      },
    ],
  });
  const connection = owner.connect(base.principalId);
  const endpoint = await startTeamMcpEndpoint({
    connection,
    binding: delivery,
    expiresAtMs: Date.now() + 120_000,
    isCurrentBinding: () => true,
  });
  const spawned: string[][] = [];
  const providers: MemberProvider[] = [];
  const store = new FileRuntimeStore(join(root, 'runtime'));
  let source = binding();
  const driverFactory: DriverFactory = {
    async open(request) {
      if (request.checkpointRef === undefined && !selection)
        return {
          driver: new SourceSession(request.sessionId, nativeSession),
          capabilities: ['session.conversation'],
        };
      if (request.generation === nativeResumeAt?.generation)
        return {
          driver: new SourceSession(request.sessionId, nativeResumeAt.nativeSession),
          capabilities: ['session.conversation'],
        };
      const provider = createClaudeMemberProvider({
        profile: selection && request.checkpointRef !== undefined
          ? { ...selection.next(structuredClone(base)), generation: request.generation }
          : { ...base, generation: request.generation },
        ...(selection?.proven && request.checkpointRef !== undefined
          ? { restored: { profile: base,
              attachments: { model: base.model, revision: 'TEST-policy', mimeTypes: [] } } }
          : {}),
        request,
        // Every launch has its own Team URL.
        endpoint: selection ? { ...endpoint, url: `${endpoint.url}?TEST=${request.generation}` } : endpoint,
        connection,
        instructions: 'TEST lead instructions',
        isCurrent: () => true,
        canAllocate: () => true,
        readCheckpoint: (reference, selected) => runtime.readCheckpoint(reference, selected),
        // The real lineage proof and trusted per-link checkpoint reads over released Runtime records.
        proveTurnlessCheckpoint: (reference) => {
          if (selection) return undefined;
          const observed = runtime.readCapturedSession(source);
          if (!observed.record || observed.attached) return undefined;
          return turnlessRuntimeLineage(observed.record, reference, (value) =>
            runtime.readCapturedSession(value)
          )?.map(
            (item) =>
              (
                runtime.readLineageCheckpoint(item.binding, item.reference) as {
                  nativeSession: string;
                }
              ).nativeSession
          );
        },
        onProgress: () => {},
      });
      providers.push(provider);
      return provider.factory.open(request);
    },
  };
  const runtime = new RuntimeOwner({
    store,
    checkpoints: store,
    driverFactory,
    profileId: 'TEST-profile',
    hostIncarnation: 'TEST-host',
    authorize: () => true,
    canDispatch: () => true,
  });
  const originalSpawn = childProcess.spawn;
  t.after(async () => {
    for (const provider of providers) {
      provider.seal();
      await provider.cleanup();
    }
    await endpoint.close();
    await tick();
    await rm(root, { recursive: true, force: true });
  });
  return {
    runtime,
    spawned,
    nativeSession,
    providers,
    mockSpawn(context: { mock: { method: typeof import('node:test').mock.method } }) {
      context.mock.method(childProcess, 'spawn', ((...args: Parameters<typeof spawn>) => {
        spawned.push([...(args[1] as readonly string[])]);
        return originalSpawn(...args);
      }) as typeof spawn);
      syncBuiltinESMExports();
    },
    async stop(target: RuntimeBinding): Promise<string> {
      const stopped = await runtime.stopSession(target);
      assert.equal(stopped.phase, 'closed');
      assert.equal(stopped.custody, 'released');
      const reference = stopped.checkpoints?.find((item) => item.status === 'published')?.reference;
      assert.ok(reference, 'Stop published a checkpoint');
      return reference;
    },
    restore(from: RuntimeBinding, reference: string, generation: number) {
      source = from;
      return runtime.restoreSession({
        sourceBinding: from,
        reference,
        binding: binding(`generation-${generation}`),
        config: { ...config(generation), ...(selection ? { configRevision: 'TEST-next' } : {}) },
        ...(selection ? { sourceConfigRevision: 'TEST-revision' } : {}),
      });
    },
    async transcript(session: string) {
      await writeFile(join(project, `${session}.jsonl`), JSON.stringify({ type: 'user', sessionId: session,
        isSidechain: false, cwd: root, message: { role: 'user', content: 'TEST' } }) + '\n');
    },
  };
}

async function original(f: Awaited<ReturnType<typeof setup>>, turns: number): Promise<string> {
  await f.runtime.openSession({ binding: binding(), config: config() });
  for (let turn = 0; turn < turns; turn++) {
    await f.runtime.admitDelivery({
      binding: binding(),
      deliveryId: `TEST-${turn}`,
      inputId: `TEST-${turn}`,
      messageId: `TEST-message-${turn}`,
      content: `TEST turn ${turn}`,
    });
    await f.runtime.dispatchNext(binding());
    for (
      let wait = 0;
      wait < 50 &&
      f.runtime.readSession(binding()).record?.inputs.some((input) => input.phase !== 'terminal');
      wait++
    )
      await tick();
  }
  return f.stop(binding());
}

const freshSessionArg = (args: readonly string[]): string => {
  assert.equal(
    args.some((arg) => arg.startsWith('--resume')),
    false,
    'no history exists to resume'
  );
  const fresh = args.filter((arg) => arg.startsWith('--session-id='));
  assert.equal(fresh.length, 1, 'a fresh native session was requested');
  return fresh[0]!;
};

test(
  'a source with history but no native transcript is refused before allocation, settles released and Stop confirms',
  POSIX_ONLY,
  async (t) => {
    const f = await setup(t, 'absent');
    f.mockSpawn(t);
    try {
      const reference = await original(f, 1);
      assert.equal(
        f.runtime.readSession(binding()).record?.inputs.length,
        1,
        'the source admitted a real turn'
      );
      const refused = await f.restore(binding(), reference, 2);
      assert.equal(f.spawned.length, 0, 'history exists: never a fresh fallback, never a launch');
      assert.equal(
        refused.phase,
        'closed',
        'a proved pre-allocation refusal is not unknown custody'
      );
      assert.equal(refused.custody, 'released');
      assert.equal(refused.sealed, true);
      assert.equal(refused.diagnostic, 'open-refused');
      for (const attempt of [1, 2]) {
        const stopped = await f.runtime.stopSession(
          binding('generation-2'),
          undefined,
          `TEST-stop-${attempt}`
        );
        assert.equal(stopped.phase, 'closed', `Stop ${attempt} confirms`);
        assert.equal(stopped.custody, 'released');
      }
      assert.equal(await f.providers[0]!.cleanup(), true);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  }
);

test(
  'a turnless lead resumes fresh across two Stop/Resume cycles, never --resume',
  POSIX_ONLY,
  async (t) => {
    const f = await setup(t, 'absent');
    f.mockSpawn(t);
    try {
      const first = await original(f, 0);
      const second = await f.restore(binding(), first, 2);
      assert.equal(second.phase, 'allocated', 'first Resume opened a ready fresh session');
      assert.equal(second.custody, 'owned');
      assert.ok(second.restoredFrom, 'the fresh generation keeps its restore lineage');
      const firstFresh = freshSessionArg(f.spawned[0]!);
      assert.notEqual(firstFresh, `--session-id=${f.nativeSession}`);
      const again = await f.stop(binding('generation-2'));
      const third = await f.restore(binding('generation-2'), again, 3);
      assert.equal(third.phase, 'allocated', 'second Resume of the still-turnless lead also opens');
      assert.equal(f.spawned.length, 2);
      assert.notEqual(
        freshSessionArg(f.spawned[1]!),
        firstFresh,
        'each fresh open is a new native session'
      );
      await f.runtime.stopSession(binding('generation-3'));
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  }
);

for (const transcript of ['selected-cwd', 'foreign-cwd'] as const)
  test(
    `a turnless Host source whose native transcript exists (${transcript}) keeps the checkpoint path`,
    POSIX_ONLY,
    async (t) => {
      const f = await setup(t, transcript);
      f.mockSpawn(t);
      try {
        const reference = await original(f, 0);
        assert.ok(
          turnlessRuntimeLineage(
            f.runtime.readCapturedSession(binding()).record!,
            reference,
            (value) => f.runtime.readCapturedSession(value)
          ),
          'the Host lineage alone would allow fresh'
        );
        const restored = await f.restore(binding(), reference, 2);
        // Only the original engine checkpoint path runs; it refuses this test checkpoint before launch.
        assert.equal(f.spawned.length, 0, 'an existing transcript never opens a fresh session');
        assert.equal(restored.phase, 'closed');
        assert.equal(restored.diagnostic, 'open-refused');
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
      }
    }
  );

test(
  'a link resumed natively under a new session id keeps the original transcript reachable: no fresh fallback',
  POSIX_ONLY,
  async (t) => {
    // The original native session has a transcript but the Host recorded no input (e.g. history
    // written outside a Host turn). Generation 2 is restored natively and reports a new session
    // id without a transcript; a fresh open of generation 3 would orphan the original history.
    const renamed = randomUUID();
    const f = await setup(t, 'selected-cwd', { generation: 2, nativeSession: renamed });
    f.mockSpawn(t);
    try {
      const first = await original(f, 0);
      const second = await f.restore(binding(), first, 2);
      assert.equal(second.phase, 'allocated', 'the native resume link opened');
      assert.equal(f.spawned.length, 0);
      const again = await f.stop(binding('generation-2'));
      const third = await f.restore(binding('generation-2'), again, 3);
      assert.equal(f.spawned.length, 0, 'an ancestor transcript forbids a fresh native session');
      assert.equal(
        third.phase,
        'closed',
        'only the original checkpoint path ran and refused before launch'
      );
      assert.equal(third.diagnostic, 'open-refused');
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  }
);

const nextClaude = (base: RuntimeMemberProfile): RuntimeMemberProfile => {
  if (base.provider !== 'claude') throw new Error('TEST Claude only');
  return { ...base, model: 'TEST-next-model', configRevision: 'TEST-next', nativeOptions: { effort: 'high' } };
};
for (const [name, proven, change] of [
  ['resumes', true, {}],
  ['refuses without a proven earlier selection', false, {}],
  ['refuses another account', true, { accountBinding: 'TEST-other' }],
  ['refuses another API address', true,
    { environment: { ANTHROPIC_BASE_URL: 'https://TEST.invalid' } }],
  ['refuses another MCP server', true,
    { capturedMcpServers: { other: { type: 'http', url: 'https://TEST.invalid/mcp' } } }],
] as [string, boolean, Record<string, unknown>][])
  test(`a real Claude session under another model and effort: ${name}`, POSIX_ONLY, async (t) => {
    const f = await setup(t, 'absent', undefined, {
      proven,
      next: (base) => ({ ...nextClaude(base), ...change,
        environment: { ...base.environment, ...(change.environment as object | undefined) } }) as RuntimeMemberProfile,
    });
    f.mockSpawn(t);
    try {
      await f.runtime.openSession({ binding: binding(), config: config() });
      const session = freshSessionArg(f.spawned[0]!).slice('--session-id='.length);
      await f.transcript(session);
      const reference = await f.stop(binding());
      const restored = await f.restore(binding(), reference, 2);
      if (name === 'resumes') {
        assert.equal(restored.phase, 'allocated');
        const args = f.spawned[1]!;
        assert.ok(args.some((arg) => arg === `--resume=${session}`) ||
          args[args.indexOf('--resume') + 1] === session, 'the same native conversation continues');
        assert.ok(args.join(' ').includes('TEST-next-model'));
        await f.runtime.stopSession(binding('generation-2'));
      } else {
        assert.equal(restored.diagnostic, 'open-refused');
        assert.equal(f.spawned.length, 1, 'refused before a launch');
      }
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
