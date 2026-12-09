import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname } from 'node:path';

import { withFileLock } from '@main/services/team/fileLock';
import { atomicCreateAsync, atomicWriteAsync, syncDirectoryDurably } from '@main/utils/atomicWrite';
import { syncFile } from '@main/utils/durableFileSync';

import type { GetTokRecipientRequest } from '../../contracts';

export interface GetTokRecipientOperation {
  bindingId: string;
  operationId: string;
  expectedRevision: number;
  accountId: string;
  grantId: string;
  request: GetTokRecipientRequest;
  phase: 'pending' | 'bound' | 'revoking' | 'revoked';
  /** Legacy pending receipts are treated as may-have-dispatched; new ones start known-not-dispatched. */
  dispatchState?: 'not_dispatched' | 'may_have_dispatched';
  keyId?: string;
  revision?: number;
  gatewayUsageRef?: string;
}
export interface GetTokLocalState {
  schemaVersion: 1;
  installationId: string;
  resource?: string;
  currentGrantId?: string;
  enrollment?: {
    operationId?: string;
    previousGrantId?: string;
    previousAccountId?: string;
    previousRevision?: number;
    phase: 'exchanging' | 'unknown';
  };
  connections: Record<
    string,
    {
      accountId: string;
      revision: number;
      revocationPending?: boolean;
      revoked?: boolean;
      refreshUnknown?: boolean;
      refreshAttemptId?: string;
    }
  >;
  recipients: Record<string, GetTokRecipientOperation>;
}

const opaque = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[A-Za-z0-9_-]{1,128}$/.test(value) &&
  !['__proto__', 'constructor', 'prototype'].includes(value);
const decimalId = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9][0-9]{0,63}$/.test(value);
const revision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, limit: number): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= limit &&
  !/[\x00-\x1f]/.test(value);

/** Only non-secret receipts live here. Mutation identity is durable before a network mutation. */
const MAX_STATE_BYTES = 1024 * 1024;
const WITHDRAWAL_RESERVE_BYTES = 64 * 1024;

/** Reserve the largest valid completion before any recipient can be dispatched. */
function pendingCompletionReserve(state: GetTokLocalState): number {
  let reserve = 0;
  for (const receipt of Object.values(state.recipients)) {
    if (receipt.phase !== 'pending') continue;
    const completed = {
      ...receipt,
      dispatchState: 'may_have_dispatched',
      keyId: '9'.repeat(64),
      revision: Number.MAX_SAFE_INTEGER,
      // JSON can escape a UTF-16 code unit to six bytes. The validated ref limit is 256.
      gatewayUsageRef: 'x'.repeat(6 * 256),
    };
    reserve += Math.max(
      0,
      Buffer.byteLength(JSON.stringify(completed)) - Buffer.byteLength(JSON.stringify(receipt))
    );
  }
  return reserve;
}

export class JsonGetTokConnectionStore {
  private queue: Promise<unknown> = Promise.resolve();
  private confirmationRequired = true;
  constructor(private readonly file: string) {}

