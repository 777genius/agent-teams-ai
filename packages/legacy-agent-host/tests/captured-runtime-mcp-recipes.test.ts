import assert from 'node:assert/strict';
import { createHash, Hash } from 'node:crypto';
import { test } from 'node:test';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import {
  PreparedRuntimeProfileIdentity,
  PreparedRuntimeRecipeTemplates,
} from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import { RuntimeSourceUnavailable } from '../dist/composition/runtimeSourceGrantAuthority.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import {
  prepareCapturedRuntimeMcpRecipes,
  loadCapturedRuntimeMcpRecipe,
  validateCapturedRuntimeMcpRecipe,
  capturedRuntimeMcpReferencesSchema,
  readCapturedRuntimeMcpRecipeArtifact,
} from '../dist/composition/capturedRuntimeMcpRecipes.js';
import { capturedMcpSourceCurrent } from '../dist/mcp-catalog/capturedSource.js';
import { captureRuntimeMcp } from '../dist/composition/captureRuntimeMcp.js';
import { inheritNativeMemberMcp } from '../dist/composition/inheritNativeMemberMcp.js';
import { verifyOpenCodeMcpPolicyPlugin } from '../dist/adapters/providers/openCodeMcpPolicy.js';
import { openCodeV2CapturedMcp } from '../dist/adapters/providers/OpenCodeV2CapturedMcp.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { PreparedHostLauncher } from '../dist/owned-process/HostWindowsLaunch.js';
import { qualifiedRuntimeSourceLauncher } from './fixtures/runtime-source-selection.ts';
import type { HostWindowsLaunch } from '../dist/owned-process/HostWindowsLaunch.js';
import type { ClaudeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { CodexMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { OpenCodeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { CodexConfiguredMcpCatalog } from '@agent-teams/provider-implementations/codex';
import type { RuntimeSourceProcessOrigin } from '../dist/composition/runtimeSourceProcessOrigin.js';

const V2_SUPPORTED =
  ['linux', 'darwin', 'win32'].includes(process.platform) &&
  ['x64', 'arm64'].includes(process.arch) &&
  !(process.platform === 'linux' && process.arch === 'arm64');

const isHeld = (error: unknown) =>
  error instanceof TeamLaunchError &&
  error.code === 'hold' &&
  error.reason === 'capture-runtime-mcp-recipe';
function fixture() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'TEST-codex-mcp-artifact-'));
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  const store = new TeamOwnerStore(root, 'TEST-catalog');
  const header = new FileHostFingerprintIdentity(
    root,
    { ownerId: 'TEST-owner', profileId: 'TEST-profile' },
    () => {}
  );
  const profile: CodexMemberProfile = {
    provider: 'codex',
    cwd,
    environment: { HOME: root, CODEX_HOME: root, PATH: '/usr/bin:/bin' },
    executable: { path: join(root, 'TEST-codex'), sha256: 'a'.repeat(64) },
    teamId: 'TEST-team',
    memberId: 'TEST-member',
    principalId: 'TEST-principal',
    sessionId: 'TEST-session',
    generation: 1,
    configRevision: 'TEST-config',
    model: 'TEST-model',
    accountBinding: 'TEST-account',
    protocolRevision: '0.162.0',
    nativeOptions: { approvalPolicy: 'never', sandbox: 'read-only' },
    limits: {
      queuedInputs: 1,
      inputBytes: 4096,
      outputBytes: 8192,
      outputEvents: 128,
      pendingInteractions: 2,
      timeoutMs: 1000,
    },
  };
  const catalog: CodexConfiguredMcpCatalog = {
    digest: 'b'.repeat(64),
    servers: [
      {
        name: 'TEST-plugin',
        enabled: true,
        transport: { type: 'stdio', command: '/TEST/private-command' },
      },
    ],
  };
  return {
    root,
    store,
    profile,
    catalog,
    header,
    prepareIdentity: (selected: RuntimeMemberProfile = profile) =>
      PreparedRuntimeProfileIdentity.prepare({
        profile: selected,
        identity: header.readExisting() ?? header.createInitial(() => {}),
        assertCurrent() {},
        assertPreparationCurrent() {},
      }),
    file: join(
      store.directory,
      `launches/mcp-recipes/${runtimeDigest(['TEST-command', profile.memberId])}.json`
    ),
    withAuthority: <T>(action: () => T) => store.fenced(action),
  };
}

