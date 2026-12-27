import assert from 'node:assert/strict';
import crypto, { createHash, randomUUID } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createTeamHost } from '../dist/composition/TeamHost.js';
import { fileHash, startHost } from './fixtures/native-host.ts';
import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { effectId } from '../dist/team/identity.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import type { ScheduledRunTransportOriginal } from '../dist/composition/scheduledRunCapture.js';
import { readScheduledRunCapture } from '../dist/composition/scheduledRunCapture.js';
import { PreparedRuntimeProfileIdentity, PreparedRuntimeRecipeTemplates } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { acquireProfileWriterLease } from '../dist/adapters/profile/ProfileWriterLease.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { ScheduledRunInput, ScheduledRunSnapshot } from '../dist/composition/scheduledRunContracts.js';
import type { ScheduledRunProviderContext } from '../dist/adapters/providers/ScheduledRunProvider.js';
import type { Event, Input, Session } from '@agent-teams/provider-session-contracts';
import type { TestContext } from 'node:test';

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const logWarning = 'Some retained runtime log entries are unavailable.';
async function until(predicate: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 30000;
  while (!(await predicate())) { assert.ok(Date.now() < deadline, 'original operation must settle'); await tick(); }
}

class ControlledSession implements Session {
  readonly inputs: Input[] = [];
  private events: Event[] = [];
  private wake?: () => void;
  private ended = false;
  closes = 0;
  readonly sessionRef: string;
  private readonly progress: () => void;
  private readonly unknown: boolean;
  constructor(sessionRef: string, progress: () => void, unknown: boolean) {
    this.sessionRef = sessionRef; this.progress = progress; this.unknown = unknown;
  }
  submit: Session['submit'] = async input => {
    this.inputs.push(input);
    return { ok: true, value: { inputId: input.inputId, operationRef: input.operationRef,
      delivery: 'client-consumed', providerAcceptance: 'unknown' } };
  };
  observe = async function* (this: ControlledSession): AsyncIterable<Event> {
    while (!this.ended || this.events.length) {
      const event = this.events.shift();
      if (event) { yield event; this.progress(); }
      else await new Promise<void>(resolve => { this.wake = resolve; });
    }
  };
  checkReadiness: Session['checkReadiness'] = async () => ({ ok: true, value: undefined });
  respondToInteraction: Session['respondToInteraction'] = async () => ({ ok: false, code: 'unsupported' });
  interrupt: Session['interrupt'] = async () => ({ ok: true, value: { requested: true, terminal: 'unconfirmed' } });
  checkpoint: Session['checkpoint'] = () => assert.fail('a finite run must never request a checkpoint');
  close: Session['close'] = async () => {
    this.closes++; this.ended = true; this.wake?.();
    return { logicallyClosed: true, cleanup: this.unknown ? 'unknown' : 'confirmed' };
  };
  emit(...events: Event[]) {
    this.events.push(...events); this.wake?.(); delete this.wake;
  }
  finish() {
    const input = this.inputs[0]; assert.ok(input);
    const identity = { sessionRef: this.sessionRef, inputId: input.inputId, operationRef: input.operationRef };
    this.emit(
      { ...identity, kind: 'tool', messageRef: 'TEST-tool-message', toolRef: 'TEST-scheduled-tool',
        name: 'Bash', input: { command: 'TEST command' } },
      { ...identity, kind: 'tool-result', toolRef: 'TEST-scheduled-tool', content: 'TEST tool result', isError: false },
      { ...identity, kind: 'text', messageRef: 'TEST-message', block: 0,
        phase: 'complete', text: 'TEST finite model result' },
      { ...identity, kind: 'usage', inputTokens: 7, outputTokens: 3, cumulativeCostUsd: 0.01 },
      { ...identity, kind: 'result', outcome: 'succeeded' });
  }
}

async function fixture(t: TestContext, options: {
  blockOpen?: boolean; unknown?: boolean; physicalUnknown?: boolean; failOpen?: boolean; separateWorkspace?: boolean;
  template?: 'used' | 'unused';
  onOpen?(context: ScheduledRunProviderContext, root: string): void;
} = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-scheduled-host-')));
  const cwd = options.separateWorkspace ? join(root, 'workspace') : root;
  if (cwd !== root) mkdirSync(cwd);
  const teamBinding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-scheduled' };
  const profile: TeamHostProfile = { schemaVersion: 1, principalId: 'human',
    owner: { ownerId: teamBinding.backendId, revision: '1', storageRoot: root, profileId: 'TEST-profile',
      protocolVersion: 1, buildId: 'TEST-scheduled-host', nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64) },
    teams: [{ binding: teamBinding,
      scope: { projectId: 'TEST-project', workspaceId: 'TEST-project', teamId: teamBinding.teamId,
        runId: 'TEST-team-run', memberId: 'human', generation: '1' },
      savedSettings: { cwd, providerId: 'anthropic', prompt: 'TEST saved team prompt' },
      members: [{ memberId: 'lead', name: 'team-lead', role: 'lead',
        delivery: { ...teamBinding, runId: 'TEST-team-run', memberId: 'lead', generation: '1' } }],
      grants: [{ principalId: 'human', memberName: 'user', permissions: ['read', 'admin', 'task.write', 'message.write'] },
        { principalId: 'lead-principal', memberName: 'team-lead', permissions: ['read', 'task.write', 'message.write'] }] }],
    runtime: { members: [{ provider: 'claude', teamId: teamBinding.teamId, memberId: 'lead', principalId: 'lead-principal',
      sessionId: 'PRIVATE-team-session', generation: 1, configRevision: 'PRIVATE-recipe', cwd,
      model: 'PRIVATE-default-model', accountBinding: 'PRIVATE-account',
      executable: { path: join(root, 'TEST-no-native-execution'), sha256: 'c'.repeat(64) },
      environment: { HOME: root, CLAUDE_CONFIG_DIR: root, PATH: '/TEST/no-native-execution', TEST_TOKEN: 'PRIVATE-token' },
      nativeTools: ['Bash', 'Read'], autoAllowedTools: [],
      limits: { queuedInputs: 1, inputBytes: 65536, outputBytes: 65536, outputEvents: 256, pendingInteractions: 1, timeoutMs: 10000 } }] } };
  if (options.template) {
    const template = { ...structuredClone(profile.runtime!.members[0]!), teamId: 'TEST-template-team',
      memberId: 'TEST-template-member', principalId: 'TEST-template-principal', sessionId: 'TEST-template-session' };
    profile.runtime!.providerTemplates = [template];
    if (options.template === 'used') profile.runtime!.members = [];
  }
  const binding = { schemaVersion: 1, handleId: 'TEST-handle', owner: profile.owner, scope: profile.teams[0]!.scope };
  const contexts: ScheduledRunProviderContext[] = [], sessions: ControlledSession[] = [], order: string[] = [];
  let input: PassThrough, output: PassThrough, sequence = 0, opens = 0;
  const frames = new Map<number, { result?: unknown; error?: unknown }>();
  let release: (() => void) | undefined;
  let cleanupUnknown = options.unknown === true || options.physicalUnknown === true;
  const composition: NonNullable<Parameters<typeof createTeamHost>[2]> = {
    createProvider: () => assert.fail('standalone execution cannot allocate a Team member'),
    createScheduledProvider(context) {
      contexts.push(context);
      const session = new ControlledSession(context.request.sessionId, context.onProgress, options.unknown === true);
      sessions.push(session);
      return { factory: { async open() {
        opens++; order.push('open-entered');
        options.onOpen?.(context, root);
        if (options.blockOpen) await new Promise<void>(resolve => { release = resolve; });
        if (options.failOpen) throw new Error('TEST original startup failed');
        order.push('open-returned');
        return { driver: session, capabilities: [...context.request.requiredCapabilities] };
      } }, seal() { order.push('provider-sealed'); }, async cleanup() {
        order.push('original-physical-cleanup'); release?.(); release = undefined;
        return !cleanupUnknown;
      } };
    },
  };
  function open() {
    input = new PassThrough(); output = new PassThrough(); frames.clear();
    let tail = '';
    output.on('data', (chunk: Buffer) => {
      tail += chunk.toString();
      let newline: number;
      while ((newline = tail.indexOf('\n')) >= 0) {
        const frame = JSON.parse(tail.slice(0, newline)); tail = tail.slice(newline + 1);
        frames.set(frame.id, frame);
      }
    });
    return createTeamHost(profile, { input, output }, composition);
  }
  let host = open();
  const raw = async (method: string, params: unknown) => {
    const id = ++sequence; input.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    await until(() => frames.has(id));
    const frame = frames.get(id)!; assert.equal(frame.error, undefined);
    return frame.result as { ok: boolean; value: ScheduledRunSnapshot | null; code?: string; runtimeTransportOriginal?: ScheduledRunTransportOriginal };
  };
  await raw('host.handshake', { protocolVersion: 1 });
  t.after(async () => { release?.(); await host.dispose(); rmSync(root, { recursive: true, force: true }); });
  const rpc = (method: string, payload: unknown, commandId = 'TEST-read', target = binding,
    runtimeTransportOriginal?: ScheduledRunInput) =>
    raw(method, { commandId, binding: target, payload, ...(runtimeTransportOriginal ? { runtimeTransportOriginal } : {}) });
  const roster = await rpc('team.roster.read', {}) as unknown as { value: { revision: string } };
  const request = (runId: string, scheduleId = 'TEST-schedule'): ScheduledRunInput => ({ runId, scheduleId, expectedRosterRevision: roster.value.revision,
    config: { cwd, prompt: 'TEST standalone prompt', providerId: 'anthropic', model: 'TEST-selected-model',
      effort: 'low', resolvedFastMode: false, skipPermissions: false, allowedTools: ['Read'], disallowedTools: ['Bash'] },
    maxTurns: 2, maxBudgetUsd: 0.5 });
  const read = async (runId: string, scheduleId = 'TEST-schedule') => {
    const result = await rpc('schedule.run.read', { runId, scheduleId }); assert.equal(result.ok, true);
    return result.value;
  };
  return { root, profile, binding, contexts, sessions, order, opens: () => opens, rpc, read, request,
    confirmOriginalCleanup() { cleanupUnknown = false; },
    async restart(cleanup: 'completed' | 'failed' = 'completed') {
      assert.equal((await host.dispose()).cleanup, cleanup); host = open(); await raw('host.handshake', { protocolVersion: 1 });
    },
    dispose: () => host.dispose() };
}

