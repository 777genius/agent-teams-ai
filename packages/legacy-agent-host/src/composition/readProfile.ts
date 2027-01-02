import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import { passCheck } from '../adapters/fs/verificationPass.js';
import { assertAcquiredProfileWriterLease } from '../adapters/profile/ProfileWriterLease.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import {
  captureProfileOriginal,
  decodeDesktopBackendDescriptor,
  readCapturedProfile,
} from '../owned-process/readCapturedProfile.js';
import {
  refuseRuntimeSourceAt as refuse,
  takeRuntimeSourceRefusalSite,
} from './runtimeSourceRefusalSite.js';
import { teamHostProfileSchema } from './teamHostProfile.js';

import type { ProfileWriterLease } from '../adapters/profile/ProfileWriterLease.js';
import type { HostServerOptions } from '../index.js';
import type { CapturedProfileOriginal } from '../owned-process/readCapturedProfile.js';
import type { RuntimeSourceInstallationView } from './runtimeSourceGrantAuthority.js';
import type { TeamHostProfile } from './teamHostProfile.js';

/** Captured private file and digest are supplied by the trusted Desktop profile. */
export function readTeamHostProfile(path: string, sha256: string): TeamHostProfile {
  return teamHostProfileSchema.parse(readCapturedProfile(path, sha256));
}

/** Strict Host parsing with the independently observed file retained for its actual owner. */
export function captureTeamHostProfile(
  path: string,
  sha256: string
): Readonly<{
  profile: TeamHostProfile;
  original: CapturedProfileOriginal;
}> {
  const original = captureProfileOriginal({ path, sha256, role: 'host-profile' });
  return Object.freeze({ profile: teamHostProfileSchema.parse(original.value), original });
}

type SourceFileSelection = Readonly<{ path: string; sha256: string }>;

export type HostSourceInstallation =
  | Readonly<{
      kind: 'file-desktop';
      profile: SourceFileSelection;
      descriptor: SourceFileSelection;
    }>
  | Readonly<{ kind: 'file-host-profile'; profile: SourceFileSelection }>
  | Readonly<{ kind: 'programmatic-host-profile' }>;

const fileSelectionSchema = z.object({ path: z.string(), sha256: z.string() }).strict();
const installationSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('file-desktop'),
      profile: fileSelectionSchema,
      descriptor: fileSelectionSchema,
    })
    .strict(),
  z.object({ kind: z.literal('file-host-profile'), profile: fileSelectionSchema }).strict(),
  z.object({ kind: z.literal('programmatic-host-profile') }).strict(),
]);
/**
 * Only the original process transport receives Main's captured source installation.
 * The stable Host entry stays byte-identical across Host builds, so the selection is
 * read here at construction instead of in cli.ts; every refusal happens before any
 * Host effect.
 */
export function captureTeamHostSourceInstallation(
  streams: Pick<HostServerOptions, 'input' | 'output'>,
  env: NodeJS.ProcessEnv = process.env
): HostSourceInstallation | undefined {
  if (streams.input !== process.stdin || streams.output !== process.stdout) return undefined;
  const path = env.LEGACY_AGENT_HOST_PROFILE_PATH;
  const sha256 = env.LEGACY_AGENT_HOST_PROFILE_SHA256;
  const kind = env.LEGACY_AGENT_HOST_SOURCE_AUTHORITY_KIND;
  const descriptorPath = env.LEGACY_AGENT_HOST_DESKTOP_DESCRIPTOR_PATH;
  const descriptorSha256 = env.LEGACY_AGENT_HOST_DESKTOP_DESCRIPTOR_SHA256;
  if (kind === undefined && descriptorPath === undefined && descriptorSha256 === undefined)
    return undefined;
  if (!path || !sha256) throw new Error('Invalid host profile');
  if (kind === 'desktop') {
    if (!descriptorPath || !descriptorSha256) throw new Error('Invalid source installation');
    return {
      kind: 'file-desktop',
      profile: { path, sha256 },
      descriptor: { path: descriptorPath, sha256: descriptorSha256 },
    };
  }
  if (kind === 'host-profile' && descriptorPath === undefined && descriptorSha256 === undefined)
    return { kind: 'file-host-profile', profile: { path, sha256 } };
  throw new Error('Invalid source installation');
}

const installationToken = Symbol('installed-runtime-source-authority');
const held = (): never => {
  throw new ManagementCommandError('held');
};

function captureInstallation(input: HostSourceInstallation): HostSourceInstallation {
  const selected = installationSchema.parse(input);
  if (selected.kind !== 'programmatic-host-profile') Object.freeze(selected.profile);
  if (selected.kind === 'file-desktop') Object.freeze(selected.descriptor);
  return Object.freeze(selected);
}

interface InstalledSourceOriginal {
  readonly profile: TeamHostProfile;
  readonly snapshot: TeamHostProfile;
  readonly lease: ProfileWriterLease;
  readonly installation: HostSourceInstallation;
  readonly raw: CapturedProfileOriginal | undefined;
  readonly descriptor: CapturedProfileOriginal | undefined;
  readonly view: RuntimeSourceInstallationView;
}

/** Host-only provenance: a view, callback or copied profile cannot install an original. */
export class InstalledRuntimeSourceAuthority {
  readonly #original: InstalledSourceOriginal;
  readonly #check = {};
  #lost = false;
  #lostSite = '';

