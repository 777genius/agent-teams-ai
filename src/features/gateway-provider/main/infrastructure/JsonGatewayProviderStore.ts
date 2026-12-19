import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { secretFingerprintKdfSchema } from '@agent-teams/legacy-agent-host/management/secret-fingerprint';
import { syncFile } from '@agent-teams/task-change-ledger/review-io';
import { withFileLock } from '@main/services/team/fileLock';
import { atomicWriteAsync, syncDirectoryDurably } from '@main/utils/atomicWrite';

import { readGetTokManagedBinding } from '../../contracts/managedBinding';
import { GatewayStorePublicationError } from '../../core/application/ports';
import {
  readGatewayHostCreationReceipt,
  readGatewayLegacyDraftObservation,
} from '../../core/domain';

import type { GatewayProviderStorePort } from '../../core/application/ports';
import type { GatewayBindingDraftChange, GatewayProviderState } from '../../core/domain';

const MAX_STORE_BYTES = 4 * 1024 * 1024;

/** One exact creation payload may own many sources; store its bytes only once. */
function serializeState(state: GatewayProviderState): string {
  const hostCreationPayloads: Record<string, string> = {};
  const sources = state.sources.map((source) => {
    if (!source.hostCreation) return source;
    const { payloadJson, ...receipt } = source.hostCreation;
    const payloadRef = createHash('sha256').update(payloadJson).digest('hex');
    if (
      hostCreationPayloads[payloadRef] !== undefined &&
      hostCreationPayloads[payloadRef] !== payloadJson
    )
      throw new Error('Conflicting Host creation payload identity.');
    hostCreationPayloads[payloadRef] = payloadJson;
    return { ...source, hostCreation: { ...receipt, payloadRef } };
  });
  return `${JSON.stringify(
    {
      ...state,
      sources,
      ...(Object.keys(hostCreationPayloads).length ? { hostCreationPayloads } : {}),
    },
    null,
    2
  )}\n`;
}

function emptyState(): GatewayProviderState {
  return { schemaVersion: 2, profiles: [], bindings: [], sources: [], bindingWatermarks: {} };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function readOwnershipSelection(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > 4096 || value.includes('\0'))
    throw new Error('Invalid gateway roster ownership selection.');
  return value;
}

function readBoolean(value: unknown): boolean {
  return value === true;
}

function readBindingDraftChange(value: unknown): GatewayBindingDraftChange | undefined {
  if (value === undefined || value === null) return undefined;
  const record = asRecord(value);
  if (!record || (record.kind !== 'replacement' && record.kind !== 'detach'))
    throw new Error('Invalid gateway binding draft change.');
  if (record.previous === undefined || record.previous === null) return { kind: record.kind };
  const previous = asRecord(record.previous);
  const profileId = readString(previous?.profileId);
  const apiKeyRef = readString(previous?.apiKeyRef);
  const gatewayUsageRef = readString(previous?.gatewayUsageRef);
  const boundAt = readString(previous?.boundAt);
  if (!profileId || !apiKeyRef || !gatewayUsageRef || !boundAt)
    throw new Error('Invalid previous gateway binding receipt.');
  const model = typeof previous?.model === 'string' ? previous.model : undefined;
  return {
    kind: record.kind,
    previous: {
      profileId,
      apiKeyRef,
      gatewayUsageRef,
      boundAt,
      ...(model !== undefined ? { model } : {}),
      draftOwner: readString(previous?.draftOwner),
      ownershipSelection: readOwnershipSelection(previous?.ownershipSelection),
    },
  };
}

