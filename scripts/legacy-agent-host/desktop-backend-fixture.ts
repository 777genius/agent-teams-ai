import {
  GROUP_ALICE_CONTEXT,
  GROUP_BOB_CONTEXT,
} from '../../packages/legacy-agent-host/tests/fixtures/native-claude-team/group-chat.ts';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createFilesystemTeamOwner } from '../../packages/legacy-agent-host/dist/adapters/team/createFilesystemTeamOwner.js';
import { acquireProfileWriterLease } from '../../packages/legacy-agent-host/dist/adapters/profile/ProfileWriterLease.js';
import { CONTEXT_MARKER } from '../../packages/legacy-agent-host/tests/fixtures/native-claude-team/model.ts';
import { readTeamHostProfile } from '../../packages/legacy-agent-host/dist/composition/readProfile.js';
import type { CandidateRuntimePaths } from './candidate-runtime-paths.ts';
import type { TeamHostProfile } from '../../packages/legacy-agent-host/dist/composition/TeamHost.js';
import { prepareNativeReviewWorkspace } from './desktop-native-review-fixture.ts';
import { prepareDesktopReviewLedger } from './desktop-review-fixture.ts';
import { prepareDesktopStoppedImport } from './desktop-stopped-import-fixture.ts';
import { desktopBackendEnvironment, desktopNodeScriptHeader, quoteShellArgument, desktopRuntimeSourceEnvironment, prepareDesktopRuntimeProfile, readDesktopLinuxChildExecInput } from './desktop-runtime-source-fixture.ts';
import type { DesktopOpenCodeSourceSelection } from './desktop-runtime-source-fixture.ts';
export { desktopBackendEnvironment, desktopNodeScriptHeader } from './desktop-runtime-source-fixture.ts';
import type { DesktopOpenCodeV2Selection } from './desktop-opencode-v2-fixture.ts';
import { desktopCodexSha256, prepareDesktopCodexLoginOpener } from './desktop-codex-login-fixture.ts';
export { desktopCodexSha256 } from './desktop-codex-login-fixture.ts';
import { desktopClaudeSha256 } from './desktop-claude-native-selection.ts';
import { DESKTOP_MCP_MEMBERS, prepareDesktopCapturedMcpRecipes } from './desktop-opencode-v2-mcp-fixture.ts';
import { fileDigest } from './desktop-file-digest.ts';
export { fileDigest } from './desktop-file-digest.ts';

export const digest = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex');

/** Emits only the two known environment probes; never evaluates shell input. */
export function desktopShellEnvironmentProbeSource(node: string, sentinelLog: string): string {
  return (
    desktopNodeScriptHeader(node) +
    String.raw`import {appendFileSync} from 'node:fs';
const args=process.argv.slice(2);
const frame=/^command printf '\\0%s\\0' '(AGENT_TEAMS_SHELL_ENV_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})_START' && env -0 && command printf '\\0%s\\0' '\1_END'$/u.exec(args[1]??'');
const allowed=args.length===2&&['-lic','-ic'].includes(args[0])&&(args[1]==='env -0'||frame!==null);
appendFileSync(${JSON.stringify(sentinelLog)},JSON.stringify({executable:'shell-env',allowed,argc:args.length,flags:args.filter(x=>x.startsWith('-'))})+'\n',{mode:0o600});
if(!allowed){process.stderr.write('TEST shell refuses execution\n');process.exit(78)}
const dump=Object.entries(process.env).map(([k,v])=>k+'='+v).join('\0')+'\0';
process.stdout.write(frame?'\0'+frame[1]+'_START\0'+dump+'\0'+frame[1]+'_END\0':dump);
`
  );
}

/** Generated metadata/refusal bytes shared by the original private TEST sentinels. */
export function desktopAgentSentinelSource(
  node: string, sentinelLog: string, version: string,
  mode: 'metadata' | 'refused' | 'donor-saved-only'
): string {
  return `${desktopNodeScriptHeader(node)}import {appendFileSync} from 'node:fs';
import {basename} from 'node:path';
const args=process.argv.slice(2),allowed=${mode === 'refused' ? 'false' : "args.length===1&&args[0]==='--version'"};
appendFileSync(${JSON.stringify(sentinelLog)},JSON.stringify({executable:basename(process.argv[1]),allowed,argc:args.length,command:args.length===1&&args[0]==='app-server'?'app-server':null,flags:args.filter(x=>x.startsWith('-')).map(x=>x.split('=')[0]).slice(0,16)})+'\\n',{mode:0o600});
if(allowed){${mode === 'donor-saved-only' ? "if(basename(process.argv[1])==='codex')process.exit(78);" : ''}console.log(${JSON.stringify(version + ' (TEST sentinel)')});process.exit(0)}
process.stderr.write('TEST sentinel refuses native agent invocation\\n');process.exit(78);
`;
}

