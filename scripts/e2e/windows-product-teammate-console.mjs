#!/usr/bin/env node
// Real Windows Electron/teammate lifecycle. Only the model HTTP boundary is synthetic.
// No credentials, paid inference, user projects or production profiles are used.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CdpClient } from './comment-notification/cdp.mjs';
import { readAppLogCensus, readCreateCheckDiagnostics } from './opencode-diagnostics/real-runtime-diagnostics.mjs';
import { windowsNativeToolchainEnvironment } from './opencode-diagnostics/windows-build-environment.mjs';
import { prepareNativeDesktopEnvironment } from './opencode-native-desktop-environment.ts';
import { startGroupChatModelServer } from './group-chat-model-server.ts';
import { proveNativeBudgetStop, seedNativeBudgetStopLedger } from './team-budget-stop-native.mjs';
import { createWindowsProductHostUi, isRetryableWindowsHostRead, readWindowsHostMemberGeneration } from './windows-product-host-ui.ts';
import { captureWindowsNativeActor, nativeIdentityCommand, readDefaultWindowsHostSelection,
  sameWindowsExecutable } from './windows-product-native-identity.mjs';

assert.equal(process.platform, 'win32', 'This proof requires a Windows GUI runner');
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const modelId = 'claude-sonnet-4-6';
const fixture = await prepareNativeDesktopEnvironment();
const { root, projectPath, teamName, env } = fixture;
// Each attempt owns fresh observer handshake/result files; CI still uploads the parent directory.
const evidenceRoot = process.env.WINDOWS_PRODUCT_CONSOLE_EVIDENCE ||
  path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'windows-product-console');
const receiptDir = path.join(evidenceRoot, 'run-' + randomUUID());
await mkdir(receiptDir, { recursive: true });
const receiptPath = path.join(receiptDir, 'windows-product-console.json');
const modelPath = path.join(receiptDir, 'model-requests.ndjson');
const screenshot = path.join(receiptDir, 'windows-product-console.png');
const hwndReady = path.join(receiptDir, 'hwnd-ready.txt');
const hwndStop = path.join(receiptDir, 'hwnd-stop.txt');
const hwndProof = path.join(receiptDir, 'window-observation.json');
const usageCcusageMarker = path.join(receiptDir, 'usage-ccusage-process.json');
const usageTokscaleMarker = path.join(receiptDir, 'usage-tokscale-process.json');
const heldToolPidPath = path.join(receiptDir, 'owned-held-powershell.pid');
const usageProcessScript = [
  "const fs = require('node:fs')",
  "fs.writeFileSync(process.argv[1], JSON.stringify({pid:process.pid,source:process.argv[2]}))",
  "process.stdout.write('[]')",
  "setTimeout(() => process.exit(0), 700)",
].join(';');
const proofs = new Map();
const expected = new Map();
const identityRequests = new Map();
const identityProofs = new Set();
const capturedActors = [];
const uiSteps = [];
let app;
let appSpawnError = null;
let appBirth;
let mainBirth;
let client;
let hostUi;
let hostSelection;
let originalTeam;
let mainInspector;
let model;
let launched = false;
let stopped = false;
let originalMember;
let initialMember;
let appManagedRosterAttachConfirmed = false;
let teamAliveBeforeAttach = null;
let attachLivenessDiagnostics = null;
let addMemberUiReceipt = null;
let forceExitMember;
let forceExitOwnedLauncher;
let forceExitHeldTool;
// Retain exact PID/birth evidence from budget-team processes for safe cleanup.
const budgetOwnedProcesses = [];
let forceExitPidEvidence = null;
let hwndObserver;
let hwndObserverSpawnError = null;
let hwndObserverLog = '';
let hwndEvidence;
let usageImporterProcesses = [];
let heldTool;
let log = '';
let phase = 'setup';
let protocolFailure = null;
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function contentText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(contentText).join('\n');
  if (!isRecord(value)) return '';
  return typeof value.text === 'string' ? value.text : contentText(value.content);
}

