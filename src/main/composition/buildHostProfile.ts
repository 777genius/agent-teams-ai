import type { NativeProcessProfile } from '@agent-teams/legacy-agent-host/owned-process';
import type { RuntimeSourceNativeSelection } from '@agent-teams/legacy-agent-host/runtime-sources';

export type HostOpenCodeV2 = NonNullable<RuntimeSourceNativeSelection['embedded']> & {
  externalDirectory: 'deny';
};

/**
 * Pure construction of the internal Host profile and desktop descriptor from facts the app already
 * resolves (binaries, environment, accounts). No I/O and no resolution: the caller supplies pinned facts,
 * writes the profile first, then builds the descriptor from the written file's hash.
 * Validation stays with the Host's own schemas (see the unit test).
 */

export interface PinnedFile {
  path: string;
  sha256: string;
}

export interface HostProfileFacts {
  /** Stable identity of this installation's Host store. */
  ownerId: string;
  ownerRevision: string;
  /** Directory that owns the Host's durable state (inside the app's userData). */
  storageRoot: string;
  profileId: string;
  buildId: string;
  principalId: string;
  node: PinnedFile & { version: string };
  hostEntry: PinnedFile;
  /** The same verified Windows product broker for Main custody and every native process. */
  windowsBroker?: NonNullable<NativeProcessProfile['windowsBroker']>;
  /** OS-only environment for the Host itself; never a provider credential overlay. */
  hostEnvironment?: Readonly<Record<string, string>>;
  /** Explicit diagnostic opt-in for the Host, never a provider environment value. */
  startupDiagnostics?: true;
  /** Workspace used as the Host process cwd; teams carry their own project paths. */
  cwd: string;
  /** Context ids allowed to create teams through the Host (the app's active contexts). */
  contextIds: readonly string[];
  /** Present only when a pinned Claude executable was resolved. */
  claude?: {
    executable: PinnedFile;
    sdkRevision: string;
    environment: Readonly<Record<string, string>>;
    model: string;
    accountBinding: string;
  };
  /** Optional: present only when a pinned OpenCode executable was resolved. */
  opencode?: {
    executable: PinnedFile;
    protocolRevision: string;
    v2?: HostOpenCodeV2 & { providerConfiguration?: Record<string, unknown> };
    /** Real user HOME/account data and the Host's private configuration directory. */
    environment: Readonly<Record<string, string>>;
    /** Default selection only; members choose their own provider/model in the dialogs. */
    providerId: string;
    model: string;
    accountBinding: string;
    /** Loopback servers the Host starts: one for members, one for management. Must differ. */
    memberEndpoint: string;
    managementEndpoint: string;
    /** Existing profile identity distinguishes original OpenCode account namespaces. */
    profileId?: string;
    label?: string;
    connected?: boolean;
    preferencesRoot?: string;
    credentialSource?: 'native' | 'app-managed';
  };
  /** Additional original account namespaces; not merged credential stores. */
  opencodeAccounts?: readonly NonNullable<HostProfileFacts['opencode']>[];
  /** Optional: present only when a pinned Codex executable was resolved. */
  codex?: {
    executable: PinnedFile;
    protocolRevision: '0.162.0' | '0.169.0';
    /** Must include HOME and CODEX_HOME. */
    environment: Readonly<Record<string, string>>;
    model: string;
    accountBinding: string;
  };
}

/** A generated Host must have an actual provider; do not synthesize a placeholder Claude recipe. */
function requireProvider(facts: HostProfileFacts) {
  const provider = facts.claude ?? facts.codex ?? facts.opencode;
  if (!provider) throw new Error('No supported Host provider is available');
  return provider;
}

const TEMPLATE_ID = 'template';

const nativeCustody = (facts: HostProfileFacts) =>
  facts.windowsBroker ? { windowsBroker: { ...facts.windowsBroker } } : {};

type ProviderKey = 'claude' | 'codex' | 'opencode';

function revision(
  facts: HostProfileFacts,
  provider: ProviderKey,
  scope: 'session' | 'management'
): string {
  return `${facts.profileId}-${provider}${scope === 'management' ? '-management-config' : ''}`;
}

