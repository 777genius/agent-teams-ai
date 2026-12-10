import assert from 'node:assert/strict';
import { lstat, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readTeamHostProfile } from '../../packages/legacy-agent-host/dist/composition/readProfile.js';
import { deliveryFingerprint, normalizeBinding, runtimeDigest } from '../../packages/legacy-agent-host/dist/runtime/identity.js';
import { validatePreparedInput } from '../../packages/legacy-agent-host/dist/runtime/inputPreparation.js';
import type { TaskRef } from '../../packages/legacy-agent-host/dist/team/contracts.js';
import type { RuntimeBinding, RuntimeInput } from '../../packages/legacy-agent-host/dist/runtime/contracts.js';
import { desktopNodeScriptHeader, digest, fileDigest } from './desktop-backend-fixture.ts';
import { prepareDesktopEmulatedRuntimeFixture } from './desktop-emulated-runtime-fixture.ts';
import { publishDesktopEmulatedClaudeSettingsProfile } from './desktop-emulated-claude-settings-fixture.ts';

export const FINITE_IMPORT_MODE = 'emulated-import-lifecycle-ui';
export const FINITE_MIXED_SOURCE_KIND = 'actual-current-finite-mixed-saved';
export const FINITE_MIXED_SOURCE_INBOX = 'inboxes/bob.json';
export const FINITE_MIXED_SOURCE_MEMBERS = [
  { name: 'bob', providerId: 'codex', model: 'gpt-5.4', role: 'developer' },
  { name: 'carol', providerId: 'opencode', model: 'openai/gpt-5.4', role: 'reviewer' },
] as const;
/** A distinct save-only contract; the solo launched-source authority is unchanged. */
export function finiteMixedSavedImportSelected(env = process.env): boolean {
  const value = env.LEGACY_DESKTOP_IMPORT_MIXED_SAVED_ONLY;
  assert.ok(value === undefined || value === '1', 'exact mixed saved-source opt-in');
  return value === '1';
}

export const FINITE_SOURCE_TEAM = 'test-stopped-legacy';
export const FINITE_SOURCE_PROMPT = 'TEST_CURRENT_LEGACY_SOLO_ONE';
export const FINITE_SOURCE_REPLY = 'REPLY_TEST_CURRENT_LEGACY_SOLO_ONE';
export const FINITE_HOST_PROMPT = 'TEST_UI_BOOT';
export const FINITE_HOST_REPLY = 'TEST boot ready';
export type FiniteImportFixture = Awaited<ReturnType<typeof prepareDesktopEmulatedRuntimeFixture>>;
export type FiniteImportRow = Record<string, unknown>;
export const finiteImportRow = (value: unknown): FiniteImportRow => {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value)); return value as FiniteImportRow;
};
export const finiteImportJson = async (path: string): Promise<FiniteImportRow> =>
  finiteImportRow(JSON.parse(await readFile(path, 'utf8')));

