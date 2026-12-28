#!/usr/bin/env node
// Real Electron / IPC / filesystem / renderer Attention Inbox proof, isolated fixture only.
// Run under xvfb-run on Linux. Does not launch an agent, provider or production team.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { buildOpenCodeAppProfileScope } from '../../src/main/services/team/opencode/bridge/OpenCodeMcpBridgeEnv.ts';
import { chmod, mkdir, mkdtemp, readFile, writeFile, rename } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_TEAM_GROUP_CHAT_ID, DEFAULT_TEAM_GROUP_CHAT_NAME } from '../../src/features/team-group-chats/contracts/defaultTeamGroup.ts';
import { CdpClient } from './comment-notification/cdp.mjs';
import { McpStdIoClient } from '../../mcp-server/test/McpStdIoClient.ts';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const artifactRoot = process.env.ATTENTION_E2E_ARTIFACT_DIR ||
  await mkdtemp(path.join(os.tmpdir(), 'user-attention-e2e-'));
const claude = path.join(artifactRoot, 'home', '.claude');
const first = 'attention-' + randomUUID().slice(0, 8);
const second = 'attention-' + randomUUID().slice(0, 8);
const teams = [first, second];
const stamp = '2022-01-01T00:00:00.000Z';
const nowIso = () => new Date().toISOString();
let app = null;
let cdp = null;
let appOutput = '';
const evidence = {
  kind: 'clarification-questions-desktop-e2e-v1',
  sourceSha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
  teams,
  checks: [],
  passed: false,
};
// HEAD alone does not identify a dirty worktree. Record the exact content of
// every changed source file exercised by this run as well.
const changed = execFileSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
  { cwd: repo }).toString().split('\0').filter(Boolean)
  .map((entry) => entry.slice(3)).filter((file) => !file.split('/').includes('node_modules'));
