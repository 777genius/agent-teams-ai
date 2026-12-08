// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { toOpenCodeGatewayProviderId } from '@features/gateway-provider/main';
import { OpenCodeLocalProviderConnector } from '@features/runtime-provider-management/main';
import { createHostOpenCodeGatewayConnector } from '@main/composition/createHostOpenCodeGatewayConnector';
import { hostOpenCodeArtifactPaths } from '@main/composition/hostOpenCodeArtifactPaths';
import { openCodeHostEnvironment } from '@main/composition/prepareHostSelection';
import { afterEach, expect, it, vi } from 'vitest';

import { captureOpenCodeConfigurationSource } from '../../../packages/legacy-agent-host/dist/adapters/providers/OpenCodeConfigurationSource.js';
import { captureOpenCodeReadinessOrigin } from '../../../packages/legacy-agent-host/dist/adapters/providers/OpenCodeReadinessOrigin.js';
import { withOpenCodeSelectedProvider } from '../../../packages/legacy-agent-host/dist/composition/withOpenCodeSelectedProvider.js';
import {
  captureLocalModelReadinessOrigin,
  captureRequestReadinessBudget,
} from '../../../src/features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';

import type { RuntimeLocalProviderConfigureInput } from '@features/runtime-provider-management/contracts';

interface ArtifactConfig {
  provider: Record<string, { options: { apiKey: string; baseURL: string } }>;
  model?: string;
  small_model?: string;
  plugin?: string[];
}

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-host-gateway-artifacts-')));
  roots.push(root);
  const userHome = join(root, 'user-home');
  const userData = join(root, 'user-data');
  const canonicalConfigPath = join(userHome, '.config', 'opencode', 'opencode.json');
  await mkdir(dirname(canonicalConfigPath), { recursive: true });
  const ordinary = {
    model: 'ordinary/TEST-model',
    plugin: ['TEST-user-plugin'],
    provider: { ordinary: { options: { baseURL: 'https://ordinary.example/v1' } } },
  };
  await writeFile(canonicalConfigPath, JSON.stringify(ordinary));
  const fetchImpl = vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify({ data: [{ id: 'TEST-model' }] }))
  );
  const canonical = new OpenCodeLocalProviderConnector({
    homePath: userHome,
    environment: { HOME: userHome, XDG_CONFIG_HOME: join(userHome, '.config') },
    fetchImpl,
  });
  const host = createHostOpenCodeGatewayConnector(userData, fetchImpl);
  const privateConfigPath = join(host.configHome, 'opencode', 'opencode.json');
  const environment = openCodeHostEnvironment({
    home: userHome,
    tmp: root,
    path: '/TEST/bin',
    providerIds: ['ordinary'],
    providers: ordinary.provider,
    configHome: hostOpenCodeArtifactPaths(userData).configHome,
    npmCache: join(root, 'npm-cache'),
  });
  const target = (memberName: string) => ({
    teamName: 'TEST-team',
    memberName,
    gatewayUsageRef: `TEST-source-${memberName}`,
  });
  const input = (memberName: string): RuntimeLocalProviderConfigureInput => ({
    runtimeId: 'opencode',
    scope: 'global',
    presetId: 'custom',
    providerId: toOpenCodeGatewayProviderId(target(memberName)),
    baseUrl: 'https://gateway.example/v1',
    apiKey: `TEST-only-key-${memberName}`,
    defaultModelId: 'TEST-model',
    modelIds: ['TEST-model'],
    setAsDefault: false,
    setAsSmallModel: false,
  });
  const configure = async (memberName: string) => {
    await canonical.configureGatewayProvider(input(memberName), target(memberName));
    return host.connector.configureGatewayProvider(input(memberName), target(memberName));
  };
  return {
    root,
    userHome,
    userData,
    ordinary,
    canonicalConfigPath,
    privateConfigPath,
    canonical,
    host,
    environment,
    target,
    input,
    configure,
    fetchImpl,
  };
}

const config = async (path: string): Promise<ArtifactConfig> =>
  JSON.parse(await readFile(path, 'utf8'));
const credentialPath = (reference: string): string => {
  expect(reference.startsWith('{file:')).toBe(true);
  expect(reference.endsWith('}')).toBe(true);
  return reference.slice('{file:'.length, -1);
};
const hash = (value: string | Uint8Array): string =>
  createHash('sha256').update(value).digest('hex');

it('creates the private config directory lazily before the first ownership check', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-host-gateway-fresh-')));
  roots.push(root);
  const expected = hostOpenCodeArtifactPaths(root).configHome;
  const host = createHostOpenCodeGatewayConnector(root);
  await expect(stat(expected)).rejects.toMatchObject({ code: 'ENOENT' });

  expect(host.configHome).toBe(expected);
  expect(await realpath(expected)).toBe(expected);
  const directory = await stat(expected);
  expect(directory.isDirectory()).toBe(true);
  if (process.platform !== 'win32') expect(directory.mode & 0o777).toBe(0o700);
});

