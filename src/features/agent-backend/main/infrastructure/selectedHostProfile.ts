import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';

import { captureHostProfile as captureSelectedProfile } from '@agent-teams/legacy-agent-host/owned-process/captured-profile';

import { resolveElectronNodeLaunch } from '../../../../main/utils/electronNodeLaunch';
import { execFileWithLinuxChildLaunch } from '../../../../main/utils/linuxChildLaunch';

import {
  assertRetainedDesktopBackendDescriptor,
  readRetainedDesktopOwnerOriginal,
} from './loadDesktopBackendDescriptor';

import type { HostClientFailureCode, HostRequestOutcome } from '../../contracts';
import type { CapturedHostClientOptions } from './CapturedHostClientState';
import type { SelectedHostProfile } from '@agent-teams/legacy-agent-host/owned-process/captured-profile';

export class HostClientError extends Error {
  constructor(
    readonly code: HostClientFailureCode,
    readonly outcome: HostRequestOutcome
  ) {
    super(`Host client: ${code} (${outcome})`);
    this.name = 'HostClientError';
  }
}

export type { SelectedHostProfile } from '@agent-teams/legacy-agent-host/owned-process/captured-profile';

export function captureHostProfile(profile: SelectedHostProfile): SelectedHostProfile {
  try {
    return captureSelectedProfile(profile);
  } catch {
    throw new HostClientError('invalid-profile', 'not-dispatched');
  }
}

/** Complete private JSON source; metadata attachment never publishes a fast material witness. */
export function captureHostLauncherSource(profile: SelectedHostProfile): unknown {
  const {
    env,
    startupTimeoutMs: _startup,
    requestTimeoutMs: _request,
    writeTimeoutMs: _write,
    shutdownTimeoutMs: _shutdown,
    ...source
  } = profile;
  return JSON.parse(
    JSON.stringify({
      ...source,
      env: Object.entries(env).sort(([a], [b]) => a.localeCompare(b)),
    })
  );
}

/** Only this final private spawn environment carries the positive source installation. */
export function captureHostLaunchEnvironment(
  profile: SelectedHostProfile,
  prompt: Readonly<Record<string, string>>,
  review: Readonly<Record<string, string>>,
  installation: CapturedHostClientOptions['sourceInstallation']
): { readonly environment: Readonly<Record<string, string>>; assertOriginal(): void } {
  const reserved = [
    'LEGACY_AGENT_HOST_SOURCE_AUTHORITY_KIND',
    'LEGACY_AGENT_HOST_DESKTOP_DESCRIPTOR_PATH',
    'LEGACY_AGENT_HOST_DESKTOP_DESCRIPTOR_SHA256',
  ];
  if (
    Object.keys(profile.env).some((key) =>
      reserved.includes(process.platform === 'win32' ? key.toUpperCase() : key)
    )
  )
    throw new HostClientError('invalid-profile', 'not-dispatched');
  const descriptor = installation?.descriptor,
    owner = installation?.owner;
  const original =
    descriptor && owner ? readRetainedDesktopOwnerOriginal(descriptor, owner) : undefined;
  if (
    installation &&
    (!descriptor || !owner || !original || !isDeepStrictEqual(owner.profile, profile))
  )
    throw new HostClientError('profile-mismatch', 'not-dispatched');
  const assertOriginal = () => {
    if (!descriptor || !owner || !original) return;
    assertRetainedDesktopBackendDescriptor(descriptor);
    if (
      readRetainedDesktopOwnerOriginal(descriptor, owner) !== original ||
      !isDeepStrictEqual(owner.profile, profile)
    )
      throw new HostClientError('profile-mismatch', 'not-dispatched');
  };
  assertOriginal();
  return Object.freeze({
    assertOriginal,
    environment: Object.freeze({
      ...profile.env,
      ...prompt,
      ...review,
      ...(original
        ? {
            LEGACY_AGENT_HOST_SOURCE_AUTHORITY_KIND: 'desktop',
            LEGACY_AGENT_HOST_DESKTOP_DESCRIPTOR_PATH: original.descriptor.selection.path,
            LEGACY_AGENT_HOST_DESKTOP_DESCRIPTOR_SHA256: original.descriptor.selection.sha256,
          }
        : {}),
    }),
  });
}

/** Actual spawn/child capture stays after the client's final seal and startup-cutoff checks. */
export async function resolveCapturedHostLaunch(
  profile: SelectedHostProfile,
  environment: Readonly<Record<string, string>>
) {
  const launch = await resolveElectronNodeLaunch(
    profile.nodeExecutable,
    [profile.hostEntry],
    'generic'
  );
  const stdio: ['pipe', 'pipe', 'pipe'] = ['pipe', 'pipe', 'pipe'];
  return { ...launch, options: { cwd: profile.cwd, env: environment, stdio, windowsHide: true } };
}

export function remainingHostStartup(
  profile: SelectedHostProfile,
  remaining?: () => number
): number {
  if (!remaining) return profile.startupTimeoutMs;
  try {
    const value = Math.floor(remaining());
    if (Number.isSafeInteger(value) && value > 0) return Math.min(profile.startupTimeoutMs, value);
  } catch {
    /* The original recovery cutoff/currentness remains authoritative. */
  }
  throw new HostClientError('request-timeout', 'not-dispatched');
}

export async function validateHostProfile(
  profile: SelectedHostProfile,
  remaining?: () => number
): Promise<void> {
  try {
    remainingHostStartup(profile, remaining);
    for (const [path, expected] of [
      [profile.nodeExecutable, profile.nodeSha256],
      [profile.hostEntry, profile.hostEntrySha256],
    ]) {
      if ((await realpath(path)) !== path || !(await stat(path)).isFile()) {
        throw new HostClientError('profile-mismatch', 'not-dispatched');
      }
      remainingHostStartup(profile, remaining);
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(path)) hash.update(chunk);
      remainingHostStartup(profile, remaining);
      const digest = hash.digest('hex');
      if (digest !== expected) throw new HostClientError('profile-mismatch', 'not-dispatched');
    }
    await access(profile.nodeExecutable, constants.X_OK);
    if (!(await stat(profile.cwd)).isDirectory() || !(await stat(profile.env.HOME)).isDirectory()) {
      throw new HostClientError('invalid-profile', 'not-dispatched');
    }
    remainingHostStartup(profile, remaining);
    const launch = await resolveElectronNodeLaunch(
      profile.nodeExecutable,
      ['--version'],
      'generic'
    );
    const version = await new Promise<string>((resolve, reject) => {
      execFileWithLinuxChildLaunch(
        launch.command,
        launch.args,
        {
          cwd: profile.cwd,
          env: { ...profile.env },
          timeout: remainingHostStartup(profile, remaining),
          maxBuffer: 1024,
          windowsHide: true,
        },
        (error, stdout) => (error ? reject(error) : resolve(String(stdout).trim()))
      );
    });
    remainingHostStartup(profile, remaining);
    if (version !== profile.nodeVersion)
      throw new HostClientError('profile-mismatch', 'not-dispatched');
  } catch (error) {
    if (error instanceof HostClientError) throw error;
    throw new HostClientError('invalid-profile', 'not-dispatched');
  }
}