function modelToolDecision(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const requestText = messages.filter(m => m?.role === 'user').map(m => contentText(m.content)).join('\n');
  const directive = [...requestText.matchAll(/WIN_NATIVE_TOOL:(cmd|git|powershell|hold|identity):([0-9a-f-]{36})/g)].at(-1);
  if (!directive) return undefined;
  const kind = directive[1], token = directive[2], key = kind + ':' + token;
  if (!expected.has(key)) return { id: 'unowned-request-' + token, text: 'No owned test action' };
  const toolId = 'toolu_' + token.replaceAll('-', '') + '_' + kind;
  const result = messages.flatMap(m => {
    if (m?.role === 'tool' && m.tool_call_id === toolId)
      return [{ text: contentText(m.content), isError: m.is_error === true }];
    if (!Array.isArray(m?.content)) return [];
    return m.content.filter(part => part?.type === 'tool_result' && part.tool_use_id === toolId)
      .map(part => ({ text: contentText(part.content), isError: part.is_error === true }));
  }).at(-1);
  if (result !== undefined) {
    // Stop deliberately cancels the held tool; it is qualified by its original
    // native PID retirement, not by a normal tool_result from the model.
    if (kind === 'hold') return { id: 'held_' + token.replaceAll('-', ''), text: 'Held tool finished.' };
    if (result.isError) {
      protocolFailure = 'Real ' + kind + ' Bash tool returned an error';
      return { id: 'failed_' + token.replaceAll('-', ''), text: 'Tool failed.' };
    }
    // Require the actual native Git version alongside the marker, not just echo.
    if (kind === 'git' && !/git version\s+[0-9]/i.test(result.text)) {
      protocolFailure = 'Native git.exe did not produce its actual version text';
      return { id: 'failed_' + token.replaceAll('-', ''), text: 'Tool result did not qualify.' };
    }
    if (!result.text.includes(expected.get(key))) {
      protocolFailure = 'Actual ' + kind + ' tool result omitted its OS execution marker';
      return { id: 'failed_' + token.replaceAll('-', ''), text: 'Tool result did not qualify.' };
    }
    if (kind === 'identity') identityProofs.add(key);
    else proofs.set(key, { kind, token, marker: expected.get(key), toolId, realToolResultSeen: true });
    return { id: 'done_' + token.replaceAll('-', ''), text: 'Native tool completed.' };
  }
  const names = (Array.isArray(body.tools) ? body.tools : [])
    .map(t => t?.function?.name ?? t?.name).filter(n => typeof n === 'string');
  const bash = names.find(n => /^(?:Bash|bash|shell|functions\.shell)$/.test(n));
  assert(bash, 'Native runtime did not expose a Bash/shell tool to teammate');
  const marker = expected.get(key);
  // Run the held real PowerShell as a descendant of the app-owned teammate.
  // EncodedCommand avoids quoting or Git Bash path rewriting of the TEST marker.
  const heldScript = "$ErrorActionPreference='Stop';" +
    "[System.IO.File]::WriteAllText('" + heldToolPidPath.replaceAll("'", "''") +
    "',[string]$PID);while ($true) { Start-Sleep -Seconds 10 }";
  // Git Bash/MSYS translates native /c into a drive path; //c reaches cmd.exe as /c.
  const command = kind === 'identity'
    ? nativeIdentityCommand(identityRequests.get(key), token, marker)
    : kind === 'hold'
    ? 'powershell.exe -NoProfile -NonInteractive -EncodedCommand ' +
      Buffer.from(heldScript, 'utf16le').toString('base64')
    : kind === 'cmd'
    ? 'cmd.exe //d //c echo ' + marker
    : kind === 'git'
      ? 'git.exe --version && echo ' + marker
      : 'powershell.exe -NoProfile -NonInteractive -Command "Write-Output ' +
        marker + '; Start-Sleep -Milliseconds 600"';
  return { id: toolId, name: bash, input: { command, description: 'Disposable Windows E2E native tool probe' } };
}

async function wait(label, read, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    if (protocolFailure) throw new Error(protocolFailure);
    if (app && (app.exitCode !== null || app.signalCode !== null))
      throw new Error('Owned desktop exited during ' + label + ': ' + log.slice(-3000));
    try {
      const value = await read();
      if (value) return value;
    } catch (error) {
      if (!/execution context was destroyed|cannot find.*execution context/i.test(String(error)) && !isRetryableWindowsHostRead(error)) throw error;
      last = error;
    }
    await delay(250);
  }
  throw new Error('Timed out waiting for ' + label + (last ? ': ' + String(last) : ''));
}

async function getProcess(pid) {
  assert(Number.isSafeInteger(pid) && pid > 0, 'Process lookup requires a positive PID');
  const script = "$ErrorActionPreference='Stop';" +
    "$p=Get-CimInstance Win32_Process -Filter 'ProcessId = " + pid + "' -ErrorAction Stop;" +
    "if(-not $p){Write-Output 'null';exit 0};" +
    "if($null -eq $p.CreationDate){throw 'Win32 original process birth unavailable'};" +
    "@{pid=[int]$p.ProcessId;creation=([datetime]$p.CreationDate).ToUniversalTime().ToString('o',[System.Globalization.CultureInfo]::InvariantCulture);" +
    "command=[string]$p.CommandLine;executable=[string]$p.ExecutablePath;parent=[int]$p.ParentProcessId}|ConvertTo-Json -Compress";
  const found = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 15_000,
  });
  if (found.status !== 0 || found.error) throw new Error('Win32 original process lookup failed');
  const observed = JSON.parse(found.stdout.trim());
  if (observed !== null) {
    assert(observed && observed.pid === pid && typeof observed.creation === 'string' &&
      Number.isFinite(Date.parse(observed.creation)), 'Win32 original process identity unavailable');
  }
  return observed;
}

async function ownedStillAlive(before) {
  if (!before) return false;
  const now = await getProcess(before.pid);
  if (!now) return false;
  // A recycled numeric PID belongs to a different process: the original has exited.
  // Never signal or wait for that unrelated successor.
  if (now.creation !== before.creation) return false;
  return true;
}