evidence.changedFiles = Object.fromEntries(await Promise.all(changed.map(async (file) => {
  try {
    return [file, createHash('sha256').update(await readFile(path.join(repo, file))).digest('hex')];
  } catch (error) {
    if (error.code === 'ENOENT') return [file, null];
    throw error;
  }
})));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const json = async (file, payload) => {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = file + '.tmp';
  await writeFile(temporary, JSON.stringify(payload, null, 2) + '\n');
  await rename(temporary, file);
};
async function until(check, label, timeout = 60000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (app && app.exitCode !== null)
      throw new Error('Electron exited during ' + label + ': ' + appOutput.slice(-1800));
    if (await check()) return;
    await delay(150);
  }
  throw new Error('Timed out: ' + label);
}
async function setup() {
  const envRoot = {
    HOME: path.join(artifactRoot, 'home'),
    TMPDIR: path.join(artifactRoot, 'tmp'),
    AGENT_TEAMS_ELECTRON_CLAUDE_ROOT: claude,
    CLAUDE_CONFIG_DIR: path.join(artifactRoot, 'config'),
    AGENT_TEAMS_ELECTRON_USER_DATA_DIR: path.join(artifactRoot, 'user-data'),
  };
  for (const key of ['CONFIG', 'CACHE', 'DATA', 'STATE', 'RUNTIME']) {
    envRoot[`XDG_${key}_${key === 'RUNTIME' ? 'DIR' : 'HOME'}`] =
      path.join(artifactRoot, 'xdg-' + key.toLowerCase());
  }
  envRoot.CLAUDE_MULTIMODEL_DATA_HOME = path.join(artifactRoot, 'multimodel-data');
  envRoot.CLAUDE_MULTIMODEL_CACHE_HOME = path.join(artifactRoot, 'multimodel-cache');
  const project = path.join(artifactRoot, 'project');
  for (const folder of [...Object.values(envRoot), project]) {
    await mkdir(folder, { recursive: true });
  }
  await chmod(envRoot.XDG_RUNTIME_DIR, 0o700);
  const version = JSON.parse(await readFile(path.join(repo, 'runtime.lock.json'), 'utf8')).version;
  const deny = path.join(artifactRoot, 'runtime-deny.cjs');
  await writeFile(deny,
    '#!' + process.execPath + '\n' +
    'if (process.argv.slice(2).join(" ") === "--version") console.log(' +
    JSON.stringify(version) + '); else process.exitCode = 77;\n');
  await chmod(deny, 0o755);
  const env = {
    ...Object.fromEntries(
      ['PATH', 'DISPLAY', 'XAUTHORITY', 'LANG', 'LC_ALL', 'TZ'].flatMap((key) =>
        process.env[key] === undefined ? [] : [[key, process.env[key]]]
      )
    ),
    ...envRoot,
    // Keep the fixture HOME private while reusing the already installed package manager.
    COREPACK_HOME: process.env.COREPACK_HOME || path.join(os.homedir(), '.cache', 'node', 'corepack'),
    COREPACK_ENABLE_NETWORK: '0',
    SHELL: '/bin/sh',
    GOMAXPROCS: '2',
    pnpm_config_verify_deps_before_run: 'ignore',
    AGENT_TEAMS_DISABLE_SOURCEMAPS: '1',
    CLAUDE_DEV_RUNTIME_DISABLE_GH: '1',
    CLAUDE_TEAM_TASK_COMMENT_FORWARDING: 'on',
    AGENT_TEAMS_MCP_HTTP: '0',
    CLAUDE_TEAM_OPENCODE_MCP_HTTP: '0',
    CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH: deny,
  };
  // Match the project-history smoke: CI's Chromium SUID helper is not configured.
  // Disable sandboxing only in this isolated Linux test process, never in the app.
  if (process.platform === 'linux' && (process.env.GITHUB_ACTIONS === 'true' || process.getuid?.() === 0)) {
    env.ELECTRON_DISABLE_SANDBOX = '1';
  }

  const profileScope = buildOpenCodeAppProfileScope(
    envRoot.AGENT_TEAMS_ELECTRON_USER_DATA_DIR, claude
  );
  for (const team of teams) {
    const teamDir = path.join(claude, 'teams', team);
    const members = ['team-lead', team === first ? 'alice' : 'bob'].map((name) => ({
      name, agentId: name + '@' + team,
      agentType: name === 'team-lead' ? 'team-lead' : 'general-purpose',
      cwd: project, joinedAt: Date.now() - 86400000,
      color: 'blue', subscriptions: [],
    }));
    await json(path.join(teamDir, 'config.json'), {
      name: team, description: 'Isolated Attention Inbox proof',
      createdAt: Date.now() - 86400000,
      leadAgentId: members[0].agentId, members, projectPath: project,
    });
    // Test-owned synthetic teams need the same official profile ownership
    // marker as real app-created teams. Nothing outside artifactRoot is touched.
    await json(path.join(teamDir, '.agent-teams-owner.json'), {
      schemaVersion: 1, profileScope, claimedAt: nowIso(), reason: 'create',
    });
    const former = { ...members[1], name: 'former', agentId: 'former@' + team,
      removedAt: Date.now() - 3600000 };
    await json(path.join(teamDir, 'members.meta.json'), {
      version: 1, members: team === first ? [...members, former] : members,
    });
    await json(path.join(teamDir, 'team.meta.json'), {
      version: 1, cwd: project, createdAt: Date.now() - 86400000,
    });
    await json(path.join(teamDir, 'inboxes', 'user.json'), [{
      from: team === first ? 'alice' : 'bob',
      to: 'user', text: 'ATTENTION_E2E_DIRECT_' + team,
      timestamp: team === first ? stamp : nowIso(), read: false, messageId: 'attention-dm-' + team,
      ...(team === second ? { source: 'runtime_delivery', relayOfMessageId: 'attention-bob-delivery' } : {}),
    }, ...(team === second ? [{
      from: 'bob', to: 'user', text: ' ATTENTION_E2E_DIRECT_' + team + ' ',
      source: 'runtime_delivery', relayOfMessageId: 'attention-bob-delivery',
      timestamp: stamp, read: false, messageId: 'attention-dm-copy-' + team,
    }] : []), ...(team === first ? Array.from({ length: 60 }, (_, index) => ({
      from: 'alice', to: 'user', text: 'Newer already read ' + index,
      timestamp: new Date(Date.now() - (60 - index) * 1000).toISOString(),
      read: true, messageId: 'attention-read-filler-' + index,
    })) : [])]);
    await json(path.join(teamDir, 'inboxes', 'team-lead.json'), []);
    if (team === second) {
      await json(path.join(teamDir, 'group-chats.json'), {
        version: 1,
        groups: [{
          id: DEFAULT_TEAM_GROUP_CHAT_ID, name: DEFAULT_TEAM_GROUP_CHAT_NAME,
          createdAt: stamp, membership: { kind: 'auto', excludedMemberNames: [] },
          archivedAt: null,
        }],
      });
    }
  }
  const taskRoot = path.join(claude, 'tasks', first);
  await json(path.join(taskRoot, '1.json'), {
    id: '1', subject: 'ATTENTION_E2E_OLDEST_USER_DECISION',
    description: 'Human decision needed', status: 'pending',
    needsClarification: 'user', owner: 'team-lead', blocks: [], blockedBy: [],
    createdAt: stamp,
  });
  await json(path.join(claude, 'tasks', second, '1.json'), {
    id: '1', subject: 'ATTENTION_E2E_SECOND_TEAM',
    description: '', status: 'pending', needsClarification: 'user',
    blocks: [], blockedBy: [], createdAt: stamp,
  });
  await json(path.join(claude, 'agent-teams-config.json'), {
    general: { appLocale: 'en', theme: 'dark', defaultTab: 'dashboard' },
    notifications: { enabled: false, soundEnabled: false },
  });
  await mkdir(path.join(claude, 'projects'), { recursive: true });
  // Genuine Electron IPC and budget projection over a deterministic, private
  // usage ledger. The spending sample is synthetic; no provider is contacted.
  // The manual_import run is not deleted by automatic native-run discovery.
  const usageRunId = 'attention-budget-' + first;
  const usedAt = nowIso();
  await json(path.join(envRoot.AGENT_TEAMS_ELECTRON_USER_DATA_DIR,
    'data', 'token-usage', 'ledger.json'), {
    schemaVersion: 1,
    runs: {
      [usageRunId]: {
        appRunId: usageRunId, teamName: first, runtimeKind: 'anthropic',
        startedAt: usedAt, endedAt: usedAt, status: 'completed',
        source: 'manual_import', sources: [],
      },
    },
    events: {
      [usageRunId + '-event']: {
        id: usageRunId + '-event', appRunId: usageRunId,
        teamName: first, runtimeKind: 'anthropic',
        tokens: {
          inputTokens: 140, outputTokens: 10, cacheCreationTokens: 0,
          cacheReadTokens: 0, reasoningTokens: 0, audioTokens: 0, imageTokens: 0,
          totalTokens: 150,
        },
        cost: {
          estimatedUsd: 0, billableUsd: 0, apiEquivalentUsd: 0,
          source: 'unknown', billingMode: 'unknown',
        },
        usageSourceKind: 'log_parsed',
        occurredAt: usedAt, createdAt: usedAt,
      },
    },
    sourceStates: {},
  });
  return env;
}
async function startDesktop(env) {
  app = spawn('pnpm', ['dev:mcp'], {
    cwd: repo, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  app.on('error', (error) => { appOutput += ' Spawn error: ' + String(error); });
  for (const stream of [app.stdout, app.stderr]) {
    stream.on('data', (chunk) => { appOutput = (appOutput + chunk.toString()).slice(-18000); });
  }
  let port;
  await until(() => {
    port = appOutput.match(/DevTools listening on ws:\/\/127\.0\.0\.1:([0-9]+)\//)?.[1];
    return port;
  }, 'Electron CDP port', 180000);
  let target;
  await until(async () => {
    try {
      const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      target = tabs.find((tab) => tab.type === 'page' &&
        tab.url.startsWith('http://localhost:'));
      return Boolean(target);
    } catch { return false; }
  }, 'Electron renderer');
  cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  cdp.on('Runtime.exceptionThrown', (event) => {
    appOutput += '\nRenderer exception: ' + (event.exceptionDetails?.exception?.description || event.exceptionDetails?.text || 'unknown');
  });
  cdp.on('Runtime.consoleAPICalled', (event) => {
    if (event.type === 'error') appOutput += '\nRenderer console error: ' + event.args.map((arg) => arg.value ?? arg.description ?? '').join(' ');
  });
  cdp.on('Network.responseReceived', (event) => {
    if (event.response.status >= 400) appOutput += `\nRenderer HTTP ${event.response.status}: ${event.response.url}`;
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Page.enable');
  await cdp.waitFor('window.electronAPI && window.__agentTeamsDevStore',
    'real IPC bridge + store', 600000);
}
async function getSnapshot() {
  return cdp.evaluate('window.electronAPI.getUserAttentionSnapshot()');
}
function parseTool(result) {
  const response = result.result;
  if (response?.isError) throw new Error(response.content?.[0]?.text || 'MCP tool failed');
  return JSON.parse(response?.content?.[0]?.text ?? 'null');
}
async function clickByText(text) {
  await until(() => cdp.evaluate(`Array.from(document.querySelectorAll('button')).some(b => b.getClientRects().length && b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled)`), text);
  await cdp.evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.getClientRects().length && b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled).click()`);
}
async function activateByKeyboard(text) {
  await until(() => cdp.evaluate(`Array.from(document.querySelectorAll('button')).some(b => b.getClientRects().length && b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled)`), text);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp.evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.getClientRects().length && b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled).focus()`);
  assert.equal(await cdp.evaluate(`document.activeElement?.textContent.trim()`), text, 'keyboard target receives focus');
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
}
async function fill(selector, value) {
  const expression = `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;
  await until(() => cdp.evaluate(expression), 'input ' + selector);
}
async function checkClarifications(env) {
  await cdp.evaluate(`(() => { window.__clarificationE2eEvents = []; window.electronAPI.teams.onTeamChange((_event, data) => window.__clarificationE2eEvents.push(data)); })()`);
  const client = new McpStdIoClient(path.join(repo, 'mcp-server/dist/index.js'), repo, [], env);
  let requestNumber = 20;
  const call = async (name, args) => parseTool(await client.callTool(name, { teamName: first, claudeDir: claude, ...args }, ++requestNumber));
  const briefing = async () => {
    const response = await client.callTool('task_briefing', {
      teamName: first, claudeDir: claude, memberName: 'alice',
    }, ++requestNumber);
    assert(!response.result?.isError, 'task_briefing failed');
    return response.result.content[0].text;
  };
  try {
    await client.initialize();
    // The desktop watches live and recently opened teams. Engage this synthetic
    // team through the real IPC and wait for an MCP task event before exercising
    // updates, so this fixture represents a team the user has actually opened.
    await cdp.evaluate(`window.electronAPI.teams.getData(${JSON.stringify(first)})`);
    const probe = await call('task_create', { subject: 'CLARIFICATION_E2E_WATCH_PROBE' });
    const sawTaskEvent = (taskId) => cdp.evaluate(`(window.__clarificationE2eEvents ?? []).some(event => event.type === 'task' && event.teamName === ${JSON.stringify(first)} && event.taskId === ${JSON.stringify(taskId)})`);
    await until(() => sawTaskEvent(probe.id), 'sandbox task watcher is ready');
    const task = await call('task_create', { subject: 'CLARIFICATION_E2E_TASK', owner: 'alice', createdBy: 'team-lead' });
    const opened = await call('task_set_clarification', { taskId: task.id, value: 'user', questionSet: {
      from: 'team-lead', questions: [
        { prompt: 'Is the existing setup enough?', required: true, blocksProgress: true, requiresHumanDecision: false },
        { prompt: 'Which region?', required: true, blocksProgress: false },
        { prompt: 'Which features?', required: true, blocksProgress: false, mode: 'multiple', options: [
          { id: 'a', label: 'Alpha, beta' }, { id: 'b', label: 'Gamma' },
        ] },
      ],
    } });
    const requestId = opened.clarificationQuestionSet.requestId;
    assert.equal(opened.clarificationQuestionSet.questions.length, 3);
    await until(() => sawTaskEvent(task.id), 'MCP task update event reaches Electron');
    const blockedBriefing = await briefing();
    assert(blockedBriefing.includes('CLARIFICATION_E2E_TASK'), 'blocked task must be visible in the briefing');
    assert(!blockedBriefing.split('Actionable:')[1]?.split('Awareness:')[0]?.includes('CLARIFICATION_E2E_TASK'), 'blocking question must exclude task from actionable work');
    await until(async () => (await getSnapshot()).teams.some((team) => team.teamName === first && team.tasks.some((item) => item.taskId === task.id && item.questionSet?.questions.length === 3)), 'new structured question set');
    await cdp.evaluate('window.__agentTeamsDevStore.getState().openDashboard()');
    await until(() => cdp.evaluate(`Boolean(document.querySelector('button[aria-label="Open questions (3)"]'))`), 'question indicator');
    const badgeLayout = await cdp.evaluate(`(() => {
      const question = document.querySelector('button[aria-label="Open questions (3)"]');
      const badge = question.querySelector('span');
      const existing = document.querySelector('[data-testid="attention-toolbar-counts"] > span:last-child');
      const a = existing.getBoundingClientRect(), b = badge.getBoundingClientRect();
      return { gap: b.left - a.right, height: b.height, existingHeight: a.height,
        color: getComputedStyle(badge).backgroundColor, existingColor: getComputedStyle(existing).backgroundColor };
    })()`);
    assert(badgeLayout.gap >= 0 && badgeLayout.gap <= 8, 'question badge sits beside the attention badges');
    assert.equal(badgeLayout.height, badgeLayout.existingHeight, 'question badge matches the existing badge height');
    assert.equal(badgeLayout.color, badgeLayout.existingColor, 'question badge uses the existing light badge color');
    await cdp.screenshot(path.join(artifactRoot, 'header-question-badge.png'));
    evidence.checks.push('question badge matches the adjacent attention badge and remains independently clickable');
    await cdp.evaluate(`document.querySelector('button[aria-label="Open questions (3)"]').click()`);
    const taskLabel = `Answer questions for CLARIFICATION_E2E_TASK in ${first}`;
    await until(() => cdp.evaluate(`Array.from(document.querySelectorAll('button')).some(b => b.getClientRects().length && b.getAttribute('aria-label')?.startsWith(${JSON.stringify(taskLabel)}))`), 'question task in Attention');
    // Keep an already-mounted Attention tab in the left pane and open another
    // in the focused right pane. The indicator must filter only its target.
    await clickByText('Show all attention');
    await until(() => cdp.evaluate(`Array.from(document.querySelectorAll('[data-testid="user-attention-inbox"]')).some(p => p.getClientRects().length && p.querySelector('input') && p.textContent.includes('ATTENTION_E2E_SECOND_TEAM'))`), 'unfiltered first Attention tab');
    await cdp.evaluate(`(() => { const s = window.__agentTeamsDevStore.getState(); const source = s.paneLayout.focusedPaneId; s.openTab({ type: 'dashboard', label: 'Sandbox split' }); const tab = window.__agentTeamsDevStore.getState().getActiveTab(); if (!tab) throw new Error('Sandbox dashboard tab missing'); window.__agentTeamsDevStore.getState().splitPane(source, tab.id, 'right'); })()`);
    await until(() => cdp.evaluate(`window.__agentTeamsDevStore.getState().paneLayout.panes.length === 2`), 'two sandbox panes');
    await cdp.evaluate(`document.querySelector('button[aria-label="Open questions (3)"]').click()`);
    const panels = `Array.from(document.querySelectorAll('[data-testid="user-attention-inbox"]')).filter(p => p.getClientRects().length && p.querySelector('input')).sort((a,b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)`;
    await until(() => cdp.evaluate(`(() => { const p = ${panels}; return p.length === 2 && p[0].textContent.includes('ATTENTION_E2E_SECOND_TEAM') && !p[1].textContent.includes('ATTENTION_E2E_SECOND_TEAM') && p[1].textContent.includes('CLARIFICATION_E2E_TASK'); })()`), 'question filter applies only to the focused pane');
    await cdp.evaluate(`(() => { const p = ${panels}; const button = Array.from(p[1].querySelectorAll('button')).find(b => b.getAttribute('aria-label')?.startsWith(${JSON.stringify(taskLabel)})); if (!button) throw new Error('Target question button missing'); button.focus(); button.click(); })()`);
    evidence.checks.push('question indicator targets the focused Attention pane');
    await activateByKeyboard('Next');
    await until(() => cdp.evaluate(`document.querySelector('[role=dialog]')?.textContent.includes('Which region?')`), 'keyboard advances to the second question');
    await fill('[role=dialog] textarea', 'Northern region');
    await clickByText('Save answers');
    await until(async () => (await call('task_get', { taskId: task.id })).clarificationQuestionSet.questions[1].answer === 'Northern region', 'partial answer in MCP task_get');
    await until(() => cdp.evaluate(`(() => { const d = document.querySelector('[role=dialog]'); const close = [...(d?.querySelectorAll('button') ?? [])].find((button) => button.textContent.trim() === 'Close'); return d?.textContent.includes('Answers saved.') && close && !close.disabled; })()`), 'save confirmation and enabled close');
    await cdp.evaluate(`(() => { const d = document.querySelector('[role=dialog]'); [...(d?.querySelectorAll('button') ?? [])].find((button) => button.textContent.trim() === 'Close')?.click(); })()`);
    await until(() => cdp.evaluate(`!document.querySelector('[role=dialog]')`), 'close question dialog');
    await until(() => cdp.evaluate(`document.activeElement?.getAttribute('aria-label')?.startsWith(${JSON.stringify(taskLabel)})`), 'keyboard focus returns to the originating question');
    evidence.checks.push('keyboard focus returns to the originating question');
    const savedPartial = await call('task_get', { taskId: task.id });
    const investigated = await call('task_update_clarification_question', { taskId: task.id, requestId, questionId: '1', revision: savedPartial.clarificationQuestionSet.revision, actor: 'alice', action: 'investigate' });
    assert.equal(investigated.clarificationQuestionSet.questions[0].investigatingBy, 'alice');
    const resolved = await call('task_update_clarification_question', { taskId: task.id, requestId, questionId: '1', revision: investigated.clarificationQuestionSet.revision, actor: 'alice', action: 'resolve', text: 'Existing setup verified' });
    assert.equal(resolved.clarificationQuestionSet.questions[0].agentResolution.text, 'Existing setup verified');
    assert(!Number.isNaN(Date.parse(resolved.clarificationQuestionSet.questions[0].agentResolution.resolvedAt)), 'agent resolution has a valid timestamp');
    assert.equal(resolved.clarificationQuestionSet.resolvedAt, undefined);
    const resumedBriefing = await briefing();
    assert(resumedBriefing.split('Actionable:')[1]?.split('Awareness:')[0]?.includes('CLARIFICATION_E2E_TASK'), 'resolving the final blocker restores actionable work while the round remains open');
    await until(async () => (await getSnapshot()).teams.some((team) => team.teamName === first && team.tasks.some((item) => item.taskId === task.id && item.questionSet?.questions[0]?.agentResolution)), 'agent resolution in Attention');
    // Vite may reload once when the lazily opened board discovers dependencies.
    // Reopen the test-owned team if that reload discards the selected tab.
    let nextTeamOpen = 0;
    await until(async () => {
      try {
        if (await cdp.evaluate(`Array.from(document.querySelectorAll('[data-team-name]')).some(n => n.getClientRects().length && n.textContent.includes('CLARIFICATION_E2E_TASK'))`)) return true;
        if (Date.now() >= nextTeamOpen) {
          nextTeamOpen = Date.now() + 5000;
          await cdp.evaluate(`window.__agentTeamsDevStore?.getState().openTeamTab(${JSON.stringify(first)}, ${JSON.stringify(path.join(artifactRoot, 'project'))})`);
        }
        return false;
      } catch (error) {
        if (/execution context was destroyed|cannot find (?:default )?execution context/i.test(String(error))) return false;
        throw error;
      }
    }, 'task on team board', 120000);
    await until(() => cdp.evaluate(`Array.from(document.querySelectorAll('button')).some(b => b.getClientRects().length && b.textContent.includes('Answer questions'))`), 'board question button');
    const badgeText = await cdp.evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.getClientRects().length && b.textContent.includes('Answer questions')).textContent.trim()`);
    await activateByKeyboard(badgeText);
    await until(() => cdp.evaluate(`Boolean(document.querySelector('[role=dialog]')?.textContent.includes('Existing setup verified'))`), 'board opens same resolution');
    assert.equal(await cdp.evaluate(`document.querySelector('[role=dialog]')?.textContent.includes('Answer needed to continue dependent work')`), false, 'a resolved question must not claim it still blocks work');
    await until(() => cdp.evaluate(`Array.from(document.querySelectorAll('button')).some(button => button.getAttribute('aria-label')?.startsWith(${JSON.stringify(taskLabel)}) && button.textContent.includes('2 of 3 answers saved') && button.textContent.includes('Which features?'))`), 'attention row reflects agent resolution and previews the open question');
    await cdp.screenshot(path.join(artifactRoot, 'agent-resolution.png'));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 800, deviceScaleFactor: 1, mobile: false });
    await cdp.evaluate(`window.__agentTeamsDevStore.getState().updateConfig('general', { theme: 'light' })`);
    await until(() => cdp.evaluate(`document.documentElement.classList.contains('light') && !document.body.classList.contains('theme-transitioning')`), 'light theme');
    const narrowDialogFits = await cdp.evaluate(`(() => { const rect = document.querySelector('[role=dialog]').getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight; })()`);
    assert(narrowDialogFits, 'question dialog fits the narrow light-theme window');
    await cdp.screenshot(path.join(artifactRoot, 'light-narrow-resolution.png'));
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await cdp.evaluate(`window.__agentTeamsDevStore.getState().updateConfig('general', { theme: 'dark' })`);
    await until(() => cdp.evaluate(`document.documentElement.classList.contains('dark') && !document.body.classList.contains('theme-transitioning')`), 'dark theme');
    await clickByText('Disagree');
    await fill('[role=alertdialog] textarea', 'Please use a different setup');
    await clickByText('Send response');
    const disagreementId = `clarification-disagreement-${requestId}-1`;
    await until(async () => (await call('task_get', { taskId: task.id })).comments?.some((comment) => comment.id === disagreementId && comment.text === 'Please use a different setup'), 'saved disagreement');
    await until(async () => {
      const inbox = JSON.parse(await readFile(path.join(claude, 'teams', first, 'inboxes', 'team-lead.json'), 'utf8'));
      return inbox.some((message) => message.commentId === disagreementId || String(message.text).includes('Please use a different setup'));
    }, 'durable disagreement in lead inbox', 60000);
    await clickByText('Close');
    await until(() => cdp.evaluate(`!document.querySelector('[role=dialog]')`), 'close unanswered round');
    await cdp.evaluate(`(() => { const p = ${panels}; const button = Array.from(p[1].querySelectorAll('button')).find(b => b.getAttribute('aria-label')?.startsWith(${JSON.stringify(taskLabel)})); if (!button) throw new Error('Target question button missing'); button.click(); })()`);
    await until(() => cdp.evaluate(`document.querySelector('[role=dialog]')?.textContent.includes('Please use a different setup')`), 'reopened active round retains disagreement');
    assert.equal(await cdp.evaluate(`Array.from(document.querySelector('[role=dialog]').querySelectorAll('button')).some(b => b.textContent.trim() === 'Disagree')`), false, 'saved disagreement cannot be resubmitted');
    evidence.checks.push('saved disagreement remains visible when an active round is reopened');
    await clickByText('Next');
    assert.equal(await cdp.evaluate(`document.querySelector('[role=dialog] textarea')?.value`), 'Northern region', 'board reopens the saved partial answer');
    await activateByKeyboard('Next');
    await until(() => cdp.evaluate(`Boolean(document.querySelector('[role=dialog] [role=checkbox]'))`), 'choice option');
    assert.equal(await cdp.evaluate(`Boolean(document.querySelector('[role=dialog]')?.contains(document.activeElement) && !document.activeElement.disabled)`), true, 'keyboard focus remains on an enabled control at the last question');
    evidence.checks.push('keyboard navigation keeps focus on the new question');
    await cdp.evaluate(`document.querySelector('[role=dialog] [role=checkbox]').click()`);
    await fill('[role=dialog] textarea', 'Own feature');
    await clickByText('Save answers');
    await until(async () => Boolean((await call('task_get', { taskId: task.id })).clarificationQuestionSet.resolvedAt), 'completed round');
    const finished = await call('task_get', { taskId: task.id });
    assert.deepEqual(finished.clarificationQuestionSet.questions[2].selection, { optionIds: ['a'], customText: 'Own feature' });
    assert.equal(finished.clarificationQuestionSet.questions[0].agentResolution.actor, 'alice');
    const summary = finished.comments.find((comment) => comment.id === `clarification-questions-answer-${requestId}`);
    assert(summary?.text.includes('Agent alice: Existing setup verified'), 'summary attributes agent resolution');
    assert(summary?.text.includes('User: Northern region'), 'summary attributes human answer');
    assert(summary?.text.includes('User: Alpha, beta, Own feature'), 'summary attributes structured human choice');
    evidence.checks.push('completion summary identifies human and agent answers');
    await cdp.screenshot(path.join(artifactRoot, 'user-disagreement.png'));
    await clickByText('Close');
    await cdp.evaluate(`window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(first)}, ${JSON.stringify(path.join(artifactRoot, 'project'))})`);
    await until(() => cdp.evaluate(`Boolean(document.querySelector(${JSON.stringify(`[data-task-id="${task.id}"]`)}))`), 'completed task on team board');
    await cdp.evaluate(`document.querySelector(${JSON.stringify(`[data-task-id="${task.id}"]`)}).click()`);
    await clickByText('Questions, round 1');
    await until(() => cdp.evaluate(`Array.from(document.querySelectorAll('[role=dialog]')).some(dialog => { const text = dialog.textContent; return text.includes('Existing setup verified') && text.includes('Resolved by alice on') && text.includes('Please use a different setup'); })`), 'history retains resolution, author, time and disagreement');
    evidence.checks.push('MCP question set, partial IPC answer, blocker and resumed briefing, board navigation, option answer, history and persisted lead-inbox disagreement');
  } finally { await client.close(); }
}
async function cleanup() {
  await cdp?.close().catch(() => {});
  if (!app) return;
  if (app.pid && process.platform !== 'win32') {
    try { process.kill(-app.pid, 'SIGTERM'); } catch { /* Already stopped. */ }
    await delay(1500);
    try { process.kill(-app.pid, 'SIGKILL'); } catch { /* Already stopped. */ }
  } else app.kill('SIGTERM');
}
try {
  if (process.platform === 'linux') assert(process.env.DISPLAY, 'Set an isolated DISPLAY using xvfb-run -a');
  assert(['linux', 'darwin'].includes(process.platform), 'Unsupported desktop platform');
  await mkdir(artifactRoot, { recursive: true, mode: 0o700 });
  const env = await setup();
  // The MCP server bundles controller code, so a stale dist file would test a
  // different implementation than this checkout. Build it for every proof.
  execFileSync('pnpm', ['--config.verify-deps-before-run=ignore', '--filter', 'agent-teams-mcp', 'build'], {
    cwd: repo, env: { ...process.env, GOMAXPROCS: '2' }, timeout: 120000, stdio: 'pipe',
  });
  evidence.mcpBundleSha256 = createHash('sha256').update(await readFile(path.join(repo, 'mcp-server/dist/index.js'))).digest('hex');
  await startDesktop(env);
  await checkClarifications(env);
  evidence.passed = true;
} catch (error) {
  evidence.error = error.stack || String(error);
  process.exitCode = 1;
  evidence.teamEvents = await cdp?.evaluate('window.__clarificationE2eEvents ?? []').catch(() => []);
  await cdp?.screenshot(path.join(artifactRoot, 'failure.png')).catch(() => {});
} finally {
  await cleanup();
  evidence.completedAt = nowIso();
  await writeFile(path.join(artifactRoot, 'desktop.log'), appOutput);
  await json(path.join(artifactRoot, 'evidence.json'), evidence);
  console.log(JSON.stringify({ passed: evidence.passed, checks: evidence.checks, artifacts: artifactRoot, error: evidence.error }));
}
