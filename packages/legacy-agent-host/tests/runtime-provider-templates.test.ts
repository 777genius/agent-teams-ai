import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { prepareRuntimeProfileFixture, prepareRuntimeTemplateFixture } from './fixtures/prepared-runtime-templates.ts';

import {
  captureRuntimeSource,
  captureRuntimeSourceMaterial,
  compileRuntimeCapture,
  runtimeCaptureSourceSchema,
  runtimeCaptureUsesTemplates,
} from '../dist/composition/runtimeCaptureSource.js';
import { nativeMemberRuntimeCaptureSchema } from '../dist/composition/nativeMemberRuntimeCapture.js';
import { resolveRuntimeRecipe } from '../dist/composition/runtimeRecipe.js';
import { runtimeProfileSchema } from '../dist/composition/runtimeProfile.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { TeamRosterConfiguration } from '../dist/team/rosterContracts.js';
import type { RuntimeCaptureSource } from '../dist/composition/runtimeCaptureSource.js';

const limits = {
  queuedInputs: 8,
  inputBytes: 4096,
  outputBytes: 8192,
  outputEvents: 128,
  pendingInteractions: 8,
  timeoutMs: 1000,
};
function claude(memberId = 'lead'): RuntimeMemberProfile {
  return {
    provider: 'claude',
    teamId: 'TEST-team',
    memberId,
    principalId: `TEST-${memberId}-principal`,
    sessionId: `TEST-${memberId}-session`,
    generation: 0,
    configRevision: 'TEST-original',
    model: 'TEST-claude-model',
    accountBinding: `TEST-${memberId}-account`,
    cwd: '/TEST/private-cwd',
    environment: { HOME: '/TEST/private-home', CLAUDE_CONFIG_DIR: '/TEST/private-config' },
    executable: { path: '/TEST/claude', sha256: 'a'.repeat(64) },
    nativeTools: ['Read'],
    autoAllowedTools: ['Read'],
    limits,
  };
}
function codex(): RuntimeMemberProfile {
  return {
    provider: 'codex',
    protocolRevision: '0.162.0',
    teamId: 'TEST-template-team',
    memberId: 'TEST-template-member',
    principalId: 'TEST-template-principal',
    sessionId: 'TEST-template-session',
    generation: 0,
    configRevision: 'TEST-template-revision',
    model: 'TEST-codex-default',
    accountBinding: 'TEST-codex-template-account',
    cwd: '/TEST/template-cwd',
    environment: {
      HOME: '/TEST/codex-home',
      CODEX_HOME: '/TEST/codex-config',
      TEST_PRIVATE: 'private-value',
    },
    executable: { path: '/TEST/codex', sha256: 'b'.repeat(64) },
    limits,
    nativeOptions: { approvalPolicy: 'on-request', sandbox: 'workspace-write' },
  };
}
async function fixture(t: TestContext) {
  const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-team' };
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    principalId: 'TEST-human',
    owner: {
      ownerId: 'TEST-owner',
      revision: 'TEST-revision',
      storageRoot: '/TEST/store',
      profileId: 'TEST-profile',
      protocolVersion: 1,
      buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64),
      hostEntrySha256: 'b'.repeat(64),
    },
    runtime: { members: [claude()], providerTemplates: [codex()] },
    teams: [
      {
        binding,
        scope: {
          projectId: 'TEST-project',
          workspaceId: 'TEST-workspace',
          teamId: binding.teamId,
          runId: 'TEST-run',
          memberId: 'lead',
          generation: '0',
        },
        members: [{ memberId: 'lead', name: 'captain', role: 'lead' }],
        grants: [],
      },
    ],
  };
  const roster: TeamRosterConfiguration = {
    revision: 'c'.repeat(64),
    savedSettings: { cwd: '/TEST/project' },
    removedMembers: [],
    members: [
      { memberId: 'lead', name: 'captain', role: 'lead', settings: {} },
      { memberId: 'new-member', name: 'worker', role: 'member', settings: { providerId: 'codex' } },
    ],
  };
  const team = { definition: profile.teams[0]! };
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-runtime-provider-templates-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const expected = { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId };
  new FileHostFingerprintIdentity(root, expected, () => {}).createInitial(() => {});
  const captureIdentity = () => {
    const identity = new FileHostFingerprintIdentity(root, expected, () => {}).readExisting();
    assert.ok(identity);
    return identity;
  };
  const templates = await prepareRuntimeTemplateFixture(profile, captureIdentity);
  assert.ok(templates);
  const prepareProfiles = async (selected = profile, selectedTemplates = templates) =>
    prepareRuntimeProfileFixture(captureRuntimeSourceMaterial(selected, team, 'TEST-capture',
      'TEST-roster', roster, { templates: selectedTemplates }).recipes, captureIdentity);
  let context = await prepareProfiles();
  let original: RuntimeCaptureSource | undefined;
  const capture = () => {
    const source = captureRuntimeSource(profile, team, 'TEST-capture', 'TEST-roster', roster,
      { templates, ...context });
    original = structuredClone(source);
    return source;
  };
  const readOriginal = () => {
    assert.ok(original, 'TEST capture must precede reconstruction');
    return structuredClone(original);
  };
  const compile = (source: RuntimeCaptureSource, selected = profile) =>
    compileRuntimeCapture(selected, team, source, 'launch', undefined, templates,
      { ...context, readOriginal });
  return { profile, roster, team, capture, compile, templates, captureIdentity, prepareProfiles, readOriginal,
    prepareCapture: async () => { context = await prepareProfiles(); },
    recipeDigest: (recipe: RuntimeMemberProfile) => context.profileIdentity(recipe).digest(recipe),
    headerBytes: () => readFileSync(join(root, '.host-fingerprint-identity.json')) };
}
const refusal = (code: string, reason: string) => (error: unknown) =>
  error instanceof TeamLaunchError && error.code === code && error.reason === reason;