/** Host input IDs and the SDK wire UUID are separate; bind their exact consumed payload and owner. */
export function assertFiniteImportInputCorrelation(options: {
  capture: FiniteImportRow; session: FiniteImportRow; effects: FiniteImportRow[];
  host: FiniteImportRow; sourceSessionId: unknown;
}): FiniteImportRow {
  const { capture, session, effects, host, sourceSessionId } = options;
  const row = finiteImportRow;
  const uuid = (value: unknown) => {
    assert.equal(typeof value, 'string');
    assert.match(value as string, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u);
    return value as string;
  };
  assert.ok(Array.isArray(capture.members) && capture.members.length === 1);
  const member = row(capture.members[0]); assert.equal(member.memberId, 'team-lead');
  const { teamName, ...binding } = row(member.delivery);
  assert.equal(teamName, FINITE_SOURCE_TEAM); assert.equal(binding.runId, capture.launchId);
  assert.equal(binding.memberId, member.memberId);
  assert.deepEqual(Object.keys(binding).sort(), ['backendId', 'generation', 'memberId', 'runId', 'teamId']);
  assert.ok(Object.values(binding).every(value => typeof value === 'string' && value.length > 0 && value.length <= 256));
  assert.deepEqual(session.binding, binding);
  assert.ok(Array.isArray(session.inputs) && session.inputs.length === 1);
  const input = row(session.inputs[0]), intent = row(input.intent);
  assert.deepEqual(intent.binding, binding); assert.equal(input.phase, 'terminal');
  assert.equal(input.terminal, 'succeeded');
  const inputId = uuid(intent.inputId), operationRef = uuid(input.operationRef);
  assert.equal(intent.deliveryId, inputId); const messageId = uuid(intent.messageId);
  assert.equal(typeof intent.content, 'string'); assert.equal(intent.attachments, undefined);
  const content = intent.content as string;
  assert.equal(typeof input.fingerprint, 'string'); assert.match(input.fingerprint as string, /^[a-f0-9]{64}$/u);
  assert.equal(input.fingerprint, deliveryFingerprint({ binding: binding as unknown as RuntimeBinding,
    deliveryId: inputId, inputId, messageId, content }));
  let prefix = '';
  if (input.preparation !== undefined) {
    const preparation = row(input.preparation);
    validatePreparedInput(binding as unknown as RuntimeBinding, input as unknown as RuntimeInput);
    assert.equal(typeof preparation.prefix, 'string'); prefix = preparation.prefix as string;
  }
  const nativePayload = prefix + content;
  assert.ok(Buffer.byteLength(nativePayload) > 0 && Buffer.byteLength(nativePayload) <= 65536);
  const nativePayloadHash = digest(nativePayload);
  const business = effects.filter(value => value.event === 'input' && value.marker !== 'TEST_MODEL_PROBE');
  assert.equal(business.length, 1); const peer = business[0]!;
  assert.equal(peer.provider, 'claude'); assert.equal(peer.role, 'runtime');
  assert.equal(peer.marker, FINITE_HOST_PROMPT); assert.equal(peer.nativePayloadHash, nativePayloadHash);
  const nativeInputId = uuid(peer.inputId), nativeSessionId = uuid(peer.sessionId);
  assert.notEqual(nativeSessionId, sourceSessionId);
  assert.ok(Number.isSafeInteger(peer.pid) && Number(peer.pid) > 1);
  assert.ok(Number.isSafeInteger(host.pid) && Number(host.pid) > 1);
  assert.equal(host.observedBeforeShutdown, true);
  const owned = effects.filter(value => value.pid === peer.pid);
  assert.ok(owned.every(value => value.provider === 'claude' && value.role === 'runtime' && value.event !== 'failure'));
  const launches = owned.filter(value => value.event === 'launch'); assert.equal(launches.length, 1);
  assert.equal(launches[0]!.parentPid, host.pid); assert.equal(launches[0]!.sessionId, nativeSessionId);
  assert.equal(launches[0]!.restored, false);
  const initialized = owned.filter(value => value.event === 'initialized'); assert.equal(initialized.length, 1);
  assert.equal(initialized[0]!.sessionId, nativeSessionId); assert.equal(initialized[0]!.restored, false);
  const terminal = owned.filter(value => value.event === 'terminal'); assert.equal(terminal.length, 1);
  assert.equal(terminal[0]!.inputId, nativeInputId); assert.equal(terminal[0]!.marker, FINITE_HOST_PROMPT);
  assert.equal(terminal[0]!.outcome, 'succeeded'); assert.equal(terminal[0]!.text, FINITE_HOST_REPLY);
  return { binding, inputId, operationRef, intentFingerprint: input.fingerprint,
    nativeInputId, nativeSessionId, peerPid: peer.pid, nativePayloadHash };
}

