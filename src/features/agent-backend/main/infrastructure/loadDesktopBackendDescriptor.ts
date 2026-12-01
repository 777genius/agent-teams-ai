import { isDeepStrictEqual } from 'node:util';

import {
  captureProfileOriginalAsync,
  decodeDesktopBackendDescriptor,
  hostOwnerSchema,
} from '@agent-teams/legacy-agent-host/owned-process/captured-profile';

import { BackendRoutingError, ownerKey } from '../application/backendBinding';

import type {
  CapturedHostOwner,
  CapturedProfileOriginal,
  DesktopBackendDescriptor,
  DesktopBackendDescriptorSelection,
} from '@agent-teams/legacy-agent-host/owned-process/captured-profile';

export type {
  DesktopBackendDescriptor,
  DesktopBackendDescriptorSelection,
} from '@agent-teams/legacy-agent-host/owned-process/captured-profile';

type DescriptorOwner = DesktopBackendDescriptor['owners'][number];

/** Private original observations only; neither this value nor its locators issue source authority. */
export interface CapturedDesktopOwnerOriginal {
  readonly owner: DescriptorOwner;
  readonly rawOwner: Readonly<CapturedHostOwner>;
  readonly descriptor: CapturedProfileOriginal;
  readonly profile: CapturedProfileOriginal;
}

interface OwnerOriginal {
  readonly owner: DescriptorOwner;
  readonly original: CapturedDesktopOwnerOriginal | undefined;
}

const descriptorToken = Symbol('retained-desktop-descriptor');

/** One finite captured descriptor, with the actual original raw file of each profiled owner. */
export class RetainedDesktopBackendDescriptor {
  readonly #original: CapturedProfileOriginal;
  readonly #owners: readonly OwnerOriginal[];
  readonly descriptor: DesktopBackendDescriptor;

  constructor(
    token: symbol,
    original: CapturedProfileOriginal,
    descriptor: DesktopBackendDescriptor,
    owners: readonly OwnerOriginal[]
  ) {
    if (token !== descriptorToken) throw new BackendRoutingError('hold');
    this.#original = original;
    this.#owners = Object.freeze([...owners]);
    this.descriptor = descriptor;
    Object.freeze(this);
  }

  get selection(): DesktopBackendDescriptorSelection {
    const { path, sha256 } = this.#original.selection;
    return Object.freeze({ path, sha256 });
  }

  assertCurrent(): void {
    try {
      this.#original.assertCurrent();
    } catch {
      throw new BackendRoutingError('hold');
    }
  }

  ownerOriginal(owner: DescriptorOwner): CapturedDesktopOwnerOriginal | undefined {
    try {
      const selected = this.#owners.find((entry) => ownerKey(entry.owner) === ownerKey(owner));
      // Caller row mismatch is outside either physical original's sticky loss state.
      if (!selected || !isDeepStrictEqual(selected.owner, owner))
        throw new BackendRoutingError('hold');
      this.#original.assertCurrent();
      selected.original?.profile.assertCurrent();
      return selected.original;
    } catch {
      throw new BackendRoutingError('hold');
    }
  }
}

function assertOwnerJoin(owner: DescriptorOwner, raw: CapturedHostOwner): void {
  if (
    raw.ownerId !== owner.ownerId ||
    raw.revision !== owner.revision ||
    raw.storageRoot !== owner.storageRoot ||
    raw.protocolVersion !== 1 ||
    raw.buildId !== owner.profile.expectedBuildId ||
    raw.nodeSha256 !== owner.profile.nodeSha256 ||
    raw.hostEntrySha256 !== owner.profile.hostEntrySha256
  )
    throw new BackendRoutingError('hold');
  // raw.profileId is the Host namespace. The selected launcher's profileId is independent.
}

/** Read-only convenience boundary: a valid descriptor need not install raw source authority. */
export async function loadDesktopBackendDescriptor(
  selection: DesktopBackendDescriptorSelection
): Promise<DesktopBackendDescriptor> {
  try {
    const { path, sha256 } = selection;
    const original = await captureProfileOriginalAsync({
      path,
      sha256,
      role: 'desktop-descriptor',
    });
    return decodeDesktopBackendDescriptor(original.value);
  } catch {
    throw new BackendRoutingError('hold');
  }
}

/** Trusted startup uses this retained form once; later equal reads cannot replace its originals. */
export async function loadRetainedDesktopBackendDescriptor(
  selection: DesktopBackendDescriptorSelection
): Promise<RetainedDesktopBackendDescriptor> {
  try {
    const { path, sha256 } = selection;
    const descriptorOriginal = await captureProfileOriginalAsync({
      path,
      sha256,
      role: 'desktop-descriptor',
    });
    const descriptor = decodeDesktopBackendDescriptor(descriptorOriginal.value);
    const selected = descriptor.owners.map((owner) => {
      const path = owner.profile.env.LEGACY_AGENT_HOST_PROFILE_PATH;
      const sha256 = owner.profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256;
      if ((path === undefined) !== (sha256 === undefined)) throw new BackendRoutingError('hold');
      return { owner, path, sha256 };
    });
    const owners: OwnerOriginal[] = [];
    for (const { owner, path, sha256 } of selected) {
      if (path === undefined && sha256 === undefined) {
        owners.push(Object.freeze({ owner, original: undefined }));
        continue;
      }
      if (path === undefined || sha256 === undefined) throw new BackendRoutingError('hold');
      const profile = await captureProfileOriginalAsync({ path, sha256, role: 'host-profile' });
      const value = profile.value;
      if (!value || typeof value !== 'object' || Array.isArray(value) || !('owner' in value))
        throw new BackendRoutingError('hold');
      const rawOwner = Object.freeze(hostOwnerSchema.parse(value.owner));
      assertOwnerJoin(owner, rawOwner);
      owners.push(
        Object.freeze({
          owner,
          original: Object.freeze({ owner, rawOwner, descriptor: descriptorOriginal, profile }),
        })
      );
    }
    const retained = new RetainedDesktopBackendDescriptor(
      descriptorToken,
      descriptorOriginal,
      descriptor,
      owners
    );
    retained.assertCurrent();
    for (const { owner } of owners) retained.ownerOriginal(owner);
    return retained;
  } catch {
    throw new BackendRoutingError('hold');
  }
}