  read(): Promise<GetTokLocalState> {
    const work = this.queue.then(() =>
      withFileLock(
        this.file,
        async () => {
          // Another process may have published a replacement whose directory sync
          // failed. Even a previously warmed reader must confirm visible custody.
          return this.confirm(await this.load());
        },
        { preventLiveOwnerTakeover: true }
      )
    );
    this.queue = work.catch(() => undefined);
    return work;
  }
  mutate<T>(
    change: (state: GetTokLocalState) => T | Promise<T>,
    options?: { terminal?: true; assertCurrent?: () => void }
  ): Promise<T> {
    const work = this.queue.then(() =>
      withFileLock(
        this.file,
        async () => {
          const loaded = await this.load();
          const state = this.confirmationRequired ? await this.confirm(loaded) : loaded;
          const result = await change(state);
          await this.persist(state, options?.terminal === true, options?.assertCurrent);
          return result;
        },
        { preventLiveOwnerTakeover: true }
      )
    );
    this.queue = work.catch(() => undefined);
    return work;
  }
  private async persist(
    state: GetTokLocalState,
    terminal: boolean,
    assertCurrent?: () => void
  ): Promise<void> {
    let body = JSON.stringify(state);
    // New receipts cannot exhaust the bytes needed to durably withdraw a grant.
    // Confirmed cleanup may use the reserve, never pending allocations.
    const cap = terminal ? MAX_STATE_BYTES : MAX_STATE_BYTES - WITHDRAWAL_RESERVE_BYTES;
    const admittedBytes = () =>
      Buffer.byteLength(body) + (terminal ? 0 : pendingCompletionReserve(state));
    if (admittedBytes() > cap) {
      // A confirmed remote withdrawal is terminal: only these receipts need
      // no further replay or remote cleanup. Never prune pending/bound/revoking.
      for (const [id, receipt] of Object.entries(state.recipients))
        if (receipt.phase === 'revoked') delete state.recipients[id];
      body = JSON.stringify(state);
    }
    if (admittedBytes() > cap) throw new Error('GetTok state exceeds its limit.');
    // A rejected rename or sync is not a rollback receipt. Confirm whichever
    // state remains visible before a later read can authorize remote work.
    this.confirmationRequired = true;
    await atomicWriteAsync(this.file, body, {
      mode: 0o600,
      directoryMode: 0o700,
      durability: 'strict',
      syncDirectory: true,
      ...(assertCurrent ? { beforeCommitSync: assertCurrent } : {}),
    });
    await syncDirectoryDurably(dirname(dirname(this.file)));
    this.confirmationRequired = false;
  }
  /** Confirm visible custody without republishing a snapshot over another owner. */
  private async confirm(initial: GetTokLocalState): Promise<GetTokLocalState> {
    this.confirmationRequired = true;
    try {
      await stat(this.file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      try {
        await atomicCreateAsync(this.file, JSON.stringify(initial), { mode: 0o600 });
      } catch (createError) {
        if ((createError as NodeJS.ErrnoException).code !== 'EEXIST') throw createError;
      }
    }
    // A concurrent first initializer or writer may replace the path between the
    // first read and fsync. Return only a snapshot re-read after syncing that same
    // visible state; retry a bounded number of times if another owner won meanwhile.
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await this.load();
      await syncFile(this.file, true);
      await syncDirectoryDurably(dirname(this.file));
      // Acquiring the lock may have created the receipt directory. Confirm its
      // entry in the application-data directory before authorizing remote work.
      await syncDirectoryDurably(dirname(dirname(this.file)));
      const confirmed = await this.load();
      if (JSON.stringify(confirmed) === JSON.stringify(current)) {
        this.confirmationRequired = false;
        return confirmed;
      }
    }
    throw new Error('GetTok state changed during durability confirmation.');
  }
  private async load(): Promise<GetTokLocalState> {
    try {
      if ((await stat(this.file)).size > 1024 * 1024)
        throw new Error('GetTok state exceeds its limit.');
      const raw = await readFile(this.file, 'utf8');
      if (Buffer.byteLength(raw) > 1024 * 1024) throw new Error('GetTok state exceeds its limit.');
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Invalid GetTok state.');
      const state = value as GetTokLocalState;
      if (
        state.schemaVersion !== 1 ||
        !opaque(state.installationId) ||
        (state.resource !== undefined && !text(state.resource, 2048)) ||
        !record(state.connections) ||
        !record(state.recipients)
      )
        throw new Error('Invalid GetTok state.');
      for (const [grantId, connection] of Object.entries(state.connections)) {
        if (
          !opaque(grantId) ||
          !record(connection) ||
          !decimalId(connection.accountId) ||
          !revision(connection.revision) ||
          (['revoked', 'revocationPending', 'refreshUnknown'] as const).some(
            (key) => connection[key] !== undefined && typeof connection[key] !== 'boolean'
          ) ||
          (connection.refreshAttemptId !== undefined && !opaque(connection.refreshAttemptId))
        )
          throw new Error('Invalid GetTok connection receipt.');
      }
      if (
        state.currentGrantId !== undefined &&
        (!opaque(state.currentGrantId) || !Object.hasOwn(state.connections, state.currentGrantId))
      )
        throw new Error('Invalid current GetTok connection.');
      if (
        state.enrollment !== undefined &&
        (!record(state.enrollment) ||
          !['exchanging', 'unknown'].includes(state.enrollment.phase) ||
          (state.enrollment.operationId !== undefined && !opaque(state.enrollment.operationId)) ||
          (state.enrollment.previousGrantId !== undefined &&
            !opaque(state.enrollment.previousGrantId)) ||
          (state.enrollment.previousAccountId !== undefined &&
            !decimalId(state.enrollment.previousAccountId)) ||
          (state.enrollment.previousRevision !== undefined &&
            !revision(state.enrollment.previousRevision)))
      )
        throw new Error('Invalid GetTok enrollment receipt.');
      for (const [bindingId, operation] of Object.entries(state.recipients)) {
        if (
          !record(operation) ||
          !opaque(bindingId) ||
          operation.bindingId !== bindingId ||
          !opaque(operation.operationId) ||
          !opaque(operation.grantId) ||
          !decimalId(operation.accountId) ||
          !revision(operation.expectedRevision) ||
          !['pending', 'bound', 'revoking', 'revoked'].includes(operation.phase) ||
          (operation.dispatchState !== undefined &&
            !['not_dispatched', 'may_have_dispatched'].includes(operation.dispatchState)) ||
          (operation.keyId !== undefined && !decimalId(operation.keyId)) ||
          (operation.revision !== undefined && !revision(operation.revision)) ||
          (operation.gatewayUsageRef !== undefined && !text(operation.gatewayUsageRef, 256)) ||
          !record(operation.request) ||
          !text(operation.request.teamName, 160) ||
          !text(operation.request.memberName, 160) ||
          !text(operation.request.modelId, 256) ||
          operation.request.runtimeId !== 'opencode' ||
          !decimalId(operation.request.groupId) ||
          !decimalId(operation.request.subscriptionId)
        )
          throw new Error('Invalid GetTok operation.');
      }
      return state;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { schemaVersion: 1, installationId: randomUUID(), connections: {}, recipients: {} };
    }
  }
}
