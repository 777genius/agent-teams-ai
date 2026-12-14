import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';

import { staticCodexDefaultLaunchModel } from '@features/codex-model-catalog/main';
import { OpenCodeV2SupportInstaller } from '@features/opencode-runtime-installer/main';
import { captureManagedProviderRuntimePreferences } from '@features/runtime-provider-management/main/readiness';
import {
  loadPreviousHostSelection,
  writeCurrentHostSelection,
} from '@main/composition/loadPreviousHostSelection';
import { prepareHostSelection } from '@main/composition/prepareHostSelection';
import {
  resolveDefaultHostSelection,
  retainedManagedOpenCodeProviderDefinitions,
} from '@main/composition/resolveDefaultHostSelection';
import { writeImmutableHostSnapshot } from '@main/composition/writeImmutableHostSnapshot';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import lock from '../../../legacy-host.lock.json';

import type { HostSelectionInputs } from '@main/composition/prepareHostSelection';
import type { DefaultHostSelectionInput } from '@main/composition/resolveDefaultHostSelection';

describe('retainedManagedOpenCodeProviderDefinitions', () => {
  it('reuses only previously captured app-managed provider routes', () => {
    const native = { npm: '@native/provider', options: { baseURL: 'https://native.test' } };
    const managed = { npm: '@managed/provider', options: { baseURL: 'https://managed.test' } };
    expect(
      retainedManagedOpenCodeProviderDefinitions({
        management: [
          {
            provider: 'opencode',
            credentialSource: 'native',
            environment: {
              OPENCODE_CONFIG_CONTENT: JSON.stringify({ provider: { native } }),
            },
          },
          {
            provider: 'opencode',
            credentialSource: 'app-managed',
            environment: {
              OPENCODE_CONFIG_CONTENT: JSON.stringify({ provider: { managed } }),
            },
          },
        ],
      })
    ).toEqual({ managed });
  });

  it('ignores malformed prior route data without inventing an empty route entry', () => {
    expect(
      retainedManagedOpenCodeProviderDefinitions({
        management: [
          {
            provider: 'opencode',
            credentialSource: 'app-managed',
            environment: {
              OPENCODE_CONFIG_CONTENT: '{not-json',
            },
          },
        ],
      })
    ).toEqual({});
  });
});

