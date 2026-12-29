import { isDeepStrictEqual, types } from 'node:util';
import { ManagementCommandError } from '../management/commandRecords.js';
import { providerManagementProfileSchema } from '../management/profile.js';
import { assertRuntimeSourceQualification } from './verifyRuntimeSourceCandidate.js';
import { captureOriginalRuntimeSourceMaterial } from './PreparedRuntimeSourceSeed.js';
import { selectRuntimeSourceSeed, runtimeSourceNativeIdentityMatches } from './runtimeSourceGrantAuthority.js';
import { runtimeSourceManagementProfile, summarizeRuntimeSource } from './runtimeRecipe.js';
import { hostLauncherSourceSelectionSchema, runtimeSourceProcessOriginSchema } from './runtimeSourceProcessOrigin.js';
import { assertRuntimeSourcePlainData } from './runtimeSourcePlainData.js';
import { passCheck, verificationInterval } from '../adapters/fs/verificationPass.js';
import type { FileRuntimeSourceIndex } from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { StoredRuntimeSourceCommand } from '../management/commandRecords.js';
import type { PreparedRuntimeSourceSeeds } from './PreparedRuntimeSourceSeed.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeSourcePreparationFlight, RuntimeSourceManagementOriginal } from './runtimeSourceContracts.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import { refuseRuntimeSourceAt } from './runtimeSourceRefusalSite.js';

interface RuntimeSourceManagementSelectionPorts {
  profile: TeamHostProfile;
  proofs: PreparedRuntimeSourceSeeds;
  assertCurrent(): void;
  captureHistory(): {
    index: ReturnType<FileRuntimeSourceIndex['read']>;
    rows: StoredRuntimeSourceCommand[];
    assertCurrent(): void;
    observeCurrent(): ReturnType<FileRuntimeSourceIndex['read']>;
  };
  captureOriginalFingerprintIdentity:
    | ((receipt: StoredRuntimeSourceCommand) => CapturedHostFingerprintIdentity)
    | undefined;
  track<T>(
    run: (assertCurrent: () => void) => Promise<T>,
    guard: () => void
  ): RuntimeSourcePreparationFlight<T>;
}
const sourcePreparationHeld = (): never => {
  throw new ManagementCommandError('held');
};
const refuse = refuseRuntimeSourceAt;

