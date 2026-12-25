import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { withCheckBracket } from '../dist/adapters/fs/verificationPass.js';
import type { TestContext } from 'node:test';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { teamHostProfileSchema } from '../dist/composition/teamHostProfile.js';
import type { TeamHostProfile } from '../dist/composition/teamHostProfile.js';
import type {
  OpenCodeMemberProfile,
  RuntimeMemberProfile,
} from '../dist/composition/runtimeProfile.js';
import { runtimeProfileSchema } from '../dist/composition/runtimeProfile.js';
import { runtimeRecipeRawSelection } from '../dist/composition/runtimeRecipe.js';
import {
  captureRuntimeAccountTemplateView,
  runtimeAccountTemplateViewForReference,
  runtimeAccountTemplateProfileIdForRecipe,
  assertRuntimeAccountTemplateViewOriginal,
} from '../dist/composition/runtimeAccountTemplateView.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import { PreparedRuntimeRecipeTemplates } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { captureCreateTeamDraft } from '../dist/composition/captureCreateTeamDraft.js';
import type {
  RuntimeRecipeSources,
  RuntimeSourceRecipeSelection,
} from '../dist/composition/runtimeSourceContracts.js';

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-account-template-')));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const template = (account: string): OpenCodeMemberProfile => ({
    provider: 'opencode',
    protocolRevision: '1.19.4',
    teamId: 'TEST-template',
    memberId: 'TEST-template',
    principalId: 'TEST-template',
    sessionId: 'TEST-template',
    generation: 0,
    configRevision: 'TEST-template',
    accountBinding: account,
    model: 'TEST-model',
    cwd: root,
    executable: { path: process.execPath, sha256: 'a'.repeat(64) },
    environment: {
      HOME: root,
      XDG_CONFIG_HOME: join(root, account),
      XDG_DATA_HOME: join(root, account),
      XDG_CACHE_HOME: join(root, account),
    },
    endpoint: 'http://127.0.0.1:12345',
    nativeOptions: { providerId: 'test', agent: 'build' },
    limits: {
      queuedInputs: 8,
      inputBytes: 4096,
      outputBytes: 8192,
      outputEvents: 128,
      pendingInteractions: 8,
      timeoutMs: 1000,
    },
  });
  const native = template('native'),
    managed = template('managed');
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    principalId: 'TEST-user',
    teams: [],
    creation: { contextIds: ['TEST-context'] },
    owner: {
      ownerId: 'TEST-owner',
      profileId: 'TEST-host',
      revision: 'TEST-revision',
      storageRoot: root,
      protocolVersion: 1,
      buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64),
      hostEntrySha256: 'b'.repeat(64),
    },
    runtime: {
      members: [],
      providerTemplates: [native],
      accountTemplates: [
        { profileId: 'native', template: native },
        { profileId: 'managed', template: managed },
      ],
    },
    management: [native, managed].map((row) => ({
      provider: 'opencode',
      profileId: row.accountBinding,
      configRevision: 'TEST-management',
      accountBinding: row.accountBinding,
      cwd: root,
      executable: structuredClone(row.executable),
      environment: { ...row.environment },
      endpoint: 'http://127.0.0.1:12346',
      timeoutMs: 1000,
    })),
  };
  const header = new FileHostFingerprintIdentity(
    root,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId },
    () => {}
  ).createInitial(() => {});
  return { root, profile, header };
}

test('private variants validate exact management seed without widening provider template cardinality', (t) => {
  const { profile } = fixture(t);
  assert.equal(teamHostProfileSchema.safeParse(profile).success, true);
  const wrong = structuredClone(profile);
  wrong.runtime!.accountTemplates![1]!.template.environment.HOME = '/TEST-wrong';
  assert.equal(teamHostProfileSchema.safeParse(wrong).success, false);
  const duplicate = structuredClone(profile.runtime!);
  duplicate.providerTemplates!.push(duplicate.accountTemplates![1]!.template);
  assert.equal(runtimeProfileSchema.safeParse(duplicate).success, false);
  const reusedId = structuredClone(profile);
  reusedId.runtime!.accountTemplates![1]!.profileId = 'native';
  assert.equal(teamHostProfileSchema.safeParse(reusedId).success, false);
});

