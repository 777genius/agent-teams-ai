/** Real desktop/Host/SDK/CLI; only the Anthropic HTTP response is synthetic.
 * node --import tsx scripts/e2e/pr982-claude-local-model.mts --claude /absolute/claude
 * Or: --packaged-app /absolute/Agent\ Teams\ AI.app (no external runtime flags).
 * Drive the owned Electron renderer on 9252. After normal Quit, stdin accepts
 * `reopen` for cold history verification, then `finish` to close the fixture.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, open, readFile, readdir, realpath, symlink, writeFile } from 'node:fs/promises';
import { devNull, tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { startGroupChatModelServer, type Json } from './group-chat-model-server.ts';

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const executable = arg('--claude');
const packagedArgument = arg('--packaged-app');
assert(Boolean(executable) !== Boolean(packagedArgument), 'Supply either --claude or --packaged-app');
assert(!executable || path.isAbsolute(executable), '--claude must name the real installed CLI');
assert(!packagedArgument || path.isAbsolute(packagedArgument), '--packaged-app must be absolute');
const cli = executable ? await realpath(executable) : undefined;
const packagedApp = packagedArgument ? await realpath(packagedArgument) : undefined;
let packagedExecutable: string | undefined;
let packagedResources: string | undefined;
let packagedNode: string | undefined;
if (packagedApp) {
  assert(process.platform === 'darwin' && packagedApp.endsWith('.app'), 'same-architecture Mac app bundle required');
  assert(!arg('--node') && !arg('--codex') && !arg('--codex-home'), 'packaged proof permits no external runtime override');
  packagedResources = path.join(packagedApp, 'Contents', 'Resources');
  const executables = (await readdir(path.join(packagedApp, 'Contents', 'MacOS'), { withFileTypes: true }))
    .filter(entry => entry.isFile());
  assert.equal(executables.length, 1, 'one packaged app executable');
  packagedExecutable = await realpath(path.join(packagedApp, 'Contents', 'MacOS', executables[0]!.name));
  const nodeRoot = path.join(packagedResources, 'legacy-agent-host', 'node');
  const version = (await readdir(nodeRoot)).filter(name => /^v\d+\.\d+\.\d+$/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
  assert(version, 'packaged standalone Node is required');
  packagedNode = await realpath(path.join(nodeRoot, version, `darwin-${process.arch}`, 'node'));
  const relative = path.relative(packagedResources, packagedNode);
  assert(!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`), 'Node must remain inside bundle');
}
const codexArgument = arg('--codex');
const codexHomeArgument = arg('--codex-home');
assert(Boolean(codexArgument) === Boolean(codexHomeArgument), '--codex and --codex-home must be supplied together');
assert(!codexArgument || path.isAbsolute(codexArgument), '--codex must be absolute');
assert(!codexHomeArgument || path.isAbsolute(codexHomeArgument), '--codex-home must be absolute');
const codex = codexArgument ? await realpath(codexArgument) : undefined;
// Resolve the already authorized home path only. Never read or copy credentials.
const codexHome = codexHomeArgument ? await realpath(codexHomeArgument) : undefined;
const node = packagedNode ?? await realpath(arg('--node') ?? process.execPath);
const port = Number(arg('--cdp-port') ?? '9252');
assert(Number.isSafeInteger(port) && port > 1024 && port < 65536);
const root = await realpath(await mkdtemp(path.join(tmpdir(), 'TEST-pr982-claude-local-')));
await chmod(root, 0o700);
const dirs = ['home', 'config', 'claude', 'userdata', 'tmp', 'xdg-config', 'xdg-data',
  'xdg-state', 'xdg-cache', 'xdg-runtime', 'bin', 'evidence', 'TEST-workspace'];
for (const dir of dirs) await mkdir(path.join(root, dir), { mode: 0o700 });
const evidence = path.join(root, 'evidence');
const workspace = path.join(root, 'TEST-workspace');
const PROBE = 'Reply only OK. Do not use tools, access files or run commands.';
const NONCE = 'TEST_CLAUDE_LOCAL_MODEL_20261206_1';
const REPLY = 'TEST_CLAUDE_LOCAL_REPLY_20261206_1';
const RESUME_NONCE = 'TEST_CLAUDE_LOCAL_RESUME_20261206_2';
const RESUME_REPLY = 'TEST_CLAUDE_LOCAL_RESUMED_20261206_2';
const DUMMY_KEY = 'synthetic-owned-key';
const observations: { kind: string; model: string; toolsCount: number; at: string }[] = [];
const rejectedRequests: { model: string; maxTokens: number | null; toolsCount: number;
  messagesCount: number; textHash: string; knownPurpose: boolean }[] = [];
const text = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(text).join('\n');
  if (value && typeof value === 'object' && (value as Json).type === 'text') return String((value as Json).text ?? '');
  return '';
};
// No raw model payload is persisted. The existing oracle remains the responder.
const model = await startGroupChatModelServer(devNull, body => {
  const messages = Array.isArray(body.messages) ? body.messages as Json[] : [];
  const last = [...messages].reverse().find(m => m.role === 'user');
  const prompt = text(last?.content).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  const toolsCount = Array.isArray(body.tools) ? body.tools.length : 0;
  let kind: string;
  let reply: string;
  if (prompt === PROBE && toolsCount === 0) {
    assert(!observations.some(o => o.kind === 'probe'), 'one ordinary UI model check');
    kind = 'probe'; reply = 'OK';
  } else if (prompt.includes(RESUME_NONCE)) {
    assert(!observations.some(o => o.kind === 'resume'), 'one resumed business turn');
    kind = 'resume'; reply = RESUME_REPLY;
  } else if (prompt.includes(NONCE)) {
    assert(!observations.some(o => o.kind === 'business'), 'one initial business turn');
    kind = 'business'; reply = REPLY;
  } else {
    rejectedRequests.push({ model: String(body.model).slice(0, 256),
      maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : null,
      toolsCount, messagesCount: messages.length,
      textHash: createHash('sha256').update(prompt).digest('hex'),
      knownPurpose: /(?:predict|suggest) (?:the )?(?:next|user)|conversation title/i.test(prompt) });
    throw new Error('Unplanned synthetic request refused');
  }
  observations.push({ kind, model: String(body.model), toolsCount, at: new Date().toISOString() });
  return { id: `synthetic_pr982_${observations.length}`, text: reply };
});
assert(new URL(model.baseUrl).hostname === '127.0.0.1');
const env: NodeJS.ProcessEnv = {
  HOME: path.join(root, 'home'), CLAUDE_CONFIG_DIR: path.join(root, 'home', '.claude'),
  AGENT_TEAMS_ELECTRON_CLAUDE_ROOT: path.join(root, 'claude'),
  AGENT_TEAMS_ELECTRON_USER_DATA_DIR: path.join(root, 'userdata'),
  TMPDIR: path.join(root, 'tmp'), XDG_CONFIG_HOME: path.join(root, 'xdg-config'),
  XDG_DATA_HOME: path.join(root, 'xdg-data'), XDG_STATE_HOME: path.join(root, 'xdg-state'),
  XDG_CACHE_HOME: path.join(root, 'xdg-cache'), XDG_RUNTIME_DIR: path.join(root, 'xdg-runtime'),
  PATH: (packagedApp ? [path.dirname(node), '/usr/bin', '/bin']
    : [path.join(root, 'bin'), path.dirname(node), '/usr/bin', '/bin', '/usr/sbin', '/sbin']).join(path.delimiter),
  SHELL: '/bin/sh', LANG: 'en_US.UTF-8', NODE_ENV: packagedApp ? 'production' : 'development',
  ANTHROPIC_BASE_URL: model.baseUrl, ANTHROPIC_API_KEY: DUMMY_KEY,
  AGENT_TEAMS_E2E_CLAUDE_LOCAL_MODEL: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  DISABLE_AUTOUPDATER: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_TELEMETRY: '1',
  GIT_CONFIG_GLOBAL: path.join(root, 'home', '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: '',
  NO_COLOR: '1', TERM: 'dumb',
  ...(codexHome ? { CODEX_HOME: codexHome } : {}),
};
if (cli) await symlink(cli, path.join(root, 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude'));
if (codex) await symlink(codex, path.join(root, 'bin', process.platform === 'win32' ? 'codex.exe' : 'codex'));
// The normal Host intentionally rebuilds the CLI environment from HOME. Its
// standard config location must be a physical directory (the Host refuses
// symlink roots); it contains only this fixture's dummy API configuration.
await mkdir(path.join(root, 'home', '.claude'), { mode: 0o700 });
const json = async (file: string, value: unknown) => {
  await writeFile(file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
};
await json(path.join(root, 'home', '.claude', 'settings.json'), {
  env: { ANTHROPIC_BASE_URL: model.baseUrl, ANTHROPIC_API_KEY: DUMMY_KEY },
});
await json(path.join(root, 'claude', 'agent-teams-config.json'), {
  general: { appLocale: 'en', agentLanguage: 'en', theme: 'dark', defaultTab: 'teams' },
});
const git = spawnSync('git', ['init', '-q', workspace], { env, stdio: 'ignore' });
assert.equal(git.status, 0, 'owned TEST git project');
// A user-only local project entry permits normal recent-project navigation.
const projectDir = path.join(root, 'claude', 'projects', workspace.replace(/[^a-zA-Z0-9]/g, '-'));
await mkdir(projectDir, { recursive: true, mode: 0o700 });
await writeFile(path.join(projectDir, 'TEST-local-project.jsonl'), JSON.stringify({
  type: 'user', uuid: 'TEST-local-project', sessionId: 'TEST-local-project', cwd: workspace,
  timestamp: new Date().toISOString(), message: { role: 'user', content: 'Owned TEST sandbox project entry.' },
}) + '\n', { mode: 0o600 });
const digest = async (p: string) => createHash('sha256').update(await readFile(p)).digest('hex');
const manifest = { root, workspace, baseUrl: model.baseUrl, cdpPort: port,
  backendApi: 'synthetic loopback fixture; no upstream', nativeCli: cli ?? null,
  nativeCliSha256: cli ? await digest(cli) : null,
  ...(packagedApp ? { packagedApp, packagedExecutable, packagedResources,
    appExecutableSha256: await digest(packagedExecutable!),
    appAsarSha256: await digest(path.join(packagedResources!, 'app.asar')),
    builtinClaudeExpected: true, externalRuntimeOnChildPath: false,
    controllerNode: process.execPath } : {}),
  node, nodeSha256: await digest(node), isolatedClaudeAuth: true, inheritedEnvironment: false,
  ...(codex ? { codex, codexSha256: await digest(codex), codexHome, codexCredentialsReadOrCopied: false } : {}),
  explicitProfileDescriptor: false, normalHostSelection: true, NONCE, REPLY, RESUME_NONCE, RESUME_REPLY };
await json(path.join(evidence, 'manifest.json'), manifest);
let app: ChildProcess | undefined;
let epoch = 0;
let normalAppEpochs = 0;
let finished = false;
async function start() {
  assert(!app || (app.exitCode === 0 && app.signalCode === null), 'previous app must quit normally before reopen');
  const log = await open(path.join(evidence, `app-${++epoch}.log`), 'a', 0o600);
  const command = packagedExecutable ?? node;
  const args = packagedExecutable
    ? [`--remote-debugging-port=${port}`]
    : [
        path.join(repo, 'scripts/dev-with-runtime.mjs'),
        `--remoteDebuggingPort=${port}`,
      ];
  app = spawn(command, args, { cwd: packagedApp ? workspace : repo,
    env, detached: Boolean(packagedApp), stdio: ['ignore', log.fd, log.fd] });
  await log.close();
  const appEpoch = epoch;
  app.once('exit', (code, signal) => {
    if (code === 0 && signal === null) normalAppEpochs++;
    void json(path.join(evidence, `app-${appEpoch}-exit.json`), { code, signal });
  });
  await json(path.join(evidence, 'status.json'), { epoch, appPid: app.pid,
    ...(packagedApp ? { ownedProcessGroup: app.pid } : {}), modelRequests: observations });
  console.log(JSON.stringify({ root, epoch, appPid: app.pid, cdpPort: port, syntheticBackend: true }));
}
async function finish() {
  assert(!app || (app.exitCode === 0 && app.signalCode === null), 'quit owned app normally before finish');
  await model.close();
  await json(path.join(evidence, 'model-summary.json'), {
    syntheticBackend: true, observations, rejectedRequests, errorCount: model.errors.length,
    requestsCount: model.receipts.length, normalAppEpochs,
  });
  finished = true;
}
await start();
const commands = createInterface({ input: process.stdin });
for await (const command of commands) {
  if (command.trim() === 'reopen') await start();
  else if (command.trim() === 'status') {
    await json(path.join(evidence, 'model-summary.json'), {
      syntheticBackend: true, observations, rejectedRequests, errorCount: model.errors.length, requestsCount: model.receipts.length,
    });
    console.log(JSON.stringify({ epoch, appRunning: !!app && app.exitCode === null && app.signalCode === null,
      observations, rejectedRequests, errorCount: model.errors.length }));
  } else if (command.trim() === 'finish') {
    await finish(); commands.close(); process.stdin.pause(); break;
  }
  else throw new Error('Only status, reopen, or finish are accepted');
}
if (!finished) {
  await model.close();
  await json(path.join(evidence, 'model-summary.json'), {
    syntheticBackend: true, observations, rejectedRequests, errorCount: model.errors.length,
    requestsCount: model.receipts.length, normalAppEpochs, stdinEnded: true,
    appExit: app ? { code: app.exitCode, signal: app.signalCode } : null,
  });
}