function managementProfileId(facts: HostProfileFacts, provider: ProviderKey): string {
  return provider === 'opencode' && facts.opencode?.profileId
    ? facts.opencode.profileId
    : `${facts.profileId}-${provider}-management`;
}

/**
 * A model check is valid until its admission plus this window. The Host checks provider groups one after
 * another, so the window must outlast the slowest group plus the groups after it; every provider gets the
 * same one so a Create or Launch with several providers does not lose its first proof before the last ends.
 */
const MODEL_PROBE_WINDOW_MS = 180_000;

const limits = {
  queuedInputs: 8,
  inputBytes: 1_048_576,
  outputBytes: 16 * 1024 * 1024,
  outputEvents: 100_000,
  pendingInteractions: 8,
  timeoutMs: 300_000,
} as const;

/** The Claude recipe a Create/Launch preflight starts from; its ids are placeholders by contract. */
function claudeTemplate(facts: HostProfileFacts) {
  const claude = facts.claude!;
  return {
    ...nativeCustody(facts),
    provider: 'claude' as const,
    teamId: TEMPLATE_ID,
    memberId: TEMPLATE_ID,
    principalId: TEMPLATE_ID,
    sessionId: TEMPLATE_ID,
    generation: 1,
    configRevision: revision(facts, 'claude', 'session'),
    configNamespace: Object.hasOwn(claude.environment, 'CLAUDE_CONFIG_DIR')
      ? ('custom-directory' as const)
      : ('native-default' as const),
    cwd: facts.cwd,
    model: claude.model,
    accountBinding: claude.accountBinding,
    executable: { ...claude.executable },
    environment: { ...claude.environment },
    // Expose coding tools without granting them automatic approval. Subagents are added by the Host.
    nativeTools: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'AskUserQuestion'],
    autoAllowedTools: [] as string[],
    limits: { ...limits },
  };
}

function claudeManagement(facts: HostProfileFacts) {
  const claude = facts.claude!;
  return {
    ...nativeCustody(facts),
    provider: 'claude' as const,
    sdkRevision: claude.sdkRevision,
    profileId: managementProfileId(facts, 'claude'),
    configRevision: revision(facts, 'claude', 'management'),
    configNamespace: Object.hasOwn(claude.environment, 'CLAUDE_CONFIG_DIR')
      ? ('custom-directory' as const)
      : ('native-default' as const),
    accountBinding: claude.accountBinding,
    cwd: facts.cwd,
    executable: { ...claude.executable },
    environment: { ...claude.environment },
    settingSources: [] as string[],
    timeoutMs: 15_000,
    modelProbeTimeoutMs: MODEL_PROBE_WINDOW_MS,
  };
}

function codexTemplate(facts: HostProfileFacts) {
  const codex = facts.codex!;
  return {
    ...nativeCustody(facts),
    provider: 'codex' as const,
    protocolRevision: codex.protocolRevision,
    teamId: TEMPLATE_ID,
    memberId: TEMPLATE_ID,
    principalId: TEMPLATE_ID,
    sessionId: TEMPLATE_ID,
    generation: 1,
    configRevision: revision(facts, 'codex', 'session'),
    cwd: facts.cwd,
    model: codex.model,
    accountBinding: codex.accountBinding,
    executable: { ...codex.executable },
    environment: { ...codex.environment },
    nativeOptions: { approvalPolicy: 'on-request' as const, sandbox: 'workspace-write' as const },
    limits: { ...limits, outputBytes: 1_048_576 },
  };
}

function codexManagement(facts: HostProfileFacts) {
  const codex = facts.codex!;
  return {
    ...nativeCustody(facts),
    provider: 'codex' as const,
    protocolRevision: codex.protocolRevision,
    profileId: managementProfileId(facts, 'codex'),
    configRevision: revision(facts, 'codex', 'management'),
    accountBinding: codex.accountBinding,
    cwd: facts.cwd,
    executable: { ...codex.executable },
    environment: { ...codex.environment },
    timeoutMs: 15_000,
    modelProbeTimeoutMs: MODEL_PROBE_WINDOW_MS,
  };
}

