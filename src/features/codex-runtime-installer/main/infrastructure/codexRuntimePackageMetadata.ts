import { getPreferredQualifiedCodexVersion } from '@agent-teams/legacy-agent-host/runtime-sources';

export interface NpmCodexPackageMetadata {
  name?: string;
  version?: string;
  dist?: { tarball?: string; integrity?: string };
  optionalDependencies?: Record<string, string>;
}

/** Capture once before acquisition; explicit Legacy keeps its historical latest route. */
export function codexRuntimeInstallVersion(): string {
  return process.env.AGENT_TEAMS_BACKEND === 'legacy'
    ? 'latest'
    : getPreferredQualifiedCodexVersion();
}

export async function fetchCodexPackageMetadata(
  version: string,
  timeoutMs = 60_000
): Promise<NpmCodexPackageMetadata> {
  const url = `https://registry.npmjs.org/${encodeURIComponent('@openai/codex')}/${encodeURIComponent(version)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
    const metadata = JSON.parse(await response.text()) as NpmCodexPackageMetadata;
    if (
      !metadata.version ||
      !metadata.dist?.tarball ||
      !metadata.dist.integrity ||
      (version !== 'latest' && metadata.version !== version)
    )
      throw new Error(`Invalid npm metadata for @openai/codex@${version}`);
    return metadata;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveLatestCodexVersion(): Promise<string | null> {
  return (await fetchCodexPackageMetadata(codexRuntimeInstallVersion(), 8_000)).version ?? null;
}
