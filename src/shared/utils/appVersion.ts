export interface ParsedAppVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly string[];
  readonly build: readonly string[];
}

const APP_VERSION_PATTERN =
  /^v?((?:0|[1-9]\d{0,9})\.(?:0|[1-9]\d{0,9})\.(?:0|[1-9]\d{0,9}))(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/i;

const NUMERIC_IDENTIFIER = /^\d+$/;

export function parseAppVersion(raw: unknown): ParsedAppVersion | null {
  if (typeof raw !== 'string') return null;
  const match = APP_VERSION_PATTERN.exec(raw.trim());
  if (!match) return null;
  const [major, minor, patch] = match[1]!.split('.').map(Number);
  return {
    major,
    minor,
    patch,
    prerelease: match[2] ? match[2].split('.') : [],
    build: match[3] ? match[3].split('.') : [],
  };
}

function comparePrerelease(left: readonly string[], right: readonly string[]): number {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = left[index];
    const rightPart = right[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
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
