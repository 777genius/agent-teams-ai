/** Pure native version parsing shared with Desktop; V2 engine qualification stays separate. */
const MINIMUM_OPENCODE_V1_MINOR = 16;
export const MINIMUM_AGENT_TEAMS_OPENCODE_VERSION = `1.${MINIMUM_OPENCODE_V1_MINOR}.0`;

export interface OpenCodeSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

/** Normalize only the measured whole V2 CLI spelling; V1 remains bare semver. */
export function normalizeOpenCodeVersionText(raw: string): string {
  return raw
    .trim()
    .replace(/^opencode v(?=2\.)/, '')
    .replace(/^v/, '');
}

/** Whole CLI output only; never extract a version from arbitrary diagnostic text. */
export function parseOpenCodeSemver(raw: string): OpenCodeSemver | null {
  if (raw.length > 256) return null;
  const version = normalizeOpenCodeVersionText(raw);
  const metadata = version.split('+');
  const validIdentifiers = (value: string): boolean =>
    value.length > 0 && !/[^0-9A-Za-z.-]/.test(value) && !value.split('.').includes('');
  if (metadata.length > 2 || (metadata.length === 2 && !validIdentifiers(metadata[1]!)))
    return null;
  const prereleaseOffset = metadata[0]!.indexOf('-');
  const core = prereleaseOffset < 0 ? metadata[0]! : metadata[0]!.slice(0, prereleaseOffset);
  const suffix = prereleaseOffset < 0 ? null : metadata[0]!.slice(prereleaseOffset + 1);
  if (suffix !== null && !validIdentifiers(suffix)) return null;
  const components = core.split('.');
  if (components.length !== 3 || components.some((part) => !/^(0|[1-9]\d*)(?![\s\S])/.test(part)))
    return null;
  const [major, minor, patch] = components.map(Number) as [number, number, number];
  const prerelease = suffix?.split('.') ?? [];
  if (
    ![major, minor, patch].every(Number.isSafeInteger) ||
    prerelease.some((part) => /^\d+$/.test(part) && part.length > 1 && part.startsWith('0'))
  )
    return null;
  return { major, minor, patch, prerelease };
}

/** The V1 driver takes the exact canonical native version, never a substitute patch or CLI banner. */
export function isCanonicalOpenCodeV1Version(version: string): boolean {
  const parsed = parseOpenCodeSemver(version);
  return (
    parsed !== null &&
    parsed.major === 1 &&
    parsed.minor >= MINIMUM_OPENCODE_V1_MINOR &&
    parsed.prerelease.length === 0 &&
    version === `${parsed.major}.${parsed.minor}.${parsed.patch}`
  );
}
