// @vitest-environment node
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  canonicalizeDirectories,
  prepareHostSelection,
} from '../../../src/main/composition/prepareHostSelection';

const roots: string[] = [];
// CI captures the qualified Host Node before selecting the separate frontend runner Node.
const nodePath = process.env.AGENT_BACKEND_TEST_NODE ?? process.execPath;
const selectedProfile = (selection: { path: string }) => {
  const descriptor = JSON.parse(readFileSync(selection.path, 'utf8'));
  return JSON.parse(readFileSync(descriptor.owners[0].profile.env.LEGACY_AGENT_HOST_PROFILE_PATH, 'utf8'));
};
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('canonicalizeDirectories', () => {
  it('replaces a symlinked directory by its real path and leaves other keys alone', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'canon-')));
    roots.push(root);
    const real = join(root, 'real');
    const link = join(root, 'link');
    mkdirSync(real);
    symlinkSync(real, link);
    const environment = { XDG_DATA_HOME: link, XDG_CACHE_HOME: real, NO_COLOR: '1' };
    canonicalizeDirectories(environment, ['XDG_DATA_HOME', 'XDG_CACHE_HOME', 'MISSING']);
    expect(environment).toEqual({ XDG_DATA_HOME: real, XDG_CACHE_HOME: real, NO_COLOR: '1' });
  });
});

