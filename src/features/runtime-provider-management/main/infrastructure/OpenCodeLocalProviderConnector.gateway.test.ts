import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { parse } from 'jsonc-parser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OpenCodeLocalProviderConnector } from './OpenCodeLocalProviderConnector';

import type { RuntimeLocalProviderConfigureInput } from '../../contracts';

interface TestConfig {
  model?: string;
  small_model?: string;
  customRoute?: string;
  provider: Record<
    string,
    { options: { apiKey: string; baseURL?: string }; models?: Record<string, unknown> }
  >;
}

const target = { teamName: 'sandbox', memberName: 'builder', gatewayUsageRef: 'source-1' };
const providerId = (ref = target.gatewayUsageRef): string =>
  `gateway-sandbox-builder-${createHash('sha256')
    .update(JSON.stringify([target.teamName, target.memberName, ref]))
    .digest('hex')
    .slice(0, 12)}`;
const input = (ref = target.gatewayUsageRef): RuntimeLocalProviderConfigureInput => ({
  runtimeId: 'opencode',
  scope: 'global',
  presetId: 'custom',
  providerId: providerId(ref),
  baseUrl: 'https://gateway.example/v1',
  apiKey: 'test-gateway-secret',
  defaultModelId: 'test-model',
  modelIds: ['test-model'],
  setAsDefault: false,
  setAsSmallModel: false,
});

