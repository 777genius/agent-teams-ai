import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  isQualifiedCodexVersion,
  projectRuntimeTransportEnvironment,
  runtimeTransportMaterialSchema,
  withoutRuntimeTransportEnvironment,
} from '@agent-teams/legacy-agent-host/runtime-sources';

import {
  captureDefaultHostOpenCode,
  DefaultHostOpenCodeSupportUnavailable,
} from './captureDefaultHostOpenCode';
import { captureDefaultHostWindows } from './captureDefaultHostWindows';
import { hostProcessPath } from './hostProcessEnvironment';
import { hostRootDirectory } from './hostRootDirectory';
import { loadPreviousHostSelection } from './loadPreviousHostSelection';
import { loadSavedOpenCodeProviderDefinitions } from './openCodeHostAccounts';
import {
  claudeHostEnvironment,
  hostCodexHome,
  prepareHostSelection,
  readUserCodexModel,
} from './prepareHostSelection';
import { HostProfileSettingsChanged } from './preserveHostProfileSeeds';

import type { HostSelectionInputs, PreparedHostSelection } from './prepareHostSelection';
import type { CapturedRuntimeTransport } from '@agent-teams/legacy-agent-host/runtime-sources';
import type { HostUnavailableReason } from '@features/agent-backend/contracts';

export type HostSelectionUnavailableReason =
  | 'disabled'
  | Exclude<HostUnavailableReason, 'initialization-failed'>;

export type DefaultHostSelection =
  | { selected: PreparedHostSelection }
  | { selected: null; reason: HostSelectionUnavailableReason };

export interface DefaultHostSelectionInput {
  /** App userData; generated profile and descriptor live under agent-backend/host. */
  userDataPath: string;
  /** Repository root in development, `process.resourcesPath` when packaged. */
  appRoot: string;
  packaged: boolean;
  platform: NodeJS.Platform;
  arch: string;
  env: Readonly<Record<string, string | undefined>>;
  /** The app's own Claude/Codex resolvers; nothing is taken from the Host-specific environment. */
  resolveClaude(): Promise<string | null>;
  resolveCodex(): Promise<string | null>;
  codexVersion(path: string): Promise<string | null>;
  /** Optional: the default model of the Codex account's own live catalog. */
  readCodexDefaultModel?(input: {
    binaryPath: string;
    env: Record<string, string>;
  }): Promise<string | null>;
  /** Original Main's closed network selection, used only for this ephemeral catalog process. */
  captureRuntimeTransport?: () => CapturedRuntimeTransport;
  /** Optional: the app's verified OpenCode binary and its exact version. */
  resolveOpenCode?(): Promise<{ path: string; version: string } | null>;
  prepare?: (input: HostSelectionInputs) => PreparedHostSelection;
  /** A foreground first selection must remain current immediately before preparation writes. */
  assertCurrent?: () => void;
}

/**
 * Host entry inside the packaged `legacy-agent-host` resource folder: the closure root staged by
 * scripts/legacy-agent-host/stage-host.ts, whose installed dependencies sit next to it.
 */
const PACKAGED_HOST_ENTRY = ['host', 'packages', '0000', 'dist', 'cli.js'] as const;

/** `AGENT_TEAMS_BACKEND=legacy` keeps the legacy execution path for this run. */
export const BACKEND_SELECTION_ENV = 'AGENT_TEAMS_BACKEND';

async function retainedOpenCodeBinary(
  userDataPath: string
): Promise<{ path: string; version: string } | null> {
  try {
    const previous = loadPreviousHostSelection(hostRootDirectory(userDataPath));
    if (!previous) return null;
    previous.assertCurrent();
    const defaultTemplate = previous.profile.runtime?.providerTemplates?.find(
      (row) => row.provider === 'opencode'
    );
    if (!defaultTemplate || defaultTemplate.provider !== 'opencode') return null;
    const account = previous.profile.runtime?.accountTemplates?.find(
      (row) => row.template.accountBinding === defaultTemplate.accountBinding
    );
    const profileId = account?.profileId;
    const descriptorRow = previous.descriptor.management?.find(
      (row) =>
        row.runtimeId === 'opencode' &&
        row.profileId ===
          (profileId ??
            previous.profile.management?.find(
              (seed) =>
                seed.provider === 'opencode' &&
                seed.accountBinding === defaultTemplate.accountBinding
            )?.profileId)
    );
    const selected = previous.profile.management?.find(
      (row) =>
        row.provider === 'opencode' &&
        row.accountBinding === defaultTemplate.accountBinding &&
        row.profileId === descriptorRow?.profileId
    );
    if (!descriptorRow || !selected || selected.executable.path.length === 0) return null;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(selected.executable.path)) hash.update(chunk);
    previous.assertCurrent();
    if (hash.digest('hex') !== selected.executable.sha256) return null;
    return { path: selected.executable.path, version: defaultTemplate.protocolRevision };
  } catch {
    return null;
  }
}

