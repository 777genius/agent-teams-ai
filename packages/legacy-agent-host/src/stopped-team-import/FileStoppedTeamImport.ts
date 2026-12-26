import { createImportPublication } from './importPublication.js';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import type { Stats } from 'node:fs';
import { dirname, join, parse, sep } from 'node:path';
import { z } from 'zod';
import { TeamOwnerError } from '../team/contracts.js';
import { digest } from '../team/identity.js';
import { MAX_HOST_TEAMS, teamRegistryRecordSchema } from '../team-registry/contracts.js';
import { importedRecord } from './prepareStoppedImport.js';
import type { ImportIntent, ProductFile } from './prepareStoppedImport.js';
import { prepareImportedProjectFamily, importedProducts, sameImportedProducts } from '../team-project-context/importedProjectFamily.js';
import { createFilesystemTeamOwner } from '../adapters/team/createFilesystemTeamOwner.js';
import { withTeamFileFence, writeTeamJson } from '../adapters/team/ControllerAdapter.js';
import { withCheckBracket } from '../adapters/fs/verificationPass.js';
import { admitRegistryTeamNamespace } from '../adapters/team-registry/admitRegistryTeamNamespace.js';
import { importedReferenceTeam, qualifyImportReferences } from './references.js';
import { importRequestSchema, snapshotHeaderSchema } from './contracts.js';
import {
  readImportedTaskAttachment,
  readImportedMessageAttachment,
} from '../attachments/readImportedTaskAttachment.js';
import {
  plainImportAncestors,
  readImportBytes,
  relativeImportPath,
  safeImportPath,
  validateStoppedSnapshot,
} from './snapshot.js';
import type {
  StoppedTeamSnapshot,
  StoppedTeamImportRequest,
  StoppedImportContext,
} from './contracts.js';
import type { HostedTeamDefinition } from '../team-registry/definition.js';
import type { TeamRegistryRecord } from '../team-registry/contracts.js';

export interface StoppedImportReceipt {
  commandId: string;
  phase: 'held' | 'published';
  record: TeamRegistryRecord;
  source: { sourceId: string; snapshotDigest: string; sourceTeamName?: string };
  family?: { record: TeamRegistryRecord; source: { sourceId: string; snapshotDigest: string; sourceTeamName?: string } }[];
}
export interface StoppedImportOptions {
  root: string;
  ownerId: string;
  profileId: string;
  principalId: string;
  contextIds: readonly string[];
  assertWriter(): void;
  /** Trusted final lifecycle storage maintenance only; never import/read/tool admission. */
  assertLifecycleWriter?(): void;
  /** Registry create and import share this authority fence and collision inventory. */
  existingRecords(): readonly Pick<TeamRegistryRecord, 'teamId' | 'teamName'>[];
  /** Required: bind exact internal/archive/gap navigation before imported handle discovery. */
  bindOrigin(record: TeamRegistryRecord, context: StoppedImportContext): void;
  /** Pure save-only admission: exact supported product shape, target scope and no delivery.
   * Recipe/account/native availability belongs to a later explicit Launch, not data transfer. */
  validateConfiguration(definition: HostedTeamDefinition): void;
  attach(definition: HostedTeamDefinition): void;
  isRetired?(definition: HostedTeamDefinition): boolean;
}
const hold = (): never => {
  throw new TeamOwnerError('hold');
};
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const importsDirectory = (root: string) => join(root, '.host-team-registry', 'imports');
const importRecordPath = (root: string, commandId: string) =>
  join(importsDirectory(root), `${digest(commandId)}.json`);
/** Unreadable records move here with their bytes; they never block the other imports. */
const UNREADABLE = '.unreadable';
const isImportEntry = (name: string, info: Stats) =>
  name === UNREADABLE ? info.isDirectory() : info.isFile() && !info.isSymbolicLink();
const isRecordName = (name: string) =>
  name !== UNREADABLE && !name.startsWith('.candidate-') && !name.startsWith('.tmp.');