test('finite Host run keeps scheduled choices, one input and original outcome across replay and cold restart', async t => {
  const f = await fixture(t), request = f.request('TEST-finite');
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).ok, true);
  await until(() => f.sessions[0]?.inputs.length === 1);
  const context = f.contexts[0]!;
  assert.equal(context.profile.model, 'TEST-selected-model');
  assert.equal(context.profile.accountBinding, 'PRIVATE-account');
  assert.equal(context.profile.provider, 'claude');
  if (context.profile.provider !== 'claude') assert.fail();
  assert.equal(context.profile.nativeOptions?.effort, 'low');
  assert.equal(context.profile.nativeOptions?.permissionMode, 'default');
  assert.deepEqual(context.profile.extraArgs, ['--max-turns', '2', '--max-budget-usd', '0.5']);
  assert.deepEqual(context.disallowedTools, ['Bash']);
  assert.deepEqual(context.profile.autoAllowedTools, ['Read']);
  assert.equal('endpoint' in context, false); assert.equal('connection' in context, false);
  assert.equal(f.sessions[0]!.inputs[0]!.content, request.config.prompt);
  const nativeInput = f.sessions[0]!.inputs[0]!;
  const identity = { sessionRef: f.sessions[0]!.sessionRef, inputId: nativeInput.inputId, operationRef: nativeInput.operationRef };
  const authorization = { ...identity, parentToolRef: 'TEST-parent-tool', signal: new AbortController().signal };
  assert.equal(await context.subagents?.authorize(authorization), true);
  assert.equal(await context.subagents?.authorize({ ...authorization, inputId: 'TEST-foreign' }), false);
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).ok, true);
  assert.equal(f.opens(), 1);
  f.sessions[0]!.emit(
    { ...identity, kind: 'thinking', messageRef: 'TEST-message', block: 1, phase: 'complete', text: 'TEST root **Thinking**' },
    { ...identity, kind: 'thinking', messageRef: 'TEST-message', block: 1, phase: 'snapshot', text: 'TEST late root snapshot' });
  assert.ok(context.subagents);
  for (const [phase, text] of [['complete', 'TEST child **Thinking**'], ['snapshot', 'TEST late child snapshot']] as const)
    await context.subagents.observe({ ...authorization, childRef: 'TEST-original-child', phase: 'fact',
      fact: { kind: 'thinking', messageRef: 'TEST-child-message', block: 0, phase, text } });
  f.sessions[0]!.finish();
  await until(async () => (await f.read(request.runId))?.phase === 'completed');
  const terminal = await f.read(request.runId);
  assert.equal(terminal?.cleanup, 'confirmed'); assert.equal(terminal?.result?.exitCode, 0);
  assert.equal(terminal?.result?.summary, 'TEST finite model result');
  assert.match(terminal!.result!.stdout, /"type":"assistant"/u);
  assert.match(terminal!.result!.stdout, /"total_cost_usd":0.01/u);
  const capture = readScheduledRunCapture(
    new TeamOwnerStore(f.root, f.profile.teams[0]!.binding.teamName), request.runId);
  const runtimeStore = new FileRuntimeStore(f.root);
  const lastTime = runtimeStore.fenced(context.binding, () =>
    runtimeStore.readActivity(context.binding)?.events.at(-1)?.observedAt);
  assert.ok(capture && lastTime);
  assert.ok(capture.recipeIdentity);
  assert.deepEqual(capture.recipeIdentity.fingerprintKdf,
    JSON.parse(readFileSync(join(f.root, '.host-fingerprint-identity.json'), 'utf8')).fingerprintKdf);
  assert.notEqual(capture.recipeDigest, runtimeDigest(f.profile.runtime!.members[0]!),
    'a fresh schedule must not persist a fast digest of its private profile');
  const durationMs = Math.max(0, Date.parse(lastTime) - Date.parse(capture.capturedAt));
  assert.equal(terminal!.result!.durationMs, durationMs);
  const logRows = terminal!.result!.stdout.split('\n').map(line =>
    JSON.parse(line) as { type?: string; uuid?: string; agentId?: string; duration_ms?: number;
      message?: { content?: Record<string, unknown>[] } });
  assert.deepEqual(logRows.filter(row => row.type === 'result').map(row => row.duration_ms), [durationMs]);
  const blocks = logRows.flatMap(row => row.message?.content ?? []);
  assert.deepEqual(blocks.filter(block => ['tool_use', 'tool_result'].includes(String(block.type))), [
    { type: 'tool_use', id: 'TEST-scheduled-tool', name: 'Bash', input: { command: 'TEST command' } },
    { type: 'tool_result', tool_use_id: 'TEST-scheduled-tool', content: 'TEST tool result', is_error: false },
  ]);
  const thoughts = logRows.filter(row => row.message?.content?.[0]?.type === 'thinking');
  assert.deepEqual(thoughts.map(row => row.message!.content![0]!.thinking).sort(),
    ['TEST child **Thinking**', 'TEST root **Thinking**']);
  const retained = runtimeStore.readActivity(context.binding)!.events;
  const rootThought = retained.find(row => row.data.kind === 'thinking' && row.data.phase === 'complete')!;
  const childThought = retained.find(row => row.data.kind === 'subagent' && row.data.phase === 'fact' &&
    row.data.fact && typeof row.data.fact === 'object' && !Array.isArray(row.data.fact) && row.data.fact.phase === 'complete')!;
  assert.ok(rootThought && childThought);
  assert.deepEqual(thoughts.map(row => row.uuid), [rootThought, childThought].sort((a, b) => a.sequence - b.sequence).map(row => row.eventId));
  assert.equal(thoughts.find(row => row.uuid === rootThought.eventId)!.agentId, undefined);
  assert.equal(thoughts.find(row => row.uuid === childThought.eventId)!.agentId, childThought.data.childId);
  assert.doesNotMatch(terminal!.result!.stdout, /TEST late (?:root|child) snapshot/u);
  assert.equal(await context.subagents?.authorize(authorization), false);
  assert.equal(JSON.stringify(terminal).includes('PRIVATE-'), false);
  const tasks = await f.rpc('team.tasks.list', {}) as unknown as { value: unknown[] };
  assert.deepEqual(tasks.value, []);
  await f.restart();
  // The retained outcome/latest text survives; cold Runtime truthfully reports its volatile log gap.
  assert.deepEqual(await f.read(request.runId), { ...terminal,
    result: { ...terminal!.result!, stderr: logWarning } });
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).ok, true);
  assert.equal(f.opens(), 1);
  assert.equal((await f.rpc('schedule.run.start', { ...request, config: { ...request.config, prompt: 'TEST changed' } }, request.runId)).code, 'conflict');
  const next = f.request('TEST-next');
  assert.equal((await f.rpc('schedule.run.start', next, next.runId)).ok, true);
  await until(() => f.sessions[1]?.inputs.length === 1); f.sessions[1]!.finish();
  await until(async () => (await f.read(next.runId))?.phase === 'completed');
  assert.equal(f.opens(), 2);
});