test('a saved definition without a workspace cannot read runtime sources until an explicit project is selected', async t => {
  const f = await fixture(t), runtime = f.profile.runtime;
  let sourceReads = 0;
  Object.defineProperty(f.profile, 'runtime', { configurable: true, get() {
    sourceReads++;
    throw new Error('TEST runtime source read before workspace admission');
  } });
  f.roster.savedSettings!.cwd = '';
  assert.throws(f.capture, refusal('invalid', 'workspace-invalid'));
  assert.equal(sourceReads, 0);
  for (const schema of [runtimeCaptureSourceSchema.shape.savedSettings, nativeMemberRuntimeCaptureSchema.shape.savedSettings]) {
    assert.equal(schema.safeParse({ cwd: '' }).success, false);
    assert.equal(schema.safeParse({ cwd: '/TEST/explicit-project' }).success, true);
  }
  Object.defineProperty(f.profile, 'runtime', { configurable: true, value: runtime });
  f.roster.savedSettings!.cwd = '/TEST/explicit-project';
  await f.prepareCapture();
  const compiled = f.compile(f.capture());
  assert.equal(compiled.profiles.length, 2);
  assert.ok(compiled.profiles.every(profile => profile.cwd === '/TEST/explicit-project'));
});

test('fresh roster member compiles only its explicit private provider template and binds target identities', async t => {
  const f = await fixture(t),
    source = f.capture();
  const before = structuredClone(f.profile);
  const compiled = f.compile(source);
  const selected = compiled.profiles[1]!;
  assert.equal(selected.provider, 'codex');
  assert.equal(selected.teamId, 'TEST-team');
  assert.equal(selected.memberId, 'new-member');
  assert.equal(selected.accountBinding, 'TEST-codex-template-account');
  assert.deepEqual(selected.environment, codex().environment);
  assert.deepEqual(selected.executable, codex().executable);
  assert.equal(selected.cwd, '/TEST/project');
  assert.equal(selected.model, 'TEST-codex-default');
  assert.notEqual(selected.principalId, codex().principalId);
  assert.notEqual(selected.sessionId, codex().sessionId);
  assert.equal(compiled.registration.members[1]!.memberId, 'new-member');
  assert.deepEqual(
    f.compile(structuredClone(source), structuredClone(f.profile)),
    compiled
  );
  assert.deepEqual(f.profile, before);
  const publicSource = JSON.stringify(source);
  for (const privateValue of ['private-value', '/TEST/codex-home', 'TEST-codex-template-account'])
    assert.equal(publicSource.includes(privateValue), false);
});