// This is a finite-fixture assertion over the existing public Main projection, not a new DTO mapper.
export function assertFiniteImportConversationReadback(value: unknown, correlation: FiniteImportRow): FiniteImportRow {
  const page = finiteImportRow(value);
  assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 384 * 1024);
  assert.deepEqual(Object.keys(page).sort(), ['conversation', 'hasMore', 'messages', 'nextCursor', 'revision', 'teamName']);
  assert.equal(page.teamName, FINITE_SOURCE_TEAM);
  assert.equal(typeof page.revision, 'string'); assert.match(page.revision as string, /^[a-f0-9]{64}$/u);
  assert.equal(page.hasMore, false); assert.equal(page.nextCursor, null);
  const conversation = finiteImportRow(page.conversation);
  assert.deepEqual(Object.keys(conversation).sort(), ['gaps', 'revision']);
  assert.equal(typeof conversation.revision, 'string'); assert.match(conversation.revision as string, /^[a-f0-9]{64}$/u);
  assert.deepEqual(conversation.gaps, []);
  assert.ok(Array.isArray(page.messages) && page.messages.length > 0 && page.messages.length <= 50);
  const replies = page.messages.map(finiteImportRow).filter(message => message.source === 'lead_session');
  assert.equal(replies.length, 1);
  const reply = replies[0]!;
  const binding = normalizeBinding(finiteImportRow(correlation.binding) as unknown as RuntimeBinding);
  assert.deepEqual(binding, correlation.binding); assert.equal(binding.memberId, 'team-lead');
  assert.equal(typeof reply.messageId, 'string'); assert.match(reply.messageId as string, /^host-reply-[a-f0-9]{64}$/u);
  assert.equal(typeof reply.timestamp, 'string');
  assert.match(reply.timestamp as string, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u);
  assert.ok(Number.isFinite(Date.parse(reply.timestamp as string)));
  assert.deepEqual(reply, { from: 'team-lead', to: 'user', text: FINITE_HOST_REPLY,
    timestamp: reply.timestamp, read: true, source: 'lead_session', messageId: reply.messageId,
    leadSessionId: 'host-lead-' + runtimeDigest(binding) });
  // The selected original backend has already applied its canonical public DTO projection.
  // Retain that complete, unfragmented page; no second read or private Runtime-file projection.
  return structuredClone(page);
}

/** This fixture never creates any source Team, run record, transcript or release receipt. */
export async function prepareDesktopFiniteStoppedImportFixture(repo: string, pnpmEntry: string) {
  assert.equal(process.env.LEGACY_DESKTOP_EMULATED_ONLY, '1');
  assert.equal(process.env.LEGACY_DESKTOP_PROOF_MODE, FINITE_IMPORT_MODE);
  const fixture = await prepareDesktopEmulatedRuntimeFixture(repo, pnpmEntry, 'claude', undefined, undefined, true);
  const profile = readTeamHostProfile(fixture.profilePath, fixture.pins.profileSha256);
  for (const peer of fixture.emulatedRuntime.peers)
    peer.environment.TEST_DESKTOP_IMPORT_LIFECYCLE = 'current-solo-v1';
  for (const selected of [...profile.runtime!.members, ...profile.runtime!.providerTemplates!, ...profile.management!])
    selected.environment.TEST_DESKTOP_IMPORT_LIFECYCLE = 'current-solo-v1';
  // Only the imported captured lead is runnable in this proof. Retain its explicit
  // provider template without installing the unrelated sidebar seed as a Runtime entry.
  assert.equal(profile.runtime!.members.length, 1);
  assert.equal(profile.runtime!.providerTemplates!.length, 1);
  assert.deepEqual(profile.runtime!.members[0], profile.runtime!.providerTemplates![0]);
  profile.runtime!.members = [];
  await publishDesktopEmulatedClaudeSettingsProfile(fixture, profile, descriptor => {
    finiteImportRow(descriptor.creation).importAuthority = { principalId: profile.principalId };
  });
  return fixture;
}