test('cancel before start and during native open never submit; original physical cleanup releases the pending factory', async t => {
  const f = await fixture(t, { blockOpen: true });
  const unseen = f.request('TEST-unseen');
  assert.equal((await f.rpc('schedule.run.cancel', { runId: unseen.runId, scheduleId: unseen.scheduleId })).value?.cleanup, 'confirmed');
  assert.equal((await f.rpc('schedule.run.start', unseen, unseen.runId)).value?.phase, 'interrupted');
  assert.equal(f.opens(), 0);
  const request = f.request('TEST-opening');
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).ok, true);
  await until(() => f.opens() === 1);
  const cancelled = await f.rpc('schedule.run.cancel', { runId: request.runId, scheduleId: request.scheduleId });
  assert.equal(cancelled.value?.cleanup, 'confirmed');
  assert.equal(f.sessions[0]!.inputs.length, 0);
  assert.ok(f.order.indexOf('original-physical-cleanup') < f.order.indexOf('open-returned'));
  assert.equal(f.sessions[0]!.closes, 1);
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).value?.phase, 'interrupted');
  assert.equal(f.opens(), 1);
});

test('original scheduled stderr is retained before SessionRef even when opening fails, without an input or replay', async t => {
  let observations = 0;
  const f = await fixture(t, { failOpen: true, onOpen(context, root) {
    const store = new FileRuntimeStore(root), before = store.fenced(context.binding, tx => tx.get())!;
    assert.equal(before.phase, 'opening'); assert.equal(before.sessionRef, undefined);
    assert.deepEqual(before.inputs, []); assert.ok(context.observeProcessOutput);
    context.observeProcessOutput({ kind: 'process-output', stream: 'stderr', text: 'TEST original scheduled startup' });
    const after = store.fenced(context.binding, tx => tx.get())!;
    assert.equal(after.phase, before.phase); assert.equal(after.custody, before.custody);
    assert.equal(after.nativeReady, false); assert.equal(after.sessionRef, undefined);
    assert.deepEqual(after.inputs, []); assert.deepEqual(after.interactions, before.interactions);
    assert.equal(store.readConversation(context.binding), undefined);
    observations++;
  } });
  const request = f.request('TEST-failed-opening');
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).ok, true);
  await until(async () => (await f.read(request.runId))?.phase === 'held');
  assert.equal(observations, 1); assert.equal(f.sessions[0]!.inputs.length, 0);
  const context = f.contexts[0]!, store = new FileRuntimeStore(f.root);
  const record = store.fenced(context.binding, tx => tx.get())!;
  assert.equal(record.diagnostic, 'open-unknown'); assert.equal(record.custody, 'unknown');
  assert.equal(record.sessionRef, undefined); assert.deepEqual(record.inputs, []);
  const retained = store.readActivity(context.binding)!;
  const diagnostics = retained.events.filter(row => row.data.kind === 'process-output');
  assert.equal(diagnostics.length, 1);
  assert.deepEqual(diagnostics[0]!.data, { kind: 'process-output', stream: 'stderr', text: 'TEST original scheduled startup' });
  assert.equal(diagnostics[0]!.inputId, undefined); assert.equal(diagnostics[0]!.operationRef, undefined);
  assert.equal((await f.read(request.runId))?.result, undefined, 'startup diagnostics cannot manufacture a model outcome');
  await f.restart('failed'); // Failed native open retains unknown custody; no replacement can settle it.
  assert.equal((await f.read(request.runId))?.phase, 'held');
  assert.deepEqual(store.readActivity(context.binding), retained);
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).value?.phase, 'held');
  assert.equal(f.opens(), 1); assert.equal(f.sessions[0]!.inputs.length, 0);
  assert.equal(store.readConversation(context.binding), undefined);
});

test('scheduled diagnostics refuse replaced selection, Team authority, workspace, writer and Host seal', async t => {
  // Each negative needs a fresh issued original: a witnessed source loss is permanent.
  for (const scenario of ['selected executable', 'open request', 'original binding', 'Team revision',
    'Team revocation', 'retained workspace', 'writer root', 'Host seal'] as const) {
    await t.test(scenario, async t => {
      const f = await fixture(t, { separateWorkspace: true }), request = f.request('TEST-source-grant');
      assert.equal((await f.rpc('schedule.run.start', request, request.runId)).ok, true);
      await until(() => f.sessions[0]?.inputs.length === 1);
      const context = f.contexts[0]!, binding = structuredClone(context.binding), store = new FileRuntimeStore(f.root);
      const observe = context.observeProcessOutput; assert.ok(observe);
      const texts = () => store.readActivity(binding)!.events
        .filter(row => row.data.kind === 'process-output').map(row => row.data.text);
      observe({ kind: 'process-output', stream: 'stderr', text: 'TEST original source' });
      assert.deepEqual(texts(), ['TEST original source'], 'each refusal starts with a live original observer');
      const refuse = (label: string, change: () => void, restore: () => void) => {
        const activity = store.readActivity(binding), state = store.fenced(binding, tx => tx.get());
        const conversation = store.readConversation(binding);
        try {
          change();
          assert.doesNotThrow(() => observe({ kind: 'process-output', stream: 'stderr', text: `TEST refused ${label}` }));
        } finally { restore(); }
        assert.deepEqual(store.readActivity(binding), activity, label);
        assert.deepEqual(store.fenced(binding, tx => tx.get()), state, label);
        assert.deepEqual(store.readConversation(binding), conversation, label);
      };
      if (scenario === 'selected executable') {
        const executable = context.profile.executable;
        refuse(scenario, () => { context.profile.executable = { ...executable, sha256: 'd'.repeat(64) }; },
          () => { context.profile.executable = executable; });
        // Restoring bytes cannot revive an identity that witnessed replacement.
        refuse('restored but retired selection', () => {}, () => {});
      } else if (scenario === 'open request') {
        const originalRequest = structuredClone(context.request);
        refuse(scenario, () => { Object.assign(context.request, { configRevision: 'TEST-replaced-request' }); },
          () => { Object.assign(context.request, originalRequest); });
      } else if (scenario === 'original binding') {
        refuse(scenario, () => { context.binding.generation = 'TEST-neighbor'; },
          () => { Object.assign(context.binding, binding); });
      } else if (scenario === 'Team revision' || scenario === 'Team revocation') {
        const statePath = join(f.root, 'teams/test-scheduled/.host-owner/state.json'), originalState = readFileSync(statePath, 'utf8');
        const state = JSON.parse(originalState) as { grants: { principalId: string; revision?: number; revoked?: boolean }[] };
        const grant = state.grants.find(row => row.principalId === 'human')!;
        if (scenario === 'Team revision') grant.revision = (grant.revision ?? 1) + 1;
        else grant.revoked = true;
        refuse(scenario, () => { writeFileSync(statePath, JSON.stringify(state)); },
          () => { writeFileSync(statePath, originalState); });
      } else if (scenario === 'retained workspace' || scenario === 'writer root') {
        // These are private fixture directories; replace and restore without yielding to other work.
        const path = scenario === 'retained workspace' ? request.config.cwd : f.root;
        const original = `${path}-original`;
        refuse(scenario, () => { renameSync(path, original); mkdirSync(path); },
          () => { rmSync(path, { recursive: true, force: true }); renameSync(original, path); });
      } else {
        // A separate, still-current original proves the seal rather than an earlier refusal.
        observe({ kind: 'process-output', stream: 'stderr', text: 'TEST second original source' });
        assert.deepEqual(texts(), ['TEST original source', 'TEST second original source']);
      }
      const close = f.sessions[0]!.close; let closing = 0;
      f.sessions[0]!.close = async () => {
        const state = store.fenced(binding, tx => tx.get())!;
        assert.equal(state.phase, 'closing'); assert.equal(state.custody, 'owned');
        const activity = store.readActivity(binding);
        observe({ kind: 'process-output', stream: 'stderr', text: 'TEST sealed Host closing' });
        assert.deepEqual(store.readActivity(binding), activity, 'Host seal revokes diagnostics before original custody releases');
        closing++; return close();
      };
      assert.equal((await f.dispose()).cleanup, 'completed'); assert.equal(closing, 1);
      assert.equal(f.opens(), 1); assert.equal(f.sessions[0]!.inputs.length, 1);
    });
  }
});

