import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  discoverOpenCodeHostAccounts,
  loadSavedOpenCodeProviderDefinitions,
} from '@main/composition/openCodeHostAccounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { teamHostProfileSchema } from '../../../packages/legacy-agent-host/dist/composition/teamHostProfile.js';
import { buildHostProfile } from '../../../src/main/composition/buildHostProfile';
import { openCodeHostEnvironment } from '../../../src/main/composition/prepareHostSelection';

import type { HostProfileFacts } from '../../../src/main/composition/buildHostProfile';

describe('original OpenCode account discovery', () => {
  let root: string;
  const write = (file: string, value: unknown) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'TEST-opencode-accounts-'));
    vi.stubEnv('XDG_CONFIG_HOME', join(root, 'config'));
    vi.stubEnv('XDG_DATA_HOME', join(root, 'native'));
    vi.stubEnv('XDG_CACHE_HOME', join(root, 'cache'));
    vi.stubEnv('CLAUDE_MULTIMODEL_DATA_HOME', join(root, 'managed'));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(root, { recursive: true, force: true });
  });

  it('keeps fresh native bootstrap automatic and ignores an empty managed cache', () => {
    mkdirSync(join(root, 'managed', 'opencode'), { recursive: true });
    const accounts = discoverOpenCodeHostAccounts(root);
    expect(accounts.map((account) => [account.kind, account.connected])).toEqual([
      ['native', false],
    ]);
  });

  it('discovers the same provider in both namespaces without merging or modifying either credential file', () => {
    const native = join(root, 'native', 'opencode', 'auth.json');
    const managed = join(root, 'managed', 'opencode', 'auth.json');
    write(native, { kimi: { type: 'api', key: 'TEST-native' } });
    write(managed, { kimi: { type: 'api', key: 'TEST-managed' } });
    const before = [readFileSync(native), readFileSync(managed)];
    const accounts = discoverOpenCodeHostAccounts(root);
    expect(
      accounts.map((account) => [account.kind, account.connected, account.settings.providerIds])
    ).toEqual([
      ['native', true, ['kimi']],
      ['managed', true, ['kimi']],
    ]);
    expect(JSON.stringify(accounts)).not.toContain('TEST-native');
    expect(JSON.stringify(accounts)).not.toContain('TEST-managed');
    expect([readFileSync(native), readFileSync(managed)]).toEqual(before);
  });

  it('uses managed saved default and canonical public route when native has only free catalog access', async () => {
    write(join(root, 'managed', 'opencode', 'auth.json'), {
      'kimi-code-plan-cn': { type: 'api', key: 'TEST-private' },
    });
    write(join(root, 'managed', 'opencode', 'global-runtime-preferences.json'), {
      defaultModelId: 'kimi-code-plan-cn/kimi-for-coding',
    });
    write(join(root, 'cache', 'opencode', 'models.json'), {
      'kimi-code-plan-cn': {
        npm: '@ai-sdk/openai-compatible',
        api: 'https://TEST-cn.invalid/v1',
        name: 'TEST CN',
        models: {
          'kimi-for-coding': {
            name: 'TEST model',
            limit: { context: 100, output: 50 },
            tool_call: true,
          },
        },
      },
    });
    const providers = await loadSavedOpenCodeProviderDefinitions(root);
    const accounts = discoverOpenCodeHostAccounts(root, providers);
    expect(accounts[0]?.connected).toBe(false);
    expect(accounts[1]?.settings.model).toEqual({
      providerId: 'kimi-code-plan-cn',
      model: 'kimi-for-coding',
    });
    expect(accounts[1]?.settings.providers['kimi-code-plan-cn']).toMatchObject({
      options: { baseURL: 'https://TEST-cn.invalid/v1' },
    });
    expect(JSON.stringify(accounts)).not.toContain('TEST-private');
  });

  it('ignores an invalid managed default model without holding native Host startup', () => {
    write(join(root, 'managed', 'opencode', 'auth.json'), {
      kimi: { type: 'api', key: 'TEST-managed' },
    });
    write(join(root, 'managed', 'opencode', 'global-runtime-preferences.json'), {
      defaultModelId: 'kimi/',
    });
    const accounts = discoverOpenCodeHostAccounts(root);
    expect(accounts.map((account) => account.kind)).toEqual(['native', 'managed']);
    expect(accounts[1]?.connected).toBe(true);
    expect(accounts[1]?.settings.model).toBeNull();
    expect(accounts[1]?.settings.providerIds).toEqual(['kimi']);
  });

  it('bounds multi-provider model projection while retaining the selected default route', async () => {
    const providerIds = ['kimi', 'openrouter', 'deepinfra'];
    write(join(root, 'managed', 'opencode', 'auth.json'), Object.fromEntries(
      providerIds.map((id) => [id, { type: 'api', key: 'TEST-private' }])
    ));
    write(join(root, 'managed', 'opencode', 'global-runtime-preferences.json'), {
      defaultModelId: 'kimi/vendor/model-0999',
    });
    write(join(root, 'cache', 'opencode', 'models.json'), Object.fromEntries(
      providerIds.map((id) => [id, {
        npm: '@ai-sdk/openai-compatible',
        api: `https://${id}.example.test/v1`,
        models: Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [
          `vendor/model-${String(index).padStart(4, '0')}`, {},
        ])),
      }])
    ));
    const providers = await loadSavedOpenCodeProviderDefinitions(root);
    const account = discoverOpenCodeHostAccounts(root, providers)[1]!;
    const environment = openCodeHostEnvironment({
      home: join(root, 'managed-home'),
      tmp: root,
      path: process.platform === 'win32' ? 'C:\\Windows\\System32' : '/usr/bin:/bin',
      providerIds: account.settings.providerIds,
      providers: account.settings.providers,
      configHome: join(root, 'managed-config'),
      npmCache: join(root, 'managed-npm'),
      dataHome: account.dataHome,
    });
    const content = environment.OPENCODE_CONFIG_CONTENT!;
    expect(Buffer.byteLength(content, 'utf8')).toBeLessThanOrEqual(65_536);
    const parsed = JSON.parse(content) as { provider: Record<string, { models: Record<string, unknown> }> };
    expect(parsed.provider.kimi?.models).toHaveProperty('vendor/model-0999');
    // The shared byte budget preserves the selected provider first, then trims later rows.
    const modelCount = Object.values(parsed.provider).reduce(
      (total, provider) => total + Object.keys(provider.models).length, 0
    );
    expect(modelCount).toBeLessThan(providerIds.length * 1000);
  });

  it.skipIf(process.platform === 'win32')(
    'starts native OpenCode with an allow-listed environment that never carries provider keys',
    () => {
      // Workspace provider definitions are admitted on the premise that no provider key reaches the
      // native server through its environment. A new variable here needs that premise rechecked.
      vi.stubEnv('OPENAI_API_KEY', 'TEST-secret-openai');
      vi.stubEnv('LLAMA_CPP_API_KEY', 'TEST-secret-local');
      const environment = openCodeHostEnvironment({
        home: join(root, 'home'),
        tmp: root,
        path: '/usr/bin:/bin',
        providerIds: [],
        providers: {},
        configHome: join(root, 'host-config'),
        npmCache: join(root, 'host-npm'),
      });
      expect(Object.keys(environment).sort()).toEqual(
        [
          'HOME', 'TMPDIR', 'PATH', 'SHELL', 'NO_COLOR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME',
          'XDG_STATE_HOME', 'XDG_CACHE_HOME', 'npm_config_cache', 'OPENCODE_DISABLE_PROJECT_CONFIG',
          'OPENCODE_DISABLE_AUTOUPDATE', 'OPENCODE_DISABLE_SHARE', 'OPENCODE_CONFIG_CONTENT',
        ].sort()
      );
      expect(JSON.stringify(environment)).not.toContain('TEST-secret');
    }
  );

  it('retains cached public routes when the remote catalog is unavailable', async () => {
    write(join(root, 'managed', 'opencode', 'auth.json'), {
      kimi: { type: 'api', key: 'TEST-kimi' },
      openrouter: { type: 'api', key: 'TEST-openrouter' },
    });
    write(join(root, 'cache', 'opencode', 'models.json'), {
      kimi: {
        npm: '@ai-sdk/openai-compatible',
        api: 'https://api.kimi.ai/v1',
        models: { 'kimi-for-coding': {} },
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('TEST offline');
    }));
    const providers = await loadSavedOpenCodeProviderDefinitions(root);
    expect(providers.kimi).toMatchObject({
      options: { baseURL: 'https://api.kimi.ai/v1' },
      models: { 'kimi-for-coding': {} },
    });
    expect(providers.openrouter).toBeUndefined();
  });

  it('marks only a corrupt OpenCode account unavailable without holding Host initialization', () => {
    const file = join(root, 'native', 'opencode', 'auth.json');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'broken JSON');
    const accounts = discoverOpenCodeHostAccounts(root);
    expect(accounts.map((account) => [account.kind, account.connected])).toEqual([
      ['native', false],
    ]);
  });

  it('never borrows native configuration or a default model for the managed account', () => {
    write(join(root, 'native', 'opencode', 'auth.json'), {
      kimi: { type: 'api', key: 'TEST-native' },
    });
    write(join(root, 'managed', 'opencode', 'auth.json'), {
      kimi: { type: 'api', key: 'TEST-managed' },
    });
    write(join(root, 'config', 'opencode', 'opencode.json'), {
      model: 'native-only/model',
      provider: { kimi: { options: { baseURL: 'https://TEST-native.invalid' } } },
    });
    const accounts = discoverOpenCodeHostAccounts(root, {
      kimi: { options: { baseURL: 'https://TEST-managed.invalid' } },
    });
    expect(accounts[0]?.settings.model).toEqual({ providerId: 'native-only', model: 'model' });
    expect(accounts[0]?.settings.providers.kimi).toMatchObject({
      options: { baseURL: 'https://TEST-native.invalid' },
    });
    expect(accounts[1]?.settings.model).toBeNull();
    expect(accounts[1]?.settings.providerIds).toEqual(['kimi']);
    expect(accounts[1]?.settings.providers.kimi).toMatchObject({
      options: { baseURL: 'https://TEST-managed.invalid' },
    });
  });

  it('keeps complete large saved catalogs within the Host environment limit without copying native model metadata', async () => {
    const counts = {
      openrouter: 362, minimax: 10, zai: 8, xiaomi: 2, 'github-copilot': 33, 'kimi-code-plan': 6,
    };
    write(join(root, 'managed', 'opencode', 'auth.json'), Object.fromEntries(
      Object.keys(counts).map((id) => [id, { type: 'api', key: 'TEST-private' }])
    ));
    write(join(root, 'managed', 'opencode', 'global-runtime-preferences.json'), {
      defaultModelId: 'kimi-code-plan/kimi-for-coding',
    });
    write(join(root, 'cache', 'opencode', 'models.json'), Object.fromEntries(
      Object.entries(counts).map(([id, count]) => [id, {
        npm: '@ai-sdk/openai-compatible',
        api: id === 'kimi-code-plan' ? 'https://api.kimi.ai/coding/v1' : `https://TEST-${id}.invalid/v1`,
        name: 'Public catalog metadata',
        models: Object.fromEntries(Array.from({ length: count }, (_, index) => [
          id === 'kimi-code-plan' && index === 0 ? 'kimi-for-coding' : `vendor/model-${index}`,
          { name: 'Unused public display metadata'.repeat(100), limit: { context: 1_000_000, output: 65_536 },
            modalities: { input: ['text', 'image', 'audio'], output: ['text'] }, tool_call: true },
        ])),
      }])
    ));
    const providers = await loadSavedOpenCodeProviderDefinitions(root);
    const accounts = discoverOpenCodeHostAccounts(root, providers);
    const managedHome = join(root, 'opencode-managed', 'home');
    const rows = accounts.map((account, index): NonNullable<HostProfileFacts['opencode']> => ({
      executable: { path: join(root, 'opencode'), sha256: 'a'.repeat(64) },
      protocolRevision: '1.19.4',
      environment: openCodeHostEnvironment({
        home: account.kind === 'native' ? root : managedHome,
        tmp: root, path: '/usr/bin:/bin', providerIds: account.settings.providerIds,
        providers: account.settings.providers, configHome: join(root, `config-${index}`),
        npmCache: join(root, `npm-${index}`), dataHome: account.dataHome,
      }),
      profileId: `TEST-account-${index}`, accountBinding: `TEST-account-${index}`,
      credentialSource: account.kind === 'managed' ? 'app-managed' : 'native',
      providerId: account.settings.model?.providerId ?? 'opencode',
      model: account.settings.model?.model ?? 'big-pickle',
      memberEndpoint: `http://127.0.0.1:${12_001 + index * 2}`,
      managementEndpoint: `http://127.0.0.1:${12_002 + index * 2}`,
    }));
    const profile = buildHostProfile({
      ownerId: 'TEST-owner', ownerRevision: 'TEST-revision', storageRoot: join(root, 'store'),
      profileId: 'TEST-profile', buildId: 'TEST-build', principalId: 'TEST-human',
      node: { path: join(root, 'node'), sha256: 'b'.repeat(64), version: 'v24.21.0' },
      hostEntry: { path: join(root, 'cli.js'), sha256: 'c'.repeat(64) },
      cwd: root, contextIds: ['local'], opencode: rows[0], opencodeAccounts: rows,
    });
    expect(() => teamHostProfileSchema.parse(profile)).not.toThrow();
    const content = rows[1]!.environment.OPENCODE_CONFIG_CONTENT!;
    expect(content.length).toBeLessThanOrEqual(65_536);
    expect(content).not.toContain('Unused public display metadata');
    expect(content).not.toContain('TEST-private');
    const config = JSON.parse(content) as { provider: Record<string, {
      options: { baseURL: string }; models: Record<string, unknown>;
    }> };
    for (const [id, count] of Object.entries(counts))
      expect(Object.keys(config.provider[id]!.models)).toHaveLength(count);
    expect(config.provider['kimi-code-plan']!.options.baseURL).toBe('https://api.kimi.ai/coding/v1');
    expect(config.provider['kimi-code-plan']!.models).toHaveProperty('kimi-for-coding');
    expect(rows[1]!.providerId).toBe('kimi-code-plan');
    expect(rows[1]!.model).toBe('kimi-for-coding');
    const managedTemplate = profile.runtime?.accountTemplates?.find(
      (row) => row.profileId === rows[1]!.profileId
    )?.template;
    expect(managedTemplate?.credentialSource).toBe('app-managed');
    expect(managedTemplate?.environment.HOME).not.toBe(root);
    expect(managedTemplate?.environment.HOME).toBe(managedHome);
    expect(managedTemplate?.environment.XDG_DATA_HOME).toBe(rows[1]!.environment.XDG_DATA_HOME);
  });
});
