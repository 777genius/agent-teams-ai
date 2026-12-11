import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import {
  captureOpenCodeConfigurationSource,
  OpenCodeConfigurationError,
} from './OpenCodeConfigurationSource.js';
import {
  captureGatewayOwnership,
  gatewayOwnershipLocation,
} from './OpenCodeGatewayArtifactOwnership.js';
import { resolveOpenCodeEnvironment } from './resolveOpenCodeEnvironment.js';

import type { BigIntStats } from 'node:fs';
import type { OpenCodeMemberProfile } from '../../composition/runtimeProfile.js';

const held = (): never => {
  throw new OpenCodeConfigurationError('configuration-changed');
};
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const selection = (profile: OpenCodeMemberProfile) => ({
  cwd: profile.cwd,
  environment: profile.environment,
  providerId: profile.nativeOptions.providerId,
  generation: profile.nativeGeneration ?? 'v1',
  reference: profile.embedded?.configurationSource ?? null,
});
const identity = (stat: BigIntStats) =>
  [stat.dev, stat.ino, stat.mode, stat.uid, stat.size, stat.mtimeNs, stat.ctimeNs]
    .map(String)
    .join(':');

/** An external native key is observed privately; no key bytes or fast verifier enter a receipt. */
function captureExternalKey(path: string) {
  if (!isAbsolute(path) || resolve(path) !== path || /[\0\r\n]/u.test(path)) return held();
  const observe = () => {
    const canonical = realpathSync(path),
      link = identity(lstatSync(path, { bigint: true }));
    // Both ordinary app keys and Gateway keys use this directory. Missing ownership is ambiguous.
    if (canonical.split(sep).some((part) => part.toLowerCase() === 'agent-teams-credentials'))
      return held();
    const before = lstatSync(canonical, { bigint: true });
    if (!before.isFile() || before.isSymbolicLink() || before.size < 1n || before.size > 8192n)
      return held();
    const fd = openSync(canonical, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      if (identity(fstatSync(fd, { bigint: true })) !== identity(before)) return held();
      const buffer = Buffer.alloc(8193);
      let length = 0;
      while (length < buffer.length) {
        const count = readSync(fd, buffer, length, buffer.length - length, length);
        if (!count) break;
        length += count;
      }
      if (
        !length ||
        length > 8192 ||
        realpathSync(path) !== canonical ||
        identity(lstatSync(path, { bigint: true })) !== link ||
        identity(lstatSync(canonical, { bigint: true })) !== identity(before) ||
        identity(fstatSync(fd, { bigint: true })) !== identity(before)
      )
        return held();
      return { canonical, link, identity: identity(before), bytes: buffer.subarray(0, length) };
    } finally {
      closeSync(fd);
    }
  };
  const original = observe();
  return () => {
    const next = observe();
    if (
      next.canonical !== original.canonical ||
      next.link !== original.link ||
      next.identity !== original.identity ||
      !next.bytes.equals(original.bytes)
    )
      held();
  };
}

/** Positive source evidence only. The existing configuration/account owners still qualify native work. */
export function captureNativeOpenCodeProviderOrigin(profile: OpenCodeMemberProfile) {
  const original = structuredClone(selection(profile));
  const stable = () => isDeepStrictEqual(selection(profile), original);
  const environment = (name: string) => {
    const entries = Object.entries(profile.environment).filter(
      ([key]) => key.toUpperCase() === name
    );
    if (entries.length > 1) return held();
    return entries[0]?.[1].trim();
  };
  if (environment('OPENCODE_CONFIG_DIR')) return held();
  const disableProject = environment('OPENCODE_DISABLE_PROJECT_CONFIG');
  if (disableProject && !['0', '1', 'false', 'true'].includes(disableProject)) return held();
  const expected = profile.embedded?.configurationSource;
  // A protected original requires its actual completed nominal. Never replace it with a fresh legacy read.
  const source = captureOpenCodeConfigurationSource(
    profile,
    expected,
    stable,
    expected?.scope ?? (disableProject === '1' || disableProject === 'true' ? 'global' : 'project')
  );
  if (!('files' in source.reference)) return held();
  const config = source.read(),
    providers = object(config.provider) ? config.provider : undefined;
  const provider = providers?.[original.providerId];
  if (
    !object(provider) ||
    typeof provider.npm !== 'string' ||
    !provider.npm ||
    !object(provider.options) ||
    !source.selectedKeyOrigin(original.providerId)
  )
    return held();
  const rawKey = provider.options.apiKey;
  if (typeof rawKey !== 'string' || !rawKey.trim() || Buffer.byteLength(rawKey) > 8192)
    return held();
  const key = rawKey.includes('{file:')
    ? rawKey
    : resolveOpenCodeEnvironment(rawKey, profile.environment, 8192, held);
  if (typeof key !== 'string' || !key.trim() || key.includes('\0')) return held();
  let keyCurrent: (() => void) | undefined;
  if (key.includes('{file:')) {
    const match = /^\{file:([^{}]+)\}$/u.exec(key);
    if (!match) return held();
    keyCurrent = captureExternalKey(match[1]!);
  } else if (/\{env:|\$\{/u.test(key)) return held();

  const home = environment('HOME') || environment('USERPROFILE');
  if (!home) return held();
  const homes = new Set([home]),
    paths = new Set(source.reference.files.map((file) => file.path));
  for (const path of paths) {
    const parent = dirname(path);
    if (basename(parent) === 'opencode' && basename(dirname(parent)) === '.config')
      homes.add(dirname(dirname(parent)));
    try {
      paths.add(realpathSync(path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  for (const candidate of homes) {
    const canonical = realpathSync(candidate);
    for (const name of ['opencode.json', 'opencode.jsonc'])
      paths.add(join(canonical, '.config', 'opencode', name));
  }
  const markers = [...homes].flatMap((candidate) =>
    [...paths].map((configPath) => {
      const location = gatewayOwnershipLocation(candidate, configPath, original.providerId);
      const captured = captureGatewayOwnership(location.markerPath);
      if (captured.ownership !== null) return held();
      return { home: candidate, configPath, markerPath: location.markerPath, captured };
    })
  );
  let lost = false;
  const assertCurrent = (current: OpenCodeMemberProfile = profile) => {
    if (lost) return held();
    try {
      if (!stable() || !isDeepStrictEqual(selection(current), original) || !source.isCurrent())
        return held();
      keyCurrent?.();
      for (const marker of markers) {
        if (
          gatewayOwnershipLocation(marker.home, marker.configPath, original.providerId)
            .markerPath !== marker.markerPath
        )
          return held();
        marker.captured.assertCurrent();
      }
      if (!stable() || !source.isCurrent()) return held();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  assertCurrent();
  return assertCurrent;
}
