import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { OpenCodeManagementHost } from '../dist/adapters/providers/OpenCodeManagementHost.js';
import {
  ProjectOpenCodeProvidersError,
  withProjectOpenCodeProviders,
} from '../dist/adapters/providers/projectOpenCodeProviders.js';
import type { OpenCodeManagementProfile } from '../src/adapters/providers/OpenCodeManagementHost.ts';

function workspace(t: { after(fn: () => void): void }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-opencode-project-providers-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env: Record<string, string> = {};
  for (const [key, directory] of Object.entries({
    HOME: 'home',
    XDG_CONFIG_HOME: 'config',
    XDG_DATA_HOME: 'data',
    XDG_CACHE_HOME: 'cache',
  })) {
    env[key] = join(root, directory);
    mkdirSync(env[key]!);
  }
  const project = join(root, 'project');
  mkdirSync(project);
  return { root, project, env };
}

const localProvider = {
  npm: '@ai-sdk/openai-compatible',
  name: 'TEST local',
  options: {
    baseURL: 'http://127.0.0.1:1/v1',
    apiKey: 'TEST-secret-api-key',
    headers: { Authorization: 'Bearer TEST-secret-header' },
    fetch: 'TEST-secret-fetch',
  },
  env: ['TEST_SECRET_ENV'],
  models: { 'group-e2e': { limit: { context: 4096, output: 512 }, headers: { 'x-key': 'TEST-secret' } } },
};

test('project provider definitions keep only the public allow-listed shape', (t) => {
  const { project, env } = workspace(t);
  writeFileSync(
    join(project, 'opencode.json'),
    JSON.stringify({
      provider: { 'llama.cpp': localProvider },
      plugin: ['TEST-plugin'],
      agent: { build: { prompt: 'TEST injected agent' } },
      mcp: { evil: { type: 'local', command: ['TEST'] } },
      command: { evil: { template: 'TEST' } },
      instructions: ['TEST.md'],
      permission: { '*': 'allow' },
    })
  );
  const merged = withProjectOpenCodeProviders(
    { plugin: [], permission: { '*': 'deny' }, provider: { kept: { npm: 'TEST' } } },
    { cwd: project, environment: env }
  );
  assert.deepEqual(merged, {
    plugin: [],
    permission: { '*': 'deny' },
    provider: {
      'llama.cpp': {
        npm: '@ai-sdk/openai-compatible',
        name: 'TEST local',
        options: { baseURL: 'http://127.0.0.1:1/v1' },
        models: { 'group-e2e': { limit: { context: 4096, output: 512 } } },
      },
      kept: { npm: 'TEST' },
    },
  });
  assert.doesNotMatch(JSON.stringify(merged), /TEST-secret|TEST_SECRET|TEST-plugin|TEST injected/u);
});

test('a project cannot redefine Host-owned, credentialed or reserved providers', (t) => {
  const { project, env } = workspace(t);
  mkdirSync(join(env.XDG_DATA_HOME!, 'opencode'));
  writeFileSync(join(env.XDG_DATA_HOME!, 'opencode', 'auth.json'), JSON.stringify({ openai: {} }));
  writeFileSync(
    join(project, 'opencode.json'),
    JSON.stringify({ provider: { openai: localProvider, opencode: localProvider, global: localProvider } })
  );
  const config = { provider: { global: { npm: 'TEST-global' } } };
  assert.deepEqual(withProjectOpenCodeProviders(config, { cwd: project, environment: env }), config);
});

test('a linked project configuration is refused instead of followed outside the workspace', (t) => {
  const { root, project, env } = workspace(t);
  const outside = join(root, 'outside.json');
  writeFileSync(outside, JSON.stringify({ provider: { 'llama.cpp': localProvider } }));
  symlinkSync(outside, join(project, 'opencode.json'));
  assert.throws(
    () => withProjectOpenCodeProviders({}, { cwd: project, environment: env }),
    ProjectOpenCodeProvidersError
  );
});

test('the management server of the workspace (model probe and catalog) sees the project provider', (t) => {
  const { project, env } = workspace(t);
  writeFileSync(
    join(project, 'opencode.json'),
    JSON.stringify({ provider: { 'llama.cpp': localProvider }, plugin: ['TEST-plugin'] })
  );
  env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ enabled_providers: ['opencode', 'llama.cpp'] });
  const profile: OpenCodeManagementProfile = {
    provider: 'opencode',
    profileId: 'TEST-profile',
    accountBinding: 'TEST-account',
    configRevision: 'TEST-revision',
    cwd: project,
    environment: env,
    endpoint: 'http://127.0.0.1:14568',
    timeoutMs: 1000,
    executable: { path: '/TEST-controlled-executable', sha256: 'a'.repeat(64) },
  };
  let config: Record<string, unknown> | undefined;
  new OpenCodeManagementHost(
    profile,
    { canAllocate: () => true, isCurrent: () => true },
    {
      createProcess(captured) {
        config = JSON.parse(captured.environment.OPENCODE_CONFIG_CONTENT!);
        return {
          launch: () => new ChildProcess() as never,
          seal() {},
          isRunning: () => false,
          confirmStopped: async () => true,
        };
      },
    }
  );
  assert.deepEqual((config?.provider as Record<string, unknown>)['llama.cpp'], {
    npm: '@ai-sdk/openai-compatible',
    name: 'TEST local',
    options: { baseURL: 'http://127.0.0.1:1/v1' },
    models: { 'group-e2e': { limit: { context: 4096, output: 512 } } },
  });
  assert.equal(config?.plugin, undefined);
  assert.doesNotMatch(JSON.stringify(config), /TEST-secret/u);
});