export function captureManagementRuntimeSourceLauncherSelection(
  ports: RuntimeSourceManagementSelectionPorts,
  coordinates: Pick<ProviderManagementProfile, 'profileId' | 'configRevision'>,
  supplied?: ProviderManagementProfile
): RuntimeSourceManagementOriginal {
  ports.assertCurrent();
  if (types.isProxy(ports)) sourcePreparationHeld();
  const profileField = Object.getOwnPropertyDescriptor(ports, 'profile');
  if (!profileField || !Object.hasOwn(profileField, 'value') ||
      profileField.value === null || typeof profileField.value !== 'object') return sourcePreparationHeld();
  const hostProfile = profileField.value as TeamHostProfile;
  assertRuntimeSourcePlainData(coordinates, supplied, hostProfile);
  const selected = structuredClone(coordinates);
  if (
    Object.keys(selected).length !== 2 ||
    typeof selected.profileId !== 'string' ||
    typeof selected.configRevision !== 'string'
  )
    sourcePreparationHeld();
  const history = ports.captureHistory();
  const records = history.index.records.filter(
    (row) => `runtime-source:${row.revision}` === selected.profileId
  );
  if (records.length > 1) sourcePreparationHeld();
  const record = records[0];
  if (
    selected.profileId.startsWith('runtime-source:') &&
    (!record || selected.configRevision !== selected.profileId)
  )
    sourcePreparationHeld();
  const rows = hostProfile.management ?? [];
  const seed = record
    ? structuredClone(selectRuntimeSourceSeed(hostProfile, record.grant, true))
    : supplied
      ? providerManagementProfileSchema.parse(supplied)
      : structuredClone(
          rows.find(
            (row) =>
              row.profileId === selected.profileId && row.configRevision === selected.configRevision
          ) ?? sourcePreparationHeld()
        );
  const matches = rows.flatMap((row, index) =>
    row.profileId === seed.profileId &&
    row.configRevision === seed.configRevision &&
    row.provider === seed.provider
      ? [index]
      : []
  );
  if (matches.length > 1 || (record && matches.length !== 1)) sourcePreparationHeld();
  if (
    !record &&
    (seed.profileId !== selected.profileId || seed.configRevision !== selected.configRevision)
  )
    sourcePreparationHeld();
  const index = matches[0];
  const suppliedOriginal = supplied === undefined ? undefined : structuredClone(supplied);
  const receipt = record
    ? (history.rows.find((row) => row.commandId === record.commandId) ?? sourcePreparationHeld())
    : undefined;
  if (receipt && (receipt.phase !== 'published' || receipt.resourceHeld)) sourcePreparationHeld();
  const selection = record
    ? hostLauncherSourceSelectionSchema.parse({
        kind: 'management-source',
        sourceId: record.grant.targetId,
        revision: record.revision,
        index,
        profileId: seed.profileId,
        configRevision: seed.configRevision,
      })
    : undefined;
  if (selection?.kind === 'runtime-source') return sourcePreparationHeld();
  let lost = false;
  let header: CapturedHostFingerprintIdentity | undefined;
  let readingMaterial = false;
  const rawCurrent = () => {
    if (lost || types.isProxy(ports)) refuse('sourceLost');
    const currentProfile = Object.getOwnPropertyDescriptor(ports, 'profile');
    if (!currentProfile || !Object.hasOwn(currentProfile, 'value') ||
        currentProfile.value !== hostProfile) refuse('sourceProfile');
    // These aliases may have changed in the last physical guard. Check their descriptors
    // before any raw comparison so a skipped nested guard cannot execute user code.
    assertRuntimeSourcePlainData(coordinates, supplied, hostProfile, seed, record, receipt);
    if (
      !isDeepStrictEqual(coordinates, selected) ||
      !isDeepStrictEqual(supplied, suppliedOriginal) ||
      (index !== undefined && !isDeepStrictEqual(hostProfile.management?.[index], seed)) ||
      (record && !isDeepStrictEqual(selectRuntimeSourceSeed(hostProfile, record.grant, true), seed))
    ) refuse('sourceChanged');
  };
  // One stable verdict per verification pass; outside a pass every call observes again.
  const stable = (): void => passCheck(stable, () => {
    if (lost) sourcePreparationHeld();
    try {
      history.assertCurrent();
      header?.assertCurrent();
      rawCurrent();
      history.assertCurrent();
      rawCurrent();
    } catch (error) {
      lost = true;
      throw error;
    }
  });
  const materialOriginal = () => {
    if (!readingMaterial) return stable();
    try { rawCurrent(); }
    catch (error) { lost = true; throw error; }
  };
  const material =
    record && receipt
      ? captureOriginalRuntimeSourceMaterial({
          receipt,
          grant: record.grant,
          candidate: record.candidate,
          seed,
          proofs: ports.proofs,
          assertOriginal: materialOriginal,
        })
      : undefined;
  const protectedMaterial = receipt !== undefined && Object.hasOwn(receipt, 'sourceIdentity');
  // No consumer callback or await enters this scope. Public/reentrant observations
  // always use stable(), even while the fixed private material read is active.
  const completedMaterialCurrent = () => {
    if (!material) return stable();
    if (!protectedMaterial) return material.assertCurrent();
    stable();
    const previous = readingMaterial;
    readingMaterial = true;
    try { material.assertCurrent(); }
    catch (error) { lost = true; throw error; }
    finally { readingMaterial = previous; stable(); }
  };
  const prepare = (assertOperation: () => void) =>
    ports.track(
      async (current) => {
        stable();
        current();
        if (record && receipt) {
          if (receipt.selectionFingerprintKdf !== undefined) {
            header = ports.captureOriginalFingerprintIdentity?.(receipt) ?? refuse('sourceHeader');
            header.assertCurrent();
            if (!isDeepStrictEqual(header.value.fingerprintKdf, receipt.selectionFingerprintKdf))
              refuse('sourceKdf');
          }
          await (material ?? refuse('sourceMaterial')).prepare(current);
          stable();
          current();
          assertRuntimeSourceQualification(seed, record.candidate);
          if (
            record.candidate.nativeCli &&
            !runtimeSourceNativeIdentityMatches(seed, record.candidate, receipt)
          )
            refuse('nativeIdentity');
        }
        const profile = record
          ? runtimeSourceManagementProfile(
              record,
              seed,
              summarizeRuntimeSource(record.grant, seed, record, sourcePreparationHeld)
            )
          : structuredClone(seed);
        if (
          record &&
          suppliedOriginal !== undefined &&
          !isDeepStrictEqual(profile, suppliedOriginal)
        )
          refuse('suppliedProfile');
        const originalProfile = structuredClone(profile);
        const processOrigin = record
          ? runtimeSourceProcessOriginSchema.parse({
              sourceId: record.grant.targetId,
              revision: record.revision,
              ...(record.candidate.claudeConnection ? { claudeConnection: record.candidate.claudeConnection } : {}),
              ...(profile.runtimeTransport ? { runtimeTransport: profile.runtimeTransport } : {}),
              origin: {
                kind: 'management',
                profileId: seed.profileId,
                configRevision: seed.configRevision,
              },
            })
          : undefined;
        const originalOrigin = structuredClone(processOrigin);
        const assertCurrent = (): void => passCheck(assertCurrent, () => {
          completedMaterialCurrent();
          if (
            !isDeepStrictEqual(profile, originalProfile) ||
            !isDeepStrictEqual(processOrigin, originalOrigin)
          )
            sourcePreparationHeld();
        });
        current();
        assertCurrent();
        return Object.freeze({ profile, processOrigin, assertCurrent });
      },
      () => {
        // The operation callback is foreign: the closing check observes the originals again.
        stable();
        assertOperation();
        verificationInterval();
        stable();
      }
    );
  stable();
  return Object.freeze({ selection, assertCurrent: stable, prepare });
}