test('scheduled stderr keeps the first 16 KiB on UTF-8 boundaries and one warning across cold reads', async t => {
  const f = await fixture(t), request = f.request('TEST-bounded-stderr');
  await f.rpc('schedule.run.start', request, request.runId);
  await until(() => f.sessions[0]?.inputs.length === 1);
  const context = f.contexts[0]!, first = 'TEST first ' + 'é'.repeat(6000), second = '🙂'.repeat(3000) + 'TEST dropped tail';
  assert.ok(context.observeProcessOutput);
  for (const text of [first, second]) context.observeProcessOutput({ kind: 'process-output', stream: 'stderr', text });
  f.sessions[0]!.finish();
  await until(async () => (await f.read(request.runId))?.phase === 'completed');
  const terminal = (await f.read(request.runId))!, stderr = terminal.result!.stderr;
  assert.ok(Buffer.byteLength(stderr) <= 16 * 1024);
  assert.ok(Buffer.byteLength(stderr) > 16 * 1024 - 4, 'only the incomplete final code point may be omitted');
  assert.ok(stderr.startsWith(first + '\n🙂')); assert.ok(stderr.endsWith('\n' + logWarning));
  assert.equal(stderr.split(logWarning).length, 2); assert.doesNotMatch(stderr, /\ufffd|TEST dropped tail/u);
  const prefix = stderr.slice(0, -(logWarning.length + 1));
  assert.ok((first + '\n' + second).startsWith(prefix)); assert.ok(prefix.endsWith('🙂'));
  const activity = new FileRuntimeStore(f.root).readActivity(context.binding)!;
  assert.deepEqual(activity.events.filter(row => row.data.kind === 'process-output').map(row => row.data.text), [first, second]);
  await f.restart();
  assert.deepEqual(await f.read(request.runId), terminal);
  await f.rpc('schedule.run.start', request, request.runId);
  assert.equal(f.opens(), 1); assert.equal(f.sessions[0]!.inputs.length, 1);
});

test('unknown cleanup is retained and cannot authorize replay or another native occurrence', async t => {
  const f = await fixture(t, { unknown: true }), request = f.request('TEST-held');
  await f.rpc('schedule.run.start', request, request.runId);
  await until(() => f.sessions[0]?.inputs.length === 1); f.sessions[0]!.finish();
  await until(async () => (await f.read(request.runId))?.phase === 'held');
  assert.equal((await f.read(request.runId))?.cleanup, 'unresolved');
  await f.rpc('schedule.run.start', request, request.runId);
  const later = f.request('TEST-after-held'); await f.rpc('schedule.run.start', later, later.runId);
  await until(async () => (await f.read(later.runId))?.phase !== 'running');
  assert.equal(f.opens(), 1);
  assert.equal((await f.dispose()).cleanup, 'failed');
  for (const boundary of ['cancel', 'close']) {
    const recovered = await fixture(t, { physicalUnknown: true }), original = recovered.request('TEST-recover-' + boundary);
    await recovered.rpc('schedule.run.start', original, original.runId);
    await until(() => recovered.sessions[0]?.inputs.length === 1);
    recovered.sessions[0]!.finish();
    await until(async () => (await recovered.read(original.runId))?.phase === 'held');
    recovered.confirmOriginalCleanup();
    if (boundary === 'cancel') {
      const cancelled = await recovered.rpc('schedule.run.cancel', { runId: original.runId, scheduleId: original.scheduleId });
      assert.equal(cancelled.value?.cleanup, 'confirmed');
      assert.equal((await recovered.read(original.runId))?.cleanup, 'confirmed');
      await recovered.rpc('schedule.run.start', original, original.runId);
    }
    assert.equal((await recovered.dispose()).cleanup, 'completed');
    assert.equal(recovered.opens(), 1, 'cleanup recovery never allocates a replacement');
    assert.equal(recovered.sessions[0]!.inputs.length, 1, 'original input is never replayed');
  }
});

test('independent schedules run concurrently and cancelling one preserves the original neighbor', async t => {
  const f = await fixture(t), first = f.request('TEST-parallel-A', 'TEST-schedule-A'),
    second = f.request('TEST-parallel-B', 'TEST-schedule-B');
  for (const input of [first, second]) assert.equal((await f.rpc('schedule.run.start', input, input.runId)).ok, true);
  await until(() => f.sessions.length === 2 && f.sessions.every(session => session.inputs.length === 1));
  const [contextA, contextB] = f.contexts, store = new FileRuntimeStore(f.root);
  assert.ok(contextA?.observeProcessOutput && contextB?.observeProcessOutput);
  contextA.observeProcessOutput({ kind: 'process-output', stream: 'stderr', text: 'TEST stderr A' });
  contextB.observeProcessOutput({ kind: 'process-output', stream: 'stderr', text: 'TEST stderr B' });
  const close = f.sessions[0]!.close; let closing = 0;
  f.sessions[0]!.close = async () => {
    const before = store.fenced(contextA.binding, tx => tx.get())!, conversation = store.readConversation(contextA.binding);
    assert.equal(before.phase, 'closing'); assert.equal(before.custody, 'owned'); assert.equal(before.sealed, true);
    assert.equal(contextA.isCurrent(), false, 'ordinary cancellation closes allocation authority');
    contextA.observeProcessOutput!({ kind: 'process-output', stream: 'stderr', text: 'TEST original closing A' });
    const after = store.fenced(contextA.binding, tx => tx.get())!;
    assert.equal(after.phase, before.phase); assert.equal(after.custody, before.custody);
    assert.equal(after.sealed, before.sealed); assert.equal(after.nativeReady, false);
    assert.deepEqual(after.inputs, before.inputs); assert.deepEqual(after.interactions, before.interactions);
    assert.deepEqual(store.readConversation(contextA.binding), conversation);
    closing++; return close();
  };
  const wrong = await f.rpc('schedule.run.cancel', { runId: first.runId, scheduleId: second.scheduleId });
  assert.equal(wrong.code, 'conflict'); assert.equal(f.sessions[0]!.closes, 0);
  const cancelled = await f.rpc('schedule.run.cancel', { runId: first.runId, scheduleId: first.scheduleId });
  assert.equal(cancelled.value?.cleanup, 'confirmed'); assert.equal(f.sessions[1]!.closes, 0);
  assert.equal(closing, 1); assert.equal(cancelled.value?.result?.stderr, 'TEST stderr A\nTEST original closing A');
  const retainedA = store.readActivity(contextA.binding), retainedB = store.readActivity(contextB.binding);
  contextA.observeProcessOutput({ kind: 'process-output', stream: 'stderr', text: 'TEST after A released' });
  assert.deepEqual(store.readActivity(contextA.binding), retainedA);
  assert.deepEqual(store.readActivity(contextB.binding), retainedB);
  for (const event of retainedA!.events.filter(row => row.data.kind === 'process-output')) {
    assert.equal(event.inputId, undefined); assert.equal(event.operationRef, undefined);
  }
  assert.equal((await f.read(second.runId, second.scheduleId))?.phase, 'running');
  f.sessions[1]!.finish();
  await until(async () => (await f.read(second.runId, second.scheduleId))?.phase === 'completed');
  assert.equal((await f.read(second.runId, second.scheduleId))?.result?.stderr, 'TEST stderr B');
  assert.equal(f.opens(), 2);
});


