import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { ManagementCommandError } from '../management/commandRecords.js';
import { managementValuesEqual } from '../management/identity.js';
import {
  captureOriginalManagementRead,
  observeManagementNamespace,
} from '../management/readLegacyManagementTarget.js';
import { captureOpenCodeManagementCoordinates } from './captureOpenCodeManagementCoordinates.js';
import type {
  ManagementCommandStore,
  StoredManagementCommand,
} from '../management/commandRecords.js';
import type {
  CaptureManagementCommandRead,
  ManagementNamespaceObservation,
  OriginalManagementRead,
  OriginalManagementIdentity,
} from '../management/readLegacyManagementTarget.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';
import type { ProviderCredentialReceipt } from '../management/contracts.js';

type CommandReadKind = 'credential.set' | 'skill.mutation' | 'extension.mutation';
type CommandReadPurpose = 'original-read' | 'fresh-if-absent';

/** Original projection is checking-only; only an explicit absent mutation prepares material. */
export async function prepareManagementCommandRead(options: {
  raw: unknown;
  kind: CommandReadKind;
  pending: boolean;
  purpose?: CommandReadPurpose;
  store: ManagementCommandStore;
  assertCurrent(): void;
  captureRead: CaptureManagementCommandRead;
  restoreOriginalSelection?(
    input: Parameters<CaptureManagementCommandRead>[0],
    originals: readonly StoredManagementCommand[]
  ): Promise<void> | undefined;
  prepare(profileId: string, revision: string, assertOriginal: () => void): Promise<void>;
}): Promise<() => void> {
  const originalRequest = structuredClone(options.raw);
  const input = z
    .object({
      profileId: z.string(),
      configRevision: z.string(),
      commandId: z.string().optional(),
      providerId: z.string().optional(),
    })
    .parse(originalRequest);
  if (options.purpose === 'fresh-if-absent' && (!input.commandId || options.pending))
    throw new ManagementCommandError('invalid');
  const read = (): StoredManagementCommand[] => {
    if (!options.pending && input.commandId) {
      const row = options.store.read(input.commandId);
      return row ? [row] : [];
    }
    return [...options.store.list()].filter(
      (row) =>
        row.kind === options.kind &&
        row.profileId === input.profileId &&
        row.configRevision === input.configRevision &&
        (input.providerId === undefined || row.providerId === input.providerId)
    );
  };
  options.assertCurrent();
  const original = structuredClone(read());
  let lost = false;
  const assertRequest = () => {
    if (lost) throw new ManagementCommandError('held');
    try {
      if (!isDeepStrictEqual(options.raw, originalRequest))
        throw new ManagementCommandError('held');
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const current = () => {
    if (lost) throw new ManagementCommandError('held');
    try {
      options.assertCurrent();
      assertRequest();
      if (!managementValuesEqual(read(), original)) throw new ManagementCommandError('held');
      assertRequest();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  current();
  if (!original.length && options.purpose === 'fresh-if-absent') {
    await options.prepare(input.profileId, input.configRevision, current);
    current();
    return current;
  }
  if (
    options.kind === 'credential.set' &&
    original.length &&
    original.every(
      (row) =>
        row.kind.startsWith('credential.') &&
        row.profileId === input.profileId &&
        row.configRevision === input.configRevision
    )
  ) {
    const restoring = options.restoreOriginalSelection?.(input, original);
    if (restoring) {
      await restoring;
      current();
    }
  }
  const observations: OriginalManagementRead[] = [];
  for (const row of original.length ? original : [undefined]) {
    if (
      row &&
      (options.kind === 'credential.set'
        ? !row.kind.startsWith('credential.')
        : row.kind !== options.kind)
    )
      throw new ManagementCommandError('conflict');
    const observation = options.captureRead(input, row);
    observation.assertOriginal();
    observations.push(observation);
    current();
  }
  return () => {
    current();
    for (const observation of observations) observation.assertOriginal();
    current();
    for (const observation of observations) observation.assertNamespace();
    assertRequest();
  };
}

/** Bound read ports retain the coordinator's actual maps/store; this helper owns no registry. */
export function createManagementCommandReads(options: {
  store: ManagementCommandStore;
  profiles: ReadonlyMap<string, OpenCodeManagementProfile>;
  native: readonly {
    has(profileId: string): boolean;
    observeSelection(profileId: string, configRevision: string): ManagementNamespaceObservation;
  }[];
  identity?: OriginalManagementIdentity;
  observeOriginalOpenCodeSource?(
    profileId: string,
    configRevision: string
  ): (ManagementNamespaceObservation & { readonly nativeGeneration: 'v1' | 'v2' }) | undefined;
  initializeProfiles?(): Promise<void>;
  assertCurrent(): void;
  prepare(profileId: string, revision: string, assertOriginal: () => void): Promise<void>;
  pendingCredential(raw: unknown): ProviderCredentialReceipt | null;
}) {
  const select = (profileId: string, configRevision: string) => {
    options.assertCurrent();
    const profile = options.profiles.get(profileId);
    if (!profile || profile.configRevision !== configRevision)
      throw new ManagementCommandError('held');
    return profile;
  };
  /** A protected credential of an unregistered OpenCode source reads only its captured history frame. */
  const observeOriginalSource = (
    input: Parameters<CaptureManagementCommandRead>[0],
    original?: StoredManagementCommand
  ) =>
    (original === undefined ||
      (original.selectionFingerprintKdf && original.kind.startsWith('credential.'))) &&
    !options.profiles.has(input.profileId) &&
    options.observeOriginalOpenCodeSource
      ? options.observeOriginalOpenCodeSource(input.profileId, input.configRevision)
      : undefined;
  const captureRead: CaptureManagementCommandRead = (input, original) => {
    options.assertCurrent();
    const owner = options.native.find((value) => value.has(input.profileId));
    const originalSource = owner ? undefined : observeOriginalSource(input, original);
    let namespace: ManagementNamespaceObservation;
    if (owner) namespace = owner.observeSelection(input.profileId, input.configRevision);
    else if (originalSource) namespace = originalSource;
    else {
      const profile = select(input.profileId, input.configRevision);
      namespace = observeManagementNamespace(
        profile,
        () => captureOpenCodeManagementCoordinates(profile),
        () => {
          if (select(input.profileId, input.configRevision) !== profile)
            throw new ManagementCommandError('held');
        }
      );
    }
    return captureOriginalManagementRead({
      input,
      ...(original ? { original } : {}),
      namespace,
      store: options.store,
      ...(options.identity ? { identity: options.identity } : {}),
      assertCurrent: options.assertCurrent,
    });
  };
  const restoreOriginalSelection = (
    input: Parameters<CaptureManagementCommandRead>[0],
    originals: readonly StoredManagementCommand[]
  ) => {
    options.assertCurrent();
    if (
      options.profiles.has(input.profileId) ||
      options.native.some((owner) => owner.has(input.profileId))
    )
      return undefined;
    // Cold restoration derives seed material and admits a runnable profile. An original
    // OpenCode source read needs neither, so it never joins that restoration.
    if (
      originals.length &&
      originals.every((row) => observeOriginalSource(input, row) !== undefined)
    )
      return undefined;
    return options.initializeProfiles?.();
  };
  const prepareCommandRead = (
    raw: unknown,
    kind: CommandReadKind,
    pending = false,
    purpose: CommandReadPurpose = 'original-read'
  ) =>
    prepareManagementCommandRead({
      raw,
      kind,
      pending,
      purpose,
      store: options.store,
      captureRead,
      restoreOriginalSelection,
      assertCurrent: options.assertCurrent,
      prepare: options.prepare,
    });
  return {
    captureRead,
    restoreOriginalSelection,
    prepareCommandRead,
    prepareCredentialRead: (raw: unknown, pending = false) =>
      prepareCommandRead(raw, 'credential.set', pending),
    pendingCredential(raw: unknown) {
      const input = z
        .object({ profileId: z.string(), configRevision: z.string(), providerId: z.string() })
        .strict()
        .parse(raw);
      const source = !options.profiles.has(input.profileId)
        ? options.observeOriginalOpenCodeSource?.(input.profileId, input.configRevision)
        : undefined;
      source?.assertCurrent();
      const generation =
        source?.nativeGeneration ??
        select(input.profileId, input.configRevision).nativeGeneration ??
        'v1';
      if (generation !== 'v2') captureRead(input).assertOriginal();
      const receipt = generation === 'v2' ? options.pendingCredential(input) : null;
      source?.assertCurrent();
      return { generation, receipt };
    },
  };
}