test('ordinary capture resolves the default OpenCode template to its original account slot', (t) => {
  const { profile } = fixture(t);
  const template = profile.runtime!.providerTemplates![0]!;
  assert.equal(runtimeAccountTemplateProfileIdForRecipe(profile, template), 'native');
  const profileId = runtimeAccountTemplateProfileIdForRecipe(profile, template);
  const view = profileId ? captureRuntimeAccountTemplateView(profile, profileId) : undefined;
  assert.equal(view?.templates[0]!.accountBinding, 'native');
  assert.deepEqual(
    runtimeRecipeRawSelection(view?.profile.runtime, 'TEST-new', 'lead', 'opencode').slot,
    { kind: 'account-template', index: 0, profileId: 'native' }
  );
});

test('cached immutable selected view owns its real raw account slot and keeps legacy slot intact', (t) => {
  const { profile } = fixture(t);
  const selected = captureRuntimeAccountTemplateView(profile, 'managed');
  assert.equal(captureRuntimeAccountTemplateView(profile, 'managed'), selected);
  assert.doesNotThrow(() => assertRuntimeAccountTemplateViewOriginal(selected, profile));
  assert.throws(() => assertRuntimeAccountTemplateViewOriginal({ ...selected }, profile));
  assert.throws(() => assertRuntimeAccountTemplateViewOriginal(selected, structuredClone(profile)));
  assert.equal(selected.templates[0]!.accountBinding, 'managed');
  assert.equal(profile.runtime!.providerTemplates![0]!.accountBinding, 'native');
  assert.deepEqual(
    runtimeRecipeRawSelection(profile.runtime, 'TEST-new', 'lead', 'opencode').slot,
    { kind: 'template', index: 0 }
  );
  assert.deepEqual(
    runtimeRecipeRawSelection(selected.profile.runtime, 'TEST-new', 'lead', 'opencode').slot,
    { kind: 'account-template', index: 1, profileId: 'managed' }
  );
  assert.throws(() => {
    selected.templates[0]!.accountBinding = 'native';
  });
  assert.throws(() => captureRuntimeAccountTemplateView(profile, 'missing'));
  profile.runtime!.accountTemplates![1]!.template.environment.TEST_NEW = 'changed';
  assert.throws(() => selected.assertCurrent());
  delete profile.runtime!.accountTemplates![1]!.template.environment.TEST_NEW;
  assert.throws(() => selected.assertCurrent());
});

test('retained reference selects original account regardless of later current choice', (t) => {
  const { profile } = fixture(t);
  let reads = 0;
  const reference = { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64) };
  const sources: RuntimeRecipeSources = {
    accountTemplateProfileId: (value) => {
      assert.deepEqual(value, reference);
      reads++;
      return 'managed';
    },
    currentForRecipe: () => assert.fail('retained view must not read current pointer'),
    resolveRecipe: (_reference, _scope, _cwd, recipe) => recipe,
  };
  captureRuntimeAccountTemplateView(profile, 'native');
  const restored = runtimeAccountTemplateViewForReference(profile, reference, sources)!;
  assert.equal(restored.templates[0]!.accountBinding, 'managed');
  assert.equal(reads, 1);
});