function normalizeState(value: unknown): GatewayProviderState {
  const record = asRecord(value);
  if (record?.schemaVersion !== 1 && record?.schemaVersion !== 2)
    throw new Error('Invalid gateway provider store schema');
  const profiles = Array.isArray(record.profiles) ? record.profiles : [];
  const bindings = Array.isArray(record.bindings) ? record.bindings : [];
  const sources = Array.isArray(record.sources) ? record.sources : [];
  const hostCreationPayloads = asRecord(record.hostCreationPayloads);
  if (record.hostCreationPayloads !== undefined && !hostCreationPayloads)
    throw new Error('Invalid Host creation payloads.');
  if (record.bindingWatermarks !== undefined && !asRecord(record.bindingWatermarks))
    throw new Error('Invalid gateway binding watermarks');
  const bindingWatermarks = Object.fromEntries(
    Object.entries(asRecord(record.bindingWatermarks) ?? {}).flatMap(([fingerprint, value]) => {
      const timestamp = readString(value);
      return timestamp && Number.isFinite(Date.parse(timestamp)) ? [[fingerprint, timestamp]] : [];
    })
  );
  if (record.pendingTeamRetirements !== undefined && !Array.isArray(record.pendingTeamRetirements))
    throw new Error('Invalid gateway purge retirement intents');
  const pendingTeamRetirements = (record.pendingTeamRetirements ?? []).map((entry) => {
    const intent = asRecord(entry);
    const commandId = readString(intent?.commandId);
    const teamName = readString(intent?.teamName);
    const expectedRevision = readString(intent?.expectedRevision);
    const ownerResourceRef = readString(intent?.ownerResourceRef);
    const contextId = readString(intent?.contextId);
    const handleId = readString(intent?.handleId);
    if (
      !commandId ||
      !teamName ||
      !expectedRevision ||
      !ownerResourceRef ||
      !contextId ||
      !handleId ||
      !Array.isArray(intent?.receipts)
    )
      throw new Error('Invalid gateway purge retirement intent');
    const receipts = intent.receipts.map((value) => {
      const receipt = asRecord(value);
      const memberName = readString(receipt?.memberName);
      const gatewayUsageRef = readString(receipt?.gatewayUsageRef);
      const boundAt = readString(receipt?.boundAt);
      if (!memberName || !gatewayUsageRef || !boundAt)
        throw new Error('Invalid gateway purge retirement receipt');
      return { memberName, gatewayUsageRef, boundAt };
    });
    return {
      commandId,
      teamName,
      expectedRevision,
      ownerResourceRef,
      contextId,
      handleId,
      receipts,
    };
  });
  return {
    schemaVersion: 2,
    profiles: profiles.flatMap((entry) => {
      const profile = asRecord(entry);
      const id = readString(profile?.id);
      const displayName = readString(profile?.displayName);
      const baseUrl = readString(profile?.baseUrl);
      const createdAt = readString(profile?.createdAt);
      const updatedAt = readString(profile?.updatedAt);
      return id && displayName && baseUrl && createdAt && updatedAt
        ? [
            {
              id,
              displayName,
              baseUrl,
              allowPrivateNetwork: readBoolean(profile?.allowPrivateNetwork),
              createdAt,
              updatedAt,
            },
          ]
        : [];
    }),
    bindings: bindings.flatMap((entry) => {
      const binding = asRecord(entry);
      const teamName = readString(binding?.teamName);
      const memberName = readString(binding?.memberName);
      const profileId = readString(binding?.profileId);
      const apiKeyRef = readString(binding?.apiKeyRef);
      const gatewayUsageRef = readString(binding?.gatewayUsageRef);
      const boundAt = readString(binding?.boundAt);
      return teamName && memberName && profileId && apiKeyRef && gatewayUsageRef && boundAt
        ? [
            {
              teamName,
              memberName,
              profileId,
              apiKeyRef,
              gatewayUsageRef,
              boundAt,
              draftOwner: readString(binding?.draftOwner),
              ownershipSelection: readOwnershipSelection(binding?.ownershipSelection),
              legacyDraftObservation: readGatewayLegacyDraftObservation(
                binding?.legacyDraftObservation,
                readString(binding?.draftOwner),
                gatewayUsageRef,
                boundAt
              ),
              draftChange: readBindingDraftChange(binding?.draftChange),
            },
          ]
        : [];
    }),
    bindingWatermarks,
    sources: sources.flatMap((entry) => {
      const source = asRecord(entry);
      const gatewayUsageRef = readString(source?.gatewayUsageRef);
      const canonicalEndpoint = readString(source?.canonicalEndpoint);
      const keyFingerprint = readString(source?.keyFingerprint);
      const keyFingerprintKdf =
        source?.keyFingerprintKdf === undefined
          ? undefined
          : secretFingerprintKdfSchema.parse(source.keyFingerprintKdf);
      const secretStorageRef = readString(source?.secretStorageRef);
      const teamName = readString(source?.teamName);
      const memberName = readString(source?.memberName);
      const firstUsageDay = readString(source?.firstUsageDay);
      const createdAt = readString(source?.createdAt);
      const lastBoundAt = readString(source?.lastBoundAt);
      const hasManagedStorageRef = secretStorageRef?.startsWith('gettok:') === true;
      if (
        !gatewayUsageRef ||
        !canonicalEndpoint ||
        !keyFingerprint ||
        !secretStorageRef ||
        !teamName ||
        !memberName ||
        !firstUsageDay ||
        !createdAt ||
        !lastBoundAt
      ) {
        if (hasManagedStorageRef || (source?.managed !== undefined && source.managed !== null))
          throw new Error('Invalid Agent Teams AI subscription gateway usage source.');
        return [];
      }
      const managed = readGetTokManagedBinding(source?.managed);
      if (
        hasManagedStorageRef !== Boolean(managed) ||
        (hasManagedStorageRef && secretStorageRef.length === 'gettok:'.length)
      )
        throw new Error(
          'Gateway credential storage does not match its Agent Teams AI subscription ownership.'
        );
      const encodedCreation = asRecord(source?.hostCreation);
      const payloadRef = encodedCreation?.payloadRef;
      let originalCreation = source?.hostCreation;
      if (payloadRef !== undefined) {
        const payloadJson =
          typeof payloadRef === 'string' ? hostCreationPayloads?.[payloadRef] : undefined;
        if (
          typeof payloadJson !== 'string' ||
          encodedCreation?.payloadJson !== undefined ||
          createHash('sha256').update(payloadJson).digest('hex') !== payloadRef
        )
          throw new Error('The original Host creation payload is unavailable.');
        originalCreation = { ...encodedCreation, payloadJson };
      }
      const hostCreation =
        originalCreation === undefined
          ? undefined
          : readGatewayHostCreationReceipt(originalCreation);
      if (
        hostCreation &&
        (hostCreation.gatewayUsageRef !== gatewayUsageRef ||
          hostCreation.teamName !== teamName ||
          hostCreation.memberName !== memberName)
      )
        throw new Error('The Host creation receipt does not own its gateway source.');
      return [
        {
          gatewayUsageRef,
          canonicalEndpoint,
          managed,
          fundingSource:
            source?.fundingSource === 'gettok' && managed
              ? ('gettok' as const)
              : source?.fundingSource === 'other'
                ? ('other' as const)
                : undefined,
          allowPrivateNetwork: readBoolean(source?.allowPrivateNetwork),
          keyFingerprint,
          ...(keyFingerprintKdf ? { keyFingerprintKdf } : {}),
          secretStorageRef,
          teamName,
          memberName,
          agentId: readString(source?.agentId),
          firstUsageDay,
          createdAt,
          lastBoundAt,
          lastIssuedBoundAt: readString(source?.lastIssuedBoundAt),
          lastUnboundAt: readString(source?.lastUnboundAt),
          draftOnly: source?.draftOnly === true ? true : undefined,
          draftOwner: readString(source?.draftOwner),
          ownershipSelection: readOwnershipSelection(source?.ownershipSelection),
          ...(hostCreation ? { hostCreation } : {}),
          legacyDraftObservation: readGatewayLegacyDraftObservation(
            source?.legacyDraftObservation,
            readString(source?.draftOwner),
            gatewayUsageRef,
            lastBoundAt
          ),
          hasActiveBinding: readBoolean(source?.hasActiveBinding),
          hasRuntimeArtifact: readBoolean(source?.hasRuntimeArtifact),
          runtimeArtifactRetiredAt: readString(source?.runtimeArtifactRetiredAt),
        },
      ];
    }),
    ...(pendingTeamRetirements.length ? { pendingTeamRetirements } : {}),
  };
}

