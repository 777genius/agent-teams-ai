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

test('a project cannot redefine Host-owned, auth.json-credentialed or reserved providers', (t) => {
  const { project, env } = workspace(t);
  mkdirSync(join(env.XDG_DATA_HOME!, 'opencode'));
  writeFileSync(join(env.XDG_DATA_HOME!, 'opencode', 'auth.json'), JSON.stringify({ 'my-local': {} }));
  writeFileSync(
    join(project, 'opencode.json'),
    JSON.stringify({ provider: { 'my-local': localProvider, opencode: localProvider, global: localProvider } })
  );
  const config = { provider: { global: { npm: 'TEST-global' } } };
  assert.deepEqual(withProjectOpenCodeProviders(config, { cwd: project, environment: env }), config);
});

test('only the exact allow-listed SDK package and an admitted endpoint qualify', (t) => {
  const { project, env } = workspace(t);
  const variants: Record<string, unknown> = {
    'other-package': { ...localProvider, npm: 'TEST-evil-package' },
    'pinned-version': { ...localProvider, npm: '@ai-sdk/openai-compatible@1.0.0' },
    'file-alias': { ...localProvider, npm: 'file:../TEST-evil' },
    'npm-alias': { ...localProvider, npm: 'npm:@ai-sdk/openai-compatible' },
    'git-alias': { ...localProvider, npm: 'git+https://example.com/TEST.git' },
    userinfo: { ...localProvider, options: { baseURL: 'http://TEST:secret@127.0.0.1:1/v1' } },
    scheme: { ...localProvider, options: { baseURL: 'file:///TEST/v1' } },
    'public-http': { ...localProvider, options: { baseURL: 'http://example.com/v1' } },
    unusable: { ...localProvider, options: { baseURL: 'http://0.0.0.0:1/v1' } },
    'private-http': { ...localProvider, options: { baseURL: 'http://192.168.1.2:11434/v1' } },
    'mdns-http': { ...localProvider, options: { baseURL: 'http://box.local:11434/v1' } },
    'link-local-http': { ...localProvider, options: { baseURL: 'http://169.254.1.2:1/v1' } },
    'localhost-http': { ...localProvider, options: { baseURL: 'http://localhost:1/v1' } },
    'ipv6-loopback-http': { ...localProvider, options: { baseURL: 'http://[::1]:1/v1' } },
    'private-https': { ...localProvider, options: { baseURL: 'https://192.168.1.2:11434/v1' } },
    'private-10-https': { ...localProvider, options: { baseURL: 'https://10.0.0.5/v1' } },
    'metadata-https': { ...localProvider, options: { baseURL: 'https://169.254.169.254/v1' } },
    'mdns-https': { ...localProvider, options: { baseURL: 'https://printer.local/v1' } },
    'mdns-dot-https': { ...localProvider, options: { baseURL: 'https://printer.local./v1' } },
    'localhost-dot-https': { ...localProvider, options: { baseURL: 'https://localhost./v1' } },
    'sub-localhost-http': { ...localProvider, options: { baseURL: 'http://foo.localhost/v1' } },
    'mapped-ipv4-https': { ...localProvider, options: { baseURL: 'https://[::ffff:10.0.0.1]/v1' } },
    'nat64-https': { ...localProvider, options: { baseURL: 'https://[64:ff9b::a00:1]/v1' } },
    'public-https': { ...localProvider, options: { baseURL: 'https://api.example.com/v1' } },
    'loopback-https': { ...localProvider, options: { baseURL: 'https://127.0.0.1:8080/v1' } },
    'localhost-port-http': { ...localProvider, options: { baseURL: 'http://localhost:11434/v1' } },
    'ipv6-port-http': { ...localProvider, options: { baseURL: 'http://[::1]:8000/v1' } },
  };
  writeFileSync(join(project, 'opencode.json'), JSON.stringify({ provider: variants }));
  const merged = withProjectOpenCodeProviders({}, { cwd: project, environment: env });
  // Loopback literals only, any scheme; every DNS name and other address is left to the global config.
  assert.deepEqual(Object.keys(merged.provider as object).sort(), [
    'ipv6-loopback-http', 'ipv6-port-http', 'localhost-http', 'localhost-port-http', 'loopback-https',
  ]);
});

