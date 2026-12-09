import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  getGatewayMemberSavedModel,
  isGatewayMemberSaved,
} from '@main/services/gateway/GatewayDraftRoster';
import { TeamMetaStore } from '@main/services/team/TeamMetaStore';
import { DEFAULT_PROVIDER_MODEL_SELECTION } from '@shared/utils/providerModelSelection';
import { describe, expect, it } from 'vitest';

import { GatewayCredentialStore } from '../main/adapters/output/GatewayCredentialStore';
import { GatewayProviderService } from '../main/application/GatewayProviderService';
import { JsonGatewayProviderStore } from '../main/infrastructure/JsonGatewayProviderStore';

describe('canonical saved gateway models', () => {
  it.each([undefined, DEFAULT_PROVIDER_MODEL_SELECTION])(
    'commits a saved ordinary lead default (%s) despite a stale materialized managed route',
    async (ordinaryModel) => {
      const dir = await mkdtemp(join(tmpdir(), 'gateway-canonical-default-'));
      try {
        const team = 'sandbox';
        const teamDir = join(dir, team);
        await mkdir(teamDir);
        await writeFile(join(teamDir, 'members.meta.json'), JSON.stringify({ members: [] }));
        const metadata = new TeamMetaStore();
        const saveModel = (model: string | undefined) =>
          metadata.writeMeta(
            team,
            {
              cwd: join(dir, 'project'),
              projectContextMode: 'shared',
              runtimeSelectionVersion: 1,
              providerId: 'opencode',
              model,
              createdAt: 1,
            },
            dir
          );
        await saveModel('ordinary/model');
        const values = new Map<string, string>();
        const keys = {
          async save(input: { value: string }) {
            const id = `key-${values.size}`;
            values.set(id, input.value);
            return {
              id,
              name: id,
              envVarName: 'TEST_KEY',
              maskedValue: '***',
              scope: 'user' as const,
              createdAt: '',
            };
          },
          async readValueById(id: string) {
            return values.get(id) ?? null;
          },
        };
        const store = new JsonGatewayProviderStore(join(dir, 'gateway.json'));
        const service = new GatewayProviderService({
          store,
          credentials: new GatewayCredentialStore(keys, keys),
          clock: { now: () => new Date('2026-12-09T00:00:00.000Z') },
          validateManagedBinding: async () => undefined,
          drafts: {
            isMemberSaved: (name, member) => isGatewayMemberSaved(dir, name, member),
            getMemberModel: (name, member, options) =>
              getGatewayMemberSavedModel(dir, name, member, options),
            hasSourceHistory: async () => false,
            configurationOperation: async (_name, operation) => operation(),
          },
        });
        const profile = await service.saveProfile({
          displayName: 'Fixture',
          baseUrl: 'https://fixture.example',
        });
        const binding = await service.bindMember(
          { teamName: team, memberName: 'team-lead', profileId: profile.id, apiKey: 'fixture-key' },
          undefined,
          {
            kind: 'gettok',
            accountId: '1',
            grantId: 'fixture-grant',
            bindingId: 'fixture-binding',
            keyId: '1',
            revision: 1,
            runtimeId: 'opencode',
            modelId: 'fixture-model',
          },
          null,
          undefined,
          profile.baseUrl
        );
        await saveModel(binding.managedModelRoute);
        await writeFile(
          join(teamDir, 'config.json'),
          JSON.stringify({ members: [{ name: 'team-lead', model: binding.managedModelRoute }] })
        );
        await service.unbindMember(
          {
            teamName: team,
            memberName: 'team-lead',
            expectedBinding: { gatewayUsageRef: binding.gatewayUsageRef, boundAt: binding.boundAt },
          },
          undefined,
          undefined,
          'fixture-editor'
        );
        await saveModel(ordinaryModel);
        await expect(
          getGatewayMemberSavedModel(dir, team, 'team-lead', { requireModel: false })
        ).resolves.toEqual({ saved: true, providerId: 'opencode' });
        await service.reconcileGatewayDraftBindings(team, ['team-lead'], 'fixture-editor');
        expect(await service.listBindings(team)).toEqual([]);
        expect((await store.read()).sources[0].hasActiveBinding).toBe(false);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  );
});