it('joins canonical Main policy and private native config to the same exact recipient keys', async () => {
  const f = await fixture();
  const configured = await Promise.all(['team-lead', 'alice'].map(f.configure));
  const canonical = await config(f.canonicalConfigPath);
  const generated = await config(f.privateConfigPath);
  expect(f.environment.HOME).toBe(f.userHome);
  expect(f.environment.XDG_CONFIG_HOME).toBe(f.host.configHome);
  expect(canonical.model).toBe(f.ordinary.model);
  expect(canonical.plugin).toEqual(f.ordinary.plugin);
  expect(canonical.provider.ordinary).toEqual(f.ordinary.provider.ordinary);
  expect(generated.model).toBeUndefined();
  expect(generated.small_model).toBeUndefined();
  expect(generated.plugin).toBeUndefined();
  expect(Object.keys(generated.provider).sort()).toEqual(
    configured.map((row) => row.providerId).sort()
  );

  const origin = await captureLocalModelReadinessOrigin({
    kind: 'team',
    owner: {
      ownerId: 'TEST-owner',
      revision: 'TEST-revision',
      protocolVersion: 1,
      profileId: 'TEST-profile',
      buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64),
      hostEntrySha256: 'b'.repeat(64),
      storageRoot: f.root,
    },
    contextId: 'TEST-context',
    commandId: 'TEST-preparation',
    selection: { workspace: f.root, model: configured[0].modelRoute },
    workspaces: [f.root],
    targets: configured.map(({ providerId }) => ({ workspace: f.root, providerId })),
    home: f.userHome,
    environment: { HOME: f.userHome, XDG_CONFIG_HOME: join(f.userHome, '.config') },
    budget: captureRequestReadinessBudget(15_000),
    current() {},
    readApprovals: async () => {
      throw new Error('Public synthetic target needs no private approval');
    },
  });
  const recipientHashes: string[] = [];
  for (const [index, memberName] of ['team-lead', 'alice'].entries()) {
    const route = configured[index];
    const environment = withOpenCodeSelectedProvider(f.environment, route.providerId);
    const native = captureOpenCodeConfigurationSource({ cwd: f.root, environment });
    const nativeProvider = (native.read().provider as ArtifactConfig['provider'])[route.providerId];
    expect(nativeProvider).toEqual(generated.provider[route.providerId]);
    const policy = captureOpenCodeReadinessOrigin(
      origin,
      { cwd: f.root },
      route.providerId,
      () => true
    );
    expect(policy.policy).toMatchObject({
      providerId: route.providerId,
      hasConfiguredApiKey: true,
    });
    expect(policy.invalid).toBe(false);
    expect(policy.isCurrent()).toBe(true);
    const canonicalKey = credentialPath(canonical.provider[route.providerId].options.apiKey);
    const privateKey = credentialPath(generated.provider[route.providerId].options.apiKey);
    expect(privateKey).not.toBe(canonicalKey);
    const expectedHash = hash(f.input(memberName).apiKey!);
    expect(hash(await readFile(canonicalKey))).toBe(expectedHash);
    expect(hash(await readFile(privateKey))).toBe(expectedHash);
    recipientHashes.push(expectedHash);
    expect(await readFile(f.privateConfigPath, 'utf8')).not.toContain(f.input(memberName).apiKey!);
    if (process.platform !== 'win32') expect((await stat(privateKey)).mode & 0o777).toBe(0o600);
  }
  expect(new Set(recipientHashes).size).toBe(2);
});

it('reuses the same private artifacts on restart and retires only the addressed recipient', async () => {
  const f = await fixture();
  const lead = await f.configure('team-lead');
  const member = await f.configure('alice');
  const before = await config(f.privateConfigPath);
  const restarted = createHostOpenCodeGatewayConnector(f.userData, f.fetchImpl);
  expect(restarted.configHome).toBe(f.host.configHome);
  await restarted.connector.configureGatewayProvider(f.input('team-lead'), f.target('team-lead'));
  expect(await config(f.privateConfigPath)).toEqual(before);
  expect(
    await restarted.connector.retireGatewayProvider({
      ...f.target('alice'),
      providerId: member.providerId,
    })
  ).toEqual({ retired: true });
  const remaining = await config(f.privateConfigPath);
  expect(remaining.provider[lead.providerId]).toEqual(before.provider[lead.providerId]);
  expect(remaining.provider[member.providerId]).toBeUndefined();
  await expect(
    readFile(credentialPath(before.provider[member.providerId].options.apiKey))
  ).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await config(f.canonicalConfigPath)).provider[member.providerId]).toBeDefined();
  expect(
    await f.canonical.retireGatewayProvider({ ...f.target('alice'), providerId: member.providerId })
  ).toEqual({ retired: true });
  expect((await config(f.canonicalConfigPath)).provider[member.providerId]).toBeUndefined();
  expect((await config(f.canonicalConfigPath)).provider.ordinary).toEqual(
    f.ordinary.provider.ordinary
  );
});