/**
 * Whether a Host store holds the import record of `commandId`, read without opening the Host.
 * Desktop uses it to tell a Team that really moved to Host from an attempt that never reached it.
 * Only an existing imports directory proves absence: a missing or replaced one throws.
 */
export function hasStoppedImportRecord(root: string, commandId: string): boolean {
  if (!commandId || commandId.length > 256 || commandId.includes('\0')) throw new TeamOwnerError('invalid');
  const directory = lstatSync(importsDirectory(root));
  if (!directory.isDirectory() || directory.isSymbolicLink()) hold();
  try {
    return lstatSync(importRecordPath(root, commandId)).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}
/** Shape checks only; `prepareImportedProjectFamily` verifies the children themselves. */
const importChildrenSchema = z.array(z.looseObject({ snapshot: z.looseObject({}) })).max(128).optional();
/** What list reads need from one import record; file bodies and snapshot files stay on disk. */
interface ImportSummary {
  commandId: string;
  phase: ImportIntent['phase'];
  fingerprint: string;
  request: StoppedTeamImportRequest;
  definition: HostedTeamDefinition;
  record: TeamRegistryRecord;
  familyCommandId?: string;
  snapshot: Pick<StoppedTeamSnapshot, 'header' | 'references' | 'digest'>;
  origin?: Pick<ProductFile, 'path' | 'sha256'>;
  children?: ImportSummary[];
}
/** A record that no longer verifies but still names its Team: listed held, never installed or reused. */
interface BrokenImport {
  commandId: string;
  record: TeamRegistryRecord;
}
const ORIGIN_SUFFIX = '/.host-owner/import/source.json';
const originOf = (intent: ImportSummary & { files?: ProductFile[] }) =>
  intent.origin ?? intent.files?.find((file) => file.path.endsWith(ORIGIN_SUFFIX));
function summarize(intent: ImportIntent): ImportSummary {
  const origin = originOf(intent);
  return {
    commandId: intent.commandId,
    phase: intent.phase,
    fingerprint: intent.fingerprint,
    request: intent.request,
    definition: intent.definition,
    record: intent.record,
    ...(intent.familyCommandId ? { familyCommandId: intent.familyCommandId } : {}),
    snapshot: {
      header: intent.snapshot.header,
      references: intent.snapshot.references,
      digest: intent.snapshot.digest,
    },
    ...(origin ? { origin: { path: origin.path, sha256: origin.sha256 } } : {}),
    ...(intent.children ? { children: intent.children.map(summarize) } : {}),
  };
}
/** A defect of one record's own bytes or shape, as opposed to authority or I/O failures. */
const isRecordDefect = (error: unknown) =>
  error instanceof SyntaxError ||
  error instanceof z.ZodError ||
  (error instanceof TeamOwnerError && ['hold', 'invalid', 'conflict'].includes(error.code));
const summaryProducts = (intent: ImportSummary): ImportSummary[] => [
  intent,
  ...(intent.children ?? []),
];
/** Physical identity of one record file; any rewrite (atomic rename) changes it. */
const statKey = (info: { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number }) =>
  `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;

/** Detached import only. Original immutable intent includes every byte/map before destination writes. */
export class FileStoppedTeamImport {
  private readonly directory: string;
  /**
   * Verified summaries by record path, valid only while the file keeps the same physical
   * identity: every read stats the file again, and a failed record is never kept.
   */
  private readonly summaries = new Map<string, { key: string; summary: ImportSummary }>();
  constructor(private readonly options: StoppedImportOptions) {
    plainImportAncestors(options.root);
    this.directory = importsDirectory(options.root);
  }
  private authorize(contextId: string, retained = false): void {
    if (retained && this.options.assertLifecycleWriter) this.options.assertLifecycleWriter();
    else this.options.assertWriter();
    if (!this.options.contextIds.includes(contextId)) throw new TeamOwnerError('forbidden');
  }
  private ensure(directory: string): void {
    let part = parse(directory).root;
    for (const name of directory.slice(part.length).split(sep).filter(Boolean)) {
      part = join(part, name);
      try {
        const stat = lstatSync(part);
        if (!stat.isDirectory() || stat.isSymbolicLink()) hold();
      } catch (error) {
        if (
          (error as NodeJS.ErrnoException).code !== 'ENOENT' ||
          !part.startsWith(`${this.options.root}${sep}`)
        )
          throw error;
        this.options.assertWriter();
        mkdirSync(part, { mode: 0o700 });
      }
    }
    plainImportAncestors(directory);
  }
  private fenced<T>(action: () => T): T {
    this.options.assertWriter();
    this.ensure(this.directory);
    return withTeamFileFence(join(this.options.root, '.host-team-registry', 'authority'), () => {
      this.options.assertWriter();
      plainImportAncestors(this.directory);
      return action();
    });
  }
  private path(commandId: string): string {
    if (!commandId || commandId.length > 256 || commandId.includes('\0'))
      throw new TeamOwnerError('invalid');
    return importRecordPath(this.options.root, commandId);
  }
  private read(commandId: string, retained = false): ImportIntent | undefined {
    return this.load(this.path(commandId), retained, commandId);
  }
  /** Without `commandId` the file name must be the digest of the record's own. */
  private isRecordAt(value: ImportIntent | null, path: string, commandId?: string): boolean {
    if (!value || typeof value !== 'object' || typeof value.commandId !== 'string') return false;
    return commandId === undefined ? path === this.path(value.commandId) : value.commandId === commandId;
  }
  /** One full verified read of a record file. */
  private load(path: string, retained: boolean, commandId?: string): ImportIntent | undefined {
    this.summaries.delete(path);
    try {
      plainImportAncestors(this.directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    let info;
    try {
      info = lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > 192 * 1024 * 1024) hold();
    const value = JSON.parse(
      readImportBytes(path, 192 * 1024 * 1024).toString('utf8')
    ) as ImportIntent;
    if (
      !this.isRecordAt(value, path, commandId) ||
      (value.schemaVersion !== 1 && value.schemaVersion !== 2 && value.schemaVersion !== 3) ||
      value.ownerId !== this.options.ownerId ||
      value.profileId !== this.options.profileId ||
      value.principalId !== this.options.principalId ||
      !['prepared', 'installed', 'published'].includes(value.phase) ||
      !importRequestSchema.safeParse(value.request).success
    )
      hold();
    this.authorize(value.request.contextId, retained);
    if (!importChildrenSchema.safeParse(value.children).success) hold();
    const expected = prepareImportedProjectFamily(this.options,
      value.commandId,
      value.request,
      validateStoppedSnapshot(value.snapshot),
      value.children?.map(child => validateStoppedSnapshot(child.snapshot))
    );
    if (value.familyCommandId || (value.schemaVersion === 3) !== (expected.schemaVersion === 3) ||
        value.schemaVersion === 3 && !sameImportedProducts(value, expected)) hold();
    if (
      value.fingerprint !== expected.fingerprint ||
      digest(value.definition) !== digest(expected.definition) ||
      digest(value.record) !== digest(expected.record) ||
      (digest(value.files) !== digest(expected.files) &&
        // Schema 1 existed both before and after inbox projections were introduced.
        // Accept only either complete census; retain the original intent and bytes.
        (value.schemaVersion !== 1 ||
          digest(value.files) !==
            digest(
              expected.files.filter(
                (file) => !file.path.startsWith(`teams/${value.request.teamName}/inboxes/`)
              )
            )))
    )
      hold();
    // The stat precedes the read, so a concurrent replacement only causes a later re-read.
    this.summaries.set(path, { key: statKey(info), summary: structuredClone(summarize(value)) });
    return value;
  }
  /** Cached summary while the record file is physically unchanged; otherwise one full verified read. */
  private summary(commandId: string, retained = false): ImportSummary | undefined {
    const path = this.path(commandId);
    const cached = this.summaries.get(path);
    if (cached) {
      let info;
      try {
        info = lstatSync(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      if (info?.isFile() && !info.isSymbolicLink() && statKey(info) === cached.key) {
        this.authorize(cached.summary.request.contextId, retained);
        return cached.summary;
      }
    }
    return this.read(commandId, retained) && this.summaries.get(path)?.summary;
  }
  /** Full verified record of one listed product, for operations that need its files. */
  private full(found: ImportSummary, retained = false): ImportIntent {
    const root = this.read(found.familyCommandId ?? found.commandId, retained);
    const intent = root && importedProducts(root).find((row) => row.commandId === found.commandId);
    return intent ?? hold();
  }
  private receipt(intent: ImportSummary, held = false): StoppedImportReceipt {
    return structuredClone({
      commandId: intent.commandId,
      phase: held ? 'held' : 'published',
      record: importedRecord(intent),
      source: { sourceId: intent.request.sourceId, snapshotDigest: intent.request.snapshotDigest,
        sourceTeamName: intent.snapshot.header.sourceTeamName },
      ...(intent.children ? { family: intent.children.map(child => ({ record: importedRecord(child),
        source: { sourceId: child.request.sourceId, snapshotDigest: child.request.snapshotDigest,
          sourceTeamName: child.snapshot.header.sourceTeamName } })) } : {}),
    });
  }
  private bindOrigin(intent: ImportSummary): void {
    const { header, references, digest: snapshotDigest } = intent.snapshot;
    this.options.bindOrigin(
      structuredClone(intent.record),
      structuredClone({
        sourceOwnerId: header.sourceOwnerId,
        sourceId: header.sourceId,
        sourceTeamName: header.sourceTeamName,
        snapshotDigest,
        ...(header.reviewFlowSettings === undefined ? {} : { reviewFlowSettings: header.reviewFlowSettings }),
        references: references.map((ref) => ({
          ...ref,
          canonicalTeamName: importedReferenceTeam(intent.snapshot, ref, intent.record.teamName),
        })),
        gaps: header.gaps,
      })
    );
  }
  /**
   * Post-publication state may evolve, but loss/replacement never authorizes recreation.
   * `bracketed`: read-only verdicts only (isPublished), never before an effect (reconnect).
   */
  private verifyPublished(intent: ImportSummary & { files?: ProductFile[] }, bracketed = false): void {
    const team = join(this.options.root, 'teams', intent.record.teamName);
    plainImportAncestors(join(team, '.host-owner', 'import'), bracketed);
    const state = JSON.parse(
      readImportBytes(join(team, '.host-owner/state.json'), 1024 * 1024, bracketed).toString('utf8')
    ) as { binding?: unknown; ready?: unknown };
    if (state.ready !== true || digest(state.binding) !== digest(intent.definition.binding)) hold();
    const origin = originOf(intent) ?? hold();
    if (sha(readImportBytes(join(this.options.root, origin.path), 20 * 1024 * 1024, bracketed)) !== origin.sha256)
      hold();
  }
  /** One synchronous read-only bracket: shared parents once, all of them again before the verdict. */
  private isPublished(intent: ImportSummary): boolean {
    try {
      return withCheckBracket(() => this.publishedProducts(intent));
    } catch {
      return false;
    }
  }
  private publishedProducts(intent: ImportSummary): boolean {
    if (!intent.children && !intent.familyCommandId) {
      if (intent.phase !== 'published') return false;
      this.verifyPublished(intent, true);
      return true;
    }
    const original = intent.familyCommandId ? this.summary(intent.familyCommandId) : intent;
    if (!original || summaryProducts(original).some(product => product.phase !== 'published')) return false;
    for (const product of summaryProducts(original))
      if (!this.options.isRetired?.(product.definition)) this.verifyPublished(product, true);
    return true;
  }
  private install(intent: ImportIntent): void {
    if (intent.familyCommandId) hold();
    const persist = () => {
      this.options.assertWriter();
      writeTeamJson(this.path(intent.commandId), intent);
    };
    for (const product of importedProducts(intent)) {
      // Existing family purge retires children first. Reconnect survivors without recreating a deleted child.
      if (intent.phase === 'published' && product.familyCommandId && product.phase === 'published' &&
          this.options.isRetired?.(product.definition)) continue;
      this.installProduct(product, persist);
    }
  }
  /** A published product only reconnects; it is never recreated. */
  private reconnect(intent: ImportSummary): void {
    if (this.options.isRetired?.(intent.definition)) hold();
    this.verifyPublished(intent);
    this.bindOrigin(intent);
    this.options.attach(structuredClone(intent.definition));
  }
  private installProduct(intent: ImportIntent, persist: () => void): void {
    if (this.options.isRetired?.(intent.definition)) hold();
    const root = this.options.root,
      definition = intent.definition,
      removedMembers =
        intent.snapshot.header.removedMembers === undefined
          ? undefined
          : snapshotHeaderSchema.shape.removedMembers.parse(
              qualifyImportReferences(
                intent.snapshot.header.removedMembers,
                intent.snapshot,
                intent.record.teamName
              )
            );
    const marker = join(root, 'teams', definition.binding.teamName, '.host-owner/state.json');
    if (intent.phase === 'published') return this.reconnect(intent);
    admitRegistryTeamNamespace(root, definition.binding, false, false);
    createFilesystemTeamOwner({
      root,
      binding: definition.binding,
      members: definition.members.map(({ memberId, name, role, settings }) => ({
        memberId,
        name,
        role,
        ...(settings === undefined ? {} : { settings }),
      })),
      savedSettings: definition.savedSettings!,
      ...(removedMembers === undefined ? {} : { removedMembers }),
      grants: definition.grants.map(({ principalId, memberName, permissions }) => ({
        principalId,
        memberName,
        permissions,
      })),
    });
    for (const file of intent.files) {
      this.options.assertWriter();
      const path = join(root, file.path),
        parent = dirname(path);
      this.ensure(parent);
      try {
        const existing = lstatSync(path);
        if (
          !existing.isFile() ||
          existing.isSymbolicLink() ||
          sha(readImportBytes(path, 20 * 1024 * 1024)) !== file.sha256
        )
          hold();
        continue;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      // Complete private candidate precedes no-overwrite hard-link publication; crash remnants stay retained.
      const candidate = join(this.directory, `.candidate-${randomUUID()}`),
        fd = openSync(candidate, 'wx', 0o600);
      try {
        writeFileSync(fd, Buffer.from(file.base64, 'base64'));
      } finally {
        closeSync(fd);
      }
      linkSync(candidate, path);
      unlinkSync(candidate);
    }
    for (const file of intent.files)
      if (sha(readImportBytes(join(root, file.path), 20 * 1024 * 1024)) !== file.sha256) hold();
    const expected = new Set([
      ...intent.files.map((file) => file.path),
      `teams/${definition.binding.teamName}/config.json`,
      `teams/${definition.binding.teamName}/.host-owner/state.json`,
    ]);
    const census = (directory: string): void => {
      const info = lstatSync(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) hold();
      for (const name of readdirSync(directory)) {
        const path = join(directory, name),
          relative = safeImportPath(relativeImportPath(root, path)),
          stat = lstatSync(path);
        if (stat.isSymbolicLink()) hold();
        if (stat.isDirectory()) {
          if (![...expected].some((file) => file.startsWith(`${relative}/`))) hold();
          census(path);
        } else if (!stat.isFile() || !expected.has(relative)) hold();
      }
    };
    census(join(root, 'teams', definition.binding.teamName));
    if (intent.files.some((file) => file.path.startsWith(`tasks/${definition.binding.teamName}/`)))
      census(join(root, 'tasks', definition.binding.teamName));
    const state = JSON.parse(readImportBytes(marker, 1024 * 1024).toString('utf8')) as unknown;
    const expectedState = {
      schemaVersion: 1,
      binding: definition.binding,
      members: definition.members,
      ...(removedMembers === undefined ? {} : { removedMembers }),
      grants: definition.grants.map((grant) => ({ ...grant, revision: 1 })),
      ready: true,
      // This destination is a new product-only owner, never the imported source Runtime.
      runtimeNeverLaunched: true,
      savedSettings: definition.savedSettings,
    };
    if (digest(state) !== digest(expectedState)) hold();
    const config = JSON.parse(
      readImportBytes(
        join(root, 'teams', definition.binding.teamName, 'config.json'),
        1024 * 1024
      ).toString('utf8')
    ) as unknown;
    if (
      digest(config) !==
      digest({
        name: definition.binding.teamName,
        savedSettings: definition.savedSettings,
        members: definition.members.map((member) => ({
          ...member.settings,
          name: member.name,
          ...(member.settings === undefined ? {} : { role: member.role }),
          agentType: member.role === 'lead' ? 'team-lead' : 'general-purpose',
        })),
      })
    )
      hold();
    intent.phase = 'installed';
    this.options.assertWriter();
    persist();
    this.bindOrigin(intent);
    this.options.attach(structuredClone(definition)); // Still unpublished: attaches only the same initialized owner, never a Runtime.
    intent.phase = 'published';
    this.options.assertWriter();
    persist();
  }
  import(commandId: string, raw: unknown, detached: StoppedTeamSnapshot, family: readonly StoppedTeamSnapshot[] = []): StoppedImportReceipt {
    const request = importRequestSchema.parse(raw),
      snapshot = validateStoppedSnapshot(detached);
    this.authorize(request.contextId);
    return this.fenced(() => {
      const existing = this.read(commandId),
        prepared = prepareImportedProjectFamily(this.options, commandId, request, snapshot, family);
      if (existing && existing.fingerprint !== prepared.fingerprint)
        throw new TeamOwnerError('conflict');
      const intent = existing ?? prepared;
      if (!existing) {
        const products = importedProducts(intent);
        for (const product of products) this.options.validateConfiguration(structuredClone(product.definition));
        const broken: BrokenImport[] = [];
        const existingRecords = this.options.existingRecords(),
          imports = [...this.readAll(false, broken), ...broken];
        if (existingRecords.length + imports.length + products.length > MAX_HOST_TEAMS) hold();
        for (const product of products) {
          if (existingRecords.some(row => row.teamName.toLowerCase() === product.record.teamName.toLowerCase() ||
                row.teamId === product.record.teamId) ||
              imports.some(row => row.record.teamName.toLowerCase() === product.record.teamName.toLowerCase()))
            throw new TeamOwnerError('conflict');
          admitRegistryTeamNamespace(this.options.root, product.definition.binding, true, false);
        }
        if (Buffer.byteLength(JSON.stringify(intent)) > 192 * 1024 * 1024) hold();
        this.options.assertWriter();
        writeTeamJson(this.path(commandId), intent);
      }
      try {
        this.install(intent);
        return this.receipt(intent);
      } catch {
        const observed = this.read(commandId)!;
        return this.receipt(observed, !this.isPublished(observed));
      }
    });
  }
  retry(commandId: string, contextId: string): StoppedImportReceipt | null {
    this.authorize(contextId);
    return this.fenced(() => {
      const intent = this.read(commandId);
      if (!intent) return null;
      if (intent.request.contextId !== contextId) throw new TeamOwnerError('forbidden');
      try {
        this.install(intent);
        return this.receipt(intent);
      } catch {
        const observed = this.read(commandId)!;
        return this.receipt(observed, !this.isPublished(observed));
      }
    });
  }
  /** Reconnects committed products only. Incomplete imports require the original explicit retry. */
  attachPublished(): void {
    for (const intent of this.readAll())
      if (!intent.familyCommandId && this.isPublished(intent)) {
        try {
          for (const product of summaryProducts(intent)) {
            // Existing family purge retires children first; reconnect survivors only.
            if (product.familyCommandId && this.options.isRetired?.(product.definition)) continue;
            this.reconnect(product);
          }
        } catch {
          /* Retain debt; catalog reports held without recreation. */
        }
      }
  }
  readOrigin(teamId: string, contextId: string): StoppedImportContext | null {
    this.authorize(contextId);
    const intent = this.readAll().find(
      (row) => row.record.teamId === teamId && row.request.contextId === contextId
    );
    if (!intent) return null;
    if (!this.isPublished(intent)) hold();
    const { header, references, digest: snapshotDigest } = intent.snapshot;
    return structuredClone({
      sourceOwnerId: header.sourceOwnerId,
      sourceId: header.sourceId,
      sourceTeamName: header.sourceTeamName,
      snapshotDigest,
      ...(header.reviewFlowSettings === undefined ? {} : { reviewFlowSettings: header.reviewFlowSettings }),
      references: references.map((ref) => ({
        ...ref,
        canonicalTeamName: importedReferenceTeam(intent.snapshot, ref, intent.record.teamName),
      })),
      gaps: header.gaps,
    });
  }
  /** Trusted lifecycle composition only; caller supplies the original exact Team owner fence. */
  publication(teamId: string, withTeamFence: <T>(operation: () => T) => T) {
    const found = this.readAll(true).filter((intent) => intent.record.teamId === teamId);
    if (!found.length) return undefined;
    if (found.length !== 1 || found[0]!.phase !== 'published') return hold();
    const intent = this.full(found[0]!, true);
    return createImportPublication({
      root: this.options.root,
      binding: intent.definition.binding,
      commandId: intent.commandId,
      sourceId: intent.request.sourceId,
      snapshotDigest: intent.request.snapshotDigest,
      files: intent.files,
      withTeamFence,
      assertCurrent: () => {
        if (this.options.assertLifecycleWriter) this.options.assertLifecycleWriter();
        else this.options.assertWriter();
        const root = this.summary(intent.familyCommandId ?? intent.commandId, true);
        const retained = root && summaryProducts(root).find(product => product.commandId === intent.commandId);
        if (
          !retained ||
          retained.phase !== 'published' ||
          retained.fingerprint !== intent.fingerprint
        )
          hold();
        const state = JSON.parse(
          readImportBytes(
            join(this.options.root, 'teams', intent.record.teamName, '.host-owner/state.json'),
            1024 * 1024
          ).toString('utf8')
        ) as { ready?: unknown; binding?: unknown };
        if (state.ready !== true || digest(state.binding) !== digest(intent.definition.binding))
          hold();
      },
    });
  }
  readTaskAttachment(teamId: string, currentTask: unknown, payload: unknown) {
    const found = this.readAll().filter((intent) => intent.record.teamId === teamId);
    if (found.length !== 1) return hold();
    const intent = this.full(found[0]!);
    const assertCurrent = () => {
      this.authorize(intent.request.contextId);
      if (!this.isPublished(intent)) hold();
    };
    assertCurrent();
    const authority = {
      root: this.options.root,
      teamName: intent.record.teamName,
      task: currentTask,
      files: intent.files,
      gaps: intent.snapshot.header.gaps,
      assertCurrent,
    };
    if (payload && typeof payload === 'object' && 'messageMode' in payload) {
      const { messageMode, ...input } = payload as Record<string, unknown>;
      return readImportedMessageAttachment(authority, input, messageMode === 'list');
    }
    return readImportedTaskAttachment(authority, payload);
  }
  listImports(contextId: string, teamName?: string): StoppedImportReceipt[] {
    this.authorize(contextId);
    return this.readAll()
      .filter(
        (row) =>
          row.request.contextId === contextId &&
          (teamName === undefined || row.record.teamName === teamName)
      )
      .map((row) => this.receipt(row, !this.isPublished(row)));
  }
  catalog() {
    const broken: BrokenImport[] = [];
    const rows = this.readAll(false, broken).map((row) => ({
      row: { commandId: row.commandId, record: importedRecord(row) },
      listed: this.options.isRetired?.(row.definition) || this.isPublished(row),
    }));
    const held = (row: { commandId: string; record: TeamRegistryRecord }) => ({
      commandId: row.commandId,
      phase: 'held' as const,
      record: structuredClone(row.record),
    });
    return {
      teams: rows.filter(({ listed }) => listed).map(({ row }) => structuredClone(row.record)),
      held: [
        ...rows.filter(({ listed }) => !listed).map(({ row }) => held(row)),
        ...broken.map(held),
      ],
    };
  }
  /**
   * All listed products. A record that fails verification is isolated and the other Teams keep
   * working: it goes to `broken` while its registry record still names its Team, otherwise it
   * moves to `.unreadable/` with its bytes.
   */
  private readAll(retained = false, broken?: BrokenImport[]): ImportSummary[] {
    if (retained && this.options.assertLifecycleWriter) this.options.assertLifecycleWriter();
    else this.options.assertWriter();
    plainImportAncestors(this.options.root);
    let names: string[];
    try {
      plainImportAncestors(this.directory);
      names = readdirSync(this.directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    plainImportAncestors(this.directory);
    const infos = new Map<string, Stats>();
    for (const name of names) {
      const info = lstatSync(join(this.directory, name));
      if (!isImportEntry(name, info)) hold();
      infos.set(name, info);
    }
    const records = names.filter(isRecordName);
    if (records.length > MAX_HOST_TEAMS || names.length > 2 * MAX_HOST_TEAMS) hold();
    const present = new Set(records.map((name) => join(this.directory, name)));
    for (const path of this.summaries.keys()) if (!present.has(path)) this.summaries.delete(path);
    const products = records.flatMap((name) => {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) return hold();
      const path = join(this.directory, name),
        cached = this.summaries.get(path);
      if (cached?.key === statKey(infos.get(name)!)) {
        this.authorize(cached.summary.request.contextId, retained);
        return summaryProducts(cached.summary);
      }
      try {
        if (!this.load(path, retained)) return [];
        return summaryProducts(this.summaries.get(path)?.summary ?? hold());
      } catch (error) {
        // Writer, authority and filesystem failures still refuse the whole read.
        if (!isRecordDefect(error)) throw error;
        this.isolate(name, infos.get(name)!, retained, broken);
        return [];
      }
    });
    if (products.length + (broken?.length ?? 0) > MAX_HOST_TEAMS) hold();
    return products;
  }
  /** A record that failed verification stays held by its name, or moves aside without one. */
  private isolate(name: string, listed: Stats, retained: boolean, broken?: BrokenImport[]): void {
    const bytes = readImportBytes(join(this.directory, name), 192 * 1024 * 1024);
    let raw: unknown;
    try {
      raw = JSON.parse(bytes.toString('utf8'));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    const row = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const record = teamRegistryRecordSchema.safeParse(row.record);
    if (record.success && typeof row.commandId === 'string')
      broken?.push({ commandId: row.commandId, record: record.data });
    else this.setAside(name, listed, bytes, retained);
  }
  /**
   * Moves an unreadable record out of the catalog with its bytes, in one rename and only while
   * the file is still the one listed and read; a record replaced meanwhile stays where it is.
   */
  private setAside(name: string, listed: Stats, bytes: Buffer, retained: boolean): void {
    const path = join(this.directory, name),
      aside = join(this.directory, UNREADABLE);
    if (retained && this.options.assertLifecycleWriter) this.options.assertLifecycleWriter();
    else this.options.assertWriter();
    try {
      mkdirSync(aside, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    plainImportAncestors(aside);
    if (statKey(lstatSync(path)) !== statKey(listed)) return;
    renameSync(path, join(aside, `${name.slice(0, -'.json'.length)}.${sha(bytes)}.json`));
  }
  lookup(
    commandId: string,
    contextId: string,
    expected?: StoppedTeamImportRequest
  ): StoppedImportReceipt | null {
    this.authorize(contextId);
    const intent = this.read(commandId);
    if (!intent) return null;
    if (intent.request.contextId !== contextId) throw new TeamOwnerError('forbidden');
    if (
      expected !== undefined &&
      digest(importRequestSchema.parse(expected)) !== digest(intent.request)
    )
      throw new TeamOwnerError('conflict');
    return this.receipt(intent, !this.isPublished(intent));
  }
  records(contextId?: string): TeamRegistryRecord[] {
    if (contextId !== undefined) this.authorize(contextId);
    return this.readAll()
      .filter(
        (row) =>
          this.isPublished(row) && (contextId === undefined || row.request.contextId === contextId)
      )
      .map((row) => structuredClone(row.record));
  }
}