test('retained default-account reference preserves account-template role when bytes equal the default slot', (t) => {
  const { profile } = fixture(t);
  const reference = { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64) };
  const sources: RuntimeRecipeSources = {
    accountTemplateProfileId: () => 'native',
    currentForRecipe: () => assert.fail('retained view must not read current pointer'),
    resolveRecipe: (_reference, _scope, _cwd, recipe) => recipe,
  };
  assert.deepEqual(
    profile.runtime!.providerTemplates![0],
    profile.runtime!.accountTemplates![0]!.template
  );
  const view = runtimeAccountTemplateViewForReference(profile, reference, sources)!;
  assert.equal(view.templates[0]!.accountBinding, 'native');
  assert.deepEqual(
    runtimeRecipeRawSelection(view.profile.runtime, 'TEST-new', 'lead', 'opencode').slot,
    { kind: 'account-template', index: 0, profileId: 'native' }
  );
});

test('selected proofs stay strict by provider and retain actual Header identity', async (t) => {
  const { profile, header, root } = fixture(t);
  const view = captureRuntimeAccountTemplateView(profile, 'managed');
  const proof = await PreparedRuntimeRecipeTemplates.prepare({
    templates: view.templates,
    identity: header,
    assertCurrent: view.assertCurrent,
  });
  assert.match(proof.fingerprint(view.templates[0]!), /^[a-f0-9]{64}$/);
  assert.throws(() => proof.fingerprint(profile.runtime!.providerTemplates![0]!));
  await assert.rejects(
    PreparedRuntimeRecipeTemplates.prepare({
      templates: [...view.templates, ...view.templates],
      identity: header,
      assertCurrent() {},
    })
  );
  mkdirSync(join(root, 'other'), { mode: 0o700 });
  const other = new FileHostFingerprintIdentity(
    join(root, 'other'),
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId },
    () => {}
  ).createInitial(() => {});
  assert.throws(() => proof.assertHeader(other));
});

test('draft digest and captured source use selected account before Header and original guards remain live', async (t) => {
  const { profile, header, root } = fixture(t);
  const seen: RuntimeSourceRecipeSelection['slot'][] = [];
  const sources: RuntimeRecipeSources = {
    captureRecipeSelection: (selection) => {
      seen.push(selection.slot);
      return {
        reference: {
          sourceId: (selection.slot.kind === 'account-template' &&
          selection.slot.profileId === 'managed'
            ? 'b'
            : 'a'
          ).repeat(64),
          revision: 'c'.repeat(64),
        },
        assertCurrent() {},
      };
    },
    assertRecipeSelection() {},
    assertRecipeOriginal() {},
    prepareRecipeSelection: () => ({
      result: Promise.resolve({ assertCurrent() {} }),
      settlement: Promise.resolve({ confirmed: true }),
    }),
    resolvePreparedRecipe: (_original, recipe) => structuredClone(recipe),
    currentForRecipe: () => assert.fail('draft owns its original source'),
    resolveRecipe: (_reference, _scope, _cwd, recipe) => structuredClone(recipe),
  };
  const input = {
    preparationId: 'TEST-preparation',
    draft: {
      contextId: 'TEST-context',
      teamName: 'TEST-created',
      savedSettings: {
        cwd: root,
        providerId: 'opencode',
        model: 'test/TEST-model',
        prompt: 'TEST prompt',
      },
      members: [],
    },
  };
  const prepare = async (profileId: string) =>
    captureCreateTeamDraft(
      profile,
      { ...input, managementProfileId: profileId },
      () => {
        assert.equal(seen.at(-1)?.kind, 'account-template');
        return header;
      },
      () => {},
      false,
      sources,
      undefined,
      undefined,
      async (_providers, current, _descriptor, view) =>
        PreparedRuntimeRecipeTemplates.prepare({
          templates: view!.templates,
          identity: header,
          assertCurrent: view!.assertCurrent,
          assertPreparationCurrent: current,
        })
    );
  const managed = await prepare('managed');
  const native = await prepare('native');
  assert.notEqual(managed.draftDigest, native.draftDigest);
  assert.equal(managed.selections[0]!.recipe.accountBinding, 'managed');
  assert.equal(native.selections[0]!.recipe.accountBinding, 'native');
  assert.equal(managed.sourceSelections[0]!.sourceId, 'b'.repeat(64));
  profile.runtime!.accountTemplates![1]!.template.environment.TEST_MUTATION = 'changed';
  assert.throws(() => managed.assertCurrent());
});

