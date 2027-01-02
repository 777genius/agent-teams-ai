export interface ParsedAppVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly string[];
  readonly build: readonly string[];
}

const CORE_PART_PATTERN = /^\d{1,10}$/;
const IDENTIFIER_PATTERN = /^[0-9A-Za-z-]+$/;
const NUMERIC_IDENTIFIER = /^\d+$/;

function parseCorePart(raw: string): number | null {
  if (!CORE_PART_PATTERN.test(raw)) return null;
  if (raw.length > 1 && raw.startsWith('0')) return null;
  return Number(raw);
}

function parseIdentifiers(raw: string | undefined): readonly string[] | null {
  if (raw === undefined) return [];
  if (raw.length === 0) return null;
  const identifiers = raw.split('.');
  return identifiers.every((identifier) => IDENTIFIER_PATTERN.test(identifier))
    ? identifiers
    : null;
}

export function parseAppVersion(raw: unknown): ParsedAppVersion | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const withoutPrefix = /^v/i.test(trimmed) ? trimmed.slice(1) : trimmed;
  const plusIndex = withoutPrefix.indexOf('+');
  const versionPart = plusIndex === -1 ? withoutPrefix : withoutPrefix.slice(0, plusIndex);
  const buildPart = plusIndex === -1 ? undefined : withoutPrefix.slice(plusIndex + 1);
  const dashIndex = versionPart.indexOf('-');
  const corePart = dashIndex === -1 ? versionPart : versionPart.slice(0, dashIndex);
  const prereleasePart = dashIndex === -1 ? undefined : versionPart.slice(dashIndex + 1);
  const core = corePart.split('.');
  if (core.length !== 3) return null;
  const [major, minor, patch] = core.map(parseCorePart);
  if (major === null || minor === null || patch === null) return null;
  const prerelease = parseIdentifiers(prereleasePart);
  const build = parseIdentifiers(buildPart);
  if (!prerelease || !build) return null;
  return { major, minor, patch, prerelease, build };
}

function comparePrerelease(left: readonly string[], right: readonly string[]): number {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    if (index >= left.length) return -1;
    if (index >= right.length) return 1;
    const leftPart = left[index];
    const rightPart = right[index];
    const leftNumeric = NUMERIC_IDENTIFIER.test(leftPart);
    const rightNumeric = NUMERIC_IDENTIFIER.test(rightPart);
    if (leftNumeric && rightNumeric) {
      const difference = Number(leftPart) - Number(rightPart);
      if (difference !== 0) return difference < 0 ? -1 : 1;
      continue;
    }
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    if (leftPart !== rightPart) return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

export function compareAppVersions(left: string, right: string): number | null {
  const leftVersion = parseAppVersion(left);
  const rightVersion = parseAppVersion(right);
  if (!leftVersion || !rightVersion) return null;
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (leftVersion[key] !== rightVersion[key]) {
      return leftVersion[key] < rightVersion[key] ? -1 : 1;
    }
  }
  if (!leftVersion.prerelease.length && !rightVersion.prerelease.length) return 0;
  if (!leftVersion.prerelease.length) return 1;
  if (!rightVersion.prerelease.length) return -1;
  return comparePrerelease(leftVersion.prerelease, rightVersion.prerelease);
}

export function formatParsedAppVersion(version: ParsedAppVersion): string {
  const core = `${version.major}.${version.minor}.${version.patch}`;
  return version.prerelease.length ? `${core}-${version.prerelease.join('.')}` : core;
}

export function normalizeAppVersion(raw: string): string {
  const trimmed = raw.trim();
  return /^v/i.test(trimmed) ? trimmed.slice(1) : trimmed;
}

export function isPrereleaseVersion(version: string): boolean {
  const parsed = parseAppVersion(version);
  return Boolean(parsed && parsed.prerelease.length > 0);
}

export function getPrereleaseLabel(version: string): string | null {
  const parsed = parseAppVersion(version);
  const label = parsed?.prerelease[0];
  return label ? label.toUpperCase() : null;
}

export function shouldOfferAppUpdate(installedVersion: string, candidateVersion: string): boolean {
  const comparison = compareAppVersions(installedVersion, candidateVersion);
  if (comparison === null || comparison >= 0) return false;
  return !isPrereleaseVersion(candidateVersion) || isPrereleaseVersion(installedVersion);
}
