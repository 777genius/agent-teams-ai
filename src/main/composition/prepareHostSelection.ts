import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';

import { isCanonicalOpenCodeV1Version } from '@agent-teams/legacy-agent-host/runtime-compatibility';
import { parse as parseJsonc } from 'jsonc-parser';

import { buildHostDescriptor, buildHostProfile } from './buildHostProfile';
import { hostOpenCodeArtifactPaths } from './hostOpenCodeArtifactPaths';

import type { HostProfileFacts, PinnedFile } from './buildHostProfile';

export interface HostSelectionInputs {
  /** App userData; the Host's durable store and generated files live under agent-backend/host. */
  userDataPath: string;
  nodePath: string;
  hostEntryPath: string;
  claudePath: string;
  /** Optional pinned Codex CLI; Codex gets its own home (CODEX_HOME defaults to ~/.codex). */
  codexPath?: string;
  /** Optional pinned OpenCode CLI; account data stays with the user, config is app-owned. */
  opencodePath?: string;
  /** Measured canonical V1 version; required when opencodePath is present. */
  opencodeProtocolRevision?: string;
  /** Protocol revision of that Codex CLI; defaults to the first supported one. */
  codexProtocolRevision?: '0.162.0' | '0.169.0';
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
export function claudeHostEnvironment(input: {
  home: string;
  tmp: string;
  path: string;
}): Record<string, string> {
  const user = process.env.USER || userInfo().username;
  return {
    HOME: input.home,
    TMPDIR: input.tmp,
    PATH: input.path,
    SHELL: '/bin/sh',
    USER: user,
    LOGNAME: process.env.LOGNAME || user,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    NO_COLOR: '1',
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
      Number.isInteger(saved.management) &&
      saved.member !== saved.management &&
      portIsFree(node, saved.member!) &&
      portIsFree(node, saved.management!)
    )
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

/** Fields that can carry credentials; the user's logins stay in OpenCode's own auth store, never in the Host profile. */
const SECRET_FIELD = /key|token|secret|password|authorization|credential|header|cookie/iu;

/**
 * Copies a user provider definition without anything secret-bearing: credential-like fields and file
 * references are dropped (the server reads logins from its data dir), the rest (endpoint, models) stays.
 */
export function stripProviderSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripProviderSecrets);
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return value;
  const kept: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (SECRET_FIELD.test(key)) continue;
    if (typeof entry === 'string' && entry.includes('{file:')) continue;
    kept[key] = stripProviderSecrets(entry);
  }
  return kept;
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

/** Used only when the user's own Codex config names no default model. */
export const FALLBACK_CODEX_MODEL = 'gpt-5.5';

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