test('fresh capture and cold restoration bind identical account recipes using only retained source references', async (t) => {
  const { profile, header, root } = fixture(t);
  const { prepareRuntimeCaptureProfiles } =
    await import('../dist/composition/createRuntimeTeamLaunch.js');
  const reference = { sourceId: 'b'.repeat(64), revision: 'c'.repeat(64) };
  const seen: RuntimeSourceRecipeSelection['slot'][] = [];
  const sources: RuntimeRecipeSources = {
    accountTemplateProfileId: (value) => {
      assert.deepEqual(value, reference);
      return 'managed';
    },
    captureRecipeSelection: (selection) => {
      seen.push(selection.slot);
      return { reference, assertCurrent() {} };
    },
    assertRecipeSelection() {},
    assertRecipeOriginal() {},
    prepareRecipeSelection: () => ({
      result: Promise.resolve({ assertCurrent() {} }),
      settlement: Promise.resolve({ confirmed: true }),
    }),
    resolvePreparedRecipe: (_original, recipe) => structuredClone(recipe),
    currentForRecipe: () => assert.fail('capture owns its original source'),
    resolveRecipe: (_reference, _scope, _cwd, recipe) => structuredClone(recipe),
  };
  const team = {
    definition: {
      members: [],
      grants: [],
      binding: { backendId: 'TEST-owner', teamId: 'TEST-created', teamName: 'TEST-created' },
      scope: {
        teamId: 'TEST-created',
        projectId: 'TEST-context',
        workspaceId: 'TEST-context',
        runId: 'TEST-run',
        memberId: 'user',
        generation: '1',
      },
    },
  };
  const view = captureRuntimeAccountTemplateView(profile, 'managed');
  const common = {
    team,
    sources,
    captureFingerprintIdentity: () => header,
    prepareTemplates: async (
      _providers: readonly ('claude' | 'codex' | 'opencode')[],
      current: () => void,
      _descriptor: unknown,
      selected?: ReturnType<typeof captureRuntimeAccountTemplateView>
    ) =>
      PreparedRuntimeRecipeTemplates.prepare({
        templates: selected!.templates,
        identity: header,
        assertCurrent: selected!.assertCurrent,
        assertPreparationCurrent: current,
      }),
    assertStableOriginal() {},
    assertPreparationCurrent() {},
  };
  const fresh = await prepareRuntimeCaptureProfiles({
    ...common,
    profile: view.profile,
    mode: 'model-preflight',
    source: {
      commandId: 'TEST-capture',
      rosterCommandId: 'TEST-roster',
      configurationRevision: 'd'.repeat(64),
      savedSettings: {
        cwd: root,
        providerId: 'opencode',
        model: 'test/TEST-model',
        prompt: 'TEST prompt',
      },
      members: [{ memberId: 'lead', name: 'team-lead', role: 'lead', settings: {} }],
    },
  });
  assert.equal(fresh.profiles[0]!.accountBinding, 'managed');
  assert.deepEqual(fresh.source.recipeSources, [{ ...reference, memberId: 'lead' }]);
  assert.equal(Object.hasOwn(fresh.source, 'managementProfileId'), false);
  captureRuntimeAccountTemplateView(profile, 'native');
  const restored = await prepareRuntimeCaptureProfiles({
    ...common,
    profile,
    source: fresh.source,
    mode: 'model-preflight',
    readOriginal: () => fresh.source,
  });
  assert.equal(restored.profiles[0]!.accountBinding, 'managed');
  assert.equal(restored.profiles[0]!.environment.XDG_CONFIG_HOME, join(root, 'managed'));
  assert.deepEqual(restored.source, fresh.source);
  assert.ok(seen.every((slot) => slot.kind === 'account-template' && slot.profileId === 'managed'));
});

