import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { secretFingerprintKdfSchema } from '@agent-teams/legacy-agent-host/management/secret-fingerprint';
import {
  createGatewayProviderFeature,
  toOpenCodeGatewayProviderId,
} from '@features/gateway-provider/main';
import { OpenCodeLocalProviderConnector } from '@features/runtime-provider-management/main';
import { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';
import { resolveMemberGatewayRuntimeArgs } from '@main/services/team/provisioning/TeamProvisioningMemberGatewayRuntime';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createGatewayLaunchRuntime } from './createGatewayLaunchRuntime';

import type { RuntimeLocalProviderConfigureInput } from '@features/runtime-provider-management/contracts';

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (value: string) => Buffer.from(`TEST-sealed:${value}`),
    decryptString: (value: Buffer) => value.toString().slice('TEST-sealed:'.length),
  },
}));

it('migrates an ordinary legacy credential while retaining its exact OpenCode artifact across a cold restart', async () => {
  const root = await realpath(
    await mkdtemp(path.join(os.tmpdir(), 'TEST-gateway-legacy-recovery-'))
  );
  const pending: Promise<void>[] = [];
  try {
    const storePath = path.join(root, 'gateway.json');
    const runsPath = path.join(root, 'runs.json');
    const vaultPath = path.join(root, 'vault');
    const configPath = path.join(root, '.config', 'opencode', 'opencode.json');
    const member = { teamName: 'TEST-legacy-team', memberName: 'TEST-worker' };
    const apiKey = 'TEST-original-gateway-key';
    const model = 'TEST-model';
    const firstUsageDay = '2026-10-19';
    const originalAt = `${firstUsageDay}T12:00:00.000Z`;
    const apiKeys = new ApiKeyService(vaultPath);
    const jsonRecord = z.record(z.string(), z.unknown());
    const readRecord = async (filePath: string) =>
      jsonRecord.parse(JSON.parse(await readFile(filePath, 'utf8')));
    const readSources = async () =>
      z.array(jsonRecord).parse((await readRecord(storePath)).sources);
    const connectorOptions = {
      homePath: root,
      environment: {},
      fetchImpl: vi.fn<typeof fetch>(
        async () => new Response(JSON.stringify({ data: [{ id: model }] }))
      ),
    };
    const connector = new OpenCodeLocalProviderConnector(connectorOptions);
    const feature = createGatewayProviderFeature({
      storePath,
      apiKeys,
      onBindingsChanged: () => {
        // Same fire-and-forget wiring as app composition; retain settlement only for the test.
        const work = runtime.retireStoppedArtifacts();
        pending.push(work);
        void work.catch(() => undefined);
      },
    });
    const configurationOperation = async <T>(_team: string, action: () => Promise<T>) => action();
    const runtime = createGatewayLaunchRuntime({
      feature,
      connector,
      runsPath,
      configurationOperation,
    });
    const drainBindingsChanged = async () => {
      await Promise.all(pending.splice(0));
    };
    const profile = await feature.saveGatewayProfile({
      displayName: 'TEST legacy gateway',
      baseUrl: 'https://gateway.example',
    });
    const request = { ...member, profileId: profile.id, apiKey };
    const key = await apiKeys.save(
      {
        name: 'TEST retained gateway',
        envVarName: 'TEST_GATEWAY_KEY',
        value: apiKey,
        scope: 'user',
      },
      { requireSecureBackend: true }
    );
    // Historical on-disk formats only: current production writers never mint these fast fingerprints.
    const keyFingerprint = createHash('sha256').update(apiKey).digest('hex');
    const gatewayUsageRef = createHash('sha256')
      .update(`${profile.baseUrl}\n${keyFingerprint}`)
      .digest('hex');
    const target = { ...member, gatewayUsageRef };
    const providerId = toOpenCodeGatewayProviderId(target);
    const expectedRoute = { gatewayUsageRef, modelRoute: `${providerId}/${model}` };
    const originalIdentity = {
      ...target,
      canonicalEndpoint: profile.baseUrl,
      firstUsageDay,
      createdAt: originalAt,
    };
    const initialState = await readRecord(storePath);
    expect(initialState).toMatchObject({ schemaVersion: 2, bindings: [], sources: [] });
    await writeFile(
      storePath,
      JSON.stringify({
        ...initialState,
        schemaVersion: 1,
        bindings: [{ ...target, profileId: profile.id, apiKeyRef: key.id, boundAt: originalAt }],
        sources: [
          {
            ...originalIdentity,
            allowPrivateNetwork: false,
            keyFingerprint,
            secretStorageRef: key.id,
            lastBoundAt: originalAt,
            hasActiveBinding: true,
            hasRuntimeArtifact: true,
          },
        ],
      })
    );
    const userConfig = {
      model: 'other/large',
      small_model: 'other/small',
      provider: { other: { models: { large: {} } } },
    };
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(configPath, JSON.stringify(userConfig));
    const artifactInput: RuntimeLocalProviderConfigureInput = {
      runtimeId: 'opencode',
      scope: 'global',
      presetId: 'custom',
      providerId,
      baseUrl: `${profile.baseUrl}/v1`,
      apiKey,
      defaultModelId: model,
      modelIds: [model],
      setAsDefault: false,
      setAsSmallModel: false,
    };
    await connector.configureGatewayProvider(artifactInput, target);
    const markerFiles = (await readdir(root, { recursive: true })).filter((file) =>
      file.endsWith('.owner.json')
    );
    expect(markerFiles).toHaveLength(1);
    const [markerFile] = markerFiles;
    assert.ok(markerFile);
    const markerPath = path.join(root, markerFile);
    const issuedMarker = await readRecord(markerPath);
    expect(issuedMarker).toMatchObject({
      schemaVersion: 1,
      owner: 'agent-teams-gateway',
      ...target,
      providerId,
      configPath,
    });
    expect(secretFingerprintKdfSchema.safeParse(issuedMarker.inputFingerprintKdf).success).toBe(
      true
    );
    const legacyMarker = { ...issuedMarker };
    delete legacyMarker.inputFingerprintKdf;
    legacyMarker.inputDigest = createHash('sha256')
      .update(JSON.stringify([artifactInput.baseUrl, apiKey]))
      .digest('hex');
    await writeFile(markerPath, JSON.stringify(legacyMarker));
    const credentialReference = legacyMarker.credentialReference;
    assert.ok(typeof credentialReference === 'string');
    assert.ok(
      credentialReference.startsWith(`{file:${root}${path.sep}`) &&
        credentialReference.endsWith('}')
    );
    const originalCredentialPath = credentialReference.slice('{file:'.length, -1);
    const files = async () => ({
      config: await readFile(configPath, 'utf8'),
      marker: await readFile(markerPath, 'utf8'),
      credential: await readFile(originalCredentialPath, 'utf8'),
    });
    const originalFiles = await files();
    const snapshotLaunch = runtime.seams.snapshotLaunch;
    const confirmStopped = runtime.seams.confirmLaunchStopped;
    assert.ok(snapshotLaunch && confirmStopped);
    const historicalLaunch = await snapshotLaunch({ ...target, providerId: 'opencode' });
    assert.ok(typeof historicalLaunch === 'string');
    await confirmStopped(historicalLaunch);
    const originalHistory = await readFile(runsPath, 'utf8');
    const originalSource = await readFile(storePath, 'utf8');
    const prepare = (seams = runtime.seams) =>
      resolveMemberGatewayRuntimeArgs({
        ...member,
        providerId: 'opencode',
        model,
        seams,
      });

    await expect(feature.listGatewayBindings(request.teamName)).resolves.toEqual([
      expect.objectContaining({ gatewayUsageRef, credentialStatus: 'credential_changed' }),
    ]);
    const requestsBeforeRefusal = connectorOptions.fetchImpl.mock.calls.length;
    await expect(prepare()).rejects.toMatchObject({ reason: 'credential_changed' });
    expect(connectorOptions.fetchImpl).toHaveBeenCalledTimes(requestsBeforeRefusal);
    expect(await readFile(storePath, 'utf8')).toBe(originalSource);
    expect(await files()).toEqual(originalFiles);
    expect(await readFile(runsPath, 'utf8')).toBe(originalHistory);

    const reentered = await feature.bindGatewayMember(request);
    await drainBindingsChanged();
    expect(reentered).toMatchObject({ gatewayUsageRef, credentialStatus: 'ready' });
    const sources = await readSources();
    expect(sources).toHaveLength(1);
    const migrated = sources[0];
    assert.ok(migrated?.keyFingerprintKdf);
    expect(migrated).toMatchObject({
      ...originalIdentity,
      secretStorageRef: key.id,
      hasActiveBinding: true,
      hasRuntimeArtifact: true,
    });
    expect(migrated.keyFingerprint).not.toBe(keyFingerprint);
    expect(secretFingerprintKdfSchema.safeParse(migrated.keyFingerprintKdf).success).toBe(true);
    await expect(prepare()).resolves.toMatchObject(expectedRoute);
    expect(await files()).toEqual(originalFiles);
    expect(await readFile(runsPath, 'utf8')).toBe(originalHistory);
    expect(originalFiles.credential).toBe(apiKey);
    expect(originalFiles.config).not.toContain(apiKey);
    expect(originalFiles.marker).not.toContain(apiKey);
    const coldFeature = createGatewayProviderFeature({
      storePath,
      apiKeys: new ApiKeyService(vaultPath),
    });
    const cold = createGatewayLaunchRuntime({
      feature: coldFeature,
      connector: new OpenCodeLocalProviderConnector(connectorOptions),
      runsPath,
      configurationOperation,
    });
    await expect(coldFeature.listGatewayBindings(request.teamName)).resolves.toEqual([
      expect.objectContaining({ gatewayUsageRef, credentialStatus: 'ready' }),
    ]);
    await expect(prepare(cold.seams)).resolves.toMatchObject(expectedRoute);
    expect(await files()).toEqual(originalFiles);
    expect(await readSources()).toEqual([
      expect.objectContaining({
        ...originalIdentity,
        keyFingerprint: migrated.keyFingerprint,
        keyFingerprintKdf: migrated.keyFingerprintKdf,
        secretStorageRef: key.id,
        hasActiveBinding: true,
        hasRuntimeArtifact: true,
      }),
    ]);
    expect(await readFile(runsPath, 'utf8')).toBe(originalHistory);
    expect(await cold.hasSourceHistory(gatewayUsageRef)).toBe(true);
    expect(await apiKeys.list()).toHaveLength(1);
  } finally {
    await Promise.allSettled(pending);
    await rm(root, { recursive: true, force: true });
  }
});