/** Only the original frontend's bounded model-list reads; no inference endpoint exists. */
export async function startFiniteLegacyCatalog() {
  let requests = 0;
  const failures: string[] = [];
  const server = createServer((request, response) => {
    try {
      assert.equal(request.socket.remoteAddress, '127.0.0.1');
      assert.equal(request.method, 'GET');
      assert.ok(['/v1/models', '/v1/models?limit=1000'].includes(request.url ?? ''));
      assert.equal(request.headers['x-api-key'], 'TEST-finite-legacy-catalog');
      assert.ok(++requests <= 8);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: [{ id: 'claude-sonnet-4-6', type: 'model',
        display_name: 'Sonnet 4.6', created_at: '2026-01-01T00:00:00Z' }],
      has_more: false, first_id: 'claude-sonnet-4-6', last_id: 'claude-sonnet-4-6' }));
    } catch {
      failures.push('unexpected-catalog-request'); response.writeHead(400); response.end('TEST refusal');
    }
  });
  await new Promise<void>((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  const address = server.address(); assert.ok(address && typeof address === 'object');
  return { url: `http://127.0.0.1:${address.port}`, failures, get requests() { return requests; },
    close: () => new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done())) };
}

/** Closed TEST discovery census; one captured retained-original peer may occupy its normal slot. */
export async function verifyFiniteLegacyCandidates(repo: string, fixture: FiniteImportFixture,
  retainedOriginal?: Readonly<{ path: string; sha256: string }>) {
  const absent = async (path: string) => {
    try { await lstat(path); return false; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true; throw error; }
  };
  const root = fixture.root, home = join(root, 'home');
  assert.match(basename(root), /^TEST-desktop-backend-/);
  if (retainedOriginal !== undefined) {
    assert.equal(process.env.LEGACY_DESKTOP_EMULATED_ONLY, '1');
    assert.equal(process.env.LEGACY_DESKTOP_PROOF_MODE, 'emulated-retained-original-ui');
    assert.equal(retainedOriginal.path, join(root, 'claude/local/node_modules/.bin/claude-multimodel'));
    assert.match(retainedOriginal.sha256, /^[a-f0-9]{64}$/u);
  }
  const directories = [join(root, 'bin'), dirname(fixture.node), join(repo, 'node_modules/.bin'),
    join(root, 'claude/local/node_modules/.bin'),
    ...['.bun/bin', '.local/bin', '.npm-global/bin', '.npm/bin', '.asdf/shims', '.local/share/mise/shims',
      '.volta/bin', 'Library/pnpm', '.local/share/pnpm', '.cargo/bin', '.nix-profile/bin'].map(name => join(home, name)),
    '/usr/local/bin', '/opt/homebrew/bin', '/opt/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  const observations: FiniteImportRow[] = [];
  for (const name of ['claude', 'claude-multimodel', 'codex', 'opencode', 'gemini']) {
    const sentinels = [join(root, 'bin', name), join(root, 'claude/local/node_modules/.bin', name)];
    for (const sentinel of sentinels) {
      const stat = await lstat(sentinel);
      assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size < 64 * 1024);
      assert.equal(await realpath(sentinel), sentinel);
      assert.equal(await fileDigest(sentinel), sentinel === retainedOriginal?.path ? retainedOriginal.sha256 : fixture.pins.sentinelSha256);
    }
    for (const path of new Set(directories.map(directory => resolve(repo, directory, name)))) {
      if (path === retainedOriginal?.path) observations.push({ path, kind: 'captured-retained-original-peer', sha256: retainedOriginal.sha256 });
      else if (sentinels.includes(path)) observations.push({ path, kind: 'pinned-test-sentinel', sha256: fixture.pins.sentinelSha256 });
      else { assert.equal(await absent(path), true, 'unexpected source runtime resolver candidate: ' + path);
        observations.push({ path, kind: 'absent' }); }
    }
    const managed = join(root, 'userData/data/runtimes', name, 'current.json');
    assert.equal(await absent(managed), true); observations.push({ path: managed, kind: 'absent' });
  }
  assert.ok(observations.length <= 160);
  return observations;
}

