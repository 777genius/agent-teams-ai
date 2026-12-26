import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { readAttachmentManifest } from '../../attachments/AttachmentArtifactStore.js';
import { attachmentReferenceSchema, attachmentUploadSchema } from '../../attachments/uploadContracts.js';
import { resolveAgentAttachmentArtifactPath } from '../../attachments/storage.js';
import { listProductCommandReceipts, readProductCommand } from '../../team/commandEntries.js';
import { TeamOwnerError } from '../../team/contracts.js';
import { digest } from '../../team/identity.js';
import { syncDirectorySync } from './durablePathOperations.js';
import type { AttachmentReference, AttachmentUpload } from '../../attachments/uploadContracts.js';
import type { CommandReceipt, TeamBinding } from '../../team/contracts.js';
import type { TeamOwnerStore } from '../team/TeamOwnerStore.js';
import type { OwnerBackupResourceAccess, OwnedBackupResourceProof } from './OwnerBackupResourceAccess.js';

interface AttachmentBackupEntry {
  commandId: string;
  resource: string;
  ownerVersion: string;
  reference: AttachmentReference;
  manifestSha256: string;
}
export type OwnedAttachmentBackups = Record<string, AttachmentBackupEntry>;
type Use = Omit<AttachmentBackupEntry, 'manifestSha256'>;
type Resources = Record<string, OwnedBackupResourceProof>;
type Identity = { dev: number; ino: number; birthtimeMs: number };
type Directory = Identity & { path: string };
function held(): never { throw new TeamOwnerError('hold'); }
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const same = (a: Identity, b: Identity) => a.dev === b.dev && a.ino === b.ino && a.birthtimeMs === b.birthtimeMs;
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : held();
const keyOf = (entry: Use) => digest([entry.commandId, entry.resource, entry.reference.artifactId]);
const label = (key: string) => `host-attachments/${key}`;