test('cold restoration proves a retained reference through its selected original, not the all-history reader', async (t) => {
  const { profile, header, root } = fixture(t);
  const { prepareRuntimeCaptureProfiles } =
    await import('../dist/composition/createRuntimeTeamLaunch.js');
  const reference = { sourceId: 'b'.repeat(64), revision: 'c'.repeat(64) };
  let legacyReads = 0;
  const sources: RuntimeRecipeSources = {
    accountTemplateProfileId: () => 'managed',
    captureRecipeSelection: () => ({ reference, assertCurrent() {} }),
    assertRecipeSelection() {},
    assertRecipeOriginal() {},
    prepareRecipeSelection: () => ({
      result: Promise.resolve({ assertCurrent() {} }),
      settlement: Promise.resolve({ confirmed: true }),
    }),
    resolvePreparedRecipe: (_original, recipe) => structuredClone(recipe),
    currentForRecipe: () => assert.fail('restore owns its original source'),
    resolveRecipe: (_reference, _scope, _cwd, recipe) => structuredClone(recipe),
    // The legacy reader holds on a cold Host: only a full all-history initialization releases it.
    assertReferenceAvailable: () => {
      legacyReads += 1;
      throw new TeamLaunchError('hold', 'legacy-reader-uninitialized');
    },
  };
  const team = {
    definition: {
      members: [],
      grants: [],
      binding: { backendId: 'TEST-owner', teamId: 'TEST-created', teamName: 'TEST-created' },
      scope: {
        teamId: 'TEST-created',
        projectId: 'TEST-context',
        workspaceId: 'TEST-context',
        runId: 'TEST-run',
        memberId: 'user',
        generation: '1',
      },
    },
  };
  const common = {
    team,
    sources,
    captureFingerprintIdentity: () => header,
    prepareTemplates: async (
      _providers: readonly ('claude' | 'codex' | 'opencode')[],
      current: () => void,
      _descriptor: unknown,
      selected?: ReturnType<typeof captureRuntimeAccountTemplateView>
    ) =>
      PreparedRuntimeRecipeTemplates.prepare({
        templates: selected!.templates,
        identity: header,
        assertCurrent: selected!.assertCurrent,
        assertPreparationCurrent: current,
      }),
    assertStableOriginal() {},
    assertPreparationCurrent() {},
  };
  const view = captureRuntimeAccountTemplateView(profile, 'managed');
  const fresh = await prepareRuntimeCaptureProfiles({
    ...common,
    profile: view.profile,
    mode: 'model-preflight',
    source: {
      commandId: 'TEST-capture',
      rosterCommandId: 'TEST-roster',
      configurationRevision: 'd'.repeat(64),
      savedSettings: {
        cwd: root,
        providerId: 'opencode',
        model: 'test/TEST-model',
        prompt: 'TEST prompt',
      },
      members: [{ memberId: 'lead', name: 'team-lead', role: 'lead', settings: {} }],
    },
  });
  const restored = await prepareRuntimeCaptureProfiles({
    ...common,
    profile,
    mode: 'restore',
    source: fresh.source,
    readOriginal: () => fresh.source,
  });
  assert.equal(restored.profiles.length, 1);
  assert.equal(legacyReads, 0);
});

