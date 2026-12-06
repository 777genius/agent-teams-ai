import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';

import { atomicWriteAsync } from '@main/utils/atomicWrite';

import type { GetTokRecipientRequest } from '../../contracts';

export interface GetTokRecipientOperation {
  bindingId: string;
  operationId: string;
  expectedRevision: number;
  accountId: string;
  grantId: string;
  request: GetTokRecipientRequest;
  phase: 'pending' | 'bound' | 'revoking' | 'revoked';
  keyId?: string;
  revision?: number;
  gatewayUsageRef?: string;
}
export interface GetTokLocalState {
  schemaVersion: 1;
  installationId: string;
  resource?: string;
  currentGrantId?: string;
  enrollment?: { previousGrantId?: string; phase: 'exchanging' | 'unknown' };
  connections: Record<
    string,
    {
      accountId: string;
      revision: number;
      revocationPending?: boolean;
      revoked?: boolean;
      refreshUnknown?: boolean;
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
export class JsonGetTokConnectionStore {
  private queue: Promise<unknown> = Promise.resolve();
  private confirmationRequired = true;
  constructor(private readonly file: string) {}

  read(): Promise<GetTokLocalState> {
    const work = this.queue.then(async () => {
      const state = await this.load();
      // A fresh owner cannot infer crash durability from a visible pathname.
      // Failed writes likewise require confirmation before receipts are exposed.
      if (this.confirmationRequired) await this.persist(state);
      return state;
    });
    this.queue = work.catch(() => undefined);
    return work;
  }
  mutate<T>(change: (state: GetTokLocalState) => T | Promise<T>): Promise<T> {
    const work = this.queue.then(async () => {
      const state = await this.load();
      const result = await change(state);
      await this.persist(state);
      return result;
    });
    this.queue = work.catch(() => undefined);
    return work;
  }
  private async persist(state: GetTokLocalState): Promise<void> {
    const body = JSON.stringify(state);
    if (Buffer.byteLength(body) > 1024 * 1024) throw new Error('GetTok state exceeds its limit.');
    // A rejected rename or sync is not a rollback receipt. Confirm whichever
    // state remains visible before a later read can authorize remote work.
    this.confirmationRequired = true;
    await atomicWriteAsync(this.file, body, {
      mode: 0o600,
      directoryMode: 0o700,
      durability: 'strict',
      syncDirectory: true,
    });
    this.confirmationRequired = false;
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
          )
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
          (state.enrollment.previousGrantId !== undefined &&
            !opaque(state.enrollment.previousGrantId)))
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