const OPENCODE_AGENT = 'agent-teams-member';

function openCodeTemplate(facts: HostProfileFacts) {
  const opencode = facts.opencode!;
  return {
    ...nativeCustody(facts),
    provider: 'opencode' as const,
    protocolRevision: opencode.protocolRevision,
    ...(opencode.v2 ? { nativeGeneration: 'v2' as const, embedded: opencode.v2 } : {}),
    teamId: TEMPLATE_ID,
    memberId: TEMPLATE_ID,
    principalId: TEMPLATE_ID,
    sessionId: TEMPLATE_ID,
    generation: 1,
    configRevision:
      facts.opencode?.credentialSource === 'app-managed' && facts.opencode.profileId
        ? `${facts.opencode.profileId}-session`
        : revision(facts, 'opencode', 'session'),
    cwd: facts.cwd,
    endpoint: opencode.memberEndpoint,
    model: opencode.model,
    accountBinding: opencode.accountBinding,
    ...(opencode.credentialSource ? { credentialSource: opencode.credentialSource } : {}),
    executable: { ...opencode.executable },
    environment: { ...opencode.environment },
    nativeOptions: { providerId: opencode.providerId, agent: OPENCODE_AGENT },
    limits: { ...limits, inputBytes: 256 * 1024, outputBytes: 1_000_000, outputEvents: 100_000 },
  };
}

function openCodeManagement(facts: HostProfileFacts) {
  const opencode = facts.opencode!;
  return {
    ...nativeCustody(facts),
    provider: 'opencode' as const,
    profileId: managementProfileId(facts, 'opencode'),
    configRevision: facts.opencode?.profileId
      ? `${facts.opencode.profileId}-config`
      : revision(facts, 'opencode', 'management'),
    accountBinding: opencode.accountBinding,
    ...(opencode.v2
      ? {
          nativeGeneration: 'v2' as const,
          protocolRevision: opencode.v2.version,
          embedded: opencode.v2,
          nativeModel: { providerId: opencode.providerId, modelId: opencode.model },
        }
      : {}),
    ...(opencode.credentialSource === 'app-managed'
      ? { credentialSource: opencode.credentialSource }
      : {}),
    cwd: facts.cwd,
    executable: { ...opencode.executable },
    environment: { ...opencode.environment },
    endpoint: opencode.managementEndpoint,
    // A cold OpenCode server installs its plugin cache first, and free models answer slowly.
    timeoutMs: 60_000,
    modelProbeTimeoutMs: MODEL_PROBE_WINDOW_MS,
  };
}

/** Team Host profile: empty roster (teams are created from the UI) with one template per provider. */
export function buildHostProfile(facts: HostProfileFacts) {
  requireProvider(facts);
  return {
    schemaVersion: 1 as const,
    ...(facts.windowsBroker ? { processCustody: { kind: 'main-windows-v1' as const } } : {}),
    owner: {
      ownerId: facts.ownerId,
      revision: facts.ownerRevision,
      storageRoot: facts.storageRoot,
      profileId: facts.profileId,
      protocolVersion: 1 as const,
      buildId: facts.buildId,
      nodeSha256: facts.node.sha256,
      hostEntrySha256: facts.hostEntry.sha256,
    },
    principalId: facts.principalId,
    creation: { contextIds: [...facts.contextIds] },
    teams: [] as never[],
    runtime: {
      members: [] as never[],
      providerTemplates: [
        ...(facts.claude ? [claudeTemplate(facts)] : []),
        ...(facts.codex ? [codexTemplate(facts)] : []),
        ...(facts.opencode ? [openCodeTemplate(facts)] : []),
      ],
      ...(facts.opencodeAccounts && facts.opencodeAccounts.length > 1
        ? {
            accountTemplates: facts.opencodeAccounts.map((opencode) => ({
              profileId: managementProfileId({ ...facts, opencode }, 'opencode'),
              template: openCodeTemplate({ ...facts, opencode }),
            })),
          }
        : {}),
    },
    management: [
      ...(facts.claude ? [claudeManagement(facts)] : []),
      ...(facts.codex ? [codexManagement(facts)] : []),
      ...(facts.opencodeAccounts
        ? facts.opencodeAccounts.map((opencode) => openCodeManagement({ ...facts, opencode }))
        : facts.opencode
          ? [openCodeManagement(facts)]
          : []),
    ],
  };
}

