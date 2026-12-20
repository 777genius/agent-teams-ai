import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { requireDebugNode } from './runtime.mts';

const config = fileURLToPath(new URL('./config.mts', import.meta.url));
const launcher = fileURLToPath(new URL('./mcp.mts', import.meta.url));
test('Node pins agree across local development, Docker and the independent workflow', () => {
  const read = (file: string): string =>
    readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
  const pin = read('.node-version').trim();
  assert.match(pin, /^26\.\d+\.\d+$/);
  assert.equal(read('.nvmrc').trim(), pin);
  assert.match(
    read('docker/Dockerfile'),
    new RegExp(`^ARG NODE_VERSION=${pin.replaceAll('.', '\\.')}$`, 'm')
  );
  assert.match(
    read('.github/workflows/reviewrouter-interaction.yml'),
    new RegExp(`node-version: "${pin.replaceAll('.', '\\.')}"`)
  );
});
test('debug tooling rejects unsupported Node without narrowing the app runtime', () => {
  assert.doesNotThrow(() => requireDebugNode('26.15.1'));
  assert.doesNotThrow(() => requireDebugNode('26.16.0'));
  for (const version of ['24.22.1', '26.15.0', '26.14.9', '27.0.0', '26.x'])
    assert.throws(() => requireDebugNode(version));
});
test('config pins one explicitly selected port for all three servers', () => {
  const result = spawnSync(process.execPath, [config, '9321'], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  const servers = JSON.parse(result.stdout).mcpServers as Record<
    string,
    { args: string[]; env: Record<string, string> }
  >;
  assert.deepEqual(Object.keys(servers), [
    'agent-teams-playwright',
    'agent-teams-chrome',
    'agent-teams-stagewright',
  ]);
  for (const [name, server] of Object.entries(servers)) {
    assert.equal(server.env.AGENT_TEAMS_DEBUG_PORT, '9321');
    assert.deepEqual(server.args, [launcher, name.slice('agent-teams-'.length)]);
  }
});
test('config and launcher reject absent or invalid ports without connecting', () => {
  for (const port of ['', '0', '65536', '9222x', 'http://localhost:9222']) {
    assert.notEqual(spawnSync(process.execPath, [config, port]).status, 0);
    assert.notEqual(
      spawnSync(process.execPath, [launcher, 'playwright'], {
        env: { ...process.env, AGENT_TEAMS_DEBUG_PORT: port },
      }).status,
      0
    );
  }
});
test('Codex output includes valid server sections with the selected port', () => {
  const result = spawnSync(process.execPath, [config, '9321', '--codex'], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  for (const kind of ['playwright', 'chrome', 'stagewright']) {
    assert.match(result.stdout, new RegExp(`\\[mcp_servers\\.agent_teams_${kind}\\]`));
  }
  assert.equal((result.stdout.match(/AGENT_TEAMS_DEBUG_PORT = "9321"/g) ?? []).length, 3);
});
test('automatic Codex configuration omits a fixed port', () => {
  const result = spawnSync(process.execPath, [config, '--auto', '--codex'], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  for (const kind of ['playwright', 'chrome', 'stagewright']) {
    assert.match(result.stdout, new RegExp(`\\[mcp_servers\\.agent_teams_${kind}\\]`));
  }
  assert.doesNotMatch(result.stdout, /AGENT_TEAMS_DEBUG_PORT/);
});
test('checked-in Claude configuration points to the local launcher', () => {
  const projectConfig = JSON.parse(
    readFileSync(new URL('../../.mcp.json', import.meta.url), 'utf8')
  );
  for (const [name, kind] of [
    ['playwright-electron', 'playwright'],
    ['chrome-electron', 'chrome'],
    ['stagewright-electron', 'stagewright'],
  ]) {
    const server = projectConfig.mcpServers[name];
    assert.equal(server.command, 'node');
    assert.deepEqual(server.args, ['tools/agent-debug/mcp.mts', kind]);
    assert.equal(server.env?.AGENT_TEAMS_DEBUG_PORT, undefined);
  }
});