for (const template of [false, true]) test(`actual pinned SDK ${template ? 'template' : 'member'} standalone run completes, cancels and survives cold replay without mutating the Team recipe`, {
  skip: process.platform === 'win32' ? 'POSIX TEST shebang; actual Windows custody has its separate native gate' : false,
  timeout: 90_000,
}, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-claude-standalone-')));
  const node = realpathSync(process.env.AGENT_BACKEND_TEST_NODE ?? process.execPath);
  const entry = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  const peer = fileURLToPath(new URL('../../../tools/owned-process-broker/fixtures/claudeProviderPeer.mjs', import.meta.url));
  const peerRoot = join(root, 'TEST-peer-claude-scope'), cwd = join(root, 'workspace');
  for (const path of [cwd, join(root, 'home'), join(root, 'tmp'), peerRoot,
    join(peerRoot, 'home'), join(peerRoot, 'config'), join(peerRoot, 'tmp')]) mkdirSync(path, { mode: 0o700 });
  const effects = join(peerRoot, 'effects.ndjson'), executablePath = join(root, 'TEST-claude-peer');
  const sourceHash = await fileHash(peer);
  const wrapper = '#!' + node + '\n' +
    "import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {readFileSync,realpathSync} from 'node:fs';\n" +
    'const source=' + JSON.stringify({ path: peer, sha256: sourceHash }) + ';\n' +
    "assert.equal(realpathSync(source.path),source.path);assert.equal(createHash('sha256').update(readFileSync(source.path)).digest('hex'),source.sha256);\n" +
    'await import(' + JSON.stringify(pathToFileURL(peer).href) + ');\n';
  writeFileSync(executablePath, wrapper, { mode: 0o700, flag: 'wx' });
  const teamBinding = { backendId: 'TEST-sdk-owner', teamId: 'TEST-sdk-team', teamName: 'test-sdk-scheduled' };
  const profile: TeamHostProfile = { schemaVersion: 1, principalId: 'human',
    owner: { ownerId: teamBinding.backendId, revision: '1', storageRoot: root,
      profileId: 'TEST-sdk-profile', protocolVersion: 1, buildId: 'TEST-sdk-scheduled',
      nodeSha256: await fileHash(node), hostEntrySha256: await fileHash(entry) },
    teams: [{ binding: teamBinding,
      scope: { projectId: 'TEST-project', workspaceId: 'TEST-project', teamId: teamBinding.teamId,
        runId: 'TEST-team-run', memberId: 'human', generation: '1' },
      savedSettings: { cwd, providerId: 'anthropic', model: 'sonnet', prompt: '', skipPermissions: false },
      members: [{ memberId: 'alice-id', name: 'alice', role: 'lead',
        delivery: { ...teamBinding, runId: 'TEST-team-run', memberId: 'alice-id', generation: '1' } }],
      grants: [{ principalId: 'human', memberName: 'user', permissions: ['read', 'admin', 'task.write', 'message.write'] },
        { principalId: 'alice-session', memberName: 'alice', permissions: ['read', 'task.write', 'message.write'] }] }],
    runtime: { members: [{ provider: 'claude', teamId: teamBinding.teamId, memberId: 'alice-id',
      principalId: 'alice-session', sessionId: randomUUID(), generation: 1, configRevision: 'TEST-original-recipe',
      cwd, model: 'sonnet', accountBinding: 'TEST-no-vendor-account', configNamespace: 'custom-directory',
      executable: { path: executablePath, sha256: createHash('sha256').update(wrapper).digest('hex') },
      environment: { HOME: join(peerRoot, 'home'), CLAUDE_CONFIG_DIR: join(peerRoot, 'config'),
        TMPDIR: join(peerRoot, 'tmp'), PATH: dirname(node) + ':/usr/bin:/bin',
        TEST_EMULATED_DESKTOP_PROVIDER: '1', TEST_PEER_SCENARIO: 'desktop-ui-v1', TEST_PEER_PROVIDER: 'claude',
        TEST_PEER_ROLE: 'runtime', TEST_DESKTOP_PEER_ROOT: peerRoot, TEST_PEER_EFFECTS: effects,
        TEST_DESKTOP_PEER_WORKSPACE: cwd },
      nativeTools: ['Read', 'Write', 'AskUserQuestion'], autoAllowedTools: [],
      nativeOptions: { permissionMode: 'default', settingSources: [], effort: 'low', fastMode: false },
      limits: { queuedInputs: 2, inputBytes: 65536, outputBytes: 1_000_000, outputEvents: 1500,
        pendingInteractions: 4, timeoutMs: 20_000 } }] } };
  if (template) {
    profile.runtime!.providerTemplates = profile.runtime!.members.map(value => structuredClone(value));
    profile.runtime!.members = [];
  }
  const profilePath = join(root, 'profile.json');
  writeFileSync(profilePath, JSON.stringify(profile), { mode: 0o600, flag: 'wx' });
  const profileHash = await fileHash(profilePath);
  const binding = { schemaVersion: 1, handleId: 'TEST-sdk-handle', owner: profile.owner, scope: profile.teams[0]!.scope };
  const open = () => {
    let stderrTail: Buffer = Buffer.alloc(0);
    const opened = startHost({ node, entry, root, profile: profilePath, profileHash,
      onDiagnostic(chunk) {
        stderrTail = Buffer.concat([stderrTail, chunk.subarray(-8192)]).subarray(-8192);
      },
    });
    const observe = (event: 'exit' | 'error', error?: Error) => {
      try {
        const errorCode = error && 'code' in error && typeof error.code === 'string'
          ? error.code.slice(0, 128) : undefined;
        t.diagnostic(JSON.stringify({ source: 'TEST-sdk-original-host', event,
          pid: opened.child.pid ?? null, exitCode: opened.child.exitCode,
          signalCode: opened.child.signalCode, ...(errorCode ? { errorCode } : {}),
          stderrTail: stderrTail.toString('utf8') }));
      } catch { /* A diagnostic sink cannot change the original Host outcome. */ }
    };
    opened.child.once('exit', () => observe('exit'));
    opened.child.once('error', error => observe('error', error));
    return opened;
  };
  let host = open();
  const journal = (): Record<string, unknown>[] => existsSync(effects)
    ? readFileSync(effects, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>) : [];
  const present = (pid: number) => {
    // Signal zero only observes presence; original Host custody owns every actual termination.
    try { process.kill(pid, 0); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false; throw error; }
  };
  const wait = async (predicate: () => boolean | Promise<boolean>) => {
    const deadline = Date.now() + 60_000;
    while (!(await predicate())) {
      assert.equal(journal().some(row => row.event === 'failure'), false);
      assert.ok(Date.now() < deadline, 'bounded original SDK outcome; no replay');
      await new Promise<void>(resolve => setTimeout(resolve, 25));
    }
  };
  const rpc = async <T>(method: string, payload: unknown, commandId = 'TEST-read'): Promise<T> => {
    const result = await host.rpc(method, { commandId, binding, payload });
    assert.equal(result.ok, true, JSON.stringify(result)); return result.value as T;
  };
  t.after(async () => {
    await host.close();
    assert.equal(journal().some(row => row.event === 'failure'), false);
    for (const row of journal().filter(row => row.event === 'launch')) assert.equal(present(Number(row.pid)), false);
    assert.equal(await fileHash(peer), sourceHash);
    assert.equal(await fileHash(profilePath), profileHash);
    rmSync(root, { recursive: true, force: true });
  });
  await host.rpc('host.handshake', { protocolVersion: 1 });
  const roster = await rpc<{ revision: string }>('team.roster.read', {});
  const request = (runId: string, prompt: string): ScheduledRunInput => ({
    runId, scheduleId: 'TEST-legacy-schedule', expectedRosterRevision: roster.revision,
    config: { cwd, prompt, providerId: 'anthropic', model: 'sonnet', effort: 'low',
      resolvedFastMode: false, skipPermissions: true }, maxTurns: 6, maxBudgetUsd: 0.25,
  });
  const read = (runId: string) => rpc<ScheduledRunSnapshot>('schedule.run.read', { runId, scheduleId: 'TEST-legacy-schedule' });
  const done = request('TEST-sdk-done', 'TEST_UI_STANDALONE_DONE');
  await rpc('schedule.run.start', done, done.runId);
  await wait(async () => {
    const observed = await read(done.runId);
    assert.notEqual(observed.phase, 'held', 'original standalone must not become held before completion');
    return observed.phase === 'completed';
  });
  const completed = await read(done.runId);
  assert.equal(completed.cleanup, 'confirmed'); assert.equal(completed.result?.exitCode, 0);
  assert.equal(completed.result?.summary, 'TEST standalone complete');
  assert.match(completed.result!.stdout, /TEST standalone complete/u);
  assert.match(completed.result!.stdout, /"type":"thinking","thinking":"TEST standalone thought complete"/u);
  assert.equal(completed.result!.stderr, 'TEST standalone stderr');
  const captured = readScheduledRunCapture(new TeamOwnerStore(root, teamBinding.teamName), done.runId)!;
  assert.deepEqual(captured.input, done);
  assert.equal(journal().filter(row => row.event === 'input').length, 1);
  await rpc('schedule.run.start', done, done.runId);
  assert.equal(journal().filter(row => row.event === 'input').length, 1);

  const held = request('TEST-sdk-held', 'TEST_UI_STANDALONE_HOLD');
  await rpc('schedule.run.start', held, held.runId);
  await wait(() => journal().some(row => row.event === 'partial' && row.marker === held.config.prompt));
  const cancelled = await rpc<ScheduledRunSnapshot>('schedule.run.cancel', { runId: held.runId, scheduleId: held.scheduleId }, 'TEST-original-cancel');
  assert.equal(cancelled.phase, 'interrupted'); assert.equal(cancelled.cleanup, 'confirmed');
  const nativeInputs = journal().filter(row => row.event === 'input');
  assert.deepEqual(nativeInputs.map(row => row.marker), [done.config.prompt, held.config.prompt]);
  assert.equal(journal().some(row => row.event === 'mcp-connected'), false);
  assert.equal(existsSync(join(peerRoot, 'config/projects')), false);
  assert.deepEqual(await rpc('team.tasks.list', {}), []);
  const launches = journal().filter(row => row.event === 'launch');
  assert.equal(launches.length, 2); assert.ok(launches.every(row => row.parentPid === host.child.pid));
  await wait(() => launches.every(row => !present(Number(row.pid))));

  // The exact-member baseline still proves its original rich Composer input. A template is not
  // an allocated Team member; both standalone variants must leave the original roster untouched.
  assert.deepEqual(await rpc('team.roster.read', {}), roster);
  if (!template) {
    const opened = await rpc<{ nativeReady: boolean }>('runtime.open', { memberId: 'alice-id' }, 'TEST-open-original-team');
    assert.equal(opened.nativeReady, true, JSON.stringify(opened));
    const commandId = 'TEST-rich-composer-input';
    const sent = await rpc<{ effects: { deliveryId: string } }>('team.execute', {
      operation: 'message.send', payload: { to: 'alice', text: 'TEST_UI_BOOT', messageId: commandId, actionMode: 'do' },
    }, commandId);
    type View = { phase: string; custody: string; inputs: { inputId: string; phase: string; terminal?: string }[] };
    const teamRead = () => rpc<View>('runtime.read', { memberId: 'alice-id' });
    await wait(async () => (await teamRead()).inputs.some(row => row.inputId === sent.effects.deliveryId && row.terminal === 'succeeded'));
    const rich = journal().filter(row => row.event === 'input' && row.marker === 'TEST_UI_BOOT');
    assert.equal(rich.length, 1); assert.equal(rich[0]!.wrapped, true);
    assert.equal(journal().filter(row => row.event === 'mcp-connected').length, 1);
    const stopped = await rpc<View>('runtime.stop', { memberId: 'alice-id' }, 'TEST-stop-original-team');
    assert.equal(stopped.phase, 'closed'); assert.equal(stopped.custody, 'released');
  }
  const counts = () => ['input', 'launch'].map(event => journal().filter(row => row.event === event).length);
  const beforeCold = counts(); assert.deepEqual(beforeCold, template ? [2, 2] : [3, 3]);
  await host.close();
  host = open(); await host.rpc('host.handshake', { protocolVersion: 1 });
  for (const [input, phase] of [[done, 'completed'], [held, 'interrupted']] as const) {
    const retained = await read(input.runId); assert.equal(retained.phase, phase); assert.equal(retained.cleanup, 'confirmed');
    if (input === done) assert.deepEqual(retained.result, { ...completed.result!, stderr: 'TEST standalone stderr\n' + logWarning });
    await rpc('schedule.run.start', input, input.runId);
  }
  assert.deepEqual(counts(), beforeCold);
});

