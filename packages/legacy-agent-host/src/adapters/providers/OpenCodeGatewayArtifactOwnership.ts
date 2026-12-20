import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';

import type { BigIntStats } from 'node:fs';
import type { SecretFingerprintKdf } from '../../management/secretFingerprint.js';

export interface OpenCodeGatewayProviderTarget {
  readonly teamName: string;
  readonly memberName: string;
  readonly gatewayUsageRef: string;
}
export interface OpenCodeGatewayProviderRetireTarget extends OpenCodeGatewayProviderTarget {
  readonly providerId: string;
}
export interface OpenCodeGatewayProviderOwnership extends OpenCodeGatewayProviderRetireTarget {
  readonly schemaVersion: 1;
  readonly owner: 'agent-teams-gateway';
  readonly configPath: string;
  readonly credentialReference: string;
  readonly providerDigest: string;
  readonly previousProviderDigest?: string;
  readonly inputDigest: string;
  /** Original legacy markers keep their absent descriptor and historical fingerprint. */
  readonly inputFingerprintKdf?: SecretFingerprintKdf;
}

export class OpenCodeGatewayArtifactOwnershipError extends Error {
  constructor() {
    super('The gateway provider artifact ownership or configuration changed.');
  }
}
const invalid = (): never => {
  throw new OpenCodeGatewayArtifactOwnershipError();
};
const identity = (stat: BigIntStats) =>
  [stat.dev, stat.ino, stat.mode, stat.uid, stat.size, stat.mtimeNs, stat.ctimeNs]
    .map(String)
    .join(':');
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** The existing writer owns matching/retirement policy; this sole decoder preserves its wire form. */
export function parseGatewayOwnership(raw: string): OpenCodeGatewayProviderOwnership {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as OpenCodeGatewayProviderOwnership;
}

/** A read never creates the credential directory or follows a replacement directory link. */
export function gatewayOwnershipLocation(homePath: string, configPath: string, providerId: string) {
  const home = realpathSync(homePath);
  let directory = home;
  for (const segment of ['.config', 'opencode', 'agent-teams-credentials']) {
    directory = join(directory, segment);
    try {
      const stat = lstatSync(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return invalid();
    } catch (error) {
      if (!missing(error)) throw error;
      break;
    }
  }
  directory = join(home, '.config', 'opencode', 'agent-teams-credentials');
  const scope = createHash('sha256').update(resolve(configPath)).digest('hex').slice(0, 16);
  return { directory, markerPath: join(directory, `${providerId}-${scope}.owner.json`) };
}

function parents(path: string): string[] | undefined {
  if (!isAbsolute(path) || resolve(path) !== path) return invalid();
  const root = parse(path).root;
  let directory = root;
  const result: string[] = [];
  for (const part of dirname(path).slice(root.length).split(sep).filter(Boolean)) {
    directory = join(directory, part);
    let stat: BigIntStats;
    try {
      stat = lstatSync(directory, { bigint: true });
    } catch (error) {
      if (missing(error)) return undefined;
      throw error;
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) return invalid();
    result.push(`${directory}:${stat.dev}:${stat.ino}:${stat.mode}:${stat.uid}`);
  }
  return result;
}

function observe(markerPath: string) {
  const directories = parents(markerPath);
  if (!directories) return undefined;
  let before: BigIntStats;
  try {
    before = lstatSync(markerPath, { bigint: true });
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
  if (!before.isFile() || before.isSymbolicLink() || before.size > 16_384n) return invalid();
  const fd = openSync(markerPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (identity(fstatSync(fd, { bigint: true })) !== identity(before)) return invalid();
    const buffer = Buffer.alloc(16_385);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length, length);
      if (!count) break;
      length += count;
    }
    if (
      length > 16_384 ||
      identity(fstatSync(fd, { bigint: true })) !== identity(before) ||
      identity(lstatSync(markerPath, { bigint: true })) !== identity(before) ||
      JSON.stringify(parents(markerPath)) !== JSON.stringify(directories)
    )
      return invalid();
    const bytes = buffer.subarray(0, length);
    return {
      value: parseGatewayOwnership(bytes.toString('utf8')),
      bytes,
      identity: `${JSON.stringify(directories)}:${identity(before)}`,
    };
  } finally {
    closeSync(fd);
  }
}

/** Canonical read shared by the Main writer and the Host's checking-only source capture. */
export function readGatewayOwnership(markerPath: string): OpenCodeGatewayProviderOwnership | null {
  return observe(markerPath)?.value ?? null;
}

/** Retain one original observation; disappearance/replacement cannot revive a lost capture. */
export function captureGatewayOwnership(markerPath: string) {
  const original = observe(markerPath);
  let lost = false;
  return Object.freeze({
    ownership: original ? structuredClone(original.value) : null,
    assertCurrent() {
      if (lost) return invalid();
      try {
        const next = observe(markerPath);
        if (
          original
            ? !next || next.identity !== original.identity || !next.bytes.equals(original.bytes)
            : next !== undefined
        )
          return invalid();
      } catch (error) {
        lost = true;
        throw error;
      }
    },
  });
}