/** An ordinary addressed turn binds the real native PID to its current Host member generation. */
async function captureMemberProcess(team, memberName) {
  assert(hostUi && hostSelection && mainBirth);
  const before = await hostUi.readTeam(team);
  const member = before.runtime.members[memberName];
  const generation = readWindowsHostMemberGeneration(member);
  const token = randomUUID(), key = 'identity:' + token;
  const markerPath = path.join(root, 'tmp', 'native-identity-' + token + '.json');
  identityRequests.set(key, markerPath);
  expected.set(key, 'WIN_IDENTITY_' + token);
  await hostUi.sendMember(team, memberName, 'WIN_NATIVE_TOOL:' + key);
  await wait('real native identity result for ' + memberName, async () => identityProofs.has(key), 120_000);
  const evidence = JSON.parse(await readFile(markerPath, 'utf8'));
  const observed = await captureWindowsNativeActor(evidence, token, hostSelection, mainBirth, getProcess);
  const after = await hostUi.readTeam(team);
  assert.equal(after.runtime.runId, before.runtime.runId,
    'Original roster revision changed during native actor capture');
  assert.equal(readWindowsHostMemberGeneration(after.runtime.members[memberName]), generation,
    'Original Host member generation changed during native actor capture');
  assert.equal(after.runtime.members[memberName]?.alive, true);
  const capture = { ...observed, teamKey: team.key, teamName: team.name, runId: before.runtime.runId,
    launchId: team.launchId,
    memberName, generation };
  assert(!capturedActors.some(row => row.member.pid === capture.member.pid &&
    row.member.creation === capture.member.creation), 'Each member must have its own original SDK actor');
  capturedActors.push(capture);
  return capture;
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert(address && typeof address !== 'string');
  await new Promise(resolve => server.close(resolve));
  return address.port;
}

async function api(expression) {
  assert(client);
  return client.evaluate('(async()=>await (' + expression + '))()');
}

async function waitForOwnedPowerShellDescendant(parentPid, label, timeoutMs = 60_000) {
  return wait(label, async () => {
    const marker = await readFile(heldToolPidPath, 'utf8').catch(error => {
      if (error?.code === 'ENOENT') return '';
      throw error;
    });
    if (!/^[0-9]+$/.test(marker.trim())) return false;
    const pid = Number(marker.trim());
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    const observed = await getProcess(pid);
    if (!observed?.command?.toLowerCase().includes('powershell.exe')) return false;
    let parent = observed.parent;
    for (let depth = 0; depth < 8 && Number.isSafeInteger(parent) && parent > 0; depth++) {
      if (parent === parentPid) return observed;
      const ancestor = await getProcess(parent);
      if (!ancestor) return false;
      parent = ancestor.parent;
    }
    return false;
  }, timeoutMs);
}