test('saved lead provider change and teammate inheritance use explicit templates without borrowing member accounts', async t => {
  const f = await fixture(t);
  f.roster.savedSettings!.providerId = 'codex';
  f.roster.savedSettings!.model = 'TEST-selected-model';
  f.roster.members[1]!.settings = {};
  await f.prepareCapture();
  const compiled = f.compile(f.capture());
  for (const selected of compiled.profiles) {
    assert.equal(selected.provider, 'codex');
    assert.equal(selected.accountBinding, 'TEST-codex-template-account');
    assert.equal(selected.model, 'TEST-selected-model');
  }
  assert.notEqual(compiled.profiles[0]!.sessionId, compiled.profiles[1]!.sessionId);
  delete f.roster.savedSettings!.providerId;
  f.roster.members[0]!.settings.providerId = 'codex';
  await f.prepareCapture();
  assert.equal(
    f.compile(f.capture()).profiles[0]!.provider,
    'codex'
  );
});

test('same-provider exact member recipe keeps its private account and defaults ahead of templates', async t => {
  const f = await fixture(t);
  f.roster.members.pop();
  const exact = f.profile.runtime!.members[0]!;
  f.profile.runtime!.providerTemplates!.push({
    ...claude('template'),
    accountBinding: 'TEST-other-account',
  });
  await f.prepareCapture();
  const source = f.capture();
  assert.equal(source.mcpCaptureVersion, 1);
  assert.equal(
    source.members[0]!.recipeDigest,
    f.recipeDigest({ ...exact, capturedMcpServers: {} })
  );
  const selected = f.compile(source).profiles[0]!;
  assert.equal(selected.accountBinding, exact.accountBinding);
  assert.deepEqual(selected.environment, exact.environment);
  assert.equal(selected.model, exact.model);
});

test('missing or ambiguous templates refuse; another team member is never an implicit template', async t => {
  const f = await fixture(t);
  f.profile.runtime!.members.push({ ...codex(), teamId: 'TEST-other-team' });
  delete f.profile.runtime!.providerTemplates;
  assert.throws(f.capture, refusal('invalid', 'runtime-recipe-unconfigured'));
  f.roster.savedSettings!.providerId = 'codex';
  assert.throws(f.capture, refusal('invalid', 'runtime-recipe-provider-unconfigured'));
  f.profile.runtime!.providerTemplates = [codex(), codex()];
  assert.equal(runtimeProfileSchema.safeParse(f.profile.runtime).success, false);
  assert.throws(f.capture, refusal('invalid', 'runtime-template-ambiguous'));
  assert.equal(
    runtimeProfileSchema.safeParse({ members: [], providerTemplates: [codex()] }).success,
    true
  );
  assert.equal(runtimeProfileSchema.safeParse({ members: [] }).success, false);
});

test('cold reconstruction refuses replaced or removed template and altered provider selection', async t => {
  const f = await fixture(t),
    source = f.capture();
  for (const change of [
    (profile: TeamHostProfile) => {
      profile.runtime!.providerTemplates![0]!.accountBinding = 'TEST-replaced';
    },
    (profile: TeamHostProfile) => {
      profile.runtime!.providerTemplates![0]!.environment.CODEX_HOME = '/TEST/new-home';
    },
    (profile: TeamHostProfile) => {
      profile.runtime!.providerTemplates![0]!.model = 'TEST-new-default';
    },
    (profile: TeamHostProfile) => {
      profile.runtime!.providerTemplates = [];
    },
  ]) {
    const changed = structuredClone(f.profile);
    change(changed);
    assert.throws(
      () => f.compile(source, changed),
      refusal('hold', 'capture-recipe-changed')
    );
  }
  const altered = structuredClone(source);
  altered.members[1]!.settings.providerId = 'anthropic';
  assert.throws(
    () => f.compile(altered),
    refusal('hold', 'capture-recipe-changed')
  );
});

test('resolver can bind an explicitly selected template to a newly created Team without static members', async t => {
  const f = await fixture(t);
  const selected = resolveRuntimeRecipe(
    { members: [], providerTemplates: [codex()] },
    'TEST-new-team',
    'TEST-new-lead',
    'codex', false, f.templates
  );
  assert.equal(selected.teamId, 'TEST-new-team');
  assert.equal(selected.memberId, 'TEST-new-lead');
  assert.equal(selected.accountBinding, 'TEST-codex-template-account');
  assert.throws(
    () =>
      resolveRuntimeRecipe(
        { members: [], providerTemplates: [codex()] },
        'TEST-new-team',
        'TEST-new-lead'
      ),
    refusal('invalid', 'runtime-recipe-unconfigured')
  );
});


