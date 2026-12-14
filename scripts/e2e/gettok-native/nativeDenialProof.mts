import assert from 'node:assert/strict';
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { verifyFixtureDataRoot } from './runtimeDiagnostic.mts';

export const nativeRequestIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Json = Record<string, unknown>;
const record = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};

/** Read the pinned V1 store only: no native API mutation, log inference, or alternate account scan. */
export async function readCurrentNativeDenialRequestId(
  dataRoot: string,
  messageId: string,
  since: number
): Promise<string | null> {
  assert(nativeRequestIdPattern.test(messageId) && Number.isSafeInteger(since) && since > 0);
  await verifyFixtureDataRoot(dataRoot);
  // Host captures this fixture's XDG_DATA_HOME; OpenCode 1.19.5 stores V1 messages here.
  const filename = path.join(dataRoot, 'opencode', 'opencode.db');
  try {
    for (const suffix of ['', '-wal', '-shm']) {
      const file = filename + suffix;
      const metadata = await lstat(file).catch((error: unknown) => {
        if (suffix && (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      });
      if (!metadata) continue;
      assert(
        metadata.isFile() &&
          !metadata.isSymbolicLink() &&
          metadata.nlink === 1 &&
          metadata.uid === process.getuid?.() &&
          metadata.size <= 64 * 1024 * 1024 &&
          (await realpath(file)) === file,
        'Invalid bounded native fixture database'
      );
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(filename, { readOnly: true, timeout: 0 });
    // One read transaction joins a consistent snapshot without application-data
    // writes or migrations. SQLite may coordinate WAL/SHM sidecars in this owned fixture.
    database.exec('BEGIN');
    const messages = database
      .prepare(
        `SELECT id, session_id,
        CASE WHEN length(CAST(data AS BLOB)) <= 65536 THEN data END AS data
        FROM message WHERE time_created >= ? LIMIT 257`
      )
      .all(since);
    const parts = database
      .prepare(
        `SELECT p.id, p.message_id, p.session_id,
        CASE WHEN length(CAST(p.data AS BLOB)) <= 65536 THEN p.data END AS data
        FROM part p JOIN message m ON m.id = p.message_id
        WHERE m.time_created >= ? LIMIT 513`
      )
      .all(since);
    assert(messages.length <= 256 && parts.length <= 512, 'Native denial row limit exceeded');
    let budget = 2 * 1024 * 1024;
    const parse = (value: unknown): Json => {
      assert(typeof value === 'string', 'Native denial field limit exceeded');
      budget -= Buffer.byteLength(value);
      assert(budget >= 0, 'Native denial byte limit exceeded');
      try {
        return record(JSON.parse(value));
      } catch {
        throw new Error('Invalid native denial JSON');
      }
    };
    const parsed = messages.map((row) => ({
      id: row.id,
      session_id: row.session_id,
      value: parse(row.data),
    }));
    let ambiguousTag = false;
    const tagged = parts.flatMap((row) => {
      const parent = parsed.find((message) => message.id === row.message_id);
      // This oversized part is already ineligible for the required USER marker.
      if (
        row.data === null &&
        parent?.value.role === 'assistant' &&
        typeof parent.session_id === 'string' &&
        parent.session_id.length > 0 &&
        parent.session_id === row.session_id
      )
        return [];
      const part = parse(row.data);
      if (part.type !== 'text' || part.synthetic === true || part.ignored === true) return [];
      if (typeof part.text !== 'string') return [];
      const tags: string[] =
        part.text.match(/\bHOST_GETTOK_DENIAL_[A-Za-z0-9_-]+(?![A-Za-z0-9_-])/g) ?? [];
      if (!tags.includes(`HOST_GETTOK_DENIAL_${messageId}`)) return [];
      if (tags.length !== 1) ambiguousTag = true;
      const created = record(parent?.value.time).created;
      if (
        !parent ||
        parent.session_id !== row.session_id ||
        parent.value.role !== 'user' ||
        typeof created !== 'number' ||
        !Number.isSafeInteger(created) ||
        created < since
      )
        return [];
      return [parent];
    });
    if (ambiguousTag || tagged.length !== 1) return null;
    const user = tagged[0]!;
    const replies = parsed.filter(
      (row) =>
        row.value.role === 'assistant' &&
        row.session_id === user.session_id &&
        row.value.parentID === user.id
    );
    if (replies.length !== 1) return null;
    const assistant = replies[0]!.value;
    const created = record(assistant.time).created;
    if (
      typeof created !== 'number' ||
      !Number.isSafeInteger(created) ||
      created < Number(record(user.value.time).created)
    )
      return null;
    const error = record(assistant.error);
    const details = record(error.data);
    if (
      error.name !== 'APIError' ||
      details.statusCode !== 402 ||
      details.isRetryable !== false ||
      typeof details.responseBody !== 'string' ||
      Buffer.byteLength(details.responseBody) > 8192
    )
      return null;
    let body: Json;
    try {
      body = record(JSON.parse(details.responseBody));
    } catch {
      return null;
    }
    const refusal = record(body.error);
    if (
      refusal.type !== 'insufficient_quota' ||
      refusal.code !== 'native_subscription_allowance_exhausted'
    )
      return null;
    const headers = Object.entries(record(details.responseHeaders)).filter(
      ([name]) => name.toLowerCase() === 'x-tokenrouter-request-id'
    );
    if (headers.length !== 1) return null;
    const requestId = headers[0]![1];
    return typeof requestId === 'string' && nativeRequestIdPattern.test(requestId)
      ? requestId
      : null;
  } catch (error) {
    // A transient SQLite lock is missing evidence, not a refused request. Keep the
    // original poll deadline and retry only this read, never the native input.
    if (
      error instanceof Error &&
      'code' in error &&
      error.code === 'ERR_SQLITE_ERROR' &&
      'errcode' in error &&
      typeof error.errcode === 'number' &&
      Number.isSafeInteger(error.errcode) &&
      [5, 6].includes(error.errcode & 0xff)
    )
      return null;
    throw error;
  } finally {
    database?.close();
  }
}