/** Only the captured finite peer is selected for the original legacy runtime override. */
export async function prepareFiniteLegacyExecutable(repo: string, fixture: FiniteImportFixture) {
  const source = join(repo, 'tools/owned-process-broker/fixtures/legacyBootstrapPeer.mjs');
  assert.equal(await realpath(source), source);
  const sourceSha256 = await fileDigest(source), lock = await finiteImportJson(join(repo, 'runtime.lock.json'));
  const version = String(lock.cliVersion ?? lock.version);
  assert.match(version, /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/u);
  const bytes = `${desktopNodeScriptHeader(fixture.node)}import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';import {readFileSync,realpathSync} from 'node:fs';
assert.equal(realpathSync(${JSON.stringify(source)}),${JSON.stringify(source)});
assert.equal(createHash('sha256').update(readFileSync(${JSON.stringify(source)})).digest('hex'),${JSON.stringify(sourceSha256)});
await import(${JSON.stringify(pathToFileURL(source).href)});
`;
  const path = join(fixture.root, 'bin/TEST-legacy-bootstrap-peer');
  await writeFile(path, bytes, { mode: 0o700, flag: 'wx' });
  return { path, sha256: digest(bytes), source, sourceSha256, version };
}

export async function readFiniteLegacyEffects(root: string) {
  let bytes: string;
  try { bytes = await readFile(join(root, 'finite-legacy-peer.ndjson'), 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  assert.ok(Buffer.byteLength(bytes) < 256 * 1024);
  return bytes.trim().split('\n').filter(Boolean).map(line => {
    const value = finiteImportRow(JSON.parse(line)); assert.equal(value.kind, 'finite-legacy-bootstrap');
    assert.ok(Number.isSafeInteger(value.pid) && Number(value.pid) > 1);
    assert.ok(['metadata-version', 'metadata-control', 'model-probe', 'bootstrap', 'turn-completed', 'sigterm', 'sigint'].includes(String(value.event)));
    return value;
  });
}

/** Independent saved-source import contract: IDs/bodies stay intact; only qualified task scopes change. */
export function assertFiniteMixedSavedImportReadback(seed: FiniteImportRow, product: FiniteImportRow, handleId: unknown) {
  const row = finiteImportRow;
  const rows = (value: unknown) => { assert.ok(Array.isArray(value)); return value.map(row); };
  assert.equal(seed.sourceKind, FINITE_MIXED_SOURCE_KIND);
  assert.equal(seed.sourceRuntimeAllocations, 0);
  assert.equal(seed.sourceInbox, FINITE_MIXED_SOURCE_INBOX);
  const owner = row(product.owner), members = rows(owner.members);
  assert.deepEqual(members.map(member => member.memberId), ['team-lead', 'bob', 'carol']);
  assert.deepEqual(members.map(member => member.name), seed.memberIds);
  assert.deepEqual(members.map(member => member.role), ['lead', 'member', 'member']);
  assert.deepEqual(members.map(member => row(member.settings).providerId), ['anthropic', 'codex', 'opencode']);
  const sourceMembers = rows(row(seed.sourceRoster).members);
  assert.deepEqual(sourceMembers.map(member => member.name), ['bob', 'carol']);
  for (const sourceMember of sourceMembers) {
    const saved = members.find(member => member.memberId === sourceMember.name)!;
    for (const key of ['role', 'workflow', 'providerId', 'model', 'effort', 'fastMode'])
      if (sourceMember[key] !== undefined) assert.deepEqual(row(saved.settings)[key], sourceMember[key]);
  }
  for (const member of members) assert.equal(member.delivery, undefined, 'saved import cannot acquire native delivery');
  assert.deepEqual(owner.runtimeCaptures ?? [], []);
  for (const [key, value] of Object.entries(row(seed.savedSettings))) assert.deepEqual(row(owner.savedSettings)[key], value);
  const sourceTasks = rows(seed.sourceTasks), tasks = rows(product.tasks);
  assert.equal(sourceTasks.length, 2); assert.equal(tasks.length, 2);
  const sourceInboxes = row(seed.sourceInboxes), inboxes = row(product.inboxes);
  assert.deepEqual(Object.keys(sourceInboxes).sort(), ['bob', 'carol']);
  const bob = rows(sourceInboxes.bob), carol = rows(sourceInboxes.carol);
  assert.equal(bob.length, 2); assert.equal(carol.length, 1);
  const sourceMessages = [...bob, ...carol];
  assert.deepEqual(sourceMessages, seed.sourceMessages);
  assert.equal(new Set(sourceMessages.map(message => message.messageId)).size, 3);
  const authored = bob.find(message => message.messageId === seed.sourceUserMessageId);
  assert.ok(authored); assert.equal(authored.source, 'user_sent');
  const assignedA = bob.find(message => message.messageId !== seed.sourceUserMessageId)!;
  assert.equal(assignedA.source, 'system_notification'); assert.equal(carol[0]!.source, 'system_notification');
  for (const [recipient, messages] of [['bob', bob], ['carol', carol]] as const)
    for (const message of messages) {
      assert.equal(message.from, 'user'); assert.equal(message.to, recipient);
      assert.equal(Object.hasOwn(message, 'isMeta'), false, 'these original assignment and human rows are non-meta');
    }
  assert.deepEqual(assignedA.taskRefs, [{ taskId: sourceTasks[0]!.id,
    displayId: sourceTasks[0]!.displayId, teamName: FINITE_SOURCE_TEAM }]);
  assert.notEqual(sourceTasks[0]!.displayId, sourceTasks[0]!.id, 'retain both legitimate Task A display aliases');
  const expectedRefs = finiteMixedSourceReferenceCensus(sourceTasks, sourceInboxes);
  assert.deepEqual(seed.sourceReferences, expectedRefs); assert.equal(expectedRefs.length, 5);
  const origin = row(product.origin), references = rows(origin.references);
  assert.equal(references.length, expectedRefs.length);
  const taskIds = new Set(sourceTasks.map(task => task.id));
  for (const ref of expectedRefs) {
    const mapped = references.find(value => value.taskId === ref.taskId && value.displayId === ref.displayId && value.teamName === ref.teamName);
    assert.ok(mapped, 'every original reference, including distinct display aliases, remains mapped');
    const target = row(mapped.target); assert.equal(target.taskId, ref.taskId);
    if (ref.teamName === FINITE_SOURCE_TEAM && taskIds.has(ref.taskId)) {
      assert.equal(target.kind, 'destination'); assert.equal(target.handleId, handleId);
      assert.equal(target.teamName, FINITE_SOURCE_TEAM); assert.equal(mapped.canonicalTeamName, FINITE_SOURCE_TEAM);
    } else {
      const gap = ref.teamName === FINITE_SOURCE_TEAM;
      assert.equal(target.kind, gap ? 'gap' : 'archive');
      assert.equal(target.teamName, ref.teamName); assert.equal(target.ownerId, origin.sourceOwnerId);
      assert.match(String(mapped.canonicalTeamName), gap ? /^legacy-gap:[a-f0-9]{64}$/u : /^legacy-archive:[a-f0-9]{64}$/u);
    }
  }
  const scoped = (value: unknown) => rows(value).map(ref => {
    const mapped = references.find(item => item.taskId === ref.taskId && item.displayId === ref.displayId && item.teamName === ref.teamName);
    assert.ok(mapped); return { ...ref, teamName: mapped.canonicalTeamName };
  });
  assert.deepEqual(tasks[0], sourceTasks[0]);
  assert.deepEqual(tasks[1], { ...sourceTasks[1], descriptionTaskRefs: scoped(sourceTasks[1]!.descriptionTaskRefs) });
  assert.deepEqual(tasks.map(task => task.owner), ['bob', 'carol']);
  const expectedInboxes = Object.fromEntries(Object.entries(sourceInboxes).map(([name, messages]) =>
    [name, rows(messages).map(message => ({ ...message, taskRefs: scoped(message.taskRefs) }))]));
  assert.deepEqual(inboxes, expectedInboxes, 'all raw notices and human history remain in their original inboxes');
  const messages = Object.values(expectedInboxes).flat();
  assert.deepEqual(product.messages, messages);
  return { members, tasks, messages, inboxes, references };
}

/** Census actual structured source references without collapsing different display aliases. */
export function finiteMixedSourceReferenceCensus(tasks: unknown[], inboxes: FiniteImportRow): TaskRef[] {
  const found = new Map<string, TaskRef>();
  const add = (value: unknown) => {
    if (value === undefined) return;
    assert.ok(Array.isArray(value));
    for (const item of value) {
      const ref = finiteImportRow(item);
      assert.deepEqual(Object.keys(ref).sort(), ['displayId', 'taskId', 'teamName']);
      const { taskId, displayId, teamName } = ref;
      assert.ok(typeof taskId === 'string' && typeof displayId === 'string' && typeof teamName === 'string');
      found.set(JSON.stringify([taskId, displayId, teamName]), { taskId, displayId, teamName });
      assert.ok(found.size <= 16);
    }
  };
  for (const item of tasks) {
    const task = finiteImportRow(item); add(task.descriptionTaskRefs); add(task.promptTaskRefs);
  }
  for (const value of Object.values(inboxes)) {
    assert.ok(Array.isArray(value));
    for (const item of value) add(finiteImportRow(item).taskRefs);
  }
  return [...found].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);
}

/** Full raw history, not a filtered list of authored or non-notification messages. */
export async function readFiniteMixedInboxes(teamRoot: string): Promise<FiniteImportRow> {
  assert.deepEqual((await readdir(join(teamRoot, 'inboxes'))).sort(), ['bob.json', 'carol.json']);
  return Object.fromEntries(await Promise.all(['bob', 'carol'].map(async name => {
    const value: unknown = JSON.parse(await readFile(join(teamRoot, 'inboxes', name + '.json'), 'utf8'));
    assert.ok(Array.isArray(value) && value.length <= 4);
    return [name, value] as const;
  })));
}

export function assertFiniteMixedMessagePage(value: unknown, expected: FiniteImportRow[]): void {
  const page = finiteImportRow(value); assert.ok(Array.isArray(page.messages));
  const messages = page.messages.map(finiteImportRow); assert.equal(messages.length, expected.length);
  for (const original of expected) {
    const matches = messages.filter(message => message.messageId === original.messageId);
    assert.equal(matches.length, 1);
    for (const field of ['messageId', 'from', 'to', 'source', 'text', 'taskRefs', 'summary', 'timestamp', 'read', 'actionMode'])
      assert.deepEqual(matches[0]![field], original[field]);
  }
}

export async function readFiniteMixedImportedProduct(root: string, seed: FiniteImportRow): Promise<FiniteImportRow> {
  assert.equal(seed.sourceKind, FINITE_MIXED_SOURCE_KIND);
  assert.equal(seed.sourceInbox, FINITE_MIXED_SOURCE_INBOX);
  const team = join(root, 'hoststore/teams', FINITE_SOURCE_TEAM);
  assert.ok(Array.isArray(seed.sourceTasks) && seed.sourceTasks.length === 2);
  const tasks = await Promise.all(seed.sourceTasks.map(value =>
    finiteImportJson(join(root, 'hoststore/tasks', FINITE_SOURCE_TEAM, String(finiteImportRow(value).id) + '.json'))));
  const inboxes = await readFiniteMixedInboxes(team);
  return { owner: await finiteImportJson(join(team, '.host-owner/state.json')), tasks, inboxes,
    messages: Object.values(inboxes).flat(),
    origin: await finiteImportJson(join(team, '.host-owner/import/source.json')) };
}