/** Desktop descriptor for the written profile file. The profile hash is the only link between them. */
export function buildHostDescriptor(facts: HostProfileFacts, profileFile: PinnedFile) {
  const provider = requireProvider(facts);
  const owner = { ownerId: facts.ownerId, revision: facts.ownerRevision };
  return {
    schemaVersion: 1 as const,
    defaultOwner: owner,
    // Without import authority Launch cannot move an existing stopped legacy team onto the Host.
    creation: {
      owner,
      contextIds: [...facts.contextIds],
      importAuthority: { principalId: facts.principalId },
    },
    owners: [
      {
        ...owner,
        storageRoot: facts.storageRoot,
        profile: {
          profileId: facts.profileId,
          nodeExecutable: facts.node.path,
          nodeVersion: facts.node.version,
          nodeSha256: facts.node.sha256,
          hostEntry: facts.hostEntry.path,
          hostEntrySha256: facts.hostEntry.sha256,
          expectedBuildId: facts.buildId,
          cwd: facts.cwd,
          env: {
            ...(facts.hostEnvironment ?? {
              HOME: provider.environment.HOME ?? facts.cwd,
              TMPDIR: provider.environment.TMPDIR ?? facts.cwd,
              PATH: `${facts.node.path.replace(/\/[^/]+$/, '')}:/usr/bin:/bin`,
            }),
            ...(facts.startupDiagnostics ? { LEGACY_DESKTOP_STARTUP_DIAGNOSTICS: '1' } : {}),
            LEGACY_AGENT_HOST_PROFILE_PATH: profileFile.path,
            LEGACY_AGENT_HOST_PROFILE_SHA256: profileFile.sha256,
          },
          startupTimeoutMs: 60_000,
          // A team launch request covers stopping the previous run and bootstrapping every member, which
          // exceeds a minute on a relaunch; a shorter budget reports a healthy launch as "result unknown".
          // A live roster change probes readiness and opens the member inside one request; on a loaded
          // machine that exceeds three minutes, so the request gets the profile's 300 s ceiling.
          requestTimeoutMs: 300_000,
          writeTimeoutMs: 5_000,
          shutdownTimeoutMs: 10_000,
        },
      },
    ],
    management: facts.contextIds.flatMap((contextId) => [
      ...[
        ...(facts.claude ? ['claude' as const] : []),
        ...(facts.codex ? ['codex' as const] : []),
      ].map((runtimeId) => ({
        runtimeId,
        owner,
        contextId,
        projectPath: null,
        profileId: managementProfileId(facts, runtimeId),
        configRevision: revision(facts, runtimeId, 'management'),
      })),
      ...(facts.opencodeAccounts ?? (facts.opencode ? [facts.opencode] : [])).map((opencode) => ({
        runtimeId: 'opencode' as const,
        owner,
        contextId,
        projectPath: null,
        profileId: managementProfileId({ ...facts, opencode }, 'opencode'),
        configRevision: openCodeManagement({ ...facts, opencode }).configRevision,
        ...(opencode.credentialSource === 'app-managed' ? { accountScoped: true as const } : {}),
        ...(opencode.credentialSource === 'app-managed' && opencode.label
          ? { accountLabel: opencode.label }
          : {}),
        ...(opencode.connected === undefined ? {} : { hasSavedConnections: opencode.connected }),
        ...(opencode.preferencesRoot
          ? { preferences: { projectRoot: null, globalRoot: opencode.preferencesRoot } }
          : {}),
      })),
    ]),
    handles: [] as never[],
  };
}
