import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  getGatewayMemberSavedModel,
  isGatewayManagedModelSaved,
  isGatewayMemberSaved,
} from '@main/services/gateway/GatewayDraftRoster';
import { GatewayRunMetadataStore } from '@main/services/gateway/GatewayRunMetadataStore';
import { createDraftTeamConfig } from '@main/services/team/createDraftTeamConfig';
import { TeamDataService } from '@main/services/team/TeamDataService';
import { TeamMembersMetaStore } from '@main/services/team/TeamMembersMetaStore';
import { TeamMetaStore } from '@main/services/team/TeamMetaStore';
import { TeamProvisioningService } from '@main/services/team/TeamProvisioningService';
import * as pathDecoder from '@main/utils/pathDecoder';
import { describe, expect, it, vi } from 'vitest';

import { GatewayCredentialStore } from '../main/adapters/output/GatewayCredentialStore';
import { GatewayProviderService } from '../main/application/GatewayProviderService';
import { createGatewayProviderFeature } from '../main/composition/createGatewayProviderFeature';
import { JsonGatewayProviderStore } from '../main/infrastructure/JsonGatewayProviderStore';

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'gateway-recovery-'));
  const storePath = join(dir, 'store.json');
  const runsPath = join(dir, 'runs.json');
  const values = new Map<string, string>();
  const apiKeys = {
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
    async delete(id: string) {
      values.delete(id);
    },
  };
  const managedValues = new Map<string, string>();
  const managedKeys = {
    async save(input: { value: string }) {
      const id = `managed-key-${managedValues.size}`;
      managedValues.set(id, input.value);
      return {
        id,
        name: id,
        envVarName: 'GETTOK_TEST_KEY',
        maskedValue: '***',
        scope: 'user' as const,
        createdAt: '',
      };
    },
    async readValueById(id: string) {
      return managedValues.get(id) ?? null;
    },
  };
  const credentials = new GatewayCredentialStore(apiKeys, managedKeys);
  const recoveryFailures: string[] = [];
  const drafts = {
    isMemberSaved: (team: string, member: string) => isGatewayMemberSaved(dir, team, member),
    getMemberModel: (team: string, member: string, options?: { requireModel?: boolean }) =>
      getGatewayMemberSavedModel(dir, team, member, options),
    hasSourceHistory: (ref: string) => new GatewayRunMetadataStore(runsPath).hasSourceHistory(ref),
    onRecoveryFailure: (team: string) => {
      recoveryFailures.push(team);
    },
    configurationOperation: (_team: string, operation: () => Promise<void>) => operation(),
  };
  const restart = () => {
    const store = new JsonGatewayProviderStore(storePath);
    const history = new GatewayRunMetadataStore(runsPath);
    const service = new GatewayProviderService({
      store,
      credentials,
      clock: { now: () => new Date('2026-10-21T00:00:00.000Z') },
      validateManagedBinding: async () => undefined,
      drafts,
    });
    return { service, store, history };
  };
  const first = restart();
  const profile = await first.service.saveProfile({
    displayName: 'Sandbox',
    baseUrl: 'https://gateway.example',
  });
  const bind = (service: GatewayProviderService, member: string, owner: string, apiKey = member) =>
    service.bindMember(
      { teamName: 'sandbox', memberName: member, profileId: profile.id, apiKey },
      owner
    );
  return {
    ...first,
    restart,
    profile,
    bind,
    dir,
    apiKeys,
    managedKeys,
    storePath,
    drafts,
    recoveryFailures,
  };
}

/** Persist a saved member whose model is intentionally inherited or provider-defaulted. */
async function saveInheritedMemberDraft(dir: string, syncModelsWithLead: boolean): Promise<void> {
  const teams = vi.spyOn(pathDecoder, 'getTeamsBasePath').mockReturnValue(dir);
  const tasks = vi.spyOn(pathDecoder, 'getTasksBasePath').mockReturnValue(join(dir, 'tasks'));
  try {
    await createDraftTeamConfig(
      {
        teamName: 'sandbox',
        projectContextMode: 'shared',
        runtimeSelectionVersion: 1,
        cwd: join(dir, 'project'),
        providerId: 'opencode',
        model: 'gpt-5.1',
        syncModelsWithLead,
        members: [{ name: 'metered', providerId: 'opencode' }],
      },
      { teamMetaStore: new TeamMetaStore(), membersMetaStore: new TeamMembersMetaStore() }
    );
  } finally {
    teams.mockRestore();
    tasks.mockRestore();
  }
}

