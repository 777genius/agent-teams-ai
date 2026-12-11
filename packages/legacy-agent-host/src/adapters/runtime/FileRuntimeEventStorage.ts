import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs';
import { recentRealpathSync } from '../fs/recentRealpath.js';
import type { BigIntStats } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { RuntimeOwnerError } from '../../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../../runtime/identity.js';
import { CONVERSATION_LIMITS, DEFAULT_ACTIVITY_LIMITS } from '../../runtime/activityContracts.js';
import { validateConversation } from '../../runtime/runtimeConversation.js';
import type { RuntimeBinding } from '../../runtime/contracts.js';
import type {
  RuntimeActivityLimits,
  RuntimeActivityRecord,
  RuntimeConversationRecord,
  RuntimeEventStorage,
} from '../../runtime/activityContracts.js';

const atomic = createRequire(import.meta.url)(
  'agent-teams-controller/src/internal/atomicFile.js'
) as { writeJsonFileSync(path: string, value: unknown): void };
/** Bounded derived observations, separate from authoritative session/control storage. Caller holds member fence. */
export class FileRuntimeEventStorage implements RuntimeEventStorage {
  readonly activityLimits: Readonly<RuntimeActivityLimits>;
  private readonly directory: string;
  constructor(root: string, limits: Partial<RuntimeActivityLimits> = {}) {
    this.activityLimits = Object.freeze({ ...DEFAULT_ACTIVITY_LIMITS, ...limits });
    const value = this.activityLimits;
    if (
      !isAbsolute(root) ||
      resolve(root) !== root ||
      recentRealpathSync(root) !== root ||
      !Number.isSafeInteger(value.maxBytes) ||
      value.maxBytes < 1024 ||
      value.maxBytes > 16 * 1024 * 1024 ||
      !Number.isSafeInteger(value.maxEvents) ||
      value.maxEvents < 1 ||
      value.maxEvents > 4096 ||
      !Number.isSafeInteger(value.maxEventBytes) ||
      value.maxEventBytes < 256 ||
      value.maxEventBytes > value.maxBytes / 2 ||
      value.maxEventBytes > 64 * 1024
    )
      throw new RuntimeOwnerError('invalid');
    this.directory = join(root, 'runtime-events');
    this.checkDirectory(true);
  }
  readActivity(raw: RuntimeBinding): RuntimeActivityRecord | undefined {
    const binding = normalizeBinding(raw);
    this.checkDirectory();
    const path = this.path(binding);
    try {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > this.activityLimits.maxBytes)
        throw new RuntimeOwnerError('hold');
      const record = JSON.parse(readFileSync(path, 'utf8')) as RuntimeActivityRecord;
      this.validate(record);
      if (runtimeDigest(record.binding) !== runtimeDigest(binding))
        throw new RuntimeOwnerError('hold');
      return record;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw new RuntimeOwnerError('hold');
    }
  }
  writeActivity(record: RuntimeActivityRecord): void {
    this.checkDirectory();
    this.validate(record);
    atomic.writeJsonFileSync(this.path(record.binding), record);
  }
  readConversation(raw: RuntimeBinding): RuntimeConversationRecord | undefined {
    const binding = normalizeBinding(raw);
    this.checkDirectory();
    const path = this.conversationPath(binding);
    let fd: number | undefined, observed = false;
    const same = (a: BigIntStats, b: BigIntStats) => b.isFile() && !b.isSymbolicLink() &&
      a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs;
    try {
      const before = lstatSync(path, { bigint: true }); observed = true;
      if (!before.isFile() || before.isSymbolicLink() || before.size > BigInt(CONVERSATION_LIMITS.bytes))
        throw new RuntimeOwnerError('hold');
      fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      if (!same(before, fstatSync(fd, { bigint: true }))) throw new RuntimeOwnerError('hold');
      const bytes = Buffer.alloc(Number(before.size) + 1);
      let length = 0, count = 0;
      do { count = readSync(fd, bytes, length, bytes.length - length, null); length += count; }
      while (count && length < bytes.length);
      if (BigInt(length) !== before.size || !same(before, fstatSync(fd, { bigint: true })) ||
          !same(before, lstatSync(path, { bigint: true }))) throw new RuntimeOwnerError('hold');
      this.checkDirectory();
      const record = JSON.parse(new TextDecoder('utf-8', { fatal: true })
        .decode(bytes.subarray(0, length))) as RuntimeConversationRecord;
      validateConversation(record);
      if (runtimeDigest(record.binding) !== runtimeDigest(binding)) throw new RuntimeOwnerError('hold');
      return record;
    } catch (error) {
      if (!observed && (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw new RuntimeOwnerError('hold');
    } finally { if (fd !== undefined) closeSync(fd); }
  }
  writeConversation(record: RuntimeConversationRecord): void {
    this.checkDirectory();
    validateConversation(record);
    atomic.writeJsonFileSync(this.conversationPath(record.binding), record);
  }
  private conversationPath(binding: RuntimeBinding): string {
    return join(this.directory, `${runtimeDigest(binding)}.conversation.json`);
  }
  hasRetainedActivity(raw: RuntimeBinding): boolean {
    const binding = normalizeBinding(raw);
    this.checkDirectory();
    let found = false;
    for (const path of [this.path(binding), this.conversationPath(binding)]) {
      try {
        const value = lstatSync(path);
        if (!value.isFile() || value.isSymbolicLink()) throw new RuntimeOwnerError('hold');
        found = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new RuntimeOwnerError('hold');
      }
    }
    this.checkDirectory();
    return found;
  }
  private validate(record: RuntimeActivityRecord): void {
    const invalid = (): never => {
      throw new RuntimeOwnerError('hold');
    };
    if (
      !record ||
      record.schemaVersion !== 1 ||
      !Number.isSafeInteger(record.sequence) ||
      record.sequence < 0 ||
      typeof record.writerIncarnation !== 'string' ||
      !record.writerIncarnation ||
      !/^[a-f0-9]{64}$/.test(record.stateDigest) ||
      !Array.isArray(record.events) ||
      record.events.length > this.activityLimits.maxEvents ||
      Buffer.byteLength(JSON.stringify(record, null, 2)) > this.activityLimits.maxBytes
    )
      invalid();
    const { digest, ...body } = record;
    if (typeof digest !== 'string' || runtimeDigest(body) !== digest) invalid();
    const key = runtimeDigest(normalizeBinding(record.binding));
    let sequence = 0;
    for (const event of record.events) {
      if (
        !event ||
        !Number.isSafeInteger(event.sequence) ||
        event.sequence <= sequence ||
        event.sequence > record.sequence ||
        event.eventId !== `${key}:${event.sequence}` ||
        (event.observedAt !== undefined && (typeof event.observedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(event.observedAt) || !Number.isFinite(Date.parse(event.observedAt)))) ||
        !event.data ||
        typeof event.data !== 'object' ||
        Array.isArray(event.data) ||
        typeof event.data.kind !== 'string' ||
        (event.inputId === undefined) !== (event.operationRef === undefined) ||
        (event.inputId !== undefined &&
          (typeof event.inputId !== 'string' ||
            !event.inputId ||
            event.inputId.length > 256 ||
            typeof event.operationRef !== 'string' ||
            !event.operationRef ||
            event.operationRef.length > 256)) ||
        Buffer.byteLength(JSON.stringify(event)) > this.activityLimits.maxEventBytes
      )
        invalid();
      sequence = event.sequence;
    }
    if (record.events.length && sequence !== record.sequence) invalid();
  }
  private path(binding: RuntimeBinding): string {
    return join(this.directory, `${runtimeDigest(binding)}.json`);
  }
  private checkDirectory(create = false): void {
    if (create) {
      try {
        mkdirSync(this.directory, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    const stat = lstatSync(this.directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new RuntimeOwnerError('hold');
  }
}