test('a scheduled template occurrence retains its protected identity through replay and cold restart', async t => {
  const f = await fixture(t, { template: 'used' }), request = f.request('TEST-template-occurrence');
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).ok, true);
  await until(() => f.sessions[0]?.inputs.length === 1);
  const store = new TeamOwnerStore(f.root, f.profile.teams[0]!.binding.teamName);
  const capture = readScheduledRunCapture(store, request.runId);
  assert.ok(capture?.templateIdentity);
  assert.ok(capture.recipeIdentity);
  assert.deepEqual(capture.recipeIdentity.fingerprintKdf, capture.templateIdentity.fingerprintKdf);
  assert.equal(capture.templateIdentity.version, 2);
  assert.match(capture.templateIdentity.fingerprintKdf.salt, /^[a-f0-9]{32}$/u);
  const captureBytes = readFileSync(join(store.directory, 'scheduled-runs', runtimeDigest(request.runId) + '.json'));
  const header = readFileSync(join(f.root, '.host-fingerprint-identity.json'));
  f.sessions[0]!.finish();
  await until(async () => (await f.read(request.runId))?.phase === 'completed');
  const original = await f.read(request.runId);
  assert.ok(original?.result);
  assert.equal(original.result.stderr, '');
  await f.restart();
  // Cold activity retains the outcome and reports the same volatile log gap as an exact-member run.
  const retained = { ...original, result: { ...original.result, stderr: logWarning } };
  assert.deepEqual(await f.read(request.runId), retained);
  assert.deepEqual((await f.rpc('schedule.run.start', request, request.runId)).value, retained);
  assert.equal(f.opens(), 1);
  assert.equal(f.sessions.length, 1);
  assert.equal(readFileSync(join(store.directory, 'scheduled-runs', runtimeDigest(request.runId) + '.json')).equals(captureBytes), true);
  assert.equal(readFileSync(join(f.root, '.host-fingerprint-identity.json')).equals(header), true);
});

