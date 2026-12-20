#!/usr/bin/env node
// Original Host UI and actual OpenCode sessions. Only the inference HTTP boundary is synthetic.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION } from '../../src/features/opencode-runtime-installer/core/domain/hostBootstrapVersion.ts';
import { CdpClient } from './comment-notification/cdp.mjs';
import { readCreateCheckDiagnostics } from './opencode-diagnostics/real-runtime-diagnostics.mjs';
import { capturePeerInstalledHost, prepareNativeDesktopEnvironment, removeDisposablePeerRoot } from './opencode-native-desktop-environment.ts';
import { startGroupChatModelServer } from './group-chat-model-server.ts';
import { createPeerModelFixture } from './opencode-peer-model-fixture.ts';
import { hasCommittedHostPeerRead } from './opencode-peer-read-proof.ts';
import { openOriginalCreateForm } from '../legacy-agent-host/desktop-create-config-ui-smoke.ts';
import { createDesktopUiControls, desktopJsLiteral as literal } from '../legacy-agent-host/desktop-ui-controls.ts';
import { isOpenCodeModelProbe } from '../../packages/legacy-agent-host/tests/fixtures/native-opencode-team/model-probe.ts';
import { COORDINATION_PROMPT, COORDINATION_TOOLS } from '../../packages/legacy-agent-host/tests/fixtures/native-opencode-team/model.ts';