test('new Codex MCP recipe capture forwards its exact retained Main owner to the finite catalog read', async (t) => {
  const f = fixture();
  const bytes = 'TEST inert Codex source; never executed\n';
  writeFileSync(f.profile.executable.path, bytes, { mode: 0o700 });
  f.profile.executable.sha256 = createHash('sha256').update(bytes).digest('hex');
  const marker = new Error('TEST original Main catalog port');
  let launchCurrent = true;
  const canLaunch = () => launchCurrent;
  let launcher: Awaited<ReturnType<typeof qualifiedRuntimeSourceLauncher>> | undefined;
  let reads = 0,
    ports = 0;
  try {
    const identity = await f.prepareIdentity();
    launcher = await qualifiedRuntimeSourceLauncher(
      f.root,
      f.header.readExisting()!,
      f.profile,
      () => identity.assertCurrent()
    );
    const { bridge: retained, prepared, origin } = launcher;
    const originalOrigin = structuredClone(origin);
    launcher.assertPreparedOrigin(originalOrigin);
    const copied = Object.assign(Object.create(Object.getPrototypeOf(prepared)), prepared);
    assert.throws(
      () => PreparedHostLauncher.require(retained, copied, originalOrigin),
      'A copied nominal cannot replace the completed bridge preparation'
    );
    if (origin.origin.kind !== 'runtime') assert.fail('TEST actual member source required');
    const wrongOrigins: RuntimeSourceProcessOrigin[] = [
      { ...origin, sourceId: '0'.repeat(64) },
      { ...origin, revision: '0'.repeat(64) },
      { ...origin, origin: { ...origin.origin, memberId: 'TEST-foreign-member' } },
      { ...origin, origin: { ...origin.origin, recipeIdentity: '0'.repeat(64) } },
    ];
    for (const wrong of wrongOrigins) assert.throws(() => launcher!.assertPreparedOrigin(wrong));
    launcher.assertPreparedOrigin(originalOrigin);
    const selected = captureRuntimeMcp({
      recipes: [f.profile],
      savedCwd: f.profile.cwd,
      members: [{ role: 'lead', settings: {} }],
    });
    t.mock.method(
      retained,
      'port',
      (
        ...[profile, current, captureCurrent, processOrigin, proof]: Parameters<
          HostWindowsLaunch['port']
        >
      ) => {
        ports++;
        assert.deepEqual(profile, selected[0]);
        assert.equal(current(), true);
        launchCurrent = false;
        try {
          assert.equal(current(), false);
        } finally {
          launchCurrent = true;
        }
        assert.equal(current(), true);
        assert.equal(captureCurrent, undefined);
        assert.deepEqual(processOrigin, originalOrigin);
        assert.equal(proof, prepared);
        PreparedHostLauncher.require(retained, proof, processOrigin);
        launcher!.assertPreparedOrigin(processOrigin!);
        throw marker; // Refuse before CapturedProcess construction or any executable access/allocation.
      }
    );
    const references = await prepareCapturedRuntimeMcpRecipes({
      store: f.store,
      commandId: 'TEST-command',
      baseRecipes: [f.profile],
      selectedRecipes: selected,
      assertCurrent() {},
      withAuthority: f.withAuthority,
      profileIdentity: () => identity,
      retainedWindowsLaunch: retained,
      preparedLauncher: () => prepared,
      processOrigin: () => origin,
      readCatalog: async (profile, current, _signal, createProcess) => {
        reads++;
        current();
        assert.ok(createProcess);
        origin.revision = 'f'.repeat(64); // Later caller mutation cannot replace the captured source.
        assert.throws(
          () => createProcess(profile, canLaunch),
          (error) => error === marker
        );
        return f.catalog;
      },
    });
    assert.equal(reads, 1);
    assert.equal(ports, 1);
    assert.equal(references.length, 1);
    await prepareCapturedRuntimeMcpRecipes({
      store: f.store,
      commandId: 'TEST-command',
      baseRecipes: [f.profile],
      selectedRecipes: selected,
      assertCurrent() {},
      withAuthority: f.withAuthority,
      profileIdentity: () => identity,
      retainedWindowsLaunch: retained,
      processOrigin: () => assert.fail('Retained recipe cannot replace its original source'),
      preparedLauncher: () => assert.fail('Retained recipe cannot repeat launcher preparation'),
      readCatalog: async () => assert.fail('Retained recipe cannot repeat native IO'),
    });
    assert.equal(reads, 1);
    assert.equal(ports, 1);
  } finally {
    try {
      await launcher?.close();
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }
});

function nativeV2(f: ReturnType<typeof fixture>): OpenCodeMemberProfile {
  const profile = runtimeMemberProfileSchema.parse({
    ...f.profile,
    provider: 'opencode',
    nativeGeneration: 'v2',
    protocolRevision: '2.1.4',
    executable: { path: join(f.root, 'TEST-bun'), sha256: 'a'.repeat(64) },
    endpoint: 'http://127.0.0.1:19181',
    environment: {
      HOME: f.root,
      XDG_CONFIG_HOME: f.root,
      XDG_DATA_HOME: f.root,
      XDG_CACHE_HOME: f.root,
    },
    nativeOptions: { providerId: 'TEST-provider', agent: 'TEST-agent', toolApprovalMode: 'manual' },
    embedded: {
      version: '2.1.4',
      directory: f.root,
      manifestSha256: 'c'.repeat(64),
      platform: process.platform,
      arch: process.arch,
      externalDirectory: 'deny',
    },
  });
  assert.equal(profile.provider, 'opencode');
  if (profile.provider !== 'opencode') throw new Error('TEST V2 profile expected');
  return profile;
}

function publishedV2(f: ReturnType<typeof fixture>): OpenCodeMemberProfile {
  const { embedded: _embedded, ...profile } = nativeV2(f);
  return {
    ...profile,
    protocolRevision: '2.0.21',
    nativeSessionId: 'ses_TESTpublished',
    nativeOptions: { providerId: 'TEST-provider', agent: 'TEST-agent' },
  };
}

test(
  'V2 empty external MCP capture and cold private artifact retain the native recipe without V1 overlays',
  { skip: !V2_SUPPORTED },
  async (t) => {
    const f = fixture();
    t.after(() => rmSync(f.root, { recursive: true, force: true }));
    const v2 = nativeV2(f);
    const identity = await f.prepareIdentity(v2);
    const { embedded: _embedded, nativeGeneration: _generation, ...legacy } = v2;
    const v1: OpenCodeMemberProfile = {
      ...legacy,
      protocolRevision: '1.19.4',
      memberId: 'TEST-v1',
    };
    const captured = captureRuntimeMcp({
      recipes: [f.profile, v1, v2],
      savedCwd: f.profile.cwd,
      members: [
        { role: 'lead', settings: {} },
        { role: 'member', settings: {} },
        { role: 'member', settings: {} },
      ],
    });
    assert.deepEqual(captured[2], v2);
    assert.notEqual(captured[2], v2);
    const legacyCaptured = captured[1]!;
    assert.equal(legacyCaptured.provider, 'opencode');
    if (legacyCaptured.provider !== 'opencode') throw new Error('TEST V1 profile expected');
    assert.deepEqual(legacyCaptured.capturedMcpServers, {});
    assert(legacyCaptured.mcpPolicyPlugin);
    assert.equal(new URL(verifyOpenCodeMcpPolicyPlugin(legacyCaptured)).protocol, 'file:');

    const options = {
      store: f.store,
      commandId: 'TEST-command',
      baseRecipes: [v2],
      selectedRecipes: [captured[2]!],
      assertCurrent() {},
      withAuthority: f.withAuthority,
      profileIdentity: () => identity,
      readCatalog: async () => {
        throw new Error('TEST V2 must not use a V1/native Codex catalog');
      },
    };
    const refs = await prepareCapturedRuntimeMcpRecipes(options);
    assert.equal(refs.length, 1);
    const bytes = readFileSync(f.file, 'utf8');
    const artifact = JSON.parse(bytes);
    assert.deepEqual(artifact.overlay, { capturedMcpServers: {} });
    assert.equal(artifact.schemaVersion, 1);
    assert.deepEqual(
      loadCapturedRuntimeMcpRecipe(
        new TeamOwnerStore(f.root, 'TEST-catalog'),
        'TEST-command',
        v2,
        refs[0]!,
        false,
        identity
      ),
      v2
    );
    assert.deepEqual(await prepareCapturedRuntimeMcpRecipes(options), refs);
    assert.equal(readFileSync(f.file, 'utf8'), bytes);

    for (const overlay of [
      { capturedMcpServers: { agent_teams: { type: 'stdio', command: '/TEST/external' } } },
      { capturedMcpServers: {}, mcpPolicyPlugin: { path: '/TEST/plugin', sha256: 'd'.repeat(64) } },
      { capturedMcpServers: {}, capturedMcpCatalog: {} },
    ]) {
      const altered = { ...artifact, overlay };
      writeFileSync(f.file, JSON.stringify(altered));
      assert.throws(
        () =>
          loadCapturedRuntimeMcpRecipe(
            f.store,
            'TEST-command',
            v2,
            { memberId: v2.memberId, digest: runtimeDigest(altered) },
            false,
            identity
          ),
        isHeld
      );
    }
  }
);

test(
  'published V2 capture refuses external MCP selections and V1 overlays before an empty artifact can hide them',
  { skip: !V2_SUPPORTED },
  async (t) => {
    const f = fixture();
    t.after(() => rmSync(f.root, { recursive: true, force: true }));
    const v2 = publishedV2(f),
      servers = { TEST_external: { type: 'stdio' as const, command: '/TEST/external' } };
    const capture = (lead: CodexMemberProfile, selected = v2) =>
      captureRuntimeMcp({
        recipes: [lead, selected],
        savedCwd: lead.cwd,
        members: [
          { role: 'lead', settings: {} },
          { role: 'member', settings: {} },
        ],
      });
    assert.throws(() => capture({ ...f.profile, capturedMcpServers: servers }), {
      code: 'invalid',
      reason: 'member-mcp-configuration',
    });
    const config = join(f.root, 'TEST-empty-external-source.json');
    writeFileSync(config, JSON.stringify({ mcpServers: {} }));
    assert.throws(() => capture({ ...f.profile, mcpCatalogSource: { claudeConfigPath: config } }), {
      code: 'invalid',
      reason: 'member-mcp-configuration',
    });
    for (const overlay of [
      { capturedMcpServers: {} },
      { capturedMcpServers: servers },
      { capturedMcpSource: { userConfigPath: config, projectPath: f.profile.cwd } },
      { mcpPolicyPlugin: { path: join(f.root, 'TEST-not-loaded'), sha256: 'd'.repeat(64) } },
      { capturedMcpCatalog: {} },
    ]) {
      const selected = { ...v2, ...overlay };
      assert.throws(() => capture(f.profile, selected), {
        code: 'invalid',
        reason: 'member-mcp-configuration',
      });
      await assert.rejects(
        prepareCapturedRuntimeMcpRecipes({
          store: f.store,
          commandId: 'TEST-command',
          baseRecipes: [v2],
          selectedRecipes: [selected],
          assertCurrent() {},
          withAuthority: f.withAuthority,
        }),
        isHeld
      );
    }
    assert(!readdirSync(f.store.directory).includes('launches'));
  }
);

test(
  'published V2 lead refuses explicit external MCP policy even with no catalog or selected server',
  { skip: !V2_SUPPORTED },
  (t) => {
    const f = fixture();
    t.after(() => rmSync(f.root, { recursive: true, force: true }));
    const v2 = publishedV2(f);
    for (const mode of ['strictAllowlist', 'inheritScopes'] as const) {
      assert.throws(
        () =>
          captureRuntimeMcp({
            recipes: [v2],
            savedCwd: f.profile.cwd,
            members: [{ role: 'lead', settings: { mcpPolicy: { mode } } }],
          }),
        { code: 'invalid', reason: 'member-mcp-configuration' }
      );
    }
    for (const mode of ['inheritLead', 'appOnly'] as const) {
      assert.deepEqual(
        captureRuntimeMcp({
          recipes: [v2],
          savedCwd: f.profile.cwd,
          members: [{ role: 'lead', settings: { mcpPolicy: { mode } } }],
        }),
        [v2]
      );
    }
    assert(!readdirSync(f.store.directory).includes('launches'));
  }
);

test(
  'native member inheritance retains the lead selection on embedded V2; published V2 and unconfigured V1 stay held',
  { skip: !V2_SUPPORTED },
  (t) => {
    const f = fixture();
    t.after(() => rmSync(f.root, { recursive: true, force: true }));
    const v2 = nativeV2(f),
      empty = { ...f.profile, capturedMcpServers: {} };
    assert.deepEqual(inheritNativeMemberMcp(v2, empty), v2);
    assert.deepEqual(inheritNativeMemberMcp(v2, v2), v2);
    assert.deepEqual(inheritNativeMemberMcp(f.profile, v2), empty);
    assert.throws(() => inheritNativeMemberMcp(v2, f.profile), {
      code: 'hold',
      reason: 'native-member-mcp-source-changed',
    });
    const servers = { TEST_external: { type: 'stdio' as const, command: '/TEST/external' } };
    assert.deepEqual(inheritNativeMemberMcp(v2, { ...empty, capturedMcpServers: servers }), {
      ...v2,
      capturedMcpServers: servers,
    });
    assert.deepEqual(inheritNativeMemberMcp(v2, { ...v2, capturedMcpServers: {} }), v2);
    assert.deepEqual(inheritNativeMemberMcp({ ...v2, capturedMcpServers: {} }, empty), {
      ...v2,
      capturedMcpServers: {},
    });
    assert.throws(
      () => inheritNativeMemberMcp(publishedV2(f), { ...empty, capturedMcpServers: servers }),
      { code: 'hold', reason: 'native-member-mcp-source-changed' }
    );
  }
);

test(
  'embedded V2 uses the selected catalog and rejects normalized Team authority collisions',
  { skip: !V2_SUPPORTED },
  (t) => {
    const f = fixture();
    t.after(() => rmSync(f.root, { recursive: true, force: true }));
    const config = join(f.root, 'TEST-v2-mcp.json');
    writeFileSync(
      config,
      JSON.stringify({
        mcpServers: {
          'TEST.docs': { command: '/TEST/docs', args: ['original'], env: { TEST_AUTH: 'private' } },
          'TEST-remote': {
            type: 'sse',
            url: 'https://example.invalid/mcp',
            headers: { 'X-Test': 'original' },
          },
        },
      })
    );
    const v2 = { ...nativeV2(f), mcpCatalogSource: { claudeConfigPath: config } };
    const select = (
      settings: Parameters<typeof captureRuntimeMcp>[0]['members'][number]['settings']
    ) =>
      captureRuntimeMcp({
        recipes: [{ ...f.profile, capturedMcpServers: {} }, v2],
        savedCwd: v2.cwd,
        members: [
          { role: 'lead', settings: {} },
          { role: 'member', settings },
        ],
      })[1]!;
    const strict = select({ mcpPolicy: { mode: 'strictAllowlist', serverNames: ['test.docs'] } });
    assert.deepEqual(Object.keys(strict.capturedMcpServers!), ['TEST.docs']);
    assert.equal(capturedMcpSourceCurrent(strict), true);
    assert.deepEqual(openCodeV2CapturedMcp(strict.capturedMcpServers).servers['TEST.docs'], {
      type: 'local',
      command: ['/TEST/docs', 'original'],
      environment: { TEST_AUTH: 'private' },
      codemode: false,
    });
    const scoped = select({
      mcpPolicy: { mode: 'inheritScopes', scopes: { user: true, project: false, local: false } },
    });
    assert.deepEqual(openCodeV2CapturedMcp(scoped.capturedMcpServers).servers['TEST-remote'], {
      type: 'remote',
      url: 'https://example.invalid/mcp',
      headers: { 'X-Test': 'original' },
      oauth: false,
      codemode: false,
    });
    assert.deepEqual(select({ mcpPolicy: { mode: 'appOnly' } }).capturedMcpServers, {});
    const capacity = Object.fromEntries(
      Array.from({ length: 255 }, (_, i) => [
        `TEST-server-${i}`,
        { type: 'stdio' as const, command: '/TEST/never' },
      ])
    );
    assert.equal(openCodeV2CapturedMcp(capacity).names.length, 255);
    assert.throws(
      () =>
        openCodeV2CapturedMcp({
          ...capacity,
          'TEST-one-too-many': { type: 'stdio', command: '/TEST/never' },
        }),
      /server limit exceeded/
    );
    for (const name of ['agent_teams', 'agent-teams_extra', 'mcp__agent_teams__x', 'mcp', 'agent'])
      assert.throws(
        () => openCodeV2CapturedMcp({ [name]: { type: 'stdio', command: '/TEST/never' } }),
        /namespace conflicts/
      );
    assert.throws(
      () =>
        openCodeV2CapturedMcp({
          'TEST.docs': { type: 'stdio', command: '/TEST/one' },
          TEST_docs: { type: 'stdio', command: '/TEST/two' },
        }),
      /namespace conflicts/
    );
  }
);

test('actual private launch artifact keeps original native census while source references contain digest only', async (t) => {
  const secret = 'PRIVATE-mcp-recipe-environment-token', update = Hash.prototype.update;
  let ordinaryHashes = 0, rawProfileHashes = 0;
  const hashes = t.mock.method(Hash.prototype, 'update', function (
    this: import('node:crypto').Hash, ...args: Parameters<typeof update>
  ) {
    ordinaryHashes++;
    const data: unknown = args[0];
    const input = typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8') : '';
    if (input.includes(secret)) rawProfileHashes++;
    return Reflect.apply(update, this, args);
  });
  const f = fixture();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  f.profile.environment.TEST_TOKEN = secret;
  const identity = await f.prepareIdentity();
  let reads = 0;
  const options = {
    store: f.store,
    commandId: 'TEST-command',
    baseRecipes: [f.profile],
    selectedRecipes: [{ ...f.profile, capturedMcpServers: {} }],
    profileIdentity: () => identity,
    assertCurrent() {},
    withAuthority: f.withAuthority,
    readCatalog: async () => {
      reads++;
      return f.catalog;
    },
  };
  const refs = await prepareCapturedRuntimeMcpRecipes(options);
  assert.equal(reads, 1);
  assert.equal(refs.length, 1);
  assert.deepEqual(Object.keys(refs[0]!).sort(), ['digest', 'memberId']);
  assert(!JSON.stringify(refs).includes('private-command'));
  assert.deepEqual(
    loadCapturedRuntimeMcpRecipe(f.store, 'TEST-command', f.profile, refs[0]!, false, identity),
    {
      ...f.profile,
      capturedMcpServers: {},
      capturedMcpCatalog: f.catalog,
    }
  );
  const original = readFileSync(f.file, 'utf8');
  assert.deepEqual(
    await prepareCapturedRuntimeMcpRecipes({
      ...options,
      readCatalog: async () => {
        throw new Error('must not replace original');
      },
    }),
    refs
  );
  assert.equal(readFileSync(f.file, 'utf8'), original);
  assert.equal(readdirSync(join(f.store.directory, 'launches/mcp-recipes')).length, 1);
  await assert.rejects(prepareCapturedRuntimeMcpRecipes({
    ...options,
    selectedRecipes: [{ ...f.profile, capturedMcpServers: {},
      environment: { ...f.profile.environment, TEST_TOKEN: secret + '-changed' } }],
  }), isHeld);
  assert.equal(reads, 1, 'a changed private selection cannot read or replace the original catalog');
  assert.equal(readFileSync(f.file, 'utf8'), original);
  assert.equal(JSON.stringify(refs).includes(secret), false);
  assert.ok(ordinaryHashes > 0, 'the observer sees actual artifact and reference hashes');
  assert.equal(rawProfileHashes, 0, 'fresh preparation and retained replay never SHA256 raw profile material');
  hashes.mock.restore();
});

test('changed original profile, missing or changed artifact and mismatching reference HOLD without replacement', async (t) => {
  const f = fixture();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const identity = await f.prepareIdentity(),
    changed = { ...f.profile, model: 'TEST-changed' };
  const changedIdentity = await f.prepareIdentity(changed);
  const options = {
    store: f.store,
    commandId: 'TEST-command',
    baseRecipes: [f.profile],
    selectedRecipes: [{ ...f.profile, capturedMcpServers: {} }],
    profileIdentity: () => identity,
    assertCurrent() {},
    withAuthority: f.withAuthority,
    readCatalog: async () => f.catalog,
  };
  const [ref] = await prepareCapturedRuntimeMcpRecipes(options);
  assert(ref);
  const original = readFileSync(f.file, 'utf8');
  assert.throws(
    () =>
      loadCapturedRuntimeMcpRecipe(f.store, 'TEST-command', changed, ref, false, changedIdentity),
    isHeld
  );
  validateCapturedRuntimeMcpRecipe(f.store, 'TEST-command', ref, f.profile.cwd);
  assert.throws(
    () =>
      loadCapturedRuntimeMcpRecipe(f.store, 'TEST-command', changed, ref, true, changedIdentity),
    RuntimeSourceUnavailable,
    'only restore may isolate a proven original/current base mismatch'
  );
  assert.equal(readFileSync(f.file, 'utf8'), original);
  assert.throws(
    () =>
      loadCapturedRuntimeMcpRecipe(
        f.store,
        'TEST-command',
        f.profile,
        {
          ...ref,
          digest: 'c'.repeat(64),
        },
        false,
        identity
      ),
    isHeld
  );
  assert.throws(
    () =>
      loadCapturedRuntimeMcpRecipe(
        f.store,
        'TEST-command',
        changed,
        { ...ref, digest: 'c'.repeat(64) },
        true,
        changedIdentity
      ),
    isHeld,
    'a changed current base cannot hide a foreign original reference'
  );
  const corrupt = JSON.parse(original);
  corrupt.overlay.capturedMcpCatalog.digest = 'd'.repeat(64);
  writeFileSync(f.file, JSON.stringify(corrupt));
  assert.throws(
    () => loadCapturedRuntimeMcpRecipe(f.store, 'TEST-command', f.profile, ref, false, identity),
    isHeld
  );
  assert.throws(
    () => validateCapturedRuntimeMcpRecipe(f.store, 'TEST-command', ref, f.profile.cwd),
    isHeld
  );
  assert.throws(
    () =>
      loadCapturedRuntimeMcpRecipe(f.store, 'TEST-command', changed, ref, true, changedIdentity),
    isHeld,
    'corrupt original bytes stay generic hold before unavailable classification'
  );
  unlinkSync(f.file);
  assert.throws(
    () => loadCapturedRuntimeMcpRecipe(f.store, 'TEST-command', f.profile, ref, false, identity),
    isHeld
  );
  assert.throws(
    () => validateCapturedRuntimeMcpRecipe(f.store, 'TEST-command', ref, f.profile.cwd),
    isHeld
  );
  assert.throws(
    () =>
      loadCapturedRuntimeMcpRecipe(f.store, 'TEST-command', changed, ref, true, changedIdentity),
    isHeld,
    'missing original bytes never permit isolated history to masquerade as valid'
  );
  assert.deepEqual(readdirSync(join(f.store.directory, 'launches/mcp-recipes')), []);
});

test('revocation during metadata read publishes no artifact or replacement intent', async (t) => {
  const f = fixture();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const identity = await f.prepareIdentity();
  let current = true,
    reads = 0;
  await assert.rejects(
    prepareCapturedRuntimeMcpRecipes({
      store: f.store,
      commandId: 'TEST-command',
      baseRecipes: [f.profile],
      selectedRecipes: [{ ...f.profile, capturedMcpServers: {} }],
      profileIdentity: () => identity,
      assertCurrent() {
        if (!current) throw new Error('TEST-revoked');
      },
      withAuthority: f.withAuthority,
      readCatalog: async () => {
        reads++;
        current = false;
        return f.catalog;
      },
    }),
    /TEST-revoked/u
  );
  assert.equal(reads, 1);
  assert(!readdirSync(f.store.directory).includes('launches'));
});

test('symbolic private catalog never becomes adopted input and digest refs reject duplicate members', async (t) => {
  const f = fixture();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const identity = await f.prepareIdentity();
  const [ref] = await prepareCapturedRuntimeMcpRecipes({
    store: f.store,
    commandId: 'TEST-command',
    baseRecipes: [f.profile],
    selectedRecipes: [{ ...f.profile, capturedMcpServers: {} }],
    profileIdentity: () => identity,
    assertCurrent() {},
    withAuthority: f.withAuthority,
    readCatalog: async () => f.catalog,
  });
  assert(ref);
  const bytes = readFileSync(f.file);
  const target = join(f.root, 'TEST-foreign.json');
  writeFileSync(target, bytes);
  unlinkSync(f.file);
  symlinkSync(target, f.file);
  assert.throws(() =>
    loadCapturedRuntimeMcpRecipe(f.store, 'TEST-command', f.profile, ref, false, identity)
  );
  assert.deepEqual(readFileSync(target), bytes);
  assert.equal(capturedRuntimeMcpReferencesSchema.safeParse([ref, ref]).success, false);
});

for (const provider of ['claude', 'embedded-v2'] as const)
  test(
    `${provider} private recipe retains its original bytes after catalog edit and retry`,
    { skip: provider === 'embedded-v2' && !V2_SUPPORTED },
    async (t) => {
      const f = fixture();
      t.after(() => rmSync(f.root, { recursive: true, force: true }));
      const config = join(f.root, 'TEST-claude.json');
      writeFileSync(
        config,
        JSON.stringify({
          mcpServers: {
            'TEST-original': {
              command: '/TEST/original',
              env: { TEST_SECRET: 'retained-private' },
            },
          },
        })
      );
      const {
        nativeOptions: _codexOptions,
        protocolRevision: _codexVersion,
        ...common
      } = f.profile;
      const claudeBase: ClaudeMemberProfile = {
        ...common,
        provider: 'claude',
        nativeTools: [],
        autoAllowedTools: [],
        mcpCatalogSource: { claudeConfigPath: config },
      };
      const base =
        provider === 'claude'
          ? claudeBase
          : {
              ...nativeV2(f),
              mcpCatalogSource: { claudeConfigPath: config },
            };
      const identity = await f.prepareIdentity(base);
      const select = () =>
        captureRuntimeMcp({
          recipes: [base],
          savedCwd: base.cwd,
          members: [{ role: 'lead', settings: {} }],
        });
      const first = await prepareCapturedRuntimeMcpRecipes({
        store: f.store,
        commandId: 'TEST-original-command',
        baseRecipes: [base],
        selectedRecipes: select(),
        profileIdentity: () => identity,
        assertCurrent() {},
        withAuthority: f.withAuthority,
      });
      const historical = loadCapturedRuntimeMcpRecipe(
        f.store,
        'TEST-original-command',
        base,
        first[0]!,
        false,
        identity
      );
      assert(capturedMcpSourceCurrent(historical));
      const originalPath = join(
        f.store.directory,
        `launches/mcp-recipes/${runtimeDigest(['TEST-original-command', base.memberId])}.json`
      );
      const originalBytes = readFileSync(originalPath);
      writeFileSync(
        config,
        JSON.stringify({ mcpServers: { 'TEST-new': { command: '/TEST/new' } } })
      );
      const reopened = loadCapturedRuntimeMcpRecipe(
        f.store,
        'TEST-original-command',
        base,
        first[0]!,
        false,
        identity
      );
      assert.deepEqual(reopened, historical);
      assert(!capturedMcpSourceCurrent(reopened));
      assert.deepEqual(
        await prepareCapturedRuntimeMcpRecipes({
          store: f.store,
          commandId: 'TEST-original-command',
          baseRecipes: [base],
          selectedRecipes: select(),
          assertCurrent() {},
          withAuthority: f.withAuthority,
          profileIdentity: () => identity,
        }),
        first,
        'an original retry retains the first artifact after catalog change'
      );
      const next = await prepareCapturedRuntimeMcpRecipes({
        store: f.store,
        commandId: 'TEST-next-command',
        baseRecipes: [base],
        selectedRecipes: select(),
        profileIdentity: () => identity,
        assertCurrent() {},
        withAuthority: f.withAuthority,
      });
      const fresh = loadCapturedRuntimeMcpRecipe(
        f.store,
        'TEST-next-command',
        base,
        next[0]!,
        false,
        identity
      );
      assert(capturedMcpSourceCurrent(fresh));
      assert.deepEqual(Object.keys(fresh.capturedMcpServers!), ['TEST-new']);
      assert.deepEqual(readFileSync(originalPath), originalBytes);
      assert.equal(readdirSync(join(f.store.directory, 'launches/mcp-recipes')).length, 2);
      assert(!JSON.stringify(first).includes('retained-private'));
      assert(!JSON.stringify(first).includes(config));
    }
  );

test('only finite MCP overlay may differ from the trusted base; provider and cwd are not artifact authority', async (t) => {
  const f = fixture();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  await assert.rejects(
    prepareCapturedRuntimeMcpRecipes({
      store: f.store,
      commandId: 'TEST-command',
      baseRecipes: [f.profile],
      selectedRecipes: [{ ...f.profile, model: 'FOREIGN', capturedMcpServers: {} }],
      assertCurrent() {},
      withAuthority: f.withAuthority,
      readCatalog: async () => {
        throw new Error('must not read');
      },
    }),
    isHeld
  );
  assert(!readdirSync(f.store.directory).includes('launches'));
});

test('fresh private recipe requires its real protected base proof before catalog IO or publication', async (t) => {
  const f = fixture();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  let reads = 0;
  const options = {
    store: f.store,
    commandId: 'TEST-command',
    baseRecipes: [f.profile],
    selectedRecipes: [{ ...f.profile, capturedMcpServers: {} }],
    assertCurrent() {},
    withAuthority: f.withAuthority,
    readCatalog: async () => {
      reads++;
      return f.catalog;
    },
  };
  await assert.rejects(prepareCapturedRuntimeMcpRecipes(options), isHeld);
  assert.equal(reads, 0);
  assert(!readdirSync(f.store.directory).includes('launches'));
  assert.equal(
    f.header.readExisting(),
    undefined,
    'the compiler cannot create a Header or derive material'
  );

  const identity = await f.prepareIdentity();
  const [reference] = await prepareCapturedRuntimeMcpRecipes({
    ...options,
    profileIdentity: () => identity,
  });
  assert(reference);
  assert.equal(reads, 1);
  const original = readFileSync(f.file, 'utf8');
  const artifact = readCapturedRuntimeMcpRecipeArtifact(JSON.parse(original));
  assert.equal(artifact.baseRecipeDigest, identity.digest(f.profile));
  assert.notEqual(artifact.baseRecipeDigest, runtimeDigest(f.profile));
  assert.deepEqual(artifact.baseRecipeIdentity, identity.identity);
  assert.equal(
    reference.digest,
    runtimeDigest(artifact),
    'whole-artifact integrity remains unchanged'
  );
  assert.throws(
    () => loadCapturedRuntimeMcpRecipe(f.store, 'TEST-command', f.profile, reference),
    isHeld
  );
  assert.throws(
    () => readCapturedRuntimeMcpRecipeArtifact({ ...artifact, baseRecipeIdentity: undefined }),
    isHeld
  );
  assert.throws(
    () => readCapturedRuntimeMcpRecipeArtifact({ ...artifact, baseRecipeIdentity: null }),
    isHeld
  );

  unlinkSync(join(f.root, '.host-fingerprint-identity.json'));
  t.mock.method(PreparedRuntimeProfileIdentity, 'prepare', () =>
    assert.fail('Cold reads must not derive material')
  );
  validateCapturedRuntimeMcpRecipe(f.store, 'TEST-command', reference, f.profile.cwd);
  assert.throws(() =>
    loadCapturedRuntimeMcpRecipe(f.store, 'TEST-command', f.profile, reference, false, identity)
  );
  await assert.rejects(
    prepareCapturedRuntimeMcpRecipes({ ...options, profileIdentity: () => identity })
  );
  assert.equal(reads, 1);
  assert.equal(readFileSync(f.file, 'utf8'), original);
  assert(!readdirSync(f.root).includes('.host-fingerprint-identity.json'));
});

test('an actual markerless private artifact stays structural but cannot requalify executable material', async (t) => {
  const f = fixture();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  // Keep the v1 writer's field order: the original artifact reference is a JSON digest.
  const artifact = {
    schemaVersion: 1,
    commandId: 'TEST-command',
    memberId: f.profile.memberId,
    provider: f.profile.provider,
    baseRecipeDigest: runtimeDigest(f.profile),
    cwd: f.profile.cwd,
    overlay: { capturedMcpServers: {}, capturedMcpCatalog: f.catalog },
  };
  f.withAuthority(() =>
    f.store.write(
      `launches/mcp-recipes/${runtimeDigest(['TEST-command', f.profile.memberId])}.json`,
      artifact
    )
  );
  const before = readFileSync(f.file),
    reference = { memberId: f.profile.memberId, digest: runtimeDigest(artifact) };
  t.mock.method(PreparedRuntimeProfileIdentity, 'prepare', () =>
    assert.fail('Retained legacy read must not derive material')
  );
  validateCapturedRuntimeMcpRecipe(f.store, 'TEST-command', reference, f.profile.cwd);
  assert.deepEqual(readCapturedRuntimeMcpRecipeArtifact(artifact), artifact);
  assert.throws(() => loadCapturedRuntimeMcpRecipe(f.store, 'TEST-command', f.profile, reference), isHeld);
  await assert.rejects(
    prepareCapturedRuntimeMcpRecipes({
      store: f.store,
      commandId: 'TEST-command',
      baseRecipes: [f.profile],
      selectedRecipes: [{ ...f.profile, capturedMcpServers: {} }],
      profileIdentity: () => assert.fail('A retired original cannot request replacement material'),
      assertCurrent() {},
      withAuthority: f.withAuthority,
      readCatalog: async () => assert.fail('Retained legacy recipe cannot repeat catalog IO'),
    }),
    isHeld
  );
  assert.deepEqual(readFileSync(f.file), before);
  assert.equal(f.header.readExisting(), undefined);
});

test('private base and template proofs must use the same actual Header before any fresh catalog read', async (t) => {
  const f = fixture(),
    other = fixture();
  t.after(() => {
    rmSync(f.root, { recursive: true, force: true });
    rmSync(other.root, { recursive: true, force: true });
  });
  const identity = await f.prepareIdentity();
  const templates = await PreparedRuntimeRecipeTemplates.prepare({
    templates: [f.profile],
    identity: other.header.createInitial(() => {}),
    assertCurrent() {},
  });
  await assert.rejects(
    prepareCapturedRuntimeMcpRecipes({
      store: f.store,
      commandId: 'TEST-command',
      baseRecipes: [f.profile],
      selectedRecipes: [{ ...f.profile, capturedMcpServers: {} }],
      templates,
      profileIdentity: () => identity,
      assertCurrent() {},
      withAuthority: f.withAuthority,
      readCatalog: async () => assert.fail('Different Header cannot authorize catalog IO'),
    }),
    isHeld
  );
  assert(!readdirSync(f.store.directory).includes('launches'));
  identity.assertCurrent();
  templates.assertCurrent();
});