  constructor(token: symbol, original: InstalledSourceOriginal) {
    if (token !== installationToken) held();
    this.#original = Object.freeze(original);
    Object.freeze(this);
  }

  #assertParent(): void {
    const { profile, snapshot, lease } = this.#original;
    try {
      assertAcquiredProfileWriterLease(lease, snapshot.owner.storageRoot);
    } catch {
      refuse('authLease');
    }
    if (!isDeepStrictEqual(profile, snapshot)) refuse('authSnap');
  }

  #assertOriginal(): void {
    if (this.#lost) refuse(`lost${this.#lostSite}`);
    try {
      // One physical verdict per verification pass; a refusal is never shared.
      passCheck(this.#check, () => {
        this.#assertParent();
        try {
          try {
            this.#original.raw?.assertCurrent();
          } catch {
            refuse('authRaw');
          }
          try {
            this.#original.descriptor?.assertCurrent();
          } catch {
            refuse('authDesc');
          }
        } finally {
          this.#assertParent();
        }
      });
    } catch {
      this.#lost = true;
      const site = takeRuntimeSourceRefusalSite() ?? 'Unknown';
      this.#lostSite = site.charAt(0).toUpperCase() + site.slice(1);
      refuse(site);
    }
  }

  static readCurrent(
    issuer: InstalledRuntimeSourceAuthority,
    profile: TeamHostProfile
  ): RuntimeSourceInstallationView {
    if (typeof issuer !== 'object' || issuer === null || !(#original in issuer))
      refuse('authIssuer');
    // A different caller's profile is not a loss of this installed original.
    if (issuer.#original.profile !== profile) refuse('authProfile');
    issuer.#assertOriginal();
    return issuer.#original.view;
  }
}

const readActualInstallation = InstalledRuntimeSourceAuthority.readCurrent;

/** Retain the SAME actual acquired lease, complete Host profile and captured files. */
export function installRuntimeSourceAuthority(
  profile: TeamHostProfile,
  lease: ProfileWriterLease,
  installation: HostSourceInstallation
): InstalledRuntimeSourceAuthority {
  try {
    const selected = captureInstallation(installation),
      root = profile.owner.storageRoot;
    assertAcquiredProfileWriterLease(lease, root);
    let snapshot: TeamHostProfile | undefined;
    try {
      snapshot = structuredClone(teamHostProfileSchema.parse(profile));
      if (!isDeepStrictEqual(profile, snapshot)) held();
      const raw =
        selected.kind === 'programmatic-host-profile'
          ? undefined
          : captureProfileOriginal({ ...selected.profile, role: 'host-profile' });
      if (raw && !isDeepStrictEqual(teamHostProfileSchema.parse(raw.value), snapshot)) held();
      const descriptor =
        selected.kind === 'file-desktop'
          ? captureProfileOriginal({ ...selected.descriptor, role: 'desktop-descriptor' })
          : undefined;
      let view: RuntimeSourceInstallationView = Object.freeze({ kind: 'host-profile' });
      if (descriptor && selected.kind === 'file-desktop') {
        const value = decodeDesktopBackendDescriptor(descriptor.value),
          hostOwner = snapshot.owner;
        const owners = value.owners.filter(
          (owner) => owner.ownerId === hostOwner.ownerId && owner.revision === hostOwner.revision
        );
        const owner = owners[0];
        if (
          owners.length !== 1 ||
          !owner ||
          owner.storageRoot !== hostOwner.storageRoot ||
          value.schemaVersion !== hostOwner.protocolVersion ||
          owner.profile.expectedBuildId !== hostOwner.buildId ||
          owner.profile.nodeSha256 !== hostOwner.nodeSha256 ||
          owner.profile.hostEntrySha256 !== hostOwner.hostEntrySha256 ||
          owner.profile.env.LEGACY_AGENT_HOST_PROFILE_PATH !== selected.profile.path ||
          owner.profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256 !== selected.profile.sha256
        )
          return held();
        view = Object.freeze({ kind: 'desktop', descriptor: value, owner });
      }
      const issuer = new InstalledRuntimeSourceAuthority(installationToken, {
        profile,
        snapshot,
        lease,
        installation: selected,
        raw,
        descriptor,
        view,
      });
      readActualInstallation(issuer, profile);
      return issuer;
    } finally {
      // Even a failed file observation must check the actual acquired root again.
      assertAcquiredProfileWriterLease(lease, root);
      if (snapshot && !isDeepStrictEqual(profile, snapshot)) held();
    }
  } catch {
    return held();
  }
}

/** Checking-only authority; actual undefined cannot be replaced by a future proof. */
export function assertInstalledRuntimeSourceAuthority(
  issuer: InstalledRuntimeSourceAuthority,
  profile: TeamHostProfile
): void {
  readActualInstallation(issuer, profile);
}

/** Frozen metadata only; callers must retain and recheck the actual issuer separately. */
export function readInstalledRuntimeSourceAuthority(
  issuer: InstalledRuntimeSourceAuthority | undefined,
  profile: TeamHostProfile
): RuntimeSourceInstallationView {
  return readActualInstallation(issuer ?? refuse('authAbsent'), profile);
}