assert.equal(process.platform, 'linux', 'This synthetic OpenCode peer E2E requires Linux');
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { root, projectPath, teamName, env } = await prepareNativeDesktopEnvironment();
// Passive Host preparation/probe timing rows (closed stages and numbers) for the failure receipt.
env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS = '1';
const originalRoot = await lstat(root, { bigint: true });
const store = path.join(env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR, 'agent-backend/host/store');
const output = process.env.OPENCODE_PEER_E2E_EVIDENCE || path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'opencode-peer-e2e-' + randomUUID());
await mkdir(output, { recursive: true });
const ledgerOutput = path.join(output, 'peer-read-receipts.json');
const modelOutput = path.join(output, 'model-requests.ndjson');
const screenshot = path.join(output, 'alice-bob-desktop.png');
const candidates = new Map(), actions = new Map(), seedReports = new Map(), observations = new Map();
const seedReads = [], uiSteps = [];
let setupRestart = null, desktopStarts = 0;
let peerSnapshot, model, client, app, ui, team, launch, capturedSessions;
let launched = false, stopped = false, stopSubmitted = false, phase = 'setup', logs = '', latestRuntime;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const syntheticPeer = createPeerModelFixture({ protocol: 'host', teamName, candidates, actions, seedReports, observations });
async function syntheticModelTurn(body) {
  assert.equal(body.model, 'group-e2e', 'Every actual probe and peer request must use the selected model');
  if (isOpenCodeModelProbe(body)) return { id: 'TEST-host-native-model-probe', text: 'OK' };
  const coordination = syntheticCoordinationTurn(body);
  if (coordination) return coordination;
  return syntheticPeer(body);
}
/** The Host's local-readiness coordination check: the actual two inert tools, then OK. */
function syntheticCoordinationTurn(body) {
  const offered = (Array.isArray(body.tools) ? body.tools : []).map(tool => tool?.function?.name).sort();
  if (offered.join(',') !== [...COORDINATION_TOOLS].sort().join(',')) return undefined;
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const text = content => typeof content === 'string' ? content
    : Array.isArray(content) && content.length === 1 && content[0]?.type === 'text' ? content[0].text : '';
  const users = messages.filter(message => message.role === 'user');
  assert.ok(users.length === 1 && text(users[0].content).includes(COORDINATION_PROMPT), 'original coordination prompt');
  const results = messages.filter(message => message.role === 'tool').map(message => JSON.parse(text(message.content)));
  if (results.length === 0) return { id: 'TEST_COORDINATION_0', name: COORDINATION_TOOLS[0], input: {} };
  const { nonce, destination } = results[0];
  assert.ok(destination === 'native-local-coordination-v1' && /^[a-f0-9]{64}$/.test(nonce), 'actual coordination briefing');
  if (results.length === 1) return { id: 'TEST_COORDINATION_1', name: COORDINATION_TOOLS[1], input: { nonce, destination } };
  assert.ok(results.length === 2 && results[1].accepted === true && results[1].nonce === nonce, 'original nonce accepted');
  return { id: 'TEST-host-native-coordination', text: 'OK' };
}
function owned() {
  assert.ok(app?.pid && app.exitCode === null && app.signalCode === null, 'Original Electron launcher remains owned');
}
async function wait(label, fn, ms = 180_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (app) owned();
    assert.equal(model?.errors.length ?? 0, 0, 'TEST model boundary must remain valid');
    try { const found = await fn(); if (found) return found; }
    catch (error) { if (!/execution context was destroyed|cannot find.*execution context/i.test(String(error))) throw error; }
    await pause(400);
  }
  throw Error('Timed out: ' + label);
}
async function getPort() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
const api = expression => client.evaluate('(async()=>await (' + expression + '))()');
async function readOwned(relative) {
  const target = path.join(store, relative);
  assert.ok(target.startsWith(store + path.sep), 'Only this captured TEST Host store is readable');
  const source = await lstat(root, { bigint: true });
  assert.ok(source.isDirectory() && source.dev === originalRoot.dev && source.ino === originalRoot.ino && source.uid === originalRoot.uid,
    'Original disposable TEST root cannot be replaced');
  assert.equal(await realpath(store), store, 'Original TEST Host store is not redirected');
  assert.equal(await realpath(target), target, 'Original TEST record is not redirected');
  const before = await lstat(target, { bigint: true });
  assert.ok(before.isFile() && before.size <= 8n * 1024n * 1024n, 'Bounded original Host record');
  const bytes = await readFile(target, 'utf8');
  return JSON.parse(bytes);
}
async function inbox(member) {
  assert.ok(['alice', 'bob', 'user'].includes(member));
  try { const value = await readOwned(`teams/${teamName}/inboxes/${member}.json`); assert.ok(Array.isArray(value)); return value; }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
async function records(directory) {
  const names = await readdir(path.join(store, directory), { withFileTypes: true });
  const selected = names.filter(entry => /^[a-f0-9]{64}\.json$/.test(entry.name));
  assert.ok(names.length <= 512 && selected.length <= 256 && selected.every(entry => entry.isFile()));
  return Promise.all(selected.map(entry => readOwned(path.join(directory, entry.name))));
}
async function sessions() {
  const parent = 'runtime-sessions';
  const names = await readdir(path.join(store, parent), { withFileTypes: true });
  assert.ok(names.length <= 16 && names.every(entry => entry.isDirectory() && /^[a-f0-9]{64}$/.test(entry.name)));
  const values = (await Promise.all(names.map(entry => records(path.join(parent, entry.name))))).flat();
  return values.filter(value => value.binding?.runId === launch.launchId);
}
const commands = () => records(`teams/${teamName}/.host-owner/commands`);
async function currentTeam() {
  owned();
  const value = await api('window.electronAPI.agentBackend.getConnections()');
  assert.equal(value.state, 'ready');
  assert.equal(value.unavailableOwners?.length ?? 0, 0);
  const rows = value.bindings.filter(binding => binding.label === teamName && binding.projectContextMode === 'shared' && !binding.projectContext);
  assert.equal(rows.length, 1, 'One exact UI-created shared Team');
  if (team) assert.deepEqual(rows[0].handle, team.handle, 'Original Host handle cannot be replaced');
  return rows[0].handle;
}
async function readHost(operation, payload = {}) {
  assert.ok(['team.snapshot', 'team.roster.read', 'team.launch.read', 'runtime.read'].includes(operation));
  await currentTeam();
  const value = await api(`window.electronAPI.agentBackend.invoke(${literal({ handle: team.handle, commandId: randomUUID(), operation, payload })})`);
  await currentTeam();
  assert.equal(value.ok, true, 'Original Host read: ' + String(value.code));
  assert.ok(value.value && typeof value.value === 'object'); return value.value;
}
async function selected() {
  owned(); await currentTeam();
  assert.equal(await client.evaluate('window.__agentTeamsDevStore?.getState().selectedTeamName'), team.key);
}
async function replace(selector, text, label) {
  await ui.scrollTo(selector, label); await ui.click(selector, label);
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, commands: ['selectAll'] });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2 });
  await client.send('Input.insertText', { text });
}
async function checked(selector, desired, label) {
  await ui.scrollTo(selector, label);
  const state = await client.evaluate(`document.querySelector(${literal(selector)})?.getAttribute('data-state')`);
  assert.ok(state === 'checked' || state === 'unchecked', label);
  const wanted = desired ? 'checked' : 'unchecked';
  if (state !== wanted) await ui.click(selector, label);
  await ui.waitRead(`document.querySelector(${literal(selector)})?.getAttribute('data-state')===${literal(wanted)}`, label + ' retained');
}
async function createOriginalTeam() {
  await openOriginalCreateForm(client, ui, projectPath, teamName);
  const scope = '[data-testid="create-team-page"]';
  await checked(scope + ' #sync-models-with-lead', false, 'independent original peer models');
  const toggle = scope + ' button[aria-label*=" provider,"]';
  if (!await client.evaluate(`Boolean(document.querySelector(${literal(scope + ' [data-testid="team-model-selector-provider-nav-opencode"]')}))`))
    await ui.click(toggle, 'open original provider selector');
  const provider = scope + ' [data-testid="team-model-selector-provider-nav-local-models"]';
  await ui.waitRead(`Boolean(document.querySelector(${literal(provider)}))`, 'actual configured OpenCode provider');
  await ui.scrollTo(provider, 'original local OpenCode provider'); await ui.click(provider, 'select original local OpenCode provider');
  const choice = scope + ' [data-testid="team-model-selector-model-option"][data-model-id="llama.cpp/group-e2e"]';
  await ui.waitRead(`Boolean(document.querySelector(${literal(choice)}))`, 'actual original local model');
  await ui.scrollTo(choice, 'original local model'); await ui.click(choice, 'select original local model');
  await ui.waitRead(`document.querySelector(${literal(choice)})?.getAttribute('aria-pressed')==='true'`, 'local model retained');
  await ui.scrollTo(toggle, 'original selected model'); await ui.click(toggle, 'collapse original model selector');
  const optional = await ui.waitRead(`(() => {const rows=[...document.querySelectorAll(${literal(scope + ' button[aria-controls]')})].filter(e=>e.textContent.includes('Optional launch settings'));return rows.length===1?{id:rows[0].getAttribute('aria-controls'),expanded:rows[0].getAttribute('aria-expanded')}:null;})()`, 'original optional launch settings');
  if (optional.expanded !== 'true') await ui.click(scope + ' button[aria-controls=' + literal(optional.id) + ']', 'expand original launch settings');
  await ui.scrollTo(scope + ' #team-project-context-mode', 'original shared mode');
  await ui.click(scope + ' #team-project-context-mode', 'select shared mode');
  await ui.click('[role="option"]', 'original shared history', 'Shared across projects');
  await checked(scope + ' #create-skip-permissions', true, 'disposable original project permissions');
  await replace(scope + ' #team-prompt', 'Synthetic model HTTP boundary. Work only in this disposable project. Process explicit PEER_SEED, CHALLENGE and ACK messages through the real team message_send tool. Do not create tasks or edit files.', 'original TEST prompt');
  await checked(scope + ' #launch-team', true, 'original immediate launch');
  await ui.scrollTo(scope + ' button[aria-label="Edit as JSON"]', 'original peer editor');
  await ui.click(scope + ' button[aria-label="Edit as JSON"]', 'open original member JSON editor');
  await replace(scope + ' .cm-editor .cm-content .cm-line:first-child', JSON.stringify(['alice', 'bob'].map(name => ({ name, providerId: 'opencode', model: 'llama.cpp/group-e2e', role: 'Test peer' })), null, 2), 'original Alice/Bob definitions');
  await ui.waitRead(`document.querySelector(${literal(scope + ' input[aria-label="Member 2 name"]')})?.value==='bob'`, 'two original peers retained');
  const createActionText = /** @type {const} */ (['Create', 'Skip preflight and create']);
  await ui.scrollTo(scope + ' button', 'original Create', createActionText);
  await ui.click(scope + ' button', 'submit original Create once', createActionText);
  await ui.waitRead(`!document.querySelector(${literal(scope + ' #team-name')})`, 'original Create preparation and launch', 240_000);
  const originalHandle = await currentTeam();
  assert.ok(typeof originalHandle.handleId === 'string' && originalHandle.handleId.length > 0 && originalHandle.handleId.length <= 256 && !originalHandle.handleId.includes('\0'));
  const handle = Object.freeze({ handleId: originalHandle.handleId }); team = Object.freeze({ handle, key: 'host-team:' + encodeURIComponent(handle.handleId) });
  launched = true;
  await ui.waitRead(`window.__agentTeamsDevStore?.getState().selectedTeamName===${literal(team.key)}`, 'original Create selects the new Team');
  await selected();
  const roster = await readHost('team.roster.read');
  assert.equal(roster.savedSettings.model, 'llama.cpp/group-e2e');
  assert.equal(roster.savedSettings.providerId, 'opencode'); assert.equal(roster.savedSettings.cwd, projectPath);
  assert.equal(roster.savedSettings.projectContextMode, 'shared');
  launch = await wait('original native OpenCode launch', async () => {
    const value = await readHost('team.launch.read');
    assert.ok(!['failed', 'unknown'].includes(value.status), 'Original Host launch did not fail');
    return value.status === 'ready' && value.ready === value.expected && value.expected === 3 ? value : false;
  }, 240_000);
  const values = await sessions();
  capturedSessions = Object.fromEntries(['alice', 'bob'].map(name => {
    const member = roster.members.find(value => value.name === name); assert.ok(member);
    const found = values.filter(value => value.binding?.memberId === member.memberId);
    assert.equal(found.length, 1); const value = found[0];
    assert.equal(value.nativeReady, true); assert.equal(value.custody, 'owned'); assert.equal(value.phase, 'allocated');
    assert.ok(typeof value.sessionRef === 'string' && value.sessionRef);
    return [name, Object.freeze({ binding: Object.freeze({ ...value.binding }), sessionRef: value.sessionRef })];
  }));
  assert.notEqual(capturedSessions.alice.sessionRef, capturedSessions.bob.sessionRef);
  assert.notEqual(capturedSessions.alice.binding.memberId, capturedSessions.bob.binding.memberId);
  return { handle: team.handle, launchId: launch.launchId, sessions: capturedSessions };
}
async function sendOriginalSeed(from, text) {
  await selected();
  if (await client.evaluate(`Boolean(document.querySelector('button[aria-label="Back to chats"]'))`))
    await ui.click('button[aria-label="Back to chats"]', 'original Back to chats');
  await ui.click('button[aria-label^=' + literal(from + ',') + ']', 'original addressed member thread');
  await ui.click('.message-composer-action-modes button[role="radio"]', 'original Do mode', 'Do');
  assert.equal(await client.evaluate("document.querySelector('.message-composer-flat-layout textarea')?.id"), 'compose-' + team.key);
  await ui.click('.message-composer-flat-layout textarea', 'original addressed Composer');
  await client.send('Input.insertText', { text }); await selected();
  await ui.click('button.message-composer-send-button', 'send original human seed once', 'Send');
  await ui.waitRead("document.querySelector('.message-composer-flat-layout textarea')?.value===''", 'original Composer accepted seed', 60_000);
}
async function proofFor(message, nonce) {
  const kind = message.from === 'user' ? 'seed' : message.text.startsWith('CHALLENGE:') ? 'challenge' : 'ack';
  const original = capturedSessions[message.to]; assert.ok(original);
  const current = (await sessions()).filter(value => isDeepStrictEqual(value.binding, original.binding));
  assert.equal(current.length, 1, 'Original native recipient binding retained');
  const commandRows = await commands(), matching = commandRows.filter(value => value.effects?.messageId === message.messageId);
  if (matching.length !== 1) return null;
  const command = matching[0];
  let delivery;
  try { delivery = await readOwned(`teams/${teamName}/.host-owner/outbox/${command.effects.deliveryId}.json`); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const replyAction = kind === 'seed' ? seedReports.get('seed-report:' + nonce) : kind === 'challenge' ? actions.get('ack:' + nonce) : undefined;
  const replies = replyAction ? (await inbox(replyAction.to)).filter(value => value.messageId === replyAction.messageId) : [];
  const replyCommand = replyAction ? commandRows.find(value => value.commandId === replyAction.commandId) : undefined;
  const proof = { original, session: current[0], message, command, delivery, observation: observations.get(kind + ':' + nonce),
    candidate: candidates.get(nonce), nonce, senderAction: actions.get(kind + ':' + nonce), replyAction, replies, replyCommand };
  if (!hasCommittedHostPeerRead(proof)) return null;
  // Retain only peer/protocol evidence; private native configurations are never archived.
  return { kind, nonce, message, command, delivery, original, observation: proof.observation,
    input: current[0].inputs.find(value => value.intent.inputId === delivery.inputId),
    ...(replyAction ? { replyMessageId: replyAction.messageId, replyCommand } : {}) };
}

function groupAlive(pid) {
  assert.ok(Number.isSafeInteger(pid) && pid > 0);
  try { process.kill(-pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}
function portClosed(port) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(false); });
    socket.once('error', error => { socket.destroy(); if (error.code === 'ECONNREFUSED') resolve(true); else reject(error); });
    socket.setTimeout(1000, () => { socket.destroy(); reject(new Error('Original CDP retirement observation unavailable')); });
  });
}
async function pinInstalled(binary) {
  const resolved = await realpath(binary); assert.ok(resolved.startsWith(root + path.sep));
  const before = await lstat(resolved, { bigint: true }); assert.ok(before.isFile());
  const hash = createHash('sha256'); for await (const chunk of createReadStream(resolved)) hash.update(chunk);
  const after = await lstat(resolved, { bigint: true });
  for (const key of ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs']) assert.equal(after[key], before[key]);
  return { path: resolved, sha256: hash.digest('hex'), device: String(before.dev), inode: String(before.ino), size: String(before.size) };
}
async function startDesktop() {
  assert.ok(desktopStarts++ < 2, 'Only one installation prerequisite restart is permitted');
  phase = 'native-desktop-startup'; logs = ''; const port = await getPort();
  app = spawn(process.execPath, [path.join(repo, 'scripts/dev-with-runtime.mjs'), '--remoteDebuggingPort', String(port), '--noSandbox'],
    { cwd: repo, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [app.stdout, app.stderr]) stream.on('data', bytes => { logs = (logs + bytes.toString()).slice(-30_000); });
  const address = await wait('owned Electron CDP', async () => {
    if (!logs.includes('DevTools listening on ws://127.0.0.1:' + port + '/')) return false;
    const pages = await fetch('http://127.0.0.1:' + port + '/json/list').then(value => value.json()).catch(() => []);
    return pages.find(value => value.type === 'page' && value.url?.startsWith('http://localhost:'))?.webSocketDebuggerUrl ?? false;
  }, 180_000);
  client = await CdpClient.connect(address); await client.send('Runtime.enable'); await client.send('Page.enable');
  await wait('native startup', () => api('window.electronAPI?.startup?.getStatus().then(x=>x.ready)').catch(() => false));
  return port;
}
async function run() {
  model = await startGroupChatModelServer(modelOutput, syntheticModelTurn);
  Object.assign(env, { OPENCODE_DISABLE_AUTOUPDATE: '1', NODE_BINARY: process.execPath, SHELL: '/bin/sh',
    NO_SANDBOX: '1', AGENT_TEAMS_DISABLE_SOURCEMAPS: '1', pnpm_config_verify_deps_before_run: 'false' });
  for (const name of ['DISPLAY', 'XAUTHORITY', 'LANG', 'CI', 'PATH']) if (process.env[name]) env[name] = process.env[name];
  await writeFile(path.join(env.AGENT_TEAMS_ELECTRON_CLAUDE_ROOT, 'agent-teams-config.json'), JSON.stringify({ general: { appLocale: 'en', agentLanguage: 'en', theme: 'dark', defaultTab: 'teams' } }));
  await mkdir(path.join(env.AGENT_TEAMS_ELECTRON_CLAUDE_ROOT, 'projects'), { recursive: true });
  await writeFile(path.join(projectPath, 'opencode.json'), JSON.stringify({
    $schema: 'https://opencode.ai/config.json', provider: { 'llama.cpp': { npm: '@ai-sdk/openai-compatible',
      options: { baseURL: model.baseUrl + '/v1' }, models: { 'group-e2e': {} } } },
    model: 'llama.cpp/group-e2e', small_model: 'llama.cpp/group-e2e' }));
  let port = await startDesktop();
  phase = 'native-opencode-install';
  let installed = await api('window.electronAPI.openCodeRuntime.getStatus()');
  if (!installed.installed) {
    await api('(() => {window.__peerInstall={done:false};window.electronAPI.openCodeRuntime.install().then(value=>window.__peerInstall={done:true,value},error=>window.__peerInstall={done:true,error:String(error)});return true;})()');
    const result = await wait('owned native OpenCode installation', () => client.evaluate('window.__peerInstall?.done ? window.__peerInstall : null'), 240_000);
    if (result.error) throw Error('OpenCode installation failed: ' + result.error); installed = result.value;
  }
  assert.ok(installed.installed && installed.binaryPath?.startsWith(root), 'Actual OpenCode is installed in the disposable profile');
  assert.equal(installed.version, DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION, 'Original workflow-pinned OpenCode V1 is required');
  if (installed.state === 'failed' && installed.error === 'OpenCode is installed locally. Restart the app to make it available for teams.') {
    phase = 'native-installation-restart-prerequisite';
    const connections = await api('window.electronAPI.agentBackend.getConnections()');
    assert.ok(connections.state === 'ready' || (connections.state === 'hold' && connections.unavailableReason === 'providers-unavailable'));
    assert.deepEqual(connections.bindings, [], 'Setup restart precedes every Team creation');
    const before = await pinInstalled(installed.binaryPath), original = app;
    // Public normal Close is setup only; Create/Composer/Stop below remain actual physical UI controls.
    try { await api('window.electronAPI.windowControls.close()'); }
    catch (error) { if (!/CDP connection closed|Target closed|Session closed/i.test(String(error))) throw error; }
    const deadline = Date.now() + 40_000;
    let retired = false;
    while (Date.now() < deadline) {
      assert.equal(original.signalCode, null, 'A signalled bootstrap exit cannot qualify normal restart');
      if (original.exitCode !== null) {
        assert.equal(original.exitCode, 0, 'Original normal Close must succeed');
        if (!groupAlive(original.pid) && await portClosed(port)) { retired = true; break; }
      }
      await pause(200);
    }
    assert.equal(retired, true, 'Original launcher, process group and CDP must retire naturally');
    await client.close().catch(() => undefined); client = undefined; app = undefined;
    assert.deepEqual(await pinInstalled(installed.binaryPath), before, 'Original installed binary is retained after Close');
    const originalVersion = installed.version, originalBinaryPath = installed.binaryPath;
    port = await startDesktop();
    installed = await api('window.electronAPI.openCodeRuntime.getStatus()');
    const capturedHost = await capturePeerInstalledHost(env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR, app.pid, before, installed, DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION);
    assert.deepEqual(await pinInstalled(originalBinaryPath), before, 'New normal Host captures the same installed native bytes');
    setupRestart = { reason: 'normal installation requires first Host restart', originalPid: original.pid,
      originalExitCode: original.exitCode, originalSignal: original.signalCode, originalGroupRetired: true,
      originalPortClosed: true, native: before, version: originalVersion, capturedHost, newLauncherPid: app.pid,
      sameProfile: root, cdpPort: port, qualifiesBusinessRelaunch: false };
  }
  assert.equal(installed.state, 'ready', 'Actual captured OpenCode status must be ready before Create');
  ui = createDesktopUiControls(client, { assertOwnedRenderer: owned, nativeFocus: true, step: value => uiSteps.push(value) });
  phase = 'product-team-create'; peerSnapshot = await createOriginalTeam();
  await client.screenshot(screenshot); phase = 'peer-challenge-and-ack';
  const peerReads = [];
  for (const [from, to] of [['alice', 'bob'], ['bob', 'alice']]) {
    const nonce = randomUUID(); candidates.set(nonce, { from, to });
    await sendOriginalSeed(from, `PEER_SEED:${from}:${to}:${nonce}`);
    const proof = await wait('physical peer challenge, ACK and original human report ' + nonce, async () => {
      const seed = (await inbox(from)).filter(value => value.from === 'user' && value.text === `PEER_SEED:${from}:${to}:${nonce}`);
      const challenge = (await inbox(to)).filter(value => value.from === from && value.to === to && value.text === 'CHALLENGE:' + nonce);
      const ack = (await inbox(from)).filter(value => value.from === to && value.to === from && value.text === 'ACK:' + nonce);
      if ([seed, challenge, ack].some(values => values.length !== 1)) return false;
      const checks = await Promise.all([seed[0], challenge[0], ack[0]].map(message => proofFor(message, nonce)));
      return checks.every(Boolean) ? checks : false;
    }, 180_000);
    seedReads.push(proof[0]); peerReads.push(...proof.slice(1));
  }
  assert.equal(peerReads.length, 4); assert.equal(new Set(peerReads.map(value => value.message.messageId)).size, 4);
  assert.equal(actions.size, 4); assert.equal(seedReports.size, 2); assert.equal(seedReads.length, 2);
  assert.equal(new Set(seedReads.map(value => value.replyMessageId)).size, 2);
  assert.equal(observations.size, 6); assert.deepEqual(model.errors, []);
  // Re-read the original four persisted proofs after both directions completed.
  await wait('four committed original Host peer reads', async () => (await Promise.all(peerReads.map(value => proofFor(value.message, value.nonce)))).every(Boolean), 150_000);
  phase = 'normal-original-stop'; await selected();
  if (await client.evaluate(`Boolean(document.querySelector('button[aria-label="Back to chats"]'))`))
    await ui.click('button[aria-label="Back to chats"]', 'original Back to chats before Stop');
  await ui.scrollTo('button[aria-label="Stop"]', 'original whole Team Stop');
  stopSubmitted = true; await ui.click('button[aria-label="Stop"]', 'original whole Team Stop once', 'Stop');
  await wait('original Host native sessions retired', async () => {
    for (const member of launch.members) {
      const value = await readHost('runtime.read', { memberId: member.memberId, expectedGeneration: member.generation });
      latestRuntime = value; assert.equal(value.generation, member.generation);
      if (value.phase !== 'closed' || value.custody !== 'released') return false;
    }
    const values = await sessions();
    return Object.values(capturedSessions).every(original => values.some(value => isDeepStrictEqual(value.binding, original.binding) &&
      value.sessionRef === original.sessionRef && value.phase === 'closed' && value.custody === 'released'));
  }, 120_000);
  stopped = true;
  await writeFile(ledgerOutput, JSON.stringify({ schemaVersion: 2, success: true,
    mode: 'normal Host Create/Composer/Stop with actual OpenCode and synthetic model HTTP',
    selectedModel: 'llama.cpp/group-e2e', peerSnapshot, setupRestart, peerReads, actions: [...actions.values()], seedReads,
    seedReports: [...seedReports.values()], observations: [...observations.values()], uiSteps,
    originalStopSubmitted: true, codingTaskAndRelaunchQualified: false, screenshot: path.basename(screenshot) }, null, 2) + '\n');
  console.log('Alice/Bob native Host peer proof:', ledgerOutput);
}
/** Failure-only Host evidence: closed record kinds/phases, synthetic model counts and source-sanitized timing rows. */
async function readHostFailureObservations() {
  const commands = {}, timings = [], directory = path.join(store, 'management-commands');
  const closed = value => typeof value === 'string' && /^[a-z][a-z.-]{0,47}$/.test(value) ? value : '-';
  for (const name of (await readdir(directory).catch(() => [])).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).slice(0, 256)) {
    const record = await readFile(path.join(directory, name), 'utf8').then(JSON.parse).catch(() => null);
    const key = closed(record?.kind) + ':' + closed(record?.phase);
    commands[key] = (commands[key] ?? 0) + 1;
  }
  const prefixes = { 'Host:Preparation': 'Host preparation timing ', 'Host:OpenCodeProbe': 'OpenCode probe phase ' };
  const log = await readFile(path.join(env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR, 'logs/app-errors.ndjson'), 'utf8').catch(() => '');
  for (const line of log.split('\n').slice(-4000)) {
    try {
      const row = JSON.parse(line), prefix = prefixes[row?.namespace];
      if (!prefix || typeof row.message !== 'string' || !row.message.startsWith(prefix)) continue;
      const value = JSON.parse(row.message.slice(prefix.length));
      timings.push(row.namespace === 'Host:Preparation'
        ? { namespace: row.namespace, ...value, hostPid: undefined }
        : { namespace: row.namespace, phase: value.phase, sequence: value.sequence, elapsedMs: value.elapsedMs });
    } catch { /* A malformed row is not evidence. */ }
  }
  return { commands, timings: timings.slice(-64),
    modelRequests: model ? { turns: model.receipts.length, catalog: model.catalogRequestCount() } : null };
}
let peerProofComplete = false;
try { await run(); peerProofComplete = true; }
catch (error) {
  process.stderr.write('Peer proof failed: ' + String(error) + '\n');
  const progress = team && client ? await readHost('team.launch.read').catch(value => ({ unavailable: String(value) })) : null;
  const visible = client ? await client.evaluate('document.body.innerText.slice(-8000)').catch(() => null) : null;
  const persisted = launched ? await commands().then(values => values.filter(value => value.command?.operation === 'message.send')).catch(value => ({ unavailable: String(value) })) : null;
  const createChecks = phase === 'product-team-create'
    ? await readCreateCheckDiagnostics(env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR).catch(() => undefined) : undefined;
  const hostObservations = await readHostFailureObservations().catch(() => undefined);
  await writeFile(ledgerOutput, JSON.stringify({ schemaVersion: 2, success: false, phase, error: String(error),
    peerSnapshot, setupRestart, seedReads, seedReports: [...seedReports.values()], actions: [...actions.values()],
    observations: [...observations.values()], uiSteps, latestRuntime, progress, persisted, visible,
    createChecks, hostObservations, modelErrors: model?.errors ?? [], logTail: logs.slice(-4000) }, null, 2) + '\n');
  process.exitCode = 1;
} finally {
  if (launched && !stopSubmitted && client) {
    try { await selected(); await ui.click('button[aria-label="Stop"]', 'failure cleanup original Stop'); } catch { /* original group cleanup follows */ }
  }
  await client?.close().catch(() => undefined);
  let processGroupRetired = true;
  if (app?.pid) {
    // detached:true creates this test's own process group. The launcher may exit
    // before Electron/Vite descendants, so inspect the GROUP, not app.signalCode.
    const groupId = app.pid;
    const groupAlive = () => {
      try {
        process.kill(-groupId, 0);
        return true;
      } catch (error) {
        if (error?.code === 'ESRCH') return false;
        throw error; // EPERM and other failures are not proof of retirement.
      }
    };
    const settleGroup = async (checks) => {
      for (let attempt = 0; attempt < checks && groupAlive(); attempt++) await pause(200);
    };
    try {
      if (groupAlive()) process.kill(-groupId, 'SIGTERM');
      await settleGroup(10);
      if (groupAlive()) process.kill(-groupId, 'SIGKILL');
      await settleGroup(30);
      if (groupAlive()) throw new Error('Test-owned Electron process group did not retire');
    } catch (error) {
      processGroupRetired = false;
      process.stderr.write('Owned E2E process cleanup failed: ' + String(error) + '\n');
      process.exitCode = 1;
    }
  }
  await model?.close().catch((error) => {
    process.stderr.write('TEST model server cleanup failed: ' + String(error) + '\n');
    process.exitCode = 1;
  });
  // Never delete the disposable profile while an owned descendant may use it.
  if (processGroupRetired && stopped && process.env.OPENCODE_PEER_E2E_KEEP !== '1')
    await removeDisposablePeerRoot(
      root,
      originalRoot,
      peerProofComplete && !process.exitCode
    ).catch((error) => {
      process.stderr.write('TEST disposable profile cleanup failed: ' + String(error) + '\n');
      process.exitCode = 1;
    });
}