/**
 * The model a first Codex capture runs members on the provider default with. A captured template
 * keeps its model and the user's own Codex config wins, so the live catalog is read only when
 * neither exists; any failure leaves prepare to its static catalog default.
 */
async function firstCaptureCodexDefaultModel(
  input: DefaultHostSelectionInput,
  codexPath: string,
  nodePath: string
): Promise<HostSelectionInputs['codexDefaultModel']> {
  if (!input.readCodexDefaultModel) return undefined;
  try {
    const root = hostRootDirectory(input.userDataPath);
    // A first run has no Host root yet; an unreadable selection is left to prepare to report.
    const previous = existsSync(root) ? loadPreviousHostSelection(root) : null;
    if (previous?.profile.runtime?.providerTemplates?.some((row) => row.provider === 'codex'))
      return undefined;
    const home = realpathSync(homedir());
    const codexHome = realpathSync(hostCodexHome(home));
    if (readUserCodexModel(codexHome)) return undefined;
    // The same account environment the Host's Codex runs with.
    let env = {
      ...claudeHostEnvironment({ home, tmp: tmpdir(), path: hostProcessPath(nodePath) }),
      CODEX_HOME: codexHome,
    };
    const transport = input.captureRuntimeTransport?.();
    if (transport) {
      transport.assertCurrent();
      const material = runtimeTransportMaterialSchema.parse(transport.material);
      if (material.platform !== input.platform)
        throw new Error('Captured runtime transport unavailable');
      env = {
        ...withoutRuntimeTransportEnvironment(env, material.platform),
        ...projectRuntimeTransportEnvironment(material.environment, undefined, material.platform),
        CODEX_HOME: codexHome,
      };
      transport.assertCurrent();
    }
    const model = await input.readCodexDefaultModel({ binaryPath: codexPath, env });
    transport?.assertCurrent();
    return model ? { model, codexHome } : undefined;
  } catch {
    return undefined;
  }
}

/** Extract only the previously captured app-managed route definitions; never native credentials. */
export function retainedManagedOpenCodeProviderDefinitions(profile: {
  management?: readonly {
    provider: string;
    credentialSource?: string;
    environment: Record<string, string>;
  }[];
}): Record<string, unknown> {
  const providers: Record<string, unknown> = {};
  for (const seed of profile.management ?? []) {
    if (seed.provider !== 'opencode' || seed.credentialSource !== 'app-managed') continue;
    const raw = seed.environment.OPENCODE_CONFIG_CONTENT;
    if (typeof raw !== 'string') continue;
    let config: unknown;
    try {
      config = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!config || typeof config !== 'object' || Array.isArray(config)) continue;
    const definitions = (config as Record<string, unknown>).provider;
    if (!definitions || typeof definitions !== 'object' || Array.isArray(definitions)) continue;
    for (const [id, definition] of Object.entries(definitions))
      if (!Object.hasOwn(providers, id)) providers[id] = definition;
  }
  return providers;
}

/** Reuse verified captured managed routes when the public model catalog is unavailable. */
function retainedManagedOpenCodeProviders(userDataPath: string): Record<string, unknown> {
  try {
    const previous = loadPreviousHostSelection(hostRootDirectory(userDataPath));
    if (!previous) return {};
    previous.assertCurrent();
    const providers = retainedManagedOpenCodeProviderDefinitions(previous.profile);
    previous.assertCurrent();
    return providers;
  } catch {
    // A corrupt or no-longer-current snapshot is never used as route evidence.
    return {};
  }
}

function stagedNode(resourceRoot: string, platform: NodeJS.Platform, arch: string): string | null {
  const root = join(resourceRoot, 'legacy-agent-host', 'node');
  let versions: string[];
  try {
    versions = readdirSync(root).filter((name) => /^v\d+\.\d+\.\d+$/.test(name));
  } catch {
    return null;
  }
  const newest = versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
  if (!newest) return null;
  const executable = join(
    root,
    newest,
    `${platform}-${arch}`,
    platform === 'win32' ? 'node.exe' : 'node'
  );
  return existsSync(executable) ? executable : null;
}