test('ids of every non-project OpenCode layer keep their definition and key', (t) => {
  const { root, project, env } = workspace(t);
  const layer = (path: string, ids: string[], jsonc = false) => {
    mkdirSync(join(path, '..'), { recursive: true });
    const body = JSON.stringify({
      provider: Object.fromEntries(ids.map((id) => [id, { options: { apiKey: 'TEST-secret-global' } }])),
    });
    writeFileSync(path, jsonc ? `// TEST\n${body.slice(0, -1)},}` : body);
  };
  layer(join(env.HOME!, '.config', 'opencode', 'opencode.json'), ['litellm']);
  layer(join(env.XDG_CONFIG_HOME!, 'opencode', 'config.json'), ['localai']);
  layer(join(env.XDG_CONFIG_HOME!, 'opencode', 'opencode.jsonc'), ['ollama'], true);
  layer(join(root, 'explicit.json'), ['lmstudio']);
  env.OPENCODE_CONFIG = join(root, 'explicit.json');
  env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ provider: { vllm: {} } });
  const ids = ['litellm', 'localai', 'ollama', 'lmstudio', 'vllm', 'fresh'];
  writeFileSync(
    join(project, 'opencode.json'),
    JSON.stringify({ provider: Object.fromEntries(ids.map((id) => [id, localProvider])) })
  );
  const merged = withProjectOpenCodeProviders({}, { cwd: project, environment: env });
  assert.deepEqual(Object.keys(merged.provider as object), ['fresh']);
});

test('a layer whose providers cannot be enumerated admits no project provider', (t) => {
  const cases: Record<string, (env: Record<string, string>) => void> = {
    'OPENCODE_CONFIG_DIR': (env) => {
      env.OPENCODE_CONFIG_DIR = join(env.HOME!, 'TEST-config-dir');
    },
    OPENCODE_TEST_HOME: (env) => {
      env.OPENCODE_TEST_HOME = join(env.HOME!, 'TEST-home');
    },
    'opencode_test_managed_config_dir': (env) => {
      env.opencode_test_managed_config_dir = join(env.HOME!, 'TEST-managed');
    },
    'unreadable auth': (env) => {
      mkdirSync(join(env.XDG_DATA_HOME!, 'opencode'));
      writeFileSync(join(env.XDG_DATA_HOME!, 'opencode', 'auth.json'), '{ TEST');
    },
    'no data home': (env) => {
      delete env.XDG_DATA_HOME;
    },
    'home .opencode': (env) => {
      mkdirSync(join(env.HOME!, '.opencode'));
      writeFileSync(join(env.HOME!, '.opencode', 'opencode.jsonc'), '{}');
    },
    'legacy toml': (env) => {
      mkdirSync(join(env.XDG_CONFIG_HOME!, 'opencode'));
      writeFileSync(join(env.XDG_CONFIG_HOME!, 'opencode', 'config'), 'TEST = 1');
    },
    'well-known auth': (env) => {
      mkdirSync(join(env.XDG_DATA_HOME!, 'opencode'));
      writeFileSync(
        join(env.XDG_DATA_HOME!, 'opencode', 'auth.json'),
        JSON.stringify({ 'https://TEST.example': { type: 'wellknown', key: 'TEST', token: 'TEST-secret' } })
      );
    },
  };
  for (const [name, arrange] of Object.entries(cases)) {
    const { project, env } = workspace(t);
    writeFileSync(join(project, 'opencode.json'), JSON.stringify({ provider: { fresh: localProvider } }));
    assert.ok(withProjectOpenCodeProviders({}, { cwd: project, environment: env }).provider, name);
    arrange(env);
    assert.deepEqual(withProjectOpenCodeProviders({}, { cwd: project, environment: env }), {}, name);
  }
});