describe('OpenCode gateway artifact ownership and retirement', () => {
  let home: string;
  let configPath: string;
  let connector: OpenCodeLocalProviderConnector;
  const fetchImpl = vi.fn<typeof fetch>();
  const approvalStore = { approve: vi.fn(), isApproved: vi.fn().mockResolvedValue(false) };

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'TEST-gateway-artifacts-'));
    configPath = path.join(home, '.config', 'opencode', 'opencode.json');
    fetchImpl
      .mockReset()
      .mockImplementation(
        async () => new Response(JSON.stringify({ data: [{ id: 'test-model' }] }))
      );
    approvalStore.approve.mockReset().mockResolvedValue(undefined);
    connector = new OpenCodeLocalProviderConnector({
      homePath: home,
      environment: {},
      fetchImpl,
      privateNetworkApprovalStore: approvalStore,
    });
    await fs.mkdir(path.dirname(configPath), { recursive: true });
    await fs.writeFile(
      configPath,
      '{\n // preserve user config\n "model":"other/large", "small_model":"other/small", "provider":{"other":{"models":{"large":{}}}}\n}\n'
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(home, { recursive: true, force: true });
  });

  const readConfig = async (): Promise<TestConfig> => parse(await fs.readFile(configPath, 'utf8'));
  const credentialPath = (reference: string): string => reference.slice('{file:'.length, -1);

  it('serializes private config read-modify-write across independent Desktop owners', async () => {
    const peer = new OpenCodeLocalProviderConnector({
      homePath: home,
      environment: {},
      fetchImpl,
      privateNetworkApprovalStore: approvalStore,
    });
    const [first, second] = await Promise.all([
      connector.configureGatewayProvider(input(), target),
      peer.configureGatewayProvider(input('source-2'), {
        ...target,
        gatewayUsageRef: 'source-2',
      }),
    ]);
    const config = await readConfig();
    expect(config.provider[first.providerId]).toBeDefined();
    expect(config.provider[second.providerId]).toBeDefined();
    expect(config.provider[first.providerId].options.apiKey).not.toBe(
      config.provider[second.providerId].options.apiKey
    );
    expect(
      await fs.readFile(credentialPath(config.provider[first.providerId].options.apiKey), 'utf8')
    ).toBe('test-gateway-secret');
    expect(
      await fs.readFile(credentialPath(config.provider[second.providerId].options.apiKey), 'utf8')
    ).toBe('test-gateway-secret');
  });

  const createLegacyArtifact = async () => {
    await connector.configureGatewayProvider(input(), target);
    const reference = (await readConfig()).provider[providerId()].options.apiKey;
    const directory = path.dirname(credentialPath(reference));
    const markerPath = path.join(
      directory,
      (await fs.readdir(directory)).find((name) => name.endsWith('.owner.json'))!
    );
    const marker = JSON.parse(await fs.readFile(markerPath, 'utf8'));
    const legacyDigest = createHash('sha256')
      .update(JSON.stringify([input().baseUrl, input().apiKey]))
      .digest('hex');
    expect(marker.inputFingerprintKdf).toMatchObject({ version: 1 });
    expect(marker.inputDigest).not.toBe(legacyDigest);
    marker.inputDigest = legacyDigest;
    delete marker.inputFingerprintKdf;
    await fs.writeFile(markerPath, `${JSON.stringify(marker)}\n`);
    return { markerPath, reference, marker };
  };

  it('reuses an unchanged legacy artifact after restart without migrating its original proof', async () => {
    const { markerPath, reference, marker } = await createLegacyArtifact();
    const retainedConfig = await fs.readFile(configPath, 'utf8');
    const retainedMarker = await fs.readFile(markerPath, 'utf8');
    const retainedCredential = await fs.readFile(credentialPath(reference), 'utf8');
    const restarted = new OpenCodeLocalProviderConnector({
      homePath: home,
      environment: {},
      fetchImpl,
    });
    await expect(restarted.configureGatewayProvider(input(), target)).resolves.toEqual({
      providerId: providerId(),
      modelRoute: `${providerId()}/test-model`,
    });
    expect(await fs.readFile(configPath, 'utf8')).toBe(retainedConfig);
    expect(await fs.readFile(markerPath, 'utf8')).toBe(retainedMarker);
    expect(await fs.readFile(credentialPath(reference), 'utf8')).toBe(retainedCredential);

    fetchImpl.mockImplementation(
      async () => new Response(JSON.stringify({ data: [{ id: 'next-model' }] }))
    );
    await restarted.configureGatewayProvider(
      { ...input(), defaultModelId: 'next-model', modelIds: ['next-model'] },
      target
    );
    const updated = JSON.parse(await fs.readFile(markerPath, 'utf8'));
    expect(updated.inputDigest).toBe(marker.inputDigest);
    expect(updated.inputFingerprintKdf).toBeUndefined();
    expect((await readConfig()).provider[providerId()].models).toEqual({
      'test-model': {},
      'next-model': {},
    });
    expect(await fs.readFile(credentialPath(reference), 'utf8')).toBe(retainedCredential);
  });

  it.each(['key', 'endpoint', 'proof', 'owner', 'config'] as const)(
    'refuses legacy artifact reuse after its %s changes without rewriting files',
    async (changed) => {
      const { markerPath, reference, marker } = await createLegacyArtifact();
      const request = input();
      if (changed === 'key') request.apiKey = 'TEST-synthetic-changed-key';
      if (changed === 'endpoint') request.baseUrl = 'https://changed.example/v1';
      if (changed === 'proof' || changed === 'owner') {
        if (changed === 'proof') marker.inputDigest = '0'.repeat(64);
        else marker.gatewayUsageRef = 'TEST-different-owner';
        await fs.writeFile(markerPath, `${JSON.stringify(marker)}\n`);
      }
      if (changed === 'config') {
        const config = await readConfig();
        config.provider[providerId()].options.baseURL = 'https://changed.example/v1';
        await fs.writeFile(configPath, `${JSON.stringify(config)}\n`);
      }
      const retainedConfig = await fs.readFile(configPath, 'utf8');
      const retainedMarker = await fs.readFile(markerPath, 'utf8');
      const retainedCredential = await fs.readFile(credentialPath(reference), 'utf8');
      await expect(connector.configureGatewayProvider(request, target)).rejects.toMatchObject({
        code: 'config-conflict',
      });
      expect(await fs.readFile(configPath, 'utf8')).toBe(retainedConfig);
      expect(await fs.readFile(markerPath, 'utf8')).toBe(retainedMarker);
      expect(await fs.readFile(credentialPath(reference), 'utf8')).toBe(retainedCredential);
    }
  );

  it.each([null, false, { version: 2, salt: '0'.repeat(32) }])(
    'refuses a present invalid KDF descriptor %j instead of downgrading to legacy',
    async (descriptor) => {
      const { markerPath, reference, marker } = await createLegacyArtifact();
      marker.inputFingerprintKdf = descriptor;
      await fs.writeFile(markerPath, `${JSON.stringify(marker)}\n`);
      const retainedConfig = await fs.readFile(configPath, 'utf8');
      const retainedMarker = await fs.readFile(markerPath, 'utf8');
      const retainedCredential = await fs.readFile(credentialPath(reference), 'utf8');
      await expect(connector.configureGatewayProvider(input(), target)).rejects.toMatchObject({
        code: 'write-failed',
      });
      expect(await fs.readFile(configPath, 'utf8')).toBe(retainedConfig);
      expect(await fs.readFile(markerPath, 'utf8')).toBe(retainedMarker);
      expect(await fs.readFile(credentialPath(reference), 'utf8')).toBe(retainedCredential);
    }
  );

  it('keeps immutable source artifacts, private credentials and user defaults across concurrent writes', async () => {
    const [first, second] = await Promise.all([
      connector.configureGatewayProvider(input(), target),
      connector.configureGatewayProvider(input('source-2'), {
        ...target,
        gatewayUsageRef: 'source-2',
      }),
    ]);
    expect(first.modelRoute).toBe(`${providerId()}/test-model`);
    expect(second.providerId).toBe(providerId('source-2'));
    const config = await readConfig();
    expect(config.model).toBe('other/large');
    expect(config.small_model).toBe('other/small');
    expect(config.provider.other).toEqual({ models: { large: {} } });
    const firstReference = config.provider[first.providerId].options.apiKey;
    expect(await fs.readFile(credentialPath(firstReference), 'utf8')).toBe('test-gateway-secret');
    expect(await fs.readFile(configPath, 'utf8')).not.toContain('test-gateway-secret');
    expect(await fs.readFile(configPath, 'utf8')).toContain('// preserve user config');
    await connector.configureGatewayProvider(input(), target);
    expect((await readConfig()).provider[first.providerId].options.apiKey).toBe(firstReference);
    await expect(
      connector.configureGatewayProvider({ ...input(), apiKey: 'changed-key' }, target)
    ).rejects.toMatchObject({ code: 'config-conflict' });
  });

  const replayStates =
    process.platform === 'win32'
      ? (['changed', 'missing'] as const)
      : (['changed', 'missing', 'symlink'] as const);
  it.each(replayStates)(
    'refuses immutable source replay when its owned credential is %s',
    async (state) => {
      await connector.configureGatewayProvider(input(), target);
      const original = await fs.readFile(configPath, 'utf8');
      const stored = credentialPath((await readConfig()).provider[providerId()].options.apiKey);
      if (state === 'changed') {
        await fs.writeFile(stored, 'xest-gateway-secret');
      } else {
        await fs.unlink(stored);
        if (state === 'symlink') {
          const foreign = path.join(home, 'TEST-foreign-key');
          await fs.writeFile(foreign, 'test-gateway-secret');
          await fs.symlink(foreign, stored);
        }
      }
      await expect(connector.configureGatewayProvider(input(), target)).rejects.toMatchObject({
        code: 'config-conflict',
      });
      expect(await fs.readFile(configPath, 'utf8')).toBe(original);
    }
  );

  it('adds a new model route without changing the credential or deleting a live old route', async () => {
    await connector.configureGatewayProvider(input(), target);
    const reference = (await readConfig()).provider[providerId()].options.apiKey;
    fetchImpl.mockImplementation(
      async () => new Response(JSON.stringify({ data: [{ id: 'next-model' }] }))
    );
    const result = await connector.configureGatewayProvider(
      { ...input(), defaultModelId: 'next-model', modelIds: ['next-model'] },
      target
    );
    expect(result.modelRoute).toBe(`${providerId()}/next-model`);
    const provider = (await readConfig()).provider[providerId()];
    expect(provider.options.apiKey).toBe(reference);
    expect(provider.models).toEqual({ 'test-model': {}, 'next-model': {} });
    expect(await connector.retireGatewayProvider({ ...target, providerId: providerId() })).toEqual({
      retired: true,
    });
  });

  it('leaves the pinned config untouched when existing routes are prepared again', async () => {
    const source = (ref: string) => ({ ...target, gatewayUsageRef: ref });
    await connector.configureGatewayProvider(input(), target);
    await connector.configureGatewayProvider(input('source-2'), source('source-2'));
    // A Launch model check pins this physical identity and these exact bytes.
    const observe = async () => {
      const stat = await fs.lstat(configPath, { bigint: true });
      const identity = [stat.dev, stat.ino, stat.mode, stat.uid, stat.size, stat.mtimeNs];
      return [...identity, stat.ctimeNs, stat.nlink, await fs.readFile(configPath, 'utf8')];
    };
    const pinned = await observe();
    await connector.configureGatewayProvider(input(), target);
    await connector.configureGatewayProvider(input('source-2'), source('source-2'));
    expect(await observe()).toEqual(pinned);
    await connector.configureGatewayProvider(input('source-3'), source('source-3'));
    expect(await observe()).not.toEqual(pinned);
  });

  it('retire deletes only owned entry and credential and remains idempotent after restart', async () => {
    await connector.configureGatewayProvider(input(), target);
    const reference = (await readConfig()).provider[providerId()].options.apiKey;
    const retired = await connector.retireGatewayProvider({ ...target, providerId: providerId() });
    expect(retired).toEqual({ retired: true });
    expect((await readConfig()).provider[providerId()]).toBeUndefined();
    await expect(fs.stat(credentialPath(reference))).rejects.toMatchObject({ code: 'ENOENT' });
    const restarted = new OpenCodeLocalProviderConnector({
      homePath: home,
      environment: {},
      fetchImpl,
    });
    expect(await restarted.retireGatewayProvider({ ...target, providerId: providerId() })).toEqual({
      retired: true,
    });
    expect((await readConfig()).provider.other).toBeDefined();
  });

  it.each(['model', 'small_model', 'customRoute'] as const)(
    'holds artifacts referenced from %s and preserves foreign credential aliases',
    async (field) => {
      await connector.configureGatewayProvider(input(), target);
      const config = await readConfig();
      const reference = config.provider[providerId()].options.apiKey;
      config[field] = `${providerId()}/test-model`;
      await fs.writeFile(configPath, JSON.stringify(config));
      expect(
        await connector.retireGatewayProvider({ ...target, providerId: providerId() })
      ).toEqual({ retired: false });
      delete config[field];
      config.provider.other.options = {
        apiKey: `{file:~/.config/opencode/agent-teams-credentials/${path.basename(credentialPath(reference))}}`,
      };
      await fs.writeFile(configPath, JSON.stringify(config));
      expect(
        await connector.retireGatewayProvider({ ...target, providerId: providerId() })
      ).toEqual({ retired: false });
      expect(await fs.readFile(credentialPath(reference), 'utf8')).toBe('test-gateway-secret');
    }
  );

  it('rejects foreign entries and mismatched ownership without changing files', async () => {
    const config = await readConfig();
    config.provider[providerId()] = {
      options: { baseURL: 'https://foreign.example/v1', apiKey: 'foreign-key' },
    };
    await fs.writeFile(configPath, JSON.stringify(config));
    const before = await fs.readFile(configPath, 'utf8');
    await expect(connector.configureGatewayProvider(input(), target)).rejects.toMatchObject({
      code: 'config-conflict',
    });
    expect(await connector.retireGatewayProvider({ ...target, providerId: providerId() })).toEqual({
      retired: false,
    });
    expect(await fs.readFile(configPath, 'utf8')).toBe(before);
    await expect(
      connector.configureGatewayProvider(input(), { ...target, gatewayUsageRef: 'wrong-source' })
    ).rejects.toMatchObject({ code: 'config-conflict' });
  });

  it('keeps modified provider entries and does not let the ordinary editor mutate a gateway source', async () => {
    await connector.configureGatewayProvider(input(), target);
    const edited = await connector.configureLocalProvider({ ...input(), apiKey: 'replacement' });
    expect(edited.error?.code).toBe('config-conflict');
    const config = await readConfig();
    config.provider[providerId()].options.baseURL = 'https://foreign.example/v1';
    await fs.writeFile(configPath, JSON.stringify(config));
    expect(await connector.retireGatewayProvider({ ...target, providerId: providerId() })).toEqual({
      retired: false,
    });
  });

  it('resumes partial retirement after a credential unlink fails', async () => {
    await connector.configureGatewayProvider(input(), target);
    const reference = (await readConfig()).provider[providerId()].options.apiKey;
    const unlink = vi.spyOn(fs, 'unlink');
    unlink.mockRejectedValueOnce(Object.assign(new Error('test failure'), { code: 'EACCES' }));
    await expect(
      connector.retireGatewayProvider({ ...target, providerId: providerId() })
    ).rejects.toMatchObject({ code: 'EACCES' });
    expect((await readConfig()).provider[providerId()]).toBeUndefined();
    expect(await fs.stat(credentialPath(reference))).toBeDefined();
    unlink.mockRestore();
    expect(await connector.retireGatewayProvider({ ...target, providerId: providerId() })).toEqual({
      retired: true,
    });
  });

  it.skipIf(process.platform === 'win32')(
    'does not unlink a symlink credential or accept a foreign ownership marker',
    async () => {
      await connector.configureGatewayProvider(input(), target);
      const reference = (await readConfig()).provider[providerId()].options.apiKey;
      const credential = credentialPath(reference);
      const directory = path.dirname(credential);
      const markerPath = path.join(
        directory,
        (await fs.readdir(directory)).find((name) => name.endsWith('.owner.json'))!
      );
      const marker = JSON.parse(await fs.readFile(markerPath, 'utf8'));
      await fs.writeFile(
        markerPath,
        JSON.stringify({ ...marker, gatewayUsageRef: 'foreign-source' })
      );
      expect(
        await connector.retireGatewayProvider({ ...target, providerId: providerId() })
      ).toEqual({
        retired: false,
      });
      await fs.writeFile(markerPath, JSON.stringify(marker));
      const foreignCredential = path.join(home, 'foreign.key');
      await fs.writeFile(foreignCredential, 'foreign-secret');
      await fs.unlink(credential);
      await fs.symlink(foreignCredential, credential);
      expect(
        await connector.retireGatewayProvider({ ...target, providerId: providerId() })
      ).toEqual({
        retired: false,
      });
      expect(await fs.readFile(foreignCredential, 'utf8')).toBe('foreign-secret');
      expect((await fs.lstat(credential)).isSymbolicLink()).toBe(true);
    }
  );

  it('requires saved private-network approval and persists approval for a permitted profile', async () => {
    await expect(
      connector.configureGatewayProvider(
        { ...input(), baseUrl: 'https://192.168.10.10/v1' },
        target
      )
    ).rejects.toMatchObject({ code: 'invalid-input' });
    expect(fetchImpl).not.toHaveBeenCalled();
    await connector.configureGatewayProvider(
      { ...input(), baseUrl: 'https://192.168.10.10/v1', allowPrivateNetwork: true },
      target
    );
    expect(approvalStore.approve).toHaveBeenCalledWith({
      configPath: await fs.realpath(configPath),
      providerId: providerId(),
      baseUrl: 'https://192.168.10.10/v1',
    });
  });
});
