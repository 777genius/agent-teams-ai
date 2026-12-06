import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { prepareHostSelection } from './prepareHostSelection';

import type { HostSelectionInputs } from './prepareHostSelection';
import type { HostUnavailableReason } from '@features/agent-backend/contracts';

/** Codex protocol revisions the Host profile schema accepts; any other CLI is left out of the Host. */
const SUPPORTED_CODEX_VERSIONS = new Set(['0.162.0', '0.169.0']);
/** OpenCode V1 revisions the Host profile schema accepts; other generations are excluded from the Host profile. */
const SUPPORTED_OPENCODE_VERSIONS = new Set(['1.18.35', '1.19.4']);

export type HostSelectionUnavailableReason =
  | 'disabled'
  | Exclude<HostUnavailableReason, 'initialization-failed'>;

export type DefaultHostSelection =
  | { selected: { path: string; sha256: string } }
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
  /** Optional: the app's verified OpenCode binary and its exact version. */
  resolveOpenCode?(): Promise<{ path: string; version: string } | null>;
  prepare?: (input: HostSelectionInputs) => { path: string; sha256: string };
}

/**
 * Host entry inside the packaged `legacy-agent-host` resource folder: the closure root staged by
 * scripts/legacy-agent-host/stage-host.ts, whose installed dependencies sit next to it.
 */
const PACKAGED_HOST_ENTRY = ['host', 'packages', '0000', 'dist', 'cli.js'] as const;

/** `AGENT_TEAMS_BACKEND=legacy` keeps the legacy execution path for this run. */
export const BACKEND_SELECTION_ENV = 'AGENT_TEAMS_BACKEND';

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
  const codex =
    codexPath && codexVersion && SUPPORTED_CODEX_VERSIONS.has(codexVersion)
      ? { codexPath, codexProtocolRevision: codexVersion as '0.162.0' | '0.169.0' }
      : {};
  const openCodeBinary = await input.resolveOpenCode?.().catch(() => null);
  const opencode =
    openCodeBinary && SUPPORTED_OPENCODE_VERSIONS.has(openCodeBinary.version)
      ? {
          opencodePath: openCodeBinary.path,
          opencodeProtocolRevision: openCodeBinary.version as '1.18.35' | '1.19.4',
        }
      : {};
  if (!claudePath && !('codexPath' in codex) && !('opencodePath' in opencode))
    return { selected: null, reason: 'providers-unavailable' };
  try {
    const selected = (input.prepare ?? prepareHostSelection)({
      userDataPath: input.userDataPath,
      nodePath,
      hostEntryPath,
      ...(claudePath ? { claudePath } : {}),
      ...codex,
      ...opencode,
    });
    return { selected };
  } catch {
    return { selected: null, reason: 'selection-failed' };
  }
}