/** Creates only private TEST files. It neither launches the Host nor opens a provider. */
export async function prepareDesktopBackendFixture(
  repo: string,
  options: {
    candidateRuntime?: Pick<CandidateRuntimePaths, 'nodeExecutable' | 'nodeVersion' | 'hostEntry' | 'processCustody'>;
    diagnosticHostEntry?: { path: string; sha256: string };
    claudeCheckpointDonor?: { repo: string; hostEntrySha256: string };
    approvalUi?: boolean;
    nativeChatAttachments?: boolean;
    nativeGroupChats?: boolean;
    seedUiTask?: boolean;
    taskBoardGroup?: boolean;
    seedUiPreferences?: boolean;
    seedCodexApiKey?: boolean;
    observeCodexLoginOpen?: boolean;
    launchDialog?: boolean;
    configuredLaunchSetup?: true;
    creation?: boolean;
    reviewUi?: boolean;
    nativeReviewUi?: boolean;
    stoppedImportUi?: boolean;
    donorSavedOnly?: true;
    finiteStoppedImport?: true;
    pnpmEntry: string;
    nativeCodex?: { path: string; sha256: string };
    nativeClaude?: { path: string; sha256: string; modelUrl?: string };
    nativeOpenCodeV2?: DesktopOpenCodeV2Selection;
    /** Last in-memory profile edit before it is seeded, validated and pinned (real-vendor proof). */
    profileTransform?: (context: { profile: TeamHostProfile; root: string; node: string }) => Promise<void>;
    nativeOpenCodeSourceSelection?: DesktopOpenCodeSourceSelection;
    capturedMcpNonce?: string;
  }
) {
  if (options.nativeOpenCodeV2 && (options.nativeClaude || options.nativeCodex || options.candidateRuntime || options.nativeGroupChats))
    throw new Error('Embedded V2 requires its explicit captured TEST fixture');
  if (options.nativeOpenCodeSourceSelection && (options.nativeOpenCodeV2 || options.nativeClaude ||
    options.nativeCodex || options.candidateRuntime || options.nativeGroupChats || options.launchDialog ||
    options.nativeReviewUi || options.capturedMcpNonce || options.creation !== true))
    throw new Error('Native source selection requires its original V1 Create fixture');
  if (options.claudeCheckpointDonor && (!options.nativeClaude?.modelUrl || options.launchDialog !== true ||
    options.nativeCodex || options.nativeOpenCodeV2 || options.nativeOpenCodeSourceSelection ||
    options.candidateRuntime || options.diagnosticHostEntry || options.creation || options.nativeGroupChats ||
    options.nativeReviewUi || options.reviewUi || options.stoppedImportUi || options.approvalUi ||
    options.nativeChatAttachments || options.capturedMcpNonce ||
    options.claudeCheckpointDonor.repo !== join(repo, '.stage1-checkpoint-donor')))
    throw new Error('Checkpoint upgrade requires its exact original Claude Launch fixture');
  if (options.donorSavedOnly && (options.stoppedImportUi !== true || options.creation !== true ||
    options.launchDialog !== true || !options.nativeClaude || options.candidateRuntime ||
    options.nativeCodex || options.nativeOpenCodeV2 || options.nativeOpenCodeSourceSelection ||
    options.claudeCheckpointDonor || options.diagnosticHostEntry || options.capturedMcpNonce ||
    options.nativeGroupChats || options.nativeChatAttachments || options.nativeReviewUi || options.reviewUi || options.approvalUi))
    throw new Error('Saved-only donor requires its original isolated Claude Create fixture');
  if (options.finiteStoppedImport !== undefined && (options.finiteStoppedImport !== true ||
    process.env.LEGACY_DESKTOP_EMULATED_ONLY !== '1' ||
    process.env.LEGACY_DESKTOP_PROOF_MODE !== 'emulated-import-lifecycle-ui' ||
    options.creation !== true || options.seedUiPreferences !== true ||
    Object.keys(options).some(key => !['pnpmEntry', 'seedUiPreferences', 'creation', 'finiteStoppedImport'].includes(key))))
    throw new Error('Finite stopped import requires its original isolated emulated Claude Create fixture');
  const nativeNextPromptUi = process.env.LEGACY_DESKTOP_NATIVE_NEXT_PROMPT_UI === '1';
  if (nativeNextPromptUi && (!options.nativeClaude?.modelUrl || !options.seedUiTask ||
      options.nativeOpenCodeV2 || options.nativeChatAttachments || options.nativeGroupChats))
    throw new Error('Native next-prompt UI requires one captured localhost Claude conversation fixture');
  const linuxChildExec = readDesktopLinuxChildExecInput();
  const node =
    options.candidateRuntime?.nodeExecutable ??
    (await realpath(options.nativeOpenCodeV2 || options.nativeOpenCodeSourceSelection || process.platform === 'linux' || process.env.LEGACY_DESKTOP_EMULATED_ONLY === '1' ? process.execPath :
      join(repo, 'resources/legacy-agent-host/node/v24.21.0/darwin-arm64/node')));
  const hostEntry =
    options.candidateRuntime?.hostEntry ??
    (await realpath(
      options.diagnosticHostEntry?.path ??
        join(options.claudeCheckpointDonor?.repo ?? repo, 'packages/legacy-agent-host/dist/cli.js')
    ));
  if (
    options.diagnosticHostEntry &&
    (options.candidateRuntime ||
      !options.diagnosticHostEntry.path.startsWith('/private/tmp/TEST-') ||
      hostEntry !== options.diagnosticHostEntry.path ||
      (await fileDigest(hostEntry)) !== options.diagnosticHostEntry.sha256)
  )
    throw new Error('Invalid TEST diagnostic Host entry');
  const nodeSha256 = await fileDigest(node);
  const hostEntrySha256 = await fileDigest(hostEntry);
  if (options.claudeCheckpointDonor && hostEntrySha256 !== options.claudeCheckpointDonor.hostEntrySha256)
    throw new Error('Original compiled donor Host changed');
  const pnpmEntry = await realpath(options.pnpmEntry);
  const corepackPackagePath = join(dirname(pnpmEntry), '../package.json');
  const corepackLibraryPath = join(dirname(pnpmEntry), 'lib/corepack.cjs');
  const corepackPackage = JSON.parse(await readFile(corepackPackagePath, 'utf8')) as {
    name?: string;
    version?: string;
  };
  if (corepackPackage.name !== 'corepack' || typeof corepackPackage.version !== 'string')
    throw new Error('selected package manager must be pinned Corepack');
  const corepackPackageSha256 = await fileDigest(corepackPackagePath);
  const corepackLibrarySha256 = await fileDigest(corepackLibraryPath);
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-desktop-backend-')));
  for (const directory of [
    'home',
    'config',
    'config/codex',
    'config/opencode',
    'claude',
    'userData',
    'workspace',
    'hoststore',
    'tmp',
    'bin',
    'cache',
    'data',
  ])
    await mkdir(join(root, directory), { mode: 0o700 });
  // Native suggestions are on by default in the product. Offline fixtures pin both providers off so
  // unrelated proofs never make extra model requests; only the suggestion UI proof opts in.
  const suggestions = { nativeNextPromptSuggestionsEnabled: nativeNextPromptUi };
  await writeFile(
    join(root, 'claude/agent-teams-config.json'),
    JSON.stringify({
      general: options.seedUiTask || options.seedUiPreferences
        ? { appLocale: 'en', agentLanguage: 'en', theme: 'dark' } : {},
      providerConnections: { anthropic: suggestions, codex: suggestions },
    }),
    { mode: 0o600 }
  );
  // The outer and nested pnpm invocations use the same selected Corepack bytes
  // and private HOME/cache. PATH must never select an unrelated global shim.
  const pnpmStubSource = options.candidateRuntime
    ? "#!/bin/sh\nprintf 'TEST refuses package-manager execution in packed app\\n' >&2\nexit 78\n"
    : `#!/bin/sh\nexec ${quoteShellArgument(node)} ${quoteShellArgument(pnpmEntry)} "$@"\n`;
  await writeFile(join(root, 'bin/pnpm'), pnpmStubSource, { mode: 0o700 });
  if (options.observeCodexLoginOpen)
    await prepareDesktopCodexLoginOpener(root, desktopNodeScriptHeader(node));
  if (options.approvalUi) {
    for (const [name, content] of [
      ['approval-preview.txt', 'TEST_ORIGINAL_PRIVATE_BYTES\n'],
      ['approval-auto.txt', 'TEST_AUTO_ORIGINAL\n'],
      ['approval-auto-next.txt', 'TEST_AUTO_NEXT_ORIGINAL\n'],
    ])
      await writeFile(join(root, 'workspace', name!), content!, { mode: 0o600, flag: 'wx' });
  }
  if (options.candidateRuntime)
    await writeFile(
      join(root, 'bin/node'),
      "#!/bin/sh\nprintf 'TEST refuses Node resolution from PATH\\n' >&2\nexit 78\n",
      { mode: 0o700, flag: 'wx' }
    );
  const assertNativeGroupFixture = () => {
    if (!options.nativeGroupChats) return;
    if (
      !options.nativeClaude?.modelUrl ||
      options.nativeChatAttachments ||
      options.launchDialog ||
      options.creation
    )
      throw new Error(
        'Native group proof requires its own captured localhost conversation fixture'
      );
  };
  assertNativeGroupFixture();
  const namespace = basename(root);
  const owner = {
    ownerId: `TEST-desktop-owner-${namespace}`,
    revision: 'TEST-desktop-revision-1',
    storageRoot: join(root, 'hoststore'),
    profileId: `TEST-desktop-profile-${namespace}`,
    protocolVersion: 1 as const,
    buildId: options.diagnosticHostEntry
      ? 'TEST-desktop-diagnostic-host'
      : 'TEST-desktop-real-host',
    nodeSha256,
    hostEntrySha256,
  };
  const scope = {
    projectId: `TEST-project-${namespace}`,
    workspaceId: `TEST-workspace-${namespace}`,
    teamId: 'TEST-desktop-team',
    runId: `TEST-run-${namespace}`,
    memberId: 'human',
    generation: '1',
  };
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    ...(options.candidateRuntime?.processCustody || options.nativeOpenCodeV2?.processCustody
      ? { processCustody: options.candidateRuntime?.processCustody ?? options.nativeOpenCodeV2?.processCustody }
      : {}),
    owner,
    principalId: 'TEST-human',
    ...(options.creation ? { creation: { contextIds: ['local'] } } : {}),
    teams: [
      {
        scope,
        binding: {
          backendId: owner.ownerId,
          teamId: scope.teamId,
          teamName: 'test-desktop-backend',
        },
        members: [
          {
            memberId: 'alice-id',
            name: 'alice',
            role: options.configuredLaunchSetup || options.nativeChatAttachments || options.nativeGroupChats ? 'lead' : 'member',
          },
        ],
        grants: [
          {
            principalId: 'TEST-human',
            memberName: 'user',
            permissions: ['read', 'task.write', 'message.write', 'admin'],
          },
        ],
      },
    ],
  };
  if (options.reviewUi || options.nativeReviewUi) {
    profile.reviewTransport = 'review-v1';
    profile.teams[0]!.members[0]!.role = 'lead';
    profile.teams[0]!.savedSettings = { cwd: join(root, 'workspace') };
  }
  if (options.nativeClaude) {
    const binary = await realpath(options.nativeClaude.path);
    if (
      binary !== options.nativeClaude.path ||
      (await fileDigest(binary)) !== options.nativeClaude.sha256 ||
      options.nativeClaude.sha256 !== desktopClaudeSha256()
    )
      throw new Error('Unqualified TEST Claude executable');
    for (const directory of [
      'native-claude',
      'native-claude/home',
      'native-claude/config',
      'native-claude/tmp',
    ])
      await mkdir(join(root, directory), { mode: 0o700 });
    if (options.nativeClaude.modelUrl) {
      const url = new URL(options.nativeClaude.modelUrl);
      if (
        url.protocol !== 'http:' ||
        url.hostname !== '127.0.0.1' ||
        !url.port ||
        url.username ||
        url.password ||
        url.pathname !== '/' ||
        url.search ||
        url.hash
      )
        throw new Error('Only a captured local TEST model server is permitted');
    }
    const team = profile.teams[0]!;
    if (nativeNextPromptUi && process.env.LEGACY_DESKTOP_NATIVE_NEXT_PROMPT_UI_EDIT_GUARDS === '1') {
      // Match the original configured Launch selection in prepareDesktopNativeStop.
      team.savedSettings = {
        cwd: join(root, 'workspace'),
        providerId: 'anthropic',
        model: 'claude-opus-4-6',
        effort: 'medium',
      };
    }
    if (options.nativeChatAttachments) {
      // Ordinary Launch saves this intent; this TEST uses explicit prelaunch setup instead.
      // Match that setup's selected Claude model/effort before any SDK allocation.
      team.savedSettings = {
        cwd: join(root, 'workspace'),
        providerId: 'anthropic',
        model: 'claude-opus-4-6',
        effort: 'medium',
      };
    }
    if (options.launchDialog) {
      team.members[0]!.role = 'lead';
      team.savedSettings = {
        cwd: join(root, 'workspace'),
        providerId: 'anthropic',
        model: 'claude-sonnet-4-6',
        effort: 'low',
        fastMode: 'off',
        skipPermissions: true,
        limitContext: true,
        syncModelsWithLead: true,
        prompt: '',
      };
    }
    team.members[0]!.delivery = {
      ...team.binding,
      runId: scope.runId,
      memberId: 'alice-id',
      generation: '1',
    };
    team.grants.push({
      principalId: 'alice-session',
      memberName: 'alice',
      permissions: ['read', 'task.write', 'message.write'],
    });
    profile.runtime = {
      members: [
        {
          provider: 'claude',
          teamId: scope.teamId,
          memberId: 'alice-id',
          principalId: 'alice-session',
          sessionId: 'TEST-native-stop-session',
          generation: 1,
          configRevision: 'TEST-native-stop-config',
          cwd: join(root, 'workspace'),
          model: 'claude-sonnet-4-6',
          accountBinding: 'TEST-LOCALHOST-ONLY',
          executable: { path: options.nativeClaude.path, sha256: options.nativeClaude.sha256 },
          environment: {
            HOME: join(root, 'native-claude/home'),
            CLAUDE_CONFIG_DIR: join(root, 'native-claude/config'),
            TMPDIR: join(root, 'native-claude/tmp'),
            PATH: dirname(node) + ':/usr/bin:/bin',
            SHELL: '/bin/sh',
            ANTHROPIC_API_KEY: 'TEST-LOCALHOST-ONLY',
            ANTHROPIC_BASE_URL: options.nativeClaude.modelUrl ?? 'http://127.0.0.1:9',
            ANTHROPIC_CUSTOM_MODEL_OPTION: options.nativeReviewUi ? 'claude-sonnet-4-6' : 'claude-opus-4-6',
            ANTHROPIC_CUSTOM_MODEL_OPTION_NAME: options.nativeReviewUi ? 'Sonnet 4.6' : 'Opus 4.6',
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
            CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
            DISABLE_AUTOUPDATER: '1',
            DISABLE_TELEMETRY: '1',
            DISABLE_ERROR_REPORTING: '1',
            NO_COLOR: '1',
          },
          nativeTools: options.nativeClaude.modelUrl
            ? options.approvalUi
              ? ['Read', 'Write', 'Bash', 'AskUserQuestion']
              : options.nativeReviewUi
                ? ['Read', 'Edit', 'Write', 'Bash']
                : ['Bash']
            : [],
          autoAllowedTools: options.approvalUi
            ? []
            : options.nativeClaude.modelUrl
              ? options.nativeReviewUi
                ? ['Read', 'Edit', 'Write', 'Bash']
                : ['Bash']
              : [],
          ...(options.nativeClaude.modelUrl
            ? {
                nativeOptions: {
                  ...(options.nativeReviewUi ? { settingSources: ['project'] } : {}),
                  projectInstructions: { append: CONTEXT_MARKER },
                },
              }
            : {}),
          limits: {
            queuedInputs: 2,
            inputBytes: 8192,
            outputBytes: 1_000_000,
            outputEvents: 1500,
            pendingInteractions: 4,
            timeoutMs: 45_000,
          },
        },
      ],
    };
    if (options.nativeGroupChats) {
      assertNativeGroupFixture();
      const alice = profile.runtime.members[0]!;
      if (alice.provider !== 'claude')
        throw new Error('Native group setup must retain actual captured Claude actors');
      const bob = structuredClone(alice);
      bob.memberId = 'bob-id';
      bob.principalId = 'bob-session';
      bob.sessionId = 'TEST-native-group-bob';
      bob.configRevision = 'TEST-native-group-bob-config';
      bob.accountBinding = 'TEST-LOCALHOST-BOB-ONLY';
      for (const directory of [
        'native-claude-bob',
        'native-claude-bob/home',
        'native-claude-bob/config',
        'native-claude-bob/tmp',
      ])
        await mkdir(join(root, directory), { mode: 0o700 });
      bob.environment = {
        ...bob.environment,
        HOME: join(root, 'native-claude-bob/home'),
        CLAUDE_CONFIG_DIR: join(root, 'native-claude-bob/config'),
        TMPDIR: join(root, 'native-claude-bob/tmp'),
      };
      bob.nativeOptions = {
        ...bob.nativeOptions,
        projectInstructions: { append: GROUP_BOB_CONTEXT },
      };
      alice.nativeOptions = {
        ...alice.nativeOptions,
        projectInstructions: { append: CONTEXT_MARKER + '\n' + GROUP_ALICE_CONTEXT },
      };
      profile.runtime.members.push(bob);
      team.members.push({
        memberId: 'bob-id',
        name: 'bob',
        role: 'member',
        delivery: {
          ...team.binding,
          runId: scope.runId,
          memberId: 'bob-id',
          generation: '1',
        },
      });
      team.grants.push({
        principalId: 'bob-session',
        memberName: 'bob',
        permissions: ['read', 'task.write', 'message.write'],
      });
    }
    if (options.launchDialog) {
      const member = profile.runtime.members[0]!;
      if (options.creation) profile.runtime.providerTemplates = [structuredClone(member)];
      profile.management = [
        {
          provider: 'claude',
          sdkRevision: '0.3.305',
          profileId: 'TEST-claude-management',
          accountBinding: member.accountBinding,
          configRevision: 'TEST-claude-management-config',
          configNamespace: 'custom-directory',
          cwd: member.cwd,
          environment: member.environment,
          executable: member.executable,
          settingSources: [],
          timeoutMs: 15000,
          modelProbeTimeoutMs: 30000,
        },
      ];
    }
  }
  if (options.nativeCodex) {
    const binary = await realpath(options.nativeCodex.path);
    if (
      binary !== options.nativeCodex.path ||
      (await fileDigest(binary)) !== options.nativeCodex.sha256 ||
      options.nativeCodex.sha256 !== desktopCodexSha256()
    )
      throw new Error('Unqualified TEST Codex executable');
    await writeFile(
      join(root, 'config/codex/config.toml'),
      'model = "TEST-model"\nmodel_provider = "TEST_fixture"\ncheck_for_update_on_startup = false\ncli_auth_credentials_store = "file"\n[analytics]\nenabled = false\n[otel]\nexporter = "none"\nmetrics_exporter = "none"\n[features]\nremote_models = false\napps = false\nplugins = false\nshell_snapshot = false\nskip_host_skill_discovery = true\n[model_providers.TEST_fixture]\nname = "TEST fixture"\nbase_url = "http://127.0.0.1:9/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n'.replace(
        'requires_openai_auth = false',
        options.seedCodexApiKey ? 'requires_openai_auth = true' : 'requires_openai_auth = false'
      ),
      { mode: 0o600 }
    );
    if (options.seedCodexApiKey)
      await writeFile(
        join(root, 'config/codex/auth.json'),
        JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'TEST-ONLY-NOT-A-REAL-KEY' }),
        { mode: 0o600 }
      );
    profile.management = [
      {
        provider: 'codex',
        protocolRevision: '0.162.0',
        profileId: 'TEST-codex-metadata',
        accountBinding: 'TEST-no-credentials',
        configRevision: 'TEST-codex-config',
        timeoutMs: 10000,
        cwd: join(root, 'workspace'),
        executable: options.nativeCodex,
        environment: {
          HOME: join(root, 'home'),
          CODEX_HOME: join(root, 'config/codex'),
          TMPDIR: join(root, 'tmp'),
          XDG_CONFIG_HOME: join(root, 'config'),
          XDG_DATA_HOME: join(root, 'data'),
          XDG_CACHE_HOME: join(root, 'cache'),
          PATH: dirname(node) + ':/usr/bin:/bin',
          SHELL: '/bin/sh',
        },
      },
    ];
  }
  if (options.nativeOpenCodeV2 || options.nativeOpenCodeSourceSelection)
    await prepareDesktopRuntimeProfile({ repo, root, node, profile, scope, options });
  if (options.capturedMcpNonce !== undefined) {
    if (!options.nativeOpenCodeV2 || !options.launchDialog || options.creation)
      throw new Error('Captured MCP requires the original V2 Launch fixture');
    await prepareDesktopCapturedMcpRecipes({ profile, root, node, nonce: options.capturedMcpNonce });
  }
  let uiSeed:
    | {
        taskId: string;
        subject: string;
        commandId: string;
        group?: { groupChatId: string; name: string; commandId: string };
      }
    | undefined;
  if (options.taskBoardGroup) {
    if (!options.seedUiTask || profile.runtime)
      throw new Error('Task board group proof requires the original offline Task fixture');
    const members = profile.teams[0]!.members;
    if (members.length !== 1 || members[0]!.name !== 'alice')
      throw new Error('Task board group proof requires its original saved Alice member');
    // One additional saved offline actor satisfies the ordinary two-agent group rule.
    // It receives no runtime binding, provider allocation or principal grant.
    members.push({ memberId: 'TEST-board-peer-id', name: 'board-peer', role: 'member' });
  }
  await options.profileTransform?.({ profile, root, node });
  if (options.seedUiTask) {
    const lease = acquireProfileWriterLease(owner.storageRoot);
    try {
      lease.assertCurrent();
      const selected = profile.teams[0]!;
      const teamOwner = createFilesystemTeamOwner({
        root: owner.storageRoot,
        binding: selected.binding,
        members: selected.members,
        grants: selected.grants,
        ...(selected.savedSettings ? { savedSettings: selected.savedSettings } : {}),
      });
      const team = teamOwner.connect(profile.principalId);
      let group: { groupChatId: string; name: string; commandId: string } | undefined;
      if (options.taskBoardGroup) {
        group = {
          groupChatId: '10000000-0000-4000-8000-000000000017',
          name: 'TEST board group',
          commandId: 'TEST-task-board-group-seed',
        };
        const receipt = await teamOwner
          .groupCommands(profile.principalId, {
            getRun: async () => null,
          })
          .execute(
            group.commandId,
            {
              operation: 'create',
              id: group.groupChatId,
              name: group.name,
              selectedMemberNames: ['alice', 'board-peer'],
              excludedMemberNames: [],
              autoIncludeNewMembers: false,
            },
            { before: () => lease.assertCurrent(), inside: () => lease.assertCurrent() }
          );
        if (
          receipt.phase !== 'completed' ||
          !receipt.result ||
          typeof receipt.result !== 'object' ||
          Array.isArray(receipt.result) ||
          !('id' in receipt.result) ||
          receipt.result.id !== group.groupChatId
        )
          throw new Error('Original canonical Task board group seed did not complete');
        await writeFile(
          join(root, 'ui-group-seed-receipt.json'),
          JSON.stringify(receipt, null, 2),
          {
            mode: 0o600,
            flag: 'wx',
          }
        );
      }
      const subject = 'TEST persisted Host sidebar seed';
      const commandId = 'TEST-ui-offline-seed';
      const receipt = team.execute({
        commandId,
        operation: 'task.create',
        payload: { subject, ...(group ? { groupChatId: group.groupChatId } : {}) },
      });
      if (receipt.phase !== 'completed') throw new Error('TEST canonical seed did not complete');
      const tasks = team.listTasks();
      if (tasks.length !== 1 || tasks[0]!.subject !== subject)
        throw new Error('TEST canonical seed mismatch');
      uiSeed = { taskId: tasks[0]!.id, subject, commandId, ...(group ? { group } : {}) };
      await writeFile(join(root, 'ui-seed-receipt.json'), JSON.stringify(receipt, null, 2), {
        mode: 0o600,
      });
    } finally {
      lease.release();
    }
  }
  if (options.reviewUi) {
    if (!uiSeed) throw new Error('Review UI needs its canonical captured Task seed');
    await prepareDesktopReviewLedger(root, uiSeed.taskId);
  }
  if (options.nativeReviewUi) await prepareNativeReviewWorkspace(root, options.nativeOpenCodeV2 ? 'opencode-v2' : 'claude');
  if (options.stoppedImportUi && process.env.LEGACY_DESKTOP_DONOR_SAVED_ONLY !== '1' &&
      process.env.LEGACY_DESKTOP_STOPPED_IMPORT_LAUNCH !== '1')
    await prepareDesktopStoppedImport(root, {
      node,
    });
  const profilePath = join(root, 'host-profile.json');
  const profileBytes = JSON.stringify(profile);
  await writeFile(profilePath, profileBytes, { mode: 0o600 });
  readTeamHostProfile(profilePath, digest(profileBytes));
  const ownerRef = { ownerId: owner.ownerId, revision: owner.revision };
  const handleId = `TEST-desktop-handle-${namespace}`;
  const descriptor = {
    schemaVersion: 1,
    defaultOwner: ownerRef,
    ...(options.creation
      ? {
          creation: {
            owner: ownerRef,
            contextIds: ['local'],
            ...(options.stoppedImportUi
              ? { importAuthority: { principalId: profile.principalId } }
              : {}),
          },
        }
      : {}),
    owners: [
      {
        ...ownerRef,
        storageRoot: owner.storageRoot,
        profile: {
          profileId: owner.profileId,
          ...(options.reviewUi || options.nativeReviewUi ? { reviewTransport: 'review-v1' } : {}),
          nodeExecutable: node,
          nodeVersion: options.candidateRuntime?.nodeVersion ??
            (options.nativeOpenCodeV2 || options.nativeOpenCodeSourceSelection || process.platform === 'linux' ? process.version : 'v24.21.0'),
          nodeSha256,
          hostEntry,
          hostEntrySha256,
          expectedBuildId: owner.buildId,
          cwd: join(root, 'workspace'),
          env: {
            HOME: join(root, 'home'),
            TMPDIR: join(root, 'tmp'),
            PATH: `${dirname(node)}:/usr/bin:/bin`,
            LEGACY_AGENT_HOST_PROFILE_PATH: profilePath,
            LEGACY_AGENT_HOST_PROFILE_SHA256: digest(profileBytes),
            ...(process.env.TEST_HOST_CPU_PROFILE_LOADER && process.env.LEGACY_DESKTOP_BACKEND_GO === '1' &&
              process.env.LEGACY_DESKTOP_PROOF_MODE === 'native-review-ui' ? (() => {
              const loader = process.env.TEST_HOST_CPU_PROFILE_LOADER!;
              if (process.platform !== 'darwin' ||
                !/^\/private\/tmp\/TEST-host-cpu-profile\.[A-Za-z0-9]+\/profiler\.mjs$/.test(loader))
                throw new Error('Invalid TEST Host profiler path');
              return { NODE_OPTIONS: `--import=${loader}` };
            })() : {}),
          },
          // This TEST profile verifies workflows, not startup latency. Cold source
          // startup competes with Electron builds; timeout semantics have focused tests.
          startupTimeoutMs: 60_000,
          // The embedded V2 startup has its own 120s bound, including graph
          // verification. Its TEST caller must let that original bound settle.
          requestTimeoutMs: options.nativeOpenCodeV2 ? 180_000 : 60_000,
          writeTimeoutMs: 5000,
          shutdownTimeoutMs: 10_000,
        },
      },
    ],
    ...(options.nativeCodex || options.launchDialog || options.nativeOpenCodeV2 || options.nativeOpenCodeSourceSelection
      ? {
          management: (options.nativeOpenCodeV2 ? [null, join(root, 'workspace')] : [null]).map(
            (projectPath) => ({
              runtimeId: options.nativeOpenCodeV2 || options.nativeOpenCodeSourceSelection ? 'opencode' : options.launchDialog ? 'claude' : 'codex',
              owner: ownerRef,
              contextId: 'local',
              projectPath,
              profileId: options.nativeOpenCodeSourceSelection ? 'TEST-opencode-source-management' :
                options.nativeOpenCodeV2 ? 'TEST-opencode-v2-management' :
                options.launchDialog ? 'TEST-claude-management' : 'TEST-codex-metadata',
              configRevision: options.nativeOpenCodeV2 || options.nativeOpenCodeSourceSelection ? 'TEST-opencode-management' : options.launchDialog
                ? 'TEST-claude-management-config'
                : 'TEST-codex-config',
            })
          ),
        }
      : {}),
    handles: [
      {
        handleId,
        owner: ownerRef,
        contextId: 'local',
        label: 'TEST private backend',
        members: [
          { memberId: 'alice-id', label: 'alice' },
          ...(options.capturedMcpNonce ? DESKTOP_MCP_MEMBERS.map(row => ({ memberId: row.memberId, label: row.name })) : []),
          ...(options.nativeGroupChats ? [{ memberId: 'bob-id', label: 'bob' }] : []),
          ...(options.taskBoardGroup
            ? [{ memberId: 'TEST-board-peer-id', label: 'board-peer' }]
            : []),
        ],
        scope,
      },
    ],
  };
  const descriptorPath = join(root, 'desktop-descriptor.json');
  const descriptorBytes = JSON.stringify(descriptor);
  await writeFile(descriptorPath, descriptorBytes, { mode: 0o600 });

  const lock = JSON.parse(await readFile(join(repo, 'runtime.lock.json'), 'utf8')) as {
    cliVersion: string;
  };
  const sentinelLog = join(root, 'sentinel-invocations.ndjson');
  // Only a fresh fixture allocates this journal; later loss must fail its census.
  await writeFile(sentinelLog, '', { mode: 0o600, flag: 'wx' });
  // No inherited environment or user config. The sentinel can never run an agent.
  const sentinelSource = desktopAgentSentinelSource(node, sentinelLog, lock.cliVersion,
    options.candidateRuntime ? 'refused' : options.donorSavedOnly || options.finiteStoppedImport ? 'donor-saved-only' : 'metadata');
  for (const name of [
    'claude',
    'codex',
    'opencode',
    'gemini',
    'claude-multimodel',
    'terminal-daemon',
  ].filter(name => !options.nativeOpenCodeSourceSelection || name !== 'opencode'))
    await writeFile(join(root, 'bin', name), sentinelSource, { mode: 0o700 });
  // cliPathMerge prefers this selected TEST vendor directory even before the
  // shell environment cache is warm; keep cold discovery behind the same guard.
  const vendorBin = join(root, 'claude/local/node_modules/.bin');
  await mkdir(vendorBin, { recursive: true, mode: 0o700 });
  // Saved-only donor status uses executable discovery without --version validation.
  // Keep Codex absent from that PATH; the consumer bin sentinel still refuses every agent call.
  for (const name of ['claude', 'codex', 'opencode', 'gemini', 'claude-multimodel']
    .filter(name => (!options.nativeOpenCodeSourceSelection || name !== 'opencode') &&
      (!options.donorSavedOnly || name !== 'codex')))
    await writeFile(join(vendorBin, name), sentinelSource, { mode: 0o700 });
  // Startup's shell environment resolver may otherwise source login files and
  // replace the isolated PATH/HOME. This TEST executable performs no shell eval.
  const shellProbeSource = desktopShellEnvironmentProbeSource(node, sentinelLog);
  await writeFile(join(root, 'bin/shell-env'), shellProbeSource, { mode: 0o700 });
  return {
    root,
    node,
    hostEntry,
    ...(options.diagnosticHostEntry ? { hostBuildId: owner.buildId } : {}),
    ...(linuxChildExec ? { linuxChildExec } : {}),
    handleId,
    sentinelLog,
    uiSeed,
    packageManager: {
      entry: pnpmEntry,
      packagePath: corepackPackagePath,
      libraryPath: corepackLibraryPath,
      version: corepackPackage.version,
    },
    pins: {
      nodeSha256,
      hostEntrySha256,
      corepackPackageSha256,
      corepackLibrarySha256,
      pnpmStubSha256: digest(pnpmStubSource),
      profileSha256: digest(profileBytes),
      descriptorSha256: digest(descriptorBytes),
      sentinelSha256: digest(sentinelSource),
      shellProbeSha256: digest(shellProbeSource),
    },
    descriptorPath,
    profilePath,
    appEnvironment: desktopRuntimeSourceEnvironment(
      desktopBackendEnvironment(root, node, descriptorPath, digest(descriptorBytes), linuxChildExec), root, node,
      options.nativeOpenCodeSourceSelection),
  };
}