test('a source lost after schedule publication is sealed before any Runtime open or native allocation', async t => {
  const f = await fixture(t, { separateWorkspace: true }), request = f.request('TEST-preclaim-source-loss');
  const directory = request.config.cwd, retainedDirectory = directory + '-original';
  const relative = 'scheduled-runs/' + runtimeDigest(request.runId) + '.json';
  const originalWrite = TeamOwnerStore.prototype.write;
  let replaced = false, opens = 0;
  t.mock.method(TeamOwnerStore.prototype, 'write', function (this: TeamOwnerStore,
    ...args: Parameters<TeamOwnerStore['write']>) {
    const result = originalWrite.apply(this, args);
    if (!replaced && args[0] === relative) {
      renameSync(directory, retainedDirectory);
      mkdirSync(directory);
      replaced = true;
    }
    return result;
  });
  const open = RuntimeOwner.prototype.openSession, fresh = RuntimeOwner.prototype.openFreshMemberSession;
  t.mock.method(RuntimeOwner.prototype, 'openSession', function (this: RuntimeOwner,
    ...args: Parameters<RuntimeOwner['openSession']>) { opens++; return open.apply(this, args); });
  t.mock.method(RuntimeOwner.prototype, 'openFreshMemberSession', function (this: RuntimeOwner,
    ...args: Parameters<RuntimeOwner['openFreshMemberSession']>) { opens++; return fresh.apply(this, args); });
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).code, 'hold');
  await until(async () => (await f.read(request.runId))?.phase === 'interrupted');
  assert.equal(replaced, true);
  assert.equal(opens, 0, 'preparation refused before either Runtime open entry point');
  assert.equal(f.opens(), 0);
  assert.equal(f.contexts.length, 0);
  assert.equal(f.sessions.length, 0);
  const teamBinding = f.profile.teams[0]!.binding;
  const runtimeBinding = { backendId: teamBinding.backendId,
    teamId: teamBinding.teamId, runId: 'scheduled-standalone',
    memberId: effectId('scheduled-member', request.scheduleId), generation: request.runId };
  const runtimeStore = new FileRuntimeStore(f.root);
  const sealed = runtimeStore.fenced(runtimeBinding, tx => tx.get());
  assert.ok(sealed);
  assert.equal(sealed.phase, 'closed');
  assert.equal(sealed.custody, 'released');
  assert.equal(sealed.nativeReady, false);
  assert.equal(sealed.sessionRef, undefined);
  assert.deepEqual(sealed.inputs, []);
  // Existing finally-stop deliberately persists an unseen cancellation tombstone.
  // Restoring the source never turns the same occurrence into a new allocation.
  rmSync(directory, { recursive: true });
  renameSync(retainedDirectory, directory);
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).value?.phase, 'interrupted');
  assert.equal(opens, 0);
  assert.equal(f.opens(), 0);
  assert.deepEqual(runtimeStore.fenced(runtimeBinding, tx => tx.get()), sealed);
});

test('an unavailable unused template identity cannot block an exact scheduled member', async t => {
  const f = await fixture(t, { template: 'unused' }), request = f.request('TEST-unused-template');
  const header = join(f.root, '.host-fingerprint-identity.json');
  const unused = t.mock.method(PreparedRuntimeRecipeTemplates, 'prepareSelected', () =>
    assert.fail('an exact member must not prepare an unrelated template'));
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).ok, true);
  await until(() => f.sessions[0]?.inputs.length === 1);
  const capture = readScheduledRunCapture(new TeamOwnerStore(f.root, f.profile.teams[0]!.binding.teamName), request.runId);
  assert.ok(capture);
  assert.equal(capture.templateIdentity, undefined);
  assert.ok(capture.recipeIdentity);
  assert.equal(f.contexts[0]!.profile.accountBinding, f.profile.runtime!.members[0]!.accountBinding);
  assert.equal(existsSync(header), true, 'the selected profile retains its actual original identity');
  assert.equal(unused.mock.callCount(), 0);
  f.sessions[0]!.finish();
  await until(async () => (await f.read(request.runId))?.phase === 'completed');
  assert.equal(f.opens(), 1);
});

test('a deleted actual Header refuses a fresh exact scheduled member before material or native work', async t => {
  const f = await fixture(t, { template: 'unused' }), original = f.request('TEST-header-original');
  assert.equal((await f.rpc('schedule.run.start', original, original.runId)).ok, true);
  await until(() => f.sessions[0]?.inputs.length === 1);
  f.sessions[0]!.finish();
  await until(async () => (await f.read(original.runId))?.phase === 'completed');
  const header = join(f.root, '.host-fingerprint-identity.json');
  unlinkSync(header);
  const derive = t.mock.method(crypto, 'scrypt', () => assert.fail('lost Header cannot derive material'));
  syncBuiltinESMExports();
  try {
    const request = f.request('TEST-header-lost');
    assert.equal((await f.rpc('schedule.run.start', request, request.runId)).code, 'hold');
    assert.equal(readScheduledRunCapture(new TeamOwnerStore(f.root, f.profile.teams[0]!.binding.teamName), request.runId), undefined);
    assert.equal(f.opens(), 1);
    assert.equal(derive.mock.callCount(), 0);
    assert.equal(existsSync(header), false, 'observed loss cannot recreate the namespace identity');
  } finally { derive.mock.restore(); syncBuiltinESMExports(); }
});

test('the same pending scheduled occurrence joins its original profile preparation and rejects changed input', async t => {
  const f = await fixture(t), request = f.request('TEST-pending-profile');
  const prepare = PreparedRuntimeProfileIdentity.prepare, release = Promise.withResolvers<void>();
  let parked = false;
  const original = t.mock.method(PreparedRuntimeProfileIdentity, 'prepare', async (...args: Parameters<typeof prepare>) => {
    const value = await prepare(...args);
    parked = true;
    await release.promise;
    return value;
  });
  const first = f.rpc('schedule.run.start', request, request.runId);
  try {
    await until(() => parked);
    const duplicate = f.rpc('schedule.run.start', request, request.runId);
    const conflict = await f.rpc('schedule.run.start', { ...request,
      config: { ...request.config, prompt: 'TEST different original intent' } }, request.runId);
    assert.equal(conflict.code, 'conflict');
    assert.equal(await f.read(request.runId), null, 'unqualified intent has no durable capture');
    const originalRead = await f.rpc('schedule.run.read', { runId: request.runId, scheduleId: request.scheduleId },
      'TEST-private-pending-read', f.binding, request);
    assert.equal(originalRead.ok, false, 'an active preclaim cannot authorize competing private preparation');
    assert.equal(originalRead.code, 'hold');
    assert.equal(f.opens(), 0);
    assert.equal(original.mock.callCount(), 1);
    release.resolve();
    assert.equal((await first).ok, true);
    assert.equal((await duplicate).ok, true);
    await until(() => f.sessions[0]?.inputs.length === 1);
    assert.equal(f.opens(), 1);
    assert.equal(original.mock.callCount(), 1);
    f.sessions[0]!.finish();
    await until(async () => (await f.read(request.runId))?.phase === 'completed');
  } finally { release.resolve(); await first; }
});