describe('prepareHostSelection', () => {
  it.each(['codex', 'opencode'] as const)(
    'prepares an actual %s-only Host without a Claude installation',
    (provider) => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'host-single-provider-')));
      roots.push(root);
      const home = join(root, 'home');
      mkdirSync(home);
      const managedDataHome = join(root, 'empty-managed-data');
      mkdirSync(managedDataHome);
      vi.stubEnv('CLAUDE_MULTIMODEL_DATA_HOME', managedDataHome);
      for (const key of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'])
        vi.stubEnv(key, join(root, key));
      vi.stubEnv('CODEX_HOME', join(home, '.codex'));
      const fixture = join(root, 'inert-fixture');
      writeFileSync(fixture, 'not an executable');
      const userDataPath = join(root, 'user-data');
      const selection = prepareHostSelection({
        userDataPath,
        homeDir: home,
        nodePath,
        hostEntryPath: fixture,
        ...(provider === 'codex'
          ? { codexPath: fixture }
          : { opencodePath: fixture, opencodeProtocolRevision: '1.19.4' }),
      });
      const profile = selectedProfile(selection);
      const descriptor = JSON.parse(readFileSync(selection.path, 'utf8'));
      expect(
        profile.runtime.providerTemplates.map((row: { provider: string }) => row.provider)
      ).toEqual([provider]);
      expect(profile.management.map((row: { provider: string }) => row.provider)).toEqual([
        provider,
      ]);
      expect(descriptor.management.map((row: { runtimeId: string }) => row.runtimeId)).toEqual([
        provider,
      ]);
      expect(descriptor.owners[0].profile.env.HOME).toBe(home);
    }
  );

  it('carries verified V2 support into every original account recipe and management row', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'host-v2-')));
    roots.push(root);
    const home = join(root, 'home');
    mkdirSync(home);
    for (const key of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'])
      vi.stubEnv(key, join(root, key));
    const fixture = join(root, 'inert-fixture');
    writeFileSync(fixture, 'not an executable');
    const embedded = {
      version: '2.1.4' as const,
      directory: join(root, 'support'),
      manifestSha256: 'a'.repeat(64),
      platform: process.platform as 'darwin' | 'linux' | 'win32',
      arch: process.arch as 'arm64' | 'x64',
      externalDirectory: 'deny' as const,
    };
    const userDataPath = join(root, 'user-data');
    const selection = prepareHostSelection({
      userDataPath,
      homeDir: home,
      nodePath,
      hostEntryPath: fixture,
      opencodePath: fixture,
      opencodeProtocolRevision: '2.1.4',
      opencodeV2: embedded,
    });
    const profile = selectedProfile(selection);
    expect(profile.runtime.providerTemplates[0]).toMatchObject({
      nativeGeneration: 'v2',
      protocolRevision: '2.1.4',
      embedded,
    });
    expect(profile.management[0]).toMatchObject({
      nativeGeneration: 'v2',
      protocolRevision: '2.1.4',
      embedded,
      nativeModel: { providerId: 'opencode', modelId: 'big-pickle' },
    });
  });

  it('refuses V2 without its paired delivery before publishing files', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-host-v2-no-support-')));
    roots.push(root);
    expect(() =>
      prepareHostSelection({
        userDataPath: root,
        nodePath: '/unused/node',
        hostEntryPath: '/unused/host',
        opencodePath: '/unused/opencode',
        opencodeProtocolRevision: '2.1.4',
      })
    ).toThrow('verified support');
    expect(readdirSync(join(root, 'agent-backend', 'host'))).toEqual([]);
  });

  it('refuses to publish a Host selection with no available providers', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'host-no-provider-')));
    roots.push(root);
    const fixture = join(root, 'inert-fixture');
    writeFileSync(fixture, 'not an executable');
    expect(() =>
      prepareHostSelection({
        userDataPath: root,
        homeDir: root,
        nodePath,
        hostEntryPath: fixture,
      })
    ).toThrow();
    expect(existsSync(join(root, 'agent-backend/host/host-profile.json'))).toBe(false);
    expect(existsSync(join(root, 'agent-backend/host/host-descriptor.json'))).toBe(false);
  });

  it.each(['default', 'custom'] as const)(
    'pins a symlinked home and the %s Codex configuration for both provider roles',
    (kind) => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'host-home-')));
      roots.push(root);
      const home = join(root, 'home');
      const alias = join(root, 'alias');
      const defaultCodexHome = join(home, '.codex');
      mkdirSync(defaultCodexHome, { recursive: true });
      writeFileSync(join(defaultCodexHome, 'config.toml'), 'model = "default-model"');
      symlinkSync(home, alias, 'junction');
      const codexHome = kind === 'custom' ? join(root, 'custom-codex') : defaultCodexHome;
      if (kind === 'custom') {
        mkdirSync(codexHome);
        writeFileSync(join(codexHome, 'config.toml'), 'model = "custom-model"');
        const codexAlias = join(root, 'codex-alias');
        symlinkSync(codexHome, codexAlias, 'junction');
        vi.stubEnv('CODEX_HOME', codexAlias);
      } else {
        vi.stubEnv('CODEX_HOME', undefined);
      }

      const fixture = join(root, 'inert-fixture');
      writeFileSync(fixture, 'not an executable');
      const userDataPath = join(root, 'user-data');
      const selection = prepareHostSelection({
        userDataPath,
        homeDir: alias,
        nodePath,
        hostEntryPath: fixture,
        claudePath: fixture,
        codexPath: fixture,
      });
      const expected = { cwd: home, environment: { HOME: home } };
      expect(selectedProfile(selection)).toMatchObject({
        runtime: {
          providerTemplates: [
            { ...expected, provider: 'claude' },
            {
              ...expected,
              provider: 'codex',
              environment: { HOME: home, CODEX_HOME: codexHome },
              model: kind === 'custom' ? 'custom-model' : 'default-model',
            },
          ],
        },
        management: [
          { ...expected, provider: 'claude' },
          { ...expected, provider: 'codex', environment: { HOME: home, CODEX_HOME: codexHome } },
        ],
      });
      expect(JSON.parse(readFileSync(selection.path, 'utf8'))).toMatchObject({
        owners: [{ profile: { cwd: home, env: { HOME: home } } }],
      });
    }
  );

  it.each(['default', 'custom'] as const)(
    'initializes the missing %s Codex home before publishing the profile',
    (kind) => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'host-codex-first-login-')));
      roots.push(root);
      const home = join(root, 'home');
      mkdirSync(home);
      const codexHome = kind === 'custom' ? join(root, 'custom', 'codex') : join(home, '.codex');
      vi.stubEnv('CODEX_HOME', kind === 'custom' ? codexHome : undefined);
      const fixture = join(root, 'inert-fixture');
      writeFileSync(fixture, 'not an executable');
      const userDataPath = join(root, 'user-data');

      const selection = prepareHostSelection({
        userDataPath,
        homeDir: home,
        nodePath,
        hostEntryPath: fixture,
        claudePath: fixture,
        codexPath: fixture,
      });

      expect(realpathSync(codexHome)).toBe(codexHome);
      const profile: unknown = selectedProfile(selection);
      const expected = expect.objectContaining({
        provider: 'codex',
        cwd: home,
        environment: expect.objectContaining({ CODEX_HOME: codexHome }),
      });
      expect(profile).toMatchObject({
        runtime: { providerTemplates: expect.arrayContaining([expected]) },
        management: expect.arrayContaining([expected]),
      });
    }
  );

  it('does not initialize a Codex home if no Codex CLI is selected', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'host-no-codex-')));
    roots.push(root);
    const home = join(root, 'home');
    mkdirSync(home);
    const codexHome = join(root, 'not-selected');
    vi.stubEnv('CODEX_HOME', codexHome);
    const fixture = join(root, 'inert-fixture');
    writeFileSync(fixture, 'not an executable');

    prepareHostSelection({
      userDataPath: join(root, 'user-data'),
      homeDir: home,
      nodePath,
      hostEntryPath: fixture,
      claudePath: fixture,
    });

    expect(() => realpathSync(codexHome)).toThrow();
  });
});