async function run() {
  model = await startGroupChatModelServer(modelPath, modelToolDecision, modelId);
  Object.assign(env, windowsNativeToolchainEnvironment(), {
    ANTHROPIC_BASE_URL: model.baseUrl,
    ANTHROPIC_API_KEY: 'synthetic-owned-key',
    ANTHROPIC_AUTH_TOKEN: '',
    NODE_BINARY: process.execPath,
    OPENCODE_DISABLE_AUTOUPDATE: '1',
    AGENT_TEAMS_DISABLE_SOURCEMAPS: '1',
    pnpm_config_verify_deps_before_run: 'false',
    // Exercise actual Electron token-usage importers with owned native
    // Windows console-subsystem processes (no installed vendor CLI, no billing).
    AGENT_TEAMS_TOKEN_USAGE_CCUSAGE_COMMAND: process.execPath,
    AGENT_TEAMS_TOKEN_USAGE_CCUSAGE_ARGS: JSON.stringify([
      '-e', usageProcessScript, usageCcusageMarker, 'ccusage',
    ]),
    AGENT_TEAMS_TOKEN_USAGE_TOKSCALE_COMMAND: process.execPath,
    AGENT_TEAMS_TOKEN_USAGE_TOKSCALE_ARGS: JSON.stringify([
      '-e', usageProcessScript, usageTokscaleMarker, 'tokscale',
    ]),
    AGENT_TEAMS_TOKEN_USAGE_COMMAND_REFRESH_MS: '1',
  });
  // Only OS/display plumbing comes from the runner. Never inherit provider credentials.
  for (const key of ['CI', 'GITHUB_ACTIONS', 'RUNNER_TEMP', 'SystemRoot', 'WINDIR',
    'ComSpec', 'PATHEXT', 'Path', 'PATH', 'LANG', 'TMP', 'TEMP']) {
    if (process.env[key] && !env[key]) env[key] = process.env[key];
  }
  await writeFile(path.join(env.AGENT_TEAMS_ELECTRON_CLAUDE_ROOT, 'agent-teams-config.json'),
    JSON.stringify({ general: { appLocale: 'en', agentLanguage: 'en', theme: 'dark',
      defaultTab: 'teams', multimodelEnabled: true } }));
  await mkdir(path.join(env.AGENT_TEAMS_ELECTRON_CLAUDE_ROOT, 'projects'), { recursive: true });
  const budgetSeed=await seedNativeBudgetStopLedger({
    root,userDataRoot:env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR,
    teamName:teamName+'-budget',
  });
  phase = 'electron-startup';
  const port = await freePort();
  const inspectorPort = await freePort();
  app = spawn(process.execPath, [
    path.join(repoRoot, 'scripts/dev-with-runtime.mjs'),
    '--remoteDebuggingPort', String(port), '--inspect=' + inspectorPort,
  ], { cwd: repoRoot, env, windowsHide: true, detached: false, stdio: ['ignore', 'pipe', 'pipe'] });
  app.once('error', error => { appSpawnError = error; });
  for (const stream of [app.stdout, app.stderr]) stream.on('data', b => {
    log = (log + b.toString()).slice(-30_000);
  });
  await wait('original desktop launcher PID', async () => {
    if (appSpawnError) throw new Error('Owned desktop spawn failed: ' + String(appSpawnError));
    if (!app.pid) return false;
    const p = await getProcess(app.pid);
    if (!p || !p.command.includes('dev-with-runtime.mjs') || !p.command.includes(String(port))) return false;
    appBirth = p;
    return true;
  }, 30_000);
  const renderer = await wait('owned Electron renderer', async () => {
    if (!log.includes('DevTools listening on ws://127.0.0.1:' + port + '/')) return false;
    const targets = await fetch('http://127.0.0.1:' + port + '/json/list')
      .then(r => r.json()).catch(() => []);
    const target = targets.find(x => x.type === 'page' &&
      typeof x.url === 'string' && x.url.startsWith('http://localhost:'));
    return target?.webSocketDebuggerUrl || false;
  });
  client = await CdpClient.connect(renderer);
  await client.send('Runtime.enable');
  await client.send('Page.enable');
  hostUi = createWindowsProductHostUi(client, {
    projectPath, wait,
    assertOwnedRenderer() {
      assert(app.exitCode === null && app.signalCode === null, 'Original owned Desktop retired');
      if (protocolFailure) throw new Error(protocolFailure);
    },
    step(value) {
      assert(uiSteps.length < 1024, 'Original input evidence exceeded its finite bound');
      uiSteps.push(value);
    },
  });
  await wait('real Electron preload ready', () =>
    api('window.electronAPI?.startup?.getStatus().then(s=>s.ready)').catch(() => false));
  const inspectorUrl = await wait('owned Electron Main inspector', async () => {
    const match = new RegExp('Debugger listening on (ws://127\\.0\\.0\\.1:' +
      inspectorPort + '/[a-z0-9-]+)', 'i').exec(log);
    return match?.[1] || false;
  }, 30_000);
  mainInspector = await CdpClient.connect(inspectorUrl);
  await mainInspector.send('Runtime.enable');
  await mainInspector.evaluate(`(() => {
    const req = typeof require === 'function' ? require : process.mainModule?.require?.bind(process.mainModule);
    const {BrowserWindow} = req('electron');
    const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('http://localhost:'));
    if (!win) throw Error('Owned Electron window missing');
    globalThis.__winProductFocus = { pid: process.pid, before: win.isFocused(), blur: 0 };
    win.on('blur', () => { globalThis.__winProductFocus.blur++; });
    return true;
  })()`);
  const actualMainPid = await mainInspector.evaluate('globalThis.__winProductFocus.pid');
  mainBirth = await getProcess(actualMainPid);
  assert(mainBirth?.command?.toLowerCase().includes('electron.exe'),
    'Owned Electron Main Windows process birth/identity unavailable');
  hostSelection = await readDefaultWindowsHostSelection(env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR, model.baseUrl);
  // Start the original Win32 observer before product team creation. This avoids
  // adding its cold-start delay after Alice is provisioned, when a synthetic
  // idle lead may retire before the real addMember IPC. Keep one unbroken
  // foreground/HWND observation through Bob and native tools.
  const focusReady = await mainInspector.evaluate(`(() => {
    const req = typeof require === 'function' ? require : process.mainModule?.require?.bind(process.mainModule);
    const win = req('electron').BrowserWindow.getAllWindows()
      .find(w => w.webContents.getURL().startsWith('http://localhost:'));
    if (!win) return false;
    if (!win.isFocused()) win.focus();
    globalThis.__winProductFocus.before = win.isFocused();
    globalThis.__winProductFocus.blur = 0;
    return win.isFocused();
  })()`);
  assert(focusReady, 'Could not establish focused owned Electron window before tool E2E');
  phase = 'native-window-observer';
  hwndObserver = spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(repoRoot, 'scripts/e2e/windows-product-console-hwnd.ps1'),
    '-ReadyPath', hwndReady, '-StopPath', hwndStop,
    '-EvidencePath', hwndProof, '-MainPid', String(mainBirth.pid),
  ], { windowsHide: true, cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] });
  hwndObserver.once('error', error => { hwndObserverSpawnError = error; });
  for (const stream of [hwndObserver.stdout, hwndObserver.stderr]) stream.on('data', chunk => {
    hwndObserverLog = (hwndObserverLog + chunk.toString()).slice(-4000);
  });
  await wait('owned native HWND observer ready', async () => {
    if (hwndObserverSpawnError)
      throw new Error('Native HWND observer spawn failed: ' + String(hwndObserverSpawnError));
    if (hwndObserver.exitCode !== null)
      throw new Error('Native HWND observer failed: ' + hwndObserverLog);
    return (await readFile(hwndReady, 'utf8').catch(() => '')) === 'ready';
  }, 45_000);
  phase = 'real-product-team-create';
  originalTeam = await hostUi.createTeam(teamName);
  launched = true;
  const beforeAttach = await hostUi.readTeam(originalTeam);
  attachLivenessDiagnostics = { selection: originalTeam.key, runId: originalTeam.runId,
    members: Object.keys(beforeAttach.runtime.members) };
  assert.deepEqual(Object.keys(beforeAttach.runtime.members).sort(), ['alice', 'team-lead']);
  teamAliveBeforeAttach = beforeAttach.alive;
  assert.equal(teamAliveBeforeAttach, true, 'Original Host Team must be live before Add');
  // Every initial native actor is bound by an actual addressed SDK tool turn.
  // No legacy PID field, runtime event file, or numerical PID alone establishes ownership.
  await captureMemberProcess(originalTeam, 'team-lead');
  initialMember = (await captureMemberProcess(originalTeam, 'alice')).member;
  phase = 'app-managed-teammate-attach';
  const attachedName = 'bob';
  await hostUi.addMember(originalTeam, attachedName);
  const attached = await captureMemberProcess(originalTeam, attachedName);
  originalMember = attached.member;
  assert.notEqual(originalMember.pid, initialMember.pid,
    'The UI-added teammate must have its own original native SDK PID');
  const afterAttach = await hostUi.readTeam(originalTeam);
  assert.deepEqual(Object.keys(afterAttach.runtime.members).sort(), ['alice', 'bob', 'team-lead']);
  // readTeam verifies the same handle and launch; roster revisions legitimately advance on Add.
  assert.equal(afterAttach.runtime.members.alice.runtimeGeneration,
    beforeAttach.runtime.members.alice.runtimeGeneration, 'Live Add cannot replace Alice');
  addMemberUiReceipt = { selection: originalTeam.key, runId: afterAttach.runtime.runId,
    launchId: originalTeam.launchId,
    memberName: attachedName, generation: attached.generation, nativePid: originalMember.pid };
  appManagedRosterAttachConfirmed = true;
  await client.screenshot(screenshot);
  phase = 'native-tool-invocations';
  for (const kind of ['cmd', 'git', 'powershell']) {
    const token = randomUUID(), key = kind + ':' + token;
    expected.set(key, 'WIN_TOOL_' + kind.toUpperCase() + '_' + token);
    await hostUi.sendMember(originalTeam, attachedName, 'WIN_NATIVE_TOOL:' + key);
    await wait('original ' + kind + ' tool result in live teammate runtime',
      () => proofs.get(key) || false, 150_000);
  }
  assert.equal(proofs.size, 3);
  assert.equal(model.errors.length, 0, 'Synthetic model protocol produced errors');
  // Keep the same real Win32 HWND/focus observer running while the actual
  // production token-usage IPC executes both CLI importers in Electron Main.
  // Marker files are written by the child processes, not by test fixtures.
  phase = 'product-token-usage-importers';
  for (const marker of [usageCcusageMarker, usageTokscaleMarker]) {
    await rm(marker, { force: true });
  }
  const usageRefresh = await api('window.electronAPI.tokenUsage.refreshSnapshot()');
  assert(usageRefresh && typeof usageRefresh === 'object' &&
    usageRefresh.success !== false && !usageRefresh.error,
    'Product token-usage importer refresh IPC failed');
  usageImporterProcesses = [];
  for (const [source, marker] of [
    ['ccusage', usageCcusageMarker],
    ['tokscale', usageTokscaleMarker],
  ]) {
    const entry = JSON.parse(await readFile(marker, 'utf8'));
    assert.equal(entry?.source, source, 'Real CLI importer marker source mismatch');
    assert(Number.isSafeInteger(entry.pid) && entry.pid > 0,
      'CLI importer did not report its real native child PID');
    usageImporterProcesses.push({ source, pid: entry.pid });
  }
  assert.equal(usageImporterProcesses.length, 2);
  for (const ownedChild of usageImporterProcesses) {
    await wait('owned ' + ownedChild.source + ' importer process retired', async () =>
      (await getProcess(ownedChild.pid)) === null, 20_000);
  }
  // Stop during a live native tool call to prove the /T path retires the
  // original tool descendant, not only Bob's process after idle tool calls.
  phase = 'native-held-tool-before-product-stop';
  await rm(heldToolPidPath, { force: true });
  const holdToken = randomUUID(), holdKey = 'hold:' + holdToken;
  expected.set(holdKey, 'WIN_HOLD_' + holdToken);
  await hostUi.sendMember(originalTeam, 'bob', 'WIN_NATIVE_TOOL:' + holdKey);
  heldTool = await waitForOwnedPowerShellDescendant(originalMember.pid,
    'original live PowerShell descendant of Bob');
  assert(await ownedStillAlive(heldTool), 'Real held PowerShell exited before product Stop');
  await writeFile(hwndStop, 'stop');
  hwndEvidence = await wait('owned native HWND observer evidence', async () => {
    try { return JSON.parse(await readFile(hwndProof, 'utf8')); }
    catch (error) { if (error?.code === 'ENOENT') return false; throw error; }
  }, 30_000);
  assert(hwndEvidence.completedByOwnedStop && hwndEvidence.actualNativeHwndEnumerated,
    'Native observer did not complete real HWND enumeration');
  assert(hwndEvidence.sampleCount >= 5, 'Native HWND observer did not sample the tool interval');
  assert(hwndEvidence.foregroundInitiallyMain, 'Actual Electron Main was not foreground');
  assert.equal(hwndEvidence.foregroundOtherPidSamples, 0,
    'Another process took the foreground during real tool calls');
  assert.deepEqual(hwndEvidence.unexpectedNewConsoleWindows, [],
    'Visible native Windows console window was observed during real product tool calls');
  phase = 'product-stop';
  await hostUi.stopTeam(originalTeam);
  stopped = true;
  await wait('all original native Team actors retired after ordinary Stop', async () => {
    for (const actor of capturedActors.filter(actor => actor.teamKey === originalTeam.key))
      if (await ownedStillAlive(actor.member) || await ownedStillAlive(actor.launcher)) return false;
    return true;
  }, 30_000);
  await wait('original active PowerShell tool retired and product IPC reports stopped', async () => {
    const toolAlive = await ownedStillAlive(heldTool);
    let state;
    // Only while this original Stop is applying may a read cross its mutation boundary.
    try { state = await hostUi.readTeam(originalTeam); } catch (error) {
      if (/^(?:Error: )*Host read crossed a mutation boundary$/u.test(String(error).split('\n', 1)[0])) return false;
      throw error;
    }
    return !toolAlive && state.alive === false && !state.aliveTeams.includes(originalTeam.key);
  }, 30_000);
  const focus = await mainInspector.evaluate('globalThis.__winProductFocus');
  assert(focus.pid > 0 && Number.isSafeInteger(focus.blur));
  assert.equal(focus.before, true, 'Electron window did not own focus before tools');
  assert.equal(focus.blur, 0, 'Electron window blurred during real tool calls');
  phase = 'forced-actual-electron-main-exit';
  const forcedTeamName = teamName + '-force';
  const forcedTeam = await hostUi.createTeam(forcedTeamName);
  await captureMemberProcess(forcedTeam, 'team-lead');
  const forceCapture = await captureMemberProcess(forcedTeam, 'alice');
  forceExitMember = forceCapture.member;
  forceExitOwnedLauncher = forceCapture.launcher;
  assert(forceExitMember.pid !== originalMember.pid ||
    forceExitMember.creation !== originalMember.creation,
    'Forced-exit product member must have a distinct original process identity');
  assert(await ownedStillAlive(forceExitOwnedLauncher),
    'Owned Windows Job broker retired before forced Electron Main shutdown');
  assert(await ownedStillAlive(forceExitMember),
    'Forced-exit teammate had already retired before Electron Main was killed');
  // Qualify the actual Electron force-exit path with a live native tool
  // descendant too; the separate app-shaped fixture is not product proof.
  await rm(heldToolPidPath, { force: true });
  const forceHoldToken = randomUUID(), forceHoldKey = 'hold:' + forceHoldToken;
  expected.set(forceHoldKey, 'WIN_FORCE_HOLD_' + forceHoldToken);
  await hostUi.sendMember(forcedTeam, 'alice', 'WIN_NATIVE_TOOL:' + forceHoldKey);
  forceExitHeldTool = await waitForOwnedPowerShellDescendant(forceExitMember.pid,
    'original live PowerShell descendant before Electron Main force-exit', 90_000);
  assert(await ownedStillAlive(forceExitHeldTool),
    'Forced-exit tool descendant had already retired before Electron Main was killed');
  // A native held tool keeps the unrelated forced-exit teammate active while
  // the separate owned budget team is automatically stopped by real product IPC.
  phase = 'real-native-budget-auto-stop';
  const nativeBudgetStop = await proveNativeBudgetStop({
    api, wait, ownedStillAlive, root,
    userDataRoot: env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR,
    teamName, hostUi, captureMemberProcess, foreignIdentity: forceExitMember,
    expected, heldToolPidPath, waitForOwnedPowerShellDescendant,
    seed:budgetSeed, budgetOwnedProcesses,
  });
  assert(await ownedStillAlive(forceExitMember) && await ownedStillAlive(forceExitHeldTool),
    'Budget auto-stop retired the unrelated held-tool team');
  phase = 'forced-actual-electron-main-exit';
  const liveMain = await getProcess(mainBirth.pid);
  assert(liveMain?.creation === mainBirth.creation &&
    liveMain.command.toLowerCase().includes('electron.exe'),
    'Original Electron Main identity changed; refusing to force-exit a different process');
  const killedMain = spawnSync('taskkill.exe', ['/PID', String(mainBirth.pid), '/F'], {
    windowsHide: true, timeout: 15_000, encoding: 'utf8',
  });
  assert.equal(killedMain.status, 0, 'Actual Electron Main force-exit failed');
  let forceExitDescendantsRetired = false;
  // Sample both original PIDs on every iteration. Short-circuiting the teammate
  // check hides whether a native tool or its parent survived a forced Main exit.
  const forceExitDeadline = Date.now() + 45_000;
  while (Date.now() < forceExitDeadline) {
    const memberNow = await getProcess(forceExitMember.pid);
    const toolNow = await getProcess(forceExitHeldTool.pid);
    const launcherNow = forceExitOwnedLauncher.pid === forceExitMember.pid
      ? memberNow : await getProcess(forceExitOwnedLauncher.pid);
    const memberAlive = memberNow?.creation === forceExitMember.creation;
    const toolAlive = toolNow?.creation === forceExitHeldTool.creation;
    const launcherAlive = launcherNow?.creation === forceExitOwnedLauncher.creation;
    forceExitPidEvidence = {
      member: {
        pid: forceExitMember.pid, originalBirthAlive: memberAlive,
        reusedPid: Boolean(memberNow && !memberAlive),
        commandStillOwned: memberAlive
          ? sameWindowsExecutable(memberNow.executable, hostSelection.native.path) : null,
        parentPid: memberAlive ? memberNow.parent : null,
      },
      launcher: {
        pid: forceExitOwnedLauncher.pid, originalBirthAlive: launcherAlive,
        reusedPid: Boolean(launcherNow && !launcherAlive),
        commandStillOwned: launcherAlive
          ? sameWindowsExecutable(launcherNow.executable, hostSelection.broker.path) : null,
        parentPid: launcherAlive ? launcherNow.parent : null,
      },
      tool: {
        pid: forceExitHeldTool.pid, originalBirthAlive: toolAlive,
        reusedPid: Boolean(toolNow && !toolAlive),
        commandStillPowerShell: toolAlive
          ? toolNow.command.toLowerCase().includes('powershell.exe') : null,
        parentPid: toolAlive ? toolNow.parent : null,
      },
    };
    const forceActors = capturedActors.filter(actor => actor.teamKey === forcedTeam.key);
    const remaining = [];
    for (const actor of forceActors) {
      if (await ownedStillAlive(actor.member)) remaining.push(actor.member.pid);
      if (await ownedStillAlive(actor.launcher)) remaining.push(actor.launcher.pid);
    }
    forceExitPidEvidence.allOriginalActorPidsStillAlive = remaining;
    if (!memberAlive && !launcherAlive && !toolAlive && remaining.length === 0) {
      forceExitDescendantsRetired = true;
      break;
    }
    await delay(300);
  }
  assert(forceExitDescendantsRetired,
    'Original product teammate or live tool descendant survived forced Electron Main exit: ' +
      JSON.stringify(forceExitPidEvidence));
  const evidence = {
    schemaVersion: 1, success: true, platform: process.platform,
    modelBoundary: 'loopback synthetic HTTP; no paid model inference',
    realElectronMainHosted: true, realProductTeammateLaunch: true,
    realProductStopConfirmed: true, nativeOsPidBound: true,
    appManagedRosterAttachConfirmed, provisionedTeammatePid: initialMember.pid,
    appManagedAddedTeammatePid: originalMember.pid,
    originalTeammatePid: originalMember.pid, originalTeammateBirth: originalMember.creation,
    toolResults: [...proofs.values()], usageImporterProcesses, electronFocus: focus,
    heldPowerShellToolPid: heldTool.pid, heldToolRetiredAfterStop: true,
    actualConsoleWindowsEnumerated: true,
    visibleConsoleWindowsObserved: hwndEvidence.unexpectedNewConsoleWindows.length,
    foregroundOtherPidSamples: hwndEvidence.foregroundOtherPidSamples,
    nativeHwndSamples: hwndEvidence.sampleCount,
    forceAppExitDescendantsVerified: true,
    forcedElectronMainPid: mainBirth.pid,
    forceExitTeammatePid: forceExitMember.pid,
    forceExitOwnedLauncherPid: forceExitOwnedLauncher.pid,
    forceExitHeldToolPid: forceExitHeldTool.pid,
    forceExitPidEvidence, nativeBudgetStop,
    screenshot: path.basename(screenshot), nativeSdkVersion: hostSelection.sdkVersion,
    normalHostSelection: hostSelection, addMemberUiReceipt, uiSteps,
    nativeActors: capturedActors.map(({ member, launcher, lineage, ...binding }) => ({
      ...binding, memberPid: member.pid, memberBirth: member.creation,
      brokerPid: launcher.pid, brokerBirth: launcher.creation, lineage,
    })),
  };
  await writeFile(receiptPath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify({ receiptPath, ...evidence }));
}