test('saved ordered argv enters private recipe digest and final captured configuration', async t => {
  const f = await fixture(t);
  f.roster.members = f.roster.members.slice(0, 1);
  f.roster.savedSettings!.extraCliArgs = '--max-turns 5 --json-schema "" --max-turns=7';
  await f.prepareCapture();
  const source = f.capture();
  const selected = f.compile(source).profiles[0]!;
  assert.deepEqual(selected.extraArgs, ['--max-turns', '5', '--json-schema', '', '--max-turns=7']);
  const before = selected.configRevision;
  f.roster.savedSettings!.extraCliArgs = '--max-turns 6';
  await f.prepareCapture();
  const changed = f.capture();
  const after = f.compile(changed).profiles[0]!;
  assert.notEqual(source.members[0]!.recipeDigest, changed.members[0]!.recipeDigest);
  assert.notEqual(before, after.configRevision);
  assert.throws(() => f.compile({ ...source, savedSettings: f.roster.savedSettings! }));
  assert.equal(JSON.stringify(selected.extraArgs).includes('json-schema'), true);
});

test('empty saved argv preserves original recipe and provider-incompatible flags never disappear', async t => {
  const f = await fixture(t);
  const before = f.capture();
  f.roster.savedSettings!.extraCliArgs = '  ';
  assert.deepEqual(f.capture().members.map(row => row.recipeDigest), before.members.map(row => row.recipeDigest));
  f.roster.savedSettings!.extraCliArgs = '--max-turns 5';
  assert.throws(() => f.capture(), error => error instanceof TeamLaunchError && error.code === 'invalid');
});


test('versioned runtime selection stays configured and cannot adopt an existing native provider', async t => {
  const f = await fixture(t);
  f.roster.savedSettings!.runtimeSelectionVersion = 1;
  assert.throws(() => f.capture(), refusal('invalid', 'runtime-selection-required'));
  f.roster.savedSettings!.providerId = 'anthropic';
  const source = f.capture();
  assert.equal(source.savedSettings.runtimeSelectionVersion, 1);
  const selected = f.compile(source).profiles[0]!;
  assert.equal(selected.provider, 'claude');
  assert.equal(source.savedSettings.providerId, 'anthropic');
});

test('protected capture retains one Header descriptor across cold reconstruction and refuses a foreign proof', async t => {
  const f = await fixture(t), source = f.capture(), before = f.headerBytes();
  assert.deepEqual(source.templateIdentity, { version: 2, fingerprintKdf: f.templates.fingerprintKdf });
  const bytes = JSON.stringify(source), coldProfile = structuredClone(f.profile);
  const reopened = await prepareRuntimeTemplateFixture(coldProfile, f.captureIdentity);
  assert.ok(reopened);
  assert.notEqual(reopened, f.templates);
  const coldContext = await f.prepareProfiles(coldProfile, reopened);
  assert.deepEqual(compileRuntimeCapture(coldProfile, f.team, structuredClone(source), 'launch', undefined, reopened,
    { ...coldContext, readOriginal: f.readOriginal }),
    f.compile(source));
  assert.throws(() => compileRuntimeCapture(coldProfile, f.team, source), refusal('hold', 'capture-recipe-changed'));
  const foreign = await fixture(t);
  assert.notEqual(foreign.templates.fingerprintKdf.salt, f.templates.fingerprintKdf.salt);
  assert.throws(() => compileRuntimeCapture(coldProfile, f.team, source, 'launch', undefined, foreign.templates),
    refusal('hold', 'capture-recipe-changed'));
  assert.equal(JSON.stringify(source), bytes);
  assert.equal(f.headerBytes().equals(before), true);
});

test('an exact member capture remains usable when an unused template proof is unavailable', async t => {
  const f = await fixture(t), exact = structuredClone(f.profile.runtime!.members[0]!);
  f.roster.members.pop();
  f.profile.runtime!.providerTemplates![0]!.accountBinding = 'TEST-unavailable-unused-template';
  assert.throws(() => f.templates.assertCurrent(), refusal('hold', 'TEST-template-original-changed'));
  assert.equal(runtimeCaptureUsesTemplates(f.profile, f.team.definition.binding.teamId, f.roster), false);
  await f.prepareCapture();
  const source = f.capture();
  assert.equal(source.templateIdentity, undefined);
  assert.equal(f.compile(source).profiles[0]!.accountBinding, exact.accountBinding);
  assert.deepEqual(f.compile(source).profiles[0]!.environment, exact.environment);
  assert.throws(() => resolveRuntimeRecipe(f.profile.runtime, 'TEST-team', 'new-member', 'codex'),
    refusal('hold', 'runtime-template-unprepared'));
  assert.throws(() => f.templates.assertCurrent(), refusal('hold', 'runtime-template-original'));
});