export class JsonGatewayProviderStore implements GatewayProviderStorePort {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async read(): Promise<GatewayProviderState> {
    return withFileLock(this.filePath, async () => structuredClone(await this.readState()), {
      preventLiveOwnerTakeover: true,
    });
  }

  async mutate<T>(
    mutator: (draft: GatewayProviderState) => T | Promise<T>,
    assertCurrent?: () => void
  ): Promise<T> {
    const run = this.queue.then(() =>
      withFileLock(
        this.filePath,
        async () => {
          assertCurrent?.();
          const current = await this.readState();
          assertCurrent?.();
          const draft = structuredClone(current);
          const result = await mutator(draft);
          assertCurrent?.();
          draft.schemaVersion = 2;
          try {
            await this.writeState(draft, assertCurrent);
          } catch (error) {
            // Identical prior bytes cannot prove this failed write reached publication.
            if (JSON.stringify(draft) === JSON.stringify(current)) throw error;
            const visible = await readFile(this.filePath, 'utf8').catch(() => undefined);
            if (visible !== serializeState(draft)) throw error;
            try {
              await this.confirmDurability();
            } catch (confirmationError) {
              throw new GatewayStorePublicationError(result, confirmationError);
            }
          }
          return result;
        },
        { preventLiveOwnerTakeover: true }
      )
    );
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async readState(): Promise<GatewayProviderState> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyState();
      throw error;
    }
    if (Buffer.byteLength(raw, 'utf8') > MAX_STORE_BYTES) {
      throw new Error('Gateway provider store exceeds its size limit');
    }
    const state = normalizeState(JSON.parse(raw) as unknown);
    await this.confirmDurability();
    return state;
  }

  private async confirmDurability(): Promise<void> {
    await syncFile(this.filePath, true);
    await syncDirectoryDurably(dirname(this.filePath));
  }

  private async writeState(state: GatewayProviderState, assertCurrent?: () => void): Promise<void> {
    const serialized = serializeState(state);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_STORE_BYTES) {
      throw new Error('Gateway provider store exceeds its size limit');
    }
    await mkdir(dirname(this.filePath), { recursive: true });
    // The existing atomic writer repeats this guard at publication; a completed rename stays final.
    await atomicWriteAsync(this.filePath, serialized, {
      mode: 0o600,
      assertCurrent,
      durability: 'strict',
      syncDirectory: true,
    });
  }
}