function assertDirectories(rows: Directory[]): void {
  for (const row of rows) {
    const stat = lstatSync(row.path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || !same(stat, row)) held();
  }
}
/** Only descendants of an existing captured anchor can be created. */
function directories(target: string, anchor: string, create: boolean, current: () => void): Directory[] {
  if (!isAbsolute(target) || resolve(target) !== target || !target.startsWith(anchor + sep)) held();
  const rows: Directory[] = [];
  let part = parse(target).root;
  for (const segment of dirname(target).slice(part.length).split(sep).filter(Boolean)) {
    part = join(part, segment);
    try {
      const stat = lstatSync(part);
      if (!stat.isDirectory() || stat.isSymbolicLink()) held();
      rows.push({ path: part, dev: stat.dev, ino: stat.ino, birthtimeMs: stat.birthtimeMs });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || !create || !part.startsWith(anchor + sep)) throw error;
      current(); assertDirectories(rows);
      mkdirSync(part, { mode: 0o700 });
      const stat = lstatSync(part);
      if (!stat.isDirectory() || stat.isSymbolicLink()) held();
      rows.push({ path: part, dev: stat.dev, ino: stat.ino, birthtimeMs: stat.birthtimeMs });
    }
  }
  assertDirectories(rows);
  if (realpathSync(dirname(target)) !== dirname(target)) held();
  return rows;
}
function read(path: string, anchor: string, limit: number, flush = false): Buffer {
  const rows = directories(path, anchor, false, held), before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > limit) held();
  const fd = openSync(path, (flush ? constants.O_RDWR : constants.O_RDONLY) | constants.O_NOFOLLOW);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || !same(before, opened) || opened.size !== before.size) held();
    const bytes = Buffer.alloc(opened.size);
    for (let offset = 0; offset < bytes.length;) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) held();
      offset += count;
    }
    if (readSync(fd, Buffer.alloc(1), 0, 1, bytes.length)) held();
    if (flush) fsyncSync(fd);
    const after = fstatSync(fd), named = lstatSync(path);
    if (!same(opened, after) || !same(after, named) || named.isSymbolicLink() || after.nlink !== 1 ||
      named.nlink !== 1 || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs ||
      named.size !== after.size || named.mtimeMs !== after.mtimeMs || named.ctimeMs !== after.ctimeMs) held();
    assertDirectories(rows);
    return bytes;
  } finally { closeSync(fd); }
}
function existing(path: string, anchor: string, bytes: Buffer): void {
  try { if (!read(path, anchor, bytes.length).equals(bytes)) held(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}
/** Existing bytes never lose to an archive; identical partial publications still retry durability. */
function publish(path: string, anchor: string, bytes: Buffer, current: () => void): number {
  current();
  const rows = directories(path, anchor, true, current);
  let missing = false;
  try { lstatSync(path); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    missing = true;
  }
  let staged: string | undefined, stagedIdentity: Identity | undefined, added = 0;
  try {
    if (missing) {
      staged = join(dirname(path), `.tmp.host-attachment-backup-${randomUUID()}`);
      const fd = openSync(staged, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try {
        stagedIdentity = fstatSync(fd);
        assertDirectories(rows);
        writeFileSync(fd, bytes); fsyncSync(fd);
      } finally { closeSync(fd); }
      current(); assertDirectories(rows);
      if (!same(lstatSync(staged), stagedIdentity)) held();
      try { linkSync(staged, path); added = 1; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      assertDirectories(rows);
      if (!same(lstatSync(staged), stagedIdentity)) held();
      unlinkSync(staged); staged = undefined;
    }
    if (!read(path, anchor, bytes.length, true).equals(bytes)) held();
    // Flush every owned ancestor, including directories left by an interrupted prior publication.
    for (const row of rows) if (row.path === anchor || row.path.startsWith(anchor + sep)) syncDirectorySync(row.path);
    current(); assertDirectories(rows);
    return added;
  } finally {
    if (staged && stagedIdentity) {
      assertDirectories(rows);
      if (!same(lstatSync(staged), stagedIdentity)) held();
      unlinkSync(staged);
    }
  }
}

function commandUses(receipt: CommandReceipt): { purpose: AttachmentUpload['purpose']; resources: string[]; references: readonly AttachmentReference[] } | undefined {
  const command = receipt.command;
  if (command.operation === 'task.attachment.add' || command.operation === 'task.comment')
    return { purpose: { kind: 'task', taskId: command.payload.taskId }, resources: [`tasks/${command.payload.taskId}.json`],
      references: command.operation === 'task.attachment.add' ? [command.payload.attachment] : command.payload.attachments ?? [] };
  if (command.operation === 'message.send')
    return { purpose: { kind: 'message', member: command.payload.to }, resources: [`inboxes/${command.payload.to}.json`, 'sentMessages.json'],
      references: command.payload.attachments ?? [] };
  return undefined;
}
function attachment(rows: unknown, reference: AttachmentReference): Record<string, unknown> | undefined {
  if (rows === undefined) return undefined;
  if (!Array.isArray(rows)) return held();
  const matches = rows.map(object).filter(row => row.artifactId === reference.artifactId);
  if (matches.length > 1) held();
  return matches[0];
}
function message(rows: unknown, id: string): Record<string, unknown> | undefined {
  if (rows === undefined) return undefined;
  if (!Array.isArray(rows)) return held();
  const matches = rows.map(object).filter(row => row.messageId === id);
  if (matches.length > 1) held();
  return matches[0];
}
function metadata(receipt: CommandReceipt, product: unknown, reference: AttachmentReference): Record<string, unknown> | undefined {
  const command = receipt.command, result = object(receipt.result);
  let current: unknown, original: unknown, taskRows: Record<string, unknown>[] | undefined;
  if (command.operation === 'task.attachment.add' || command.operation === 'task.comment') {
    const task = object(product);
    if (task.id !== command.payload.taskId) held();
    const comments = task.comments ?? [];
    if (!Array.isArray(comments)) held();
    taskRows = [task.attachments, ...comments.map(comment => object(comment).attachments)].flatMap(rows => {
      if (rows === undefined || rows === null) return [];
      if (!Array.isArray(rows)) return held();
      return rows.map(object);
    });
    if (command.operation === 'task.attachment.add') {
      if (result.id !== task.id) held();
      current = task.attachments; original = result.attachments;
    } else {
      if (task.comments !== undefined && !Array.isArray(task.comments)) held();
      const matches = ((task.comments ?? []) as unknown[]).map(object).filter(row => row.id === receipt.effects.commentId);
      if (matches.length > 1) held();
      if (!matches.length) return undefined;
      const comment = object(result.comment);
      if (result.taskId !== task.id || result.commentId !== receipt.effects.commentId || comment.id !== receipt.effects.commentId) held();
      current = matches[0]!.attachments; original = comment.attachments;
    }
  } else if (command.operation === 'message.send') {
    const selected = message(product, receipt.effects.messageId);
    if (!selected) return undefined;
    const sent = object(result.message);
    if (selected.to !== command.payload.to || sent.to !== command.payload.to ||
      result.messageId !== receipt.effects.messageId || sent.messageId !== receipt.effects.messageId) held();
    current = selected.attachments; original = sent.attachments;
  } else return held();
  const selected = attachment(current, reference);
  if (!selected) return undefined;
  // The ordinary Task reader selects an ID across the Task and every comment together.
  if (taskRows && (taskRows.filter(row => row.artifactId === reference.artifactId).length !== 1 ||
    taskRows.filter(row => row.id === selected.id).length !== 1)) held();
  const retained = attachment(original, reference);
  if (!retained || digest(selected) !== digest(retained)) held();
  return selected;
}

/** Only current product uses authorize recovery; private owner controls are never archive inputs. */
export class OwnerBackupAttachments {
  constructor(private readonly store: TeamOwnerStore, private readonly binding: TeamBinding,
    private readonly archive: string, private readonly resources: OwnerBackupResourceAccess,
    private readonly assertCurrent: () => void) {}

  validate(value: unknown): OwnedAttachmentBackups {
    if (value === undefined) return {};
    const entries = object(value), result: OwnedAttachmentBackups = {};
    for (const [key, raw] of Object.entries(entries)) {
      const entry = object(raw);
      if (Object.keys(entry).sort().join(',') !== 'commandId,manifestSha256,ownerVersion,reference,resource' ||
        typeof entry.commandId !== 'string' || !entry.commandId || entry.commandId.length > 256 || entry.commandId.includes('\0') ||
        typeof entry.resource !== 'string' || !hash(entry.ownerVersion) || !hash(entry.manifestSha256)) return held();
      const reference = attachmentReferenceSchema.parse(entry.reference);
      const checked = { commandId: entry.commandId, resource: entry.resource,
        ownerVersion: entry.ownerVersion, manifestSha256: entry.manifestSha256, reference };
      if (!hash(key) || keyOf(checked) !== key) held();
      result[key] = checked;
    }
    return result;
  }
  private current(use: Use, proofs: Resources) {
    this.assertCurrent();
    if (proofs[use.resource]?.ownerVersion !== use.ownerVersion) return held();
    const receipt = readProductCommand(this.store, use.commandId);
    if (!receipt || receipt.phase !== 'completed' || digest(receipt.binding) !== digest(this.binding)) return held();
    const intent = commandUses(receipt);
    if (!intent || !intent.resources.includes(use.resource) ||
      !intent.references.some(reference => digest(reference) === digest(use.reference))) return held();
    const path = use.resource.startsWith('tasks/')
      ? `tasks/${this.binding.teamName}/${use.resource.slice(6)}` : `teams/${this.binding.teamName}/${use.resource}`;
    const captured = this.resources.capture(path);
    if (captured.proof.ownerVersion !== use.ownerVersion) return held();
    const selected = metadata(receipt, JSON.parse(captured.bytes.toString('utf8')), use.reference);
    return selected ? { metadata: selected, purpose: intent.purpose } : undefined;
  }
  private paths(use: Use, manifestSha256: string) {
    return { manifest: join(this.archive, 'host-attachments', use.reference.artifactId, `${manifestSha256}.json`),
      payload: join(this.archive, 'host-attachments', use.reference.artifactId, `${use.reference.digest}.bin`) };
  }
  private load(use: Use, proofs: Resources, manifestSha256?: string) {
    const original = this.current(use, proofs) ?? held();
    const current = () => { if (digest(this.current(use, proofs) ?? held()) !== digest(original)) held(); };
    const manifestPath = join(this.store.directory, 'attachments', `${use.reference.artifactId}.json`);
    const archived = manifestSha256 === undefined ? undefined : this.paths(use, manifestSha256);
    const manifestBytes = read(archived?.manifest ?? manifestPath, archived ? this.archive : this.store.directory, 64 * 1024);
    if (manifestSha256 !== undefined && sha(manifestBytes) !== manifestSha256) held();
    const raw: unknown = JSON.parse(manifestBytes.toString('utf8'));
    const manifest = readAttachmentManifest(raw, this.binding, use.reference);
    if (Object.keys(object(raw)).sort().join(',') !== 'attachment,binding,completed,nextOffset,purpose,reference,schemaVersion,uploadId' ||
      !manifest.completed || manifest.nextOffset !== use.reference.byteLength || digest(manifest.purpose) !== digest(original.purpose)) held();
    attachmentUploadSchema.shape.uploadId.parse(manifest.uploadId);
    const payloadPath = resolveAgentAttachmentArtifactPath({ appDataPath: join(this.store.root, 'appData'), teamName: this.binding.teamName,
      messageId: manifest.uploadId, attachmentId: use.reference.artifactId, fileName: 'payload' });
    if (digest(original.metadata) !== digest({ ...manifest.attachment, artifactId: use.reference.artifactId, filePath: payloadPath })) held();
    const payload = read(archived?.payload ?? payloadPath, archived ? this.archive : this.store.root, use.reference.byteLength);
    if (payload.length !== use.reference.byteLength || sha(payload) !== use.reference.digest) held();
    current();
    return { manifestPath, payloadPath, manifestBytes, payload, current, manifestSha256: sha(manifestBytes) };
  }
  snapshot(proofs: Resources, previousValue: unknown): { entries: OwnedAttachmentBackups; copied: number; held: string[] } {
    const previous = this.validate(previousValue), entries: OwnedAttachmentBackups = {}, heldPaths: string[] = [];
    let copied = 0;
    for (const receipt of listProductCommandReceipts(this.store)) {
      if (receipt.phase !== 'completed') continue;
      const intent = commandUses(receipt);
      if (!intent) continue;
      for (const resource of intent.resources) for (const reference of intent.references) {
        const proof = proofs[resource];
        if (!proof) continue;
        const use: Use = { commandId: receipt.commandId, resource, ownerVersion: proof.ownerVersion, reference };
        const key = keyOf(use);
        try {
          if (!this.current(use, proofs)) continue;
          const source = this.load(use, proofs), paths = this.paths(use, source.manifestSha256);
          const payload = publish(paths.payload, this.archive, source.payload, source.current);
          const manifest = publish(paths.manifest, this.archive, source.manifestBytes, source.current);
          entries[key] = { ...use, manifestSha256: source.manifestSha256 }; copied += payload + manifest;
        } catch {
          heldPaths.push(label(key));
          // A missing source must not erase a still-current, previously verified archive.
          const prior = previous[key];
          if (prior && digest({ ...prior, manifestSha256: undefined }) === digest({ ...use, manifestSha256: undefined })) {
            try { this.load(prior, proofs, prior.manifestSha256); entries[key] = prior; } catch { /* No current authority: retain no recovery capability. */ }
          }
        }
      }
    }
    return { entries, copied, held: heldPaths };
  }
  restoreMissing(value: unknown, proofs: Resources): { restored: number; held: string[]; attempted: string[] } {
    const entries = this.validate(value), heldPaths: string[] = [], attempted: string[] = [];
    let restored = 0;
    for (const [key, entry] of Object.entries(entries)) {
      attempted.push(label(key));
      try {
        const source = this.load(entry, proofs, entry.manifestSha256);
        // Refuse an already-known conflict before publishing either missing half.
        existing(source.payloadPath, this.store.root, source.payload);
        existing(source.manifestPath, this.store.directory, source.manifestBytes);
        source.current();
        const payload = publish(source.payloadPath, this.store.root, source.payload, source.current);
        const manifest = publish(source.manifestPath, this.store.directory, source.manifestBytes, source.current);
        // Both publications are now durable; revalidate their exact original use and bytes.
        this.load(entry, proofs);
        restored += payload + manifest;
      } catch { heldPaths.push(label(key)); }
    }
    return { restored, held: heldPaths, attempted };
  }
}
