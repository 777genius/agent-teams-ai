import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { parse } from 'jsonc-parser';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  assertWindowsTestFileAcl,
  protectWindowsTestDirectory,
} from '../../../../../scripts/e2e/opencode-native-test-auth';
import { RUNTIME_LOCAL_PROVIDER_PRESETS } from '../../core/domain';

import {
  buildDeferredProviderListEntry,
  commitProviderConfigWithCredential,
  createProviderApiKeyReference,
  resolveConfiguredProviderPreset,
  writeProviderApiKeyReference,
} from './OpenCodeLocalProviderSupport';
import { writePrivateWindowsCredentialStaging } from './writePrivateWindowsCredentialStaging';

interface ProviderConfig {
  provider: Record<string, { options: { apiKey: string } }>;
}

const CREDENTIAL_REFERENCE_PREFIX = '{file:~/.config/opencode/agent-teams-credentials/';
const WINDOWS_CREDENTIAL_WRITER_WARMUP_TIMEOUT_MS = 60_000;

describe('OpenCodeLocalProviderSupport', () => {
  let tempDir: string;
  let configPath: string;

  // Every Windows credential write starts Windows PowerShell 5.1. Its first start on a
  // fresh runner pays a one-time .NET load and scan cost (2s on one CI run, over 15s on
  // another), which otherwise lands in the budget of whichever credential test runs first.
  beforeAll(async () => {
    if (process.platform !== 'win32') return;
    const warmupDir = await fs.mkdtemp(path.join(os.tmpdir(), 'opencode-provider-warmup-'));
    try {
      // A failed warm-up is not a result; the credential tests below report real failures.
      await writePrivateWindowsCredentialStaging(
        path.join(warmupDir, 'TEST-warmup-credential'),
        'TEST-warmup'
      ).catch(() => undefined);
    } finally {
      await fs.rm(warmupDir, { recursive: true, force: true });
    }
  }, WINDOWS_CREDENTIAL_WRITER_WARMUP_TIMEOUT_MS);

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'opencode-provider-support-'));
    const projectPath = path.join(tempDir, 'project');
    await fs.mkdir(projectPath);
    configPath = path.join(projectPath, 'opencode.jsonc');
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('resolves built-in remote and local provider presets cleanly', () => {
    expect(
      resolveConfiguredProviderPreset('opendesign-go', 'https://amr-link.open-design.ai/v1')?.id
    ).toBe('opendesign-go');
    expect(resolveConfiguredProviderPreset('remote-compatible', 'https://example.com/v1')?.id).toBe(
      'custom'
    );
    expect(resolveConfiguredProviderPreset('ollama', 'http://127.0.0.1:11434/v1')?.id).toBe(
      'ollama'
    );
    expect(resolveConfiguredProviderPreset('ollama', 'https://example.com/v1')?.id).toBe('custom');
    expect(
      resolveConfiguredProviderPreset('opendesign-go', 'https://amr-link.open-design.ai/v1/')?.id
    ).toBe('opendesign-go');
    expect(
      resolveConfiguredProviderPreset('opendesign-go', 'https://amr-link.open-design.ai:8443/v1')
        ?.id
    ).toBe('custom');
    expect(
      resolveConfiguredProviderPreset('opendesign-go', 'https://amr-link.open-design.ai/custom')?.id
    ).toBe('custom');
    expect(resolveConfiguredProviderPreset('opendesign-go', 'https://proxy.example/v1')?.id).toBe(
      'custom'
    );
    expect(resolveConfiguredProviderPreset('opendesign-go', 'http://localhost:8080/v1')?.id).toBe(
      'custom'
    );
  });

  it('does not identify endpoints with query or fragment delimiters as the remote preset', () => {
    const endpoint = 'https://amr-link.open-design.ai/v1';
    for (const suffix of ['?', '#', '/?', '/#', '?x=1', '#fragment', '?#', '%3F', '%23']) {
      expect(resolveConfiguredProviderPreset('opendesign-go', endpoint + suffix)?.id).toBe(
        'custom'
      );
    }
  });

  it('preserves small-model and private-network state in deferred entries', () => {
    const preset = RUNTIME_LOCAL_PROVIDER_PRESETS.find((candidate) => candidate.id === 'custom');
    if (!preset) throw new Error('Expected the custom provider preset');

    expect(
      buildDeferredProviderListEntry({
        preset,
        providerId: 'remote-compatible',
        baseUrl: 'https://example.com/v1',
        hasConfiguredApiKey: true,
        configuredModelIds: ['large-model', 'small-model'],
        configuredDefaultModelId: 'large-model',
        smallModelId: 'small-model',
        isDefault: true,
        privateNetworkApproved: true,
      })
    ).toMatchObject({
      defaultModelId: 'large-model',
      smallModelId: 'small-model',
      privateNetworkApproved: true,
    });
  });

  it('carries a configured reasoning effort through and stays complete without one', () => {
    const preset = RUNTIME_LOCAL_PROVIDER_PRESETS.find((candidate) => candidate.id === 'custom');
    if (!preset) throw new Error('Expected the custom provider preset');
    const configured = {
      preset,
      providerId: 'remote-compatible',
      baseUrl: 'https://example.com/v1',
      hasConfiguredApiKey: true,
      configuredModelIds: ['large-model'],
      configuredDefaultModelId: 'large-model',
      isDefault: true,
    };

    expect(
      buildDeferredProviderListEntry({
        ...configured,
        configuredModelReasoningEffort: { 'large-model': 'high' },
      })?.configuredModelReasoningEffort
    ).toEqual({ 'large-model': 'high' });
    // The field is optional: a snapshot without one still yields a full entry.
    const withoutReasoningEffort = buildDeferredProviderListEntry(configured);
    expect(withoutReasoningEffort?.configuredModelReasoningEffort).toBeUndefined();
    expect(withoutReasoningEffort).toMatchObject({
      defaultModelId: 'large-model',
      state: 'available',
      liveModels: [{ id: 'large-model', displayName: 'large-model' }],
    });
  });

  it('removes a rotated credential only when its filename proves provider and config ownership', async () => {
    const previousReference = createProviderApiKeyReference({
      configPath,
      providerId: 'owned-provider',
    });
    await stageCredential(previousReference, 'previous-secret');

    await rotateCredential({
      providerId: 'owned-provider',
      previousReference,
    });

    await expect(
      fs.readFile(resolveCredentialPath(previousReference), 'utf8')
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('commits a credential reference that resolves when native HOME is different', async () => {
    const reference = createProviderApiKeyReference({
      configPath,
      providerId: 'owned-provider',
    });
    const nativeHome = path.join(tempDir, 'managed-native-home');
    await fs.mkdir(nativeHome);
    await commitProviderConfigWithCredential({
      homePath: tempDir,
      configPath,
      providerId: 'owned-provider',
      apiKey: 'TEST-only-secret',
      apiKeyReference: reference,
      previousApiKeyReference: null,
      contents: `// Preserve JSONC\n${JSON.stringify({
        provider: { 'owned-provider': { options: { apiKey: reference } } },
      })}\n`,
      mode: 0o600,
    });

    const contents = await fs.readFile(configPath, 'utf8');
    const config = parse(contents) as ProviderConfig;
    const committed = config.provider['owned-provider'].options.apiKey;
    const credentialPath = committed.slice('{file:'.length, -1);
    expect(path.isAbsolute(credentialPath)).toBe(true);
    expect(path.resolve(nativeHome, credentialPath)).toBe(credentialPath);
    expect(await fs.readFile(credentialPath, 'utf8')).toBe('TEST-only-secret');
    expect(contents).toContain('// Preserve JSONC');
    expect(contents).not.toContain('TEST-only-secret');
  });

  it.skipIf(process.platform !== 'win32')(
    'preserves private Windows leaf access through actual credential commit, rotation and fresh file reads',
    async () => {
      const home = await fs.realpath(
        await fs.mkdtemp(path.join(tempDir, 'TEST-provider-credential-leaf-acl-'))
      );
      await protectWindowsTestDirectory(home);
      const project = path.join(home, 'project');
      await fs.mkdir(project);
      const ownedConfig = path.join(project, 'opencode.jsonc');
      let previousReference: string | null = null;
      let previousFile: string | undefined;
      for (const [stage, apiKey] of [
        ['initial', 'TEST-initial-main-acl-key'],
        ['rotated', 'TEST-rotated-main-acl-key'],
      ] as const) {
        const reference = createProviderApiKeyReference({
          configPath: ownedConfig,
          providerId: 'TEST-provider',
        });
        await commitProviderConfigWithCredential({
          homePath: home,
          configPath: ownedConfig,
          providerId: 'TEST-provider',
          apiKey,
          apiKeyReference: reference,
          previousApiKeyReference: previousReference,
          contents: JSON.stringify({
            provider: { 'TEST-provider': { options: { apiKey: reference } } },
          }),
          mode: 0o600,
        });
        const contents = await fs.readFile(ownedConfig, 'utf8');
        const committed = (parse(contents) as ProviderConfig).provider['TEST-provider'].options
          .apiKey;
        const file = committed.slice('{file:'.length, -1);
        expect(path.isAbsolute(file)).toBe(true);
        expect(contents).not.toContain(apiKey);
        const reader = await fs.open(file, 'r');
        try {
          expect(await reader.readFile('utf8')).toBe(apiKey);
        } finally {
          await reader.close();
        }
        console.info(
          'TEST Windows credential leaf',
          JSON.stringify({ stage, ...(await assertWindowsTestFileAcl(file)) })
        );
        if (previousFile)
          await expect(fs.stat(previousFile)).rejects.toMatchObject({ code: 'ENOENT' });
        previousReference = committed;
        previousFile = file;
      }
    },
    60_000
  );

  it('removes an owned absolute credential during rotation', async () => {
    const reference = createProviderApiKeyReference({
      configPath,
      providerId: 'owned-provider',
    });
    await stageCredential(reference, 'previous-secret');
    const credentialPath = await fs.realpath(resolveCredentialPath(reference));

    await rotateCredential({
      providerId: 'owned-provider',
      previousReference: `{file:${credentialPath}}`,
    });

    await expect(fs.readFile(credentialPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('preserves a foreign absolute path even when its basename matches an owned credential', async () => {
    const reference = createProviderApiKeyReference({
      configPath,
      providerId: 'owned-provider',
    });
    await stageCredential(reference, 'owned-secret');
    const credentialPath = await fs.realpath(resolveCredentialPath(reference));
    const foreignDirectory = path.join(tempDir, 'foreign-credentials');
    await fs.mkdir(foreignDirectory);
    const foreignPath = path.join(foreignDirectory, path.basename(credentialPath));
    await fs.writeFile(foreignPath, 'foreign-secret');

    await rotateCredential({
      providerId: 'owned-provider',
      previousReference: `{file:${foreignPath}}`,
    });

    expect(await fs.readFile(foreignPath, 'utf8')).toBe('foreign-secret');
    expect(await fs.readFile(credentialPath, 'utf8')).toBe('owned-secret');
  });

  it.each(['absolute', 'legacy'] as const)(
    'preserves a credential shared through the alternate alias when rotating a %s reference',
    async (previousAlias) => {
      const legacyReference = createProviderApiKeyReference({
        configPath,
        providerId: 'owned-provider',
      });
      await stageCredential(legacyReference, 'shared-secret');
      const credentialPath = await fs.realpath(resolveCredentialPath(legacyReference));
      const absoluteReference = `{file:${credentialPath}}`;
      const previousReference = previousAlias === 'absolute' ? absoluteReference : legacyReference;
      const sharedReference = previousAlias === 'absolute' ? legacyReference : absoluteReference;
      const nextReference = createProviderApiKeyReference({
        configPath,
        providerId: 'owned-provider',
      });
      await commitProviderConfigWithCredential({
        homePath: tempDir,
        configPath,
        providerId: 'owned-provider',
        apiKey: 'next-secret',
        apiKeyReference: nextReference,
        previousApiKeyReference: previousReference,
        contents: JSON.stringify({
          provider: {
            'owned-provider': { options: { apiKey: nextReference } },
            'shared-provider': { options: { apiKey: sharedReference } },
          },
        }),
        mode: 0o600,
      });

      expect(await fs.readFile(credentialPath, 'utf8')).toBe('shared-secret');
      const committed = parse(await fs.readFile(configPath, 'utf8')) as ProviderConfig;
      expect(committed.provider['shared-provider'].options.apiKey).toBe(sharedReference);
    }
  );

  it('preserves a shared absolute reference encoded with JSON escapes', async () => {
    const reference = createProviderApiKeyReference({
      configPath,
      providerId: 'owned-provider',
    });
    await stageCredential(reference, 'shared-secret');
    const credentialPath = await fs.realpath(resolveCredentialPath(reference));
    const previousReference = `{file:${credentialPath}}`;
    const nextReference = createProviderApiKeyReference({
      configPath,
      providerId: 'owned-provider',
    });
    const encodedReference = JSON.stringify(previousReference)
      .replaceAll('/', '\\u002f')
      .replaceAll('\\\\', '\\u005c');
    const contents = `// Shared reference remains authoritative\n{
      "provider": {
        "owned-provider": {"options": {"apiKey": ${JSON.stringify(nextReference)}}},
        "shared-provider": {"options": {"apiKey": ${encodedReference}}}
      }
    }`;
    expect(contents).not.toContain(previousReference);
    await commitProviderConfigWithCredential({
      homePath: tempDir,
      configPath,
      providerId: 'owned-provider',
      apiKey: 'next-secret',
      apiKeyReference: nextReference,
      previousApiKeyReference: previousReference,
      contents,
      mode: 0o600,
    });

    expect(await fs.readFile(credentialPath, 'utf8')).toBe('shared-secret');
    const committed = parse(await fs.readFile(configPath, 'utf8')) as ProviderConfig;
    expect(committed.provider['shared-provider'].options.apiKey).toBe(previousReference);
  });

  it.skipIf(process.platform === 'win32')(
    'preserves an owned filename replaced by a symlink',
    async () => {
      const reference = createProviderApiKeyReference({
        configPath,
        providerId: 'owned-provider',
      });
      await stageCredential(reference, 'outside-secret');
      const credentialPath = await fs.realpath(resolveCredentialPath(reference));
      const outsidePath = path.join(tempDir, 'outside.key');
      await fs.rename(credentialPath, outsidePath);
      await fs.symlink(outsidePath, credentialPath);

      await rotateCredential({
        providerId: 'owned-provider',
        previousReference: `{file:${credentialPath}}`,
      });

      expect((await fs.lstat(credentialPath)).isSymbolicLink()).toBe(true);
      expect(await fs.readFile(outsidePath, 'utf8')).toBe('outside-secret');
    }
  );

  it('preserves a managed credential owned by another provider', async () => {
    const previousReference = createProviderApiKeyReference({
      configPath,
      providerId: 'foreign-provider',
    });
    await stageCredential(previousReference, 'foreign-secret');

    await rotateCredential({
      providerId: 'owned-provider',
      previousReference,
    });

    await expect(fs.readFile(resolveCredentialPath(previousReference), 'utf8')).resolves.toBe(
      'foreign-secret'
    );
  });

  it('preserves a managed credential owned by another config scope', async () => {
    const previousReference = createProviderApiKeyReference({
      configPath: path.join(tempDir, 'other-project', 'opencode.jsonc'),
      providerId: 'owned-provider',
    });
    await stageCredential(previousReference, 'other-scope-secret');

    await rotateCredential({
      providerId: 'owned-provider',
      previousReference,
    });

    await expect(fs.readFile(resolveCredentialPath(previousReference), 'utf8')).resolves.toBe(
      'other-scope-secret'
    );
  });

  it('preserves an owned credential while the committed config still shares its reference', async () => {
    const previousReference = createProviderApiKeyReference({
      configPath,
      providerId: 'owned-provider',
    });
    await stageCredential(previousReference, 'shared-secret');
    const nextReference = createProviderApiKeyReference({
      configPath,
      providerId: 'owned-provider',
    });
    const contents = JSON.stringify({
      provider: {
        'owned-provider': { options: { apiKey: nextReference } },
        'shared-provider': { options: { apiKey: previousReference } },
      },
    });

    await commitProviderConfigWithCredential({
      homePath: tempDir,
      configPath,
      providerId: 'owned-provider',
      apiKey: 'next-secret',
      apiKeyReference: nextReference,
      previousApiKeyReference: previousReference,
      contents,
      mode: 0o600,
    });

    await expect(fs.readFile(resolveCredentialPath(previousReference), 'utf8')).resolves.toBe(
      'shared-secret'
    );
  });

  async function stageCredential(reference: string, apiKey: string): Promise<void> {
    await writeProviderApiKeyReference({
      homePath: tempDir,
      apiKeyReference: reference,
      apiKey,
    });
  }

  async function rotateCredential(input: {
    readonly providerId: string;
    readonly previousReference: string;
  }): Promise<void> {
    const nextReference = createProviderApiKeyReference({
      configPath,
      providerId: input.providerId,
    });
    await commitProviderConfigWithCredential({
      homePath: tempDir,
      configPath,
      providerId: input.providerId,
      apiKey: 'next-secret',
      apiKeyReference: nextReference,
      previousApiKeyReference: input.previousReference,
      contents: JSON.stringify({
        provider: {
          [input.providerId]: { options: { apiKey: nextReference } },
        },
      }),
      mode: 0o600,
    });
  }

  function resolveCredentialPath(reference: string): string {
    const filename = reference.slice(CREDENTIAL_REFERENCE_PREFIX.length, -1);
    return path.join(tempDir, '.config', 'opencode', 'agent-teams-credentials', filename);
  }
});