describe('resolveDefaultHostSelection', () => {
  let root: string;

  const stage = (
    options: {
      node?: boolean;
      entry?: boolean;
      platform?: 'darwin' | 'linux' | 'win32';
      arch?: 'arm64' | 'x64';
    } = {}
  ) => {
    if (options.node !== false) {
      const platform = options.platform ?? 'darwin';
      const arch = options.arch ?? 'arm64';
      const folder = join(
        root,
        'resources',
        'legacy-agent-host',
        'node',
        'v24.21.0',
        `${platform}-${arch}`
      );
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, platform === 'win32' ? 'node.exe' : 'node'), '');
    }
    if (options.entry !== false) {
      const folder = join(root, 'packages', 'legacy-agent-host', 'dist');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'cli.js'), '');
    }
  };

  const input = (
    overrides: Partial<DefaultHostSelectionInput> = {}
  ): DefaultHostSelectionInput => ({
    userDataPath: join(root, 'userData'),
    appRoot: root,
    packaged: false,
    platform: 'darwin',
    arch: 'arm64',
    env: {},
    resolveClaude: async () => '/bin/claude',
    resolveCodex: async () => '/bin/codex',
    codexVersion: async () => '0.162.0',
    prepare: vi.fn((_input: HostSelectionInputs) => ({
      path: '/selected/descriptor.json',
      sha256: 'a'.repeat(64),
    })),
    ...overrides,
  });

  beforeEach(() => {
    root = mkdtempSync(join(os.tmpdir(), 'host-selection-'));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it('checks foreground currentness after discovery and before the existing prepare writes', async () => {
    stage();
    let current = true;
    const prepare = vi.fn(() => ({ path: '/TEST/descriptor', sha256: 'a'.repeat(64) }));
    const assertCurrent = vi.fn(() => {
      if (!current) throw new Error('TEST original foreground changed');
    });
    const result = await resolveDefaultHostSelection(
      input({
        resolveClaude: async () => {
          current = false;
          return '/TEST/claude';
        },
        prepare,
        assertCurrent,
      })
    );
    expect(result).toEqual({ selected: null, reason: 'selection-failed' });
    expect(assertCurrent).toHaveBeenCalledTimes(1);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('selects a qualified V2-only Host with the verified support instance', async () => {
    stage();
    const embedded = {
      version: '2.1.4',
      directory: join(root, 'TEST-support'),
      manifestSha256: 'a'.repeat(64),
      platform: 'darwin',
      arch: 'arm64',
    } as const;
    const capture = vi
      .spyOn(OpenCodeV2SupportInstaller.prototype, 'captureInstalled')
      .mockResolvedValue(embedded);
    vi.spyOn(OpenCodeV2SupportInstaller.prototype, 'captureExecutor').mockResolvedValue(
      '/support/bun'
    );
    const prepare = vi.fn(() => ({ path: '/p', sha256: 'b'.repeat(64) }));
    expect(
      await resolveDefaultHostSelection(
        input({
          resolveClaude: async () => null,
          resolveCodex: async () => null,
          resolveOpenCode: async () => ({ path: '/native/opencode', version: '2.1.4' }),
          prepare,
        })
      )
    ).toEqual({ selected: { path: '/p', sha256: 'b'.repeat(64) } });
    expect(capture).toHaveBeenCalledExactlyOnceWith('2.1.4', '2.1.4');
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        opencodePath: '/support/bun',
        opencodeProtocolRevision: '2.1.4',
        opencodeV2: { ...embedded, externalDirectory: 'deny' },
      })
    );
  });

  const stageLocalOpenCode = () => {
    const platform = process.platform as 'darwin' | 'linux' | 'win32';
    const arch = process.arch as 'arm64' | 'x64';
    stage({ platform, arch });
    const nodePath = join(
      root,
      'resources',
      'legacy-agent-host',
      'node',
      'v24.21.0',
      `${platform}-${arch}`,
      platform === 'win32' ? 'node.exe' : 'node'
    );
    const selectedNode =
      process.env.AGENT_BACKEND_TEST_NODE ??
      (process.versions.node.startsWith('24.')
        ? process.execPath
        : join(
            process.cwd(),
            'resources',
            'legacy-agent-host',
            'node',
            `v${lock.nodeVersion}`,
            `${platform}-${arch}`,
            platform === 'win32' ? 'node.exe' : 'node'
          ));
    unlinkSync(nodePath);
    copyFileSync(selectedNode, nodePath);
    const homeDir = join(root, 'TEST-home');
    mkdirSync(homeDir);
    vi.spyOn(os, 'homedir').mockReturnValue(homeDir);
    vi.stubEnv('XDG_CONFIG_HOME', join(homeDir, '.config'));
    vi.stubEnv('XDG_DATA_HOME', join(homeDir, '.local', 'share'));
    vi.stubEnv('XDG_STATE_HOME', join(homeDir, '.local', 'state'));
    vi.stubEnv('XDG_CACHE_HOME', join(homeDir, '.cache'));
    vi.stubEnv('CLAUDE_MULTIMODEL_DATA_HOME', join(homeDir, 'managed'));
    const retainedBinary = join(root, 'native', 'opencode');
    mkdirSync(join(root, 'native'), { recursive: true });
    writeFileSync(retainedBinary, 'TEST-retained-opencode');

    return {
      homeDir,
      retainedBinary,
      selection: input({
        platform,
        arch,
        resolveClaude: async () => null,
        resolveCodex: async () => null,
        resolveOpenCode: async () => ({ path: retainedBinary, version: '1.19.4' }),
        prepare: undefined,
      }),
    };
  };

  const retainedSelection = (selection: DefaultHostSelectionInput) =>
    loadPreviousHostSelection(join(selection.userDataPath, 'agent-backend', 'host'))!;
  const nativeManagement = (selection: ReturnType<typeof retainedSelection>) =>
    selection.descriptor.management!.find(
      (row) => row.runtimeId === 'opencode' && !row.accountScoped
    )!;
  const prepareLocalSelection = async (selection: DefaultHostSelectionInput) => {
    const result = await resolveDefaultHostSelection(selection);
    expect(result.selected, JSON.stringify(result)).not.toBeNull();
    return retainedSelection(selection);
  };
  const writeJson = (path: string, value: unknown) => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
  };
  const retainLegacyNativeSelection = (selection: DefaultHostSelectionInput) => {
    const captured = retainedSelection(selection);
    const descriptor = {
      ...captured.descriptor,
      management: captured.descriptor.management!.map((row) => {
        if (row.runtimeId !== 'opencode' || row.accountScoped) return row;
        const original = { ...row };
        delete original.preferences;
        return original;
      }),
    };
    const hostRoot = join(selection.userDataPath, 'agent-backend', 'host');
    writeCurrentHostSelection(
      hostRoot,
      writeImmutableHostSnapshot(hostRoot, 'descriptor', JSON.stringify(descriptor))
    );
    return retainedSelection(selection);
  };

  it.each([false, true])(
    'native preferences retain the actual app overlay with saved credentials=%s',
    async (connected) => {
      const { selection, homeDir } = stageLocalOpenCode();
      const nativeRoot = join(homeDir, '.local', 'share', 'opencode');
      const configPath = join(homeDir, '.config', 'opencode', 'opencode.json');
      const authPath = join(nativeRoot, 'auth.json');
      const foreignPreferences = join(nativeRoot, 'global-runtime-preferences.json');
      const globalRoot = join(homeDir, 'managed', 'opencode');
      const globalPath = join(globalRoot, 'global-runtime-preferences.json');
      const saved = {
        schemaVersion: 2,
        defaultModelId: 'TEST-provider/saved',
        updatedAt: null,
        modelLimitOverrides: {
          'TEST-provider/saved': { contextTokens: 8192, outputTokens: 1024, updatedAt: null },
        },
        custom: 'TEST-preserved-app-overlay',
      };
      writeJson(configPath, {
        model: 'TEST-provider/native',
        provider: { 'TEST-provider': { options: { baseURL: 'https://TEST-native.invalid/v1' } } },
      });
      if (connected)
        writeJson(authPath, { 'TEST-provider': { type: 'api', key: 'TEST-native-key' } });
      writeJson(foreignPreferences, { schemaVersion: 2, defaultModelId: 'TEST-provider/foreign' });
      writeJson(globalPath, saved);
      const paths = [configPath, foreignPreferences, globalPath, ...(connected ? [authPath] : [])];
      const bytes = paths.map((path) => readFileSync(path));
      const captured = await prepareLocalSelection(selection);
      const row = nativeManagement(captured);
      expect(row.hasSavedConnections).toBe(connected);
      expect(row.preferences).toEqual({ projectRoot: null, globalRoot: realpathSync(globalRoot) });
      const preferences = await captureManagedProviderRuntimePreferences(row.preferences!, () => {
        captured.assertCurrent();
        return true;
      });
      expect(preferences).toEqual({
        defaultModelId: saved.defaultModelId,
        modelLimitOverrides: { 'TEST-provider/saved': { contextTokens: 8192, outputTokens: 1024 } },
      });
      expect(paths.map((path) => readFileSync(path))).toEqual(bytes);
      const restarted = await prepareLocalSelection(selection);
      expect(restarted.selection).toEqual(captured.selection);
      expect(nativeManagement(restarted)).toEqual(row);
      expect(paths.map((path) => readFileSync(path))).toEqual(bytes);
    }
  );

  it('adds only the first native preference binding to a legacy descriptor without rewriting originals', async () => {
    const { selection, homeDir } = stageLocalOpenCode();
    await prepareLocalSelection(selection);
    const original = retainLegacyNativeSelection(selection);
    const before = [original.selection.path, original.profileSelection.path].map((path) =>
      readFileSync(path)
    );
    const originalRow = nativeManagement(original);
    expect(originalRow).not.toHaveProperty('preferences');
    const upgraded = await prepareLocalSelection(selection);
    expect(nativeManagement(upgraded)).toEqual({
      ...originalRow,
      preferences: {
        projectRoot: null,
        globalRoot: realpathSync(join(homeDir, 'managed', 'opencode')),
      },
    });
    expect(upgraded.profileSelection).toEqual(original.profileSelection);
    expect(upgraded.selection).not.toEqual(original.selection);
    expect(
      [original.selection.path, original.profileSelection.path].map((path) => readFileSync(path))
    ).toEqual(before);
    expect(() => original.assertCurrent()).not.toThrow();
    expect((await prepareLocalSelection(selection)).selection).toEqual(upgraded.selection);
  });

  it.each(['missing', 'blocked'] as const)(
    'does not add a native preference owner when current discovery is %s',
    async (state) => {
      const { selection, homeDir, retainedBinary } = stageLocalOpenCode();
      await prepareLocalSelection(selection);
      const original = retainLegacyNativeSelection(selection);
      const row = nativeManagement(original);
      const before = [original.selection.path, original.profileSelection.path].map((path) =>
        readFileSync(path)
      );
      let current = selection;
      if (state === 'missing') {
        rmSync(retainedBinary);
        const claude = join(root, 'TEST-claude');
        writeFileSync(claude, 'TEST-other-provider-not-executed');
        current = {
          ...selection,
          resolveOpenCode: async () => null,
          resolveClaude: async () => claude,
        };
      } else {
        vi.stubEnv('XDG_DATA_HOME', join(homeDir, 'TEST-changed-native-root'));
      }
      const result = await resolveDefaultHostSelection(current);
      expect(result.selected, JSON.stringify(result)).not.toBeNull();
      expect(result.selected?.accountSettingsChanged).toContainEqual(
        expect.objectContaining({ profileId: row.profileId, blocked: true })
      );
      expect(nativeManagement(retainedSelection(selection))).not.toHaveProperty('preferences');
      expect(
        [original.selection.path, original.profileSelection.path].map((path) => readFileSync(path))
      ).toEqual(before);
      expect(() => original.assertCurrent()).not.toThrow();
    }
  );

  it.each([false, true])(
    'never rebinds an existing native preference root during restart, V2 repair=%s',
    async (repair) => {
      const { selection, homeDir, retainedBinary } = stageLocalOpenCode();
      const support = (marker: 'a' | 'b') => {
        const directory = join(root, 'TEST-support-' + marker);
        mkdirSync(directory);
        return {
          version: '2.1.4' as const,
          directory: realpathSync(directory),
          manifestSha256: marker.repeat(64),
          platform: process.platform as 'darwin' | 'linux' | 'win32',
          arch: process.arch as 'arm64' | 'x64',
        };
      };
      // Repair keeps the independently captured executor stable. The native CLI
      // still selects generation; preference ownership must survive graph replacement.
      if (repair) {
        const executor = join(root, 'TEST-qualified-v2-executor');
        writeFileSync(executor, 'TEST qualified Bun fixture', { mode: 0o755 });
        vi.spyOn(OpenCodeV2SupportInstaller.prototype, 'captureExecutor').mockResolvedValue(
          realpathSync(executor)
        );
      }
      const initialSupport = repair ? support('a') : undefined;
      const capture = initialSupport
        ? vi
            .spyOn(OpenCodeV2SupportInstaller.prototype, 'captureInstalled')
            .mockResolvedValue(initialSupport)
        : undefined;
      const current = repair
        ? {
            ...selection,
            resolveOpenCode: async () => ({ path: retainedBinary, version: '2.1.4' }),
          }
        : selection;
      const original = await prepareLocalSelection(current);
      const originalRow = nativeManagement(original);
      const originalSeed = original.profile.management!.find(
        (row) => row.profileId === originalRow.profileId
      )!;
      const before = [original.selection.path, original.profileSelection.path].map((path) =>
        readFileSync(path)
      );
      const otherRoot = join(homeDir, 'TEST-other-app-root');
      vi.stubEnv('CLAUDE_MULTIMODEL_DATA_HOME', otherRoot);
      writeJson(join(otherRoot, 'opencode', 'global-runtime-preferences.json'), {
        schemaVersion: 2,
        defaultModelId: 'TEST-provider/other',
      });
      const repairedSupport = repair ? support('b') : undefined;
      if (repairedSupport) capture!.mockResolvedValue(repairedSupport);
      const retained = await prepareLocalSelection(current);
      const retainedRow = nativeManagement(retained);
      expect(retainedRow.preferences).toEqual(originalRow.preferences);
      expect(retainedRow.configRevision).toBe(originalRow.configRevision);
      expect(retainedRow.owner).toEqual(originalRow.owner);
      if (repairedSupport) {
        const seed = retained.profile.management!.find(
          (row) => row.profileId === retainedRow.profileId
        )!;
        expect(seed).toMatchObject({
          nativeGeneration: 'v2',
          profileId: originalSeed.profileId,
          configRevision: originalSeed.configRevision,
          embedded: {
            directory: repairedSupport.directory,
            manifestSha256: repairedSupport.manifestSha256,
          },
        });
      } else {
        expect(retained.selection).toEqual(original.selection);
      }
      expect(
        [original.selection.path, original.profileSelection.path].map((path) => readFileSync(path))
      ).toEqual(before);
      expect(() => original.assertCurrent()).not.toThrow();
    }
  );

  it.each(['1.18.35', '1.19.6', '1.19.6-canary'])(
    'retains the captured OpenCode account when discovery returns %s at a different path',
    async (version) => {
      const { selection, retainedBinary } = stageLocalOpenCode();
      const first = await resolveDefaultHostSelection(selection);
      expect(first.selected, JSON.stringify(first)).not.toBeNull();
      const hostRoot = join(selection.userDataPath, 'agent-backend', 'host');
      const captured = loadPreviousHostSelection(hostRoot)!;
      const originalProfile = readFileSync(captured.profileSelection.path);
      const originalDescriptor = readFileSync(captured.selection.path);
      const discoveredBinary = join(root, 'native', 'new-opencode');
      writeFileSync(discoveredBinary, 'TEST-newly-discovered-opencode');

      const second = await resolveDefaultHostSelection({
        ...selection,
        resolveOpenCode: async () => ({ path: discoveredBinary, version }),
      });

      expect(second).toEqual(first);
      const restored = loadPreviousHostSelection(hostRoot)!;
      expect(
        restored.profile.runtime?.providerTemplates?.find((row) => row.provider === 'opencode')
      ).toMatchObject({
        executable: { path: realpathSync(retainedBinary) },
        protocolRevision: '1.19.4',
      });
      expect(readFileSync(captured.profileSelection.path)).toEqual(originalProfile);
      expect(readFileSync(captured.selection.path)).toEqual(originalDescriptor);
      expect(restored.profileSelection).toEqual(captured.profileSelection);
    }
  );

  it.each(['changed', 'missing', 'malformed'] as const)(
    'preserves managed account originals while observing a %s current catalog',
    async (catalogState) => {
      const { selection, homeDir } = stageLocalOpenCode();
      const writeJson = (path: string, value: unknown) => {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
      };
      const authPath = join(homeDir, 'managed', 'opencode', 'auth.json');
      const preferencesPath = join(
        homeDir,
        'managed',
        'opencode',
        'global-runtime-preferences.json'
      );
      const catalogPath = join(homeDir, '.cache', 'opencode', 'models.json');
      const catalog = (api: string) => ({
        kimi: { npm: '@ai-sdk/openai-compatible', api, models: { 'kimi-for-coding': {} } },
      });
      writeJson(authPath, { kimi: { type: 'api', key: 'TEST-managed-account' } });
      writeJson(preferencesPath, { defaultModelId: 'kimi/kimi-for-coding' });
      writeJson(catalogPath, catalog('https://route-a.example.test/v1'));
      const credentialBytes = readFileSync(authPath);
      const preferencesBytes = readFileSync(preferencesPath);
      const first = await resolveDefaultHostSelection(selection);
      expect(first.selected, JSON.stringify(first)).not.toBeNull();
      const hostRoot = join(selection.userDataPath, 'agent-backend', 'host');
      const captured = loadPreviousHostSelection(hostRoot)!;
      const profileBytes = readFileSync(captured.profileSelection.path);
      const descriptorBytes = readFileSync(captured.selection.path);
      const managed = captured.profile.management!.find(
        (row) => row.provider === 'opencode' && row.credentialSource === 'app-managed'
      )!;

      if (catalogState === 'changed')
        writeJson(catalogPath, catalog('https://route-b.example.test/v1'));
      else if (catalogState === 'missing') rmSync(catalogPath);
      else writeFileSync(catalogPath, '{TEST-invalid-json');
      const second = await resolveDefaultHostSelection(selection);

      expect(second.selected, JSON.stringify(second)).not.toBeNull();
      expect(second.selected?.accountSettingsChanged).toEqual(
        catalogState === 'changed'
          ? [{ profileId: managed.profileId, reason: 'provider-route', blocked: true }]
          : undefined
      );
      const restored = loadPreviousHostSelection(hostRoot)!;
      expect(restored.profileSelection).toEqual(captured.profileSelection);
      expect(
        restored.profile.management!.find((row) => row.profileId === managed.profileId)
      ).toEqual(managed);
      expect(readFileSync(captured.profileSelection.path)).toEqual(profileBytes);
      expect(readFileSync(captured.selection.path)).toEqual(descriptorBytes);
      expect(readFileSync(authPath)).toEqual(credentialBytes);
      expect(readFileSync(preferencesPath)).toEqual(preferencesBytes);
    }
  );

  it('holds for missing V2 support when no other provider is usable', async () => {
    stage();
    vi.spyOn(OpenCodeV2SupportInstaller.prototype, 'captureInstalled').mockRejectedValue(
      new Error('support corrupt')
    );
    const prepare = vi.fn();
    expect(
      await resolveDefaultHostSelection(
        input({
          resolveClaude: async () => null,
          resolveCodex: async () => null,
          resolveOpenCode: async () => ({ path: '/native/opencode', version: '2.1.4' }),
          prepare,
        })
      )
    ).toEqual({ selected: null, reason: 'opencode-support-missing' });
    expect(prepare).not.toHaveBeenCalled();
  });

  it.each(['claude', 'codex'] as const)(
    'keeps healthy %s available when optional V2 support is missing',
    async (provider) => {
      stage();
      vi.spyOn(OpenCodeV2SupportInstaller.prototype, 'captureInstalled').mockRejectedValue(
        new Error('support corrupt')
      );
      const prepare = vi.fn((_input: HostSelectionInputs) => ({
        path: '/p',
        sha256: 'b'.repeat(64),
      }));
      expect(
        await resolveDefaultHostSelection(
          input({
            resolveClaude: async () => (provider === 'claude' ? '/bin/claude' : null),
            resolveCodex: async () => (provider === 'codex' ? '/bin/codex' : null),
            resolveOpenCode: async () => ({ path: '/native/opencode', version: '2.1.4' }),
            prepare,
          })
        )
      ).toEqual({ selected: { path: '/p', sha256: 'b'.repeat(64) } });
      expect(prepare.mock.lastCall![0]).not.toHaveProperty('opencodePath');
      expect(prepare.mock.lastCall![0]).toHaveProperty(`${provider}Path`, `/bin/${provider}`);
    }
  );

  it('finds the staged Node and Host closure in the packaged resources layout', async () => {
    const resources = join(root, 'Resources');
    const nodeFolder = join(resources, 'legacy-agent-host', 'node', 'v24.21.0', 'darwin-arm64');
    const entryFolder = join(resources, 'legacy-agent-host', 'host', 'packages', '0000', 'dist');
    mkdirSync(nodeFolder, { recursive: true });
    mkdirSync(entryFolder, { recursive: true });
    writeFileSync(join(nodeFolder, 'node'), '');
    writeFileSync(join(entryFolder, 'cli.js'), '');
    const prepare = vi.fn((_input: HostSelectionInputs) => ({
      path: '/p',
      sha256: 'c'.repeat(64),
    }));
    const result = await resolveDefaultHostSelection(
      input({ appRoot: resources, packaged: true, prepare })
    );
    expect(result).toEqual({ selected: { path: '/p', sha256: 'c'.repeat(64) } });
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        nodePath: join(nodeFolder, 'node'),
        hostEntryPath: join(entryFolder, 'cli.js'),
      })
    );
  });

  it('reports unavailable Host when the packaged app ships Node but not the Host closure', async () => {
    const resources = join(root, 'Resources');
    const nodeFolder = join(resources, 'legacy-agent-host', 'node', 'v24.21.0', 'darwin-arm64');
    mkdirSync(nodeFolder, { recursive: true });
    writeFileSync(join(nodeFolder, 'node'), '');
    await expect(
      resolveDefaultHostSelection(input({ appRoot: resources, packaged: true }))
    ).resolves.toEqual({ selected: null, reason: 'host-entry-missing' });
  });

  it('keeps unsupported V1 out and never blocks the Host when OpenCode is absent', async () => {
    stage();
    const prepare = vi.fn((_input: HostSelectionInputs) => ({
      path: '/p',
      sha256: 'b'.repeat(64),
    }));
    await resolveDefaultHostSelection(
      input({
        prepare,
        resolveOpenCode: async () => ({ path: '/bin/opencode', version: '1.19.5' }),
      })
    );
    expect(prepare).toHaveBeenLastCalledWith(
      expect.objectContaining({ opencodePath: '/bin/opencode', opencodeProtocolRevision: '1.19.5' })
    );
    await resolveDefaultHostSelection(
      input({
        prepare,
        resolveOpenCode: async () => ({ path: '/bin/opencode', version: '1.19.6-canary' }),
      })
    );
    expect(prepare.mock.lastCall![0]).not.toHaveProperty('opencodePath');
    const failed = await resolveDefaultHostSelection(
      input({
        prepare,
        resolveOpenCode: async () => {
          throw new Error('no opencode');
        },
      })
    );
    expect(failed).toEqual({ selected: { path: '/p', sha256: 'b'.repeat(64) } });
  });

  it.each(['1.16.0', '1.99.12'])(
    'retains the measured compatible V1 version %s',
    async (version) => {
      stage();
      const selected = input({ resolveOpenCode: async () => ({ path: '/bin/opencode', version }) });
      await resolveDefaultHostSelection(selected);
      expect(selected.prepare).toHaveBeenCalledWith(
        expect.objectContaining({
          opencodePath: '/bin/opencode',
          opencodeProtocolRevision: version,
        })
      );
    }
  );

  it.each(['1.15.9', '1.19.5-rc.1', '2.1.4', '3.0.0', 'v1.19.5', '1.19.5+build.1'])(
    'does not relabel an unqualified or noncanonical OpenCode version %s',
    async (version) => {
      stage();
      const prepare = vi.fn((_input: HostSelectionInputs) => ({
        path: '/p',
        sha256: 'b'.repeat(64),
      }));
      await resolveDefaultHostSelection(
        input({ prepare, resolveOpenCode: async () => ({ path: '/bin/opencode', version }) })
      );
      expect(prepare.mock.lastCall![0]).not.toHaveProperty('opencodePath');
    }
  );

  it.each([undefined, '', '1.15.9', '1.19.5-rc.1'])(
    'rejects a direct selection without a measured supported V1 version (%s) before I/O',
    (version) => {
      expect(() =>
        prepareHostSelection({
          userDataPath: root,
          nodePath: '/TEST-never-opened/node',
          hostEntryPath: '/TEST-never-opened/host',
          claudePath: '/TEST-never-opened/claude',
          opencodePath: '/TEST-never-opened/opencode',
          ...(version === undefined ? {} : { opencodeProtocolRevision: version }),
        })
      ).toThrow('A measured supported OpenCode V1 version is required');
    }
  );

  it('rejects direct OpenCode V2 without verified support before I/O', () => {
    expect(() =>
      prepareHostSelection({
        userDataPath: root,
        nodePath: '/TEST-never-opened/node',
        hostEntryPath: '/TEST-never-opened/host',
        opencodePath: '/TEST-never-opened/opencode',
        opencodeProtocolRevision: '2.1.4',
      })
    ).toThrow('OpenCode V2 requires its verified support delivery');
  });

  it('selects the Host from the staged Node, the built entry and the resolved CLIs', async () => {
    stage();
    const prepare = vi.fn((_input: HostSelectionInputs) => ({
      path: '/p',
      sha256: 'b'.repeat(64),
    }));
    const result = await resolveDefaultHostSelection(input({ prepare }));
    expect(result).toEqual({ selected: { path: '/p', sha256: 'b'.repeat(64) } });
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        claudePath: '/bin/claude',
        codexPath: '/bin/codex',
        codexProtocolRevision: '0.162.0',
      })
    );
  });

  it.each([
    ['node', { node: false }, 'node-missing'],
    ['entry', { entry: false }, 'host-entry-missing'],
  ] as const)('reports unavailable Host when the %s is missing', async (_name, staged, reason) => {
    stage(staged);
    const prepare = vi.fn();
    expect(await resolveDefaultHostSelection(input({ prepare }))).toEqual({
      selected: null,
      reason,
    });
    expect(prepare).not.toHaveBeenCalled();
  });

  it('reports explicit opt-out and failed Host preparation', async () => {
    stage();
    expect(
      await resolveDefaultHostSelection(input({ env: { AGENT_TEAMS_BACKEND: 'legacy' } }))
    ).toEqual({ selected: null, reason: 'disabled' });
    expect(
      await resolveDefaultHostSelection(
        input({
          prepare: () => {
            throw new Error('EACCES');
          },
        })
      )
    ).toEqual({ selected: null, reason: 'selection-failed' });
  });

  it.each(['codex', 'opencode'] as const)(
    'selects the Host when only %s is available without a Claude path',
    async (provider) => {
      stage();
      const selected = { path: '/p', sha256: 'b'.repeat(64) };
      const prepare = vi.fn((_input: HostSelectionInputs) => selected);
      const result = await resolveDefaultHostSelection(
        input({
          resolveClaude: async () => {
            throw new Error('Claude missing');
          },
          resolveCodex: async () => (provider === 'codex' ? '/bin/codex' : null),
          resolveOpenCode: async () =>
            provider === 'opencode' ? { path: '/bin/opencode', version: '1.19.4' } : null,
          prepare,
        })
      );
      expect(result).toEqual({ selected });
      expect(prepare.mock.lastCall![0]).not.toHaveProperty('claudePath');
      expect(prepare.mock.lastCall![0]).toHaveProperty(
        provider === 'codex' ? 'codexPath' : 'opencodePath',
        `/bin/${provider}`
      );
    }
  );

  it('reports unavailable Host when no supported provider is available', async () => {
    stage();
    const prepare = vi.fn();
    const result = await resolveDefaultHostSelection(
      input({
        resolveClaude: async () => null,
        codexVersion: async () => '0.99.0',
        resolveOpenCode: async () => ({ path: '/bin/opencode', version: '1.19.6-canary' }),
        prepare,
      })
    );
    expect(result).toEqual({ selected: null, reason: 'providers-unavailable' });
    expect(prepare).not.toHaveBeenCalled();
  });

  it('leaves Codex out of the Host when its version is not one the profile supports', async () => {
    stage();
    const prepare = vi.fn((_input: HostSelectionInputs) => ({
      path: '/p',
      sha256: 'c'.repeat(64),
    }));
    await resolveDefaultHostSelection(input({ prepare, codexVersion: async () => '0.99.0' }));
    expect(prepare.mock.calls[0]?.[0]).not.toHaveProperty('codexPath');
  });

  it.each(['during live read', 'before locked prepare'] as const)(
    'discards a first Codex default when the account alias changes %s',
    async (timing) => {
      const { selection } = stageLocalOpenCode();
      const accountA = join(root, 'TEST-codex-account-A');
      const accountB = join(root, 'TEST-codex-account-B');
      const alias = join(root, 'TEST-codex-account-alias');
      mkdirSync(accountA);
      mkdirSync(accountB);
      const linkType = process.platform === 'win32' ? 'junction' : 'dir';
      symlinkSync(accountA, alias, linkType);
      vi.stubEnv('CODEX_HOME', alias);
      const modelA = 'TEST-live-account-A';
      writeFileSync(join(accountA, 'TEST-catalog-default.txt'), modelA);
      const binary = join(root, 'native', 'codex');
      writeFileSync(binary, 'TEST-codex');
      const entered = Promise.withResolvers<void>();
      const released = Promise.withResolvers<void>();
      let observedHome: string | undefined;
      const readCodexDefaultModel = vi.fn(async ({ env }: { env: Record<string, string> }) => {
        observedHome = realpathSync(env.CODEX_HOME);
        const model = readFileSync(join(observedHome, 'TEST-catalog-default.txt'), 'utf8');
        entered.resolve();
        await released.promise;
        return model;
      });
      const retarget = () => {
        unlinkSync(alias);
        symlinkSync(accountB, alias, linkType);
      };
      const assertCurrent = vi.fn(() => {
        if (timing === 'before locked prepare') retarget();
      });
      const codexSelection: DefaultHostSelectionInput = {
        ...selection,
        resolveOpenCode: async () => null,
        resolveCodex: async () => binary,
        codexVersion: async () => '0.162.0',
        readCodexDefaultModel,
        assertCurrent,
      };
      const pending = resolveDefaultHostSelection(codexSelection);
      await entered.promise;
      if (timing === 'during live read') retarget();
      released.resolve();
      expect((await pending).selected).not.toBeNull();
      const template = retainedSelection(codexSelection).profile.runtime?.providerTemplates?.find(
        (row) => row.provider === 'codex'
      );
      expect(template?.environment.CODEX_HOME).toBe(realpathSync(accountB));
      expect(template?.model).toBe(staticCodexDefaultLaunchModel());
      expect(template?.model).not.toBe(modelA);
      expect(observedHome).toBe(realpathSync(accountA));
      expect(readCodexDefaultModel).toHaveBeenCalledTimes(1);
      expect(assertCurrent).toHaveBeenCalledTimes(1);
    }
  );

  it.each([false, true])(
    'first Codex lookup uses private network values only while the original remains current (lost=%s)',
    async (lost) => {
      const { selection } = stageLocalOpenCode();
      const codexHome = join(root, 'TEST-network-codex-home');
      mkdirSync(codexHome);
      vi.stubEnv('CODEX_HOME', codexHome);
      const binary = join(root, 'native', 'codex');
      writeFileSync(binary, 'TEST-codex');
      let current = true,
        checks = 0;
      const captureRuntimeTransport: NonNullable<
        DefaultHostSelectionInput['captureRuntimeTransport']
      > = () => ({
        material: {
          version: 1,
          platform:
            process.platform === 'win32'
              ? 'win32'
              : process.platform === 'darwin'
                ? 'darwin'
                : 'linux',
          environment: {
            HTTPS_PROXY: 'http://TEST-user:TEST-default-private@127.0.0.1:9',
            HTTP_PROXY: '',
            SSL_CERT_FILE: join(root, 'TEST-private-ca.pem'),
          },
        },
        assertCurrent() {
          checks++;
          if (!current) throw new Error('TEST original transport changed');
        },
      });
      const readCodexDefaultModel = vi.fn(async ({ env }: { env: Record<string, string> }) => {
        expect(env).toMatchObject({
          CODEX_HOME: realpathSync(codexHome),
          HTTP_PROXY: '',
          HTTPS_PROXY: 'http://TEST-user:TEST-default-private@127.0.0.1:9',
          SSL_CERT_FILE: join(root, 'TEST-private-ca.pem'),
        });
        expect(env).not.toHaveProperty('TEST_UNRELATED');
        if (lost) current = false;
        return 'TEST-private-live-default';
      });
      const result = await resolveDefaultHostSelection({
        ...selection,
        resolveOpenCode: async () => null,
        resolveCodex: async () => binary,
        codexVersion: async () => '0.162.0',
        readCodexDefaultModel,
        captureRuntimeTransport,
      });
      expect(result.selected).not.toBeNull();
      expect(readCodexDefaultModel).toHaveBeenCalledTimes(1);
      expect(checks).toBeGreaterThanOrEqual(2);
      const saved = loadPreviousHostSelection(
        join(selection.userDataPath, 'agent-backend', 'host')
      )!;
      expect(
        saved.profile.runtime?.providerTemplates?.find((row) => row.provider === 'codex')?.model
      ).toBe(lost ? staticCodexDefaultLaunchModel() : 'TEST-private-live-default');
      expect(JSON.stringify(saved.profile)).not.toContain('TEST-default-private');
      expect(JSON.stringify(saved.profile)).not.toContain('TEST-private-ca.pem');
    }
  );

  it('captures the Codex account live default only once and never over the configured model', async () => {
    const { selection } = stageLocalOpenCode();
    const codexHome = join(root, 'TEST-codex-home');
    mkdirSync(codexHome);
    vi.stubEnv('CODEX_HOME', codexHome);
    const binary = join(root, 'native', 'codex');
    writeFileSync(binary, 'TEST-codex');
    const readCodexDefaultModel = vi.fn(async () => 'TEST-live-default');
    const codexSelection: DefaultHostSelectionInput = {
      ...selection,
      resolveOpenCode: async () => null,
      resolveCodex: async () => binary,
      codexVersion: async () => '0.162.0',
      readCodexDefaultModel,
    };
    const templateModel = (userDataPath: string) =>
      (
        loadPreviousHostSelection(join(userDataPath, 'agent-backend', 'host'))!.profile.runtime
          ?.providerTemplates as { provider: string; model?: string }[] | undefined
      )?.find((row) => row.provider === 'codex')?.model;

    expect((await resolveDefaultHostSelection(codexSelection)).selected).not.toBeNull();
    expect(readCodexDefaultModel).toHaveBeenCalledWith({
      binaryPath: binary,
      env: expect.objectContaining({ CODEX_HOME: realpathSync(codexHome) }),
    });
    expect(templateModel(codexSelection.userDataPath)).toBe('TEST-live-default');

    // The captured template keeps its model, so a restart does not start Codex again.
    readCodexDefaultModel.mockClear();
    expect((await resolveDefaultHostSelection(codexSelection)).selected).not.toBeNull();
    expect(readCodexDefaultModel).not.toHaveBeenCalled();

    // The user's own Codex config wins without a live read.
    writeFileSync(join(codexHome, 'config.toml'), 'model = "TEST-configured"\n');
    const configured = { ...codexSelection, userDataPath: join(root, 'TEST-configured-user-data') };
    expect((await resolveDefaultHostSelection(configured)).selected).not.toBeNull();
    expect(readCodexDefaultModel).not.toHaveBeenCalled();
    expect(templateModel(configured.userDataPath)).toBe('TEST-configured');
  });
});