try {
  await run();
} catch (error) {
  // Preserve read-only original PID facts when product Stop refuses confirmation.
  // A live original is never silently reclassified as stopped; identity changes
  // are recorded, and lookup errors are not treated as proof of disappearance.
  const stopFailurePidEvidence = phase === 'product-stop'
    ? await Promise.all([
        ...capturedActors.filter(actor => actor.teamKey === originalTeam?.key)
          .flatMap(actor => [[actor.memberName, actor.member], [actor.memberName + '-broker', actor.launcher]]),
        ['held-powerShell-tool', heldTool],
      ].filter(([, identity]) => Boolean(identity)).map(async ([member, identity]) => {
        try {
          const observed = await getProcess(identity.pid);
          return {
            member, pid: identity.pid, observedAlive: observed !== null,
            originalBirthMatches: observed ? observed.creation === identity.creation : null,
            originalExecutableMatches: observed ? sameWindowsExecutable(observed.executable, identity.executable) : null,
          };
        } catch {
          return { member, pid: identity.pid, processLookupFailed: true };
        }
      }))
    : [];
  await writeFile(receiptPath, JSON.stringify({
    schemaVersion: 1, success: false, phase, error: String(error),
    realProductTeammateLaunch: Boolean(originalMember || initialMember),
    appManagedRosterAttachConfirmed,
    teamAliveBeforeAttach,
    attachLivenessDiagnostics,
    addMemberUiReceipt,
    uiSteps,
    toolResults: [...proofs.values()], usageImporterProcesses,
    heldPowerShellToolPid: heldTool?.pid ?? null,
    forceExitHeldToolPid: forceExitHeldTool?.pid ?? null,
    forceExitPidEvidence,
    stopFailurePidEvidence,
    modelErrors: model?.errors ?? [],
    logTail: log.slice(-3500),
    // Closed Create refusal codes and app log counts, read before cleanup removes the profile.
    createChecks: phase === 'real-product-team-create' || phase === 'app-managed-teammate-attach'
      ? await readCreateCheckDiagnostics(env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR,
        { includeWindowsCustody: true }) : undefined,
    appLog: await readAppLogCensus(env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR),
  }, null, 2) + '\n');
  console.error('TEST_WINDOWS_CONSOLE_FAILURE', JSON.stringify({
    phase, realProductTeammateLaunch: Boolean(originalMember || initialMember),
    appManagedRosterAttachConfirmed,
  }));
  process.exitCode = 1;
} finally {
  if (launched && !stopped && client && originalTeam) {
    await hostUi.stopTeam(originalTeam).catch(() => undefined);
  }
  if (hwndObserver && hwndObserver.exitCode === null) {
    await writeFile(hwndStop, 'stop').catch(() => undefined);
    await delay(450);
    if (hwndObserver.exitCode === null) hwndObserver.kill();
  }
  await mainInspector?.close().catch(() => undefined);
  await client?.close().catch(() => undefined);
  let cleanupOk = true;
  // When the first CIM read fails, use only the original Node/libuv process
  // handle. Never authorize a PID-scoped tree kill without verified birth.
  if (app && !appBirth) {
    if (app.exitCode === null && app.signalCode === null) {
      try {
        const closed = new Promise(resolve => {
          const timer = setTimeout(() => resolve(false), 10_000);
          app.once('close', () => { clearTimeout(timer); resolve(true); });
        });
        const signalled = app.kill('SIGKILL');
        const retired = await closed;
        if (!signalled || !retired) throw new Error('Original launcher handle did not retire');
      } catch (error) {
        process.stderr.write('Owned launcher handle cleanup failed: ' + String(error) + '\n');
      }
    }
    // The Electron descendant cannot be proven retired without original birth
    // evidence. Retain this disposable profile rather than reporting cleanup.
    cleanupOk = false;
  }
  // The dev launcher can exit before Electron or a native teammate does.
  // Verify each original process birth and command before touching its PID;
  // never kill unknown/recycled PIDs or discard a still-in-use test profile.
  for (const { identity, marker } of [
    { identity: appBirth, marker: 'dev-with-runtime.mjs' },
    { identity: mainBirth, marker: 'electron.exe' },
    ...capturedActors.flatMap(actor => [
      { identity: actor.member, marker: 'claude.exe' },
      { identity: actor.launcher, marker: 'owned-process-broker.exe' },
    ]),
    { identity: heldTool, marker: 'powershell.exe' },
    { identity: forceExitHeldTool, marker: 'powershell.exe' },
    ...budgetOwnedProcesses,
  ]) {
    if (!identity) continue;
    try {
      const live = await getProcess(identity.pid);
      if (!live) continue;
      // A different process birth proves the original exited. Never signal a
      // successor that reused its numeric PID, and do not misreport that safe
      // retirement as a failure of owned fixture cleanup.
      if (live.creation !== identity.creation) continue;
      if (!live.command.toLowerCase().includes(marker.toLowerCase()))
        throw new Error('Original Windows process command no longer matches owner');
      const killed = spawnSync('taskkill.exe', ['/PID', String(identity.pid), '/T', '/F'], {
        windowsHide: true, timeout: 15_000, encoding: 'utf8',
      });
      const remaining = await getProcess(identity.pid);
      if (remaining?.creation === identity.creation) {
        throw new Error(killed.error || killed.status !== 0
          ? 'Original Windows process tree termination failed'
          : 'Original Windows PID survived verified termination');
      }
    } catch (error) {
      cleanupOk = false;
      process.stderr.write('Owned Windows E2E cleanup failed: ' + String(error) + '\n');
    }
  }
  await model?.close().catch(() => { cleanupOk = false; });
  if (cleanupOk && process.env.WINDOWS_PRODUCT_CONSOLE_KEEP !== '1') {
    await rm(root, { recursive: true, force: true }).catch(() => { cleanupOk = false; });
  }
  if (!cleanupOk) {
    process.exitCode = 1;
    try {
      const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
      await writeFile(receiptPath, JSON.stringify({
        ...receipt, success: false, cleanupConfirmed: false,
      }, null, 2) + '\n');
    } catch { /* The original failure and process evidence stay in CI logs. */ }
  }
}
