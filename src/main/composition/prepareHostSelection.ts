import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { decodeDesktopBackendDescriptor } from '@agent-teams/legacy-agent-host/owned-process/captured-profile';
import { isCanonicalOpenCodeV1Version } from '@agent-teams/legacy-agent-host/runtime-compatibility';
import { teamHostProfileSchema } from '@agent-teams/legacy-agent-host/team-host';
import { staticCodexDefaultLaunchModel } from '@features/codex-model-catalog/main';
import { selectDefaultOpenCodeAccount } from '@features/runtime-provider-management';
import { resolveClaudeMultimodelDataHomePath } from '@features/token-usage/main';
import { getAutoDetectedClaudeBasePath, getClaudeBasePath } from '@main/utils/pathDecoder';

import { buildHostDescriptor, buildHostProfile } from './buildHostProfile';
import { hostOpenCodeArtifactPaths } from './hostOpenCodeArtifactPaths';
import { hostProcessEnvironment, hostProcessPath } from './hostProcessEnvironment';
import { hostRootDirectory, rebaseAliasedHostSelection } from './hostRootDirectory';
import { loadPreviousHostSelection, writeCurrentHostSelection } from './loadPreviousHostSelection';
import { discoverOpenCodeHostAccounts } from './openCodeHostAccounts';
import { preserveHostProfileSeedsWithAccountSettings } from './preserveHostProfileSeeds';
import { writeImmutableHostSnapshot } from './writeImmutableHostSnapshot';

export { readUserOpenCodeSettings, stripProviderSecrets } from './openCodeHostAccounts';

import type { HostOpenCodeV2, HostProfileFacts, PinnedFile } from './buildHostProfile';
import type { HostProcessEnvironmentInput } from './hostProcessEnvironment';
import type { HostAccountSettingsChange } from '@features/agent-backend/contracts';

export interface PreparedHostSelection {
  path: string;
  sha256: string;
  accountSettingsChanged?: readonly HostAccountSettingsChange[];
}

export interface HostSelectionInputs {
  /** App userData; the Host's durable store and generated files live under agent-backend/host. */
  userDataPath: string;
  nodePath: string;
  hostEntryPath: string;
  /** Captured only from the app's verified Windows product delivery. */
  windowsBroker?: HostProfileFacts['windowsBroker'];
  /** Optional pinned Claude CLI; unrelated providers do not require it. */
  claudePath?: string;
  /** Optional pinned Codex CLI; Codex gets its own home (CODEX_HOME defaults to ~/.codex). */
  codexPath?: string;
  /** Pinned V1 CLI or qualified V2 executor; account data stays with the user. */
  opencodePath?: string;
  openCodePublicProviders?: Record<string, unknown>;
  /** Measured canonical V1 version or verified V2 engine revision. */
  opencodeProtocolRevision?: string;
  /** Fully verified pinned support delivery; absent preserves the historical V1 profile. */
  opencodeV2?: HostOpenCodeV2;
  /** V2 native binary is retained but its selected support payload needs repair. */
  opencodeSupportMissing?: boolean;
  /** Protocol revision of that Codex CLI; defaults to the first supported one. */
  codexProtocolRevision?: '0.162.0' | '0.169.0';
  /** Live catalog default for this canonical account home, when its config names no model. */
  codexDefaultModel?: { model: string; codexHome: string };
  /** Account environment the Claude process runs with (real HOME, no test overrides). */
  homeDir?: string;
  model?: string;
  contextIds?: readonly string[];
}

/**
 * Environment of the Claude process the Host runs. USER/LOGNAME are required on macOS so the CLI finds the
 * account's Keychain login (without them it reports "Not logged in"). The flags keep the process to the one
 * selected model, which the Host's model preflight requires of the terminal usage record.
 */
export function claudeHostEnvironment(input: HostProcessEnvironmentInput): Record<string, string> {
  const user = process.env.USER || userInfo().username;
  return {
    ...hostProcessEnvironment(input),
    USER: user,
    LOGNAME: process.env.LOGNAME || user,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    NO_COLOR: '1',
    ...(process.env.AGENT_TEAMS_E2E_CLAUDE_LOCAL_MODEL === '1' &&
    process.env.ANTHROPIC_BASE_URL &&
    process.env.ANTHROPIC_API_KEY
      ? {
          ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL,
          ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
        }
      : {}),
  };
}