/** What the user's own OpenCode installation says: the default model and the providers they connected. */
export function readUserOpenCodeSettings(home: string): {
  model: { providerId: string; model: string } | null;
  providerIds: string[];
  /** The user's own provider definitions (custom or local endpoints), copied into the Host's base config. */
  providers: Record<string, unknown>;
} {
  const configHome = process.env.XDG_CONFIG_HOME || join(home, '.config');
  const dataHome = process.env.XDG_DATA_HOME || join(home, '.local', 'share');
  const providerIds = new Set<string>();
  const providers: Record<string, unknown> = {};
  let model: { providerId: string; model: string } | null = null;
  for (const name of ['opencode.json', 'opencode.jsonc']) {
    try {
      const config = parseJsonc(readFileSync(join(configHome, 'opencode', name), 'utf8')) as {
        model?: unknown;
        provider?: unknown;
      };
      if (typeof config.model === 'string' && config.model.includes('/') && !model)
        model = {
          providerId: config.model.slice(0, config.model.indexOf('/')),
          model: config.model.slice(config.model.indexOf('/') + 1),
        };
      if (config.provider && typeof config.provider === 'object')
        for (const [id, definition] of Object.entries(config.provider)) {
          providerIds.add(id);
          providers[id] = stripProviderSecrets(definition);
        }
    } catch {
      /* Missing or unreadable config: nothing connected through it. */
    }
  }
  try {
    const auth = JSON.parse(
      readFileSync(join(dataHome, 'opencode', 'auth.json'), 'utf8')
    ) as unknown;
    if (auth && typeof auth === 'object') for (const id of Object.keys(auth)) providerIds.add(id);
  } catch {
    /* No stored logins. */
  }
  if (model) providerIds.add(model.providerId);
  return { model, providerIds: [...providerIds], providers };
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
}): Record<string, string> {
  return {
    HOME: input.home,
    TMPDIR: input.tmp,
    PATH: input.path,
    SHELL: '/bin/sh',
    NO_COLOR: '1',
    XDG_CONFIG_HOME: input.configHome,
    XDG_DATA_HOME: process.env.XDG_DATA_HOME || join(input.home, '.local', 'share'),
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

/**
 * Writes the internal Host profile and descriptor (private, 0600) and returns the descriptor selection.
 * Integrity pins are computed from the exact files the Host will run; nothing is taken from PATH.
 */
export function prepareHostSelection(input: HostSelectionInputs): { path: string; sha256: string } {
  if (
    input.opencodePath &&
    (!input.opencodeProtocolRevision ||
      !isCanonicalOpenCodeV1Version(input.opencodeProtocolRevision))
  )
    throw new Error('A measured supported OpenCode V1 version is required');
  const root = join(input.userDataPath, 'agent-backend', 'host');
  mkdirSync(join(root, 'store'), { recursive: true, mode: 0o700 });
  mkdirSync(join(root, 'tmp'), { recursive: true, mode: 0o700 });
  const home = realpathSync(input.homeDir ?? homedir());
  const configuredCodexHome = process.env.CODEX_HOME || join(home, '.codex');
  if (input.codexPath) mkdirSync(configuredCodexHome, { recursive: true, mode: 0o700 });
  const codexHome = input.codexPath ? realpathSync(configuredCodexHome) : configuredCodexHome;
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
    cwd: home,
    contextIds: input.contextIds ?? ['local'],
    ...(input.opencodePath && input.opencodeProtocolRevision
      ? (() => {
          const endpoints = openCodeEndpoints(root, node.path);
          const settings = readUserOpenCodeSettings(home);
          const { configHome } = hostOpenCodeArtifactPaths(input.userDataPath);
          const selection = settings.model ?? { providerId: 'opencode', model: 'big-pickle' };
          const dirs = openCodeHostEnvironment({
            home,
            tmp: join(root, 'tmp'),
            path: `${dirname(node.path)}:/usr/bin:/bin`,
            providerIds: settings.providerIds,
            providers: settings.providers,
            configHome,
            npmCache: join(root, 'opencode-npm-cache'),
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
            opencode: {
              executable: pin(input.opencodePath),
              protocolRevision: input.opencodeProtocolRevision,
              environment: dirs,
              ...selection,
              accountBinding: 'desktop-opencode-account',
              memberEndpoint: endpoints.member,
              managementEndpoint: endpoints.management,
            },
          };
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
                path: `${dirname(node.path)}:/usr/bin:/bin`,
              }),
              CODEX_HOME: codexHome,
            },
            model: readUserCodexModel(codexHome) ?? FALLBACK_CODEX_MODEL,
            accountBinding: 'desktop-codex-account',
          },
        }
      : {}),
    claude: {
      executable: pin(input.claudePath),
      sdkRevision: '0.3.305',
      environment: claudeHostEnvironment({
        home,
        tmp: join(root, 'tmp'),
        path: `${dirname(node.path)}:/usr/bin:/bin`,
      }),
      model: input.model ?? 'claude-sonnet-4-6',
      accountBinding: 'desktop-claude-account',
    },
  };
  const profileBytes = JSON.stringify(buildHostProfile(facts));
  const profilePath = join(root, 'host-profile.json');
  writeFileSync(profilePath, profileBytes, { mode: 0o600 });
  const profileFile = {
    path: profilePath,
    sha256: createHash('sha256').update(profileBytes).digest('hex'),
  };
  const descriptorBytes = JSON.stringify(buildHostDescriptor(facts, profileFile));
  const descriptorPath = join(root, 'host-descriptor.json');
  writeFileSync(descriptorPath, descriptorBytes, { mode: 0o600 });
  return {
    path: descriptorPath,
    sha256: createHash('sha256').update(descriptorBytes).digest('hex'),
  };
}