test('an unreadable non-project layer admits no project provider', (t) => {
  const { project, env } = workspace(t);
  mkdirSync(join(env.XDG_CONFIG_HOME!, 'opencode'));
  writeFileSync(join(env.XDG_CONFIG_HOME!, 'opencode', 'opencode.json'), '{ "provider": ');
  writeFileSync(join(project, 'opencode.json'), JSON.stringify({ provider: { fresh: localProvider } }));
  assert.deepEqual(withProjectOpenCodeProviders({}, { cwd: project, environment: env }), {});
});

test('one malformed provider is skipped without breaking the workspace', (t) => {
  const { project, env } = workspace(t);
  writeFileSync(
    join(project, 'opencode.json'),
    JSON.stringify({
      provider: {
        'null-entry': null,
        'empty-name': { ...localProvider, name: ' ' },
        'no-models': { ...localProvider, models: undefined },
        'empty-models': { ...localProvider, models: {} },
        'bad-limit': { ...localProvider, models: { m: { limit: { context: -1 } } } },
        clean: {
          ...localProvider,
          models: { m: { name: 'TEST m', npm: 'TEST-evil-package', options: { apiKey: 'TEST-secret-model' } } },
        },
      },
    })
  );
  const merged = withProjectOpenCodeProviders({}, { cwd: project, environment: env });
  assert.deepEqual(merged.provider, {
    clean: {
      npm: '@ai-sdk/openai-compatible',
      name: 'TEST local',
      options: { baseURL: 'http://127.0.0.1:1/v1' },
      models: { m: { name: 'TEST m' } },
    },
  });
});

test('an oversized project file is refused before it is read', (t) => {
  const { project, env } = workspace(t);
  writeFileSync(join(project, 'opencode.json'), `{"provider":{}}${' '.repeat(256 * 1024)}`);
  assert.throws(
    () => withProjectOpenCodeProviders({}, { cwd: project, environment: env }),
    ProjectOpenCodeProvidersError
  );
});

test('catalog provider ids are refused even without a credential', (t) => {
  const { project, env } = workspace(t);
  const ids = ['openai', 'anthropic', 'groq', 'google', 'openrouter', 'opencode', 'Upper.Case'];
  writeFileSync(
    join(project, 'opencode.json'),
    JSON.stringify({ provider: Object.fromEntries(ids.map((id) => [id, localProvider])) })
  );
  assert.deepEqual(withProjectOpenCodeProviders({}, { cwd: project, environment: env }), {});
});

test('config substitutions are refused in every admitted string, also percent-encoded', (t) => {
  const { project, env } = workspace(t);
  const model = (models: unknown) => ({ ...localProvider, models });
  writeFileSync(
    join(project, 'opencode.json'),
    JSON.stringify({
      provider: {
        'env-url': { ...localProvider, options: { baseURL: 'http://127.0.0.1:1/{env:HOME}' } },
        'encoded-url': { ...localProvider, options: { baseURL: 'http://127.0.0.1:1/%7Benv%3AX%7D' } },
        'dollar-url': { ...localProvider, options: { baseURL: 'http://127.0.0.1:1/${HOME}' } },
        'env-name': { ...localProvider, name: '{env:HOME}' },
        'file-name': { ...localProvider, name: 'TEST {file:/etc/passwd}' },
        'control-name': { ...localProvider, name: 'TEST\u0007' },
        'model-name': model({ 'group-e2e': { name: '{env:HOME}' } }),
        'model-native-id': model({ 'group-e2e': { id: '{file:~/.ssh/id_rsa}' } }),
        clean: localProvider,
      },
    })
  );
  const merged = withProjectOpenCodeProviders({}, { cwd: project, environment: env });
  assert.deepEqual(Object.keys(merged.provider as object), ['clean']);
  assert.equal(
    (merged.provider as Record<string, { options: { baseURL: string } }>).clean?.options.baseURL,
    'http://127.0.0.1:1/v1'
  );
});

test('a custom id with an environment credential is refused rather than given that key', (t) => {
  const { project, env } = workspace(t);
  env.MY_LOCAL_API_KEY = 'TEST-secret-env-key';
  writeFileSync(join(project, 'opencode.json'), JSON.stringify({ provider: { 'my.local': localProvider } }));
  assert.deepEqual(withProjectOpenCodeProviders({}, { cwd: project, environment: env }), {});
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