test('cancelling a schedule joins the real profile preparation before releasing its occurrence', async t => {
  const f = await fixture(t), request = f.request('TEST-cancel-preparation');
  const prepare = PreparedRuntimeProfileIdentity.prepare, release = Promise.withResolvers<void>();
  let parked = false, cancelled = false;
  t.mock.method(PreparedRuntimeProfileIdentity, 'prepare', async (...args: Parameters<typeof prepare>) => {
    const value = await prepare(...args);
    parked = true;
    await release.promise;
    return value;
  });
  const starting = f.rpc('schedule.run.start', request, request.runId);
  let cancellation: ReturnType<typeof f.rpc> | undefined;
  try {
    await until(() => parked);
    cancellation = f.rpc('schedule.run.cancel', { runId: request.runId, scheduleId: request.scheduleId });
    void cancellation.then(() => { cancelled = true; });
    assert.equal((await starting).code, 'hold');
    await tick();
    assert.equal(cancelled, false, 'public rejection must not release the actual preparation callback');
    assert.equal(readScheduledRunCapture(new TeamOwnerStore(f.root, f.profile.teams[0]!.binding.teamName), request.runId), undefined);
    assert.equal(f.opens(), 0);
    release.resolve();
    assert.equal((await cancellation).value?.cleanup, 'confirmed');
    assert.equal((await f.rpc('schedule.run.start', request, request.runId)).value?.phase, 'interrupted');
    assert.equal(f.opens(), 0);
  } finally { release.resolve(); await Promise.allSettled([starting, cancellation]); }
});

test('Host close retains the lease until the actual scheduled preclaim derivation settles', async t => {
  const f = await fixture(t), request = f.request('TEST-close-derived-profile');
  const prepare = PreparedRuntimeProfileIdentity.prepareDerived, release = Promise.withResolvers<void>();
  const sessionId = effectId('scheduled-session', f.binding.scope.teamId, request.runId);
  let parked = false, closed = false;
  t.mock.method(PreparedRuntimeProfileIdentity, 'prepareDerived', async (...args: Parameters<typeof prepare>) => {
    const value = await prepare(...args);
    if (!parked && args[0].profile.sessionId === sessionId) {
      parked = true;
      await release.promise;
    }
    return value;
  });
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).ok, true);
  let closing: ReturnType<typeof f.dispose> | undefined;
  try {
    await until(() => parked);
    assert.equal(f.opens(), 0, 'the derived material precedes the Runtime opening claim');
    closing = f.dispose();
    void closing.then(() => { closed = true; });
    await tick(); await tick();
    assert.equal(closed, false);
    assert.throws(() => acquireProfileWriterLease(f.root));
    release.resolve();
    assert.equal((await closing).cleanup, 'completed');
    assert.equal(f.opens(), 0);
    const binding = { backendId: f.profile.teams[0]!.binding.backendId, teamId: f.binding.scope.teamId,
      runId: 'scheduled-standalone', memberId: effectId('scheduled-member', request.scheduleId), generation: request.runId };
    const state = new FileRuntimeStore(f.root).fenced(binding, tx => tx.get());
    assert.equal(state?.phase, 'closed'); assert.equal(state.custody, 'released');
    assert.deepEqual(state.inputs, []);
  } finally { release.resolve(); await closing; }
});

test('loss of a running schedule Header still retires its actual native owner', async t => {
  const f = await fixture(t), request = f.request('TEST-header-loss-cancel');
  assert.equal((await f.rpc('schedule.run.start', request, request.runId)).ok, true);
  await until(() => f.sessions[0]?.inputs.length === 1);
  const context = f.contexts[0]!, store = new TeamOwnerStore(f.root, f.profile.teams[0]!.binding.teamName);
  const original = readFileSync(join(store.directory, 'scheduled-runs', runtimeDigest(request.runId) + '.json'));
  unlinkSync(join(f.root, '.host-fingerprint-identity.json'));
  const derive = t.mock.method(crypto, 'scrypt', () => assert.fail('cleanup cannot derive material'));
  syncBuiltinESMExports();
  try {
    assert.equal((await f.rpc('schedule.run.cancel', { runId: request.runId, scheduleId: request.scheduleId })).code, 'hold');
    assert.equal(f.sessions[0]!.closes, 1);
    assert.ok(f.order.includes('original-physical-cleanup'));
    const state = new FileRuntimeStore(f.root).fenced(context.binding, tx => tx.get());
    assert.equal(state?.phase, 'closed'); assert.equal(state.custody, 'released');
    assert.equal(f.opens(), 1); assert.equal(derive.mock.callCount(), 0);
    assert.deepEqual(readFileSync(join(store.directory, 'scheduled-runs', runtimeDigest(request.runId) + '.json')), original);
    assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
  } finally { derive.mock.restore(); syncBuiltinESMExports(); }
});


test('private schedule transport read proves fresh owner/roster/input without preparing material or changing ordinary reads', async t => {
  const f = await fixture(t), input = f.request('TEST-network-fresh');
  const header = join(f.root, '.host-fingerprint-identity.json');
  const before = existsSync(header) ? readFileSync(header) : undefined;
  const prepare = t.mock.method(PreparedRuntimeProfileIdentity, 'prepare', () => assert.fail('private read cannot derive a profile'));
  const templates = t.mock.method(PreparedRuntimeRecipeTemplates, 'prepareSelected', () => assert.fail('private read cannot prepare templates'));
  const readOriginal = (value: ScheduledRunInput, payload = { runId: value.runId, scheduleId: value.scheduleId }) =>
    f.rpc('schedule.run.read', payload, 'TEST-private-original', f.binding, value);
  const fresh = await readOriginal(input);
  assert.equal(fresh.ok, true); assert.equal(fresh.value, null);
  assert.deepEqual(fresh.runtimeTransportOriginal, { kind: 'fresh', provider: 'claude', memberId: 'lead', projectPath: input.config.cwd });
  assert.equal(JSON.stringify(fresh).includes(input.config.prompt), false);
  assert.equal(Object.hasOwn(await f.rpc('schedule.run.read', { runId: input.runId, scheduleId: input.scheduleId }), 'runtimeTransportOriginal'), false);
  assert.equal((await readOriginal({ ...input, expectedRosterRevision: 'f'.repeat(64) })).ok, false);
  assert.equal((await readOriginal({ ...input, config: { ...input.config, cwd: join(f.root, 'TEST-other-project') } })).ok, false);
  assert.equal((await readOriginal(input, { runId: 'TEST-foreign-run', scheduleId: input.scheduleId })).ok, false);
  assert.equal((await f.rpc('schedule.run.start', input, input.runId, f.binding, input)).ok, false);
  assert.equal(f.opens(), 0); assert.equal(prepare.mock.callCount(), 0); assert.equal(templates.mock.callCount(), 0);
  assert.deepEqual(existsSync(header) ? readFileSync(header) : undefined, before);
  assert.equal(readScheduledRunCapture(new TeamOwnerStore(f.root, f.profile.teams[0]!.binding.teamName), input.runId), undefined);
});


test('private schedule transport read uses the saved exact input and never requests preparation once Runtime owns it', async t => {
  const f = await fixture(t), input = f.request('TEST-network-recorded');
  assert.equal((await f.rpc('schedule.run.start', input, input.runId)).ok, true);
  await until(() => f.sessions[0]?.inputs.length === 1);
  const before = readFileSync(join(f.root, '.host-fingerprint-identity.json'));
  const readOriginal = (value: ScheduledRunInput) => f.rpc('schedule.run.read',
    { runId: value.runId, scheduleId: value.scheduleId }, 'TEST-private-existing', f.binding, value);
  const running = await readOriginal(input);
  assert.equal(running.ok, true);
  assert.deepEqual(running.runtimeTransportOriginal, { kind: 'terminal', provider: 'claude', memberId: 'lead', projectPath: input.config.cwd });
  assert.equal((await readOriginal({ ...input, config: { ...input.config, prompt: 'TEST-changed-prompt' } })).code, 'conflict');
  f.sessions[0]!.finish();
  await until(async () => (await f.read(input.runId))?.phase === 'completed');
  await f.restart();
  assert.deepEqual((await readOriginal(input)).runtimeTransportOriginal, running.runtimeTransportOriginal);
  assert.equal(f.opens(), 1);
  assert.deepEqual(readFileSync(join(f.root, '.host-fingerprint-identity.json')), before);
});