/** One free loopback port; the pinned Node is used so the check does not depend on the Electron runtime. */
function freeLoopbackPort(node: string): number {
  const script =
    "const s=require('node:net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})";
  return Number(execFileSync(node, ['-e', script], { env: {}, encoding: 'utf8' }));
}

function portIsFree(node: string, port: number): boolean {
  const script = `const s=require('node:net').createServer();s.on('error',()=>process.exit(1));s.listen(${port},'127.0.0.1',()=>s.close())`;
  try {
    execFileSync(node, ['-e', script], { env: {}, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** The Host's OpenCode servers need fixed loopback ports; keep them stable across restarts while free. */
function openCodeEndpoints(root: string, node: string): { member: string; management: string } {
  const file = join(root, 'opencode-ports.json');
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as {
      member?: number;
      management?: number;
    };
    if (
      Number.isInteger(saved.member) &&
      saved.member! >= 1024 &&
      saved.member! <= 65535 &&
      Number.isInteger(saved.management) &&
      saved.management! >= 1024 &&
      saved.management! <= 65535 &&
      saved.member !== saved.management
    )
      // A transient port conflict must not replace the persisted account endpoint.
      // The Host will fail closed while occupied; a later restart reuses this identity.
      return {
        member: `http://127.0.0.1:${saved.member}`,
        management: `http://127.0.0.1:${saved.management}`,
      };
  } catch {
    /* No usable saved ports: choose new ones. */
  }
  const member = freeLoopbackPort(node);
  let management = freeLoopbackPort(node);
  while (management === member) management = freeLoopbackPort(node);
  writeFileSync(file, JSON.stringify({ member, management }), { mode: 0o600 });
  return { member: `http://127.0.0.1:${member}`, management: `http://127.0.0.1:${management}` };
}

/**
 * The Host pins the OpenCode directories it runs in and refuses a path that is not its own real path
 * (`profile-changed`). A user's HOME or XDG directory is often a symlink (data moved to another volume,
 * `/tmp` on macOS), so the profile pins the resolved path instead of the one the user typed.
 */
export function canonicalizeDirectories(
  environment: Record<string, string>,
  keys: readonly string[]
): void {
  for (const key of keys) {
    const path = environment[key];
    if (path) environment[key] = realpathSync(path);
  }
}

/** The Codex account the Host runs: `$CODEX_HOME`, or `.codex` in the account HOME. */
export function hostCodexHome(home: string): string {
  return process.env.CODEX_HOME || join(home, '.codex');
}

/**
 * The default model from the user's own Codex config (the top-level `model = "..."` key of
 * `$CODEX_HOME/config.toml`). The Host's Codex template model is what a member on the default model
 * runs, so it must be one the user's account accepts; no model name is assumed on their behalf.
 */
export function readUserCodexModel(codexHome: string): string | null {
  let text: string;
  try {
    text = readFileSync(join(codexHome, 'config.toml'), 'utf8');
  } catch {
    return null;
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[')) break; // Top-level keys end at the first table.
    const match = /^model\s*=\s*(?:"([^"\\\n]+)"|'([^'\n]+)')\s*(?:#.*)?$/.exec(trimmed);
    if (match) return (match[1] ?? match[2]).trim() || null;
  }
  return null;
}

/**
 * OpenCode keeps the user's HOME and account data while the Host owns its config directory.
 * Ordinary provider definitions are captured into the base config; gateway artifacts use that directory.
 */
export function openCodeHostEnvironment(input: {
  home: string;
  tmp: string;
  path: string;
  /** Providers the user connected. The Host reads a bounded catalog, so only these (plus the free built-in one) are enabled. */
  providerIds: readonly string[];
  /** Definitions of the user's custom providers. */
  providers: Record<string, unknown>;
  /** Private config directory: the Host's policy must be the only configuration the server sees. */
  configHome: string;
  /** Package cache of the server's plugin install, kept with the private config instead of the user's. */
  npmCache: string;
  dataHome?: string;
}): Record<string, string> {
  return {
    ...hostProcessEnvironment(input),
    NO_COLOR: '1',
    XDG_CONFIG_HOME: input.configHome,
    XDG_DATA_HOME:
      input.dataHome ?? process.env.XDG_DATA_HOME ?? join(input.home, '.local', 'share'),
    XDG_STATE_HOME: process.env.XDG_STATE_HOME || join(input.home, '.local', 'state'),
    XDG_CACHE_HOME: process.env.XDG_CACHE_HOME || join(input.home, '.cache'),
    npm_config_cache: input.npmCache,
    // Project-level opencode.json and .opencode plugins are not part of the Host's policy.
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1',
    OPENCODE_DISABLE_SHARE: '1',
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      autoupdate: false,
      share: 'disabled',
      plugin: [],
      enabled_providers: [...new Set(['opencode', ...input.providerIds])],
      provider: input.providers,
      compaction: { auto: false },
      agent: { title: { disable: true }, summary: { disable: true } },
    }),
  };
}

const sha256 = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

function pin(path: string): PinnedFile {
  const real = realpathSync(path);
  return { path: real, sha256: sha256(real) };
}

function withHostSelectionLock<T>(root: string, work: () => T): T {
  const lock = join(root, '.selection.lock');
  const ownerPath = join(lock, 'owner');
  const owner = `${process.pid}:${randomUUID()}`;
  const deadline = Date.now() + 30_000;
  const removeEmptyLock = () => {
    try {
      rmdirSync(lock);
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? ''))
        throw error;
    }
  };
  for (;;) {
    try {
      mkdirSync(lock, { mode: 0o700 });
      // Do not touch the path on failure: the directory may already have been reclaimed and replaced.
      // A genuinely empty orphan is reclaimed by the age-checked contender path below.
      writeFileSync(ownerPath, owner, { flag: 'wx', mode: 0o600 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      let stale = false;
      let observedOwner: string | undefined;
      try {
        observedOwner = readFileSync(ownerPath, 'utf8');
        const pid = Number(observedOwner.split(':', 1)[0]);
        if (Number.isSafeInteger(pid) && pid > 0) {
          try {
            process.kill(pid, 0);
          } catch (probeError) {
            stale = (probeError as NodeJS.ErrnoException).code === 'ESRCH';
          }
        } else {
          stale = Date.now() - statSync(lock).mtimeMs > 30_000;
        }
      } catch (probeError) {
        if ((probeError as NodeJS.ErrnoException).code === 'ENOENT') {
          try {
            stale = Date.now() - statSync(lock).mtimeMs > 30_000;
          } catch (statError) {
            stale = (statError as NodeJS.ErrnoException).code === 'ENOENT';
          }
        }
      }
      if (stale) {
        if (observedOwner !== undefined) {
          // unlink is the single-winner reclamation step. A losing contender must not
          // remove a replacement lock created after the winner releases this directory.
          try {
            unlinkSync(ownerPath);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
        }
        removeEmptyLock();
        continue;
      }
      if (Date.now() >= deadline)
        throw new Error('Another Host startup is updating the saved selection');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try {
    return work();
  } finally {
    try {
      if (readFileSync(ownerPath, 'utf8') === owner) {
        unlinkSync(ownerPath);
        removeEmptyLock();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

/**
 * Writes the internal Host profile and descriptor (private, 0600) and returns the descriptor selection.
 * Integrity pins are computed from the exact files the Host will run; nothing is taken from PATH.
 */
export function prepareHostSelection(input: HostSelectionInputs): PreparedHostSelection {
  const root = hostRootDirectory(input.userDataPath);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  return withHostSelectionLock(root, () => prepareHostSelectionLocked(input, root));
}

function prepareHostSelectionLocked(
  input: HostSelectionInputs,
  root: string
): PreparedHostSelection {
  if ((input.opencodeProtocolRevision === '2.1.4') !== (input.opencodeV2 !== undefined))
    throw new Error('OpenCode V2 requires its verified support delivery');
  if (!input.claudePath && !input.codexPath && !input.opencodePath)
    throw new Error('No supported Host provider is available');
  if (
    input.opencodePath &&
    !input.opencodeV2 &&
    (!input.opencodeProtocolRevision ||
      !isCanonicalOpenCodeV1Version(input.opencodeProtocolRevision))
  )
    throw new Error('A measured supported OpenCode V1 version is required');
  mkdirSync(join(root, 'store'), { recursive: true, mode: 0o700 });
  mkdirSync(join(root, 'tmp'), { recursive: true, mode: 0o700 });
  const previous = rebaseAliasedHostSelection(loadPreviousHostSelection(root), root);
  const home = realpathSync(input.homeDir ?? homedir());
  const configuredCodexHome = hostCodexHome(home);
  if (input.codexPath) mkdirSync(configuredCodexHome, { recursive: true, mode: 0o700 });
  const codexHome = input.codexPath ? realpathSync(configuredCodexHome) : configuredCodexHome;
  const configuredClaudeRoot = input.claudePath ? getClaudeBasePath() : undefined;
  const node = pin(input.nodePath);
  const version = execFileSync(node.path, ['--version'], { env: {}, encoding: 'utf8' }).trim();
  const facts: HostProfileFacts = {
    ownerId: 'desktop-host',
    ownerRevision: 'v1',
    storageRoot: join(root, 'store'),
    profileId: 'desktop-host-profile',
    buildId: 'desktop-host',
    principalId: 'desktop-human',
    node: { ...node, version },
    hostEntry: pin(input.hostEntryPath),
    ...(process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS === '1'
      ? { startupDiagnostics: true as const }
      : {}),
    ...(input.windowsBroker
      ? {
          windowsBroker: { ...input.windowsBroker },
          hostEnvironment: {
            ...hostProcessEnvironment({
              home,
              tmp: join(root, 'tmp'),
              path: hostProcessPath(node.path),
            }),
          },
        }
      : {}),
    cwd: home,
    contextIds: input.contextIds ?? ['local'],
    ...(input.opencodePath && input.opencodeProtocolRevision
      ? (() => {
          const appPreferencesRoot = join(
            resolveClaudeMultimodelDataHomePath({ homeDir: home }),
            'opencode'
          );
          mkdirSync(appPreferencesRoot, { recursive: true, mode: 0o700 });
          const preferencesRoot = realpathSync(appPreferencesRoot);
          const accounts = discoverOpenCodeHostAccounts(home, input.openCodePublicProviders).map(
            (account) => {
              const accountRoot = account.kind === 'native' ? root : join(root, 'opencode-managed');
              mkdirSync(accountRoot, { recursive: true, mode: 0o700 });
              const endpoints = openCodeEndpoints(accountRoot, node.path);
              const selection = account.settings.model ?? {
                providerId: 'opencode',
                model: 'big-pickle',
              };
              const accountHome = account.kind === 'native' ? home : join(accountRoot, 'home');
              mkdirSync(accountHome, { recursive: true, mode: 0o700 });
              const dirs = openCodeHostEnvironment({
                home: accountHome,
                tmp: join(root, 'tmp'),
                path: hostProcessPath(node.path),
                providerIds: account.settings.providerIds,
                providers: account.settings.providers,
                configHome:
                  account.kind === 'native'
                    ? hostOpenCodeArtifactPaths(root).configHome
                    : join(accountRoot, 'opencode-config'),
                npmCache: join(accountRoot, 'opencode-npm-cache'),
                dataHome: account.dataHome,
              });
              for (const key of [
                'XDG_CONFIG_HOME',
                'XDG_DATA_HOME',
                'XDG_STATE_HOME',
                'XDG_CACHE_HOME',
                'npm_config_cache',
              ])
                mkdirSync(dirs[key], { recursive: true, mode: 0o700 });
              canonicalizeDirectories(dirs, [
                'HOME',
                'XDG_CONFIG_HOME',
                'XDG_DATA_HOME',
                'XDG_STATE_HOME',
                'XDG_CACHE_HOME',
              ]);
              return {
                executable: pin(input.opencodePath!),
                protocolRevision: input.opencodeProtocolRevision!,
                ...(input.opencodeV2
                  ? {
                      v2: {
                        ...input.opencodeV2,
                        ...(account.settings.providers[selection.providerId]
                          ? {
                              providerConfiguration: account.settings.providers[
                                selection.providerId
                              ] as Record<string, unknown>,
                            }
                          : {}),
                      },
                    }
                  : {}),
                environment: dirs,
                ...selection,
                accountBinding:
                  account.kind === 'native'
                    ? 'desktop-opencode-account'
                    : 'desktop-opencode-managed-account',
                profileId:
                  account.kind === 'native'
                    ? 'desktop-host-profile-opencode-management'
                    : 'desktop-host-profile-opencode-managed-management',
                label: account.label,
                credentialSource:
                  account.kind === 'managed' ? ('app-managed' as const) : ('native' as const),
                connected: account.connected,
                preferencesRoot:
                  account.kind === 'managed'
                    ? join(realpathSync(account.dataHome), 'opencode')
                    : preferencesRoot,
                memberEndpoint: endpoints.member,
                managementEndpoint: endpoints.management,
              };
            }
          );
          // New Host profiles default to the same account as every unbound path. A retained
          // profile keeps its captured default template (seed preservation), so saved teams stay.
          const preferred =
            selectDefaultOpenCodeAccount(accounts, (account) => ({
              connected: account.connected,
              savedInAgentTeams: account.credentialSource === 'app-managed',
            })) ?? accounts[0];
          return { opencode: preferred, opencodeAccounts: accounts };
        })()
      : {}),
    ...(input.codexPath
      ? {
          codex: {
            executable: pin(input.codexPath),
            protocolRevision: input.codexProtocolRevision ?? ('0.162.0' as const),
            environment: {
              ...claudeHostEnvironment({
                home,
                tmp: join(root, 'tmp'),
                path: hostProcessPath(node.path),
              }),
              CODEX_HOME: codexHome,
            },
            // A previously captured template keeps its model (seed preservation), so this
            // resolution only decides the first capture of the Codex account.
            model:
              readUserCodexModel(codexHome) ??
              (input.codexDefaultModel?.codexHome === codexHome
                ? input.codexDefaultModel.model
                : undefined) ??
              staticCodexDefaultLaunchModel(),
            accountBinding: 'desktop-codex-account',
          },
        }
      : {}),
    ...(input.claudePath
      ? {
          claude: {
            executable: pin(input.claudePath),
            sdkRevision: '0.3.305',
            environment: {
              ...claudeHostEnvironment({
                home,
                tmp: join(root, 'tmp'),
                path: hostProcessPath(node.path),
              }),
              // The default Claude root must not change the native Keychain namespace.
              ...(configuredClaudeRoot !== undefined &&
              configuredClaudeRoot !== getAutoDetectedClaudeBasePath()
                ? { CLAUDE_CONFIG_DIR: configuredClaudeRoot }
                : {}),
            },
            model: input.model ?? 'claude-sonnet-4-6',
            accountBinding: 'desktop-claude-account',
          },
        }
      : {}),
  };
  const desired = teamHostProfileSchema.parse(buildHostProfile(facts));
  const preserved = previous
    ? preserveHostProfileSeedsWithAccountSettings(previous.profile, desired)
    : { profile: desired, accountSettingsChanged: [] };
  const { profile } = preserved;
  const accountSettingsChangedByProfile = new Map(
    preserved.accountSettingsChanged.map((change) => [change.profileId, change] as const)
  );
  if (input.opencodeSupportMissing) {
    for (const row of previous?.profile.management ?? []) {
      if (
        row.provider === 'opencode' &&
        row.nativeGeneration === 'v2' &&
        !accountSettingsChangedByProfile.has(row.profileId)
      )
        accountSettingsChangedByProfile.set(row.profileId, {
          profileId: row.profileId,
          reason: 'runtime-support',
          blocked: true,
        });
    }
  }
  const accountSettingsChanged: HostAccountSettingsChange[] = [
    ...accountSettingsChangedByProfile.values(),
  ];
  const selected = (selection: { path: string; sha256: string }): PreparedHostSelection => ({
    ...selection,
    ...(accountSettingsChanged.length
      ? {
          accountSettingsChanged: Object.freeze(
            accountSettingsChanged.map((change) => Object.freeze({ ...change }))
          ),
        }
      : {}),
  });
  previous?.assertCurrent();
  const profileBytes = JSON.stringify(profile);
  const profileFile =
    previous && !previous.aliasRebased && isDeepStrictEqual(profile, previous.profile)
      ? previous.profileSelection
      : writeImmutableHostSnapshot(root, 'profile', profileBytes);
  const descriptor = buildHostDescriptor(facts, profileFile);
  const oldRows = previous?.descriptor.management ?? [];
  const rowKey = (row: {
    runtimeId: string;
    contextId: string;
    projectPath: string | null;
    profileId: string;
  }) => JSON.stringify([row.runtimeId, row.contextId, row.projectPath, row.profileId]);
  const discoveredRows = descriptor.management;
  const oldRowKeys = new Set(oldRows.map(rowKey));
  const noticedProfiles = new Set(accountSettingsChanged.map((change) => change.profileId));
  accountSettingsChanged.push(
    ...(previous?.descriptor.management ?? [])
      .filter(
        (old) =>
          old.runtimeId === 'opencode' &&
          !noticedProfiles.has(old.profileId) &&
          !discoveredRows.some((discovered) => rowKey(discovered) === rowKey(old))
      )
      .map((old) => ({
        profileId: old.profileId,
        reason: 'runtime-unavailable' as const,
        blocked: true,
      }))
  );
  // Retain the seed, captured revision, and preference roots, but never retain stale
  // OpenCode availability. Missing discovery means the account cannot authorize new work.
  const management = [
    ...oldRows.map((old) => {
      if (old.runtimeId !== 'opencode') return old;
      const discovered = discoveredRows.find((row) => rowKey(row) === rowKey(old));
      const previousSeed = previous?.profile.management?.find(
        (row) => row.profileId === old.profileId
      );
      const currentSeed = profile.management?.find((row) => row.profileId === old.profileId);
      const discoveredSeed = desired.management?.find((row) => row.profileId === old.profileId);
      const capturedNativePreferences =
        !old.preferences &&
        discovered?.runtimeId === 'opencode' &&
        discovered.preferences &&
        previousSeed?.provider === 'opencode' &&
        previousSeed.credentialSource !== 'app-managed' &&
        discoveredSeed?.provider === 'opencode' &&
        discoveredSeed.credentialSource !== 'app-managed' &&
        discoveredSeed.accountBinding === previousSeed.accountBinding &&
        !accountSettingsChangedByProfile.get(old.profileId)?.blocked
          ? discovered.preferences
          : undefined;
      const repairedV2Support =
        previousSeed?.provider === 'opencode' &&
        currentSeed?.provider === 'opencode' &&
        previousSeed.nativeGeneration === 'v2' &&
        currentSeed.nativeGeneration === 'v2' &&
        (previousSeed.embedded?.directory !== currentSeed.embedded?.directory ||
          previousSeed.embedded?.manifestSha256 !== currentSeed.embedded?.manifestSha256);
      if (repairedV2Support && discovered?.runtimeId === 'opencode') {
        const repaired: { -readonly [K in keyof typeof old]: (typeof old)[K] } = {
          ...discovered,
        };
        if (old.preferences) repaired.preferences = old.preferences;
        else if (
          previousSeed?.provider === 'opencode' &&
          previousSeed.credentialSource !== 'app-managed'
        ) {
          if (capturedNativePreferences) repaired.preferences = capturedNativePreferences;
          else delete repaired.preferences;
        }
        return repaired;
      }
      const retained = capturedNativePreferences
        ? { ...old, preferences: capturedNativePreferences }
        : old;
      const hasSavedConnections =
        discovered?.runtimeId === 'opencode' && discovered.hasSavedConnections === true;
      return retained.hasSavedConnections === hasSavedConnections
        ? retained
        : { ...retained, hasSavedConnections };
    }),
    ...discoveredRows.filter((row) => !oldRowKeys.has(rowKey(row))),
  ];
  const nextDescriptor = { ...descriptor, management };
  if (
    previous &&
    !previous.aliasRebased &&
    isDeepStrictEqual(profile, previous.profile) &&
    isDeepStrictEqual(nextDescriptor, previous.descriptor)
  ) {
    writeCurrentHostSelection(root, previous.selection);
    previous.assertCurrent();
    return selected(previous.selection);
  }
  const descriptorBytes = JSON.stringify(nextDescriptor);
  const decodedDescriptor = decodeDesktopBackendDescriptor(JSON.parse(descriptorBytes));
  if (decodedDescriptor.owners.length !== 1)
    throw new Error('The original Host selection is unavailable');
  const selection = writeImmutableHostSnapshot(root, 'descriptor', descriptorBytes);
  previous?.assertCurrent();
  writeCurrentHostSelection(root, selection);
  return selected(selection);
}
