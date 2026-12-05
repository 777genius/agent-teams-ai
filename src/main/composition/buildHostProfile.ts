/**
 * Pure construction of the internal Host profile and desktop descriptor from facts the app already
 * resolves (binaries, environment, accounts). No I/O, no resolution, no hashing: the caller supplies
 * pinned facts, writes the profile first, then builds the descriptor from the written file's hash.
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
  /** Workspace used as the Host process cwd; teams carry their own project paths. */
  cwd: string;
  /** Context ids allowed to create teams through the Host (the app's active contexts). */
  contextIds: readonly string[];
  claude: {
    executable: PinnedFile;
    sdkRevision: string;
    environment: Readonly<Record<string, string>>;
    model: string;
    accountBinding: string;
  };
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

const TEMPLATE_ID = 'template';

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
  return {
    provider: 'claude' as const,
    teamId: TEMPLATE_ID,
    memberId: TEMPLATE_ID,
    principalId: TEMPLATE_ID,
    sessionId: TEMPLATE_ID,
    generation: 1,
    configRevision: `${facts.profileId}-claude`,
    configNamespace: 'native-default' as const,
    cwd: facts.cwd,
    model: facts.claude.model,
    accountBinding: facts.claude.accountBinding,
    executable: { ...facts.claude.executable },
    environment: { ...facts.claude.environment },
    nativeTools: [] as string[],
    autoAllowedTools: [] as string[],
    limits: { ...limits },
  };
}

function claudeManagement(facts: HostProfileFacts) {
  return {
    provider: 'claude' as const,
    sdkRevision: facts.claude.sdkRevision,
    profileId: `${facts.profileId}-claude-management`,
    configRevision: `${facts.profileId}-claude-management-config`,
    configNamespace: 'native-default' as const,
    accountBinding: facts.claude.accountBinding,
    cwd: facts.cwd,
    executable: { ...facts.claude.executable },
    environment: { ...facts.claude.environment },
    settingSources: [] as string[],
    timeoutMs: 15_000,
    modelProbeTimeoutMs: 30_000,
  };
}

function codexTemplate(facts: HostProfileFacts) {
  const codex = facts.codex!;
  return {
    provider: 'codex' as const,
    protocolRevision: codex.protocolRevision,
    teamId: TEMPLATE_ID,
    memberId: TEMPLATE_ID,
    principalId: TEMPLATE_ID,
    sessionId: TEMPLATE_ID,
    generation: 1,
    configRevision: `${facts.profileId}-codex`,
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
    provider: 'codex' as const,
    protocolRevision: codex.protocolRevision,
    profileId: `${facts.profileId}-codex-management`,
    configRevision: `${facts.profileId}-codex-management-config`,
    accountBinding: codex.accountBinding,
    cwd: facts.cwd,
    executable: { ...codex.executable },
    environment: { ...codex.environment },
    timeoutMs: 15_000,
  };
}

/** Team Host profile: empty roster (teams are created from the UI) with one template per provider. */
export function buildHostProfile(facts: HostProfileFacts) {
  return {
    schemaVersion: 1 as const,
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
      providerTemplates: [claudeTemplate(facts), ...(facts.codex ? [codexTemplate(facts)] : [])],
    },
    management: [claudeManagement(facts), ...(facts.codex ? [codexManagement(facts)] : [])],
  };
}

/** Desktop descriptor for the written profile file. The profile hash is the only link between them. */
export function buildHostDescriptor(facts: HostProfileFacts, profileFile: PinnedFile) {
  const owner = { ownerId: facts.ownerId, revision: facts.ownerRevision };
  return {
    schemaVersion: 1 as const,
    defaultOwner: owner,
    creation: { owner, contextIds: [...facts.contextIds] },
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
            HOME: facts.claude.environment.HOME ?? facts.cwd,
            TMPDIR: facts.claude.environment.TMPDIR ?? facts.cwd,
            PATH: `${facts.node.path.replace(/\/[^/]+$/, '')}:/usr/bin:/bin`,
            LEGACY_AGENT_HOST_PROFILE_PATH: profileFile.path,
            LEGACY_AGENT_HOST_PROFILE_SHA256: profileFile.sha256,
          },
          startupTimeoutMs: 60_000,
          // A team launch request covers stopping the previous run and bootstrapping every member, which
          // exceeds a minute on a relaunch; a shorter budget reports a healthy launch as "result unknown".
          requestTimeoutMs: 180_000,
          writeTimeoutMs: 5_000,
          shutdownTimeoutMs: 10_000,
        },
      },
    ],
    management: facts.contextIds.flatMap((contextId) =>
      (['claude', ...(facts.codex ? ['codex'] : [])] as const).map((runtimeId) => ({
        runtimeId,
        owner,
        contextId,
        projectPath: null,
        profileId: `${facts.profileId}-${runtimeId}-management`,
        configRevision: `${facts.profileId}-${runtimeId}-management-config`,
      }))
    ),
    handles: [] as never[],
  };
}