/**
 * Resolves the Host's inputs from what the app already ships and resolves (staged Node, built Host entry,
 * the user's Claude/Codex CLIs) and writes its private profile and descriptor. Never throws: any missing
 * input leaves the selected Host unavailable for this session; it never selects a replacement runtime.
 */
export async function resolveDefaultHostSelection(
  input: DefaultHostSelectionInput
): Promise<DefaultHostSelection> {
  if (input.env[BACKEND_SELECTION_ENV] === 'legacy') return { selected: null, reason: 'disabled' };
  const resourceRoot = input.packaged ? input.appRoot : join(input.appRoot, 'resources');
  const nodePath = stagedNode(resourceRoot, input.platform, input.arch);
  if (!nodePath) return { selected: null, reason: 'node-missing' };
  const hostEntryPath = input.packaged
    ? join(input.appRoot, 'legacy-agent-host', ...PACKAGED_HOST_ENTRY)
    : join(input.appRoot, 'packages', 'legacy-agent-host', 'dist', 'cli.js');
  if (!existsSync(hostEntryPath)) return { selected: null, reason: 'host-entry-missing' };
  const claudePath = await input.resolveClaude().catch(() => null);
  const codexPath = await input.resolveCodex().catch(() => null);
  const codexVersion = codexPath ? await input.codexVersion(codexPath).catch(() => null) : null;
  const qualifiedCodex =
    codexPath && codexVersion && isQualifiedCodexVersion(codexVersion, input.platform, input.arch)
      ? { codexPath, codexProtocolRevision: codexVersion }
      : null;
  const codexDefaultModel = qualifiedCodex
    ? await firstCaptureCodexDefaultModel(input, qualifiedCodex.codexPath, nodePath)
    : undefined;
  const codex = qualifiedCodex
    ? { ...qualifiedCodex, ...(codexDefaultModel ? { codexDefaultModel } : {}) }
    : {};
  const resolvedOpenCodeBinary = await input.resolveOpenCode?.().catch(() => null);
  const retainedBinary = await retainedOpenCodeBinary(input.userDataPath);
  // A still-verified captured CLI remains the original account's runtime after rediscovery.
  const openCodeCandidates = [retainedBinary, resolvedOpenCodeBinary].filter(
    (candidate, index, candidates): candidate is { path: string; version: string } =>
      candidate !== null &&
      candidate !== undefined &&
      candidates.findIndex((other) => other?.path === candidate.path) === index
  );
  try {
    let encounteredSupportMissing = false;
    let opencode: Awaited<ReturnType<typeof captureDefaultHostOpenCode>> = {};
    for (const candidate of openCodeCandidates) {
      let candidateSupportMissing = false;
      const selected = await captureDefaultHostOpenCode(
        candidate,
        input.platform,
        input.arch
      ).catch((error): Awaited<ReturnType<typeof captureDefaultHostOpenCode>> => {
        if (!(error instanceof DefaultHostOpenCodeSupportUnavailable)) throw error;
        candidateSupportMissing = true;
        return {};
      });
      if (selected.opencodePath) {
        opencode = selected;
        break;
      }
      encounteredSupportMissing ||= candidateSupportMissing;
    }
    const supportMissing = !opencode.opencodePath && encounteredSupportMissing;
    if (!claudePath && !('codexPath' in codex) && !opencode.opencodePath)
      return {
        selected: null,
        reason: supportMissing ? 'opencode-support-missing' : 'providers-unavailable',
      };
    const openCodePublicProviders =
      !input.prepare && opencode.opencodePath
        ? {
            ...retainedManagedOpenCodeProviders(input.userDataPath),
            // Current routes must reach seed preservation so changed accounts are held.
            ...(await loadSavedOpenCodeProviderDefinitions(homedir(), {
              allowNetwork: false,
            }).catch(() => ({}))),
          }
        : undefined;
    const windowsBroker = captureDefaultHostWindows(resourceRoot, input.platform, input.arch);
    input.assertCurrent?.();
    const selected = (input.prepare ?? prepareHostSelection)({
      userDataPath: input.userDataPath,
      nodePath,
      hostEntryPath,
      ...(windowsBroker ? { windowsBroker } : {}),
      ...(claudePath ? { claudePath } : {}),
      ...codex,
      ...opencode,
      ...(openCodePublicProviders !== undefined ? { openCodePublicProviders } : {}),
      ...(supportMissing ? { opencodeSupportMissing: true } : {}),
    });
    return { selected };
  } catch (error) {
    return {
      selected: null,
      reason:
        error instanceof HostProfileSettingsChanged
          ? 'account-settings-changed'
          : 'selection-failed',
    };
  }
}