/** Save through the ordinary owner without materializing a runtime or inventing a lead row. */
async function saveConfigOnlyDraft(dir: string): Promise<void> {
  const teams = vi.spyOn(pathDecoder, 'getTeamsBasePath').mockReturnValue(dir);
  const tasks = vi.spyOn(pathDecoder, 'getTasksBasePath').mockReturnValue(join(dir, 'tasks'));
  try {
    await createDraftTeamConfig(
      {
        teamName: 'sandbox',
        projectContextMode: 'shared',
        runtimeSelectionVersion: 1,
        cwd: join(dir, 'project'),
        providerId: 'opencode',
        model: 'gpt-5.1',
        members: [{ name: 'metered', providerId: 'opencode', model: 'gpt-5.1' }],
      },
      { teamMetaStore: new TeamMetaStore(), membersMetaStore: new TeamMembersMetaStore() }
    );
  } finally {
    teams.mockRestore();
    tasks.mockRestore();
  }
}

describe('gateway draft recovery', () => {
  it('does not treat an ordinary config-only lead as a committed managed funding choice', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gateway-managed-draft-'));
    try {
      await saveConfigOnlyDraft(dir);
      const route = 'gateway-sandbox-team-lead-0123456789ab/gpt-5.1';
      expect(await isGatewayManagedModelSaved(dir, 'sandbox', 'team-lead', route)).toBe(false);

      const metaPath = join(dir, 'sandbox', 'team.meta.json');
      const metadata = JSON.parse(await readFile(metaPath, 'utf8')) as Record<string, unknown>;
      await writeFile(
        metaPath,
        JSON.stringify({ ...metadata, providerId: 'opencode', model: route })
      );
      expect(await isGatewayManagedModelSaved(dir, 'sandbox', 'team-lead', route)).toBe(true);
      expect(
        await isGatewayManagedModelSaved(dir, 'sandbox', 'team-lead', 'gateway-other/gpt-5.1')
      ).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('recognizes only the exact saved managed teammate route before materialization', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gateway-managed-member-'));
    try {
      await saveConfigOnlyDraft(dir);
      const route = 'gateway-sandbox-metered-0123456789ab/gpt-5.1';
      const rosterPath = join(dir, 'sandbox', 'members.meta.json');
      const roster = JSON.parse(await readFile(rosterPath, 'utf8')) as {
        members: Record<string, unknown>[];
      };
      expect(await isGatewayManagedModelSaved(dir, 'sandbox', 'metered', route)).toBe(false);
      roster.members[0].model = route;
      await writeFile(rosterPath, JSON.stringify(roster));
      expect(await isGatewayManagedModelSaved(dir, 'sandbox', 'metered', route)).toBe(true);
      expect(await isGatewayManagedModelSaved(dir, 'sandbox', 'metered', 'other/model')).toBe(
        false
      );
      roster.members[0].removedAt = 2;
      await writeFile(rosterPath, JSON.stringify(roster));
      expect(await isGatewayManagedModelSaved(dir, 'sandbox', 'metered', route)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reads the exact saved team-lead model before reconciling a managed binding draft', async () => {
    const { dir } = await fixture();
    await saveConfigOnlyDraft(dir);
    await expect(getGatewayMemberSavedModel(dir, 'sandbox', 'team-lead')).resolves.toEqual({
      saved: true,
      model: 'gpt-5.1',
      providerId: 'opencode',
    });
    await rm(dir, { recursive: true, force: true });
  });

  it('resolves the team model for a saved participant whose member model is inherited', async () => {
    const { dir } = await fixture();
    await saveInheritedMemberDraft(dir, true);
    await expect(getGatewayMemberSavedModel(dir, 'sandbox', 'metered')).resolves.toEqual({
      saved: true,
      model: 'gpt-5.1',
      providerId: 'opencode',
    });
    await rm(dir, { recursive: true, force: true });
  });

  it.each([undefined, '__provider_default__'])(
    'commits a saved lead Default selection (%s) despite a stale materialized managed model',
    async (defaultModel) => {
      const { service, profile, dir, store } = await fixture();
      try {
        await saveConfigOnlyDraft(dir);
        const managed = await service.bindMember(
          {
            teamName: 'sandbox',
            memberName: 'team-lead',
            profileId: profile.id,
            apiKey: 'TEST-lead-key',
          },
          undefined,
          {
            kind: 'gettok',
            accountId: '1',
            grantId: 'TEST-grant',
            bindingId: 'TEST-binding',
            keyId: 'TEST-key',
            revision: 1,
            runtimeId: 'opencode',
            modelId: 'TEST-model',
          },
          null,
          undefined,
          profile.baseUrl
        );
        const metaPath = join(dir, 'sandbox', 'team.meta.json');
        const metadata = JSON.parse(await readFile(metaPath, 'utf8')) as Record<string, unknown>;
        await writeFile(
          metaPath,
          JSON.stringify({ ...metadata, model: managed.managedModelRoute })
        );
        await writeFile(
          join(dir, 'sandbox', 'config.json'),
          JSON.stringify({
            members: [
              { name: 'team-lead', providerId: 'opencode', model: managed.managedModelRoute },
            ],
          })
        );
        await service.unbindMember(
          { teamName: 'sandbox', memberName: 'team-lead', expectedBinding: managed },
          undefined,
          undefined,
          'TEST-lead-default-editor'
        );
        await writeFile(metaPath, JSON.stringify({ ...metadata, model: defaultModel }));
        await expect(
          getGatewayMemberSavedModel(dir, 'sandbox', 'team-lead', { requireModel: false })
        ).resolves.toEqual({ saved: true, providerId: 'opencode' });
        await expect(getGatewayMemberSavedModel(dir, 'sandbox', 'team-lead')).rejects.toThrow(
          'without the persisted member model'
        );
        await service.reconcileGatewayDraftBindings('sandbox', ['team-lead']);
        expect(await service.listBindings('sandbox')).toEqual([]);
        expect((await store.read()).sources[0]).toMatchObject({ hasActiveBinding: false });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  );

  it('allows a first managed binding when a saved participant has a valid provider default', async () => {
    const { service, profile, dir, store } = await fixture();
    await saveInheritedMemberDraft(dir, false);
    const managed = {
      kind: 'gettok' as const,
      accountId: '1',
      grantId: 'grant-first',
      bindingId: 'binding-first',
      keyId: 'key-first',
      revision: 1,
      runtimeId: 'opencode' as const,
      modelId: 'new-model',
    };
    const binding = await service.bindMember(
      {
        teamName: 'sandbox',
        memberName: 'metered',
        profileId: profile.id,
        apiKey: 'first-managed-key',
      },
      'first-gettok-renderer',
      managed,
      null,
      undefined,
      profile.baseUrl
    );
    expect(binding).toMatchObject({ memberName: 'metered', managedDraftChange: 'replacement' });
    expect((await store.read()).bindings[0]?.draftOwner).toBe('first-gettok-renderer');

    await service.unbindMember(
      {
        teamName: 'sandbox',
        memberName: 'metered',
        expectedBinding: { gatewayUsageRef: binding.gatewayUsageRef, boundAt: binding.boundAt },
        discardDraft: true,
      },
      undefined,
      undefined,
      'first-gettok-renderer'
    );
    expect(await service.listBindings('sandbox')).toEqual([]);
    expect((await store.read()).sources).toEqual([]);
  });

  it('still requires exact model evidence before replacing an existing managed route', async () => {
    const { service, profile, dir, store } = await fixture();
    await saveInheritedMemberDraft(dir, false);
    const oldManaged = {
      kind: 'gettok' as const,
      accountId: '1',
      grantId: 'grant-old',
      bindingId: 'binding-old',
      keyId: 'key-old',
      revision: 1,
      runtimeId: 'opencode' as const,
      modelId: 'old-model',
    };
    const previous = await service.bindMember(
      {
        teamName: 'sandbox',
        memberName: 'metered',
        profileId: profile.id,
        apiKey: 'old-managed-key',
      },
      'managed-renderer',
      oldManaged,
      null,
      undefined,
      profile.baseUrl
    );
    const rosterPath = join(dir, 'sandbox', 'members.meta.json');
    const roster = JSON.parse(await readFile(rosterPath, 'utf8')) as {
      members: { name: string; model?: string }[];
    };
    expect(previous.managedModelRoute).toBeTruthy();
    roster.members[0].model = previous.managedModelRoute!;
    await writeFile(rosterPath, JSON.stringify(roster));
    await service.reconcileGatewayDraftBindings('sandbox', ['metered']);

    const committed = (await service.listBindings('sandbox'))[0];
    expect(committed).toMatchObject({ gatewayUsageRef: previous.gatewayUsageRef });

    const missingEvidence = JSON.parse(await readFile(rosterPath, 'utf8')) as {
      members: { name: string; model?: string }[];
    };
    delete missingEvidence.members[0].model;
    await writeFile(rosterPath, JSON.stringify(missingEvidence));

    await expect(
      service.bindMember(
        {
          teamName: 'sandbox',
          memberName: 'metered',
          profileId: profile.id,
          apiKey: 'new-managed-key',
        },
        'managed-renderer',
        { ...oldManaged, bindingId: 'binding-new', keyId: 'key-new', modelId: 'new-model' },
        { gatewayUsageRef: committed.gatewayUsageRef, boundAt: committed.boundAt },
        undefined,
        profile.baseUrl
      )
    ).rejects.toThrow('without the persisted member model');
    expect((await store.read()).bindings).toHaveLength(1);
    expect((await store.read()).bindings[0].gatewayUsageRef).toBe(committed.gatewayUsageRef);
  });

  it('refuses destructive recovery when a saved member roster has no model evidence', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gateway-recovery-missing-model-'));
    const teamDir = join(dir, 'sandbox');
    await mkdir(teamDir, { recursive: true });
    await writeFile(
      join(teamDir, 'members.meta.json'),
      JSON.stringify({ members: [{ name: 'alice' }] })
    );
    await expect(getGatewayMemberSavedModel(dir, 'sandbox', 'alice')).rejects.toThrow(
      'without the persisted member model'
    );
    await rm(dir, { recursive: true, force: true });
  });

  it.each(['document-close', 'restart'] as const)(
    'retains the implicit lead of a committed config-only draft after %s',
    async (transition) => {
      const { service, restart, bind, dir, history } = await fixture();
      try {
        const lead = await bind(service, 'team-lead', '2147483647-saved-document', 'lead-key');
        const member = await bind(service, 'metered', '2147483647-saved-document', 'member-key');
        await saveConfigOnlyDraft(dir);
        await expect(readFile(join(dir, 'sandbox', 'config.json'))).rejects.toMatchObject({
          code: 'ENOENT',
        });
        const roster = JSON.parse(
          await readFile(join(dir, 'sandbox', 'members.meta.json'), 'utf8')
        ) as { members: { name: string }[] };
        expect(roster.members.map((entry) => entry.name)).toEqual(['metered']);
        expect(await history.hasSourceHistory(lead.gatewayUsageRef)).toBe(false);
        const recovered = restart();
        const owner = transition === 'restart' ? recovered.service : service;
        await owner.recoverDraftBindings(
          transition === 'document-close' ? '2147483647-saved-document' : undefined
        );
        expect((await owner.listBindings()).map((entry) => entry.memberName).sort()).toEqual([
          'metered',
          'team-lead',
        ]);
        const state = await recovered.store.read();
        expect(state.bindings.every((binding) => !binding.draftOwner)).toBe(true);
        expect(state.sources).toHaveLength(2);
        expect(
          state.sources.every((source) => !source.draftOnly && !source.hasRuntimeArtifact)
        ).toBe(true);
        await expect(owner.resolveMemberConnection('sandbox', 'team-lead')).resolves.toMatchObject({
          gatewayUsageRef: lead.gatewayUsageRef,
          apiKey: 'lead-key',
        });
        await expect(owner.resolveMemberConnection('sandbox', 'metered')).resolves.toMatchObject({
          gatewayUsageRef: member.gatewayUsageRef,
          apiKey: 'member-key',
        });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  );

  it.each([
    'missing-definition',
    'missing-roster',
    'trashed',
    'removed-lead',
    'materialized-without-lead',
  ] as const)('does not infer saved lead authority from a %s definition', async (state) => {
    const { service, restart, bind, dir } = await fixture();
    try {
      await bind(service, 'team-lead', '2147483647-saved-document');
      await saveConfigOnlyDraft(dir);
      const metaPath = join(dir, 'sandbox', 'team.meta.json');
      const rosterPath = join(dir, 'sandbox', 'members.meta.json');
      if (state === 'missing-definition') await rm(metaPath);
      if (state === 'missing-roster') await rm(rosterPath);
      if (state === 'trashed') {
        const meta = JSON.parse(await readFile(metaPath, 'utf8')) as Record<string, unknown>;
        await writeFile(
          metaPath,
          JSON.stringify({ ...meta, deletedAt: '2026-10-21T00:00:00.000Z' })
        );
      }
      if (state === 'removed-lead') {
        const roster = JSON.parse(await readFile(rosterPath, 'utf8')) as { members: unknown[] };
        roster.members.push({
          name: 'team-lead',
          agentType: 'team-lead',
          joinedAt: 1,
          removedAt: 2,
        });
        await writeFile(rosterPath, JSON.stringify(roster));
      }
      if (state === 'materialized-without-lead')
        await writeFile(
          join(dir, 'sandbox', 'config.json'),
          JSON.stringify({ members: [{ name: 'metered' }] })
        );
      const recovered = restart();
      await recovered.service.recoverDraftBindings();
      expect(await recovered.service.listBindings()).toEqual([]);
      expect(await recovered.service.listUsageSources()).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each(['truncated', 'invalid-known-field'] as const)(
    'keeps the lead recovery pending when config-only metadata is %s',
    async (state) => {
      const { service, restart, bind, dir, recoveryFailures } = await fixture();
      try {
        const lead = await bind(service, 'team-lead', '2147483647-saved-document');
        await saveConfigOnlyDraft(dir);
        const metaPath = join(dir, 'sandbox', 'team.meta.json');
        const meta = JSON.parse(await readFile(metaPath, 'utf8')) as Record<string, unknown>;
        await writeFile(
          metaPath,
          state === 'truncated' ? '{incomplete' : JSON.stringify({ ...meta, createdAt: 'invalid' })
        );
        const recovered = restart();
        await recovered.service.recoverDraftBindings();
        expect(await recovered.service.listBindings()).toEqual([lead]);
        expect((await recovered.store.read()).bindings[0].draftOwner).toBe(
          '2147483647-saved-document'
        );
        expect(recoveryFailures).toEqual(['sandbox']);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  );

  it('reclaims crashed unsaved drafts and replaced keys after a store restart', async () => {
    const { service, restart, bind, profile } = await fixture();
    await bind(service, 'alice', '2147483647-dead-renderer', 'first-key');
    await bind(service, 'alice', '2147483647-dead-renderer', 'second-key');
    // No React unmount/discard runs: a new service reads exactly the persisted bytes.
    const recovered = restart();
    await recovered.service.recoverDraftBindings();
    expect(await recovered.service.listBindings()).toEqual([]);
    expect(await recovered.service.listUsageSources()).toEqual([]);
    await recovered.service.deleteProfile(profile.id);
    const newProfile = await recovered.service.saveProfile({
      displayName: 'New',
      baseUrl: 'https://gateway.example',
    });
    await expect(
      recovered.service.bindMember(
        {
          teamName: 'new-sandbox',
          memberName: 'bob',
          profileId: newProfile.id,
          apiKey: 'first-key',
        },
        'new-renderer'
      )
    ).resolves.toMatchObject({ memberName: 'bob' });
    await expect(
      recovered.service.bindMember(
        {
          teamName: 'new-sandbox',
          memberName: 'charlie',
          profileId: newProfile.id,
          apiKey: 'second-key',
        },
        'new-renderer'
      )
    ).resolves.toMatchObject({ memberName: 'charlie' });
  });

  it('retains saved offline rosters and native launch history without runtime artifacts', async () => {
    const { service, restart, bind, dir, history } = await fixture();
    const offline = await bind(service, 'offline', '2147483647-dead-renderer');
    const native = await bind(service, 'native', '2147483647-dead-renderer');
    await mkdir(join(dir, 'sandbox'));
    await writeFile(
      join(dir, 'sandbox', 'members.meta.json'),
      JSON.stringify({ version: 1, members: [{ name: 'offline' }] })
    );
    await history.snapshotLaunch({
      teamName: 'sandbox',
      memberName: 'native',
      providerId: 'codex',
      gatewayUsageRef: native.gatewayUsageRef,
    });
    const recovered = restart();
    await recovered.service.recoverDraftBindings();
    expect(
      (await recovered.service.listBindings()).map((binding) => binding.memberName).sort()
    ).toEqual(['native', 'offline']);
    const state = await recovered.store.read();
    expect(state.sources.every((source) => !source.hasRuntimeArtifact && !source.draftOnly)).toBe(
      true
    );
    expect(state.bindings.every((binding) => !binding.draftOwner)).toBe(true);
    await expect(bind(recovered.service, 'intruder', 'new-renderer', 'offline')).rejects.toThrow(
      'another teammate'
    );
    expect(await recovered.service.resolveMemberConnection('sandbox', 'offline')).toMatchObject({
      gatewayUsageRef: offline.gatewayUsageRef,
      apiKey: 'offline',
    });
  });

  it('reclaims an unsaved restore despite metadata tombstones and stale config, but retains an active restore', async () => {
    const { service, restart, bind, dir } = await fixture();
    await mkdir(join(dir, 'sandbox'));
    await writeFile(
      join(dir, 'sandbox', 'members.meta.json'),
      JSON.stringify({ version: 1, members: [{ name: ' ALICE ', removedAt: 1_800_000_000_000 }] })
    );
    await writeFile(
      join(dir, 'sandbox', 'config.json'),
      JSON.stringify({ members: [{ name: 'alice' }] })
    );
    await bind(service, 'alice', '2147483647-crashed-restore', 'restore-key');
    const recovered = restart();
    await recovered.service.recoverDraftBindings();
    expect(await recovered.service.listBindings()).toEqual([]);
    expect(await recovered.service.listUsageSources()).toEqual([]);

    // Saving the restored metadata row makes the same identity active again.
    await writeFile(
      join(dir, 'sandbox', 'members.meta.json'),
      JSON.stringify({ version: 1, members: [{ name: ' ALICE ' }] })
    );
    await writeFile(join(dir, 'sandbox', 'config.json'), JSON.stringify({ members: [] }));
    await bind(recovered.service, 'alice', '2147483647-saved-restore', 'restore-key');
    const restored = restart();
    await restored.service.recoverDraftBindings();
    expect(await restored.service.resolveMemberConnection('sandbox', 'alice')).toMatchObject({
      apiKey: 'restore-key',
    });
    expect((await restored.store.read()).bindings[0].draftOwner).toBeUndefined();
  });

  it('preserves the exact receipt watermark when recovering a legacy draft source', async () => {
    const { service, bind, store, dir } = await fixture();
    try {
      const original = await bind(service, 'alice', 'old-document');
      await store.mutate((state) => {
        delete state.sources[0].lastIssuedBoundAt;
        state.bindingWatermarks = {};
      });
      await service.recoverDraftBindings('old-document');
      expect(await service.listBindings()).toEqual([]);
      expect(await service.listUsageSources()).toEqual([]);
      const replacement = await bind(service, 'alice', 'new-document');
      expect(replacement.boundAt).not.toBe(original.boundAt);
      expect(Date.parse(replacement.boundAt)).toBeGreaterThan(Date.parse(original.boundAt));
      await service.unbindMember({
        teamName: 'sandbox',
        memberName: 'alice',
        expectedBinding: original,
      });
      expect(await service.listBindings()).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('scopes renderer recovery and stale receipts to the allocating document', async () => {
    const { service, bind } = await fixture();
    const stale = await bind(service, 'alice', 'old-document');
    const replacement = await bind(service, 'alice', 'new-document');
    await bind(service, 'bob', 'other-window');
    expect(replacement.boundAt).not.toBe(stale.boundAt);
    await service.recoverDraftBindings('old-document');
    await service.unbindMember({
      teamName: 'sandbox',
      memberName: 'alice',
      expectedBinding: stale,
    });
    expect((await service.listBindings()).map((binding) => binding.memberName)).toEqual([
      'alice',
      'bob',
    ]);
    await service.recoverDraftBindings('new-document');
    expect((await service.listBindings()).map((binding) => binding.memberName)).toEqual(['bob']);
  });

  it('keeps a committed credential replacement when its renderer disappears', async () => {
    const { service, bind, dir } = await fixture();
    await mkdir(join(dir, 'sandbox'));
    await writeFile(
      join(dir, 'sandbox', 'members.meta.json'),
      JSON.stringify({ version: 1, members: [{ name: 'alice' }] })
    );
    await bind(service, 'alice', 'document', 'old-key');
    await bind(service, 'alice', 'document', 'new-key');
    await service.recoverDraftBindings('document');
    expect(await service.resolveMemberConnection('sandbox', 'alice')).toMatchObject({
      apiKey: 'new-key',
    });
  });

  it('samples saved membership and binds after a queued roster mutation finishes', async () => {
    const { service, restart, bind, dir, drafts, store } = await fixture();
    const configuration = new TeamDataService();
    const lifecycle = new TeamProvisioningService();
    configuration.setConfigurationGate((team, operation) =>
      lifecycle.runLiveRosterMutation(team, operation)
    );
    drafts.configurationOperation = (team, operation) =>
      configuration.runConfigurationOperation(team, operation);
    await mkdir(join(dir, 'sandbox'));
    const rosterPath = join(dir, 'sandbox', 'members.meta.json');
    await writeFile(rosterPath, JSON.stringify({ version: 1, members: [{ name: 'alice' }] }));
    let removalStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      removalStarted = resolve;
    });
    let releaseRemoval!: () => void;
    const paused = new Promise<void>((resolve) => {
      releaseRemoval = resolve;
    });
    const removal = configuration.runConfigurationOperation('sandbox', async () => {
      removalStarted();
      await paused;
      await writeFile(
        rosterPath,
        JSON.stringify({ version: 1, members: [{ name: 'alice', removedAt: 1_800_000_000_000 }] })
      );
    });
    await started;
    const savedRead = vi.spyOn(drafts, 'isMemberSaved');
    const pending = bind(service, 'alice', '2147483647-document-after-removal');
    try {
      // An admitted roster transaction owns the saved-state decision until it commits.
      expect(savedRead).not.toHaveBeenCalled();
      releaseRemoval();
      await Promise.all([removal, pending]);
      expect((await store.read()).bindings[0].draftOwner).toBe('2147483647-document-after-removal');
      const recovered = restart();
      await recovered.service.recoverDraftBindings();
      expect(await recovered.service.listBindings()).toEqual([]);
      expect(await recovered.service.listUsageSources()).toEqual([]);
    } finally {
      releaseRemoval();
      await Promise.allSettled([removal, pending]);
      savedRead.mockRestore();
    }
  });

  it('keeps ordinary APIs and live-owner cleanup independent of delayed startup recovery', async () => {
    const { service, bind, storePath, apiKeys, drafts, profile } = await fixture();
    await bind(service, 'stale', '2147483647-old-process');
    const feature = createGatewayProviderFeature({ storePath, apiKeys, drafts });
    let resumeRead!: () => void;
    const paused = new Promise<void>((resolve) => {
      resumeRead = resolve;
    });
    const originalRead = JsonGatewayProviderStore.prototype.read;
    const read = vi
      .spyOn(JsonGatewayProviderStore.prototype, 'read')
      .mockImplementationOnce(async function (this: JsonGatewayProviderStore) {
        await paused;
        return originalRead.call(this);
      });
    const recovery = feature.recoverGatewayDraftBindings();
    try {
      // These settle while the initial recovery read is still paused.
      expect(await feature.listGatewayProfiles()).toHaveLength(1);
      await feature.bindGatewayMember(
        { teamName: 'sandbox', memberName: 'live', profileId: profile.id, apiKey: 'live-key' },
        'current-document'
      );
      await feature.bindGatewayMember(
        { teamName: 'sandbox', memberName: 'closed', profileId: profile.id, apiKey: 'closed-key' },
        'closed-document'
      );
      await feature.recoverGatewayDraftBindings('closed-document');
      expect((await feature.listGatewayBindings()).map((binding) => binding.memberName)).toEqual([
        'stale',
        'live',
      ]);
      resumeRead();
      await recovery;
      expect((await feature.listGatewayBindings()).map((binding) => binding.memberName)).toEqual([
        'live',
      ]);
      await feature.recoverGatewayDraftBindings('current-document');
      expect(await feature.listGatewayBindings()).toEqual([]);
      expect(await feature.listGatewayUsageSources()).toEqual([]);
    } finally {
      resumeRead();
      await recovery;
      read.mockRestore();
    }
  });

  it.each(['z-invalid-date', '+275760-09-13T00:00:00.000Z'])(
    'rebinds a persisted receipt with an invalid or overflowing timestamp: %s',
    async (boundAt) => {
      const { service, bind, store } = await fixture();
      await bind(service, 'alice', 'document');
      await store.mutate((state) => {
        state.bindings[0].boundAt = boundAt;
      });
      const replacement = await bind(service, 'alice', 'document');
      expect(replacement.boundAt).toBe('2026-10-21T00:00:00.001Z');
      await service.unbindMember({
        teamName: 'sandbox',
        memberName: 'alice',
        expectedBinding: { gatewayUsageRef: replacement.gatewayUsageRef, boundAt },
      });
      expect(await service.listBindings()).toHaveLength(1);
    }
  );

  it('preserves a draft owned by a live foreign Desktop process during startup recovery', async () => {
    const { service, restart, bind } = await fixture();
    const owner = `${process.pid}-other-desktop`;
    await bind(service, 'alice', owner);
    const recovered = restart();
    await recovered.service.recoverDraftBindings();
    expect(await recovered.service.listBindings()).toHaveLength(1);
    expect((await recovered.store.read()).bindings[0].draftOwner).toBe(owner);
  });

  it('retains an abandoned provisional source while a live replacement owns its rollback receipt', async () => {
    const { service, profile, restart, store, dir } = await fixture();
    try {
      const member = { teamName: 'sandbox', memberName: 'alice', profileId: profile.id };
      const managed = {
        kind: 'gettok' as const,
        accountId: '1',
        grantId: 'TEST-grant',
        bindingId: 'TEST-binding-a',
        keyId: 'TEST-key-a',
        revision: 1,
        runtimeId: 'opencode' as const,
        modelId: 'TEST-model-a',
      };
      const first = await service.bindMember(
        { ...member, apiKey: 'TEST-secret-a' },
        '2147483647-TEST-crashed',
        managed,
        null,
        undefined,
        profile.baseUrl
      );
      const liveOwner = `${process.pid}-TEST-live-replacement`;
      const second = await service.bindMember(
        { ...member, apiKey: 'TEST-secret-b' },
        liveOwner,
        { ...managed, bindingId: 'TEST-binding-b', keyId: 'TEST-key-b', modelId: 'TEST-model-b' },
        first,
        undefined,
        profile.baseUrl
      );
      const before = await store.read();
      const recovered = restart();
      await recovered.service.recoverDraftBindings();
      expect(await recovered.store.read()).toEqual(before);
      expect((await recovered.service.listBindings())[0]).toMatchObject({
        gatewayUsageRef: second.gatewayUsageRef,
        managedDraftChange: 'replacement',
      });
      expect((await recovered.store.read()).sources).toHaveLength(2);
      await recovered.service.recoverDraftBindings(liveOwner);
      expect(await recovered.service.listBindings()).toEqual([]);
      expect((await recovered.store.read()).sources).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('isolates unreadable roster recovery from healthy drafts and saved facade operations', async () => {
    const { service, bind, dir, store, apiKeys, storePath, drafts, recoveryFailures, profile } =
      await fixture();
    await bind(service, 'alice', '2147483647-dead-renderer');
    await mkdir(join(dir, 'sandbox'));
    await writeFile(join(dir, 'sandbox', 'members.meta.json'), '{incomplete');
    await mkdir(join(dir, 'healthy'));
    await writeFile(
      join(dir, 'healthy', 'config.json'),
      JSON.stringify({ members: [{ name: 'saved' }] })
    );
    await service.bindMember(
      { teamName: 'healthy', memberName: 'saved', profileId: profile.id, apiKey: 'saved-key' },
      'live-renderer'
    );
    await service.bindMember(
      { teamName: 'healthy', memberName: 'unsaved', profileId: profile.id, apiKey: 'unsaved-key' },
      '2147483647-dead-renderer'
    );
    // Capture the abandoned credential reference before recovery removes its last source.
    const abandonedRef = (await store.read()).sources.find(
      (source) => source.teamName === 'healthy' && source.memberName === 'unsaved'
    )!.secretStorageRef;
    // Explicit startup recovery preserves the bad team without blocking healthy connections.
    const feature = createGatewayProviderFeature({ storePath, apiKeys, drafts });
    await feature.recoverGatewayDraftBindings();
    expect(await feature.listGatewayProfiles()).toHaveLength(1);
    expect(
      (await feature.listGatewayBindings('healthy')).map((binding) => binding.memberName)
    ).toEqual(['saved']);
    expect(await feature.resolveMemberConnection('healthy', 'saved')).toMatchObject({
      apiKey: 'saved-key',
    });
    const state = await store.read();
    expect(state.bindings.find((binding) => binding.teamName === 'sandbox')?.draftOwner).toBe(
      '2147483647-dead-renderer'
    );
    expect(state.sources).toHaveLength(2);
    expect(await apiKeys.readValueById(abandonedRef)).toBeNull();
    expect(recoveryFailures).toEqual(['sandbox']);
  });
});