test('variant raw custody requires an exact publication and legacy template slots retain absence semantics', async (t) => {
  const { profile, root } = fixture(t);
  const { captureRuntimeSourceRecipeOriginalInput } =
    await import('../dist/composition/runtimeSourceGrantAuthority.js');
  const { PreparedRuntimeSourceSeeds } =
    await import('../dist/composition/PreparedRuntimeSourceSeed.js');
  const empty = { schemaVersion: 1 as const, records: [], current: [] };
  const ports = {
    profile,
    originalProfile: structuredClone(profile),
    proofs: new PreparedRuntimeSourceSeeds(),
    assertCurrent() {},
    captureHistory: () => ({ index: empty, rows: [], assertCurrent: () => undefined, observeCurrent: () => empty }),
    captureOriginalFingerprintIdentity: undefined,
    assertQualification() {},
    resolveRecipe: (_record: unknown, _seed: unknown, recipe: RuntimeMemberProfile) => recipe,
  };
  const selection = {
    scope: { teamId: 'TEST-new', projectId: 'TEST-context', workspaceId: 'TEST-context' },
    projectPath: root,
    selection: { kind: 'current' as const },
  };
  const missingManaged = captureRuntimeSourceRecipeOriginalInput(ports, {
    ...selection,
    slot: { kind: 'account-template', index: 1, profileId: 'managed' },
  });
  assert.equal(missingManaged.reference, undefined);
  assert.equal(missingManaged.recipe.accountBinding, 'managed');
  assert.throws(() =>
    captureRuntimeSourceRecipeOriginalInput(ports, {
      ...selection,
      slot: { kind: 'account-template', index: 0, profileId: 'managed' },
    })
  );
  const legacy = captureRuntimeSourceRecipeOriginalInput(ports, {
    ...selection,
    slot: { kind: 'template', index: 0 },
  });
  assert.equal(legacy.reference, undefined);
  assert.equal(legacy.recipe.accountBinding, 'native');
});

test('a source selection refused inside a check bracket stays refused after the index recovers', async (t) => {
  const { profile, root } = fixture(t);
  const { captureRuntimeSourceRecipeOriginalInput } =
    await import('../dist/composition/runtimeSourceGrantAuthority.js');
  const { PreparedRuntimeSourceSeeds } =
    await import('../dist/composition/PreparedRuntimeSourceSeed.js');
  const empty = { schemaVersion: 1 as const, records: [], current: [] };
  let broken = false;
  const ports = {
    profile,
    originalProfile: structuredClone(profile),
    proofs: new PreparedRuntimeSourceSeeds(),
    assertCurrent() {},
    captureHistory: () => ({
      index: empty,
      rows: [],
      assertCurrent: () => undefined,
      observeCurrent: () => {
        if (broken) throw new Error('index lost');
        return empty;
      },
    }),
    captureOriginalFingerprintIdentity: undefined,
    assertQualification() {},
    resolveRecipe: (_record: unknown, _seed: unknown, recipe: RuntimeMemberProfile) => recipe,
  };
  const original = captureRuntimeSourceRecipeOriginalInput(ports, {
    scope: { teamId: 'TEST-new', projectId: 'TEST-context', workspaceId: 'TEST-context' },
    projectPath: root,
    selection: { kind: 'current' as const },
    slot: { kind: 'account-template', index: 1, profileId: 'managed' },
  });
  assert.throws(() =>
    withCheckBracket(() => {
      original.assertCurrent();
      broken = true;
      // The repeat is skipped; only the closing phase observes the lost index.
      original.assertCurrent();
    })
  );
  broken = false;
  assert.throws(() => original.assertCurrent(), { code: 'held' }, 'the refusal is sticky');
});

test('retained accounts equal to the old provider template retain their historical raw slot', (t) => {
  const { profile } = fixture(t);
  const sources: RuntimeRecipeSources = {
    accountTemplateProfileId: () => 'native',
    currentForRecipe: () => assert.fail('retained originals never read current'),
    resolveRecipe: (_reference, _scope, _cwd, recipe) => recipe,
  };
  const view = runtimeAccountTemplateViewForReference(
    profile,
    { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64) },
    sources
  );
  assert.ok(view);
  assert.deepEqual(view.templates[0]?.accountBinding, 'native');
  assert.deepEqual(
    runtimeRecipeRawSelection(profile.runtime, 'TEST-new', 'lead', 'opencode').slot,
    { kind: 'template', index: 0 }
  );
});
